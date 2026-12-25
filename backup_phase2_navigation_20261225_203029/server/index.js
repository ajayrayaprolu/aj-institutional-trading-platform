/**
 * ============================================================================
 * AJ v2  Institutional Trading Terminal
 * File: server/index.js  NPM Server INDEX Page
 * ============================================================================
 *
 * PURPOSE
 *   Main backend entry point for the AJ v2 trading platform.
 *
 * RESPONSIBILITIES
 *   1. Load environment variables and initialize Express middleware.
 *   2. Register broker and market-data feed adapters.
 *   3. Mount broker-specific options, symbols, login, and history routes.
 *   4. Provide normalized market-data APIs for the frontend.
 *   5. Initialize instrument databases and broker symbol masters.
 *   6. Serve the application over HTTPS and accept WebSocket connections.
 *
 * ARCHITECTURAL NOTES
 *   - Broker-specific logic remains in its respective module.
 *   - This file coordinates routes, initialization, and server lifecycle.
 *   - Broker fallbacks must preserve the existing response contracts.
 *   - Scheduled symbol refreshes are started by their respective modules.
 *   - TLS certificates are required for HTTPS startup.
 *
 * AJ v2 VERSION: 2.0.0
 * ============================================================================
 */

// Normalize backend console calls before provider modules start logging.
import { getDeploymentInfo } from "./utils/publicOrigin.js";
import "./utils/singleLineConsole.js";

// ---------------------------------------------------------------------------
// Process-level flags
// Prevent repetitive fallback and persistence warnings during polling.
// ---------------------------------------------------------------------------

let hasLoggedZerodhaFyersFallbackSuccess = false;
let hasLoggedZerodhaFallbackPersistenceSkipped = false;
let hasLoggedMissingZerodhaInstrument = false;

// ---------------------------------------------------------------------------
// Environment configuration
// ---------------------------------------------------------------------------

import dotenv from "dotenv";

dotenv.config();

console.log("=================================");
console.log("AJALGOHOMES ENVIRONMENT CHECK");
console.log("=================================");

// ---------------------------------------------------------------------------
// Node.js and third-party dependencies
// ---------------------------------------------------------------------------

import { timingSafeEqual } from "node:crypto";
import { beginScopedBrokerLogin, requireScopedBrokerCallback, saveScopedBrokerSession, resolveBrokerSessionScope, peekPendingBrokerState, getScopedBrokerSession } from "./brokerexecution/scopedBrokerSessions.js";
import { resolveOpenerOrigin } from "./utils/requestOrigin.js";
import { startEventLoopWatch } from "./utils/eventLoopWatch.js"; // AJ-EVENT-LOOP-WATCH-V1
startEventLoopWatch();
import { scopeForHistoryFallback } from "./utils/historyFallbackScope.js";
import express from "express";
import compression from "compression";
import createExecutionRouter from "./brokerexecution/routes.js";
import authRoutes from "./uiauth/authRoutes.js";
import brokerReadonlyRouter, { invalidateBrokerReadonlyCache } from "./brokerexecution/readonlyBrokerRoutes.js";
import { createLivePortfolioRouter } from "./brokerexecution/livePortfolioRoutes.js"; // AJ_LIVE_PORTFOLIO_V1
import marketAnalysisRouter from "./brokerexecution/marketAnalysisRoutes.js";
import generateTradeSetupRoute from "./brokerexecution/generateTradeSetupRoute.js";
import brokerConfigRouter from "./brokerexecution/brokerConfigRoutes.js";
import backendLogRouter from "./utils/backendLogRoutes.js";
import { createMasterDataAlertRouter, startMasterDataAlertWatcher } from "./utils/masterdataalert.mjs"; // AJ_MASTER_DATA_ALERT_V1
import { startNotificationCleanup } from "./utils/notificationCleanup.js"; // AJ_NOTIFICATION_CLEANUP_V1
const executionRouter = createExecutionRouter();
import marketDiagnosticRoutes from "./utils/marketDiagnosticRoutes.js";
import { startCandleHistorySyncScheduler } from "./utils/candleHistorySyncScheduler.js";
import { startGiftNiftyQuotePolling } from "./brokerexecution/giftNiftyQuote.js";
import aiProviderRoutes from "./brokerexecution/aiProviderRoutes.js"; // AJ_CustomAIProviders
import strategyRoutes from "./strategystore/strategyRoutes.js";
import https from "https";
import http from "node:http";
import fs from "fs";
import path from "path";
import cors from "cors";
import axios from "axios";
import Database from "better-sqlite3";
import { WebSocketServer } from "ws";

// ---------------------------------------------------------------------------
// Shared market-data infrastructure
// ---------------------------------------------------------------------------

import { registerFeed } from "./feeds/FeedRegistry.js";
import feedManager from "./feeds/FeedManager.js";
import { createZerodhaFeed } from "./zerodha/ZerodhaFeed.js";

// ===========================================================================
// ZERODHA  Instruments, history, authentication, and candle persistence
// ===========================================================================

import { searchSymbols } from "./zerodha/symbolMaster.js";

import {
    initializeInstrumentDatabase
} from "./zerodha/instruments/InstrumentDatabase.js";

import {
    initializeInstrumentSynchronizer,
    startInstrumentSynchronization
} from "./zerodha/instruments/InstrumentSynchronizer.js";

import {
    registerLoginRoutes,
    getLoginUrl as getZerodhaLoginUrl
} from "./zerodha/login.js";

import {
    registerTokenRoutes,
    isLoggedIn as isZerodhaLoggedIn
} from "./zerodha/token.js";

import {
    getAllInstruments,
    instrumentCount,
    getInstrument,
    getByTradingSymbol
} from "./zerodha/instruments/instruments.js";

import {
    getHistoricalData
} from "./zerodha/history.js";

import {
    upsertCandles as upsertZerodhaCandles,
    zerodhaCandleDatabasePath
} from "./zerodha/ZerodhaCandleDatabase.js";

// ===========================================================================
// YAHOO Symbol catalog and market-data feed
// ===========================================================================

import {
    searchYahooSymbols
} from "./yahoo/YahooSymbolCatalog.js";

import {
    createYahooFeed
} from "./yahoo/YahooFeedAdapter.js";

// ===========================================================================
// BINANCE Market-data feed
// ===========================================================================

import {
    createBinanceFeed
} from "./binance/BinanceFeedAdapter.js";

// ===========================================================================
// DELTA EXCHANGE Market-data feed
// ===========================================================================

import {
    createDeltaExchangeFeed
} from "./deltaexchange/DeltaExchangeFeedAdapter.js";

// ===========================================================================
// FYERS Feed, authentication, history, symbols, and equity master
// ===========================================================================

import {
    createFyersFeed
} from "./fyers/FyersFeed.js";

import {
    generateLoginUrl as generateFyersLoginUrl,
    consumeLoginState as consumeFyersLoginState,
    exchangeAuthCode as exchangeFyersAuthCode,
    refreshAccessToken as refreshFyersAccessToken,
    getLoginStatus as getFyersLoginStatus,
    logout as fyersLogout
} from "./fyers/login.js";

import {
    isLoggedIn as isFyersLoggedIn,
    getRefreshToken as getFyersRefreshToken
} from "./fyers/token.js";

import {
    getHistory as getFyersHistory
} from "./fyers/history.js";

import {
    resolveFyersSymbol,
    initializeFyersSymbolMaster,
    getFyersContractByTicker,
    getFyersOptionContract,
    startFyersSymbolRefresh
} from "./fyers/symbolMaster.js";

import fyersOptionsRouter from "./fyers/optionsRoute.js";
import { createOiProfileHandler } from "./oiProfile/oiProfileRoute.js";
import { OI_PROVIDERS } from "./oiProfile/providers.js";
import { createOiCheckHandler } from "./oiProfile/oiCheck.js";
import fyersEquitySearchRouter from "./fyers/equitySearchRoute.js";

import {
    initializeFyersEquityMaster,
    startFyersEquityRefresh
} from "./fyers/equityMaster.js";

// ===========================================================================
// ALICE BLUE Feed, authentication, options, symbols, and synchronization
// ===========================================================================

import {
    generateLoginUrl as generateAliceBlueLoginUrl,
    exchangeAuthCode as exchangeAliceBlueAuthCode,
    loginFromRedirectUrl as aliceBlueLoginFromRedirectUrl,
    logout as aliceBlueLogout,
    getLoginStatus as getAliceBlueLoginStatus
} from "./aliceblue/login.js";

import {
    createAliceBlueFeed
} from "./aliceblue/AliceBlueFeed.js";

import {
    initializeAliceBlueSymbols,
    getAliceBlueContractBySymbol,
    startSymbolRefresh
} from "./aliceblue/symbolMaster.js";

import aliceBlueOptionsRouter from "./aliceblue/optionsRoute.js";
import aliceBlueEquitySearchRouter from "./aliceblue/equitySearchRoute.js";
import deltaExchangeOptionsRouter from "./deltaexchange/optionsRoute.js";

import {
    startAliceBlueSync
} from "./aliceblue/syncWorker.js";

import {
    getTokenStatus as getAliceBlueTokenStatus,
    getAppCode as getAliceBlueAppCode,
    getCredentialDiagnostics as getAliceBlueCredentialDiagnostics
} from "./aliceblue/token.js";

// ===========================================================================
// INDSTOCKS  Feed, symbol master, token status, and options
// ===========================================================================

import {
    createIndstocksFeed
} from "./indstocks/INDstocksFeed.js";
import {
    createDhanFeed
} from "./dhan/DhanFeed.js";

import {
    initializeIndstocksSymbols,
    startSymbolRefresh as startIndstocksSymbolRefresh,
    loadContractMaster,
    downloadContractMaster,
    getIndstocksSymbolStatus,
    getAllIndstocksSymbols,
    searchIndstocksOptions
} from "./indstocks/symbolMaster.js";
import {
    initializeDhanSymbols,
    startSymbolRefresh as startDhanSymbolRefresh,
    loadContractMaster as loadContractMasterDhan,
    downloadContractMaster as downloadContractMasterDhan,
    getDhanSymbolStatus,
    getAllDhanSymbols,
    searchDhanOptions
} from "./dhan/symbolMaster.js";

import {
    getAccessToken as getIndstocksAccessToken,
    refreshToken as refreshIndstocksToken,
    logout as logoutIndstocksToken,
    getTokenStatus as getIndstocksTokenStatus
} from "./indstocks/token.js";
import {
    getAccessToken as getDhanAccessToken,
    refreshToken as refreshDhanToken,
    logout as logoutDhanToken,
    getTokenStatus as getDhanTokenStatus
} from "./dhan/token.js";

import indstocksOptionsRouter from "./indstocks/optionsRoute.js";
import dhanOptionsRouter from "./dhan/optionsRoute.js";
import indstocksEquitySearchRouter from "./indstocks/equitySearchRoute.js";
import dhanEquitySearchRouter from "./dhan/equitySearchRoute.js";

// ===========================================================================
// ZERODHA ROUTERS AND TELEGRAM NOTIFICATIONS
// ===========================================================================

import zerodhaOptionsRouter from "./zerodha/optionsRoute.js";
import zerodhaEquitySearchRouter from "./zerodha/equitySearchRoute.js";
import telegramRoute from "./telegram/telegramRoute.js";

// ---------------------------------------------------------------------------
// Application configuration
// ---------------------------------------------------------------------------
const app = express();
// AJ_PO_TRACE_V1 BEGIN -- opt-in diagnostics; disabled unless AJ_PO_TRACE=1.
const __poTraceEnabled = process.env.AJ_PO_TRACE === "1";
const __poTraceLog = path.join(process.cwd(), ".logs", "po-diagnostics.log");
const __poTraceWrite = (message) => {
  if (!__poTraceEnabled) return;
  try {
    fs.mkdirSync(path.dirname(__poTraceLog), { recursive: true });
    // Keep the diagnostic file bounded. Rotate once it grows beyond 5 MB.
    try {
      if (fs.existsSync(__poTraceLog) && fs.statSync(__poTraceLog).size > 5 * 1024 * 1024) {
        const rotated = __poTraceLog + ".1";
        try { fs.rmSync(rotated, { force: true }); } catch {}
        fs.renameSync(__poTraceLog, rotated);
      }
    } catch {}
    fs.appendFileSync(__poTraceLog, new Date().toISOString() + " " + message + "\\n", "utf8");
  } catch {}
};

if (__poTraceEnabled) {
  console.warn("[AJ PO TRACE] ENABLED; writing to .logs/po-diagnostics.log");
  __poTraceWrite("TRACE_START pid=" + process.pid + " cwd=" + process.cwd());
  app.use((req, res, next) => {
    const requestPath = String(req.originalUrl || req.url || "").split("?")[0];
    if (!requestPath.startsWith("/api/execution")) return next();
    const startedAt = Date.now();
    const id = Math.random().toString(36).slice(2, 6);
    __poTraceWrite("ARRIVED " + id + " " + req.method + " " + requestPath + " broker=" + String(req.query?.broker ?? "") + " cookie=" + Boolean(req.headers.cookie));
    res.on("finish", () => __poTraceWrite("DONE " + id + " " + requestPath + " status=" + res.statusCode + " " + (Date.now() - startedAt) + "ms"));
    res.on("close", () => { if (!res.writableFinished) __poTraceWrite("ABORTED " + id + " " + requestPath + " after " + (Date.now() - startedAt) + "ms"); });
    for (const ms of [1500, 7000]) {
      setTimeout(() => {
        if (res.writableEnded) return;
        __poTraceWrite("STALL " + id + " " + requestPath + " at " + ms + "ms | ajUser=" + Boolean(req.ajUser) + " reqUser=" + Boolean(req.user) + " scope=" + Boolean(req.executionScope) + " route=" + String(req.route?.path ?? "-") + " baseUrl=" + String(req.baseUrl ?? "") + " headersSent=" + res.headersSent + " reqComplete=" + req.complete + " sockDestroyed=" + Boolean(req.socket?.destroyed));
      }, ms).unref();
    }
    next();
  });
}

// AJ_PO_TRACE_V1 END

// AJ_TELEGRAM_USER_SCOPE_V1: Telegram is mounted further down (after cors/json), behind requireAuth,
// because settings are per user (server/telegram/telegramRoute.js).

app.use(cors());
app.use(express.json());

//import { registerAJSpotSniperLog } from "./utils/ajSpotSniperLog.js";
//registerAJSpotSniperLog(app);

// AJ_APP_AUTH_V1  authenticate application users before exposing account resources.
app.use("/api/auth", authRoutes);

// AJ_DIAG_20261104 -- authenticated market diagnostics sink.
app.use("/api/market-diag", marketDiagnosticRoutes);

// AJ_MASTER_DATA_ALERT_V1 BEGIN -- broker master-contract update alerts (tails .logs/backend.log; bell + header badges)
startMasterDataAlertWatcher();
app.use("/api/master-data-alerts", authRoutes.requireAuth, createMasterDataAlertRouter());
app.use("/api/telegram", authRoutes.requireAuth, telegramRoute);

// AJ_MASTER_DATA_ALERT_V1 END
app.use(
    "/api/broker-readonly",
    authRoutes.requireAuth,
    authRoutes.requireBrokerFromPath,
    brokerReadonlyRouter
);

// AJ_LIVE_PORTFOLIO_V1 BEGIN -- per-user live portfolio route on the same middleware chain as /api/broker-readonly
app.use("/api/live-portfolio",
  (req, _res, next) => {
    if (process.env.AJ_HTTP_TRACE === "1") {
      console.info(`[LIVE PORTFOLIO HTTP] incoming ${req.method} ${req.path} broker=${String(req.query?.broker ?? req.body?.broker ?? "unknown").toLowerCase()}`);
    }
    next();
  },
  authRoutes.requireAuth,
  createLivePortfolioRouter());
// AJ_LIVE_PORTFOLIO_V1 END

// AJ_STRATEGY_ROUTES_V1  authenticated strategy persistence.
app.use(
    "/api/strategies",
    authRoutes.requireAuth,
    strategyRoutes
);

// AJ_STRATEGY_BOTS_V1  automated strategy bot engine (paper + live).
import { default as mountStrategyBots } from "./strategyBots/mount.js";
await mountStrategyBots(app);

const consumedStartupOAuthNonces = new Set();

