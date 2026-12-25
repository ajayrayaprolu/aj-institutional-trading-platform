//======================================================
// server/feeds/FeedManager.js
//======================================================
//
// Central Market Data Feed Manager
//
// Responsibilities
//
// 1. Register available feeds
// 2. Select active feed
// 3. Start / stop active feed
// 4. Subscribe / unsubscribe symbols
// 5. Receive normalized ticks
// 6. Forward ticks to Candle Engine / Charts
//
// IMPORTANT
// ---------
// FeedManager does NOT contain provider-specific logic.
//
// FYERS logic     -> server/fyers/FyersFeed.js
// Alice Blue      -> server/aliceblue/AliceBlueFeed.js
// Upstox          -> server/upstox/UpstoxFeed.js
// Yahoo           -> server/yahoo/YahooFeed.ts
// Zerodha         -> server/zerodha/ZerodhaFeed.ts
// 
//                    Symbol Search
//                         │
//                         ▼
//                  Selected Symbol
//                         │
//                         ▼
//                ┌─────────────────┐
//                │   FeedManager   │
//                │                 │
//                │ active provider │
//                │ lifecycle       │
//                │ subscription    │
//                └────────┬────────┘
//                         │
//                         ▼
//                  ┌──────────────┐
//                  │ FeedRegistry │
//                  └──────┬───────┘
//                         │
//        ┌────────────────┼────────────────┐
//        ▼                ▼                ▼
//     Yahoo             FYERS          Alice Blue
//        │                │                │
//        │          provider adapter      │
//        │                │                │
//        └────────────────┼────────────────┘
//                         ▼
//                  normalizeTick()
//                         │
//                         ▼
//                  Normalized Tick
//                         │
//                         ▼
//                   Candle Engine
//                         │
//                         ▼
//                       Charts
//
//======================================================
// server/feeds/FeedManager.js
//======================================================
//
// Central Market Data Feed Manager
//
// Provider architecture:
//
// FeedManager
//     |
//     +--> FeedRegistry
//     |
//     +--> AliceBlueFeed
//     |       +--> websocket.js
//     |       +--> history.js
//     |
//     +--> FyersFeed
//     |
//     +--> YahooFeed
//     |
//     +--> UpstoxFeed
//     |
//     +--> ZerodhaFeed
//
// All provider ticks converge here before being
// forwarded to Candle Engine / Charts.
//
//======================================================

import {
    getFeed,
    getRegisteredFeeds
} from "./FeedRegistry.js";

//======================================================
// FEED MANAGER
//======================================================

export class FeedManager {

    constructor() {

        this.activeFeedName =
            null;

        this.activeFeed =
            null;

        this.running =
            false;

        this.tickListeners =
            new Set();

        this.providerRunning = new Set();
        this.providerSubscriptionCounts = new Map();

        // AliceBlue ticks are delivered by per-tenant/user/account feed instances.
        // Do not create or register a process-global unscoped socket bridge.
        this.aliceBlueTickBridgeInitialized = true;

    }

    //==================================================
    // GET FEED
    //==================================================

    getFeed(name) {

        return getFeed(name);

    }

    //==================================================
    // AVAILABLE FEEDS
    //==================================================

    getFeedNames() {

        return getRegisteredFeeds();

    }

    //==================================================
    // SELECT FEED
    //==================================================

    async setFeed(name) {

        const feedName =
            String(name ?? "")
                .trim()
                .toLowerCase();

        if (!feedName) {

            throw new Error(
                "[FEED MANAGER] Feed name is required."
            );

        }

        const feed =
            getFeed(feedName);

        if (!feed) {

            throw new Error(
                `[FEED MANAGER] Feed "${feedName}" is not registered.`
            );

        }

        if (
            this.activeFeedName ===
            feedName
        ) {

            return feed;

        }

        if (this.activeFeed) {

            await this.stopFeed(
                this.activeFeed
            );

        }

        this.activeFeedName =
            feedName;

        this.activeFeed =
            feed;

        this.running =
            false;

        console.log(
            "[FEED MANAGER] Selected:",
            feedName
        );

        return feed;

    }

    //==================================================
    // ACTIVE FEED
    //==================================================

    getActiveFeed() {

        return this.activeFeed;

    }

    getActiveFeedName() {

        return this.activeFeedName;

    }

    //==================================================
    // START
    //==================================================

