//======================================================
// server/aliceblue/AliceBlueFeed.js
//
// Alice Blue Feed Adapter
//
// UI symbol:
//     RELIANCE
//
// Internal Alice Blue instrument:
//     NSE|TOKEN
//
// Responsibilities:
//     - Start / stop Alice Blue websocket
//     - Subscribe / unsubscribe
//     - Resolve normal UI symbols to NSE tokens
//     - Load historical candles
//     - Expose feed status
//======================================================

import { createAliceBlueWebSocket } from "./websocket.js";
import { logMarketDataEvent, logMarketDataTick } from "../utils/AJMarketDataLogger.js";

import {
	getAliceBlueHistory,
	getCacheFreshness
} from "./history.js";

import {
    getSessionId,
    getUserId
} from "./token.js";

import {
    resolveAliceBlueToken,
    getAliceBlueInstrumentInfo
} from "./symbolMaster.js";

//======================================================
// SYMBOL NORMALIZER
//======================================================

function normalizeSymbol(symbol) {

    if (
        symbol === undefined ||
        symbol === null
    ) {
        return null;
    }

    const value =
        String(symbol)
            .trim()
            .toUpperCase();

    if (!value) {
        return null;
    }

    //--------------------------------------------------
    // Already an Alice Blue instrument:
    //
    // NSE|2885
    //--------------------------------------------------

    if (value.includes("|")) {

        const parts =
            value.split("|");

        const exchange =
            String(
                parts[0] ?? ""
            )
                .trim()
                .toUpperCase();

        const token =
            String(
                parts[1] ?? ""
            )
                .trim();

        if (
            !exchange ||
            !token
        ) {
            return null;
        }

        return {
            exchange,
            token,
            key:
                `${exchange}|${token}`
        };
    }

    //--------------------------------------------------
    // Normal UI symbol such as:
    //
    // RELIANCE
    // NIFTY
    // BANKNIFTY
    //
    // Do NOT treat it as an already resolved
    // Alice Blue instrument.
    //--------------------------------------------------

    return null;
}

//======================================================
// FACTORY
//======================================================