app.use((req, res, next) => {
  // The launcher may start broker OAuth once per broker, using a short-lived
  // nonce and a loopback-only request. Normal login requests remain AJ-authenticated.
  const startupBroker = req.method === "GET"
    ? String(req.path || "").match(/^\/api\/(fyers|aliceblue|zerodha)\/login$/i)?.[1]?.toUpperCase()
    : null;
  if (startupBroker) {
    const expected = process.env["AJ_STARTUP_OAUTH_NONCE_" + startupBroker] || "";
    const supplied = String(req.query?.startupNonce || "");
    const expiresAt = Number(process.env.AJ_STARTUP_OAUTH_NONCE_EXPIRES || 0);
    const remoteAddress = String(req.socket?.remoteAddress || "").toLowerCase();
    const isLoopback = remoteAddress === "127.0.0.1" || remoteAddress === "::1" || remoteAddress === "::ffff:127.0.0.1";
    let nonceMatches = false;
    if (expected && supplied && expected.length === supplied.length) {
      try {
        nonceMatches = timingSafeEqual(Buffer.from(expected), Buffer.from(supplied));
      } catch {}
    }
    const consumedKey = startupBroker + ":" + expected;
    if (isLoopback && expiresAt > Date.now() && nonceMatches && !consumedStartupOAuthNonces.has(consumedKey)) {
      consumedStartupOAuthNonces.add(consumedKey);
      // Explicitly mark the one-time loopback launcher request. The route-level
      // auth wrapper must honor this marker too; middleware next() alone is not enough.
      req.ajStartupOAuthBroker = startupBroker;
      return next();
    }
  }


  // OAuth callbacks validate broker credentials themselves and cannot carry
  // the AJ app cookie when the configured callback host is localhost.
  if (
    req.method === "GET" &&
    /^\/api\/(?:fyers|aliceblue|zerodha)\/callback$/i.test(String(req.path || ""))
  ) return next();

  const valid = new Set(["fyers", "indstocks", "aliceblue", "zerodha", "dhan"]);
  const pathMatch = String(req.path || "").match(/^\/api\/(fyers|indstocks|aliceblue|zerodha|dhan)(?:\/|$)/i);
  const requested = String(
    pathMatch?.[1] ??
    req.query?.feed ?? req.query?.broker ??
    req.body?.feed ?? req.body?.broker ?? ""
  ).toLowerCase();
  if (!valid.has(requested)) return next();

  // The one-time startup OAuth request has already passed the loopback,
  // expiry, and timing-safe nonce checks above. Do not run it through the
  // ordinary AJ-user middleware here; that middleware would reject the
  // launcher request before /api/fyers/login can honor req.ajStartupOAuthBroker.
  // This exception applies only to the marked GET /login request. Broker
  // status, callback, data, and all normal browser requests stay protected.
  const isStartupOAuthLogin =
    req.method === "GET" &&
    String(req.path || "") === "/login" &&
    req.ajStartupOAuthBroker === requested.toUpperCase();

  if (isStartupOAuthLogin) return next();

  return authRoutes.requireAuth(req, res, () =>
    authRoutes.requireBroker(requested)(req, res, next)
  );
});

// CustomAIProviders ROUTE
app.use(
  "/api/ai-providers",
  authRoutes.requireAuth,
  aiProviderRoutes
);

// AJ_MARKET_ANALYSIS_ROUTE_MOUNT_V1  application-authenticated AI analysis.
app.use("/api/market-analysis", authRoutes.requireAuth, authRoutes.requireFeature("algohome"), marketAnalysisRouter);
app.use("/api/monitoring", authRoutes.requireAuth, authRoutes.requirePlatformAdmin, backendLogRouter);
// AJ_FEATURE_PERMISSION_MIDDLEWARE_V1  broker setup is administrator-only.
app.use("/api/config/brokers", authRoutes.requireAuth, authRoutes.requireFeature("broker-config"), brokerConfigRouter);
// Execution router enforces read/trade feature permissions per endpoint and mode.
// The outer mount authenticates the principal but must not require the positions
// feature for a user who is authorized for strategy execution only.
// AJ_PO_TRACE_TIMING_V1 BEGIN -- timing/event-loop diagnostics are opt-in.
if (__poTraceEnabled) {
  let __poLast = Date.now();
  let __poInflight = 0;
  setInterval(() => {
    const now = Date.now();
    const lag = now - __poLast - 250;
    __poLast = now;
    if (lag > 400) __poTraceWrite("EVENT_LOOP_LAG " + lag + "ms");
  }, 250).unref();

  app.use("/api", (req, res, next) => {
    const startedAt = Date.now();
    const requestPath = String(req.originalUrl || "").split("?")[0];
    const isExecutionRequest = requestPath.startsWith("/api/execution");
    __poInflight += 1;
    if (isExecutionRequest) __poTraceWrite("START " + req.method + " " + requestPath + " broker=" + String(req.query?.broker ?? "") + " inflight=" + __poInflight);
    res.on("finish", () => {
      const elapsed = Date.now() - startedAt;
      if (isExecutionRequest) __poTraceWrite("FINISH " + req.method + " " + requestPath + " status=" + res.statusCode + " " + elapsed + "ms user=" + String(req.ajUser?.id ?? "").slice(0, 8));
      else if (elapsed > 1500) __poTraceWrite("SLOW_API " + req.method + " " + requestPath + " status=" + res.statusCode + " " + elapsed + "ms");
    });
    res.on("close", () => {
      __poInflight -= 1;
      if (!res.writableFinished && isExecutionRequest) __poTraceWrite("CLOSED_EARLY " + requestPath + " after " + (Date.now() - startedAt) + "ms");
    });
    next();
  });
}

// AJ_PO_TRACE_TIMING_V1 END
// AJ_PO_TRACE_EXECUTION_MOUNT_V1 BEGIN -- preserve the execution route; stage markers only when tracing.
const __poMark = (req, stage) => {
  if (!__poTraceEnabled) return;
  __poTraceWrite("MARK " + stage + " " + req.method + " " + String(req.originalUrl || "").split("?")[0]);
};

app.use("/api/execution",
  (req, res, next) => { __poMark(req, "MOUNT_ENTER"); authRoutes.requireAuth(req, res, () => { __poMark(req, "AUTH_PASSED"); req.user = req.ajUser; next(); }); },
  (req, res, next) => { __poMark(req, "ROUTER_ENTER"); next(); },
  executionRouter);
// AJ_PO_TRACE_EXECUTION_MOUNT_V1 END

// ===========================================================================
// MARKET-DATA FEED REGISTRATION
// Register adapters with the shared feed manager.
// ===========================================================================

registerFeed("yahoo", createYahooFeed());
registerFeed("binance", createBinanceFeed());
registerFeed("deltaexchange", createDeltaExchangeFeed());
registerFeed("fyers", createFyersFeed());
registerFeed("aliceblue", createAliceBlueFeed());
registerFeed("indstocks", createIndstocksFeed());
registerFeed("dhan", createDhanFeed());
registerFeed("zerodha", createZerodhaFeed());

// Start Yahoo as the default active feed. Other registered feeds remain
// available to their respective API routes.
await feedManager.setFeed("yahoo");
await feedManager.start();

console.log(
    "MARKET DATA Available: YAHOO, BINANCE, DELTA EXCHANGE, FYERS, ALICEBLUE, INDSTOCKS, ZERODHA, DHAN"
);

// ===========================================================================
// ROUTER MOUNTS
// Each broker retains ownership of its specialized options and symbol APIs.
// ===========================================================================

// OI-PROFILE-ROUTE-V3
// OI profile for the OI Profile chart indicator - ONE route for every broker.
// Each chart shows only its own broker. The chart's broker is the only one used, with no
// cross-broker fallback. Only this user's own broker session is ever used.
app.get(
    "/api/:broker/options/oi-profile",
    authRoutes.requireAuth,
    createOiProfileHandler({
        providers: OI_PROVIDERS,
        resolveScope: (req, broker) => resolveBrokerSessionScope(req, broker)
    })
);

// OI-PROFILE-CHECK-V1 - one URL that checks all four brokers' OI for the logged-in user:
//   /api/oi-profile/check?underlying=NIFTY   (add &format=json for the raw numbers)
app.get(
    "/api/oi-profile/check",
    authRoutes.requireAuth,
    createOiCheckHandler({
        providers: OI_PROVIDERS,
        resolveScope: (req, broker) => resolveBrokerSessionScope(req, broker)
    })
);

app.use("/api/fyers/options", fyersOptionsRouter);
app.use("/api/fyers/symbols", fyersEquitySearchRouter);

app.use("/api/aliceblue/options", aliceBlueOptionsRouter);
app.use("/api/aliceblue/symbols", aliceBlueEquitySearchRouter);

app.use("/api/deltaexchange/options", deltaExchangeOptionsRouter);

app.use("/api/indstocks/options", indstocksOptionsRouter);
app.use("/api/dhan/options", dhanOptionsRouter);
app.use("/api/indstocks/symbols", indstocksEquitySearchRouter);
app.use("/api/dhan/symbols", dhanEquitySearchRouter);

app.use("/api/zerodha/options", zerodhaOptionsRouter);
app.use("/api/zerodha/symbols", zerodhaEquitySearchRouter);

app.use("/api/trader/generate-setup", authRoutes.requireAuth, authRoutes.requireFeature("algohome"), generateTradeSetupRoute);
app.use("/api/market-analysis", authRoutes.requireAuth, 
authRoutes.requireFeature("algohome"), marketAnalysisRouter);

// ===========================================================================
// ZERODHA INITIALIZATION
// Prepare the instrument database and synchronizer before serving requests.
// ===========================================================================

initializeInstrumentDatabase();

await initializeInstrumentSynchronizer();
startInstrumentSynchronization();

registerLoginRoutes(app, authRoutes.requireAuth);
registerTokenRoutes(app, authRoutes.requireAuth, feedManager);
app.get("/api/ws/status", (req, res) => authRoutes.requireAuth(req, res, () => {
    // Per-user live-feed health: only brokers assigned to the caller, only the caller's own scope.
    const brokers = {};
    for (const broker of ["fyers", "indstocks", "aliceblue", "zerodha", "dhan"]) {
        try {
            const scope = resolveBrokerSessionScope(req, broker);
            const scopeKey = `${scope.tenantId}:${scope.userId}:${scope.accountKey || "primary"}`;
            brokers[broker] = feedManager.getScopedStatus(broker, scopeKey);
        } catch {
            // Broker not assigned to this user, or its scope cannot be resolved: not reported.
        }
    }
    return res.json({
        success: true,
        checkedAt: new Date().toISOString(),
        brokers,
        note: "state: no_feed = no live feed started for you; subscribed_no_ticks = started but nothing received yet; streaming = tick within 30s; stale = last tick older than 30s (normal when the market is closed). Orders, positions, executions and order history use REST requests, not websockets."
    });
}));

// ===========================================================================
// GENERAL HEALTH AND APPLICATION INFORMATION
// ===========================================================================

app.get("/debug", (req, res) => {
    res.send("THIS IS MY SERVER FILE");
});

app.get("/health", (req, res) => {
    res.json({
        status: "AJ Institutional Terminal Running",
        server: "online",
        timestamp: new Date().toISOString()
    });
});

// AJ_PRODUCTION_STATIC_RUNTIME_V1
// Production frontend entry point. API and health routes retain their own handlers.
app.get("/", (req, res) => {
    res.sendFile(path.resolve(process.cwd(), "dist", "index.html"));
});

// ===========================================================================
// UNIFIED SYMBOL SEARCH
// Route numeric/option searches to the Zerodha instrument catalog and other
// searches to Yahoo's symbol catalog.
// ===========================================================================

app.get("/api/symbols/search", async (req, res) => {
    try {
        const query = String(
            req.query.q ?? req.query.query ?? ""
        ).trim();

        const limit = Math.min(
            Math.max(
                Number(req.query.limit ?? 50) || 50,
                1
            ),
            100
        );

        if (!query) {
            return res.json({
                success: true,
                query,
                count: 0,
                results: []
            });
        }

        const text = query.toUpperCase();

        const numericOnly = /^\d+(?:\.\d+)?$/.test(text);
        const hasStrike = /\d+(?:\.\d+)?/.test(text);

        const optionText =
            /\b(?:NIFTY|BANKNIFTY)\b/.test(text) &&
            /\b(?:CE|PE)\b/.test(text);

        const optionSearch =
            numericOnly || hasStrike || optionText;

        let results;

        if (optionSearch) {
            const instrumentResults = searchSymbols(text, limit);

            results = instrumentResults.map((row) => ({
                symbol: row.trading_symbol || row.symbol,
                yahooSymbol: null,
                displayName:
                    row.display_name ||
                    row.trading_symbol ||
                    row.symbol,
                exchange: row.exchange,
                type: row.instrument_type || "OPTION",
                feedSource: row.feed_source || "NSE",
                instrumentId: row.id,
                tradingSymbol: row.trading_symbol,
                expiry: row.expiry,
                strike: row.strike,
                optionType: row.option_type,
                underlying: row.underlying,
                tokenIdentifier: row.token_identifier
            }));
        } else {
            results = await searchYahooSymbols(text);
        }

        const limitedResults = results.slice(0, limit);

        return res.json({
            success: true,
            query,
            count: limitedResults.length,
            results: limitedResults
        });
    } catch (error) {
        console.error("[SYMBOL SEARCH]", error);

        return res.status(500).json({
            success: false,
            query: String(req.query.q ?? req.query.query ?? ""),
            count: 0,
            results: [],
            error: error?.message || "Symbol search failed"
        });
    }
});

// ===========================================================================
// YAHOO HISTORICAL DATA
// Query the registered Yahoo feed for a symbol and requested timeframe.
// ===========================================================================

app.get("/api/yahoo/:symbol", async (req, res) => {
    try {
        const symbol = decodeURIComponent(
            req.params.symbol
        ).toUpperCase();

        const timeframe = String(req.query.timeframe ?? "1m");
        const feed = feedManager.getFeed("yahoo");

        if (!feed) {
            return res.status(500).json({
                error: "Yahoo feed is not registered."
            });
        }

        const candles = await feed.getHistory(symbol, timeframe);

        return res.json(candles);
    } catch (error) {
        console.error("[YAHOO ERROR]", error?.message);

        return res.status(error?.response?.status ?? 500).json({
            error: "Yahoo fetch failed",
            symbol: req.params.symbol,
            details: error?.message ?? "Unknown Yahoo error"
        });
    }
});

// ===========================================================================
// FYERS HISTORICAL DATA
// Resolve the requested symbol and validate option contracts against the
// downloaded FYERS master before requesting historical candles.
// ===========================================================================

app.get("/api/fyers/history", async (req, res) => {
    try {
        const symbol = fyersIndexSymbol(String(req.query.symbol ?? "").trim());
        const timeframe = String(req.query.timeframe ?? "1m").trim();

        if (!symbol) {
            return res.status(400).json({
                ok: false,
                error: "[FYERS HISTORY] Symbol is required."
            });
        }

        const fyersSymbol = resolveFyersSymbol(symbol);

        // A CE/PE ticker must exist in the current option master. This avoids
        // forwarding invalid or expired option symbols to the FYERS API.
        if (/(CE|PE)$/.test(fyersSymbol)) {
            const knownContract = getFyersContractByTicker(fyersSymbol);

            if (!knownContract) {
                return res.status(404).json({
                    ok: false,
                    reason: "CONTRACT_NOT_FOUND",
                    error:
                        `[FYERS HISTORY] "${fyersSymbol}" is not in the current FYERS option master. Use /api/fyers/options/search to get a valid, live contract symbol.`,
                    candles: []
                });
            }
        }

        const candles = await getFyersHistory(
            fyersSymbol,
            timeframe,
            { scope: fyersSessionScope(req, "fyers") }
        );

        return res.json({
            ok: true,
            candles: Array.isArray(candles) ? candles : []
        });
    } catch (error) {
        const fyersHistoryDiagnostic = {
            message: error?.message,
            stack: error?.stack,
            reason: error?.fyersReason
        };

        // Preserve full diagnostics in the backend log.
        try {
            require("node:fs").appendFileSync(
                ".logs/backend.log",
                `[FYERS HISTORY ROUTE] FAILED ${JSON.stringify(fyersHistoryDiagnostic)}\n`,
                "utf8"
            );
        } catch (logError) {
            console.error("[FYERS HISTORY ROUTE] Could not write diagnostic log:", logError?.message);
        }

        // Authentication failures are actionable but can repeat for every chart request.
        if (error?.fyersReason === "SESSION_EXPIRED") {
            console.warn("[FYERS HISTORY ROUTE] FYERS session expired; complete login via /api/fyers/login.");
        } else {
            console.error("[FYERS HISTORY ROUTE] FAILED", fyersHistoryDiagnostic);
        }

        const fyersStatusByReason = {
            SESSION_EXPIRED: 401,
            REQUEST_REJECTED: 422
        };

        const status =
            fyersStatusByReason[error?.fyersReason] ??
            error?.response?.status ??
            500;

        return res.status(status).json({
            ok: false,
            reason: error?.fyersReason ?? "UNKNOWN",
            error: error?.message ?? "FYERS history failed.",
            candles: []
        });
    }
});

