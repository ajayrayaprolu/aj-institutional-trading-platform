// File : server/utils/Sync-CandleHistory.mjs
import "./singleLineConsole.js";
import Database from "better-sqlite3";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { getScopedBrokerSession } from "../brokerexecution/scopedBrokerSessions.js";
import { getHistory as getFyersHistory } from "../fyers/history.js";
import { createAliceBlueFeed } from "../aliceblue/AliceBlueFeed.js";
import { createIndstocksFeed } from "../indstocks/INDstocksFeed.js";
import { getHistoricalData as getZerodhaHistory } from "../zerodha/history.js";
import { initializeInstrumentCache } from "../zerodha/instruments/instruments.js";

const SERVER_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ROOT = path.resolve(SERVER_ROOT, "..");
const AUTH_DB = path.join(SERVER_ROOT, "uiauth", "data", "aj-auth.sqlite");
const args = Object.fromEntries(process.argv.slice(2).map((arg) => {
  const [key, ...rest] = arg.replace(/^--/, "").split("=");
  return [key, rest.join("=") || "true"];
}));
const timeframe = String(args.timeframe || "5m").toLowerCase();
const symbolFilter = String(args.symbol || "").trim().toUpperCase();
const timeframeFilter = args.timeframe ? timeframe : "";
const date = String(args.date || previousTradingWeekday()).trim();
const start = new Date(`${date}T09:15:00+05:30`).getTime();
const end = new Date(`${date}T15:30:00+05:30`).getTime();

if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(start) || !Number.isFinite(end) || start >= end) {
  throw new Error("Use --date=YYYY-MM-DD and a supported --timeframe such as 5m.");
}

function previousTradingWeekday() {
  const d = new Date();
  d.setDate(d.getDate() - 1);
  while (d.getDay() === 0 || d.getDay() === 6) d.setDate(d.getDate() - 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function platformScopes() {
  if (!process.env.AJ_CONFIG_ENCRYPTION_KEY) {
    throw new Error("AJ_CONFIG_ENCRYPTION_KEY is missing. Run with --env-file=.env.");
  }
  const db = new Database(AUTH_DB, { readonly: true, fileMustExist: true });
  try {
    const admins = db.prepare("SELECT user_id, role FROM aj_platform_roles").all()
      .filter((row) => ["primary_admin", "secondary_admin"].includes(String(row.role).toLowerCase().replace(/[\s-]+/g, "_")));
    const result = new Map();
    for (const broker of ["fyers", "indstocks", "aliceblue", "zerodha"]) {
      for (const admin of admins) {
        const scope = {
          tenantId: "platform",
          userId: String(admin.user_id),
          accountKey: "primary",
          platformAdmin: true,
          brokers: [broker],
          credentialScope: { type: "platform", id: "platform" },
        };
        try {
          if (getScopedBrokerSession(scope, broker)) {
            result.set(broker, scope);
            break;
          }
        } catch { /* Continue to the next configured platform admin. */ }
      }
    }
    return result;
  } finally {
    db.close();
  }
}

function rowsFor(result, broker) {
  if (broker === "aliceblue") return Array.isArray(result?.candles) ? result.candles : [];
  return Array.isArray(result) ? result : [];
}

function candleTime(row) {
  const raw = row?.time ?? row?.timestamp ?? row?.date;
  const n = Number(raw);
  const ms = Number.isFinite(n) ? (n > 1e12 ? n : n * 1000) : Date.parse(String(raw || ""));
  return Number.isFinite(ms) ? ms : null;
}

function expectedLastIntradayCandleTime(timeframe) {
  const match = String(timeframe || "").match(/^(\\d+)(m|h)$/i);
  if (!match) return end;
  const intervalMinutes = Number(match[1]) * (match[2].toLowerCase() === "h" ? 60 : 1);
  if (!Number.isFinite(intervalMinutes) || intervalMinutes <= 0) return end;
  const sessionMinutes = (end - start) / 60000;
  const completedIntervals = Math.ceil(sessionMinutes / intervalMinutes) - 1;
  return start + completedIntervals * intervalMinutes * 60000;
}

function ist(ms) {
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata", dateStyle: "short", timeStyle: "medium", hourCycle: "h23",
  }).format(new Date(ms));
}

