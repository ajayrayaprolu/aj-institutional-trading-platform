#!/usr/bin/env node
"use strict";

/**
 * AJ Institutional — Four-Broker Market-Session Verification v4.1
 *
 * READ-ONLY diagnostics. No production source edits, no build, no app restart,
 * no order placement, no credential refresh, no production feed interruption.
 *
 * Tests:
 *  - IndStocks REST LTP for RELIANCE using the already-saved, unexpired scoped token.
 *  - IndStocks isolated WS subscriptions for NIFTY 50 and RELIANCE.
 *  - Isolated native feed tests for FYERS, IndStocks, AliceBlue and Zerodha.
 *  - Controlled stop/start + resubscribe of only these temporary diagnostic feeds.
 *  - Provider/exchange timestamps are kept separate from local receipt timestamps.
 *
 * Usage:
 *   node scripts/AJ-FourBroker-MarketSession-Verification-v4.cjs --root C:\AI-Institutional
 * Optional:
 *   --duration-ms 180000   total initial observation window (60s–600s)
 *   --reconnect-wait-ms 90000 post-restart observation window (30s–300s)
 */

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { createRequire } = require("node:module");
const { pathToFileURL } = require("node:url");

const argv = process.argv.slice(2);
function arg(name, fallback) {
  const i = argv.indexOf(name);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : fallback;
}
const root = path.resolve(arg("--root", process.cwd()));
const durationMs = Math.max(60000, Math.min(600000, Number(arg("--duration-ms", "180000")) || 180000));
const reconnectWaitMs = Math.max(30000, Math.min(300000, Number(arg("--reconnect-wait-ms", "90000")) || 90000));
const allowOutsideMarketHours = argv.includes("--allow-outside-market-hours");
const brokers = ["fyers", "indstocks", "aliceblue", "zerodha"];
const upper = Object.fromEntries(brokers.map(x => [x, x.toUpperCase()]));
const report = {
  version: "4.2",
  mode: "READ_ONLY_ISOLATED_FEEDS",
  startedAt: new Date().toISOString(),
  projectRoot: root,
  productionSourceEdits: 0,
  productionServerRestarted: false,
  ordersPlaced: 0,
  brokerResults: {},
  indstocksRestControl: null,
  indstocksDualSymbolWebSocket: null,
  reconnectTest: {},
  caveats: [
    "No tick during a closed market is not evidence of a feed defect.",
    "A first tick without a trustworthy provider/exchange timestamp is not proof of freshness.",
    "REST LTP is a snapshot and may be the last traded price; it is not proof of a current trade.",
    "Only isolated diagnostic feed instances are stopped/restarted."
  ]
};