// ===========================================================================
// ALICE BLUE HISTORICAL DATA
// Resolve exchange/token contracts, retrieve candles, and use IndStocks as
// a fallback when Alice Blue returns no candles or the request fails.
// ===========================================================================

function indexNameFromId(value) {
    const match = String(value ?? "").trim().match(/^(?:(?:NSE|BSE):)?(NSE|BSE)_(4000\d{4})(?:-EQ)?$/i);
    if (!match) return null;
    const item = getAllIndstocksSymbols().find((entry) =>
        String(entry?.securityId) === match[2] &&
        String(entry?.exchange).toUpperCase() === match[1].toUpperCase());
    const name = String(item?.tradingSymbol ?? item?.displayName ?? item?.symbol ?? "")
        .toUpperCase().replace(/\s+/g, "");
    if (!name) return null;
    return { NIFTY50: "NIFTY", NIFTYBANK: "BANKNIFTY" }[name] || name;
}

function fyersIndexSymbol(value) {
    const known = { SENSEX: "BSE:SENSEX-INDEX", NIFTY: "NSE:NIFTY50-INDEX", BANKNIFTY: "NSE:NIFTYBANK-INDEX" };
    return known[indexNameFromId(value)] || value;
}

function plainIndexSymbol(value) {
    const text = String(value ?? "").trim();
    const byId = indexNameFromId(text);
    if (byId) return byId;
    const match = text.match(/^(?:NSE|BSE):(.+)-INDEX$/i);
    if (!match) return text;
    const name = match[1].toUpperCase();
    return { NIFTY50: "NIFTY", NIFTYBANK: "BANKNIFTY" }[name] || name;
}

app.get("/api/aliceblue/history", async (req, res) => {
    // Try IndStocks when Alice Blue has no usable historical data.
    const tryIndstocksFallback = async (rawSymbol, timeframe) => {
        try {
            const indstocksFeed = feedManager.getFeed("indstocks");

            if (
                !indstocksFeed ||
                typeof indstocksFeed.getHistory !== "function"
            ) {
                return null;
            }

            let indstocksSymbol = String(rawSymbol ?? "").trim();

            const optUnderlying = String(
                req.query.underlying ?? ""
            ).trim();

            const optExpiry = String(
                req.query.expiry ?? ""
            ).trim();

            const optStrike = req.query.strike;

            const optType = String(
                req.query.optionType ?? ""
            ).trim().toUpperCase();

            // Resolve an option from the IndStocks contract master when
            // canonical option metadata is provided by the frontend.
            if (
                optUnderlying &&
                optExpiry &&
                optStrike &&
                /^(CE|PE)$/.test(optType)
            ) {
                const optMatches = searchIndstocksOptions({
                    underlying: optUnderlying,
                    expiry: optExpiry,
                    strike: Number(optStrike),
                    optionType: optType,
                    limit: 5
                });

                const optContract =
                    Array.isArray(optMatches) && optMatches.length > 0
                        ? optMatches[0]
                        : null;

                if (optContract?.exchange && optContract?.securityId) {
                    indstocksSymbol =
                        `${optContract.exchange}_${optContract.securityId}`;

                    console.log(
                        "[ALICEBLUE HISTORY] IndStocks OPTION resolved:",
                        {
                            optUnderlying,
                            optExpiry,
                            optStrike,
                            optType,
                            indstocksSymbol
                        }
                    );
                }
            } else if (
                indstocksSymbol &&
                !/^[A-Z]+_\d+$/i.test(indstocksSymbol)
            ) {
                const normalizedQuery = indstocksSymbol
                    .toUpperCase()
                    .replace(/-EQ$/, "")
                    .replace(/\s+/g, "");

                const allIndstocksSymbols = getAllIndstocksSymbols();

                const indexMatch = Array.isArray(allIndstocksSymbols)
                    ? allIndstocksSymbols.find((item) => {
                        const type = String(
                            item?.type ?? item?.instrumentType ?? ""
                        ).toUpperCase();

                        if (!type.includes("INDEX")) {
                            return false;
                        }

                        const name = String(
                            item?.tradingSymbol ??
                            item?.displayName ??
                            item?.symbol ??
                            ""
                        )
                            .toUpperCase()
                            .replace(/\s+/g, "");

                        return name === normalizedQuery;
                    })
                    : null;

                if (indexMatch?.exchange && indexMatch?.securityId) {
                    indstocksSymbol =
                        `${indexMatch.exchange}_${indexMatch.securityId}`;

                    console.log(
                        "[ALICEBLUE HISTORY] IndStocks name resolved:",
                        { rawSymbol, indstocksSymbol }
                    );
                }
            }

            const fallbackResult = await indstocksFeed.getHistory(indstocksSymbol, timeframe, scopeForHistoryFallback("indstocks", () => fyersSessionScope(req, "indstocks")));

            const fallbackCandles = Array.isArray(fallbackResult)
                ? fallbackResult
                : Array.isArray(fallbackResult?.candles)
                    ? fallbackResult.candles
                    : [];

            return fallbackCandles.length > 0
                ? fallbackCandles
                : null;
        } catch (fallbackError) {
            console.warn(
                "[ALICEBLUE HISTORY] IndStocks fallback also failed:",
                fallbackError?.message ?? fallbackError
            );

            return null;
        }
    };

    try {
        const aliceBlueScope = resolveBrokerSessionScope(req, "aliceblue");
        const symbol = plainIndexSymbol(decodeURIComponent(String(req.query.symbol ?? "")));

        const timeframe = String(req.query.timeframe ?? "1m");

        if (!symbol) {
            return res.status(400).json({
                error: "Alice Blue symbol is required."
            });
        }

        const feed = feedManager.getFeed("aliceblue");

        if (!feed) {
            return res.status(500).json({
                error: "Alice Blue feed is not registered."
            });
        }

        if (typeof feed.getHistory !== "function") {
            return res.status(500).json({
                error: "Alice Blue feed does not support getHistory()."
            });
        }

        let aliceBlueSymbol = String(symbol ?? "")
            .trim()
            .toUpperCase();

        if (!aliceBlueSymbol) {
            return res.status(400).json({
                error: "Alice Blue history requires a symbol."
            });
        }

        // Accept a canonical EXCHANGE|TOKEN identifier directly.
        if (aliceBlueSymbol.includes("|")) {
            const parts = aliceBlueSymbol.split("|");

            const exchange = String(parts[0] ?? "")
                .trim()
                .toUpperCase();

            const token = String(parts[1] ?? "").trim();

            if (!exchange || !token) {
                return res.status(400).json({
                    error:
                        "Invalid Alice Blue instrument. Expected EXCHANGE|TOKEN."
                });
            }

            aliceBlueSymbol = `${exchange}|${token}`;
        } else {
            const resolver = feed.resolveInstrument;

            if (typeof resolver !== "function") {
                return res.status(500).json({
                    error:
                        "Alice Blue feed does not expose resolveInstrument()."
                });
            }

            // Resolve friendly option symbols through the authoritative
            // Alice Blue option master before using the generic resolver.
            const optionMatch = aliceBlueSymbol.match(
                /^([A-Z0-9&.-]+)(?:-EQ)?\s+(\d{1,2}[A-Z]{3})\s+(\d+(?:\.\d+)?)(CE|PE)$/i
            );

            let resolved = null;

            if (optionMatch) {
                const underlying = String(optionMatch[1] ?? "")
                    .trim()
                    .toUpperCase()
                    .replace(/-EQ$/i, "");

                const expiryText = String(optionMatch[2] ?? "")
                    .trim()
                    .toUpperCase();

                const strike = Number(optionMatch[3]);

                const optionType = String(optionMatch[4] ?? "")
                    .trim()
                    .toUpperCase();

                const monthMap = {
                    JAN: "01",
                    FEB: "02",
                    MAR: "03",
                    APR: "04",
                    MAY: "05",
                    JUN: "06",
                    JUL: "07",
                    AUG: "08",
                    SEP: "09",
                    OCT: "10",
                    NOV: "11",
                    DEC: "12"
                };

                const expiryMatch = expiryText.match(
                    /^(\d{1,2})(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)$/
                );

                if (expiryMatch) {
                    const day = expiryMatch[1].padStart(2, "0");
                    const month = monthMap[expiryMatch[2]];
                    const currentYear = new Date().getFullYear();

                    // The UI provides DDMMM while the master uses YYYY-MM-DD.
                    // Preserve the existing current-year/next-occurrence rule.
                    let expiry = `${currentYear}-${month}-${day}`;

                    const expiryDate = new Date(`${expiry}T00:00:00`);
                    const today = new Date();

                    today.setHours(0, 0, 0, 0);

                    if (expiryDate < today) {
                        expiry = `${currentYear + 1}-${month}-${day}`;
                    }

                    const { searchAliceBlueOptions } = await import(
                        "./aliceblue/symbolMaster.js"
                    );

                    const matches = searchAliceBlueOptions({
                        underlying,
                        expiry,
                        strike,
                        optionType,
                        limit: 5
                    });

                    if (Array.isArray(matches) && matches.length > 0) {
                        const contract = matches[0];

                        resolved = {
                            exchange: contract.exchange,
                            token: contract.token
                        };
                    }
                }
            }

            // Fall back to normal equity/index resolution.
            if (!resolved) {
                const normalizedIndex = String(aliceBlueSymbol ?? "")
                    .trim()
                    .toUpperCase();

                const indexAliases = {
                    "NIFTY": "NIFTY",
                    "NIFTY 50": "NIFTY",
                    "NIFTY50": "NIFTY",
                    "BANKNIFTY": "BANKNIFTY",
                    "BANK NIFTY": "BANKNIFTY",
                    "FINNIFTY": "FINNIFTY",
                    "MIDCPNIFTY": "MIDCPNIFTY"
                };

                const indexSymbol = indexAliases[normalizedIndex];

                if (indexSymbol) {
                    const { searchAliceBlueSymbols } = await import(
                        "./aliceblue/symbolMaster.js"
                    );

                    const matches = searchAliceBlueSymbols({
                        query: indexSymbol,
                        limit: 50
                    });

                    const indexContract = Array.isArray(matches)
                        ? matches.find((item) => {
                            const type = String(
                                item?.type ?? item?.instrumentType ?? ""
                            ).toUpperCase();

                            const segment = String(
                                item?.exchangeSegment ?? item?.segment ?? ""
                            ).toUpperCase();

                            return (
                                type === "INDEX" ||
                                segment.includes("INDEX")
                            );
                        })
                        : null;

                    if (indexContract) {
                        resolved = {
                            exchange: indexContract.exchange ?? "NSE",
                            token:
                                indexContract.token ??
                                indexContract.instrumentToken
                        };
                    }
                }
            }

            if (!resolved) {
                resolved = resolver(aliceBlueSymbol);
            }

            if (
                !resolved ||
                !resolved.exchange ||
                !resolved.token
            ) {
                return res.status(404).json({
                    error:
                        `Unable to resolve Alice Blue instrument: ${aliceBlueSymbol}`
                });
            }

            aliceBlueSymbol =
                `${String(resolved.exchange).toUpperCase()}|${String(resolved.token)}`;
        }

        // Normalize and validate canonical exchange/token symbols.
        if (aliceBlueSymbol.includes("|")) {
            const parts = aliceBlueSymbol.split("|");

            const exchange = String(parts[0] ?? "")
                .trim()
                .toUpperCase();

            const token = String(parts[1] ?? "").trim();

            if (!exchange || !token) {
                return res.status(400).json({
                    error:
                        "Invalid Alice Blue symbol. Expected EXCHANGE|TOKEN.",
                    symbol: aliceBlueSymbol
                });
            }

            aliceBlueSymbol = `${exchange}|${token}`;
        } else {
            const requestedExchange = String(
                req.query.exchange ?? ""
            )
                .trim()
                .toUpperCase();

            const normalizedSymbol = String(aliceBlueSymbol ?? "")
                .trim()
                .toUpperCase();

            const exchange =
                requestedExchange ||
                (
                    normalizedSymbol === "SENSEX" ||
                    normalizedSymbol === "BANKEX"
                        ? "BSE"
                        : "NSE"
                );

            const contract = getAliceBlueContractBySymbol(
                aliceBlueSymbol,
                exchange
            );

            if (!contract) {
                console.error(
                    "[ALICEBLUE HISTORY] CONTRACT NOT FOUND:",
                    {
                        requested: aliceBlueSymbol,
                        exchange,
                        symbolMaster: "NOT LOADED"
                    }
                );

                return res.status(404).json({
                    error: "Alice Blue symbol could not be resolved.",
                    symbol: aliceBlueSymbol,
                    exchange
                });
            }

            aliceBlueSymbol = `${contract.exchange}|${contract.token}`;
        }

        const result = await feed.getHistory(aliceBlueSymbol, timeframe, aliceBlueScope);

        // Accept both the current { candles, freshness } result and a bare
        // candle array for compatibility with existing feed implementations.
        const candles = Array.isArray(result)
            ? result
            : Array.isArray(result?.candles)
                ? result.candles
                : [];

        const freshness = Array.isArray(result)
            ? null
            : result?.freshness ?? null;

        if (!candles || candles.length === 0) {
            const fallbackCandles = await tryIndstocksFallback(
                symbol,
                timeframe
            );

            if (fallbackCandles) {
                return res.json({
                    candles: fallbackCandles,
                    freshness: null,
                    source: "indstocks"
                });
            }
        }

        return res.json({ candles, freshness });
    } catch (error) {
        const fallbackCandles = await tryIndstocksFallback(
            plainIndexSymbol(req.query.symbol),
            req.query.timeframe ?? "1m"
        );

        if (fallbackCandles) {
            return res.json({
                candles: fallbackCandles,
                freshness: null,
                source: "indstocks"
            });
        }

        console.error("[ALICEBLUE HISTORY ROUTE] ERROR", {
            message: error?.message,
            stack: error?.stack,
            response: error?.response?.data,
            reason: error?.aliceBlueReason
        });

        const statusByReason = {
            MARKET_HOURS_RESTRICTED: 503,
            EXCHANGE_NOT_SUPPORTED: 400,
            SESSION_EXPIRED: 401,
            RESOLUTION_NOT_SUPPORTED: 400
        };

        const status =
            statusByReason[error?.aliceBlueReason] ??
            error?.response?.status ??
            500;

        return res.status(status).json({
            error: "Alice Blue historical data request failed.",
            reason: error?.aliceBlueReason ?? "UNKNOWN",
            details:
                error?.message ?? "Unknown Alice Blue history error."
        });
    }
});

// ===========================================================================
// INDSTOCKS  Token status and historical data
// ===========================================================================

// AJ_IND_MASTER_AUTO_V1 BEGIN
let ajIndMasterScope = null;
let ajIndMasterBusy = false;
let ajIndMasterLastTry = 0;

async function ajEnsureIndstocksMaster(scope) {
    try {
        if (!scope || ajIndMasterBusy) return;
        const token = getIndstocksTokenStatus(scope);
        if (!token?.hasToken || Number(token.minutesRemaining || 0) <= 0) return;
        ajIndMasterScope = scope;

        const now = new Date();
        let due = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 3, 0); // 08:30 IST
        if (due > now.getTime()) due -= 86400000;
        const last = Date.parse(getIndstocksSymbolStatus()?.lastRefresh ?? "") || 0;
        if (last >= due || now.getTime() - ajIndMasterLastTry < 600000) return;

        ajIndMasterBusy = true;
        ajIndMasterLastTry = now.getTime();
        try {
            await downloadContractMaster(scope);
        } finally {
            ajIndMasterBusy = false;
        }
    } catch (error) {
        console.warn("[INDSTOCKS SYMBOLS] Auto refresh failed:", error?.message ?? error);
    }
}

setInterval(() => ajEnsureIndstocksMaster(ajIndMasterScope), 300000).unref();
// AJ_IND_MASTER_AUTO_V1 END

app.get("/api/indstocks/status", (req, res) => authRoutes.requireAuth(req, res, () => {
    try {
        const scope = fyersSessionScope(req,"indstocks"); const status = getIndstocksTokenStatus(scope); void ajEnsureIndstocksMaster(scope);
        return res.json({ provider:"indstocks", configured:Boolean(status.configured), loggedIn:Boolean(status.hasToken && status.minutesRemaining>0),
            status:status.configured ? (status.hasToken ? "connected" : "login_required") : "credentials_not_configured",
            expiresAt:status.expiresAt ?? null, minutesRemaining:status.minutesRemaining ?? 0,
            cooldownSecondsRemaining:status.cooldownSecondsRemaining ?? 0, lastFailureReason:status.lastFailureReason ?? null });
    } catch (error) {
        console.error("[INDSTOCKS STATUS]", { code:error?.indstocksReason ?? error?.code ?? "STATUS_FAILED" });
        return res.status(403).json({ provider:"indstocks", loggedIn:false, status:"session_unavailable", message:"Unable to read the authenticated tenant/user INDstocks session." });
    }
}));

