//======================================================
// server/fyers/FyersFeed.js
// Scoped FYERS market-data feed adapter.
//======================================================
import { getHistory as getFyersHistory } from "./history.js";
import { resolveFyersSymbol } from "./symbolMaster.js";
import { getAppId, getAccessToken, isLoggedIn } from "./token.js";
import { createScopedFyersWebSocket } from "./websocket.js";
import { logMarketDataEvent, logMarketDataTick } from "../utils/AJMarketDataLogger.js";

function scopeIdentity(context = {}) {
    const scope = context?.scope || null;
    if (!scope) return "legacy";
    if (!scope.tenantId || !scope.userId) {
        throw new Error("[FYERS FEED] Complete authenticated tenant/user scope is required.");
    }
    return `${String(scope.tenantId)}:${String(scope.userId)}:${String(scope.accountKey || "primary")}`;
}

export class FyersFeed {
    constructor() {
        this.name = "fyers";
        this.running = false;
        this.tickCallback = null;
        this.subscriptions = new Set();
        this.scopeStates = new Map();
    }

    isConfigured(scope = null) {
        return Boolean(getAppId(scope) && getAccessToken(scope));
    }

    async start(onTick, context = {}) {
        const key = scopeIdentity(context);
        const existing = this.scopeStates.get(key);
        if (existing) {
            if (typeof onTick === "function") existing.tickCallback = onTick;
            return;
        }

        const scope = context?.scope || null;
        if (!isLoggedIn(scope)) {
            throw new Error(scope
                ? "[FYERS] No valid FYERS session exists for this authenticated tenant/user/account. Reconnect FYERS in Integrations & Settings."
                : "[FYERS] Legacy FYERS session is not available.");
        }
        if (typeof onTick !== "function") {
            throw new Error("[FYERS] Feed tick callback is required.");
        }

        const state = {
            client: null,
            tickCallback: onTick,
            subscriptions: new Set(),
            context: { ...context, scope }
        };
		state.client = createScopedFyersWebSocket(scope, tick => {
			logMarketDataTick("FYERS", tick, scope || {});
			if (typeof state.tickCallback === "function") state.tickCallback(tick);
		}, {
			onStatus: ({ status, detail }) => {
				const eventName = ({
					connected: "connected",
					disconnected: "disconnected",
					"socket-error": "socket_error",
					error: "worker_start_error",
					"worker-error": "worker_error",
					"worker-exit": "worker_exit",
					"restart-failed": "restart_failed",
                    "reconnect-scheduled": "reconnect_scheduled",
                    "subscriptions-applied": "subscribe_sent"
				})[status] || "transport_status";
		
				logMarketDataEvent("FYERS", eventName, {
					transport: "worker",
					status,
					detail: String(detail || "").slice(0, 240)
				}, scope || {});
			}
		});
        this.scopeStates.set(key, state);
        try {
            await state.client.connect();
            this.running = true;
            this.tickCallback = onTick;
            logMarketDataEvent("FYERS", "connection_started", { transport: "worker" }, scope || {});
            console.log(`[FYERS] Scoped feed started (${scope ? "authenticated account" : "legacy"}).`);
        } catch (error) {
            this.scopeStates.delete(key);
            await state.client.close();
            throw error;
        }
    }

    async stop(context = {}) {
        // FeedManager's active-feed lifecycle uses the legacy (unscoped) key.
        // Provider-specific WebSocket subscriptions for authenticated users
        // are independent and are closed by their own unsubscribe/connection.
        const key = context?.scope ? scopeIdentity(context) : "legacy";
        const state = this.scopeStates.get(key);
        if (!state) return;
        await state.client.close();
        this.scopeStates.delete(key);
        if (key === "legacy") {
            this.running = false;
            this.tickCallback = null;
            this.subscriptions.clear();
        }
        console.log(`[FYERS] Scoped feed stopped (${key === "legacy" ? "legacy" : "authenticated account"}).`);
    }

    async getHistory(symbol, timeframe = "1m", options = {}) {
        const fyersSymbol = resolveFyersSymbol(symbol);
        return getFyersHistory(fyersSymbol, timeframe, options);
    }

    async subscribe(symbol, context = {}) {
        const key = scopeIdentity(context);
        const state = this.scopeStates.get(key);
        if (!state) throw new Error("[FYERS FEED] Scoped feed was not started before subscribe.");
        const fyersSymbol = resolveFyersSymbol(symbol);
        state.subscriptions.add(fyersSymbol);
        if (key === "legacy") this.subscriptions.add(fyersSymbol);
        state.client.subscribe(fyersSymbol);
        logMarketDataEvent("FYERS", "subscribe_requested", { symbol: fyersSymbol }, context?.scope || {});
        console.log("[FYERS] Scoped subscription registered:", fyersSymbol);
        return fyersSymbol;
    }

    async unsubscribe(symbol, context = {}) {
        const key = scopeIdentity(context);
        const state = this.scopeStates.get(key);
        if (!state) return resolveFyersSymbol(symbol);
        const fyersSymbol = resolveFyersSymbol(symbol);
        state.subscriptions.delete(fyersSymbol);
        if (key === "legacy") this.subscriptions.delete(fyersSymbol);
        state.client.unsubscribe(fyersSymbol);
        logMarketDataEvent("FYERS", "unsubscribe", { symbol: fyersSymbol }, context?.scope || {});
        console.log("[FYERS] Scoped subscription removed:", fyersSymbol);
        return fyersSymbol;
    }

    getStatus(context = {}) {
        const key = context?.scope ? scopeIdentity(context) : "legacy";
        const state = this.scopeStates.get(key);
        if (state) {
            return {
                name: this.name,
                running: true,
                connected: state.client.connected,
                connecting: Boolean(state.client.worker && !state.client.connected),
                reconnecting: Boolean(state.client.restartTimer),
                workerReady: Boolean(state.client.ready),
                subscriptions: state.subscriptions.size,
                subscribedSymbols: [...state.subscriptions],
                scope: key === "legacy" ? "legacy" : "authenticated"
            };
        }
        return { name: this.name, running: false, connected: false, subscriptions: 0, scope: key === "legacy" ? "legacy" : "authenticated" };
    }
}

export function createFyersFeed() {
    return new FyersFeed();
}

const fyersFeed = createFyersFeed();
export default fyersFeed;