function say(s = "") { console.log(s); }
function section(s) { say("\n" + "=".repeat(74) + "\n" + s + "\n" + "=".repeat(74)); }
function wait(ms) { return new Promise(resolve => setTimeout(resolve, ms)); }
function safeError(e) {
  return String(e?.message || e || "Unknown error")
    .replace(/(access_token|refresh_token|api_key|authorization)\s*[:=]\s*[^,\s]+/ig, "$1=[REDACTED]")
    .slice(0, 300);
}
function importLocal(rel) { return import(pathToFileURL(path.join(root, rel)).href); }
function scopeLogId(scope) {
  return crypto.createHash("sha256")
    .update([scope?.tenantId, scope?.userId, scope?.accountKey || "primary"].join(":"))
    .digest("hex").slice(0, 16);
}
function timestampInfo(value) {
  if (value === null || value === undefined || value === "") return { raw: null, iso: null, ageMs: null };
  let n = typeof value === "number" ? value : Number(value);
  let d;
  if (Number.isFinite(n)) {
    if (n > 1e12) d = new Date(n);
    else if (n > 1e9) d = new Date(n * 1000);
  }
  if (!d || !Number.isFinite(d.getTime())) {
    const parsed = Date.parse(String(value));
    if (Number.isFinite(parsed)) d = new Date(parsed);
  }
  if (!d || !Number.isFinite(d.getTime())) return { raw: String(value).slice(0, 80), iso: null, ageMs: null };
  return { raw: String(value).slice(0, 80), iso: d.toISOString(), ageMs: Date.now() - d.getTime() };
}
function tickSummary(tick) {
  // Do not treat generic tick.timestamp/time as provider time: some adapters
  // synthesize those fields with Date.now() when the exchange omits a timestamp.
  const providerRaw = tick?.providerTimestamp ?? null;
  const exchangeRaw = tick?.exchangeTimestamp ?? tick?.exchange_timestamp ?? null;
  return {
    symbol: String(tick?.symbol || tick?.providerSymbol || "").slice(0, 80),
    exchange: String(tick?.exchange || "").slice(0, 12),
    instrument: String(tick?.token ?? tick?.instrumentToken ?? tick?.securityId ?? "").slice(0, 40),
    ltp: Number(tick?.ltp ?? tick?.lastPrice ?? tick?.price) || null,
    providerTimestamp: timestampInfo(providerRaw),
    exchangeTimestamp: timestampInfo(exchangeRaw),
    unclassifiedTimestampCandidate: tick?.timestamp ?? tick?.time ?? null,
    localReceivedAt: new Date().toISOString(),
    localReceivedEpochMs: Date.now()
  };
}
function getAdminIdentity() {
  const dbPath = path.join(root, "server", "uiauth", "data", "aj-auth.sqlite");
  if (!fs.existsSync(dbPath)) throw new Error("AJ auth database not found.");
  const req = createRequire(path.join(root, "package.json"));
  const Database = req("better-sqlite3");
  const db = new Database(dbPath, { readonly: true, fileMustExist: true });
  try {
    const now = Date.now();
    const rows = db.prepare(`
      SELECT u.id, pr.role AS platform_role,
        (SELECT COUNT(*) FROM aj_sessions s WHERE s.user_id=u.id AND s.expires_at>?) AS active_sessions
      FROM aj_users u JOIN aj_platform_roles pr ON pr.user_id=u.id
      WHERE lower(replace(replace(pr.role,'-','_'),' ','_'))='primary_admin'
      ORDER BY u.created_at
    `).all(now);
    const active = rows.filter(x => Number(x.active_sessions) > 0);
    const chosen = active.length === 1 ? active[0] : rows.length === 1 ? rows[0] : null;
    if (!chosen) throw new Error(`Cannot safely select primary_admin identity (count=${rows.length}, active=${active.length}).`);
    return { id: String(chosen.id), activeSessions: Number(chosen.active_sessions) };
  } finally { db.close(); }
}
function isMarketHoursIST() {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
    weekday: "short"
  }).formatToParts(new Date());
  const v = Object.fromEntries(parts.map(p => [p.type, p.value]));
  const mins = Number(v.hour) * 60 + Number(v.minute);
  return { weekday: v.weekday, time: `${v.hour}:${v.minute}`, marketHours: !["Sat", "Sun"].includes(v.weekday) && mins >= 555 && mins <= 930 };
}