app.post("/api/indstocks/connect", (req,res) => authRoutes.requireAuth(req,res,async () => {
    try {
        const scope=fyersSessionScope(req,"indstocks");
        await getIndstocksAccessToken(scope); void ajEnsureIndstocksMaster(scope);
        invalidateBrokerReadonlyCache(scope, "indstocks");
        const status=getIndstocksTokenStatus(scope);
        return res.set("Cache-Control", "no-store").json({success:true,provider:"indstocks",configured:Boolean(status.configured),loggedIn:true,expiresAt:status.expiresAt ?? null,minutesRemaining:status.minutesRemaining ?? 0});
    } catch(error) {
        console.error("[INDSTOCKS CONNECT]",{reason:error?.indstocksReason ?? error?.code ?? "AUTH_FAILED"});
        return res.status(Number(error?.httpStatus ?? 502)).json({success:false,provider:"indstocks",code:error?.indstocksReason ?? "INDSTOCKS_AUTH_FAILED",message:"INDstocks authentication failed for the current tenant/user. Check that tenant's saved credentials and retry after any cooldown."});
    }
}));

app.post("/api/indstocks/refresh", (req,res) => authRoutes.requireAuth(req,res,async () => {
    try {
        const scope=fyersSessionScope(req,"indstocks"); await refreshIndstocksToken(scope); invalidateBrokerReadonlyCache(scope, "indstocks"); void ajEnsureIndstocksMaster(scope);
        const status=getIndstocksTokenStatus(scope);
        return res.json({success:true,provider:"indstocks",loggedIn:Boolean(status.hasToken),expiresAt:status.expiresAt ?? null,minutesRemaining:status.minutesRemaining ?? 0});
    } catch(error) {
        console.error("[INDSTOCKS REFRESH]",{reason:error?.indstocksReason ?? error?.code ?? "REFRESH_FAILED"});
        return res.status(Number(error?.httpStatus ?? 502)).json({success:false,provider:"indstocks",code:error?.indstocksReason ?? "INDSTOCKS_REFRESH_FAILED",message:"INDstocks session refresh failed for the current tenant/user."});
    }
}));

// Refresh the contract master only inside the authenticated caller's
// existing tenant/user/account INDstocks session. No scope is accepted from
// request parameters or body.
app.post("/api/indstocks/symbols/refresh", (req, res) => authRoutes.requireAuth(req, res, async () => {
    try {
        const scope = fyersSessionScope(req, "indstocks");
        const tokenStatus = getIndstocksTokenStatus(scope);
        if (!tokenStatus?.hasToken || Number(tokenStatus.minutesRemaining || 0) <= 0) {
            return res.status(401).set("Cache-Control", "no-store").json({
                success: false,
                provider: "indstocks",
                code: "SESSION_EXPIRED",
                message: "Connect or refresh the authenticated INDstocks session before downloading the contract master."
            });
        }

        const refresh = await downloadContractMaster(scope);
        const masterStatus = getIndstocksSymbolStatus();
        const crudeOilOptions = searchIndstocksOptions({
            underlying: "CRUDEOIL",
            exchange: "MCX",
            limit: 10
        });

        return res.set("Cache-Control", "no-store").json({
            success: true,
            provider: "indstocks",
            refresh,
            master: masterStatus,
            crudeOilMcxOptionCount: masterStatus.mcxCrudeOilOptionCount ?? crudeOilOptions.length,
            crudeOilMcxSample: crudeOilOptions.slice(0, 5).map(contract => ({
                exchange: contract.exchange,
                securityId: contract.securityId,
                tradingSymbol: contract.tradingSymbol,
                customSymbol: contract.customSymbol,
                expiryDate: contract.expiryDate,
                expiryCode: contract.expiryCode,
                strike: contract.strike,
                optionType: contract.optionType,
                lotSize: contract.lotSize
            }))
        });
    } catch (error) {
        console.error("[INDSTOCKS SYMBOL MASTER REFRESH]", {
            reason: error?.indstocksReason ?? error?.code ?? "MASTER_REFRESH_FAILED",
            message: error?.message
        });
        return res.status(Number(error?.httpStatus || 502)).set("Cache-Control", "no-store").json({
            success: false,
            provider: "indstocks",
            code: error?.indstocksReason ?? "MASTER_REFRESH_FAILED",
            message: error?.message || "INDstocks contract-master refresh failed. Existing SQLite data was not intentionally cleared."
        });
    }
}));

app.get("/api/indstocks/symbols/diagnostics", (req, res) => authRoutes.requireAuth(req, res, () => {
    try {
        const scope = fyersSessionScope(req, "indstocks");
        const tokenStatus = getIndstocksTokenStatus(scope);
        const masterStatus = getIndstocksSymbolStatus();
        const crudeOilOptions = searchIndstocksOptions({
            underlying: "CRUDEOIL",
            exchange: "MCX",
            limit: 10
        });
        return res.set("Cache-Control", "no-store").json({
            success: true,
            provider: "indstocks",
            session: {
                configured: Boolean(tokenStatus?.configured),
                loggedIn: Boolean(tokenStatus?.hasToken && Number(tokenStatus?.minutesRemaining || 0) > 0),
                expiresAt: tokenStatus?.expiresAt ?? null,
                minutesRemaining: tokenStatus?.minutesRemaining ?? 0
            },
            master: masterStatus,
            crudeOilMcxOptionCount: masterStatus.mcxCrudeOilOptionCount ?? crudeOilOptions.length,
            crudeOilMcxSample: crudeOilOptions.slice(0, 5).map(contract => ({
                exchange: contract.exchange,
                securityId: contract.securityId,
                tradingSymbol: contract.tradingSymbol,
                customSymbol: contract.customSymbol,
                expiryDate: contract.expiryDate,
                expiryCode: contract.expiryCode,
                strike: contract.strike,
                optionType: contract.optionType,
                lotSize: contract.lotSize
            }))
        });
    } catch (error) {
        return res.status(403).set("Cache-Control", "no-store").json({
            success: false,
            provider: "indstocks",
            code: "SCOPE_UNAVAILABLE",
            message: "Unable to inspect the authenticated INDstocks account scope."
        });
    }
}));

app.post("/api/indstocks/logout", (req,res) => authRoutes.requireAuth(req,res,async () => {
    try {
        const scope = resolveBrokerSessionScope(req, "indstocks");
        // Stop only this authenticated account's socket before its token is cleared.
        await feedManager.stopProvider("indstocks", { scope });
        await logoutIndstocksToken(scope);
        invalidateBrokerReadonlyCache(scope, "indstocks");
        return res.set("Cache-Control", "no-store").json({success:true,provider:"indstocks",loggedIn:false});
    } catch(error) {
        console.error("[INDSTOCKS LOGOUT]", error?.message || error);
        return res.status(Number(error?.httpStatus || 403)).json({success:false,provider:"indstocks",message:"Unable to clear the authenticated INDstocks account session."});
    }
}));

app.get("/api/indstocks/history", (req, res) => authRoutes.requireAuth(req, res, async () => {
    let scope;

    try {
        // Resolve and validate the authenticated user's tenant/account assignment.
        try {
            scope = fyersSessionScope(req, "indstocks");
        } catch (scopeError) {
            console.warn("[INDSTOCKS HISTORY ROUTE] Scope denied:", scopeError?.message);
            return res.status(403).set("Cache-Control", "no-store").json({
                error: "IndStocks history requires an authorized tenant, user, and account.",
                reason: "SCOPE_REQUIRED"
            });
        }

        const symbol = decodeURIComponent(String(req.query.symbol ?? "")).trim();
        const timeframe = String(req.query.timeframe ?? "1m");

        if (!symbol) {
            return res.status(400).set("Cache-Control", "no-store").json({
                error: "IndStocks symbol is required."
            });
        }

        const feed = feedManager.getFeed("indstocks");
        if (!feed) {
            return res.status(500).set("Cache-Control", "no-store").json({
                error: "IndStocks feed is not registered."
            });
        }

        const candles = await feed.getHistory(symbol, timeframe, scope);

        return res.set("Cache-Control", "no-store").json({
            candles: Array.isArray(candles) ? candles : []
        });
    } catch (error) {
        console.error("[INDSTOCKS HISTORY ROUTE] FAILED", {
            message: error?.message,
            reason: error?.indstocksReason
        });

        const statusByReason = {
            SCOPE_REQUIRED: 403,
            SESSION_EXPIRED: 401
        };

        const status =
            statusByReason[error?.indstocksReason] ??
            error?.httpStatus ??
            error?.response?.status ??
            500;

        return res.status(status).set("Cache-Control", "no-store").json({
            error: "IndStocks historical data request failed.",
            reason: error?.indstocksReason ?? "UNKNOWN",
            details: error?.message ?? "Unknown IndStocks history error."
        });
    }
}));
// ===========================================================================
// DHAN  Token status and historical data
// ===========================================================================

app.get("/api/dhan/status", (req, res) => authRoutes.requireAuth(req, res, () => {
    try {
        const status = getDhanTokenStatus(fyersSessionScope(req,"dhan"));
        return res.json({ provider:"dhan", configured:Boolean(status.configured), loggedIn:Boolean(status.hasToken && status.minutesRemaining>0),
            status:status.configured ? (status.hasToken ? "connected" : "login_required") : "credentials_not_configured",
            expiresAt:status.expiresAt ?? null, minutesRemaining:status.minutesRemaining ?? 0,
            cooldownSecondsRemaining:status.cooldownSecondsRemaining ?? 0, lastFailureReason:status.lastFailureReason ?? null });
    } catch (error) {
        console.error("[DHAN STATUS]", { code:error?.dhanReason ?? error?.code ?? "STATUS_FAILED" });
        return res.status(403).json({ provider:"dhan", loggedIn:false, status:"session_unavailable", message:"Unable to read the authenticated tenant/user Dhan session." });
    }
}));

app.post("/api/dhan/connect", (req,res) => authRoutes.requireAuth(req,res,async () => {
    try {
        const scope=fyersSessionScope(req,"dhan");
        await getDhanAccessToken(scope);
        invalidateBrokerReadonlyCache(scope, "dhan");
        const status=getDhanTokenStatus(scope);
        return res.set("Cache-Control", "no-store").json({success:true,provider:"dhan",configured:Boolean(status.configured),loggedIn:true,expiresAt:status.expiresAt ?? null,minutesRemaining:status.minutesRemaining ?? 0});
    } catch(error) {
        console.error("[DHAN CONNECT]",{reason:error?.dhanReason ?? error?.code ?? "AUTH_FAILED"});
        return res.status(Number(error?.httpStatus ?? 502)).json({success:false,provider:"dhan",code:error?.dhanReason ?? "DHAN_AUTH_FAILED",message:"Dhan authentication failed for the current tenant/user. Check that tenant's saved credentials and retry after any cooldown."});
    }
}));

app.post("/api/dhan/refresh", (req,res) => authRoutes.requireAuth(req,res,async () => {
    try {
        const scope=fyersSessionScope(req,"dhan"); await refreshDhanToken(scope); invalidateBrokerReadonlyCache(scope, "dhan");
        const status=getDhanTokenStatus(scope);
        return res.json({success:true,provider:"dhan",loggedIn:Boolean(status.hasToken),expiresAt:status.expiresAt ?? null,minutesRemaining:status.minutesRemaining ?? 0});
    } catch(error) {
        console.error("[DHAN REFRESH]",{reason:error?.dhanReason ?? error?.code ?? "REFRESH_FAILED"});
        return res.status(Number(error?.httpStatus ?? 502)).json({success:false,provider:"dhan",code:error?.dhanReason ?? "DHAN_REFRESH_FAILED",message:"Dhan session refresh failed for the current tenant/user."});
    }
}));

// Refresh the contract master only inside the authenticated caller's
// existing tenant/user/account Dhan session. No scope is accepted from
// request parameters or body.
app.post("/api/dhan/symbols/refresh", (req, res) => authRoutes.requireAuth(req, res, async () => {
    try {
        const scope = fyersSessionScope(req, "dhan");
        const tokenStatus = getDhanTokenStatus(scope);
        if (!tokenStatus?.hasToken || Number(tokenStatus.minutesRemaining || 0) <= 0) {
            return res.status(401).set("Cache-Control", "no-store").json({
                success: false,
                provider: "dhan",
                code: "SESSION_EXPIRED",
                message: "Connect or refresh the authenticated Dhan session before downloading the contract master."
            });
        }

        const refresh = await downloadContractMasterDhan(scope);
        const masterStatus = getDhanSymbolStatus();
        const crudeOilOptions = searchDhanOptions({
            underlying: "CRUDEOIL",
            exchange: "MCX",
            limit: 10
        });

        return res.set("Cache-Control", "no-store").json({
            success: true,
            provider: "dhan",
            refresh,
            master: masterStatus,
            crudeOilMcxOptionCount: masterStatus.mcxCrudeOilOptionCount ?? crudeOilOptions.length,
            crudeOilMcxSample: crudeOilOptions.slice(0, 5).map(contract => ({
                exchange: contract.exchange,
                securityId: contract.securityId,
                tradingSymbol: contract.tradingSymbol,
                customSymbol: contract.customSymbol,
                expiryDate: contract.expiryDate,
                expiryCode: contract.expiryCode,
                strike: contract.strike,
                optionType: contract.optionType,
                lotSize: contract.lotSize
            }))
        });
    } catch (error) {
        console.error("[DHAN SYMBOL MASTER REFRESH]", {
            reason: error?.dhanReason ?? error?.code ?? "MASTER_REFRESH_FAILED",
            message: error?.message
        });
        return res.status(Number(error?.httpStatus || 502)).set("Cache-Control", "no-store").json({
            success: false,
            provider: "dhan",
            code: error?.dhanReason ?? "MASTER_REFRESH_FAILED",
            message: error?.message || "Dhan contract-master refresh failed. Existing SQLite data was not intentionally cleared."
        });
    }
}));

app.get("/api/dhan/symbols/diagnostics", (req, res) => authRoutes.requireAuth(req, res, () => {
    try {
        const scope = fyersSessionScope(req, "dhan");
        const tokenStatus = getDhanTokenStatus(scope);
        const masterStatus = getDhanSymbolStatus();
        const crudeOilOptions = searchDhanOptions({
            underlying: "CRUDEOIL",
            exchange: "MCX",
            limit: 10
        });
        return res.set("Cache-Control", "no-store").json({
            success: true,
            provider: "dhan",
            session: {
                configured: Boolean(tokenStatus?.configured),
                loggedIn: Boolean(tokenStatus?.hasToken && Number(tokenStatus?.minutesRemaining || 0) > 0),
                expiresAt: tokenStatus?.expiresAt ?? null,
                minutesRemaining: tokenStatus?.minutesRemaining ?? 0
            },
            master: masterStatus,
            crudeOilMcxOptionCount: masterStatus.mcxCrudeOilOptionCount ?? crudeOilOptions.length,
            crudeOilMcxSample: crudeOilOptions.slice(0, 5).map(contract => ({
                exchange: contract.exchange,
                securityId: contract.securityId,
                tradingSymbol: contract.tradingSymbol,
                customSymbol: contract.customSymbol,
                expiryDate: contract.expiryDate,
                expiryCode: contract.expiryCode,
                strike: contract.strike,
                optionType: contract.optionType,
                lotSize: contract.lotSize
            }))
        });
    } catch (error) {
        return res.status(403).set("Cache-Control", "no-store").json({
            success: false,
            provider: "dhan",
            code: "SCOPE_UNAVAILABLE",
            message: "Unable to inspect the authenticated Dhan account scope."
        });
    }
}));

app.post("/api/dhan/logout", (req,res) => authRoutes.requireAuth(req,res,async () => {
    try {
        const scope = resolveBrokerSessionScope(req, "dhan");
        // Stop only this authenticated account's socket before its token is cleared.
        await feedManager.stopProvider("dhan", { scope });
        await logoutDhanToken(scope);
        invalidateBrokerReadonlyCache(scope, "dhan");
        return res.set("Cache-Control", "no-store").json({success:true,provider:"dhan",loggedIn:false});
    } catch(error) {
        console.error("[DHAN LOGOUT]", error?.message || error);
        return res.status(Number(error?.httpStatus || 403)).json({success:false,provider:"dhan",message:"Unable to clear the authenticated Dhan account session."});
    }
}));

