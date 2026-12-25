//======================================================
// server/indstocks/websocket.js
//
// IndStocks Price Feed WebSocket (live LTP/quote streaming)
//
// Endpoint: wss://ws-prices.indstocks.com/api/v1/ws/prices
// Auth: Authorization header = raw access token (from token.js)
//
// Instrument format on THIS endpoint only:
//   SEGMENT:TOKEN  e.g. "NSE:2885", "NIDX:26000", "BIDX:1"
// This is DIFFERENT from the REST scrip-code format
// (EXCH_SECURITYID, e.g. "NSE_2885") used by history.js/symbolMaster.js.
// toWsInstrument() below is the only place that translates
// between the two - nothing else in this file or its callers
// needs to know both formats exist.
//======================================================

import WebSocket from "ws";
import { getAccessToken, getSessionPath, tokenEvents } from "./token.js";
import { logMarketDataEvent } from "../utils/AJMarketDataLogger.js";
const WS_URL =
    "wss://ws-prices.indstocks.com/api/v1/ws/prices";

const RECONNECT_BASE_MS = 5000;
const RECONNECT_MAX_MS  = 5 * 60 * 1000;

export function createIndstocksWebSocket(scope = {}) {

    if (!scope?.tenantId || !scope?.userId) throw new Error("[INDSTOCKS WS] Authenticated tenant/user scope is required.");
    const normalizedScope = { ...scope, accountKey: String(scope.accountKey || "primary") };
    const scopeKey = `${normalizedScope.tenantId}:${normalizedScope.userId}:${normalizedScope.accountKey}`;

let reconnectAttempts = 0;
let reconnectTimer = null;

//======================================================
// STATE
//======================================================

let socket = null;
let connecting = false;
let intentionalClose = false;
let connectionGeneration = 0;

const subscribedInstruments = new Set(); // "NSE:2885" form
const wsToRest = new Map(); // ws instrument -> REST security id (tick identity stays the REST id)
const seenFirstTick = new Set(); // ws instruments that have produced a tick (for the log)
let tickHandler = null;
let providerMessagesLogged = 0;
let handshakeRejectionsLogged = 0;
let framesReceived = 0, framesDropped = 0, ticksEmitted = 0, lastSummaryAt = 0;
function logProviderMessage(message) {
    if (providerMessagesLogged >= 12) return;
    providerMessagesLogged += 1;
    const data = message?.data && typeof message.data === "object" ? message.data : {};
    // Log payload shape and quote fields only; never log credentials or headers.
    console.log("[INDSTOCKS WS] Provider payload sample:", JSON.stringify({
        mode: message?.mode ?? null,
        instrument: message?.instrument ?? message?.symbol ?? message?.token ?? null,
        topLevelKeys: Object.keys(message ?? {}).slice(0, 20),
        dataKeys: Object.keys(data).slice(0, 20),
        ltp: data.ltp ?? data.last_price ?? message?.ltp ?? message?.lastPrice ?? null,
        status: message?.status ?? null,
        message: message?.message ?? null
    }).slice(0, 700));
}

// A newly generated token invalidates the previous IndStocks token at the
// provider. Keep the shared platform market-data socket on the same token.
tokenEvents.on("token-replaced", event => {
    let activePlatformSessionPath;
    try {
        activePlatformSessionPath = getSessionPath(scope);
    } catch (error) {
        console.warn("[INDSTOCKS WS] Unable to resolve active token scope:", error?.message ?? error);
        return;
    }

    if (event?.sessionPath !== activePlatformSessionPath || !socket) return;

    console.warn("[INDSTOCKS WS] Platform access token replaced; restarting market socket.");
    void restartIndstocksWebSocket().catch(error => {
        console.error("[INDSTOCKS WS] Restart after token replacement failed:", error?.message ?? error);
    });
});

//======================================================
// SEGMENT MAP (REST exchange -> WS segment prefix)
//
// REST exchange codes seen from the instrument master:
//   NSE (equities/index), BSE (equities/index),
//   and options live under NSE/BSE too (SEM_EXCH_INSTRUMENT_TYPE
//   distinguishes OPTIDX/OPTSTK, not a separate exchange code).
//
// The WS docs' NFO/BFO/NIDX/BIDX prefixes are NOT the same as
// the REST EXCH column - they encode segment (equity vs
// derivative vs index), which the REST side keeps elsewhere
// (SEM_EXCH_INSTRUMENT_TYPE, OPTION_TYPE). This map covers the
// common cases from the instrument master; unmapped instruments
// fall back to NSE:/BSE: unprefixed exchange (safe default for
// straightforward equities).
//======================================================

//======================================================
// INDEX TOKENS (websocket only)
// The price-feed websocket takes exchange index tokens (BIDX:1, NIDX:26000); the REST master uses its own scrip ids.
//======================================================
const INDEX_WS_TOKENS = {
    NSE: { NIFTY: "26000", NIFTY50: "26000", NIFTYBANK: "26009", BANKNIFTY: "26009", NIFTYFINSERVICE: "26037", FINNIFTY: "26037", NIFTYMIDSELECT: "26074", MIDCPNIFTY: "26074" },
    BSE: { SENSEX: "1" }
};
const INDEX_WS_TOKEN_BY_REST_ID = { "BSE:40000006": "1" };
function indexWsToken({ exchange, securityId, tradingSymbol }) {
    const byRestId = INDEX_WS_TOKEN_BY_REST_ID[`${exchange}:${securityId}`];
    if (byRestId) return byRestId;
    const name = String(tradingSymbol ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
    return INDEX_WS_TOKENS[exchange]?.[name] ?? securityId;
}
function toWsInstrument({ exchange, securityId, instrumentType, optionType, tradingSymbol }) {

    const exch = String(exchange ?? "").toUpperCase();
    const isOption = optionType === "CE" || optionType === "PE";
    const isIndex = instrumentType === "INDEX";

    if (isIndex) {
        return `${exch === "BSE" ? "BIDX" : "NIDX"}:${indexWsToken({ exchange: exch, securityId, tradingSymbol })}`;
    }

    if (isOption) {
        if (exch === "MCX") return `MCX:${securityId}`;
        return exch === "BSE" ? `BFO:${securityId}` : `NFO:${securityId}`;
    }

    if (exch === "MCX") return `MCX:${securityId}`;
    return exch === "BSE" ? `BSE:${securityId}` : `NSE:${securityId}`;

}

//======================================================
// CONNECT
//======================================================

// Index instruments are subscribed in BOTH forms because the provider documentation is inconsistent:
// the REST/instrument-master id (BIDX:40000006) and the exchange token (BIDX:1). The REST form comes first.
function toWsInstrumentVariants(contractInfo) {
    const providerInstrument = toWsInstrument(contractInfo);
    if (!providerInstrument) return [];

    const isIndex = contractInfo?.instrumentType === "INDEX";
    const exchange = String(contractInfo?.exchange ?? "").toUpperCase();
    const securityId = String(contractInfo?.securityId ?? "").trim();

    if (isIndex && exchange && securityId) {
        // For indices, also subscribe using REST scrip-code format with segment prefix
        // e.g., NIDX:40000001 (REST scrip-code) in addition to NIDX:26000 (exchange token)
        const segmentPrefix = exchange === "BSE" ? "BIDX" : "NIDX";
        const restForm = `${segmentPrefix}:${securityId}`;
        return [providerInstrument, restForm];
    }

    return [providerInstrument];
}
function normalizeIndstocksTick(message) {
    const rawInstrument = String(message?.instrument ?? "").trim().toUpperCase();
    const data = message?.data && typeof message.data === "object" ? message.data : {};
    if (!rawInstrument) return null;

    // The provider may send SEGMENT:TOKEN or a bare token. A bare token is
    // accepted only when it maps to exactly one active segment subscription.
    const matches = [...subscribedInstruments].filter(value =>
        value === rawInstrument || value.split(":").pop() === rawInstrument
    );
    if (matches.length !== 1) {
        if (matches.length > 1) console.warn("[INDSTOCKS WS] Dropping ambiguous bare-token tick:", rawInstrument);
        return null;
    }

    const [segment, wsToken] = matches[0].split(":", 2);
    const token = wsToRest.get(matches[0]) ?? wsToken;
    const exchange = ({ NIDX: "NSE", BIDX: "BSE", NSE: "NSE", BSE: "BSE", NFO: "NFO", BFO: "BFO", MCX: "MCX" })[segment] || segment;
    const ltp = Number(data.ltp ?? data.last_price ?? message?.ltp ?? message?.lastPrice);
    if (!Number.isFinite(ltp) || ltp <= 0) return null;
    if (!seenFirstTick.has(matches[0])) { seenFirstTick.add(matches[0]); console.log("[INDSTOCKS WS] First tick:", matches[0], "ltp", ltp); }

    const numberOrNull = value => {
        if (value === undefined || value === null || value === "") return null;
        const parsed = Number(value);
        return Number.isFinite(parsed) ? parsed : null;
    };
    const identity = `${exchange}_${token}`;
    const timestamp = numberOrNull(message?.timestamp);

    return {
        provider: "indstocks",
        feedSource: "indstocks",
        symbol: identity,
        providerSymbol: identity,
        instrumentKey: identity,
        exchange,
        token,
        securityId: token,
        ltp,
        lastPrice: ltp,
        timestamp,
        providerTimestamp: timestamp,
        exchangeTimestamp: timestamp,
        open: numberOrNull(data.open),
        high: numberOrNull(data.high),
        low: numberOrNull(data.low),
        close: numberOrNull(data.close),
        volume: numberOrNull(data.volume),
        bid: numberOrNull(data.bid_price),
        bidQuantity: numberOrNull(data.bid_qty),
        ask: numberOrNull(data.ask_price),
        askQuantity: numberOrNull(data.ask_qty),
        oi: numberOrNull(data.oi),
        oiChange: numberOrNull(data.oi_change)
    };
}
async function connectIndstocksWebSocket() {

    if (socket || connecting) {
        return;
    }

    const generation = connectionGeneration;
    connecting = true;
    intentionalClose = false;

    try {

        const token = await getAccessToken(scope);
        if (generation !== connectionGeneration || intentionalClose) return;

        const nextSocket = new WebSocket(WS_URL, {
            headers: { Authorization: token }
        });
        socket = nextSocket;

        nextSocket.on("open", () => {

            if (socket !== nextSocket || generation !== connectionGeneration) {
                nextSocket.close();
                return;
            }
			
			logMarketDataEvent("INDSTOCKS", "connected", {
				transport: "websocket"
			}, normalizedScope);
			
            console.log("[INDSTOCKS WS] Connected.");
            connecting = false;
            reconnectAttempts = 0;

            // Re-subscribe everything that was requested before/during reconnect.
            if (subscribedInstruments.size > 0) {
                sendSubscription("subscribe", [...subscribedInstruments]);
            }

        });

        nextSocket.on("message", raw => {

            if (socket !== nextSocket || generation !== connectionGeneration) return;

            try {

                // INDstocks may deliver JSON encoded inside a JSON string.
                // First parse decodes the WebSocket text frame; if the result is
                // still a string, parse the inner JSON payload as well.
                let message = JSON.parse(raw.toString());
                if (typeof message === "string") {
                    message = JSON.parse(message);
                }
                if (Array.isArray(message)) {
                    // Diagnostic only: expose the provider's JSON-array layout.
                    // Do not log credentials, headers, or the raw websocket frame.
                    console.log("[INDSTOCKS WS] Provider array frame sample:", JSON.stringify({
                        frameType: "json-array",
                        length: message.length,
                        values: message.slice(0, 32)
                    }).slice(0, 1800));
                } else {
                    framesReceived += 1;
                if (process.env.AJ_DEBUG_INDSTOCKS === "1" && framesReceived <= 60) console.log("[INDSTOCKS WS] RAW frame:", String(raw).slice(0, 300));
                if (Date.now() - lastSummaryAt > 60000) { lastSummaryAt = Date.now(); console.log(`[INDSTOCKS WS] Summary: frames=${framesReceived} ticks=${ticksEmitted} dropped=${framesDropped} subscriptions=${subscribedInstruments.size}`); }
                logProviderMessage(message);
                if (framesReceived <= 5) {
                    const frameData = message?.data && typeof message.data === "object" ? message.data : {};
                    logMarketDataEvent("INDSTOCKS", "provider_frame_sample", {
                        mode: message?.mode ?? null,
                        instrument: message?.instrument ?? null,
                        providerTimestamp: message?.timestamp ?? null,
                        hasLtp: frameData.ltp !== undefined || message?.ltp !== undefined,
                        topLevelKeys: Object.keys(message ?? {}).slice(0, 16),
                        dataKeys: Object.keys(frameData).slice(0, 16)
                    }, normalizedScope);
                }
                }

                if (message?.mode === "ltp" || message?.mode === "quote") {
                    const tick = normalizeIndstocksTick(message);
                    if (tick) ticksEmitted += 1; else framesDropped += 1;
                    if (tick && typeof tickHandler === "function") {
                        tick.scopeKey = scopeKey;
                        tick.scope = { ...scope };
                        tickHandler(tick);
                    }
                }

            } catch (error) {

                console.warn("[INDSTOCKS WS] Failed to parse message:", error?.message ?? error);

            }

        });

        nextSocket.on("close", () => {

            // An old socket may close after a replacement is already active.
            // It must never clear the new socket or schedule a duplicate reconnect.
            if (socket !== nextSocket || generation !== connectionGeneration) return;
			
			logMarketDataEvent("INDSTOCKS", "disconnected", {
				transport: "websocket",
				intentional: Boolean(intentionalClose)
			}, normalizedScope);
			
            console.log("[INDSTOCKS WS] Disconnected.");
            socket = null;
            connecting = false;

            if (!intentionalClose) {
                scheduleReconnect();
            }

        });

        nextSocket.on("unexpected-response", (request, response) => {
            const chunks = [];
            let size = 0;
            response.on("data", chunk => { if (size < 400) { chunks.push(chunk); size += chunk.length; } });
            response.on("end", () => {
                if (handshakeRejectionsLogged < 10) {
                    handshakeRejectionsLogged += 1;
                    const header = name => response.headers?.[name] ?? null;
					
					logMarketDataEvent("INDSTOCKS", "handshake_rejected", {
						status: response.statusCode ?? null,
						message: response.statusMessage ?? null,
						server: header("server"),
						retryAfter: header("retry-after"),
						cfRay: header("cf-ray")
					}, normalizedScope);
					
					
                    console.error("[INDSTOCKS WS] Handshake rejected:", JSON.stringify({
                        status: response.statusCode,
                        message: response.statusMessage ?? null,
                        server: header("server"),
                        retryAfter: header("retry-after"),
                        cfRay: header("cf-ray"),
                        body: Buffer.concat(chunks).toString("utf8").slice(0, 300)
                    }));
                }
                try { nextSocket.terminate(); } catch { /* ignore */ }
            });
            response.on("error", () => { try { nextSocket.terminate(); } catch { /* ignore */ } });
        });
        nextSocket.on("error", error => {

            if (socket !== nextSocket || generation !== connectionGeneration) return;
logMarketDataEvent("INDSTOCKS", "socket_error", { message: String(error?.message ?? error).slice(0, 240) }, normalizedScope);
console.error("[INDSTOCKS WS] Error:", error?.message ?? error);

        });

    } catch (error) {

        if (generation !== connectionGeneration || intentionalClose) return;
        connecting = false;
		
		logMarketDataEvent("INDSTOCKS", "connection_failed", {
			message: String(error?.message ?? error).slice(0, 240),
			reason: error?.indstocksReason ?? null
		}, normalizedScope);
		
        console.error("[INDSTOCKS WS] Connection failed:", error?.message ?? error);

        // Bad credentials will never fix themselves by retrying.
        if (error?.indstocksReason === "BAD_CREDENTIALS") {
            console.error("[INDSTOCKS WS] Halting reconnects - fix the saved credentials, then retry.");
            return;
        }

        scheduleReconnect(error?.retryAfterMs);

    }

}

function scheduleReconnect(retryAfterMs) {

    if (intentionalClose) return;
    if (reconnectTimer) return; // never stack timers

    reconnectAttempts += 1;

    const backoff = Math.min(
        RECONNECT_BASE_MS * 2 ** (reconnectAttempts - 1),
        RECONNECT_MAX_MS
    );

    const delay = Math.max(backoff, (retryAfterMs ?? 0) + 1000);
	
	logMarketDataEvent("INDSTOCKS", "reconnect_scheduled", {
		attempt: reconnectAttempts,
		delayMs: delay
	}, normalizedScope);

    console.log(
        `[INDSTOCKS WS] Reconnect attempt ${reconnectAttempts} in ${Math.round(delay / 1000)}s.`
    );

    reconnectTimer = setTimeout(() => {
        reconnectTimer = null;
        if (!intentionalClose) connectIndstocksWebSocket();
    }, delay);

}

//======================================================
// DISCONNECT
//======================================================

function disconnectIndstocksWebSocket() {

    intentionalClose = true;
    connectionGeneration += 1;

    if (reconnectTimer) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
    }

    const previousSocket = socket;
    socket = null;
    connecting = false;
    if (previousSocket) {
        try {
            previousSocket.terminate();
        } catch {
            try { previousSocket.close(); } catch { /* ignore */ }
        }
    }

}

async function restartIndstocksWebSocket() {

    intentionalClose = true;
    connectionGeneration += 1;

    if (reconnectTimer) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
    }

    const previousSocket = socket;
    socket = null;
    connecting = false;
    if (previousSocket) {
        try {
            previousSocket.terminate();
        } catch {
            try { previousSocket.close(); } catch { /* ignore */ }
        }
    }

    intentionalClose = false;
    reconnectAttempts = 0;
    await connectIndstocksWebSocket();
    return getIndstocksWsStatus();

}