    async start() {

        if (!this.activeFeed) {

            throw new Error(
                "[FEED MANAGER] No feed selected."
            );

        }

        if (this.running) {

            return;

        }

        if (
            typeof this.activeFeed.start ===
            "function"
        ) {

            await this.activeFeed.start(
                this.handleTick.bind(this)
            );

        }

        this.running =
            true;

        console.log(
            "[FEED MANAGER] Started:",
            this.activeFeedName
        );

    }

    //==================================================
    // STOP
    //==================================================

    async stop() {

        if (!this.activeFeed) {

            return;

        }

        await this.stopFeed(
            this.activeFeed
        );

        this.running =
            false;

    }

    //==================================================
    // STOP PROVIDER
    //==================================================

    async stopFeed(feed) {

        if (!feed) {

            return;

        }

        if (
            typeof feed.stop ===
            "function"
        ) {

            await feed.stop();

        }

        else if (
            typeof feed.disconnect ===
            "function"
        ) {

            await feed.disconnect();

        }

    }

    //==================================================
    // HISTORY
    //==================================================

    async getHistory(
        symbol,
        timeframe = "1m"
    ) {

        if (!this.activeFeed) {

            throw new Error(
                "[FEED MANAGER] No feed selected."
            );

        }

        if (
            typeof this.activeFeed.getHistory !==
            "function"
        ) {

            throw new Error(
                `[FEED MANAGER] Feed "${this.activeFeedName}" does not support getHistory().`
            );

        }

        return await this.activeFeed.getHistory(
            symbol,
            timeframe
        );

    }

    //==================================================
    // SUBSCRIBE
    //==================================================

    async subscribe(symbol) {

        if (!this.activeFeed) {

            throw new Error(
                "[FEED MANAGER] No feed selected."
            );

        }

        if (
            typeof this.activeFeed.subscribe !==
            "function"
        ) {

            throw new Error(
                `[FEED MANAGER] Feed "${this.activeFeedName}" does not support subscribe().`
            );

        }

        return await this.activeFeed.subscribe(
            symbol
        );

    }

    //==================================================
    // UNSUBSCRIBE
    //==================================================

    async unsubscribe(symbol) {

        if (!this.activeFeed) {

            throw new Error(
                "[FEED MANAGER] No feed selected."
            );

        }

        if (
            typeof this.activeFeed.unsubscribe !==
            "function"
        ) {

            throw new Error(
                `[FEED MANAGER] Feed "${this.activeFeedName}" does not support unsubscribe().`
            );

        }

        return await this.activeFeed.unsubscribe(
            symbol
        );

    }

    //==================================================
    // PROVIDER-SPECIFIC SUBSCRIPTION (independent of active chart feed)
    //==================================================

    async subscribeProvider(providerName, symbol, context = {}) {
        const provider = String(providerName || "").trim().toLowerCase();
        const feed = getFeed(provider);
        if (!feed || typeof feed.subscribe !== "function") throw new Error(`[FEED MANAGER] Provider ${provider} does not support subscriptions.`);

        // All authenticated broker feeds are tenant/user/account scoped.
        // Non-broker/public providers retain their historical shared lifecycle.
        const scopedProviders = new Set(["zerodha", "fyers", "aliceblue", "indstocks", "dhan"]);
        const scoped = scopedProviders.has(provider);
        const scope = context?.scope || null;
        if (scoped && (!scope?.tenantId || !scope?.userId)) {
            throw new Error(`[${provider.toUpperCase()} FEED] Authenticated tenant/user scope is required.`);
        }
        const accountKey = String(scope?.accountKey || "primary").trim();
        if (scoped && (!accountKey || accountKey.length > 128)) {
            throw new Error(`[${provider.toUpperCase()} FEED] Valid authenticated accountKey is required.`);
        }
        const normalizedScope = scoped ? { ...scope, accountKey } : null;
        const scopeKey = scoped
            ? `${String(normalizedScope.tenantId)}:${String(normalizedScope.userId)}:${accountKey}`
            : "shared";
        const runningKey = `${provider}:${scopeKey}`;
        const feedContext = { ...context, scope: normalizedScope, scopeKey };

        if (!this.providerRunning.has(runningKey)) {
            if (typeof feed.start === "function") {
                await feed.start(
                    tick => this.handleTick({
                        ...tick,
                        provider,
                        feedSource: provider,
                        ...(scoped ? { scope: normalizedScope, scopeKey } : {})
                    }),
                    feedContext
                );
            }
            this.providerRunning.add(runningKey);
        }

        const instrument = typeof feed.resolveInstrument === "function"
            ? await feed.resolveInstrument(symbol, feedContext)
            : null;
        const providerSymbol = instrument?.key || instrument?.tradingsymbol || instrument?.symbol || symbol;
        const resolved = await feed.subscribe(providerSymbol, { ...feedContext, instrument });
        const identity = instrument || resolved;
        const identityText = typeof identity === "string"
            ? identity
            : identity?.key || identity?.tradingsymbol || identity?.symbol || providerSymbol;
        const key = `${provider}:${scopeKey}:${String(identityText)}`;
        this.providerSubscriptionCounts.set(key, (this.providerSubscriptionCounts.get(key) || 0) + 1);
        return {
            provider,
            requestedSymbol: symbol,
            resolved: identity ?? resolved ?? providerSymbol,
            subscriptionKey: key,
            context: { scope: normalizedScope, scopeKey }
        };
    }