function timeframeFor(broker, stored) {
  const key = String(stored || "").trim().toLowerCase();
  const maps = {
    fyers: { "1": "1m", "3": "3m", "5": "5m", "10": "10m", "15": "15m", "30": "30m", "60": "60m", d: "1d" },
    aliceblue: { "1": "1m", "3": "3m", "5": "5m", "10": "10m", "15": "15m", "30": "30m", "60": "60m", d: "1d" },
    indstocks: { "1minute": "1m", "3minute": "3m", "5minute": "5m", "10minute": "10m", "15minute": "15m", "30minute": "30m", "60minute": "60m", day: "1d" },
    zerodha: { minute: "1m", "3minute": "3m", "5minute": "5m", "10minute": "10m", "15minute": "15m", "30minute": "30m", "60minute": "1h", day: "1d" },
  };
  const value = maps[broker]?.[key];
  if (!value) throw new Error(`Unsupported cached timeframe: ${stored}`);
  return value;
}

function cachedInstruments(broker) {
  const paths = {
    fyers: path.join(SERVER_ROOT, "fyers", "data", "fyers-candle-cache.db"),
    aliceblue: path.join(SERVER_ROOT, "aliceblue", "data", "aliceblue-candle-cache.db"),
    indstocks: path.join(SERVER_ROOT, "indstocks", "data", "indstocks-candle-cache.db"),
    zerodha: path.join(SERVER_ROOT, "zerodha", "data", "zerodha-candle-cache.db"),
  };
  const db = new Database(paths[broker], { readonly: true, fileMustExist: true });
  try {
    if (broker === "fyers") return db.prepare("SELECT symbol AS instrument, resolution AS storedTimeframe FROM candles GROUP BY symbol, resolution ORDER BY symbol, resolution").all();
    if (broker === "aliceblue") return db.prepare("SELECT exchange || '|' || token AS instrument, resolution AS storedTimeframe FROM candles GROUP BY exchange, token, resolution ORDER BY exchange, token, resolution").all();
    if (broker === "indstocks") return db.prepare("SELECT exchange || '_' || security_id AS instrument, resolution AS storedTimeframe FROM candles GROUP BY exchange, security_id, resolution ORDER BY exchange, security_id, resolution").all();
    return db.prepare("SELECT instrument_token AS instrument, trading_symbol AS displaySymbol, exchange, interval AS storedTimeframe FROM candles GROUP BY instrument_token, trading_symbol, exchange, interval ORDER BY trading_symbol, interval").all();
  } finally {
    db.close();
  }
}

function openMasters() {
  const files = {
    fyers: ["fyers", "data", "fyers-contract-master.db"],
    aliceblue: ["aliceblue", "data", "aliceblue-contract-master.db"],
    indstocks: ["indstocks", "data", "indstocks-contract-master.db"],
    zerodha: ["zerodha", "data", "zerodha-contract-master.db"],
  };
  return Object.fromEntries(Object.entries(files).map(([broker, parts]) => [
    broker,
    new Database(path.join(SERVER_ROOT, ...parts), { readonly: true, fileMustExist: true }),
  ]));
}