app.get("/api/dhan/history", (req, res) => authRoutes.requireAuth(req, res, async () => {
    let scope;

    try {
        // Resolve and validate the authenticated user's tenant/account assignment.
        try {
            scope = fyersSessionScope(req, "dhan");
        } catch (scopeError) {
            console.warn("[DHAN HISTORY ROUTE] Scope denied:", scopeError?.message);
            return res.status(403).set("Cache-Control", "no-store").json({
                error: "Dhan history requires an authorized tenant, user, and account.",
                reason: "SCOPE_REQUIRED"
            });
        }

        const symbol = decodeURIComponent(String(req.query.symbol ?? "")).trim();
        const timeframe = String(req.query.timeframe ?? "1m");

        if (!symbol) {
            return res.status(400).set("Cache-Control", "no-store").json({
                error: "Dhan symbol is required."
            });
        }

        const feed = feedManager.getFeed("dhan");
        if (!feed) {
            return res.status(500).set("Cache-Control", "no-store").json({
                error: "Dhan feed is not registered."
            });
        }

        const candles = await feed.getHistory(symbol, timeframe, scope);

        return res.set("Cache-Control", "no-store").json({
            candles: Array.isArray(candles) ? candles : []
        });
    } catch (error) {
        console.error("[DHAN HISTORY ROUTE] FAILED", {
            message: error?.message,
            reason: error?.dhanReason
        });

        const statusByReason = {
            SCOPE_REQUIRED: 403,
            SESSION_EXPIRED: 401
        };

        const status =
            statusByReason[error?.dhanReason] ??
            error?.httpStatus ??
            error?.response?.status ??
            500;

        return res.status(status).set("Cache-Control", "no-store").json({
            error: "Dhan historical data request failed.",
            reason: error?.dhanReason ?? "UNKNOWN",
            details: error?.message ?? "Unknown Dhan history error."
        });
    }
}));

//===================================
//ZERODHA  Instrument master API
//===================================

app.get("/api/zerodha/instruments", (req, res) => {
    try {
        res.json({
            success: true,
            count: instrumentCount(),
            instruments: getAllInstruments()
        });
    } catch (error) {
        console.error("[ZERODHA INSTRUMENTS]", error);

        res.status(500).json({
            success: false,
            error: error.message
        });
    }
});

// ===========================================================================
// ZERODHA  Canonical option expiry normalization
// Convert DDMMM to YYYY-MM-DD while retaining ISO dates unchanged.
// ===========================================================================

function zerodhaCanonicalExpiryToISO(value) {
    const raw = String(value ?? "").trim().toUpperCase();

    if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
        return raw;
    }

    const months = {
        JAN: "01",
        FEB: "02",
        MAR: "03",
        APR: "04",
        MAY: "05",
        JUN: "06",
        JUL: "07",
        AUG: "08",
        SEP: "09",
        OCT: "10",
        NOV: "11",
        DEC: "12"
    };

    const match = raw.match(
        /^(\d{1,2})[\s-]*(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)$/
    );

    if (!match) {
        return raw;
    }

    const day = match[1].padStart(2, "0");
    const month = months[match[2]];
    const currentYear = new Date().getFullYear();

    let expiry = `${currentYear}-${month}-${day}`;

    const expiryDate = new Date(`${expiry}T00:00:00`);
    const today = new Date();

    today.setHours(0, 0, 0, 0);

    if (expiryDate < today) {
        expiry = `${currentYear + 1}-${month}-${day}`;
    }

    return expiry;
}

// ===========================================================================
// ZERODHA HISTORICAL DATA
// Primary source: Zerodha.
// Fallback source: FYERS.
// Successful fallback candles are persisted to the Zerodha candle database
// when a matching Zerodha instrument token is available.
// ===========================================================================

app.get("/api/zerodha/history/:symbol", async (req, res) => {
    let scope;

    // Resolve authorization scope before entering the provider fallback.
    // A scope denial must never be converted into a successful fallback.
    try {
        scope = resolveBrokerSessionScope(req, "zerodha");
    } catch (scopeError) {
        const statusCode = Number(scopeError?.httpStatus || 403);
        return res.set("Cache-Control", "no-store").status(
            statusCode >= 400 && statusCode <= 599 ? statusCode : 403
        ).json({
            error: "Zerodha history requires an authorized tenant, user, and account.",
            reason: "SCOPE_REQUIRED"
        });
    }

    try {
        const symbol = plainIndexSymbol(decodeURIComponent(req.params.symbol)).toUpperCase();

        const timeframe = req.query.timeframe || "1minute";

        const candles = await getHistoricalData(
            symbol,
            timeframe,
            scope
        );

        return res.json(candles);
    } catch (error) {
        // Do not disguise Zerodha authentication/session failures as successful FYERS history.
        const zerodhaHttpStatus = Number(
            error?.response?.status ?? error?.statusCode ?? error?.httpStatus ?? 0
        );
        const zerodhaErrorText = String(
            error?.response?.data?.message ??
            error?.response?.data?.error ??
            error?.message ??
            ""
        );
        const zerodhaAuthFailure =
            zerodhaHttpStatus === 401 ||
            /scoped zerodha api key or access token missing|incorrect api[_ ]?key|access[_ ]?token.{0,30}(incorrect|invalid|expired|revoked)|(?:invalid|expired|revoked).{0,30}access[_ ]?token|unauthori[sz]ed|authentication failed/i.test(zerodhaErrorText);

        if (zerodhaAuthFailure) {
            const statusCode = zerodhaHttpStatus === 403 ? 403 : 401;
            console.error("[ZERODHA HISTORY] Authentication/session failure; FYERS fallback skipped.", {
                status: zerodhaHttpStatus || null,
                message: zerodhaErrorText
            });
            return res.set("Cache-Control", "no-store").status(statusCode).json({
                error: "Zerodha history authentication/session failed. FYERS fallback was not used.",
                reason: statusCode === 403 ? "ZERODHA_AUTH_FORBIDDEN" : "ZERODHA_AUTH_REQUIRED"
            });
        }
        const fallbackSymbol = plainIndexSymbol(decodeURIComponent(req.params.symbol ?? "")).toUpperCase();

        const fallbackTimeframe =
            req.query.timeframe || "1minute";

        try {
            const canonicalUnderlying = String(
                req.query.underlying ?? ""
            ).trim();

            const canonicalExpiry = String(
                req.query.expiry ?? ""
            ).trim();

            const canonicalStrike = req.query.strike;

            const canonicalType = String(
                req.query.optionType ?? ""
            ).trim().toUpperCase();

            let fyersCandles = null;

            // If canonical option metadata was supplied, resolve the
            // corresponding FYERS option contract first.
            if (
                canonicalUnderlying &&
                canonicalExpiry &&
                canonicalStrike &&
                /^(CE|PE)$/.test(canonicalType)
            ) {
                const isoExpiry = zerodhaCanonicalExpiryToISO(
                    canonicalExpiry
                );

                const contract = getFyersOptionContract({
                    underlying: canonicalUnderlying,
                    expiry: isoExpiry,
                    strike: Number(canonicalStrike),
                    optionType: canonicalType
                });

                if (contract?.symbolTicker) {
                    fyersCandles = await getFyersHistory(contract.symbolTicker, fallbackTimeframe, { scope: scopeForHistoryFallback("fyers", () => fyersSessionScope(req, "fyers")) });
                }
            }

            // If canonical option metadata did not resolve, try the
            // Zerodha instrument catalog to identify the instrument type.
            if (!fyersCandles) {
                const zerodhaRow =
                    getInstrument("NSE", fallbackSymbol) ||
                    getInstrument("NFO", fallbackSymbol) ||
                    getInstrument("BSE", fallbackSymbol) ||
                    getByTradingSymbol(fallbackSymbol);

                if (zerodhaRow) {
                    const isOption =
                        zerodhaRow.instrument_type === "CE" ||
                        zerodhaRow.instrument_type === "PE";

                    if (isOption) {
                        const cleanUnderlying = String(
                            zerodhaRow.name ?? ""
                        )
                            .replace(/^"+|"+$/g, "")
                            .trim();

                        const contract = getFyersOptionContract({
                            underlying: cleanUnderlying,
                            expiry: zerodhaRow.expiry,
                            strike: Number(zerodhaRow.strike),
                            optionType: zerodhaRow.instrument_type
                        });

                        if (contract?.symbolTicker) {
                            fyersCandles = await getFyersHistory(contract.symbolTicker, fallbackTimeframe, { scope: scopeForHistoryFallback("fyers", () => fyersSessionScope(req, "fyers")) });
                        }
                    } else {
                        const fyersSymbol = resolveFyersSymbol(
                            fallbackSymbol
                        );

                        fyersCandles = await getFyersHistory(fyersSymbol, fallbackTimeframe, { scope: scopeForHistoryFallback("fyers", () => fyersSessionScope(req, "fyers")) });
                    }
                } else if (
                    !canonicalUnderlying ||
                    !canonicalExpiry ||
                    !canonicalStrike ||
                    !/^(CE|PE)$/.test(canonicalType)
                ) {
                    // For ordinary symbols, allow FYERS fallback even if
                    // the symbol is missing from the Zerodha master.
                    const fyersSymbol = resolveFyersSymbol(
                        fallbackSymbol
                    );

                    fyersCandles = await getFyersHistory(fyersSymbol, fallbackTimeframe, { scope: scopeForHistoryFallback("fyers", () => fyersSessionScope(req, "fyers")) });
                }
            }

            if (
                Array.isArray(fyersCandles) &&
                fyersCandles.length > 0
            ) {
                if (!hasLoggedZerodhaFyersFallbackSuccess) {
                    console.log(
                        "[ZERODHA HISTORY] FYERS fallback succeeded:",
                        {
                            symbol: fallbackSymbol,
                            count: fyersCandles.length
                        }
                    );

                    hasLoggedZerodhaFyersFallbackSuccess = true;
                }

                // Persist FYERS candles to the Zerodha SQLite candle cache
                // when a corresponding Zerodha instrument is available.
                const zerodhaCacheInstrument =
                    getInstrument("NSE", fallbackSymbol) ||
                    getInstrument("NFO", fallbackSymbol) ||
                    getInstrument("BSE", fallbackSymbol) ||
                    getByTradingSymbol(fallbackSymbol);

                if (zerodhaCacheInstrument?.instrument_token) {
                    const zerodhaInterval =
                        fallbackTimeframe === "1m" ||
                        fallbackTimeframe === "1minute"
                            ? "minute"
                            : fallbackTimeframe === "3m" ||
                              fallbackTimeframe === "3minute"
                                ? "3minute"
                                : fallbackTimeframe === "5m" ||
                                  fallbackTimeframe === "5minute"
                                    ? "5minute"
                                    : fallbackTimeframe === "10m" ||
                                      fallbackTimeframe === "10minute"
                                        ? "10minute"
                                        : fallbackTimeframe === "15m" ||
                                          fallbackTimeframe === "15minute"
                                            ? "15minute"
                                            : fallbackTimeframe === "30m" ||
                                              fallbackTimeframe === "30minute"
                                                ? "30minute"
                                                : fallbackTimeframe === "1h" ||
                                                  fallbackTimeframe === "60minute"
                                                    ? "60minute"
                                                    : fallbackTimeframe === "1d" ||
                                                      fallbackTimeframe === "day"
                                                        ? "day"
                                                        : "minute";

                    const saved = upsertZerodhaCandles(
                        zerodhaCacheInstrument.instrument_token,
                        zerodhaInterval,
                        fyersCandles,
                        {
                            exchange:
                                zerodhaCacheInstrument.exchange || "NSE",
                            trading_symbol:
                                zerodhaCacheInstrument.tradingsymbol ||
                                fallbackSymbol
                        }
                    );

                    if (saved !== fyersCandles.length) {
                        throw new Error(
                            `[ZERODHA CANDLE DB] FYERS fallback persistence mismatch: received ${fyersCandles.length} candles but upserted ${saved}.`
                        );
                    }
                } else if (!hasLoggedZerodhaFallbackPersistenceSkipped) {
                    console.warn(
                        "[ZERODHA CANDLE DB] FYERS fallback succeeded, but Zerodha instrument was not found. SQLite persistence skipped:",
                        fallbackSymbol
                    );

                    hasLoggedZerodhaFallbackPersistenceSkipped = true;
                }

                return res.json(fyersCandles);
            }
        } catch (fallbackError) {
            console.warn(
                "[ZERODHA HISTORY] FYERS fallback also failed:",
                fallbackError?.message ?? fallbackError
            );
        }

        const historyErrorMessage = String(
            error?.message ?? error
        );

        if (/^Instrument not found:/i.test(historyErrorMessage)) {
            if (!hasLoggedMissingZerodhaInstrument) {
                console.warn(
                    "[ZERODHA HISTORY] Zerodha instrument unavailable; FYERS fallback was unsuccessful for this request."
                );

                hasLoggedMissingZerodhaInstrument = true;
            }
        } else {
            console.error("[ZERODHA HISTORY]", error);
        }

        return res.status(500).json({
            error: "Unable to fetch Zerodha history",
            details: error.message
        });
    }
});

// ===========================================================================
// BINANCE HISTORICAL DATA
// Supports spot and USD-M futures candle requests.
// ===========================================================================

app.get("/api/binance/:symbol", async (req, res) => {
    try {
        const symbol = String(req.params.symbol ?? "")
            .trim()
            .toUpperCase()
            .replace(/[^A-Z0-9]/g, "");

        const interval = String(
            req.query.timeframe ??
            req.query.interval ??
            "1m"
        );

        const requestedMarket = String(
            req.query.market ?? "spot"
        )
            .trim()
            .toLowerCase();

        const market = [
            "futures",
            "future",
            "usdm",
            "usd-m"
        ].includes(requestedMarket)
            ? "futures"
            : "spot";

        if (!symbol) {
            return res.status(400).json({
                error: "Binance symbol is required."
            });
        }

        const allowedIntervals = new Set([
            "1m", "3m", "5m", "10m", "15m", "30m",
            "1h", "2h", "4h", "6h", "8h", "12h",
            "1d", "3d", "1w", "1M"
        ]);

        // Binance has native 3m candles but not 10m. Use native 5m bars as
        // the source for a correctly aggregated 10m response.
        const resolvedInterval = interval === "10m"
            ? "5m"
            : allowedIntervals.has(interval)
                ? interval
                : "1m";

        const apiBase = market === "futures"
            ? "https://fapi.binance.com"
            : "https://api.binance.com";

        const endpoint = market === "futures"
            ? "/fapi/v1/klines"
            : "/api/v3/klines";

        console.log(
            `[BINANCE API] ${market.toUpperCase()} ${symbol} ${resolvedInterval}`
        );

        const response = await axios.get(
            `${apiBase}${endpoint}`,
            {
                timeout: 10000,
                params: {
                    symbol,
                    interval: resolvedInterval,
                    limit: 1000
                }
            }
        );

        const rows = Array.isArray(response.data) ? response.data : [];
        if (interval !== "10m") return res.json(rows);

        const buckets = new Map();
        for (const row of rows) {
            const time = Number(row?.[0]);
            if (!Number.isFinite(time)) continue;
            const bucketTime = Math.floor(time / 600000) * 600000;
            const bucket = buckets.get(bucketTime);
            if (bucket) bucket.push(row);
            else buckets.set(bucketTime, [row]);
        }
        const candles = [...buckets.entries()]
            .sort(([left], [right]) => left - right)
            .map(([time, bucket]) => {
                bucket.sort((left, right) => Number(left[0]) - Number(right[0]));
                return [
                    time,
                    Number(bucket[0][1]),
                    Math.max(...bucket.map(row => Number(row[2]))),
                    Math.min(...bucket.map(row => Number(row[3]))),
                    Number(bucket[bucket.length - 1][4]),
                    bucket.reduce((total, row) => total + Number(row[5] || 0), 0)
                ];
            });
        return res.json(candles);
    } catch (error) {
        console.error("[BINANCE ERROR]", {
            symbol: req.params?.symbol,
            market: req.query?.market ?? "spot",
            timeframe:
                req.query?.timeframe ??
                req.query?.interval ??
                "1m",
            status: error?.response?.status,
            data: error?.response?.data,
            message: error?.message
        });

        return res.status(error?.response?.status ?? 500).json({
            error:
                error?.response?.data ??
                error?.message ??
                "Binance fetch failed"
        });
    }
});

// ===========================================================================
// DELTA EXCHANGE HISTORICAL DATA
// Retrieve public candles and normalize the result to the frontend OHLCV
// format with epoch timestamps in seconds.
// ===========================================================================