    async unsubscribeProvider(providerName, symbol, subscriptionKey, context = {}) {
        const provider = String(providerName || "").trim().toLowerCase();
        const feed = getFeed(provider);
        if (!feed || typeof feed.unsubscribe !== "function") return false;
        const scope = context?.scope || null;
        const scoped = ["zerodha", "fyers", "aliceblue", "indstocks", "dhan"].includes(provider);
        if (scoped && (!scope?.tenantId || !scope?.userId)) {
            throw new Error(`[${provider.toUpperCase()} FEED] Authenticated tenant/user scope is required for unsubscribe.`);
        }
        const scopeKey = scoped
            ? `${String(scope.tenantId)}:${String(scope.userId)}:${String(scope.accountKey || "primary")}`
            : "shared";
        const key = subscriptionKey || `${provider}:${scopeKey}:${String(symbol)}`;
        const count = this.providerSubscriptionCounts.get(key) || 0;
        if (count > 1) { this.providerSubscriptionCounts.set(key, count - 1); return true; }
        this.providerSubscriptionCounts.delete(key);
        await feed.unsubscribe(symbol, { ...context, scope, scopeKey });
        return true;
    }

    //==================================================
    // STOP A PROVIDER SCOPE (used during broker logout)
    //==================================================

    async stopProvider(providerName, context = {}) {
        const provider = String(providerName || "").trim().toLowerCase();
        const feed = getFeed(provider);
        if (!feed) return false;
        const scope = context?.scope || null;
        const scoped = ["zerodha", "fyers", "aliceblue", "indstocks", "dhan"].includes(provider);
        if (scoped && (!scope?.tenantId || !scope?.userId)) {
            throw new Error(`[${provider.toUpperCase()} FEED] Authenticated tenant/user scope is required for stop.`);
        }
        const scopeKey = scoped
            ? `${String(scope.tenantId)}:${String(scope.userId)}:${String(scope.accountKey || "primary")}`
            : "shared";
        const runningKey = `${provider}:${scopeKey}`;
        if (typeof feed.stop === "function") {
            await feed.stop({ ...context, scope, scopeKey });
        }
        this.providerRunning.delete(runningKey);
        const prefix = `${provider}:${scopeKey}:`;
        for (const key of this.providerSubscriptionCounts.keys()) {
            if (key.startsWith(prefix)) this.providerSubscriptionCounts.delete(key);
        }
        return true;
    }

    //==================================================
    // NORMALIZE / FORWARD TICK
    //==================================================