//======================================================
// TICK HANDLER
//======================================================

function setIndstocksTickHandler(handler) {
    tickHandler = handler;
}

//======================================================
// SUBSCRIBE / UNSUBSCRIBE
//======================================================

function sendSubscription(action, instruments, mode = "ltp") {

    if (!socket || socket.readyState !== WebSocket.OPEN) {
        return false;
    }

    socket.send(JSON.stringify({
        action,
        mode,
        instruments
    }));
    logMarketDataEvent("INDSTOCKS", action === "subscribe" ? "subscribe_sent" : "unsubscribe_sent", {
        mode, instruments: instruments.map(value => String(value).slice(0, 80)), count: instruments.length
    }, normalizedScope);

    return true;

}

function subscribeIndstocksInstrument(contractInfo) {
    const wsInstruments = toWsInstrumentVariants(contractInfo);
    for (const wsInstrument of wsInstruments) {
        subscribedInstruments.add(wsInstrument);
        wsToRest.set(wsInstrument, String(contractInfo.securityId));
    }
    const sent = sendSubscription("subscribe", wsInstruments);
    console.log("[INDSTOCKS WS] Subscribe:", wsInstruments.join(", "), sent ? "(sent)" : "(queued - not connected yet)");
    setTimeout(() => {
        if (framesReceived === 0) {
            logMarketDataEvent("INDSTOCKS", "no_frames_after_subscribe", {
                mode: "ltp", instruments: wsInstruments, framesReceived, framesDropped, ticksEmitted
            }, normalizedScope);
            console.log("[INDSTOCKS WS] No frames received 15s after subscribing to", wsInstruments.join(", "), "- the provider sent nothing.");
        }
    }, 15000).unref?.();
    return wsInstruments[0];
}