app.get("/api/deltaexchange/:symbol", async (req, res) => {
    try {
        const symbol = String(req.params.symbol ?? "")
            .trim()
            .toUpperCase()
            .replace(/[^A-Z0-9._-]/g, "");

        const interval = String(
            req.query.timeframe ??
            req.query.interval ??
            "1m"
        );

        if (!symbol) {
            return res.status(400).json({
                error: "Delta Exchange symbol is required."
            });
        }

        // Log each symbol/timeframe pair only once per server process.
        // Regular frontend polling should not flood the server console.
        globalThis.__deltaLogged =
            globalThis.__deltaLogged || new Set();

        const deltaLogKey = `${symbol}:${interval}`;

        if (!globalThis.__deltaLogged.has(deltaLogKey)) {
            globalThis.__deltaLogged.add(deltaLogKey);

            console.log(`[DELTA API] ${symbol} ${interval}`);
        }

        const RESOLUTION_MAP = {
            "1m": "1m",
            "3m": "3m",
            "5m": "5m",
            "10m": "5m",
            "15m": "15m",
            "30m": "30m",
            "1h": "1h",
            "2h": "2h",
            "4h": "4h",
            "6h": "6h",
            "1d": "1d",
            "1w": "1w"
        };

        const resolution = RESOLUTION_MAP[interval] ?? "5";

        const stepSeconds = {
            "1m": 60,
            "3m": 180,
            "5m": 300,
            "10m": 600,
            "15m": 900,
            "30m": 1800,
            "1h": 3600,
            "2h": 7200,
            "4h": 14400,
            "6h": 21600,
            "1d": 86400,
            "1w": 604800
        };

        const step = stepSeconds[interval] ?? stepSeconds[resolution] ?? 300;
        const end = Math.floor(Date.now() / 1000);
        const start = end - 1000 * step;

        const apiBase =
            process.env.DELTA_API_BASE ??
            "https://api.india.delta.exchange";

        const response = await axios.get(
            `${apiBase}/v2/history/candles`,
            {
                timeout: 10000,
                params: {
                    symbol,
                    resolution,
                    start,
                    end
                }
            }
        );

        const rows = Array.isArray(response?.data?.result)
            ? response.data.result
            : [];

        const candles = rows
            .map((candle) => ({
                time: Number(candle.time) > 1e12
                    ? Math.floor(Number(candle.time) / 1000)
                    : Math.floor(Number(candle.time)),
                open: Number(candle.open),
                high: Number(candle.high),
                low: Number(candle.low),
                close: Number(candle.close),
                volume: Number(candle.volume ?? 0)
            }))
            .filter((candle) =>
                Number.isFinite(candle.time) &&
                Number.isFinite(candle.open) &&
                Number.isFinite(candle.high) &&
                Number.isFinite(candle.low) &&
                Number.isFinite(candle.close)
            );

        if (interval !== "10m") return res.json(candles);

        const buckets = new Map();
        for (const candle of candles) {
            const bucketTime = Math.floor(candle.time / 600) * 600;
            const bucket = buckets.get(bucketTime);
            if (bucket) bucket.push(candle);
            else buckets.set(bucketTime, [candle]);
        }
        const aggregated = [...buckets.entries()]
            .sort(([left], [right]) => left - right)
            .map(([time, bucket]) => {
                bucket.sort((left, right) => left.time - right.time);
                return {
                    time,
                    open: bucket[0].open,
                    high: Math.max(...bucket.map(candle => candle.high)),
                    low: Math.min(...bucket.map(candle => candle.low)),
                    close: bucket[bucket.length - 1].close,
                    volume: bucket.reduce((total, candle) => total + (candle.volume || 0), 0)
                };
            });
        return res.json(aggregated);
    } catch (error) {
        console.error("[DELTA ERROR]", {
            symbol: req.params?.symbol,
            timeframe:
                req.query?.timeframe ??
                req.query?.interval ??
                "1m",
            status: error?.response?.status,
            data: error?.response?.data,
            message: error?.message
        });

        return res.status(error?.response?.status ?? 500).json({
            error:
                error?.response?.data ??
                error?.message ??
                "Delta Exchange fetch failed"
        });
    }
});

// ===========================================================================
// ZERODHA  Login
// Redirect the user to the broker's authentication page.
// ===========================================================================

// AJALGOHOMES_ZERODHA_SESSION_REUSE BEGIN
// A Kite access token stays valid until about 06:00 IST and Zerodha issues no refresh token.
// If the saved session still works, finish the login without sending the user to Kite again.
async function zerodhaSavedSessionIsValid(scope) {
    try {
        const session = getScopedBrokerSession(scope, "zerodha");
        if (!session?.accessToken || !session?.apiKey) return false;
        const response = await axios.get("https://api.kite.trade/user/profile", {
            headers: { "X-Kite-Version": "3", Authorization: "token " + session.apiKey + ":" + session.accessToken },
            timeout: 8000,
            validateStatus: () => true,
        });
        return response.status === 200;
    } catch { return false; }
}
function zerodhaAlreadyConnectedPage(req) {
    const origin = JSON.stringify(resolveOpenerOrigin(req));
    return "<!DOCTYPE html><html><head><meta charset=\"utf-8\"><title>Zerodha Connected</title></head><body><h2>Zerodha is already connected</h2><p>This window will close automatically.</p><script>(function(){try{if(window.opener&&!window.opener.closed){window.opener.postMessage({type:\"AJALGOHOMES_BROKER_AUTH\",provider:\"zerodha\",status:\"success\"}," + origin + ");}}catch(e){}setTimeout(function(){window.close();},800);})();</script></body></html>";
}
// AJALGOHOMES_ZERODHA_SESSION_REUSE END

app.get("/api/zerodha/login", async (req, res) => {
    // The launcher may initiate one loopback-only OAuth flow with a valid,
    // one-time startup nonce. Normal browser requests still require AJ auth.
    if (req.ajStartupOAuthBroker === "ZERODHA") {
        try {
            console.log("[ZERODHA LOGIN] Initiating startup OAuth flow.");
            const scope = { userId: "__platform_market_data__", tenantId: "platform", accountKey: "primary", credentialScope: { type: "platform", id: "platform" } };
            const state = beginScopedBrokerLogin(scope, "zerodha");
            const loginUrl = new URL(getZerodhaLoginUrl(scope));
            loginUrl.searchParams.set("redirect_params", `aj_state=${encodeURIComponent(state)}`);
            return res.redirect(loginUrl.toString());
        } catch (error) {
            console.error("[ZERODHA LOGIN] Failed to generate login URL:", error?.message);
            return res.status(500).json({ success: false, provider: "zerodha", error: error?.message ?? "Unable to generate Zerodha login URL." });
        }
    }
    try {
        console.log("[ZERODHA LOGIN] Initiating scoped login.");
        const scope = resolveBrokerSessionScope(req, "zerodha");
        if (String(req.query?.force ?? "") !== "1" && await zerodhaSavedSessionIsValid(scope)) {
            console.log("[ZERODHA LOGIN] Saved session is still valid; Kite login skipped.");
            return res.status(200).type("html").send(zerodhaAlreadyConnectedPage(req));
        }
        const state = beginScopedBrokerLogin(scope, "zerodha");
        const loginUrl = new URL(getZerodhaLoginUrl(scope));
        loginUrl.searchParams.set("redirect_params", `aj_state=${encodeURIComponent(state)}`);
        return res.redirect(loginUrl.toString());
    } catch (error) {
        console.error(
            "[ZERODHA LOGIN] Failed to generate login URL:",
            error?.message
        );

        return res.status(500).json({
            success: false,
            provider: "zerodha",
            error:
                error?.message ??
                "Unable to generate Zerodha login URL."
        });
    }
});

// ===========================================================================
// FYERS  Login
// Start interactive authentication.
// ===========================================================================

function fyersSessionScope(req, brokerName = "fyers") {
    // Keep FYERS and INDstocks credential/session scope identical to the
    // shared resolver used by broker login, callbacks and read-only verification.
    // This prevents the status/login routes from deriving a different tenant
    // or account scope than the encrypted SQLite session store.
    return resolveBrokerSessionScope(req, brokerName);
}

app.get("/api/fyers/login", (req, res) => authRoutes.requireAuth(req, res, () => {
    try {
        // FYERS OAuth must always be initiated for the authenticated AJ user.
        // Never create a platform/global session with a null scope.
        const scope = fyersSessionScope(req, "fyers");
        const loginUrl = generateFyersLoginUrl(scope);
        return res.redirect(loginUrl);
    } catch (error) {
        console.error("[FYERS LOGIN] Scoped login initiation failed.", {
            userId: String(req.ajUser?.id ?? req.ajUser?.sub ?? "unresolved"),
            code: String(error?.code ?? "FYERS_LOGIN_SCOPE_FAILED")
        });
        return res.status(Number(error?.httpStatus ?? 403)).json({
            ok: false,
            provider: "fyers",
            code: String(error?.code ?? "FYERS_LOGIN_SCOPE_FAILED"),
            error: error?.message || "Unable to generate FYERS login URL."
        });
    }
}));

// ===========================================================================
// FYERS  Authentication callback
// Exchange the authorization code and notify the opener window.
// ===========================================================================

app.get("/api/fyers/callback", async (req, res) => {
    try {
        const state = String(req.query.state ?? "");
        const sessionScope = consumeFyersLoginState(state);
        if (!sessionScope || (!sessionScope.legacy && (!sessionScope.userId || !sessionScope.tenantId))) {
            throw new Error("Invalid or expired FYERS login state. Start login again from your authenticated account.");
        }
        const effectiveScope = sessionScope.legacy ? null : sessionScope;

        const authCode =
            req.query.auth_code ??
            req.query.authCode ??
            req.query.code;

        if (!authCode) {
            throw new Error("FYERS authorization code missing.");
        }

        console.log(
            "[FYERS CALLBACK] Authorization code received."
        );

        const session = await exchangeFyersAuthCode(
            String(authCode),
            effectiveScope
        );

        console.log(
            "[FYERS CALLBACK] Authentication successful.",
            {
                hasAccessToken: Boolean(session?.accessToken)
            }
        );

        const openerOrigin = resolveOpenerOrigin(req);
        return res
            .status(200)
            .type("html")
            .send(`
<!doctype html>
<html>
<head>
    <meta charset="utf-8">
    <title>FYERS Connected</title>
</head>
<body>
    <script>
        (function () {
            try {
                if (window.opener && !window.opener.closed) {
                    window.opener.postMessage(
                        {
                            type: "AJALGOHOMES_BROKER_AUTH",
                            provider: "fyers",
                            status: "success"
                        },
                        ${JSON.stringify(openerOrigin)}
                    );
                }
            } catch (error) {
                console.error(error);
            }

            setTimeout(function () {
                window.close();
            }, 300);
        })();
    </script>

    <p>FYERS connected. This window can be closed.</p>
</body>
</html>
            `);
    } catch (error) {
        console.error("[FYERS CALLBACK] FAILED:", {
            message: String(error?.message ?? "FYERS authentication failed."),
            status: error?.response?.status
        });

        const safeMessage = JSON.stringify(
            error?.message ?? "FYERS authentication failed."
        );

        const safeHtmlMessage = String(
            error?.message ?? "Unknown error"
        ).replace(/[&<>"']/g, (char) => ({
            "&": "&amp;",
            "<": "&lt;",
            ">": "&gt;",
            '"': "&quot;",
            "'": "&#39;"
        }[char]));

        const openerOrigin = resolveOpenerOrigin(req);
        return res
            .status(500)
            .type("html")
            .send(`
<!doctype html>
<html>
<head>
    <meta charset="utf-8">
    <title>FYERS Authentication Failed</title>
</head>
<body>
    <script>
        (function () {
            try {
                if (window.opener && !window.opener.closed) {
                    window.opener.postMessage(
                        {
                            type: "AJALGOHOMES_BROKER_AUTH",
                            provider: "fyers",
                            status: "error",
                            message: ${safeMessage}
                        },
                        ${JSON.stringify(openerOrigin)}
                    );
                }
            } catch (error) {}
        })();
    </script>

    <h3>FYERS authentication failed</h3>
    <pre>${safeHtmlMessage}</pre>
</body>
</html>
            `);
    }
});

// ===========================================================================
// FYERS  Session status and logout
// ===========================================================================

app.post("/api/fyers/refresh", (req,res) => authRoutes.requireAuth(req,res,async () => {
    try {
        const scope=fyersSessionScope(req); await refreshFyersAccessToken(scope);
        const status=getFyersLoginStatus(scope);
        return res.json({success:true,provider:"fyers",loggedIn:Boolean(status.loggedIn),lastRefreshAt:status.lastRefreshAt ?? new Date().toISOString()});
    } catch(error) {
        console.error("[FYERS REFRESH]",{status:error?.response?.status ?? null});
        return res.status(502).json({success:false,provider:"fyers",code:"FYERS_REFRESH_FAILED",message:"FYERS session refresh failed for the current tenant/user. Re-authenticate if the refresh token is invalid."});
    }
}));

app.get("/api/fyers/status", (req, res) => authRoutes.requireAuth(req, res, () => {
    try {
        const status = getFyersLoginStatus(fyersSessionScope(req));
        return res.json({
            provider: "fyers",
            configured: Boolean(status?.configured),
            loggedIn: Boolean(status?.loggedIn),
            hasAccessToken: Boolean(status?.hasAccessToken),
            hasRefreshToken: Boolean(status?.hasRefreshToken),
            generatedAt: status?.generatedAt ?? null,
            lastRefreshAt: status?.lastRefreshAt ?? null,
            expiresAt: status?.expiresAt ?? null,
            minutesRemaining: status?.minutesRemaining ?? 0,
            lastAuthError: status?.lastAuthError ?? null
        });
    } catch (error) {
        console.error("[FYERS STATUS]", error);

        return res.status(500).json({
            loggedIn: false,
            status: "server_unavailable",
            message:
                error?.message ??
                "Unable to read FYERS session."
        });
    }
}));

app.post("/api/fyers/logout", (req, res) => authRoutes.requireAuth(req, res, async () => {
    try {
        const scope = fyersSessionScope(req);
        // Close only this tenant/user/account worker before its token is cleared.
        await feedManager.stopProvider("fyers", { scope });
        fyersLogout(scope);
        invalidateBrokerReadonlyCache(scope, "fyers");

        return res.set("Cache-Control", "no-store").json({
            ok: true,
            provider: "fyers",
            loggedIn: false
        });
    } catch (error) {
        console.error("[FYERS LOGOUT]", error);

        return res.status(500).json({
            ok: false,
            provider: "fyers",
            error:
                error?.message ??
                "Unable to logout FYERS."
        });
    }
}));

// ===========================================================================
// ALICE BLUE  Login
// Reuse an existing session where available; otherwise start broker login.
// ===========================================================================

app.get("/api/aliceblue/login", (req, res) => {
    try {
        const scope = resolveBrokerSessionScope(req, "aliceblue");
        const state = beginScopedBrokerLogin(scope, "aliceblue");
        if (false && isAliceBlueLoggedIn() && String(req.query.force ?? "") !== "1") {
            return res.status(200).type("html").send(`
<!doctype html>
<html>
<head>
    <meta charset="utf-8">
    <title>Alice Blue Already Connected</title>
</head>
<body>
    <h2>Alice Blue is already connected.</h2>
    <p>No additional login is required.</p>

    <script>
        if (window.opener && !window.opener.closed) {
            window.opener.postMessage(
                {
                    type: "AJALGOHOMES_BROKER_AUTH",
                    provider: "aliceblue",
                    status: "success"
                },
                ${JSON.stringify(resolveOpenerOrigin(req))}
            );
        }

        window.close();
    </script>
</body>
</html>
            `);
        }

        const loginUrl = new URL(generateAliceBlueLoginUrl(scope));
        const redirectUri = loginUrl.searchParams.get("redirect_uri");
        if (!redirectUri) throw new Error("Alice Blue redirect_uri is missing.");

        // Ensure aj_state is appended only once.
        const callbackUrl = new URL(redirectUri);
        callbackUrl.searchParams.set("aj_state", state);

        // Remove any existing duplicate aj_state from the original redirect_uri
        // to prevent parameter duplication which may confuse broker servers.
        loginUrl.searchParams.set("redirect_uri", callbackUrl.toString());
        return res.redirect(loginUrl.toString());
    } catch (error) {
        console.error("[ALICEBLUE LOGIN] Failed:", error?.message);

        return res.status(500).json({
            ok: false,
            provider: "aliceblue",
            error:
                error?.message ??
                "Unable to generate Alice Blue login URL."
        });
    }
});

// ===========================================================================
// ALICE BLUE  Authentication callback
// Validate callback parameters, exchange the redirect URL for a session,
// and notify the frontend popup opener of the authentication result.
// ===========================================================================

