//======================================================
// server/indstocks/INDstocksFeed.js
//
// IndStocks Feed Adapter
//======================================================

import { getIndstocksHistory } from "./history.js";
import {
    getIndstocksContractBySymbol,
    getAllIndstocksSymbols,
    indstocksSymbolCount,
    getIndstocksSymbolStatus,
    loadContractMaster
} from "./symbolMaster.js";

import {
    resolveOptionContract
} from "../feeds/OptionContractResolver.ts";

import { createIndstocksWebSocket } from "./websocket.js";
import { logMarketDataEvent, logMarketDataTick } from "../utils/AJMarketDataLogger.js";

function normalizeSymbol(symbol) {

    const value = String(symbol ?? "").trim().toUpperCase();

    if (!value) return null;

    const match = value.match(/^([A-Z]+)_(\d+)$/);

    if (match) {
        return {
            exchange: match[1],
            securityId: match[2],
            key: `${match[1]}_${match[2]}`
        };
    }

    return null;

}

// Canonical option forms accepted from the UI / chart layer:
//   NIFTY 29SEP 23400 CE
//   NIFTY 29 SEP 23400 CE
//   CRUDEOIL 15OCT26 C7750
//   CRUDEOIL15OCT26C7750
const OPTION_PATTERN =
    /^([A-Z][A-Z0-9&.-]*?)\s*(\d{1,2})\s*([A-Z]{3})\s*(?:(\d{2}|\d{4})\s*([CP])\s*(\d+(?:\.\d+)?)|([0-9]+(?:\.\d+)?)\s*(CE|PE))$/;