    handleTick(tick) {

        if (!tick) {

            return;

        }
        this.recordScopedTick(tick);

        const provider =
            String(
                tick.provider ??
                tick.feedSource ??
                tick.feed ??
                this.activeFeedName ??
                ""
            )
            .trim()
            .toLowerCase();

        const feedSource =
            tick.feedSource ??
            tick.feed ??
            tick.provider ??
            this.activeFeedName ??
            "";

        const normalizedTick = {

            ...tick,

            feedSource,

            provider,

            symbol:
                tick.symbol ??
                tick.tradingSymbol ??
                tick.providerSymbol ??
                "",

            exchange:
                tick.exchange ??
                tick.exchangeSegment ??
                "",

            providerSymbol: tick.providerSymbol ?? tick.symbol ?? tick.tradingSymbol ?? "",
            token: tick.token ?? tick.instrumentToken ?? "",
            securityId: tick.securityId ?? tick.securityID ?? "",
            instrumentKey: tick.instrumentKey ?? tick.key ?? "",

            time:
                tick.time ??
                tick.timestamp ??
                Date.now(),

            timestamp:
                tick.timestamp ??
                tick.time ??
                Date.now(),

            ltp:
                tick.ltp ??
                tick.lastPrice ??
                tick.close ??
                null,

            close:
                tick.close ??
                tick.ltp ??
                tick.lastPrice ??
                null,

            open:
                tick.open ??
                null,

            high:
                tick.high ??
                null,

            low:
                tick.low ??
                null,

            volume:
                tick.volume ??
                tick.volumeTraded ??
                0

        };

        if (process.env.AJ_DEBUG_TICKS === "1") console.log("[FEED MANAGER] TICK:",
            {
                provider:
                    normalizedTick.provider,

                symbol:
                    normalizedTick.symbol,

                exchange:
                    normalizedTick.exchange,

                ltp:
                    normalizedTick.ltp,

                time:
                    normalizedTick.time
            }
        );

        for (
            const listener
            of this.tickListeners
        ) {

            try {

                listener(
                    normalizedTick
                );

            }

            catch (error) {

                console.error(
                    "[FEED MANAGER] Tick listener error:",
                    error?.message ??
                    error
                );

            }

        }

    }

    //==================================================
    // LISTENER
    //==================================================

    onTick(listener) {

        if (
            typeof listener !==
            "function"
        ) {

            throw new Error(
                "[FEED MANAGER] Tick listener must be a function."
            );

        }

        this.tickListeners.add(
            listener
        );

        return () => {

            this.tickListeners.delete(
                listener
            );

        };

    }

    //==================================================
    // ALICE BLUE BRIDGE
    //==================================================

    //==================================================
    // STATUS
    //==================================================

    recordScopedTick(tick) {
        const scopeKey = tick?.scopeKey;
        if (!scopeKey) return;
        const provider = String(tick.provider ?? tick.feedSource ?? "").trim().toLowerCase();
        if (!provider) return;
        if (!this.scopedTickStats) this.scopedTickStats = new Map();
        const key = `${provider}|${scopeKey}`;
        const stats = this.scopedTickStats.get(key) || { ticks: 0, lastTickAt: 0, lastSymbol: "" };
        stats.ticks += 1;
        stats.lastTickAt = Date.now();
        stats.lastSymbol = String(tick.symbol ?? tick.instrumentKey ?? "").slice(0, 64);
        this.scopedTickStats.set(key, stats);
    }

    getScopedStatus(provider, scopeKey) {
        const name = String(provider).toLowerCase();
        const feedStarted = this.providerRunning.has(`${name}:${scopeKey}`);
        const prefix = `${name}:${scopeKey}:`;
        let subscriptions = 0;
        for (const [key, count] of this.providerSubscriptionCounts) {
            if (key.startsWith(prefix)) subscriptions += count;
        }
        const stats = this.scopedTickStats?.get(`${name}|${scopeKey}`) || null;
        const lastTickAgeSec = stats?.lastTickAt ? Math.round((Date.now() - stats.lastTickAt) / 1000) : null;
        let state = "no_feed";
        if (feedStarted) {
            if (!stats) state = "subscribed_no_ticks";
            else state = lastTickAgeSec !== null && lastTickAgeSec <= 30 ? "streaming" : "stale";
        }
        return { feedStarted, subscriptions, ticks: stats?.ticks ?? 0, lastTickAgeSec, lastSymbol: stats?.lastSymbol ?? null, state };
    }
    getStatus() {

        return {

            activeFeed:
                this.activeFeedName,

            running:
                this.running,

            availableFeeds:
                this.getFeedNames(),

            tickListeners:
                this.tickListeners.size,

            aliceBlueTickBridge:
                this.aliceBlueTickBridgeInitialized,

            scopedProviderSessions:
                this.providerRunning.size,

            providerSubscriptions:
                this.providerSubscriptionCounts.size

        };

    }

}

//======================================================
// SINGLETON
//======================================================

const feedManager =
    new FeedManager();

export default feedManager;