function masterContract(masters, broker, row) {
  if (broker === "fyers") return masters.fyers.prepare("SELECT expiry, option_type, kind AS instrument_type FROM contracts WHERE upper(symbol_ticker)=upper(?) LIMIT 1").get(row.instrument) || null;
  if (broker === "aliceblue") {
    const [exchange, token] = String(row.instrument).split("|");
    return masters.aliceblue.prepare("SELECT expiry, option_type, instrument_type FROM contracts WHERE upper(exchange)=upper(?) AND token=? LIMIT 1").get(exchange, token) || null;
  }
  if (broker === "indstocks") {
    const match = String(row.instrument).match(/^([A-Z]+)_(\d+)$/);
    if (!match) return null;
    return masters.indstocks.prepare("SELECT expiry_date AS expiry, option_type, instrument_type FROM contracts WHERE upper(exchange)=upper(?) AND security_id=? LIMIT 1").get(match[1], match[2]) || null;
  }
  return masters.zerodha.prepare("SELECT expiry, option_type, instrument_type FROM instruments WHERE token_identifier=? AND feed_source='zerodha' LIMIT 1").get(String(row.instrument)) || null;
}

function expiryDay(value) {
  const raw = String(value ?? "").trim();
  if (!raw) return null;
  const parsed = Date.parse(raw);
  return Number.isFinite(parsed) ? new Date(parsed).toISOString().slice(0, 10) : null;
}

function eligibility(masters, broker, row) {
  if (broker === "indstocks" && String(row.instrument).startsWith("BFO_")) {
    return { skip: "IndStocks history API rejects BFO scrip codes." };
  }
  const master = masterContract(masters, broker, row);
  const optionHint = /(?:CE|PE)$/i.test(`${row.instrument} ${row.displaySymbol || ""}`.trim());
  const exchangeHint = broker === "aliceblue"
    ? String(row.instrument).split("|")[0]
    : broker === "indstocks"
      ? String(row.instrument).split("_")[0]
      : String(row.exchange || "");
  const derivativeHint = ["NFO", "BFO"].includes(exchangeHint.toUpperCase());
  if (!master && (optionHint || derivativeHint)) return { skip: "Derivative is absent from the current broker master." };
  const isOption = /^(CE|PE)$/i.test(String(master?.option_type || "")) || /\b(CE|PE)$/i.test(String(master?.instrument_type || ""));
  const expiry = expiryDay(master?.expiry);
  if (isOption && !expiry) return { skip: "Option expiry is unavailable in the broker master." };
  if (expiry && expiry < date) return { skip: `Expired ${expiry}, before requested session.` };
  return { master, isOption };
}

const matchesFilter = (row) => !symbolFilter ||
  `${row.instrument} ${row.displaySymbol || ""}`.toUpperCase().includes(symbolFilter);
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const REQUEST_GAP_MS = { default: 500, indstocks: 1500 };

const aliceBlue = createAliceBlueFeed();
const indstocks = createIndstocksFeed();
const jobs = {
  fyers: async (row, scope, tf) => getFyersHistory(row.instrument, tf, {
    scope, rangeFrom: Math.floor(start / 1000), rangeTo: Math.floor(end / 1000),
  }),
  aliceblue: async (row, scope, tf) => aliceBlue.getHistory(row.instrument, tf, scope, {
    from: start, to: end, forceRefresh: true,
  }),
  indstocks: async (row, scope, tf) => indstocks.getHistory(row.instrument, tf, scope, {
    from: start, to: end, forceRefresh: true,
  }),
  zerodha: async (row, scope, tf) => getZerodhaHistory(row.instrument, tf, scope, {
    from: start, to: end, forceRefresh: true, exchange: row.exchange,
  }),
};

const selectedKeys = new Map();
for (const broker of Object.keys(jobs)) {
  selectedKeys.set(broker, cachedInstruments(broker).filter(matchesFilter).filter((row) => {
    try { row.timeframe = timeframeFor(broker, row.storedTimeframe); return !timeframeFilter || row.timeframe === timeframeFilter; }
    catch { return false; }
  }));
}

