import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

const LOG_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../.logs");
const SUMMARY_INTERVAL_MS = 60_000;
const states = new Map();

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
function write(broker, event, details = {}, scope = {}) {
  try {
    fs.mkdirSync(LOG_DIR, { recursive: true });
    const file = path.join(LOG_DIR, `AJ_MarketData_${broker}_${dayStamp()}.jsonl`);
    const key = `${broker}:${safeScope(scope).scopeId}`;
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
      fs.appendFileSync(file, `${JSON.stringify(header)}\n`, "utf8");
      state.headerWritten = true;
    }
    const record = {
      type: "event", timestamp: now.toISOString(), broker, event,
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
}
export default { logMarketDataEvent, logMarketDataTick };