app.get("/api/aliceblue/callback", async (req, res) => {
    try {
        // AliceBlue may return aj_state inside redirect_uri instead of
        // as a top-level callback query parameter.
        let nestedState = null;
        try {
            const returnedRedirectUri = String(req.query.redirect_uri ?? "").trim();
            if (returnedRedirectUri) {
                nestedState = new URL(returnedRedirectUri).searchParams.get("aj_state");
            }
        } catch {
            nestedState = null;
        }

        const callbackState = String(req.query.aj_state ?? nestedState ?? "").trim();
        console.info("[ALICEBLUE CALLBACK STATE]", {
            topLevelStatePresent: Boolean(req.query.aj_state),
            redirectUriStatePresent: Boolean(nestedState),
            stateSource: req.query.aj_state ? "query" : nestedState ? "redirect_uri" : "missing"
        });

        const scopedAttempt = requireScopedBrokerCallback(callbackState, "aliceblue");
        const authCode = String(
            req.query.authCode ??
            req.query.auth_code ??
            ""
        ).trim();

        const userId = String(
            req.query.userId ?? ""
        ).trim();

        const appCode = String(
            req.query.appcode ??
            req.query.appCode ??
            ""
        ).trim();

        if (!authCode) {
            throw new Error("Alice Blue authCode missing.");
        }

        if (!userId) {
            throw new Error("Alice Blue userId missing.");
        }

        const configuredAppCode = String(getAliceBlueAppCode(scopedAttempt.scope) || "").trim();
        const appCodeMatches = Boolean(appCode && configuredAppCode && appCode.toLowerCase() === configuredAppCode.toLowerCase());
        console.info("[ALICEBLUE CALLBACK] Received.", {
            tenantId: String(scopedAttempt.scope.tenantId),
            userId: String(scopedAttempt.scope.userId),
            accountKey: String(scopedAttempt.scope.accountKey || "primary"),
            callbackUserIdPresent: Boolean(userId),
            callbackAppCodePresent: Boolean(appCode),
            configuredAppCodePresent: Boolean(configuredAppCode),
            callbackAppCodeMatches: appCode ? appCodeMatches : null,
            authCodePresent: Boolean(authCode),
            credentialSource: "encrypted_sqlite_scoped_settings"
        });
        if (appCode && configuredAppCode && !appCodeMatches) {
            throw Object.assign(new Error("AliceBlue callback App Code does not match the App Code configured for this AJ account."), { code: "ALICEBLUE_CALLBACK_APPCODE_MISMATCH", httpStatus: 401 });
        }

        const session = await exchangeAliceBlueAuthCode(userId, authCode, { persist: false, scope: scopedAttempt.scope });
        if (String(session?.userId || "") !== userId) throw new Error("Alice Blue returned a mismatched broker account identity.");
        saveScopedBrokerSession(scopedAttempt, "aliceblue", session);

        console.log("[ALICEBLUE CALLBACK] Login successful.", {
            hasSession: Boolean(session?.userSession),
            hasClientId: Boolean(session?.clientId)
        });

        const openerOrigin = resolveOpenerOrigin(req);
        return res
            .status(200)
            .type("html")
            .send(`
<!doctype html>
<html>
<head>
    <meta charset="utf-8">
    <title>Alice Blue Connected</title>
</head>
<body>
    <script>
        (function () {
            try {
                if (window.opener && !window.opener.closed) {
                    window.opener.postMessage(
                        {
                            type: "AJALGOHOMES_BROKER_AUTH",
                            provider: "aliceblue",
                            status: "success"
                        },
                        ${JSON.stringify(openerOrigin)}
                    );
                }
            } catch (error) {
                console.error(error);
            }

            setTimeout(function () {
                window.close();
            }, 300);
        })();
    </script>

    <h3>Alice Blue authentication successful.</h3>
    <p>You can close this window.</p>
</body>
</html>
            `);
    } catch (error) {
        console.error(
            "[ALICEBLUE CALLBACK] Authentication failed.",
            {
                httpStatus: error?.httpStatus ?? error?.response?.status ?? null,
                errorCode: error?.code ?? null,
                providerStatus:
                    typeof error?.response?.data?.status === "string"
                        ? error.response.data.status
                        : null,
                responseKeys:
                    error?.response?.data &&
                    typeof error.response.data === "object"
                        ? Object.keys(error.response.data)
                        : [],
                errorType: error?.name ?? "Error"
            }
        );

        const openerOrigin = resolveOpenerOrigin(req);
        return res
            .status(500)
            .type("html")
            .send(`
<!doctype html>
<html>
<head>
    <meta charset="utf-8">
    <title>Alice Blue Authentication Failed</title>
</head>
<body>
    <h3>Alice Blue authentication failed</h3>
    <p>
        Authentication failed. Return to the trading platform
        and try again.
    </p>

    <script>
        (function () {
            try {
                if (window.opener && !window.opener.closed) {
                    window.opener.postMessage(
                        {
                            type: "AJALGOHOMES_BROKER_AUTH",
                            provider: "aliceblue",
                            status: "error",
                            message: "Alice Blue authentication failed."
                        },
                        ${JSON.stringify(openerOrigin)}
                    );
                }
            } catch (error) {}
            setTimeout(function () { window.close(); }, 500);
        })();
    </script>
    <p>This window will close automatically. Return to AJ Institutional and retry if needed.</p>
</body>
</html>
            `);
    }
});

// ===========================================================================
// ALICE BLUE  Session status and logout
// ===========================================================================

// AJ_CALLBACK_RELAY_V1 BEGIN
// A broker redirects the browser to the callback URL registered at the broker (localhost).
// On a hosted install that page cannot load, so the signed-in user's browser sends the
// address here and the existing callback handler is completed on this server's own domain.
app.post("/api/broker/callback-relay", (req, res) => authRoutes.requireAuth(req, res, () => {
    try {
        const provider = String(req.body?.provider ?? "").trim().toLowerCase();
        if (!["aliceblue", "zerodha", "fyers"].includes(provider)) return res.status(400).json({ ok: false, error: "Unsupported broker." });
        let pasted = null;
        try { pasted = new URL(String(req.body?.url ?? "").trim()); } catch { pasted = null; }
        if (!pasted || pasted.pathname !== "/api/" + provider + "/callback") return res.status(400).json({ ok: false, error: "That address is not a " + provider + " callback address." });
        let ownHost = "";
        try { ownHost = new URL(resolveOpenerOrigin(req)).hostname.toLowerCase(); } catch { ownHost = ""; }
        const host = pasted.hostname.toLowerCase();
        if (!["localhost", "127.0.0.1", "[::1]", "::1"].includes(host) && host !== ownHost) return res.status(400).json({ ok: false, error: "Unexpected callback host." });
        const params = new URLSearchParams(pasted.search);
        if (provider === "fyers") {
            if (!params.get("state")) return res.status(400).json({ ok: false, error: "The address has no state. Start the login again." });
        } else if (!params.get("aj_state")) {
            let nested = null;
            try { nested = new URL(String(params.get("redirect_uri") ?? "")).searchParams.get("aj_state"); } catch { nested = null; }
            const recovered = nested || peekPendingBrokerState(resolveBrokerSessionScope(req, provider), provider);
            if (!recovered) return res.status(400).json({ ok: false, error: "No pending " + provider + " login for this account (it may have expired). Start the login again." });
            params.set("aj_state", recovered);
        }
        return res.json({ ok: true, path: "/api/" + provider + "/callback?" + params.toString() });
    } catch (error) {
        console.error("[BROKER CALLBACK RELAY] Failed:", error?.message);
        return res.status(500).json({ ok: false, error: "Unable to prepare the broker callback." });
    }
}));
// AJ_CALLBACK_RELAY_V1 END

// AJALGOHOMES_CALLBACK_DEFAULTS_V1 BEGIN
// Tells the signed-in user which callback address to register at each broker for this deployment.
app.get("/api/broker/callback-defaults", (req, res) => authRoutes.requireAuth(req, res, async () => {
    try { return res.json({ ok: true, ...(await getDeploymentInfo()) }); }
    catch (error) { return res.status(500).json({ ok: false, error: "Unable to determine the deployment callback addresses." }); }
}));
// AJALGOHOMES_CALLBACK_DEFAULTS_V1 END

app.get("/api/aliceblue/status", (req, res) => {
    try {
        const scope = resolveBrokerSessionScope(req, "aliceblue");
        const status = getAliceBlueTokenStatus(scope);
        return res.json({
            provider: "aliceblue",
            configured: Boolean(status.configured),
            loggedIn: Boolean(status.hasSession && status.userId),
            status: status.configured ? (status.hasSession ? "connected" : "login_required") : "credentials_not_configured",
            userId: status.userId ?? null,
            hasSession: Boolean(status.hasSession),
            generatedAt: status.generatedAt ?? null
        });
    } catch (error) {
        console.error("[ALICEBLUE STATUS]", error);

        return res.status(500).json({
            provider: "aliceblue",
            loggedIn: false,
            status: "server_unavailable",
            message:
                error?.message ??
                "Unable to read Alice Blue session."
        });
    }
});

app.post("/api/aliceblue/logout", (req, res) => authRoutes.requireAuth(req, res, async () => {
    try {
        const scope = resolveBrokerSessionScope(req, "aliceblue");
        // Close this account's isolated market-data socket before clearing credentials.
        await feedManager.stopProvider("aliceblue", { scope });
        await aliceBlueLogout(scope);
        invalidateBrokerReadonlyCache(scope, "aliceblue");
        return res.set("Cache-Control", "no-store").json({ success: true, provider: "aliceblue", loggedIn: false });
    } catch (error) {
        console.error("[ALICEBLUE LOGOUT]", error?.message || error);
        return res.status(Number(error?.httpStatus || 403)).json({ success: false, provider: "aliceblue", error: "Unable to logout the authenticated Alice Blue account." });
    }
}));

// ===========================================================================
// SYMBOL-MASTER INITIALIZATION AND DAILY REFRESH
//
// These calls initialize each broker's master before HTTPS begins listening.
// The refresh functions register their scheduled background work.
// ===========================================================================

const PORT = process.env.PORT || 3001;

// ---------------------------------------------------------------------------
// Alice Blue symbol master
// ---------------------------------------------------------------------------

try {
    const aliceBlueSymbolStatus = await initializeAliceBlueSymbols({
        downloadIfMissing: true
    });

    startSymbolRefresh();

    console.log(
        "[ALICEBLUE SYMBOLS] Initialized:",
        aliceBlueSymbolStatus
    );
} catch (error) {
    console.error(
        "[ALICEBLUE SYMBOLS] Initialization failed:",
        error?.message ?? error
    );
}

// Start the worker independently of login state. The worker's own logic
// determines whether authenticated synchronization can currently proceed.
startAliceBlueSync();

// ---------------------------------------------------------------------------
// FYERS option/symbol master
// ---------------------------------------------------------------------------

try {
    const fyersSymbolStatus = await initializeFyersSymbolMaster({
        downloadIfMissing: true
    });

    startFyersSymbolRefresh();

    console.log(
        "[FYERS SYMBOL MASTER] Initialized:",
        fyersSymbolStatus
    );
} catch (error) {
    console.error(
        "[FYERS SYMBOL MASTER] Initialization failed:",
        error?.message ?? error
    );
}

// ---------------------------------------------------------------------------
// IndStocks symbol master
// ---------------------------------------------------------------------------

try {
    // Startup has no authenticated tenant/account scope. Load the local contract cache only.
    // Network refresh is initiated only from a scoped authenticated workflow.
    const indstocksSymbolStatus = await initializeIndstocksSymbols({
        downloadIfMissing: false
    });

    console.log(
        "[INDSTOCKS SYMBOLS] Initialized:",
        indstocksSymbolStatus
    );
} catch (error) {
    console.error(
        "[INDSTOCKS SYMBOLS] Initialization failed:",
        error?.message ?? error
    );
}

// ---------------------------------------------------------------------------
// Dhan symbol master
// ---------------------------------------------------------------------------

try {
        // Dhan's instrument master is public, so it can be downloaded at startup when no local cache exists.
    const dhanSymbolStatus = await initializeDhanSymbols({
        downloadIfMissing: true
    });

    console.log(
        "[DHAN SYMBOLS] Initialized:",
        dhanSymbolStatus
    );
} catch (error) {
    console.error(
        "[DHAN SYMBOLS] Initialization failed:",
        error?.message ?? error
    );
}

// ---------------------------------------------------------------------------
// FYERS equity master
// ---------------------------------------------------------------------------

try {
    const fyersEquityStatus = await initializeFyersEquityMaster({
        downloadIfMissing: true
    });

    startFyersEquityRefresh();

    console.log(
        "[FYERS EQUITY MASTER] Initialized:",
        fyersEquityStatus
    );
} catch (error) {
    console.error(
        "[FYERS EQUITY MASTER] Initialization failed:",
        error?.message ?? error
    );
}

// AJ_PRODUCTION_STATIC_RUNTIME_V1
// Serve Vite's compiled assets from dist. index:false keeps SPA fallback explicit.
const PRODUCTION_DIST_DIR = path.resolve(process.cwd(), "dist");
if (!fs.existsSync(path.join(PRODUCTION_DIST_DIR, "index.html"))) {
    throw new Error(`[PRODUCTION] dist/index.html not found. Run npm run build first.`);
}
app.use("/assets", compression());
app.use(express.static(PRODUCTION_DIST_DIR, {
    index: false,
    fallthrough: true,
    immutable: true,
    maxAge: "1y"
}));

// Client-side route fallback. API, WebSocket, health, and diagnostic paths
// must never receive the React application document.
app.use((req, res, next) => {
    if (req.method !== "GET") return next();
    const requestPath = String(req.path || "/");
    if (
        requestPath === "/health" ||
        requestPath === "/debug" ||
        requestPath === "/ws/market" ||
        requestPath === "/api" ||
        requestPath.startsWith("/api/") ||
        requestPath.startsWith("/ws/") ||
        requestPath.startsWith("/.well-known/")
    ) return next();

    if (!req.accepts("html")) return next();
    if (process.env.AJ_BINDER_MODE === "1") {
        const binderPrefix = String(process.env.AJ_BINDER_SERVICE_PREFIX || "/").replace(/\/+$/, "/");
        const binderPort = Number(process.env.AJ_BINDER_PORT || PORT || 3001);
        const publicBase = `${binderPrefix}proxy/${binderPort}/`;
        let html = fs.readFileSync(path.join(PRODUCTION_DIST_DIR, "index.html"), "utf8");
        const runtimeConfig = `<base href="${publicBase}"><script>window.__AJ_BINDER_BASE_PATH__=${JSON.stringify(publicBase)};</script>`;
        html = html.replace("</head>", `${runtimeConfig}</head>`);
        res.status(200).type("html").send(html);
        return;
    }
    return res.sendFile(path.join(PRODUCTION_DIST_DIR, "index.html"));
});
// SERVER TRANSPORT
// Normal production keeps the AJ Trade TLS certificate and shared-proxy path.
// Binder is behind JupyterHub HTTPS ingress and must use internal HTTP only.
const IS_BINDER_RUNTIME = process.env.AJ_BINDER_MODE === "1";
let server;

if (IS_BINDER_RUNTIME) {
    server = http.createServer(app);
    console.log("[BINDER] Internal HTTP enabled; Binder/JupyterHub owns public HTTPS.");
} else {
    // Use the same runtime certificate directory as the production proxy.
    // AJ_RUNTIME_TLS_DIR may be absolute or relative to the project root.
    const RUNTIME_TLS_DIR = path.resolve(
        process.env.AJ_RUNTIME_TLS_DIR || path.join(process.cwd(), "server", ".runtime-cert", "tls")
    );
    const tlsHostRaw = process.env.AJ_LOCAL_TLS_HOSTNAME || process.env.AJ_PUBLIC_HOST || process.env.AJ_PUBLIC_ORIGIN || "localhost";
    let tlsHostname = "localhost";
    for (const candidate of String(tlsHostRaw).split(/[;,\s]+/).filter(Boolean)) {
        try {
            const host = /^https?:\/\//i.test(candidate) ? new URL(candidate).hostname : candidate.replace(/:\d+$/, "");
            if (host && !/[\s/\\,;]/.test(host)) { tlsHostname = host.toLowerCase(); break; }
        } catch {}
    }
    const TLS_KEY = path.join(RUNTIME_TLS_DIR, `${tlsHostname}-tls-key.pem`);
    const TLS_CERT = path.join(RUNTIME_TLS_DIR, `${tlsHostname}-tls-cert.pem`);

    if (!fs.existsSync(TLS_KEY)) {
        throw new Error(`[HTTPS] TLS key not found: ${TLS_KEY}`);
    }
    if (!fs.existsSync(TLS_CERT)) {
        throw new Error(`[HTTPS] TLS certificate not found: ${TLS_CERT}`);
    }

    server = https.createServer({
        key: fs.readFileSync(TLS_KEY),
        cert: fs.readFileSync(TLS_CERT)
    }, app);
}