console.log(`History backfill: ${symbolFilter || "ALL CACHED INSTRUMENTS"}, ${timeframeFilter || "ALL CACHED TIMEFRAMES"}, ${date} 09:15–15:30 IST`);
console.log("Scope: distinct instrument/timeframe keys already stored in each broker candle cache; contract masters are not bulk-downloaded.");
for (const [broker, rows] of selectedKeys) console.log(`${broker.toUpperCase()}: ${rows.length} cached instrument/timeframe keys selected`);
if (args["dry-run"] === "true") {
  const dryMasters = openMasters();
  for (const [broker, rows] of selectedKeys) {
    const skipped = rows.filter((row) => eligibility(dryMasters, broker, row).skip);
    console.log(`${broker.toUpperCase()}: ${rows.length - skipped.length} eligible for requested session; ${skipped.length} expired, unsupported or absent from master`);
  }
  for (const db of Object.values(dryMasters)) db.close();
  process.exit(0);
}

const scopes = platformScopes();
await initializeInstrumentCache();
const masters = openMasters();
console.log("Refresh mode: sequential live broker requests; existing cache is bypassed where supported.");
let failed = 0;
let noSessionData = 0;
for (const broker of Object.keys(jobs)) {
  const scope = scopes.get(broker);
  if (!scope) {
    failed++;
    console.log(`${broker.toUpperCase()}: SKIPPED — no connected platform-admin primary session.`);
    continue;
  }
  const rows = selectedKeys.get(broker) || [];
  if (!rows.length) {
    console.log(`${broker.toUpperCase()}: NO MATCHING CACHED INSTRUMENTS`);
    continue;
  }
  let updated = 0;
  let partial = 0;
  let noData = 0;
  let skipped = 0;
  let errors = 0;
  for (const row of rows) {
    const eligible = eligibility(masters, broker, row);
    if (eligible.skip) {
      skipped++;
      console.log(`${broker.toUpperCase()} ${row.instrument} ${row.timeframe}: SKIPPED — ${eligible.skip}`);
      continue;
    }
    try {
      const result = await jobs[broker](row, scope, row.timeframe);
      const candles = rowsFor(result, broker);
      const times = candles.map(candleTime).filter((value) => value !== null).sort((a, b) => a - b);
      if (!times.length) throw new Error("provider returned no timestamped candles");
      const isRequestedDate = (time) =>
        new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date(time)) === date;
      const sessionTimes = times.filter((time) =>
        isRequestedDate(time) && (row.timeframe === "1d" || (time >= start && time <= end))
      );
      if (!sessionTimes.length) {
        noData++;
        noSessionData++;
        console.log(`${broker.toUpperCase()} ${row.instrument} ${row.timeframe}: NO SESSION DATA — broker returned no candles for ${date}; retained cache was not counted as refreshed.`);
        continue;
      }
      const first = sessionTimes[0], last = sessionTimes[sessionTimes.length - 1];
      const expectedLast = row.timeframe === "1d" ? end : expectedLastIntradayCandleTime(row.timeframe);
      // Candle timestamps represent candle starts. Allow one minute for provider timestamp variance.
      // Options require a session-complete candle series too; one early candle is not sufficient.
      const sessionComplete = row.timeframe === "1d" || last >= expectedLast - 60 * 1000;
      console.log(`${broker.toUpperCase()} ${row.instrument} ${row.timeframe}: ${sessionComplete ? "UPDATED" : "PARTIAL"} — ${sessionTimes.length} session candles; ${ist(first)} → ${ist(last)} IST`);
      if (sessionComplete) updated++; else { partial++; failed++; }
    } catch (error) {
      failed++;
      errors++;
      console.log(`${broker.toUpperCase()} ${row.instrument} ${row.timeframe}: FAILED — ${String(error?.message || error).replace(/[\r\n]+/g, " ").slice(0, 220)}`);
    }
    await wait(REQUEST_GAP_MS[broker] ?? REQUEST_GAP_MS.default);
  }
  console.log(`${broker.toUpperCase()} SUMMARY: ${updated} updated, ${partial} partial, ${noData} no session data, ${skipped} skipped, ${errors} failed`);
}
for (const db of Object.values(masters)) db.close();
// Exit 2 means the run completed but one or more eligible keys had no fresh session candles.
process.exitCode = failed ? 1 : noSessionData ? 2 : 0;
