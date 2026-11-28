import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

const LOG_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../.logs");
const SUMMARY_INTERVAL_MS = 60_000;
const states = new Map();
let summaryTimer = null;

function safeScope(scope = {}) {
  const raw = [scope?.tenantId, scope?.userId, scope?.accountKey || "primary"].map(v => String(v ?? "")).join(":");
  if (!raw.replace(/:/g, "")) return { scopeType: "legacy", scopeId: "legacy" };
  return {
    scopeType: scope?.tenantId && scope?.userId ? "account" : "platform",
    scopeId: crypto.createHash("sha256").update(raw).digest("hex").slice(0, 16)
  };
}
function dayStamp(date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit"
  }).formatToParts(date);
  const get = type => parts.find(p => p.type === type)?.value;
  return `${get("year")}-${get("month")}-${get("day")}`;
}
function newState() {
  return {
    ticks: 0, firstTicks: new Set(), lastSummary: 0, headerWritten: false,
    connectedAt: 0, lastTickAt: 0, reconnectCount: 0, heartbeatFailures: 0,
    consecutiveHeartbeatFailures: 0, lastConnectionUptimeMs: 0
  };
}
function ensureSummaryTimer() {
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
    const file = path.join(LOG_DIR, `AJ_MarketData_${broker}_${dayStamp()}.jsonl`);
    const key = `${broker}:${safeScope(scope).scopeId}`;
    const now = new Date();
    let state = states.get(key);
    if (!state) { state = newState(); states.set(key, state); }
    state.broker = broker;
    state.scope = scope;
    ensureSummaryTimer();
    if (event === "connected" || event === "authenticated") {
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
    if (event === "heartbeat_received" || event === "heartbeat_ok") state.consecutiveHeartbeatFailures = 0;
    if (!state.headerWritten) {
      const header = {
        type: "header", schema: "aj.market-data-log.v1", broker,
        date: dayStamp(now), timezone: "Asia/Kolkata",
        createdAt: now.toISOString(), ...safeScope(scope)
      };
      fs.appendFileSync(file, `${JSON.stringify(header)}\n`, "utf8");
      state.headerWritten = true;
    }
    const record = {
      type: "event", timestamp: now.toISOString(), localReceiveTimestamp: now.toISOString(),
      broker, event, connectionUptimeMs: state.connectedAt ? Math.max(0, now.getTime() - state.connectedAt) : (event === "disconnected" ? state.lastConnectionUptimeMs : null),
      reconnectCount: state.reconnectCount, heartbeatFailures: state.heartbeatFailures,
      consecutiveHeartbeatFailures: state.consecutiveHeartbeatFailures,
      ...safeScope(scope), ...details
    };
    fs.appendFileSync(file, `${JSON.stringify(record)}\n`, "utf8");
  } catch (error) {
    // Logging must never interrupt market-data delivery.
    if (process.env.AJ_MARKETDATA_LOG_DEBUG === "1") {
      console.warn("[AJ MARKET DATA LOGGER] Write failed:", error?.message || error);
    }
  }
}
export function logMarketDataEvent(broker, event, details = {}, scope = {}) {
  const normalized = String(broker || "unknown").toUpperCase();
  if (!["FYERS", "ZERODHA", "ALICEBLUE", "INDSTOCKS"].includes(normalized)) return;
  write(normalized, String(event || "event"), details, scope);
}
export function logMarketDataTick(broker, tick, scope = {}) {
  const normalized = String(broker || "unknown").toUpperCase();
  if (!["FYERS", "ZERODHA", "ALICEBLUE", "INDSTOCKS"].includes(normalized)) return;
  const symbol = String(tick?.symbol || tick?.tradingsymbol || tick?.tradingSymbol || tick?.key || tick?.token || tick?.instrumentToken || "unknown").slice(0, 100);
  const key = `${normalized}:${safeScope(scope).scopeId}`;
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
    heartbeatFailures: state.heartbeatFailures,
    consecutiveHeartbeatFailures: state.consecutiveHeartbeatFailures
  };
  if (!state.firstTicks.has(symbol)) {
    state.firstTicks.add(symbol);
    write(normalized, "first_tick", metadata, scope);
  }
  if (!state.lastTickSampleAt || receivedAt - state.lastTickSampleAt >= 5000) {
    state.lastTickSampleAt = receivedAt;
    write(normalized, "tick_sample", metadata, scope);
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
      reconnectCount: state.reconnectCount, heartbeatFailures: state.heartbeatFailures,
      consecutiveHeartbeatFailures: state.consecutiveHeartbeatFailures
    }, scope);
  }
}
export default { logMarketDataEvent, logMarketDataTick };