#!/usr/bin/env node
"use strict";

/**
 * AJ Institutional - Four Broker WebSocket Audit + Surgical Repair
 *
 * Default operation:
 *   1. Inspect exact source anchors and configuration.
 *   2. Prepare all validated source edits in memory.
 *   3. Back up changed files and apply only exact, idempotent patches.
 *   4. Run node syntax checks and npm run build.
 *   5. Resolve the active primary-admin account scope from AJ auth DB.
 *   6. Run temporary, read-only native WebSocket subscriptions for
 *      FYERS, IndStocks, AliceBlue and Zerodha; never place orders.
 *   7. Write a redacted JSON summary and provider lifecycle/tick logs.
 *
 * No .env values, tokens, cookies, session payloads or API secrets are printed.
 *
 * Usage:
 *   node scripts/AJ-FourBroker-WebSocket-Audit-And-Repair.cjs --root C:\AI-Institutional
 *
 * Test-only switches:
 *   --patch-only       apply validated patches + syntax checks, no build/connect
 *   --skip-build       do not run npm build
 *   --skip-connect     do not open provider sockets
 *   --duration-ms 120000 connection observation window (15s-180s)
 */

const fs = require("node:fs");
const path = require("node:path");
const https = require("node:https");
const crypto = require("node:crypto");
const { spawnSync } = require("node:child_process");
const { createRequire } = require("node:module");
const { pathToFileURL } = require("node:url");

const argv = process.argv.slice(2);
function arg(name, fallback = null) {
  const i = argv.indexOf(name);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : fallback;
}
const root = path.resolve(arg("--root", process.cwd()));
const patchOnly = argv.includes("--patch-only");
const skipBuild = patchOnly || argv.includes("--skip-build");
const skipConnect = patchOnly || argv.includes("--skip-connect");
const durationMs = Math.max(15000, Math.min(180000, Number(arg("--duration-ms", "120000")) || 120000));
const brokers = ["fyers", "indstocks", "aliceblue", "zerodha"];
const upper = Object.fromEntries(brokers.map(x => [x, x.toUpperCase()]));
const changes = new Map();
const patchResults = [];
const errors = [];
const nowTag = new Date().toISOString().replace(/[-:TZ.]/g, "").slice(0, 14);