const bindHost = process.env.BACKEND_HOST || "0.0.0.0";
server.listen(PORT, bindHost, () => {
    startCandleHistorySyncScheduler();
    startGiftNiftyQuotePolling();
    startNotificationCleanup();
    console.log("YAHOO ROUTE LOADED");
    console.log("BINANCE ROUTE LOADED");
    console.log("ZERODHA ROUTE LOADED");
    console.log("FYERS FEED LOADED");
    console.log("ALICE BLUE FEED LOADED");
    console.log("FYERS LOGIN ROUTE LOADED");
    console.log("ALICE BLUE LOGIN ROUTE LOADED");

    if (IS_BINDER_RUNTIME) {
        const binderPrefix = String(process.env.AJ_BINDER_SERVICE_PREFIX || "/").replace(/\/+$/, "/");
        const binderPort = Number(process.env.AJ_BINDER_PORT || PORT || 3001);
        console.log(`[BINDER] AJ Institutional HTTP server listening on ${bindHost}:${PORT}`);
        console.log(`[BINDER] Open through JupyterHub: ${binderPrefix}proxy/${binderPort}/`);
    } else {
        console.log("AJ v2 HTTPS Server running on port", PORT);
        console.log("[HTTPS] Backend:", `https://localhost:${PORT}`);
    }
});

// ===========================================================================
// AUTHENTICATED MARKET QUOTE WEBSOCKET
// Same-origin aj_session cookie is validated by authRoutes against SQLite.
// ===========================================================================

const wss = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024 });
const MARKET_WS_PATH = "/ws/market";
// AJ_DIAG_20261104 -- temporary market-WS diagnostics (no credentials, rate-limited)
const mwsSeen = new Map();
function mwsLog(event, data = {}, throttleKey = "", throttleMs = 0) {
    try {
        if (throttleMs > 0) {
            const k = event + "|" + throttleKey;
            const now = Date.now();
            if (now - (mwsSeen.get(k) || 0) < throttleMs) return;
            mwsSeen.set(k, now);
            if (mwsSeen.size > 500) mwsSeen.clear();
        }
        console.info("[MARKET WS] " + event + " " + JSON.stringify(data));
    } catch { /* diagnostics must never affect the feed */ }
}
const mwsProviderTicks = new Map();
feedManager.onTick(tick => {
    const p = String(tick?.provider || tick?.feedSource || "").toLowerCase();
    const n = (mwsProviderTicks.get(p) || 0) + 1;
    mwsProviderTicks.set(p, n);
    if (n === 1) mwsLog("BROKER_FIRST_TICK", {
        stage: "provider_tick_received", provider: p,
        symbol: String(tick?.symbol ?? ""), exchange: String(tick?.exchange ?? ""),
        token: String(tick?.token ?? tick?.securityId ?? ""),
        ltp: tick?.ltp,
        localReceiveTimestamp: new Date().toISOString(),
        providerTimestamp: tick?.timestamp ?? tick?.time ?? null,
        exchangeTimestamp: tick?.exchangeTimestamp ?? tick?.exchange_timestamp ?? null,
        quoteSequence: tick?.sequence ?? tick?.seq ?? null
    });
});

// Normalize provider exchange labels without changing native instrument IDs.
function normalizeMarketExchange(value) {
    const raw = String(value || "").trim().toUpperCase();
    if (!raw) return "";
    if (raw.startsWith("NSE")) return "NSE";
    if (raw.startsWith("BSE")) return "BSE";
    if (raw.startsWith("NFO")) return "NFO";
    if (raw.startsWith("BFO")) return "BFO";
    if (raw.startsWith("MCX")) return "MCX";
    return raw.split(/[|:_-]/, 1)[0];
}

function normalizeMarketIdentity(value) {
    return String(value ?? "").trim().toUpperCase().replace(/\s+/g, "");
}

server.on("upgrade", (request, socket, head) => {
    let pathname = "";
    try { pathname = new URL(request.url || "/", `https://${request.headers.host || "localhost"}`).pathname; }
    catch { socket.destroy(); return; }
    if (pathname !== MARKET_WS_PATH) { socket.destroy(); return; }
    mwsLog("MARKET_WS_CONNECT_ATTEMPT", { originHost: (() => { try { return new URL(String(request.headers.origin || "")).host; } catch { return String(request.headers.origin || ""); } })(), host: String(request.headers.host || ""), cookiePresent: /(?:^|;\s*)aj_session=/.test(String(request.headers.cookie || "")) }, "attempt", 5000);
    const user = authRoutes.authenticateWebSocket(request);
    if (!user) { mwsLog("MARKET_WS_AUTH_REJECTED", { originHost: (() => { try { return new URL(String(request.headers.origin || "")).host; } catch { return String(request.headers.origin || ""); } })(), host: String(request.headers.host || ""), cookiePresent: /(?:^|;\s*)aj_session=/.test(String(request.headers.cookie || "")) }, "rejected", 5000); socket.write("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n"); socket.destroy(); return; }
    mwsLog("MARKET_WS_AUTH_ACCEPTED", { user: String(user.id || "").slice(0, 8) }, "accepted", 5000);
    wss.handleUpgrade(request, socket, head, ws => { ws.ajUser = user; wss.emit("connection", ws, request); });
});

// AJ_DIAG_WS_USER_LOG_V1 BEGIN -- per-user /ws/market log: connect / close / subscribe (temporary diagnostic)
{
  const __wsUser = (s) => s?.ajUser ?? {};
  const __wsId = (s) => String(__wsUser(s).id ?? __wsUser(s).userId ?? "unknown");
  const __wsLog = (event, s, extra = {}) => {
    try {
      const u = __wsUser(s);
      console.log("[WS USER] " + JSON.stringify({ event, userId: __wsId(s), email: u.email ?? null, tenantId: u.tenantId ?? null, role: u.role ?? null, clients: wss.clients.size, at: new Date().toISOString(), ...extra }));
    } catch {}
  };
  wss.on("connection", (s) => {
    const t0 = Date.now();
    __wsLog("connected", s);
    s.on("message", (data) => {
      try {
        const text = typeof data === "string" ? data : data?.toString?.("utf8");
        if (!text || text.length > 4096 || text[0] !== "{") return;
        const m = JSON.parse(text);
        const kind = String(m?.type ?? m?.action ?? m?.op ?? m?.event ?? "");
        if (!/subscribe/i.test(kind)) return;
        __wsLog(/unsub/i.test(kind) ? "unsubscribe" : "subscribe", s, { kind, provider: m?.provider ?? null, symbol: m?.symbol ?? m?.requested ?? null, exchange: m?.exchange ?? null, requestId: m?.requestId ?? null });
      } catch {}
    });
    s.on("close", (code) => __wsLog("closed", s, { code, aliveMs: Date.now() - t0 }));
  });
  let __wsLastTotal = 0;
  setInterval(() => {
    const per = {};
    for (const c of wss.clients) { const k = __wsId(c); per[k] = (per[k] || 0) + 1; }
    const total = wss.clients.size;
    if (total !== __wsLastTotal) {
      console.log("[WS USERS] " + JSON.stringify({ total, perUser: per, at: new Date().toISOString() }));
      __wsLastTotal = total;
    }
  }, 60000).unref();
}
// AJ_DIAG_WS_USER_LOG_V1 END
wss.on("connection", socket => {
    const subscriptions = new Map();
    const send = payload => { if (socket.readyState === 1) socket.send(JSON.stringify(payload)); };

    socket.on("message", async raw => {
        let message;
        try { message = JSON.parse(raw.toString()); } catch { send({ type: "error", error: "Invalid JSON." }); return; }
        if (message.action === "ping") { send({ type: "pong", timestamp: Date.now() }); return; }
        const requestId = String(message.requestId || "").slice(0, 128);
        const provider = String(message.provider || "").trim().toLowerCase();
        const symbol = String(message.symbol || "").trim();
        if (!requestId || !["fyers", "aliceblue", "indstocks", "zerodha", "dhan"].includes(provider) || !symbol || symbol.length > 100) {
            mwsLog("MARKET_WS_SUBSCRIBE_ERROR", { requestId, provider, symbol, error: "invalid subscription fields" }, requestId, 5000); send({ type: "error", requestId, error: "Invalid quote subscription. Supported providers: fyers, aliceblue, indstocks, zerodha, dhan." }); return;
        }
        if (!authRoutes.canAccessBroker(socket.ajUser, provider)) { mwsLog("MARKET_WS_SUBSCRIBE_ERROR", { requestId, provider, symbol, error: "broker access denied" }, requestId, 5000); send({ type: "error", requestId, error: "Broker access denied." }); return; }
        if (message.action === "unsubscribe") {
            const existing = subscriptions.get(requestId);
            if (existing) { subscriptions.delete(requestId); try { await feedManager.unsubscribeProvider(existing.provider, existing.unsubscribeSymbol, existing.subscriptionKey, existing.context); } catch (e) { console.warn("[WS] Unsubscribe failed:", e?.message); } }
            send({ type: "unsubscribed", requestId }); return;
        }
        if (message.action !== "subscribe") return;
        mwsLog("MARKET_WS_SUBSCRIBE_REQUEST", { requestId, provider, symbol, exchange: String(message.exchange || "") }, requestId + ":req", 5000);
        const old = subscriptions.get(requestId);
        if (old) { try { await feedManager.unsubscribeProvider(old.provider, old.unsubscribeSymbol, old.subscriptionKey, old.context); } catch {} subscriptions.delete(requestId); }
        try {
            // Only the account selector is accepted from the browser. Tenant and user
            // identity are derived from the authenticated WebSocket principal.
            const requestedAccountKey = String(message.accountKey || "primary").trim();
            const scope = resolveBrokerSessionScope({
                ajUser: socket.ajUser,
                query: {},
                body: { accountKey: requestedAccountKey }
            }, provider);
            const scopeKey = `${String(scope.tenantId)}:${String(scope.userId)}:${String(scope.accountKey || "primary")}`;
            mwsLog("MARKET_WS_SCOPE_RESOLVED", { requestId, provider, accountKey: scope.accountKey, hasTenantScope: Boolean(scope.tenantId), hasUserScope: Boolean(scope.userId) }, requestId + ":scope", 5000);
            const result = await feedManager.subscribeProvider(provider, symbol, { scope });
            const resolved = result.resolved;
            const identity = typeof resolved === "string" ? resolved : (resolved?.key || resolved?.symbol || resolved?.providerSymbol || symbol);
            const unsubscribeSymbol = typeof resolved === "string" ? resolved : (resolved?.key || resolved?.symbol || resolved?.providerSymbol || symbol);
            const nativeToken = resolved?.token ?? resolved?.securityId ?? resolved?.securityID ?? resolved?.instrumentToken ?? null;
            const nativeExchange = normalizeMarketExchange(resolved?.exchange || message.exchange);
            subscriptions.set(requestId, {
                provider,
                requestedSymbol: normalizeMarketIdentity(symbol),
                requestedDisplaySymbol: symbol.toUpperCase(),
                exchange: nativeExchange,
                identity: normalizeMarketIdentity(identity),
                nativeToken: nativeToken == null ? "" : String(nativeToken).trim(),
                accountKey: String(scope.accountKey || "primary"),
                scopeKey,
                unsubscribeSymbol,
                subscriptionKey: result.subscriptionKey,
                context: result.context
            });
            console.info("[MARKET WS] subscribed", { requestId, provider, requested: symbol, identity, nativeExchange, nativeToken: nativeToken ?? undefined });
            { // AJ_DIAG_20261104
            const watched = subscriptions.get(requestId);
            if (watched) {
                watched.quoteCount = 0; watched.rejectedCount = 0;
                mwsLog("MARKET_WS_SUBSCRIBE_SUCCESS", {
                    stage: "application_registered_not_broker_ack", brokerAcknowledged: false,
                    requestId, provider, requested: symbol, identity: watched.identity,
                    exchange: watched.exchange, nativeToken: watched.nativeToken
                });
                setTimeout(() => {
                    if (subscriptions.get(requestId) === watched && !watched.quoteCount) mwsLog("MARKET_NO_QUOTE_15S", { requestId, provider, requested: symbol, identity: watched.identity, exchange: watched.exchange, nativeToken: watched.nativeToken, rejectedTicks: watched.rejectedCount, providerTicksSeen: mwsProviderTicks.get(provider) || 0 });
                }, 15000);
            }
        }
        send({ type: "subscribed", requestId, provider, symbol: symbol.toUpperCase(), identity, exchange: nativeExchange || undefined });
        } catch (error) { mwsLog("MARKET_WS_SUBSCRIBE_ERROR", { requestId, provider, symbol, error: String(error?.message || "Quote subscription failed.").slice(0, 300) }, requestId + ":err", 5000); send({ type: "error", requestId, error: error?.message || "Quote subscription failed." }); }
    });

    const removeListener = feedManager.onTick(tick => {
        const provider = String(tick.provider || tick.feedSource || "").toLowerCase();
        const tickSymbol = normalizeMarketIdentity(tick.symbol || tick.providerSymbol || tick.tradingSymbol || "");
        const tickExchange = normalizeMarketExchange(tick.exchange || tick.exchangeSegment || "");
        const tickToken = String(tick.token ?? tick.instrumentToken ?? tick.securityId ?? tick.securityID ?? "").trim();
        const tickKeys = new Set([
            normalizeMarketIdentity(tick.instrumentKey),
            normalizeMarketIdentity(tick.key),
            normalizeMarketIdentity(tick.providerSymbol),
            normalizeMarketIdentity(tick.symbol),
            tickToken && tickExchange ? normalizeMarketIdentity(`${tickExchange}|${tickToken}`) : "",
            tickToken && tickExchange ? normalizeMarketIdentity(`${tickExchange}_${tickToken}`) : ""
        ].filter(Boolean));
        const ltp = Number(tick.ltp ?? tick.lastPrice ?? tick.price);
        if (!Number.isFinite(ltp) || ltp <= 0) { mwsLog("MARKET_TICK_LTP_INVALID", { provider, symbol: tickSymbol, exchange: tickExchange, rawLtp: String(tick.ltp ?? tick.lastPrice ?? tick.price) }, provider, 30000); return; }
        for (const [requestId, sub] of subscriptions) {
            if (sub.provider !== provider) continue;
            // Hard isolation boundary: provider + tenant + user + account must match.
            if (!tick.scopeKey || tick.scopeKey !== sub.scopeKey) continue;
            const identityMatch =
                tickKeys.has(sub.identity) ||
                (tickSymbol && (sub.identity === tickSymbol || sub.requestedSymbol === tickSymbol)) ||
                (sub.nativeToken && tickToken && sub.nativeToken === tickToken);
            const exchangeMatch = !sub.exchange || !tickExchange || sub.exchange === tickExchange;
            if (!identityMatch || !exchangeMatch) {
                sub.rejectedCount = (sub.rejectedCount || 0) + 1;
                mwsLog("MARKET_TICK_IDENTITY_REJECTED", { requestId, provider, identityMatch: !!identityMatch, exchangeMatch, subIdentity: sub.identity, subRequested: sub.requestedSymbol, subExchange: sub.exchange, subToken: sub.nativeToken, tickSymbol, tickExchange, tickToken, tickKeys: [...tickKeys].slice(0, 6), rejectedCount: sub.rejectedCount }, requestId, 15000);
                continue;
            }
            sub.quoteCount = (sub.quoteCount || 0) + 1;
            if (sub.quoteCount === 1) mwsLog("MARKET_QUOTE_SENT", { requestId, provider, symbol: tickSymbol, exchange: tickExchange, token: tickToken, ltp });
            send({ type: "quote", requestId, provider, accountKey: sub.accountKey, symbol: sub.requestedDisplaySymbol, providerSymbol: tick.providerSymbol || tick.symbol, exchange: tick.exchange || tick.exchangeSegment, ltp, price: ltp, timestamp: Number(tick.timestamp || tick.time || Date.now()), verified: true });
        }
    });

    socket.on("close", async () => {
        removeListener();
        for (const sub of subscriptions.values()) { try { await feedManager.unsubscribeProvider(sub.provider, sub.unsubscribeSymbol, sub.subscriptionKey, sub.context); } catch {} }
        subscriptions.clear();
    });
    socket.on("error", error => console.error("[WS ERROR]", error?.message || error));
});