export function createIndstocksFeed() {

    let running = false;
    const sockets = new Map();
    const scopeIdentity = context => {
        const scope = context?.scope || context || {};
        if (!scope?.tenantId || !scope?.userId) throw new Error("[INDSTOCKS FEED] Authenticated tenant/user scope is required.");
        const accountKey = String(scope.accountKey || "primary").trim();
        if (!accountKey || accountKey.length > 128) throw new Error("[INDSTOCKS FEED] Invalid accountKey.");
        return { scope: { ...scope, accountKey }, key: `${scope.tenantId}:${scope.userId}:${accountKey}` };
    };
    const socketFor = context => {
        const identity = scopeIdentity(context);
        if (!sockets.has(identity.key)) sockets.set(identity.key, createIndstocksWebSocket(identity.scope));
        return sockets.get(identity.key);
    };

    function resolveInstrument(symbol) {

        const existing = normalizeSymbol(symbol);

        if (existing) {
            return existing;
        }

        const rawSymbol = String(symbol ?? "").trim().toUpperCase();

        if (!rawSymbol) {
            throw new Error("[INDSTOCKS] Symbol is required.");
        }

        // Lazy-load safety net for cases where this module was imported
        // without going through the server's normal startup sequence
        // (e.g. a one-off script). getIndstocksSymbolStatus() is a cheap
        // in-memory check; loadContractMaster() reads+parses a ~98MB
        // file, so only call it when the master genuinely isn't loaded —
        // never unconditionally on every resolution.
		
        if (!getIndstocksSymbolStatus().loaded) {
            loadContractMaster();
        }

        const optionMatch = rawSymbol.match(OPTION_PATTERN);

        if (optionMatch) {

            const [
                ,
                underlying,
                expiryDay,
                expiryMonth,
                expiryYear,
                cpPrefix,
                mcxStrike,
                legacyStrike,
                legacyOptionType
            ] = optionMatch;

            const expiry = `${expiryDay}${expiryMonth}${expiryYear ?? ""}`;
            const strike = mcxStrike ?? legacyStrike;
            const optionType = cpPrefix
                ? (cpPrefix === "C" ? "CE" : "PE")
                : legacyOptionType;

            const canonical = {
                underlying,
                expiry,
                strike: Number(strike),
                optionType,
                ...(underlying === "CRUDEOIL" ? { exchange: "MCX" } : {})
            };

            // Single source of truth. If IndStocks option resolution
            // ever needs to change (format, fallback strategy, etc),
            // it changes in OptionContractResolver.ts ONLY — not here,
            // not by re-guessing a regex in this file.
			
            const resolved = resolveOptionContract("INDSTOCKS", canonical);

            if (resolved) {

                const exchange =
                    String(resolved.exchange ?? "").trim().toUpperCase();

                const securityId =
                    String(resolved.securityId ?? resolved.token ?? "").trim();

                if (exchange && securityId) {
					return {
						exchange,
						securityId,
						historyExchange:
                            exchange === "MCX"
                                ? "MCX"
                                : exchange === "BSE"
                                    ? "BFO"
                                    : "NFO",
						key: `${exchange}_${securityId}`
					};
                }
            }

            // ---- Resolution failed. Diagnose, don't guess. ----
            //
            // This tells you, in one shot, whether:
            //  (a) the instrument master never loaded (token/session
            //      issue upstream — no code fix here will help), or
            //  (b) the master IS loaded but the underlying has zero
            //      option contracts under this expiry/strike, or
            //  (c) the master IS loaded and has matches, but their
            //      expiry/strike field format differs from what the
            //      regex built (shown directly in the sample below).

            const status = getIndstocksSymbolStatus?.();
            const totalLoaded = indstocksSymbolCount?.();

            let sampleForUnderlying = [];

            try {
                const all = getAllIndstocksSymbols?.() ?? [];
                sampleForUnderlying = all
                    .filter(c =>
                        ["CE", "PE"].includes(String(c.optionType ?? "").toUpperCase()) &&
                        [c.underlying, c.symbolName, c.tradingSymbol, c.customSymbol]
                            .some(value => String(value ?? "").toUpperCase().includes(underlying))
                    )
                    .slice(0, 5)
                    .map(c => ({
                        expiry: c.expiry,
                        strike: c.strike,
                        optionType: c.optionType,
                        symbolName: c.symbolName,
                        tradingSymbol: c.tradingSymbol
                    }));
            } catch (_diagErr) {
                // Diagnostics must never crash resolution.
            }

            console.warn("[INDSTOCKS] Option resolution failed.", {
                searched: canonical,
                masterStatus: status,
                totalContractsLoaded: totalLoaded,
                sampleContractsForUnderlying: sampleForUnderlying
            });

            throw new Error(
                totalLoaded === 0
                    ? `[INDSTOCKS] Unable to resolve ${rawSymbol} — instrument master has 0 contracts loaded. This is a data-load problem (check token/session), not a symbol-format problem.`
                    : `[INDSTOCKS] Unable to resolve ${rawSymbol} to an IndStocks instrument. Check console for sampleContractsForUnderlying and compare its expiry/strike format to what was searched: ${JSON.stringify(canonical)}.`
            );
        }

        // Non-option: equity / index / raw broker symbol.
        // Honour an explicit exchange prefix first; otherwise try an exact
        // MCX master match before the legacy NSE/BSE fallbacks. This resolves
        // commodity underlyings/futures without guessing a security id.
        const explicitExchangeMatch = rawSymbol.match(/^(MCX|NSE|BSE)\s*:\s*(.+)$/);
        const requestedExchange = explicitExchangeMatch?.[1] ?? "";
        const lookupSymbol = explicitExchangeMatch?.[2]?.trim() ?? rawSymbol;
        const contract =
            (requestedExchange
                ? getIndstocksContractBySymbol(lookupSymbol, requestedExchange)
                : null) ??
            getIndstocksContractBySymbol(lookupSymbol, "MCX") ??
            getIndstocksContractBySymbol(lookupSymbol, "") ??
            getIndstocksContractBySymbol(lookupSymbol, "NSE") ??
            getIndstocksContractBySymbol(lookupSymbol, "BSE");

        if (!contract) {
            throw new Error(
                `[INDSTOCKS] Unable to resolve ${rawSymbol} to an IndStocks instrument.`
            );
        }

        return {
            exchange: contract.exchange,
            securityId: contract.securityId,
            key: `${contract.exchange}_${contract.securityId}`
        };
    }

    async function start(tickHandler, context = {}) {
        const socket = socketFor(context);
        if (typeof tickHandler === "function") socket.setIndstocksTickHandler(tick => { logMarketDataTick("INDSTOCKS", tick, context?.scope || context || {}); tickHandler(tick); });
        await socket.connectIndstocksWebSocket();
        logMarketDataEvent("INDSTOCKS", "connection_started", { transport: "websocket" }, context?.scope || context || {});
        running = true;
        console.log("[INDSTOCKS FEED] Started scoped feed:", socket.scopeKey);
        return true;
    }

    async function stop(context = {}) {
        const identity = scopeIdentity(context);
        const socket = sockets.get(identity.key);
        if (socket) { socket.disconnectIndstocksWebSocket(); logMarketDataEvent("INDSTOCKS", "disconnected", {}, identity.scope); sockets.delete(identity.key); }
        running = sockets.size > 0;
        console.log("[INDSTOCKS FEED] Stopped scoped feed:", identity.key);
    }

    async function subscribe(symbol, context = {}) {

        const instrument = resolveInstrument(symbol);

        const contract =
            getIndstocksContractBySymbol(instrument.key, "") ??
            getIndstocksContractBySymbol(instrument.key, instrument.exchange);

        const wsInstrument = socketFor(context).subscribeIndstocksInstrument({
            exchange: instrument.exchange,
            securityId: instrument.securityId,
            instrumentType: contract?.instrumentType ?? "",
            optionType: contract?.optionType ?? "",
            tradingSymbol: contract?.tradingSymbol ?? contract?.symbolName ?? contract?.customSymbol ?? ""
        });

        logMarketDataEvent("INDSTOCKS", "subscribe_requested", { symbol: instrument.key, exchange: instrument.exchange }, context?.scope || context || {});
        console.log("[INDSTOCKS FEED] Subscribe:", instrument, "->", wsInstrument);

        return instrument;

    }

    async function unsubscribe(symbol, context = {}) {

        const instrument = normalizeSymbol(symbol);

        if (!instrument) {
            throw new Error(`[INDSTOCKS FEED] Invalid unsubscribe symbol "${symbol}".`);
        }

        const contract =
            getIndstocksContractBySymbol(instrument.key, "") ??
            getIndstocksContractBySymbol(instrument.key, instrument.exchange);

        socketFor(context).unsubscribeIndstocksInstrument({
            exchange: instrument.exchange,
            securityId: instrument.securityId,
            instrumentType: contract?.instrumentType ?? "",
            optionType: contract?.optionType ?? "",
            tradingSymbol: contract?.tradingSymbol ?? contract?.symbolName ?? contract?.customSymbol ?? ""
        });

        logMarketDataEvent("INDSTOCKS", "unsubscribe", { symbol: instrument.key, exchange: instrument.exchange }, context?.scope || context || {});
        console.log("[INDSTOCKS FEED] Unsubscribe:", instrument);

    }

    async function getHistory(symbol, timeframe = "1m", scope, options = {}) {

		const instrument = resolveInstrument(symbol);
		const to = Number.isFinite(Number(options?.to)) ? Number(options.to) : Date.now();
		const historyDays =
			timeframe === "1D" ||
			timeframe === "1d" ||
			timeframe === "D" ||
			timeframe === "day"
				? 365
				: 7;
		
		const from = Number.isFinite(Number(options?.from)) ? Number(options.from) : to - historyDays * 24 * 60 * 60 * 1000;

        console.log("[INDSTOCKS FEED] Loading history:", { symbol, instrument, timeframe, from, to });

		const historyExchange =
			instrument.historyExchange ??
			(() => {
		
				const contract =
					getIndstocksContractBySymbol(
						instrument.key,
						instrument.exchange
					);
		
				const isOption =
					contract?.optionType === "CE" ||
					contract?.optionType === "PE";
		
				if (isOption) {
                    if (instrument.exchange === "MCX") return "MCX";
                    return instrument.exchange === "BSE" ? "BFO" : "NFO";
                }
		
				return instrument.exchange;
			})();
		
		const candles = await getIndstocksHistory({
                        exchange: historyExchange,
                        securityId: instrument.securityId,
                        timeframe,
                        from,
                        to,
                        scope,
                        forceRefresh: options?.forceRefresh === true
                });

        console.log("[INDSTOCKS FEED] History received:", { symbol: instrument.key, count: candles.length });

        return candles;

    }

    function getStatus(context = {}) {
        if (context?.scope || context?.tenantId) {
            const wsStatus = socketFor(context).getIndstocksWsStatus();
            return { provider: "indstocks", running, connected: wsStatus.connected, connecting: wsStatus.connecting, authenticated: wsStatus.connected, subscriptions: wsStatus.subscriptions, subscribedSymbols: wsStatus.subscribedInstruments };
        }
        const statuses = [...sockets.values()].map(socket => socket.getIndstocksWsStatus());
        return { provider: "indstocks", running, connected: statuses.some(x=>x.connected), connecting: statuses.some(x=>x.connecting), authenticated: statuses.some(x=>x.connected), subscriptions: statuses.reduce((n,x)=>n+x.subscriptions,0), subscribedSymbols: statuses.flatMap(x=>x.subscribedInstruments || []) };
    }

    return {
        name: "indstocks",
        provider: "indstocks",
        start,
        stop,
        connect: start,
        disconnect: stop,
        subscribe,
        unsubscribe,
        getHistory,
        getStatus,
        resolveInstrument
    };

}

const indstocksFeed = createIndstocksFeed();

export default indstocksFeed;
