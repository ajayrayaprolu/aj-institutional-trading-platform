// File : server/__id__/websocket.js
// AJ_BROKER_ORCHESTRATOR:__id__  (generated from scripts/broker-orchestrator/templates/server/websocket.js)
//
// Dhan Live Market Feed  wss://api-feed.dhan.co?version=2&token=<t>&clientId=<id>&authType=2
//   * Requests are JSON, responses are BINARY, little-endian.
//   * Subscribe: { RequestCode: 17 (quote) | 15 (ticker) | 21 (full), InstrumentCount, InstrumentList:[{ExchangeSegment,SecurityId}] }
//     max 100 instruments per message, 5000 per socket, 5 sockets per user.
//   * Unsubscribe quote = 18, disconnect = 12. Server pings every 10s (ws library auto-pongs); 40s of silence closes.
//   * Response header (8 bytes): [0]=feed code, [1-2]=length, [3]=exchange segment, [4-7]=security id.
//       2 ticker (ltp f32@8, ltt i32@12) | 4 quote | 5 OI (i32@8) | 6 prev close (f32@8, oi i32@12) | 8 full | 50 disconnect (i16@8)
import WebSocket from "ws";
import { getAccessToken, getClientId, getSessionPath, tokenEvents } from "./token.js";
import { SEGMENT_CODE, SEGMENT_BY_EXCHANGE } from "./symbolMaster.js";
import { logMarketDataEvent } from "../utils/AJMarketDataLogger.js";

const FEED_URL = process.env.__UPPER___FEED_URL || "wss://api-feed.dhan.co";
const SUBSCRIBE_CHUNK = 100;
const MAX_INSTRUMENTS = 5000;
const SEGMENT_NAME_BY_CODE = Object.fromEntries(Object.entries(SEGMENT_CODE).map(([name, code]) => [code, name]));
const REQUEST = { ticker: 15, unsubTicker: 16, quote: 17, unsubQuote: 18, full: 21, unsubFull: 22, disconnect: 12 };
const DISCONNECT_REASONS = { 800: "internal server error", 804: "instrument limit exceeded", 805: "too many connections", 806: "data API not subscribed",
    807: "access token expired", 808: "authentication failed", 809: "access token invalid", 810: "client id invalid" };

/** Pure decoder for one Dhan binary frame (little-endian). Exported for unit tests. Returns null for packets the app does not need. */
export function decodeFrame(buf) {
    if (!buf || buf.length < 8) return null;
    const code = buf.readUInt8(0), segCode = buf.readUInt8(3), securityId = buf.readInt32LE(4);
    if (code === 50) { const c = buf.length >= 10 ? buf.readInt16LE(8) : 0; return { code, segCode, securityId, disconnect: { code: c, text: DISCONNECT_REASONS[c] ?? `code ${c}` } }; }
    let patch = null;
    if (code === 2 && buf.length >= 16) patch = { ltp: buf.readFloatLE(8), ltt: buf.readInt32LE(12) };
    else if (code === 4 && buf.length >= 50) patch = {
        ltp: buf.readFloatLE(8), ltt: buf.readInt32LE(14), atp: buf.readFloatLE(18), volume: buf.readInt32LE(22),
        open: buf.readFloatLE(34), prevClose: buf.readFloatLE(38), high: buf.readFloatLE(42), low: buf.readFloatLE(46),
    };
    else if (code === 5 && buf.length >= 12) patch = { oi: buf.readInt32LE(8) };
    else if (code === 6 && buf.length >= 12) patch = { prevClose: buf.readFloatLE(8) };
    else if (code === 8 && buf.length >= 62) {
        patch = { ltp: buf.readFloatLE(8), ltt: buf.readInt32LE(14), atp: buf.readFloatLE(18), volume: buf.readInt32LE(22),
            oi: buf.readInt32LE(34), open: buf.readFloatLE(46), prevClose: buf.readFloatLE(50), high: buf.readFloatLE(54), low: buf.readFloatLE(58) };
        if (buf.length >= 82) { patch.bidQty = buf.readInt32LE(62); patch.askQty = buf.readInt32LE(66); patch.bid = buf.readFloatLE(74); patch.ask = buf.readFloatLE(78); }
    }
    // code 1 (index packet) / 7 (market status) carry nothing the chart needs
    return patch ? { code, segCode, securityId, patch } : null;
}

/** Builds the tick the FeedManager expects. `scopeKey` + `scope` are REQUIRED: FeedManager drops ticks without them and the
 *  browser only receives ticks whose scopeKey matches the subscribing user's tenant:user:account. Exported for unit tests. */