export function createAliceBlueFeed() {

    let running = false;
    const sockets = new Map();
    const scopeIdentity = context => {
        const scope = context?.scope || context || {};
        if (!scope?.tenantId || !scope?.userId) throw new Error("[ALICEBLUE FEED] Authenticated tenant/user scope is required.");
        const accountKey = String(scope.accountKey || "primary").trim();
        if (!accountKey || accountKey.length > 128) throw new Error("[ALICEBLUE FEED] Invalid accountKey.");
        return { scope: { ...scope, accountKey }, key: `${scope.tenantId}:${scope.userId}:${accountKey}` };
    };
    const socketFor = context => {
        const identity = scopeIdentity(context);
        if (!sockets.has(identity.key)) sockets.set(identity.key, createAliceBlueWebSocket(identity.scope));
        return sockets.get(identity.key);
    };

    //==================================================
    // START
    //==================================================

    async function start(tickHandler, context = {}) {
        const { scope } = scopeIdentity(context);
        const sessionId = getSessionId(scope);
        const userId = getUserId(scope);
        if (!sessionId || !userId) throw new Error("[ALICEBLUE] Login required for selected account.");
        const socket = socketFor({ scope });
        if (typeof tickHandler === "function") socket.setTickHandler(tick => { logMarketDataTick("ALICEBLUE", tick, scope); tickHandler(tick); });
        try {
            await socket.connectAliceBlue();
            logMarketDataEvent("ALICEBLUE", "connection_started", { transport: "websocket" }, scope);
        } catch (error) {
            logMarketDataEvent("ALICEBLUE", "connection_failed", { message: String(error?.message ?? error).slice(0, 240) }, scope);
            throw error;
        }
        running = true;
        console.log("[ALICEBLUE FEED] Started scoped feed:", socket.scopeKey);
        return true;
    }

    //==================================================
    // STOP
    //==================================================

    async function stop(context = {}) {
        const identity = scopeIdentity(context);
        const socket = sockets.get(identity.key);
        if (socket) { await socket.disconnect(); logMarketDataEvent("ALICEBLUE", "disconnected", {}, identity.scope); sockets.delete(identity.key); }
        running = sockets.size > 0;
        console.log("[ALICEBLUE FEED] Stopped scoped feed:", identity.key);
        return true;
    }

    //==================================================
    // RESOLVE UI SYMBOL
    //==================================================

    function resolveInstrument(
        symbol
    ) {

        //------------------------------------------------
        // Case 1:
        //
        // Already resolved:
        //
        // NSE|2885
        //------------------------------------------------

        const existing =
            normalizeSymbol(
                symbol
            );

        if (existing) {

            return existing;
        }


        //------------------------------------------------
        // Case 2:
        //
        // Normal UI symbol:
        //
        // RELIANCE
        //------------------------------------------------

        const rawSymbol =
            String(
                symbol ?? ""
            )
                .trim()
                .toUpperCase();

        if (!rawSymbol) {

            throw new Error(
                "[ALICEBLUE] Symbol is required."
            );
        }

        //--------------------------------------------------
        // NO HARDCODED SYMBOL LIST.
        //
        // Cash/index cascade: NSE, then BSE (covers NIFTY/
        // BANKNIFTY/FINNIFTY/MIDCPNIFTY on NSE and SENSEX/
        // BANKEX on BSE) — resolved entirely from the
        // contract master via resolveAliceBlueToken(), which
        // already recognizes index contracts generically.
        //--------------------------------------------------

        const cashExchanges = ["NSE", "BSE"];

        let exchange = null;
        let token = null;

        for (const candidateExchange of cashExchanges) {

            const candidateToken =
                resolveAliceBlueToken(
                    candidateExchange,
                    rawSymbol
                );

            if (candidateToken) {
                exchange = candidateExchange;
                token = candidateToken;
                break;
            }
        }

        //--------------------------------------------------
        // OPTION / DERIVATIVE FALLBACK — NFO, then BFO.
        //--------------------------------------------------

        if (!token) {

            const derivativeExchanges = ["NFO", "BFO"];

            for (const derivativeExchange of derivativeExchanges) {

                const candidateToken =
                    resolveAliceBlueToken(
                        derivativeExchange,
                        rawSymbol
                    );

                if (candidateToken) {
                    exchange = derivativeExchange;
                    token = candidateToken;
                    break;
                }
            }
        }

        if (!token) {

            throw new Error(
                "[ALICEBLUE] Unable to resolve " +
                rawSymbol +
                " to an Alice Blue instrument token."
            );
        }

        const instrument = {
            exchange,
            token,
            key:`${exchange}|${token}`
        };

//        console.log(
//            "[ALICEBLUE] Symbol resolved:",
//            {
//                requested:rawSymbol,
//                exchange,
//                token,
//                resolved:instrument.key
//           }
//        );

        return instrument;
    }

    //==================================================
    // SUBSCRIBE
    //==================================================

    async function subscribe(
        symbol, context = {}
    ) {

		const instrument =
			resolveInstrument(
				symbol
			);

//        console.log(
//            "[ALICEBLUE FEED] Subscribe:",
//            {
//                requested:symbol,
//                exchange:instrument.exchange,
//                token:instrument.token,
//                key:instrument.key
//            }
//        );

        logMarketDataEvent("ALICEBLUE", "subscribe_requested", { symbol: instrument.key }, context?.scope || context || {});
        return socketFor(context).subscribe(instrument.key);
    }

    //==================================================
    // UNSUBSCRIBE
    //==================================================

    async function unsubscribe(
        symbol, context = {}
    ) {

        const instrument =
            normalizeSymbol(
                symbol
            );

        if (!instrument) {

            throw new Error(
                `[ALICEBLUE FEED] Invalid unsubscribe symbol "${symbol}". Expected EXCHANGE|TOKEN.`
            );
        }

//        console.log(
//            "[ALICEBLUE FEED] Unsubscribe:",
//            {
//                exchange:instrument.exchange,
//                token:instrument.token,
//                key:instrument.key
//            }
//        );

        logMarketDataEvent("ALICEBLUE", "unsubscribe", { symbol: instrument.key }, context?.scope || context || {});
        return socketFor(context).unsubscribe(instrument.key);
    }

    //==================================================
    // HISTORY
    //
    // Returns { candles, freshness, isIndex } — NOT a
    // bare array anymore. freshness comes straight from
    // the store (see history.js: getCacheFreshness) so
    // the frontend can render a "last synced" badge
    // instead of a hard error whenever there's anything
    // usable on disk, even if this particular call was a
    // pure store read with zero network activity.
    //==================================================

    async function getHistory(symbol, timeframe = "1m", scope, options = {}) {
        //------------------------------------------------
        // Resolve:
        // RELIANCE
        // into:
        // NSE|TOKEN
        //------------------------------------------------

		const instrument =
			resolveInstrument(
				symbol
			);

		//==================================================
		// INSTRUMENT METADATA
		//==================================================

		const instrumentInfo =
			getAliceBlueInstrumentInfo(
				instrument.key,
				instrument.exchange
			) || {};

		const historyIsIndex =
			instrumentInfo?.isIndex === true ||
			instrument.token === "26000" ||
			instrument.token === "26009" ||
			instrument.token === "26037" ||
			instrument.token === "26074";

		//------------------------------------------------
		// Initial chart history
		//
		// Only matters for the cold-start live call inside
		// getAliceBlueHistory() — once a key is tracked,
		// every subsequent read is a store hit and this
		// window is irrelevant. Kept conservative for the
		// same reason as before: no 7-day minute-data
		// blast on a symbol nobody's ever charted.
		//------------------------------------------------

		const to = Number.isFinite(Number(options?.to)) ? Number(options.to) : Date.now();

		const historyDays =
			timeframe === "1D" ||
			timeframe === "1d" ||
			timeframe === "D" ||
			timeframe === "day"
				? 365
				: 1;

		const from = Number.isFinite(Number(options?.from)) ? Number(options.from) :
			to -
			(
				historyDays *
				24 *
				60 *
				60 *
				1000
			);

//        console.log(
//            "[ALICEBLUE FEED] Loading chart history:",
//            {
//                requestedSymbol:symbol,
//                resolvedSymbol:instrument.key,
//                exchange:instrument.exchange,
//                token:instrument.token,
//                timeframe,
//                from,
//                to
//            }
//        );

		const candles =
			await getAliceBlueHistory({
				scope,
				exchange:instrument.exchange,
				token:instrument.token,
				timeframe,
				from,
				to,
				isIndex:historyIsIndex,
				exchangeSegment:instrumentInfo?.exchangeSegment ?? "",
				instrumentType: instrumentInfo?.instrumentType ?? "",
				forceRefresh: options?.forceRefresh === true

			});

		const freshness =
			getCacheFreshness({
				exchange:instrument.exchange,
				token:instrument.token,
				timeframe
			});

//        console.log(
//            "[ALICEBLUE FEED] Chart history received:",
//            {
//                symbol:instrument.key,
//                count:
//                    Array.isArray(candles)
//                        ? candles.length
//                        : 0,
//                freshness
//            }
//        );

        return {
            candles,
            freshness,
            isIndex: historyIsIndex
        };
    }

    //==================================================
    // STATUS
    //==================================================

    function getStatus(context = {}) {
        if (context?.scope || context?.tenantId) {
            const status = socketFor(context).getStatus();
            return { provider: "aliceblue", running, ...status };
        }
        const statuses = [...sockets.values()].map(socket => socket.getStatus());
        return { provider: "aliceblue", running, connected: statuses.some(x => x.connected), connecting: statuses.some(x => x.connecting), authenticated: statuses.some(x => x.authenticated), subscriptions: statuses.reduce((n,x)=>n+x.subscriptions,0), subscribedSymbols: statuses.flatMap(x=>x.subscribedSymbols || []) };
    }

    //==================================================
    // ADAPTER
    //==================================================

    return {

        name:"aliceblue",
        provider:"aliceblue",
        start,
        stop,
        connect:start,
        disconnect:stop,
        subscribe,
        unsubscribe,
        getHistory,
        getStatus,
        resolveInstrument
    };
}

//======================================================
// SINGLETON
//======================================================

const aliceBlueFeed =
    createAliceBlueFeed();

//======================================================
// EXPORT
//======================================================

export default aliceBlueFeed;