function say(s = "") { console.log(s); }
function section(s) { say("\n" + "=".repeat(76) + "\n" + s + "\n" + "=".repeat(76)); }
function rel(p) { return path.relative(root, p).replace(/\\/g, "/"); }
function read(p) { return fs.readFileSync(p, "utf8").replace(/\r\n/g, "\n"); }
function countOf(s, needle) { return s.split(needle).length - 1; }
function safeMessage(e) {
  return String(e?.message || e || "Unknown error")
    .replace(/(access_token|refresh_token|api_key|authorization)\s*[:=]\s*[^,\s]+/ig, "$1=[REDACTED]")
    .slice(0, 320);
}
function scopeLogId(scope) {
  const raw = [scope?.tenantId, scope?.userId, scope?.accountKey || "primary"].map(v => String(v ?? "")).join(":");
  return crypto.createHash("sha256").update(raw).digest("hex").slice(0, 16);
}
function addPatch(fileRel, label, oldText, newText, alreadyCheck = null) {
  const file = path.join(root, fileRel);
  if (!fs.existsSync(file)) throw new Error(`${fileRel}: required source file is missing`);
  const original = changes.has(file) ? changes.get(file) : read(file);
  if (alreadyCheck && alreadyCheck(original)) {
    patchResults.push({ file: fileRel, label, status: "ALREADY_PRESENT" });
    return;
  }
  const n = countOf(original, oldText);
  if (n !== 1) throw new Error(`${fileRel}: exact anchor for "${label}" expected once, found ${n}`);
  changes.set(file, original.replace(oldText, newText));
  patchResults.push({ file: fileRel, label, status: "PLANNED" });
}
function addOptionalPatch(fileRel, label, oldText, newText, alreadyCheck = null) {
  const file = path.join(root, fileRel);
  if (!fs.existsSync(file)) {
    patchResults.push({ file: fileRel, label, status: "SOURCE_NOT_IN_PROJECT" });
    return;
  }
  const original = changes.has(file) ? changes.get(file) : read(file);
  if (alreadyCheck && alreadyCheck(original)) {
    patchResults.push({ file: fileRel, label, status: "ALREADY_PRESENT" });
    return;
  }
  const n = countOf(original, oldText);
  if (n !== 1) throw new Error(`${fileRel}: exact anchor for "${label}" expected once, found ${n}`);
  changes.set(file, original.replace(oldText, newText));
  patchResults.push({ file: fileRel, label, status: "PLANNED" });
}
function run(command, args, options = {}) {
  const r = spawnSync(command, args, {
    cwd: root, encoding: "utf8", windowsHide: true,
    timeout: options.timeout || 180000, maxBuffer: 16 * 1024 * 1024
  });
  return { status: r.status, stdout: r.stdout || "", stderr: r.stderr || "", error: r.error?.message || "" };
}
function loadPatchPlan() {
  // Shared lifecycle/tick logger: explicit receive/source times, instrument
  // identity, inter-tick age, connection uptime, reconnects and heartbeat errors.
  const loggerRel = "server/utils/AJMarketDataLogger.js";
  const loggerOld = `function write(broker, event, details = {}, scope = {}) {
  try {
    fs.mkdirSync(LOG_DIR, { recursive: true });
    const file = path.join(LOG_DIR, \`AJ_MarketData_\${broker}_\${dayStamp()}.jsonl\`);
    const key = \`\${broker}:\${safeScope(scope).scopeId}\`;
    const now = new Date();
    let state = states.get(key);
    if (!state) {
      state = { ticks: 0, firstTicks: new Set(), lastSummary: 0, headerWritten: false };
      states.set(key, state);
    }
    if (!state.headerWritten) {
      const header = {
        type: "header", schema: "aj.market-data-log.v1", broker,
        date: dayStamp(now), timezone: "Asia/Kolkata",
        createdAt: now.toISOString(), ...safeScope(scope)
      };
      fs.appendFileSync(file, \`\${JSON.stringify(header)}\\n\`, "utf8");
      state.headerWritten = true;
    }
    const record = {
      type: "event", timestamp: now.toISOString(), broker, event,
      ...safeScope(scope), ...details
    };
    fs.appendFileSync(file, \`\${JSON.stringify(record)}\\n\`, "utf8");
  } catch (error) {
    // Logging must never interrupt market-data delivery.
    if (process.env.AJ_MARKETDATA_LOG_DEBUG === "1") {
      console.warn("[AJ MARKET DATA LOGGER] Write failed:", error?.message || error);
    }
  }
}`;
  const loggerNew = `function newState() {
  return {
    ticks: 0, firstTicks: new Set(), lastSummary: 0, headerWritten: false,
    connectedAt: 0, lastTickAt: 0, reconnectCount: 0, heartbeatFailures: 0
  };
}
function toIso(value) {
  if (value === undefined || value === null || value === "") return null;
  if (value instanceof Date) return Number.isFinite(value.getTime()) ? value.toISOString() : null;
  const n = Number(value);
  if (Number.isFinite(n)) {
    const ms = n > 0 && n < 100000000000 ? n * 1000 : n;
    const d = new Date(ms);
    return Number.isFinite(d.getTime()) ? d.toISOString() : null;
  }
  const d = new Date(String(value));
  return Number.isFinite(d.getTime()) ? d.toISOString() : null;
}
function write(broker, event, details = {}, scope = {}) {
  try {
    fs.mkdirSync(LOG_DIR, { recursive: true });
    const file = path.join(LOG_DIR, \`AJ_MarketData_\${broker}_\${dayStamp()}.jsonl\`);
    const key = \`\${broker}:\${safeScope(scope).scopeId}\`;
    const now = new Date();
    let state = states.get(key);
    if (!state) { state = newState(); states.set(key, state); }
    if (event === "connected" || event === "authenticated") state.connectedAt = now.getTime();
    if (event === "disconnected") state.connectedAt = 0;
    if (event === "reconnect_scheduled") state.reconnectCount += 1;
    if (event === "heartbeat_failed" || event === "heartbeat_error") state.heartbeatFailures += 1;
    if (!state.headerWritten) {
      const header = {
        type: "header", schema: "aj.market-data-log.v1", broker,
        date: dayStamp(now), timezone: "Asia/Kolkata",
        createdAt: now.toISOString(), ...safeScope(scope)
      };
      fs.appendFileSync(file, \`\${JSON.stringify(header)}\\n\`, "utf8");
      state.headerWritten = true;
    }
    const record = {
      type: "event", timestamp: now.toISOString(), localReceiveTimestamp: now.toISOString(),
      broker, event, connectionUptimeMs: state.connectedAt ? Math.max(0, now.getTime() - state.connectedAt) : null,
      reconnectCount: state.reconnectCount, heartbeatFailures: state.heartbeatFailures,
      ...safeScope(scope), ...details
    };
    fs.appendFileSync(file, \`\${JSON.stringify(record)}\\n\`, "utf8");
  } catch (error) {
    // Logging must never interrupt market-data delivery.
    if (process.env.AJ_MARKETDATA_LOG_DEBUG === "1") {
      console.warn("[AJ MARKET DATA LOGGER] Write failed:", error?.message || error);
    }
  }
}`;
  addPatch(loggerRel, "enrich lifecycle event metadata", loggerOld, loggerNew,
    s => s.includes("function newState()") && s.includes("localReceiveTimestamp") && s.includes("heartbeatFailures"));

  const tickOld = `export function logMarketDataTick(broker, tick, scope = {}) {
  const normalized = String(broker || "unknown").toUpperCase();
  if (!["FYERS", "ZERODHA", "ALICEBLUE", "INDSTOCKS"].includes(normalized)) return;
  const symbol = String(tick?.symbol || tick?.tradingsymbol || tick?.tradingSymbol || tick?.key || tick?.token || tick?.instrumentToken || "unknown").slice(0, 100);
  const key = \`\${normalized}:\${safeScope(scope).scopeId}\`;
  let state = states.get(key);
  if (!state) {
    state = { ticks: 0, firstTicks: new Set(), lastSummary: 0, headerWritten: false };
    states.set(key, state);
  }
  state.ticks += 1;
  if (!state.firstTicks.has(symbol)) {
    state.firstTicks.add(symbol);
    write(normalized, "first_tick", { symbol, ltp: Number.isFinite(Number(tick?.ltp)) ? Number(tick.ltp) : undefined }, scope);
  }
  const now = Date.now();
  if (now - state.lastSummary >= SUMMARY_INTERVAL_MS) {
    const count = state.ticks;
    state.ticks = 0;
    state.lastSummary = now;
    write(normalized, "health_summary", {
      intervalMs: SUMMARY_INTERVAL_MS, ticksReceived: count,
      instrumentsWithFirstTick: state.firstTicks.size
    }, scope);
  }
}`;
  const tickNew = `export function logMarketDataTick(broker, tick, scope = {}) {
  const normalized = String(broker || "unknown").toUpperCase();
  if (!["FYERS", "ZERODHA", "ALICEBLUE", "INDSTOCKS"].includes(normalized)) return;
  const symbol = String(tick?.symbol || tick?.tradingsymbol || tick?.tradingSymbol || tick?.key || tick?.token || tick?.instrumentToken || "unknown").slice(0, 100);
  const key = \`\${normalized}:\${safeScope(scope).scopeId}\`;
  let state = states.get(key);
  if (!state) { state = newState(); states.set(key, state); }
  const receivedAt = Date.now();
  const previousTickAt = state.lastTickAt || 0;
  state.lastTickAt = receivedAt;
  state.ticks += 1;
  const exchangeTimestamp = toIso(tick?.exchangeTimestamp ?? tick?.exchange_timestamp ?? tick?.exchange_time);
  const providerTimestamp = toIso(tick?.providerTimestamp ?? tick?.timestamp ?? tick?.time);
  const token = tick?.token ?? tick?.instrumentToken ?? tick?.securityId ?? tick?.securityID ?? null;
  const exchange = tick?.exchange ?? tick?.exchangeSegment ?? null;
  const quoteSequence = tick?.sequence ?? tick?.seq ?? tick?.sequenceNumber ?? null;
  const metadata = {
    symbol, exchange: exchange == null ? null : String(exchange),
    instrumentToken: token == null ? null : String(token),
    ltp: Number.isFinite(Number(tick?.ltp ?? tick?.lastPrice ?? tick?.price)) ? Number(tick?.ltp ?? tick?.lastPrice ?? tick?.price) : null,
    localReceiveTimestamp: new Date(receivedAt).toISOString(),
    providerTimestamp, exchangeTimestamp, quoteSequence,
    timeSinceLastTickMs: previousTickAt ? receivedAt - previousTickAt : null,
    connectionUptimeMs: state.connectedAt ? receivedAt - state.connectedAt : null,
    reconnectCount: state.reconnectCount,
    heartbeatFailures: state.heartbeatFailures
  };
  if (!state.firstTicks.has(symbol)) {
    state.firstTicks.add(symbol);
    write(normalized, "first_tick", metadata, scope);
  }
  if (receivedAt - state.lastSummary >= SUMMARY_INTERVAL_MS) {
    const count = state.ticks;
    state.ticks = 0;
    state.lastSummary = receivedAt;
    write(normalized, "health_summary", {
      intervalMs: SUMMARY_INTERVAL_MS, ticksReceived: count,
      instrumentsWithFirstTick: state.firstTicks.size,
      lastTickAgeMs: 0, lastSymbol: symbol,
      providerTimestamp, exchangeTimestamp, instrumentToken: token == null ? null : String(token),
      exchange: exchange == null ? null : String(exchange),
      connectionUptimeMs: state.connectedAt ? receivedAt - state.connectedAt : null,
      reconnectCount: state.reconnectCount, heartbeatFailures: state.heartbeatFailures
    }, scope);
  }
}`;
  addPatch(loggerRel, "enrich first_tick and health_summary", tickOld, tickNew,
    s => s.includes("timeSinceLastTickMs") && s.includes("exchangeTimestamp") && s.includes("quoteSequence"));

  addPatch(loggerRel, "add periodic stale-feed health summaries",
    `const states = new Map();`,
    `const states = new Map();
let summaryTimer = null;`,
    s => s.includes("let summaryTimer = null;"));

  addPatch(loggerRel, "add periodic no-tick summary scheduler",
    `function toIso(value) {`,
    `function ensureSummaryTimer() {
  if (summaryTimer) return;
  summaryTimer = setInterval(() => {
    const now = Date.now();
    for (const state of states.values()) {
      if (!state.connectedAt || now - state.lastSummary < SUMMARY_INTERVAL_MS || !state.broker) continue;
      const ticksReceived = state.ticks;
      state.ticks = 0;
      state.lastSummary = now;
      write(state.broker, "health_summary", {
        intervalMs: SUMMARY_INTERVAL_MS, ticksReceived,
        instrumentsWithFirstTick: state.firstTicks.size,
        lastTickAgeMs: state.lastTickAt ? now - state.lastTickAt : null,
        lastTickAt: state.lastTickAt ? new Date(state.lastTickAt).toISOString() : null
      }, state.scope || {});
    }
  }, SUMMARY_INTERVAL_MS);
  summaryTimer.unref?.();
}
function toIso(value) {`,
    s => s.includes("function ensureSummaryTimer()"));

  addPatch(loggerRel, "retain scoped state for periodic health summaries",
    `    if (!state) { state = newState(); states.set(key, state); }
    if (event === "connected" || event === "authenticated") state.connectedAt = now.getTime();`,
    `    if (!state) { state = newState(); states.set(key, state); }
    state.broker = broker;
    state.scope = scope;
    ensureSummaryTimer();
    if (event === "connected" || event === "authenticated") state.connectedAt = now.getTime();`,
    s => s.includes("state.scope = scope;") && s.includes("ensureSummaryTimer();"));

  addPatch(loggerRel, "track consecutive heartbeat failures and final connection uptime",
    `    connectedAt: 0, lastTickAt: 0, reconnectCount: 0, heartbeatFailures: 0`,
    `    connectedAt: 0, lastTickAt: 0, reconnectCount: 0, heartbeatFailures: 0,
    consecutiveHeartbeatFailures: 0, lastConnectionUptimeMs: 0`,
    s => s.includes("consecutiveHeartbeatFailures: 0") && s.includes("lastConnectionUptimeMs: 0"));

  addPatch(loggerRel, "maintain heartbeat and disconnect state",
    `    if (event === "connected" || event === "authenticated") state.connectedAt = now.getTime();
    if (event === "disconnected") state.connectedAt = 0;
    if (event === "reconnect_scheduled") state.reconnectCount += 1;
    if (event === "heartbeat_failed" || event === "heartbeat_error") state.heartbeatFailures += 1;`,
    `    if (event === "connected" || event === "authenticated") {
      state.connectedAt = now.getTime();
      state.lastConnectionUptimeMs = 0;
      state.consecutiveHeartbeatFailures = 0;
    }
    if (event === "disconnected") {
      state.lastConnectionUptimeMs = state.connectedAt ? now.getTime() - state.connectedAt : state.lastConnectionUptimeMs;
      state.connectedAt = 0;
    }
    if (event === "reconnect_scheduled") state.reconnectCount += 1;
    if (event === "heartbeat_failed" || event === "heartbeat_error") {
      state.heartbeatFailures += 1;
      state.consecutiveHeartbeatFailures += 1;
    }
    if (event === "heartbeat_received" || event === "heartbeat_ok") state.consecutiveHeartbeatFailures = 0;`,
    s => s.includes("state.consecutiveHeartbeatFailures += 1") && s.includes("state.lastConnectionUptimeMs = state.connectedAt"));

  addPatch(loggerRel, "include heartbeat and disconnect uptime in lifecycle records",
    `      type: "event", timestamp: now.toISOString(), localReceiveTimestamp: now.toISOString(),
      broker, event, connectionUptimeMs: state.connectedAt ? Math.max(0, now.getTime() - state.connectedAt) : null,
      reconnectCount: state.reconnectCount, heartbeatFailures: state.heartbeatFailures,`,
    `      type: "event", timestamp: now.toISOString(), localReceiveTimestamp: now.toISOString(),
      broker, event, connectionUptimeMs: state.connectedAt ? Math.max(0, now.getTime() - state.connectedAt) : (event === "disconnected" ? state.lastConnectionUptimeMs : null),
      reconnectCount: state.reconnectCount, heartbeatFailures: state.heartbeatFailures,
      consecutiveHeartbeatFailures: state.consecutiveHeartbeatFailures,`,
    s => s.includes("consecutiveHeartbeatFailures: state.consecutiveHeartbeatFailures"));

  addPatch(loggerRel, "include consecutive heartbeat failures in tick evidence",
    `    heartbeatFailures: state.heartbeatFailures
  };`,
    `    heartbeatFailures: state.heartbeatFailures,
    consecutiveHeartbeatFailures: state.consecutiveHeartbeatFailures
  };`,
    s => s.includes("consecutiveHeartbeatFailures: state.consecutiveHeartbeatFailures\n  };"));

  addPatch(loggerRel, "include consecutive heartbeat failures in health summary",
    `      reconnectCount: state.reconnectCount, heartbeatFailures: state.heartbeatFailures
    }, scope);`,
    `      reconnectCount: state.reconnectCount, heartbeatFailures: state.heartbeatFailures,
      consecutiveHeartbeatFailures: state.consecutiveHeartbeatFailures
    }, scope);`,
    s => s.includes("consecutiveHeartbeatFailures: state.consecutiveHeartbeatFailures\n    }, scope);"));

  // IndStocks: preserve runtime-safe error callback even if a prior patch was rolled back.
  addOptionalPatch("server/indstocks/websocket.js", "repair corrupted IndStocks log function identifier",
    `$1logMarketDataEvent("INDSTOCKS", "socket_error", { message: String(error?.message ?? error).slice(0, 240) }, normalizedScope);`,
    `logMarketDataEvent("INDSTOCKS", "socket_error", { message: String(error?.message ?? error).slice(0, 240) }, normalizedScope);`,
    s => !s.includes("$1logMarketDataEvent"));
  addOptionalPatch("server/indstocks/websocket.js", "repair corrupted IndStocks console function identifier",
    `$1console.error("[INDSTOCKS WS] Error:", error?.message ?? error);`,
    `            console.error("[INDSTOCKS WS] Error:", error?.message ?? error);`,
    s => !s.includes("$1console.error"));

  // IndStocks: distinguish request from actual wire send.
  addOptionalPatch("server/indstocks/websocket.js", "log IndStocks native subscription send",
    `    socket.send(JSON.stringify({
        action,
        mode,
        instruments
    }));

    return true;`,
    `    socket.send(JSON.stringify({
        action,
        mode,
        instruments
    }));
    logMarketDataEvent("INDSTOCKS", action === "subscribe" ? "subscribe_sent" : "unsubscribe_sent", {
        mode, instruments: instruments.map(value => String(value).slice(0, 80)), count: instruments.length
    }, normalizedScope);

    return true;`,
    s => s.includes('"subscribe_sent"') && s.includes('instruments.map(value => String(value).slice(0, 80))'));

  addOptionalPatch("server/indstocks/websocket.js", "expose IndStocks reconnect status",
    `        connecting,
        subscriptions: subscribedInstruments.size,
        subscribedInstruments: [...subscribedInstruments]`,
    `        connecting,
        reconnecting: Boolean(reconnectTimer),
        reconnectAttempts,
        subscriptions: subscribedInstruments.size,
        subscribedInstruments: [...subscribedInstruments]`,
    s => s.includes("reconnecting: Boolean(reconnectTimer)") && s.includes("reconnectAttempts,"));

  addOptionalPatch("server/indstocks/INDstocksFeed.js", "label IndStocks subscription as request",
    `logMarketDataEvent("INDSTOCKS", "subscribe", { symbol: instrument.key, exchange: instrument.exchange }, context?.scope || context || {});`,
    `logMarketDataEvent("INDSTOCKS", "subscribe_requested", { symbol: instrument.key, exchange: instrument.exchange }, context?.scope || context || {});`,
    s => s.includes('"subscribe_requested"'));


  // INDstocks documents index subscriptions using provider index tokens
  // (e.g. NIDX:26000), not the REST master security id (e.g. NIDX:40000001).
  // Keep the REST id only in wsToRest for internal identity mapping.
  addOptionalPatch("server/indstocks/websocket.js", "use the documented provider index token only",
    `function toWsInstrumentVariants(contractInfo) {
    const providerInstrument = toWsInstrument(contractInfo);
    const isIndex = String(contractInfo?.instrumentType ?? "").toUpperCase() === "INDEX";

    // Probe both documented/observed index identity forms:
    //   REST master security ID: NIDX:40000001
    //   Provider index token:    NIDX:26000
    // Both are mapped back to the same REST identity by wsToRest below.
    // Non-index instruments retain their existing single-subscription path.
    if (!isIndex) return [providerInstrument];

    const exchange = String(contractInfo?.exchange ?? "").toUpperCase();
    const restSecurityId = String(contractInfo?.securityId ?? "").trim();
    const restInstrument = \`\${exchange === "BSE" ? "BIDX" : "NIDX"}:\${restSecurityId}\`;

    return [...new Set([restInstrument, providerInstrument].filter(value =>
        /^(NIDX|BIDX):\\d+$/.test(value)
    ))];
}`,
    `function toWsInstrumentVariants(contractInfo) {
    const providerInstrument = toWsInstrument(contractInfo);
    return providerInstrument ? [providerInstrument] : [];
}`,
    s => s.includes("return providerInstrument ? [providerInstrument] : [];"));


  // Preserve the provider's timestamp as provider time. Never replace a missing
  // timestamp with Date.now(), which would falsely look like a fresh provider tick.
  addOptionalPatch("server/indstocks/websocket.js", "preserve missing IndStocks provider timestamp as unknown",
    `        timestamp: timestamp ?? Date.now(),`,
    `        timestamp,
        providerTimestamp: timestamp,
        exchangeTimestamp: null,`,
    s => s.includes("providerTimestamp: timestamp") && s.includes("exchangeTimestamp: null"));

  // Record a structured no-frame diagnosis in JSONL, not console-only output.
  addOptionalPatch("server/indstocks/websocket.js", "log IndStocks no-frame timeout to JSONL",
    `    setTimeout(() => { if (framesReceived === 0) console.log("[INDSTOCKS WS] No frames received 15s after subscribing to", wsInstruments.join(", "), "- the provider sent nothing."); }, 15000).unref?.();`,
    `    setTimeout(() => {
        if (framesReceived === 0) {
            logMarketDataEvent("INDSTOCKS", "no_frames_after_subscribe", {
                mode: "ltp", instruments: wsInstruments, framesReceived, framesDropped, ticksEmitted
            }, normalizedScope);
            console.log("[INDSTOCKS WS] No frames received 15s after subscribing to", wsInstruments.join(", "), "- the provider sent nothing.");
        }
    }, 15000).unref?.();`,
    s => s.includes('"no_frames_after_subscribe"'));

  // Capture only a few safe provider-frame shape samples; never log raw frames or credentials.
  addOptionalPatch("server/indstocks/websocket.js", "log IndStocks provider frame shape samples",
    `                logProviderMessage(message);`,
    `                logProviderMessage(message);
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
                }`,
    s => s.includes('"provider_frame_sample"'));

  // Emit sampled tick records for all providers; one sample per five seconds
  // keeps JSONL useful without writing every high-frequency packet.
  addOptionalPatch(loggerRel, "write sampled tick evidence to JSONL",
    `  if (!state.firstTicks.has(symbol)) {
    state.firstTicks.add(symbol);
    write(normalized, "first_tick", metadata, scope);
  }
  if (receivedAt - state.lastSummary >= SUMMARY_INTERVAL_MS) {`,
    `  if (!state.firstTicks.has(symbol)) {
    state.firstTicks.add(symbol);
    write(normalized, "first_tick", metadata, scope);
  }
  if (!state.lastTickSampleAt || receivedAt - state.lastTickSampleAt >= 5000) {
    state.lastTickSampleAt = receivedAt;
    write(normalized, "tick_sample", metadata, scope);
  }
  if (receivedAt - state.lastSummary >= SUMMARY_INTERVAL_MS) {`,
    s => s.includes('write(normalized, "tick_sample", metadata, scope)'));

  // Ensure AliceBlue is logged exactly once. Prefer its own feed callback if
  // present; otherwise use the common FeedManager boundary with its scoped tick.
  const aliceFeedSource = [
    "server/aliceblue/AliceBlueFeed.js",
    "server/aliceblue/websocket.js"
  ].filter(rel => fs.existsSync(path.join(root, rel)))
   .map(rel => read(path.join(root, rel))).join("\n");
  if (!/logMarketDataTick\s*\(\s*["']ALICEBLUE["']/.test(aliceFeedSource)) {
    addOptionalPatch("server/index.js", "import shared market tick logger",
      `import "./utils/singleLineConsole.js";`,
      `import "./utils/singleLineConsole.js";
import { logMarketDataTick } from "./utils/AJMarketDataLogger.js";`,
      s => s.includes('import { logMarketDataTick } from "./utils/AJMarketDataLogger.js";'));

    addOptionalPatch("server/index.js", "log AliceBlue ticks through shared JSONL logger",
      `    mwsProviderTicks.set(p, n);`,
      `    mwsProviderTicks.set(p, n);
    if (p === "aliceblue") logMarketDataTick("ALICEBLUE", tick, tick?.scope || {});`,
      s => s.includes('if (p === "aliceblue") logMarketDataTick("ALICEBLUE", tick, tick?.scope || {});'));
  } else {
    patchResults.push({ file: "server/aliceblue/AliceBlueFeed.js", label: "AliceBlue already logs ticks via AJMarketDataLogger", status: "ALREADY_PRESENT" });
  }

  // FYERS: record native SDK subscription dispatch separately from UI request.
  addPatch("server/fyers/websocket.js", "surface FYERS subscription dispatch status",
    `        if (payload.type === "connected") {
          this.connected = true;
          this.notifyStatus("connected");
          return;
        }`,
    `        if (payload.type === "connected") {
          this.connected = true;
          this.notifyStatus("connected");
          return;
        }
        if (payload.type === "subscriptions-applied") {
          this.notifyStatus("subscriptions-applied", String(payload.count ?? 0));
          return;
        }`,
    s => s.includes('payload.type === "subscriptions-applied"'));

  addPatch("server/fyers/websocket.js", "log FYERS worker reconnect scheduling",
    `    const delay = Math.min(30000, 1000 * (2 ** Math.min(this.restartAttempts - 1, 5)));
    this.restartTimer = setTimeout(() => {`,
    `    const delay = Math.min(30000, 1000 * (2 ** Math.min(this.restartAttempts - 1, 5)));
    this.notifyStatus("reconnect-scheduled", String(delay));
    this.restartTimer = setTimeout(() => {`,
    s => s.includes('this.notifyStatus("reconnect-scheduled", String(delay))'));

  addPatch("server/fyers/FyersFeed.js", "separate FYERS requested vs dispatched subscription",
    `\t\t\t\t\t"restart-failed": "restart_failed"`,
    `\t\t\t\t\t"restart-failed": "restart_failed",
                    "reconnect-scheduled": "reconnect_scheduled",
                    "subscriptions-applied": "subscribe_sent"`,
    s => s.includes('"subscriptions-applied": "subscribe_sent"'));
  addPatch("server/fyers/FyersFeed.js", "label FYERS subscription as request",
    `logMarketDataEvent("FYERS", "subscribe", { symbol: fyersSymbol }, context?.scope || {});`,
    `logMarketDataEvent("FYERS", "subscribe_requested", { symbol: fyersSymbol }, context?.scope || {});`,
    s => s.includes('"subscribe_requested"'));

  addPatch("server/fyers/FyersFeed.js", "expose FYERS connecting and reconnecting state",
    `                connected: state.client.connected,
                subscriptions: state.subscriptions.size,`,
    `                connected: state.client.connected,
                connecting: Boolean(state.client.worker && !state.client.connected),
                reconnecting: Boolean(state.client.restartTimer),
                workerReady: Boolean(state.client.ready),
                subscriptions: state.subscriptions.size,`,
    s => s.includes("reconnecting: Boolean(state.client.restartTimer)") && s.includes("workerReady: Boolean(state.client.ready)"));

  // AliceBlue: actual socket-open/auth lifecycle and auto-resubscribe on reconnect.
  addPatch("server/aliceblue/websocket.js", "import shared market-data lifecycle logger",
    `import WebSocket from "ws";`,
    `import WebSocket from "ws";
import { logMarketDataEvent } from "../utils/AJMarketDataLogger.js";`,
    s => s.includes('import { logMarketDataEvent } from "../utils/AJMarketDataLogger.js";'));

  addPatch("server/aliceblue/websocket.js", "log AliceBlue socket open",
    `                console.log(
                    "[ALICEBLUE WS] Socket opened."
                );`,
    `                console.log(
                    "[ALICEBLUE WS] Socket opened."
                );
                logMarketDataEvent("ALICEBLUE", "socket_open", { transport: "websocket" }, scope);`,
    s => s.includes('"socket_open"'));

  addPatch("server/aliceblue/websocket.js", "log AliceBlue authenticated connection",
    `            authenticated =
                true;

            connected =
                true;

            console.log(`,
    `            authenticated =
                true;

            connected =
                true;
            logMarketDataEvent("ALICEBLUE", "connected", { transport: "websocket" }, scope);
            logMarketDataEvent("ALICEBLUE", "authenticated", { protocolAck: "cf/ck OK" }, scope);

            console.log(`,
    s => s.includes('protocolAck: "cf/ck OK"'));

  addPatch("server/aliceblue/websocket.js", "log AliceBlue authentication rejection",
    `            authenticated =
                false;

            console.error(
                "[ALICEBLUE WS] Authentication FAILED:",`,
    `            authenticated =
                false;
            logMarketDataEvent("ALICEBLUE", "authentication_rejected", { result: String(result || "UNKNOWN").slice(0, 80) }, scope);

            console.error(
                "[ALICEBLUE WS] Authentication FAILED:",`,
    s => s.includes('"authentication_rejected"'));

  addPatch("server/aliceblue/websocket.js", "requeue AliceBlue subscriptions after socket close",
    `                ws =
                    null;

                console.warn(
                    "[ALICEBLUE WS] Closed:",`,
    `                ws =
                    null;

                // Preserve active subscriptions for the next authenticated socket.
                for (const symbol of subscriptions) pendingSubscriptions.add(symbol);
                subscriptions.clear();
                logMarketDataEvent("ALICEBLUE", "disconnected", { transport: "websocket", code, reason: String(reason?.toString?.() ?? "").slice(0, 160) }, scope);

                console.warn(
                    "[ALICEBLUE WS] Closed:",`,
    s => s.includes("for (const symbol of subscriptions) pendingSubscriptions.add(symbol)"));

  addPatch("server/aliceblue/websocket.js", "log AliceBlue socket errors",
    `        ws.on(
            "error",
            error => {

                console.error(`,
    `        ws.on(
            "error",
            error => {
                logMarketDataEvent("ALICEBLUE", "socket_error", { message: String(error?.message ?? error).slice(0, 240) }, scope);

                console.error(`,
    s => s.includes('"socket_error"'));

  // Repair a prior audit-runner defect if the earlier version inserted an
  // undefined `value` identifier into AliceBlue's asynchronous send callback.
  const aliceWsRel = "server/aliceblue/websocket.js";
  const aliceWsPath = path.join(root, aliceWsRel);
  if (fs.existsSync(aliceWsPath)) {
    const aliceCurrent = changes.has(aliceWsPath) ? changes.get(aliceWsPath) : read(aliceWsPath);
    const badAliceLog = 'logMarketDataEvent("ALICEBLUE", "subscribe_sent", { symbol: value }, scope);';
    const goodAliceLog = 'logMarketDataEvent("ALICEBLUE", "subscribe_sent", { subscription: payload?.k ?? null, mode: payload?.t ?? null }, scope);';
    if (aliceCurrent.includes(badAliceLog)) {
      addPatch(aliceWsRel, "repair undefined AliceBlue subscription log variable", badAliceLog, goodAliceLog,
        s => s.includes(goodAliceLog));
    } else if (aliceCurrent.includes(goodAliceLog)) {
      patchResults.push({ file: aliceWsRel, label: "repair undefined AliceBlue subscription log variable", status: "ALREADY_PRESENT" });
    }
  }

  addPatch("server/aliceblue/websocket.js", "log AliceBlue subscription wire send",
    `    ws.send(
        JSON.stringify(
            payload
        )
    );

    subscriptions.add(`,
    `    ws.send(
        JSON.stringify(
            payload
        )
    );
    logMarketDataEvent("ALICEBLUE", "subscribe_sent", { subscription: payload?.k ?? null, mode: payload?.t ?? null }, scope);

    subscriptions.add(`,
    s => s.includes('"subscribe_sent"'));

  addPatch("server/aliceblue/websocket.js", "log AliceBlue heartbeat sent",
    `                    console.log(
                        "[ALICEBLUE WS] Heartbeat sent."
                    );`,
    `                    logMarketDataEvent("ALICEBLUE", "heartbeat_sent", {}, scope);
                    console.log(
                        "[ALICEBLUE WS] Heartbeat sent."
                    );`,
    s => s.includes('"heartbeat_sent"'));

  addPatch("server/aliceblue/websocket.js", "log AliceBlue heartbeat failures",
    `                catch (error) {

                    console.error(
                        "[ALICEBLUE WS] Heartbeat failed:",`,
    `                catch (error) {
                    logMarketDataEvent("ALICEBLUE", "heartbeat_failed", { message: String(error?.message ?? error).slice(0, 200) }, scope);

                    console.error(
                        "[ALICEBLUE WS] Heartbeat failed:",`,
    s => s.includes('"heartbeat_failed"'));

  addPatch("server/aliceblue/websocket.js", "reconnect AliceBlue when active subscriptions exist",
    `        reconnectTimer ||
        pendingSubscriptions.size ===
        0`,
    `        reconnectTimer ||
        (pendingSubscriptions.size === 0 && subscriptions.size === 0)`,
    s => s.includes('(pendingSubscriptions.size === 0 && subscriptions.size === 0)'));

  addPatch("server/aliceblue/websocket.js", "log AliceBlue reconnect scheduling",
    `    reconnectTimer =
        setTimeout(
            async () => {`,
    `    logMarketDataEvent("ALICEBLUE", "reconnect_scheduled", {
        delayMs: RECONNECT_DELAY, pendingSubscriptions: pendingSubscriptions.size
    }, scope);
    reconnectTimer =
        setTimeout(
            async () => {`,
    s => s.includes('"reconnect_scheduled"'));

  addPatch("server/aliceblue/websocket.js", "expose AliceBlue reconnect state",
    `        authenticated,

        subscriptions:
            subscriptions.size,`,
    `        authenticated,
        reconnecting: Boolean(reconnectTimer),
        reconnectDelayMs: reconnectTimer ? RECONNECT_DELAY : null,

        subscriptions:
            subscriptions.size,`,
    s => s.includes("reconnecting: Boolean(reconnectTimer)") && s.includes("reconnectDelayMs: reconnectTimer ? RECONNECT_DELAY : null"));

  addPatch("server/aliceblue/AliceBlueFeed.js", "do not label socket creation as connected",
    `logMarketDataEvent("ALICEBLUE", "connected", { transport: "websocket" }, scope);`,
    `logMarketDataEvent("ALICEBLUE", "connection_started", { transport: "websocket" }, scope);`,
    s => s.includes('"connection_started"') && !s.includes('logMarketDataEvent("ALICEBLUE", "connected"'));

  addPatch("server/aliceblue/AliceBlueFeed.js", "log AliceBlue connection startup failure",
    `        await socket.connectAliceBlue();
        logMarketDataEvent("ALICEBLUE", "connection_started", { transport: "websocket" }, scope);
        running = true;`,
    `        try {
            await socket.connectAliceBlue();
            logMarketDataEvent("ALICEBLUE", "connection_started", { transport: "websocket" }, scope);
        } catch (error) {
            logMarketDataEvent("ALICEBLUE", "connection_failed", { message: String(error?.message ?? error).slice(0, 240) }, scope);
            throw error;
        }
        running = true;`,
    s => s.includes('"connection_failed"'));

  addPatch("server/aliceblue/AliceBlueFeed.js", "label AliceBlue subscription as request",
    `logMarketDataEvent("ALICEBLUE", "subscribe", { symbol: instrument.key }, context?.scope || context || {});`,
    `logMarketDataEvent("ALICEBLUE", "subscribe_requested", { symbol: instrument.key }, context?.scope || context || {});`,
    s => s.includes('"subscribe_requested"'));

  // Zerodha: explicit connected/error/disconnect/reconnect/send events + status.
  addPatch("server/zerodha/WebSocket.js", "import Zerodha lifecycle logger",
    `import { parseTicks } from "./kiteBinaryParser.js";`,
    `import { parseTicks } from "./kiteBinaryParser.js";
import { logMarketDataEvent } from "../utils/AJMarketDataLogger.js";`,
    s => s.includes('import { logMarketDataEvent } from "../utils/AJMarketDataLogger.js";'));

  addPatch("server/zerodha/WebSocket.js", "log Zerodha heartbeat frames",
    `      if (!Buffer.isBuffer(data)) data = Buffer.from(data);
      let ticks;`,
    `      if (!Buffer.isBuffer(data)) data = Buffer.from(data);
      if (data.length <= 2) {
        const now = Date.now();
        if (now - (state.lastHeartbeatLogAt || 0) >= 60000) {
          state.lastHeartbeatLogAt = now;
          logMarketDataEvent("ZERODHA", "heartbeat_received", { frameBytes: data.length }, state.scope);
        }
        return;
      }
      let ticks;`,
    s => s.includes('"heartbeat_received"'));

  addPatch("server/zerodha/WebSocket.js", "log Zerodha native socket connection",
    `    ws.on("open", () => {
      state.retry = 0;`,
    `    ws.on("open", () => {
      state.retry = 0;
      state.connectedAt = Date.now();
      logMarketDataEvent("ZERODHA", "connected", { transport: "native-websocket" }, state.scope);`,
    s => s.includes('logMarketDataEvent("ZERODHA", "connected"'));

  addPatch("server/zerodha/WebSocket.js", "log Zerodha queued subscriptions sent on open",
    `        ws.send(JSON.stringify({ a: "mode", v: ["full", [...state.tokens.keys()]] }));
      }
    });`,
    `        ws.send(JSON.stringify({ a: "mode", v: ["full", [...state.tokens.keys()]] }));
        logMarketDataEvent("ZERODHA", "subscribe_sent", {
          tokenCount: state.tokens.size, tokens: [...state.tokens.keys()].map(String)
        }, state.scope);
      }
    });`,
    s => s.includes('"subscribe_sent"') && s.includes('tokenCount: state.tokens.size'));

  addPatch("server/zerodha/WebSocket.js", "log Zerodha disconnect and reconnect scheduling",
    `      if (state.ws === ws) state.ws = null;
      const delay = Math.min(30000, 1000 * Math.pow(2, state.retry++));
      state.reconnectTimer = setTimeout(() => {`,
    `      if (state.ws === ws) state.ws = null;
      logMarketDataEvent("ZERODHA", "disconnected", { transport: "native-websocket" }, state.scope);
      const attempt = state.retry + 1;
      const delay = Math.min(30000, 1000 * Math.pow(2, state.retry++));
      logMarketDataEvent("ZERODHA", "reconnect_scheduled", { attempt, delayMs: delay }, state.scope);
      state.reconnectTimer = setTimeout(() => {`,
    s => s.includes('logMarketDataEvent("ZERODHA", "reconnect_scheduled"'));

  addPatch("server/zerodha/WebSocket.js", "log Zerodha socket errors",
    `    ws.on("error", error => {
      console.warn("[ZERODHA FEED] WebSocket error:", error?.message || error);
    });`,
    `    ws.on("error", error => {
      logMarketDataEvent("ZERODHA", "socket_error", { message: String(error?.message || error).slice(0, 240) }, state.scope);
      console.warn("[ZERODHA FEED] WebSocket error:", error?.message || error);
    });`,
    s => s.includes('logMarketDataEvent("ZERODHA", "socket_error"'));

  addPatch("server/zerodha/WebSocket.js", "log Zerodha direct subscription send",
    `    state.ws.send(JSON.stringify({ a: "mode", v: ["full", [token]] }));
    return true;`,
    `    state.ws.send(JSON.stringify({ a: "mode", v: ["full", [token]] }));
    logMarketDataEvent("ZERODHA", "subscribe_sent", { token: String(token) }, state.scope);
    return true;`,
    s => s.includes('logMarketDataEvent("ZERODHA", "subscribe_sent", { token: String(token) }'));

  addPatch("server/zerodha/ZerodhaFeed.js", "record Zerodha last tick receive time",
    `      id, scope, apiKey, accessToken, onTick: tick => { logMarketDataTick("ZERODHA", tick, scope); onTick?.(tick); },
      ws: null, tokens: new Map(), closed: false,`,
    `      id, scope, apiKey, accessToken, lastTickAt: 0,
      onTick: tick => { state.lastTickAt = Date.now(); logMarketDataTick("ZERODHA", tick, scope); onTick?.(tick); },
      ws: null, tokens: new Map(), closed: false,`,
    s => s.includes('lastTickAt: 0') && s.includes('state.lastTickAt = Date.now()'));

  addPatch("server/zerodha/ZerodhaFeed.js", "label Zerodha subscription as request",
    `    logMarketDataEvent("ZERODHA", "subscribe", { symbol: row.tradingsymbol || row.symbol, token }, state.scope);`,
    `    logMarketDataEvent("ZERODHA", "subscribe_requested", { symbol: row.tradingsymbol || row.symbol, token }, state.scope);`,
    s => s.includes('"subscribe_requested"'));

  addPatch("server/zerodha/ZerodhaFeed.js", "expose scoped Zerodha socket status",
    `  async stop(context = {}) {
    const id = context.scopeKey || scopeId(context.scope);`,
    `  getStatus(context = {}) {
    const id = context.scopeKey || scopeId(context.scope);
    const state = this.sessions.get(id);
    if (!state) return { provider: "zerodha", running: false, connected: false, connecting: false, subscriptions: 0, reconnectAttempts: 0 };
    return {
      provider: "zerodha", running: !state.closed,
      connected: Boolean(state.ws && state.ws.readyState === 1),
      connecting: Boolean(state.ws && state.ws.readyState === 0),
      reconnecting: Boolean(state.reconnectTimer),
      subscriptions: state.tokens.size,
      subscribedSymbols: [...state.tokens.values()].map(row => row.tradingsymbol || row.symbol || String(row.instrument_token)),
      reconnectAttempts: state.retry, lastTickAt: state.lastTickAt ? new Date(state.lastTickAt).toISOString() : null
    };
  }

  async stop(context = {}) {
    const id = context.scopeKey || scopeId(context.scope);`,
    s => s.includes('getStatus(context = {})') && s.includes('reconnectAttempts: state.retry') && s.includes('reconnecting: Boolean(state.reconnectTimer)'));

  // Server-side summary logs explicitly identify first tick as provider data.
  addPatch("server/index.js", "enrich central first-tick evidence",
    `    if (n === 1) mwsLog("BROKER_FIRST_TICK", { provider: p, symbol: String(tick?.symbol ?? ""), exchange: String(tick?.exchange ?? ""), token: String(tick?.token ?? tick?.securityId ?? ""), ltp: tick?.ltp });`,
    `    if (n === 1) mwsLog("BROKER_FIRST_TICK", {
        stage: "provider_tick_received", provider: p,
        symbol: String(tick?.symbol ?? ""), exchange: String(tick?.exchange ?? ""),
        token: String(tick?.token ?? tick?.securityId ?? ""),
        ltp: tick?.ltp,
        localReceiveTimestamp: new Date().toISOString(),
        providerTimestamp: tick?.timestamp ?? tick?.time ?? null,
        exchangeTimestamp: tick?.exchangeTimestamp ?? tick?.exchange_timestamp ?? null,
        quoteSequence: tick?.sequence ?? tick?.seq ?? null
    });`,
    s => s.includes('stage: "provider_tick_received"'));

  addPatch("server/index.js", "label app subscription registration accurately",
    `mwsLog("MARKET_WS_SUBSCRIBE_SUCCESS", { requestId, provider, requested: symbol, identity: watched.identity, exchange: watched.exchange, nativeToken: watched.nativeToken });`,
    `mwsLog("MARKET_WS_SUBSCRIBE_SUCCESS", {
                    stage: "application_registered_not_broker_ack", brokerAcknowledged: false,
                    requestId, provider, requested: symbol, identity: watched.identity,
                    exchange: watched.exchange, nativeToken: watched.nativeToken
                });`,
    s => s.includes('stage: "application_registered_not_broker_ack"'));
}

async function applyPatches() {
  section("1. SOURCE AUDIT + SURGICAL PATCH PLAN");
  loadPatchPlan();
  for (const p of patchResults) say(`${p.status.padEnd(20)} ${p.file} :: ${p.label}`);
  if (!changes.size) {
    say("No source changes required; all targeted fixes are already present.");
    return null;
  }
  const backupDir = path.join(root, ".patch-backups", `AJ-FourBroker-WS-Audit-${nowTag}`);
  fs.mkdirSync(backupDir, { recursive: true });
  for (const [file, next] of changes) {
    const original = read(file);
    const backup = path.join(backupDir, path.relative(root, file));
    fs.mkdirSync(path.dirname(backup), { recursive: true });
    fs.copyFileSync(file, backup);
    const rawBefore = fs.readFileSync(file, "utf8");
    const eol = rawBefore.includes("\r\n") ? "\r\n" : "\n";
    fs.writeFileSync(file, next.replace(/\n/g, eol), "utf8");
    say(`[PATCHED] ${rel(file)} | backup=${path.relative(root, backup)}`);
  }
  const manifest = {
    createdAt: new Date().toISOString(),
    projectRoot: root,
    changedFiles: [...changes.keys()].map(rel),
    patchResults
  };
  fs.writeFileSync(path.join(backupDir, "patch-manifest.json"), JSON.stringify(manifest, null, 2));
  say(`[BACKUP] ${backupDir}`);
  return backupDir;
}

function syntaxCheck() {
  section("2. NODE SYNTAX VALIDATION");
  const targets = [
    "server/utils/AJMarketDataLogger.js",
    "server/indstocks/websocket.js",
    "server/indstocks/INDstocksFeed.js",
    "server/fyers/websocket.js",
    "server/fyers/FyersFeed.js",
    "server/aliceblue/websocket.js",
    "server/aliceblue/AliceBlueFeed.js",
    "server/zerodha/WebSocket.js",
    "server/zerodha/ZerodhaFeed.js",
    "server/index.js"
  ];
  let ok = true;
  for (const relPath of targets) {
    const file = path.join(root, relPath);
    if (!fs.existsSync(file)) { say(`[SKIP] ${relPath} missing`); continue; }
    const r = run(process.execPath, ["--check", file], { timeout: 30000 });
    if (r.status === 0) say(`[PASS] ${relPath}`);
    else { ok = false; say(`[FAIL] ${relPath}\n${r.stderr || r.stdout || r.error}`); }
  }
  if (!ok) throw new Error("One or more patched JavaScript files failed node --check.");
}

async function buildCheck() {
  if (skipBuild) { say("[SKIP] npm run build"); return; }
  section("3. PRODUCTION BUILD");
  const r = process.platform === "win32"
    ? run("cmd.exe", ["/d", "/s", "/c", "npm run build"], { timeout: 240000 })
    : run("npm", ["run", "build"], { timeout: 240000 });
  say(r.stdout);
  if (r.stderr) say(r.stderr);
  if (r.status !== 0) throw new Error(`npm run build failed (exit ${r.status ?? "unknown"}).`);
  say("[PASS] npm run build");
}

function getAdminIdentity() {
  const dbPath = path.join(root, "server", "uiauth", "data", "aj-auth.sqlite");
  if (!fs.existsSync(dbPath)) throw new Error(`AJ auth database not found: ${dbPath}`);
  const require = createRequire(path.join(root, "package.json"));
  const Database = require("better-sqlite3");
  const db = new Database(dbPath, { readonly: true, fileMustExist: true });
  try {
    const now = Date.now();
    const rows = db.prepare(`
      SELECT u.id, u.email, pr.role AS platform_role,
             (SELECT COUNT(*) FROM aj_sessions s WHERE s.user_id=u.id AND s.expires_at>?) AS active_sessions
      FROM aj_users u
      JOIN aj_platform_roles pr ON pr.user_id=u.id
      WHERE lower(replace(replace(pr.role,'-','_'),' ','_'))='primary_admin'
      ORDER BY u.created_at
    `).all(now);
    const active = rows.filter(x => Number(x.active_sessions) > 0);
    const chosen = active.length === 1 ? active[0] : rows.length === 1 ? rows[0] : null;
    if (!chosen) {
      throw new Error(`Cannot safely choose one primary_admin identity (primary_admin_count=${rows.length}, active_primary_admin_count=${active.length}). No provider sockets were opened.`);
    }
    return { id: String(chosen.id), role: String(chosen.platform_role), activeSessions: Number(chosen.active_sessions) };
  } finally { db.close(); }
}

function wait(ms) { return new Promise(resolve => setTimeout(resolve, ms)); }
function healthCheck() {
  return new Promise(resolve => {
    const req = https.get({
      hostname: "127.0.0.1", port: 3001, path: "/health",
      rejectUnauthorized: false, timeout: 2000, headers: { Host: "localhost:3001" }
    }, res => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", chunk => body += chunk);
      res.on("end", () => resolve({ status: res.statusCode, body: body.slice(0, 300) }));
    });
    req.on("timeout", () => req.destroy(new Error("health timeout")));
    req.on("error", error => resolve({ status: 0, error: error.message }));
  });
}
async function waitForHealth(online, timeoutMs = 60000) {
  const until = Date.now() + timeoutMs;
  let last = null;
  while (Date.now() < until) {
    last = await healthCheck();
    if (online ? last.status === 200 : last.status !== 200) return last;
    await wait(1000);
  }
  throw new Error(`AJ backend did not become ${online ? "healthy" : "stopped"} within ${timeoutMs}ms. Last result: ${JSON.stringify(last)}`);
}
function safeStatus(provider, status) {
  if (!status || typeof status !== "object") return { state: "status_unavailable" };
  return {
    connected: Boolean(status.connected),
    authenticated: status.authenticated === undefined ? null : Boolean(status.authenticated),
    connecting: Boolean(status.connecting),
    reconnecting: Boolean(status.reconnecting),
    workerReady: status.workerReady === undefined ? null : Boolean(status.workerReady),
    running: status.running === undefined ? null : Boolean(status.running),
    subscriptions: Number(status.subscriptions || 0),
    subscribedSymbols: Array.isArray(status.subscribedSymbols) ? status.subscribedSymbols.map(x => String(x).slice(0, 100)) : [],
    reconnectAttempts: Number(status.reconnectAttempts || 0),
    lastTickAt: status.lastTickAt || null
  };
}
function importLocal(relPath) { return import(pathToFileURL(path.join(root, relPath)).href); }

async function runNativeDiagnostic() {
  if (skipConnect) { say("[SKIP] Native broker WebSocket test (--skip-connect / --patch-only)."); return null; }
  section("4. READ-ONLY FOUR-BROKER NATIVE WEBSOCKET TEST");
  // Load environment configuration without displaying it. Broker sessions remain
  // read from the existing encrypted SQLite scope by each provider's token module.
  try {
    const require = createRequire(path.join(root, "package.json"));
    const dotenv = require("dotenv");
    dotenv.config({ path: path.join(root, ".env") });
  } catch { /* Existing process environment may already contain required config. */ }

  const identity = getAdminIdentity();
  say(`Selected AJ identity: primary_admin | active AJ sessions=${identity.activeSessions}`);
  const scopedModule = await importLocal("server/brokerexecution/scopedBrokerSessions.js");
  const factories = {
    fyers: (await importLocal("server/fyers/FyersFeed.js")).createFyersFeed,
    indstocks: (await importLocal("server/indstocks/INDstocksFeed.js")).createIndstocksFeed,
    aliceblue: (await importLocal("server/aliceblue/AliceBlueFeed.js")).createAliceBlueFeed,
    zerodha: (await importLocal("server/zerodha/ZerodhaFeed.js")).createZerodhaFeed
  };
  const statusModules = {
    fyers: await importLocal("server/fyers/token.js"),
    indstocks: await importLocal("server/indstocks/token.js"),
    aliceblue: await importLocal("server/aliceblue/token.js"),
    zerodha: await importLocal("server/zerodha/token.js")
  };
  const scopes = {};
  const feeds = {};
  const results = {};
  const tickSeen = {};
  const tickDetails = {};
  for (const broker of brokers) {
    scopes[broker] = scopedModule.resolveBrokerSessionScope({
      ajUser: { id: identity.id }, query: {}, body: { accountKey: "primary" }
    }, broker);
    feeds[broker] = factories[broker]();
    tickSeen[broker] = false;
    results[broker] = { broker, scopeResolved: true, sessionValid: false, started: false, subscribeRequested: false, tickReceived: false, state: "NOT_TESTED" };
  }

  // No master downloads/refreshes are run by this WebSocket diagnostic.
  // IndStocks resolves NIFTY from its already-cached local SQLite master.
  // AliceBlue and Zerodha use the exact NIFTY index identities already
  // evidenced in this project's production logs; FYERS uses its native index ticker.
  say("[MASTER CACHE] No broker master download or refresh is performed during this test.");

  const sessionCheck = {
    fyers: scope => Boolean(statusModules.fyers.isLoggedIn(scope)),
    indstocks: scope => {
      const s = statusModules.indstocks.getTokenStatus(scope);
      return Boolean(s?.hasToken && Number(s?.minutesRemaining || 0) > 5);
    },
    aliceblue: scope => Boolean(statusModules.aliceblue.isLoggedIn(scope)),
    zerodha: scope => Boolean(statusModules.zerodha.isScopedLoggedIn(scope))
  };

  const symbols = {
    fyers: "NSE:NIFTY50-INDEX",
    indstocks: "NIFTY",
    aliceblue: "NSE|26000",
    zerodha: "NIFTY"
  };

  const auditStartedAt = Date.now();
  const aliceFeedSourceForTest = [
    "server/aliceblue/AliceBlueFeed.js",
    "server/aliceblue/websocket.js"
  ].filter(rel => fs.existsSync(path.join(root, rel)))
   .map(rel => read(path.join(root, rel))).join("\n");
  const aliceBlueNeedsTestLogger = !/logMarketDataTick\s*\(\s*["']ALICEBLUE["']/.test(aliceFeedSourceForTest);
  const marketLogger = await importLocal("server/utils/AJMarketDataLogger.js");
  const startOne = async broker => {
    const scope = scopes[broker];
    const feed = feeds[broker];
    const result = results[broker];
    try {
      result.sessionValid = sessionCheck[broker](scope);
      if (!result.sessionValid) {
        result.state = "SKIPPED_SESSION_NOT_VALID";
        result.reason = "Saved session is missing or expired; diagnostic will not generate/refresh credentials.";
        return;
      }
      const onTick = tick => {
        if (broker === "aliceblue" && aliceBlueNeedsTestLogger) {
          marketLogger.logMarketDataTick("ALICEBLUE", tick, scope);
        }
        if (!tickSeen[broker]) {
          tickSeen[broker] = true;
          result.tickReceived = true;
          tickDetails[broker] = {
            symbol: String(tick?.symbol || tick?.providerSymbol || "").slice(0, 100),
            exchange: String(tick?.exchange || "").slice(0, 20),
            token: String(tick?.token ?? tick?.instrumentToken ?? tick?.securityId ?? "").slice(0, 40),
            ltp: Number(tick?.ltp ?? tick?.lastPrice ?? tick?.price) || null,
            providerTimestamp: tick?.timestamp ?? tick?.time ?? null,
            exchangeTimestamp: tick?.exchangeTimestamp ?? tick?.exchange_timestamp ?? null
          };
        }
      };
      await feed.start(onTick, { scope });
      result.started = true;
      let symbol = symbols[broker];
      if (broker === "aliceblue") {
        // Exact NIFTY 50 cash/index token previously observed in AliceBlue logs.
        symbol = "NSE|26000";
      } else if (broker === "indstocks") {
        const instrument = feed.resolveInstrument(symbol);
        symbol = instrument.key;
      } else if (broker === "zerodha") {
        // Exact NIFTY 50 instrument token previously resolved by AJ's own master.
        const instrument = {
          key: "NIFTY 50", symbol: "NIFTY 50", tradingsymbol: "NIFTY 50",
          exchange: "NSE", token: 256265, instrumentToken: 256265
        };
        result.instrument = { exchange: instrument.exchange, token: String(instrument.token), symbol: instrument.tradingsymbol };
        result.subscribeRequested = Boolean(await feed.subscribe(instrument.key, { scope, instrument }));
        result.resolvedSymbol = instrument.tradingsymbol;
        result.state = "SUBSCRIPTION_REQUESTED";
        return;
      }
      const subscribed = await feed.subscribe(symbol, { scope });
      result.subscribeRequested = subscribed !== false;
      result.resolvedSymbol = typeof subscribed === "string" ? subscribed : (subscribed?.key || subscribed?.symbol || symbol);
      result.state = "SUBSCRIPTION_REQUESTED";
    } catch (e) {
      result.state = "ERROR";
      result.reason = safeMessage(e);
    }
  };

  await Promise.all(brokers.map(startOne));
  say(`Observation window: ${Math.round(durationMs / 1000)} seconds. No orders will be placed.`);
  await wait(durationMs);

  for (const broker of brokers) {
    const result = results[broker];
    try {
      const status = feeds[broker].getStatus({ scope: scopes[broker] });
      result.nativeStatus = safeStatus(broker, status);
      if (result.state === "ERROR" || result.state === "SKIPPED_SESSION_NOT_VALID") continue;
      const connected = Boolean(status?.connected);
      const authenticated = status?.authenticated === undefined ? null : Boolean(status.authenticated);
      if (!result.started) result.state = "NOT_STARTED";
      else if (broker === "aliceblue" && authenticated === false) result.state = connected ? "SOCKET_OPEN_AUTH_NOT_CONFIRMED" : "NOT_CONNECTED";
      else if (connected && result.tickReceived) result.state = "CONNECTED_FIRST_TICK_RECEIVED";
      else if (connected && !result.tickReceived) result.state = "CONNECTED_NO_TICK_MARKET_CLOSED_OR_NO_PROVIDER_DATA";
      else if (status?.connecting) result.state = "CONNECTING_TIMEOUT";
      else if (status?.reconnecting) result.state = "RECONNECTING";
      else result.state = "NOT_CONNECTED";
    } catch (e) {
      result.state = result.state === "ERROR" ? "ERROR" : "STATUS_ERROR";
      result.statusError = safeMessage(e);
    }
    if (tickDetails[broker]) result.firstTick = tickDetails[broker];
    say(`${upper[broker].padEnd(10)} ${result.state} | session=${result.sessionValid} | started=${result.started} | subscribe=${result.subscribeRequested} | tick=${result.tickReceived} | connected=${result.nativeStatus?.connected ?? false} | authenticated=${result.nativeStatus?.authenticated ?? "n/a"}`);
    if (result.reason) say(`  reason: ${result.reason}`);
    if (result.firstTick) say(`  first_tick: ${JSON.stringify(result.firstTick)}`);
  }

  // Close only the temporary diagnostic sockets; no production server process is stopped.
  for (const broker of brokers) {
    try { await feeds[broker].stop({ scope: scopes[broker] }); } catch (e) { say(`[CLEANUP] ${upper[broker]}: ${safeMessage(e)}`); }
  }

  const logDir = path.join(root, ".logs");
  fs.mkdirSync(logDir, { recursive: true });
  const eventNames = [
    "connection_started", "connecting", "socket_open", "connected", "authenticated",
    "subscribe_requested", "subscribe_sent", "first_tick", "health_summary",
    "socket_error", "handshake_rejected", "authentication_rejected", "connection_failed",
    "reconnect_scheduled", "heartbeat_sent", "heartbeat_received", "heartbeat_failed",
    "tick_sample", "provider_frame_sample", "no_frames_after_subscribe"
  ];
  for (const broker of brokers) {
    const prefix = `AJ_MarketData_${upper[broker]}_`;
    const candidates = fs.readdirSync(logDir).filter(name => name.startsWith(prefix) && name.endsWith(".jsonl")).sort();
    const file = candidates.length ? path.join(logDir, candidates[candidates.length - 1]) : null;
    let records = [];
    if (file && fs.existsSync(file)) {
      records = fs.readFileSync(file, "utf8").split(/\r?\n/).filter(Boolean).map(line => {
        try { return JSON.parse(line); } catch { return null; }
      }).filter(row => row && row.type === "event" && row.scopeId === scopeLogId(scopes[broker]) && Date.parse(row.timestamp) >= auditStartedAt);
    }
    const counts = Object.fromEntries(eventNames.map(name => [name, records.filter(row => row.event === name).length]));
    const tickRows = records.filter(row => row.event === "first_tick" || row.event === "tick_sample");
    const reconnectAt = records.filter(row => row.event === "reconnect_scheduled").map(row => Date.parse(row.timestamp)).filter(Number.isFinite);
    const recoveredAfterReconnect = reconnectAt.some(at => records.some(row => row.event === "connected" && Date.parse(row.timestamp) > at));
    const exchangeTimestampObserved = tickRows.some(row => Boolean(row.exchangeTimestamp));
    const providerTimestampObserved = tickRows.some(row => Boolean(row.providerTimestamp));
    const lastTickRow = tickRows.length ? tickRows[tickRows.length - 1] : null;
    const lastExchangeTimestamp = lastTickRow?.exchangeTimestamp ? Date.parse(lastTickRow.exchangeTimestamp) : NaN;
    results[broker].logEvidence = {
      scopeMatched: true,
      eventCounts: counts,
      latestEvent: records.length ? { event: records[records.length - 1].event, timestamp: records[records.length - 1].timestamp } : null,
      firstTickRecord: records.find(row => row.event === "first_tick") || null,
      lastTickRecord: lastTickRow,
      providerTimestampObserved,
      exchangeTimestampObserved,
      exchangeTimestampAgeMs: Number.isFinite(lastExchangeTimestamp) ? Math.max(0, Date.now() - lastExchangeTimestamp) : null,
      sustainedTickEvidence: counts.tick_sample >= 2 || records.some(row => row.event === "health_summary" && Number(row.ticksReceived) > 1),
      reconnectRecoveryObserved: recoveredAfterReconnect
    };
    say(`  ${upper[broker]} JSONL: connected=${counts.connected} subscribe_sent=${counts.subscribe_sent} first_tick=${counts.first_tick} tick_sample=${counts.tick_sample} health_summary=${counts.health_summary} no_frames=${counts.no_frames_after_subscribe} socket_error=${counts.socket_error} handshake_rejected=${counts.handshake_rejected}`);
  }
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const reportPath = path.join(logDir, `AJ_FourBroker_WS_Audit_${stamp}.json`);
  const report = {
    schema: "aj.four-broker-ws-audit.v1",
    createdAt: new Date().toISOString(),
    observationMs: durationMs,
    accountRole: "primary_admin",
    accountKey: "primary",
    noOrdersPlaced: true,
    existingEncryptedSessionsUsed: true,
    credentialsPrinted: false,
    brokerTokensRefreshed: false,
    results
  };
  fs.writeFileSync(reportPath, JSON.stringify(report, null, 2), "utf8");
  say(`[REPORT] ${reportPath}`);
  return report;
}

async function main() {
  section("AJ INSTITUTIONAL - FOUR BROKER WEBSOCKET AUDIT + REPAIR");
  say(`Project: ${root}`);
  say(`Started: ${new Date().toISOString()}`);
  if (!fs.existsSync(path.join(root, "package.json"))) throw new Error("package.json not found; pass --root C:\\AI-Institutional.");
  process.chdir(root);

  const backupDir = await applyPatches();
  syntaxCheck();
  await buildCheck();

  let report = null;
  let controllerStopped = false;
  let controllerWasOffline = false;
  const controller = path.join(root, "AJ-server.bat");
  const allowRestart = !patchOnly && !argv.includes("--no-restart") && fs.existsSync(controller);
  const before = allowRestart ? await healthCheck() : { status: 0 };
  controllerWasOffline = Boolean(allowRestart && before.status !== 200);
  try {
    if (allowRestart && before.status === 200) {
      section("4. CONTROLLED RESTART THROUGH AJ-SERVER.BAT");
      const stop = run("cmd.exe", ["/d", "/s", "/c", "AJ-server.bat -stop"], { timeout: 60000 });
      if (stop.stdout) say(stop.stdout);
      if (stop.stderr) say(stop.stderr);
      if (stop.status !== 0) throw new Error(`AJ-server.bat -stop failed (exit ${stop.status}).`);
      controllerStopped = true;
      await waitForHealth(false, 30000);
      say("[PASS] Existing AJ process tree stopped cleanly.");
    } else if (allowRestart) {
      say("[INFO] Backend was offline before the audit; it will be started through AJ-server.bat after the temporary provider tests.");
    } else if (argv.includes("--no-restart")) {
      say("[INFO] --no-restart supplied; application lifecycle left untouched.");
    }

    report = await runNativeDiagnostic();
  } finally {
    if (controllerStopped) {
      section("5. RESTART PATCHED AJ APPLICATION");
      const start = run("cmd.exe", ["/d", "/s", "/c", "AJ-server.bat -start"], { timeout: 60000 });
      if (start.stdout) say(start.stdout);
      if (start.stderr) say(start.stderr);
      if (start.status !== 0) throw new Error(`AJ-server.bat -start failed (exit ${start.status}).`);
      const healthy = await waitForHealth(true, 90000);
      say(`[PASS] Patched AJ backend healthy again: ${healthy.body || "HTTP 200"}`);
    } else if (controllerWasOffline) {
      section("5. START AJ APPLICATION AFTER DIAGNOSTIC");
      const start = run("cmd.exe", ["/d", "/s", "/c", "AJ-server.bat -start"], { timeout: 60000 });
      if (start.stdout) say(start.stdout);
      if (start.stderr) say(start.stderr);
      if (start.status !== 0) throw new Error(`AJ-server.bat -start failed (exit ${start.status}).`);
      const healthy = await waitForHealth(true, 90000);
      say(`[PASS] AJ backend started and healthy: ${healthy.body || "HTTP 200"}`);
    }
  }

  section("FINAL RESULT");
  if (backupDir) say(`Source backups: ${backupDir}`);
  say(`Patch changes: ${changes.size}`);
  if (report) {
    for (const broker of brokers) {
      const r = report.results[broker];
      say(`${upper[broker]}: ${r.state}`);
    }
    const confirmed = brokers.filter(b => report.results[b].state === "CONNECTED_FIRST_TICK_RECEIVED").length;
    const connected = brokers.filter(b => ["CONNECTED_FIRST_TICK_RECEIVED", "CONNECTED_NO_TICK_MARKET_CLOSED_OR_NO_PROVIDER_DATA"].includes(report.results[b].state)).length;
    say(`Native sockets connected: ${connected}/4`);
    say(`Providers with first_tick: ${confirmed}/4`);
    say("No synthetic ticks are generated. A market-closed connection with no provider quote is reported as connected without a tick.");
  } else {
    say("Source patches and syntax/build checks completed. Native socket test was skipped.");
  }
}
main().catch(error => {
  console.error("\n[FATAL]", safeMessage(error));
  if (error?.stack && process.env.AJ_WS_AUDIT_DEBUG === "1") console.error(error.stack);
  process.exitCode = 1;
});