export function buildTick(entry, s, scopeKey, scope) {
    const ltp = Number(s?.ltp);
    if (!Number.isFinite(ltp) || ltp <= 0) return null;
    const ts = s.ltt ? Number(s.ltt) * 1000 : Date.now();
    return {
        provider: "__id__", feedSource: "__id__", symbol: entry.identity, providerSymbol: entry.identity, instrumentKey: entry.identity,
        exchange: entry.exchange, token: entry.securityId, securityId: entry.securityId,
        ltp, lastPrice: ltp, timestamp: ts, providerTimestamp: ts, exchangeTimestamp: ts,
        open: s.open ?? null, high: s.high ?? null, low: s.low ?? null, close: s.prevClose ?? s.close ?? null,
        volume: s.volume ?? null, oi: s.oi ?? null, atp: s.atp ?? null,
        bid: s.bid ?? null, bidQuantity: s.bidQty ?? null, ask: s.ask ?? null, askQuantity: s.askQty ?? null,
        scopeKey, scope: { ...scope },
    };
}

export function create__Pascal__WebSocket(scope = {}) {
    const scopeKey = `${scope?.tenantId ?? "platform"}:${scope?.userId ?? "__platform_market_data__"}:${scope?.accountKey || "primary"}`;
    let socket = null, connecting = false, reconnectTimer = null, reconnectAttempts = 0, tickHandler = null, stopped = false;
    let framesReceived = 0, ticksEmitted = 0, lastDisconnectReason = null;
    const subscribed = new Map();      // "NSE_EQ:1333" -> { exchange, securityId, segment, identity }
    const state = new Map();           // per instrument rolling OHLC/prev close/oi so every tick is complete
    const seenFirstTick = new Set();

    const keyOf = (segment, securityId) => `${segment}:${securityId}`;

    function resolveIdentity(segmentCode, securityId) {
        const segment = SEGMENT_NAME_BY_CODE[segmentCode];
        return segment ? subscribed.get(keyOf(segment, String(securityId))) ?? null : null;
    }

    function emit(entry, patch) {
        const key = keyOf(entry.segment, entry.securityId);
        const s = { ...(state.get(key) ?? {}), ...patch }; state.set(key, s);
        const tick = buildTick(entry, s, scopeKey, scope);
        if (!tick || typeof tickHandler !== "function") return;
        if (!seenFirstTick.has(key)) { seenFirstTick.add(key); console.log("[__UPPER__ WS] First tick:", entry.identity, "ltp", tick.ltp); }
        ticksEmitted++;
        tickHandler(tick);
    }

    function parse(buf) {
        const frame = decodeFrame(buf);
        if (!frame) return;
        if (frame.disconnect) { lastDisconnectReason = frame.disconnect.text;
            console.warn("[__UPPER__ WS] Server disconnect:", frame.disconnect.code, frame.disconnect.text); logMarketDataEvent("__UPPER__", "server_disconnect", { reason: frame.disconnect.code }, scope); return; }
        const entry = resolveIdentity(frame.segCode, frame.securityId);
        if (!entry) return; // not subscribed by this socket (e.g. late packet after unsubscribe)
        emit(entry, frame.patch);
    }

    function send(payload) { if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(payload)); }
    function sendSubscription(code, entries) {
        for (let i = 0; i < entries.length; i += SUBSCRIBE_CHUNK) {
            const part = entries.slice(i, i + SUBSCRIBE_CHUNK);
            send({ RequestCode: code, InstrumentCount: part.length, InstrumentList: part.map((e) => ({ ExchangeSegment: e.segment, SecurityId: String(e.securityId) })) });
        }
    }

    async function connect() {
        if (socket && (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING)) return true;
        if (connecting) return true;
        connecting = true; stopped = false;
        try {
            const token = await getAccessToken(scope), clientId = getClientId(scope);
            if (!token || !clientId) throw new Error("[__UPPER__ WS] Missing access token or client id.");
            const url = `${FEED_URL}?version=2&token=${encodeURIComponent(token)}&clientId=${encodeURIComponent(clientId)}&authType=2`;
            await new Promise((resolve, reject) => {
                const ws = new WebSocket(url); ws.binaryType = "nodebuffer"; socket = ws;
                ws.once("open", () => { reconnectAttempts = 0; console.log("[__UPPER__ WS] Connected:", scopeKey);
                    sendSubscription(REQUEST.quote, [...subscribed.values()]); resolve(); });
                ws.on("message", (data, isBinary) => { framesReceived++; if (isBinary || Buffer.isBuffer(data)) { try { parse(Buffer.from(data)); } catch (e) { console.warn("[__UPPER__ WS] parse error:", e?.message ?? e); } } });
                ws.once("error", (e) => { reject(e); });
                ws.on("close", (codeNum) => { if (socket === ws) socket = null; console.warn("[__UPPER__ WS] Closed:", codeNum); scheduleReconnect(); });
            });
            return true;
        } finally { connecting = false; }
    }

    function scheduleReconnect() {
        if (stopped || reconnectTimer) return;
        reconnectAttempts++;
        const delay = Math.min(30000, 1000 * 2 ** Math.min(reconnectAttempts, 5));
        reconnectTimer = setTimeout(() => { reconnectTimer = null; connect().catch((e) => { console.warn("[__UPPER__ WS] Reconnect failed:", e?.message ?? e); scheduleReconnect(); }); }, delay);
    }

    function disconnect() {
        stopped = true; if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
        try { send({ RequestCode: REQUEST.disconnect }); socket?.close(); } catch { /* ignore */ }
        socket = null; connecting = false;
    }
    async function restart() { disconnect(); await new Promise((r) => setTimeout(r, 250)); return connect(); }

    function toEntry({ exchange, securityId }) {
        const ex = String(exchange ?? "").trim().toUpperCase(), id = String(securityId ?? "").trim();
        const segment = SEGMENT_BY_EXCHANGE[ex];
        if (!segment || !/^\d+$/.test(id)) throw new Error(`[__UPPER__ WS] Cannot subscribe ${ex}_${id}.`);
        return { exchange: ex, securityId: id, segment, identity: `${ex}_${id}` };
    }
    function subscribeInstrument(instrument) {
        const entry = toEntry(instrument), key = keyOf(entry.segment, entry.securityId);
        if (!subscribed.has(key)) {
            if (subscribed.size >= MAX_INSTRUMENTS) throw new Error("[__UPPER__ WS] 5000-instrument socket limit reached.");
            subscribed.set(key, entry); sendSubscription(REQUEST.quote, [entry]);
        }
        return entry.identity;
    }
    function unsubscribeInstrument(instrument) {
        const entry = toEntry(instrument), key = keyOf(entry.segment, entry.securityId);
        if (subscribed.delete(key)) { state.delete(key); seenFirstTick.delete(key); sendSubscription(REQUEST.unsubQuote, [entry]); }
    }
    function getStatus() {
        return { connected: Boolean(socket && socket.readyState === WebSocket.OPEN), connecting, reconnecting: Boolean(reconnectTimer), reconnectAttempts,
            subscriptions: subscribed.size, subscribedInstruments: [...subscribed.values()].map((e) => e.identity), framesReceived, ticksEmitted, lastDisconnectReason };
    }

    tokenEvents.on("token-replaced", (event) => { if (event?.sessionPath === getSessionPath(scope) && socket) restart().catch(() => {}); });

    return { connect__Pascal__WebSocket: connect, disconnect__Pascal__WebSocket: disconnect, restart__Pascal__WebSocket: restart,
        set__Pascal__TickHandler: (handler) => { tickHandler = handler; }, subscribe__Pascal__Instrument: subscribeInstrument,
        unsubscribe__Pascal__Instrument: unsubscribeInstrument, get__Pascal__WsStatus: getStatus, scopeKey };
}

// Legacy platform socket retained for older non-tenant callers (same pattern as the other brokers).
const default__Pascal__Socket = create__Pascal__WebSocket({ tenantId: "platform", userId: "__platform_market_data__", accountKey: "primary", credentialScope: { type: "platform", id: "platform" } });
export const connect__Pascal__WebSocket = (...a) => default__Pascal__Socket.connect__Pascal__WebSocket(...a);
export const disconnect__Pascal__WebSocket = (...a) => default__Pascal__Socket.disconnect__Pascal__WebSocket(...a);
export const restart__Pascal__WebSocket = (...a) => default__Pascal__Socket.restart__Pascal__WebSocket(...a);
export const set__Pascal__TickHandler = (...a) => default__Pascal__Socket.set__Pascal__TickHandler(...a);
export const subscribe__Pascal__Instrument = (...a) => default__Pascal__Socket.subscribe__Pascal__Instrument(...a);
export const unsubscribe__Pascal__Instrument = (...a) => default__Pascal__Socket.unsubscribe__Pascal__Instrument(...a);
export const get__Pascal__WsStatus = (...a) => default__Pascal__Socket.get__Pascal__WsStatus(...a);
export default default__Pascal__Socket;