function unsubscribeIndstocksInstrument(contractInfo) {
    const wsInstruments = toWsInstrumentVariants(contractInfo);
    for (const wsInstrument of wsInstruments) {
        subscribedInstruments.delete(wsInstrument);
        wsToRest.delete(wsInstrument);
        seenFirstTick.delete(wsInstrument);
    }
    sendSubscription("unsubscribe", wsInstruments);
    console.log("[INDSTOCKS WS] Unsubscribe:", wsInstruments.join(", "));
}

//======================================================
// STATUS
//======================================================

function getIndstocksWsStatus() {

    return {
        connected: Boolean(socket && socket.readyState === WebSocket.OPEN),
        connecting,
        reconnecting: Boolean(reconnectTimer),
        reconnectAttempts,
        subscriptions: subscribedInstruments.size,
        subscribedInstruments: [...subscribedInstruments]
    };

}


    return { connectIndstocksWebSocket, disconnectIndstocksWebSocket, restartIndstocksWebSocket, setIndstocksTickHandler, subscribeIndstocksInstrument, unsubscribeIndstocksInstrument, getIndstocksWsStatus, scopeKey };
}

// Legacy platform socket retained for older non-tenant callers.
const defaultIndstocksSocket = createIndstocksWebSocket({ tenantId: "platform", userId: "__platform_market_data__", accountKey: "primary", credentialScope: { type: "platform", id: "platform" } });
export const connectIndstocksWebSocket = (...args) => defaultIndstocksSocket.connectIndstocksWebSocket(...args);
export const disconnectIndstocksWebSocket = (...args) => defaultIndstocksSocket.disconnectIndstocksWebSocket(...args);
export const restartIndstocksWebSocket = (...args) => defaultIndstocksSocket.restartIndstocksWebSocket(...args);
export const setIndstocksTickHandler = (...args) => defaultIndstocksSocket.setIndstocksTickHandler(...args);
export const subscribeIndstocksInstrument = (...args) => defaultIndstocksSocket.subscribeIndstocksInstrument(...args);
export const unsubscribeIndstocksInstrument = (...args) => defaultIndstocksSocket.unsubscribeIndstocksInstrument(...args);
export const getIndstocksWsStatus = (...args) => defaultIndstocksSocket.getIndstocksWsStatus(...args);
export default defaultIndstocksSocket;