async function main() {
  if (!fs.existsSync(path.join(root, "package.json"))) throw new Error("package.json not found; pass --root C:\\AI-Institutional.");
  process.chdir(root);
  say("AJ INSTITUTIONAL — FOUR-BROKER MARKET-SESSION VERIFICATION v4.2");
  say(`Root: ${root}`);
  say(`Started: ${report.startedAt}`);
  const market = isMarketHoursIST();
  report.marketClockIST = market;
  say(`India market clock: ${market.weekday} ${market.time} IST | within regular session=${market.marketHours}`);
  say("Safety: read-only REST; RAW isolated IndStocks WS (no INDstocksFeed adapter); temporary FYERS/AliceBlue/Zerodha feeds; no orders; no source edits; no server restart.");
  if (!market.marketHours && !allowOutsideMarketHours) {
    say("[GUARD] Outside NSE regular session. No broker sockets will be opened.");
    say("[GUARD] Run on a weekday between 09:20 and 15:20 IST. Optional --allow-outside-market-hours is for handshake-only diagnostics.");
    process.exitCode = 2;
    return;
  }

  // Load environment variables without printing any values.
  try {
    const req = createRequire(path.join(root, "package.json"));
    req("dotenv").config({ path: path.join(root, ".env") });
  } catch {}

  const identity = getAdminIdentity();
  const scoped = await importLocal("server/brokerexecution/scopedBrokerSessions.js");
  const scopes = {};
  let indstocksSavedToken = null;
  for (const b of brokers) {
    scopes[b] = scoped.resolveBrokerSessionScope({
      ajUser: { id: identity.id }, query: {}, body: { accountKey: "primary" }
    }, b);
  }
  say(`AJ identity resolved; active AJ sessions=${identity.activeSessions}. Broker scopes resolved without displaying identifiers.`);

  // Load the existing local IndStocks contract master only; never download/refresh it.
  const indMaster = await importLocal("server/indstocks/symbolMaster.js");
  if (!indMaster.getIndstocksSymbolStatus().loaded) {
    if (typeof indMaster.loadContractMaster === "function") indMaster.loadContractMaster();
  }
  const reliance = indMaster.resolveIndstocksSecurityId("NSE", "RELIANCE");
  const niftyContract = indMaster.getIndstocksContractBySymbol("NIFTY", "");
  const niftyRest = niftyContract ? { exchange: niftyContract.exchange, securityId: String(niftyContract.securityId) } : null;
  report.indstocksMaster = {
    loaded: Boolean(indMaster.getIndstocksSymbolStatus().loaded),
    contractCount: Number(indMaster.indstocksSymbolCount?.() || 0),
    relianceResolved: Boolean(reliance?.securityId),
    reliance: reliance ? { exchange: reliance.exchange, securityId: String(reliance.securityId) } : null,
    niftyResolved: Boolean(niftyRest?.securityId),
    nifty: niftyRest
  };
  say(`[INDSTOCKS MASTER] RELIANCE NSE security ID: ${reliance?.securityId || "NOT FOUND"}; NIFTY master ID: ${niftyRest?.securityId || "NOT FOUND"}.`);

  // Use only the already-saved session token. Do not call getAccessToken(), which
  // may refresh or mint a token when near expiry.
  section("1. INDSTOCKS READ-ONLY REST LTP CONTROL");
  try {
    const saved = scoped.getScopedBrokerSession(scopes.indstocks, "indstocks");
    indstocksSavedToken = saved?.accessToken || null;
    const expiresAt = Number(saved?.expiresAt);
    const tokenUsable = Boolean(saved?.accessToken && Number.isFinite(expiresAt) && expiresAt > Date.now() + 60000);
    report.indstocksRestControl = {
      sessionRecordPresent: Boolean(saved),
      savedTokenUsableForAtLeast60s: tokenUsable,
      httpStatus: null, providerStatus: null, relianceCode: null,
      ltp: null, responseTimestamp: null, result: "NOT_RUN"
    };
    if (!tokenUsable) {
      report.indstocksRestControl.result = "SKIPPED_NO_UNEXPIRED_SAVED_TOKEN";
      say("[REST] Skipped: no already-saved token with at least 60 seconds remaining. No token refresh attempted.");
    } else if (!reliance?.securityId) {
      report.indstocksRestControl.result = "SKIPPED_RELIANCE_NOT_IN_MASTER";
      say("[REST] Skipped: RELIANCE NSE was not resolved from the existing SQLite master.");
    } else {
      const code = `NSE_${reliance.securityId}`;
      report.indstocksRestControl.relianceCode = code;
      const url = `https://api.indstocks.com/market/quotes/ltp?scrip-codes=${encodeURIComponent(code)}`;
      const response = await fetch(url, {
        method: "GET",
        headers: { Authorization: saved.accessToken, Accept: "application/json" },
        signal: AbortSignal.timeout(15000)
      });
      const body = await response.json().catch(() => null);
      const row = body?.data?.[code] || null;
      report.indstocksRestControl.httpStatus = response.status;
      report.indstocksRestControl.providerStatus = body?.status ?? body?.success ?? null;
      report.indstocksRestControl.ltp = Number(row?.live_price ?? row?.ltp) || null;
      report.indstocksRestControl.responseTimestamp = row?.timestamp ?? row?.ts ?? null;
      report.indstocksRestControl.result = response.ok && report.indstocksRestControl.ltp
        ? "REST_LTP_OK" : `REST_FAILED_HTTP_${response.status}`;
      report.indstocksRestControl.errorMessage = response.ok ? null : safeError(body?.message || body?.error || `HTTP ${response.status}`);
      say(`[REST] ${report.indstocksRestControl.result} | code=${code} | LTP=${report.indstocksRestControl.ltp ?? "n/a"} | providerStatus=${String(report.indstocksRestControl.providerStatus)}`);
    }
  } catch (e) {
    report.indstocksRestControl = { result: "REST_EXCEPTION", error: safeError(e) };
    say(`[REST] ERROR: ${safeError(e)}`);
  }

  section("2. ISOLATED NATIVE WEBSOCKET TESTS — FOUR BROKERS");
  const factories = {
    fyers: (await importLocal("server/fyers/FyersFeed.js")).createFyersFeed,
    aliceblue: (await importLocal("server/aliceblue/AliceBlueFeed.js")).createAliceBlueFeed,
    zerodha: (await importLocal("server/zerodha/ZerodhaFeed.js")).createZerodhaFeed
  };

  // IndStocks is tested through a raw, isolated WebSocket so this diagnostic
  // sends the exact provider-documented tokens and cannot inherit the app
  // adapter's index-token variant behavior.
  function createRawIndstocksDiagnosticFeed(accessToken) {
    const req = createRequire(path.join(root, "package.json"));
    const WebSocket = req("ws");
    let socket = null;
    let connected = false;
    let tickHandler = () => {};
    let subscriptions = [];
    let frames = 0;
    let lastError = null;
    let frameSamples = [];
    const perInstrument = {};
    async function start(handler) {
      tickHandler = handler || (() => {});
      if (!accessToken) throw new Error("No saved IndStocks access token available.");
      await new Promise((resolve, reject) => {
        let settled = false;
        socket = new WebSocket("wss://ws-prices.indstocks.com/api/v1/ws/prices", {
          headers: { Authorization: accessToken }
        });
        const timer = setTimeout(() => {
          if (!settled) { settled = true; reject(new Error("IndStocks WS handshake timeout (15s).")); }
          try { socket.terminate(); } catch {}
        }, 15000);
        socket.once("open", () => {
          connected = true;
          say("[INDSTOCKS RAW WS] RAW_WS_CONNECTED");
          if (!settled) { settled = true; clearTimeout(timer); resolve(); }
        });
        socket.on("message", raw => {
          frames++;
          const receivedAt = new Date().toISOString();
          const rawText = raw.toString("utf8");
          let msg;
          try {
            msg = JSON.parse(rawText);
            if (typeof msg === "string") msg = JSON.parse(msg);
          } catch (e) {
            lastError = "Non-JSON price-feed frame";
            if (frameSamples.length < 20) frameSamples.push({ receivedAt, type: "non_json", preview: rawText.slice(0, 250) });
            say(`[INDSTOCKS RAW WS] RAW_WS_FRAME_RECEIVED | non_json | bytes=${raw.length}`);
            return;
          }
          const frameType = Array.isArray(msg) ? "array" : typeof msg;
          if (frameSamples.length < 20) {
            frameSamples.push({
              receivedAt, type: frameType,
              mode: msg?.mode ?? null,
              instrument: msg?.instrument ?? null,
              timestamp: msg?.timestamp ?? null,
              topLevelKeys: msg && typeof msg === "object" ? Object.keys(msg).slice(0, 20) : []
            });
          }
          say(`[INDSTOCKS RAW WS] RAW_WS_FRAME_RECEIVED | type=${frameType} | bytes=${raw.length}`);
          if (!msg || typeof msg !== "object" || Array.isArray(msg)) return;
          if (msg.mode === "ltp" || msg.mode === "quote") {
            const instrument = String(msg.instrument ?? "");
            perInstrument[instrument] = (perInstrument[instrument] || 0) + 1;
            const ltp = msg.data?.ltp ?? msg.data?.last_price ?? null;
            say(`[INDSTOCKS RAW WS] RAW_WS_TICK_PARSED | instrument=${instrument || "unknown"} | ltp=${ltp ?? "n/a"} | providerTS=${msg.timestamp ?? "missing"}`);
            tickHandler({
              symbol: instrument,
              token: instrument,
              ltp,
              providerTimestamp: msg.timestamp ?? null,
              exchangeTimestamp: msg.exchange_timestamp ?? msg.exchangeTimestamp ?? null,
              rawMode: msg.mode
            });
          } else {
            say(`[INDSTOCKS RAW WS] RAW_WS_NON_TICK_FRAME | keys=${Object.keys(msg).slice(0, 10).join(",")}`);
          }
        });
        socket.on("error", e => {
          lastError = safeError(e);
          if (!settled) { settled = true; clearTimeout(timer); reject(e); }
        });
        socket.on("close", (code, reason) => {
          connected = false;
          if (!settled) {
            settled = true; clearTimeout(timer);
            reject(new Error(`IndStocks WS closed before open: ${code} ${String(reason || "")}`));
          }
        });
      });
    }
    async function subscribe(instrument) {
      if (!socket || socket.readyState !== WebSocket.OPEN) throw new Error("IndStocks WS is not open.");
      const payload = { action: "subscribe", mode: "ltp", instruments: [instrument] };
      await new Promise((resolve, reject) => socket.send(JSON.stringify(payload), e => e ? reject(e) : resolve()));
      subscriptions.push(instrument);
      say(`[INDSTOCKS RAW WS] RAW_WS_SUBSCRIBE_SENT | ${JSON.stringify(payload)}`);
      return payload;
    }
    async function stop() {
      if (!socket) return;
      const current = socket;
      socket = null;
      connected = false;
      await new Promise(resolve => {
        if (current.readyState === WebSocket.CLOSED) return resolve();
        const timer = setTimeout(() => { try { current.terminate(); } catch {} resolve(); }, 3000);
        current.once("close", () => { clearTimeout(timer); resolve(); });
        try { current.close(1000, "AJ diagnostic complete"); } catch { clearTimeout(timer); resolve(); }
      });
    }
    return {
      start, subscribe, stop,
      getStatus: () => ({
        connected, authenticated: null, subscriptions: subscriptions.length,
        frames, lastError, perInstrument: { ...perInstrument }, frameSamples: frameSamples.slice()
      }),
      resetSubscriptions: () => {
        subscriptions = []; frames = 0; lastError = null; frameSamples = [];
        for (const k of Object.keys(perInstrument)) delete perInstrument[k];
      }
    };
  }
  const statusModules = {
    fyers: await importLocal("server/fyers/token.js"),
    indstocks: await importLocal("server/indstocks/token.js"),
    aliceblue: await importLocal("server/aliceblue/token.js"),
    zerodha: await importLocal("server/zerodha/token.js")
  };
  const sessionCheck = {
    fyers: s => Boolean(statusModules.fyers.isLoggedIn(s)),
    indstocks: s => {
      const st = statusModules.indstocks.getTokenStatus(s);
      return Boolean(st?.hasToken && Number(st?.minutesRemaining || 0) > 6);
    },
    aliceblue: s => Boolean(statusModules.aliceblue.isLoggedIn(s)),
    zerodha: s => Boolean(statusModules.zerodha.isScopedLoggedIn(s))
  };
  const feeds = {};
  const callbacks = {};
  const subscriptions = {};
  const tickEvents = {};
  const resultMap = report.brokerResults;
  const symbols = {
    fyers: ["NSE:NIFTY50-INDEX"],
    indstocks: [],
    aliceblue: ["NSE|26000"],
    zerodha: ["NIFTY 50"]
  };

  feeds.indstocks = createRawIndstocksDiagnosticFeed(indstocksSavedToken);
  for (const b of brokers.filter(x => x !== "indstocks")) {
    feeds[b] = factories[b]();
  }
  for (const b of brokers) {
    tickEvents[b] = [];
    resultMap[b] = {
      sessionValid: false, started: false, subscriptions: [],
      initialTickCount: 0, postReconnectTickCount: 0,
      providerTimestampObserved: false, exchangeTimestampObserved: false,
      state: "NOT_TESTED"
    };
    callbacks[b] = tick => {
      const item = tickSummary(tick);
      item.phase = report.reconnectTest.phase || "initial";
      tickEvents[b].push(item);
      if (tickEvents[b].length > 300) tickEvents[b].shift();
    };
  }

  // REST master uses NSE_<securityId>; price-feed WS uses SEGMENT:TOKEN.
  // NIFTY 50's REST master ID shown in the app is 40000001, while the
  // provider's documented WS index token is NIDX:26000. Never send
  // NIDX:40000001. RELIANCE reuses its NSE master security ID with NSE: prefix.
  if (niftyContract) symbols.indstocks.push("NIDX:26000");
  if (reliance?.securityId) symbols.indstocks.push(`NSE:${reliance.securityId}`);
  report.indstocksDualSymbolWebSocket = {
    requestedSymbols: symbols.indstocks,
    payloads: symbols.indstocks.map(instrument => ({
      action: "subscribe", mode: "ltp", instruments: [instrument]
    })),
    masterIdentity: {
      nifty50RestSecurityId: niftyRest?.securityId || null,
      nifty50WebSocketToken: niftyContract ? "NIDX:26000" : null,
      relianceRestCode: reliance?.securityId ? `NSE_${reliance.securityId}` : null,
      relianceWebSocketToken: reliance?.securityId ? `NSE:${reliance.securityId}` : null
    },
    result: "NOT_STARTED"
  };

  async function startBroker(b) {
    const scope = scopes[b];
    const result = resultMap[b];
    try {
      result.sessionValid = sessionCheck[b](scope);
      if (!result.sessionValid) {
        result.state = "SKIPPED_SESSION_NOT_VALID";
        return;
      }
      if (b === "indstocks") {
        await feeds[b].start(callbacks[b]);
        result.started = true;
        for (const instrument of symbols[b]) {
          const payload = await feeds[b].subscribe(instrument);
          result.subscriptions.push({ symbol: instrument, accepted: true, payload });
          await wait(300);
        }
      } else {
        await feeds[b].start(callbacks[b], { scope });
        result.started = true;
        for (const symbol of symbols[b]) {
          let requestSymbol = symbol;
          let instrument = null;
          if (b === "zerodha") {
            instrument = { key: "NIFTY 50", symbol: "NIFTY 50", tradingsymbol: "NIFTY 50", exchange: "NSE", token: 256265, instrumentToken: 256265 };
            requestSymbol = instrument.key;
          }
          const accepted = await feeds[b].subscribe(requestSymbol, { scope, ...(instrument ? { instrument } : {}) });
          result.subscriptions.push({ symbol: requestSymbol, accepted: accepted !== false });
        }
      }
      result.state = "STARTED";
    } catch (e) {
      result.state = "ERROR";
      result.error = safeError(e);
    }
  }

  await Promise.all(brokers.map(startBroker));
  report.reconnectTest.phase = "initial";
  say(`Initial observation: ${Math.round(durationMs / 1000)} seconds.`);
  await wait(durationMs);

  for (const b of brokers) {
    resultMap[b].initialTickCount = tickEvents[b].length;
    resultMap[b].firstTick = tickEvents[b][0] || null;
    resultMap[b].lastTick = tickEvents[b][tickEvents[b].length - 1] || null;
    resultMap[b].providerTimestampObserved = tickEvents[b].some(t => t.providerTimestamp.iso);
    resultMap[b].exchangeTimestampObserved = tickEvents[b].some(t => t.exchangeTimestamp.iso);
    resultMap[b].lastProviderTimestampAgeMs = resultMap[b].lastTick?.providerTimestamp?.ageMs ?? null;
    resultMap[b].lastExchangeTimestampAgeMs = resultMap[b].lastTick?.exchangeTimestamp?.ageMs ?? null;
    say(`${upper[b].padEnd(10)} ticks=${resultMap[b].initialTickCount} | session=${resultMap[b].sessionValid} | started=${resultMap[b].started} | subscriptions=${resultMap[b].subscriptions.length} | providerTS=${resultMap[b].providerTimestampObserved} | exchangeTS=${resultMap[b].exchangeTimestampObserved}`);
  }

  // Explicit IndStocks REST-vs-WS classification, with no assumption that
  // REST success guarantees streaming entitlement.
  const restOk = report.indstocksRestControl?.result === "REST_LTP_OK";
  const indTicks = resultMap.indstocks.initialTickCount;
  const indRawStatusInitial = feeds.indstocks.getStatus();
  const indConnected = Boolean(indRawStatusInitial?.connected);
  report.indstocksDualSymbolWebSocket.initialTickCount = indTicks;
  report.indstocksDualSymbolWebSocket.connected = indConnected;
  report.indstocksDualSymbolWebSocket.tickSamples = tickEvents.indstocks.slice(0, 12);
  report.indstocksDualSymbolWebSocket.rawSocketStatusInitial = indRawStatusInitial;
  report.indstocksDualSymbolWebSocket.instrumentTickCounts = {
    niftyWebSocketToken: tickEvents.indstocks.filter(t => t.instrument === "26000").length,
    relianceSecurityId: reliance?.securityId ? tickEvents.indstocks.filter(t => t.instrument === String(reliance.securityId)).length : null,
    observedInstruments: [...new Set(tickEvents.indstocks.map(t => t.instrument).filter(Boolean))]
  };
  report.indstocksDualSymbolWebSocket.result = indTicks > 0
    ? "WS_TICKS_RECEIVED"
    : restOk
      ? "REST_OK_WS_NO_TICKS_INVESTIGATE_STREAMING_OR_MARKET_STATE"
      : "REST_AND_WS_NO_TICKS_INVESTIGATE_SESSION_MASTER_ENTITLEMENT_OR_MARKET_STATE";
  say(`[INDSTOCKS CONTROL] REST=${report.indstocksRestControl?.result || "UNKNOWN"} | WS ticks=${indTicks} | connected=${indConnected} | ${report.indstocksDualSymbolWebSocket.result}`);

  // Controlled restart of temporary feed objects only. This is a diagnostic
  // resubscription test, not a production WebSocket interruption.
  section("3. ISOLATED RECONNECT + RESUBSCRIPTION TEST");
  report.reconnectTest.phase = "reconnect_setup";
  for (const b of brokers) {
    const r = resultMap[b];
    if (!r.started || !r.sessionValid) {
      report.reconnectTest[b] = { attempted: false, reason: "feed_not_started" };
      continue;
    }
    if (r.initialTickCount < 1) {
      report.reconnectTest[b] = { attempted: false, reason: "no_initial_tick_to_validate_reconnect" };
      continue;
    }
    try {
      if (b === "indstocks") {
        await feeds[b].stop();
        await wait(1500);
        feeds[b].resetSubscriptions();
        await feeds[b].start(callbacks[b]);
        for (const instrument of symbols[b]) {
          await feeds[b].subscribe(instrument);
          await wait(300);
        }
      } else {
        await feeds[b].stop({ scope: scopes[b] });
        await wait(1500);
        await feeds[b].start(callbacks[b], { scope: scopes[b] });
        for (const symbol of symbols[b]) {
          let instrument = null;
          let requestSymbol = symbol;
          if (b === "zerodha") {
            instrument = { key: "NIFTY 50", symbol: "NIFTY 50", tradingsymbol: "NIFTY 50", exchange: "NSE", token: 256265, instrumentToken: 256265 };
            requestSymbol = instrument.key;
          }
          await feeds[b].subscribe(requestSymbol, { scope: scopes[b], ...(instrument ? { instrument } : {}) });
        }
      }
      report.reconnectTest[b] = { attempted: true, restarted: true, resubscribed: symbols[b].slice() };
    } catch (e) {
      report.reconnectTest[b] = { attempted: true, restarted: false, error: safeError(e) };
    }
  }
  report.reconnectTest.phase = "reconnect";
  say(`Post-reconnect observation: ${Math.round(reconnectWaitMs / 1000)} seconds.`);
  await wait(reconnectWaitMs);

  for (const b of brokers) {
    const phaseTicks = tickEvents[b].filter(t => t.phase === "reconnect");
    resultMap[b].postReconnectTickCount = phaseTicks.length;
    resultMap[b].postReconnectFirstTick = phaseTicks[0] || null;
    resultMap[b].postReconnectLastTick = phaseTicks[phaseTicks.length - 1] || null;
    resultMap[b].postReconnectTickReceived = phaseTicks.length > 0;
    say(`${upper[b].padEnd(10)} post-reconnect ticks=${phaseTicks.length} | recovered=${phaseTicks.length > 0}`);
  }

  report.indstocksDualSymbolWebSocket.rawSocketStatusAfterReconnect = feeds.indstocks.getStatus();

  // Snapshot native statuses before stopping isolated feeds.
  for (const b of brokers) {
    try {
      const st = b === "indstocks" ? feeds[b].getStatus() : feeds[b].getStatus({ scope: scopes[b] });
      resultMap[b].nativeStatus = {
        connected: Boolean(st?.connected),
        authenticated: st?.authenticated === undefined ? null : Boolean(st.authenticated),
        reconnecting: Boolean(st?.reconnecting),
        subscriptions: Number(st?.subscriptions || 0),
        reconnectAttempts: Number(st?.reconnectAttempts || 0)
      };
      if (resultMap[b].state === "STARTED") {
        resultMap[b].state = resultMap[b].initialTickCount > 0
          ? (resultMap[b].postReconnectTickReceived ? "TICKS_BEFORE_AND_AFTER_RECONNECT" : "INITIAL_TICKS_NO_POST_RECONNECT_TICK")
          : "CONNECTED_OR_STARTED_NO_TICKS";
      }
    } catch (e) { resultMap[b].statusError = safeError(e); }
  }

  // Cleanup only temporary isolated feeds.
  section("4. CLEANUP");
  for (const b of brokers) {
    try { if (b === "indstocks") await feeds[b].stop(); else await feeds[b].stop({ scope: scopes[b] }); say(`[CLEANUP] ${upper[b]} isolated feed stopped.`); }
    catch (e) { say(`[CLEANUP] ${upper[b]}: ${safeError(e)}`); }
  }

  const logDir = path.join(root, ".logs");
  fs.mkdirSync(logDir, { recursive: true });
  const reportPath = path.join(logDir, `AJ_FourBroker_MarketSession_Verification_v4_2_${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
  report.finishedAt = new Date().toISOString();
  report.durationMs = Date.parse(report.finishedAt) - Date.parse(report.startedAt);
  report.summary = {
    sessionsValid: brokers.filter(b => resultMap[b].sessionValid).length,
    started: brokers.filter(b => resultMap[b].started).length,
    initialTickBrokers: brokers.filter(b => resultMap[b].initialTickCount > 0).length,
    postReconnectTickBrokers: brokers.filter(b => resultMap[b].postReconnectTickReceived).length,
    freshExchangeTimestampBrokers: brokers.filter(b => {
      const age = resultMap[b].lastExchangeTimestampAgeMs;
      return Number.isFinite(age) && age >= -5000 && age <= 10000;
    }).length
  };
  fs.writeFileSync(reportPath, JSON.stringify(report, null, 2), "utf8");
  say("\nFINAL SUMMARY");
  say(JSON.stringify(report.summary, null, 2));
  say(`IndStocks REST control: ${report.indstocksRestControl?.result || "NOT_RUN"}`);
  say(`IndStocks dual-symbol WS: ${report.indstocksDualSymbolWebSocket?.result || "NOT_RUN"}`);
  say(`Report: ${reportPath}`);
  say("No production files changed. No production server restart. No orders placed.");
}

main().catch(e => {
  console.error("[FATAL]", safeError(e));
  process.exitCode = 1;
});
