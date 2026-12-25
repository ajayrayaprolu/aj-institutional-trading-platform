// File : server/brokerexecution/marketSession.js
/**
 * Exchange-aware market sessions for AJ Institutional.
 *
 * Holiday dates are read directly from src/config/MarketHolidays.ts so the
 * frontend's user-maintained calendar remains the single source of truth.
 * This module intentionally fails fast if that config is missing or malformed;
 * it must never silently allow Paper Trade using an incomplete holiday list.
 */
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const TZ = "Asia/Kolkata";
const HERE = dirname(fileURLToPath(import.meta.url));
const HOLIDAY_CONFIG_PATH = resolve(HERE, "../../src/config/MarketHolidays.ts");

function extractArray(source, exportName) {
  const match = source.match(new RegExp(`export\\s+const\\s+${exportName}\\s*:\\s*string\\[\\]\\s*=\\s*\\[([\\s\\S]*?)\\]\\s*;`));
  if (!match) throw new Error(`Could not read ${exportName} from ${HOLIDAY_CONFIG_PATH}`);
  return new Set([...match[1].matchAll(/["'](\d{4}-\d{2}-\d{2})["']/g)].map((item) => item[1]));
}
function extractMcxMap(source) {
  const match = source.match(/export\s+const\s+MCX_HOLIDAYS\s*:\s*Record<[^;]+>\s*=\s*\{([\s\S]*?)\n\s*\};/);
  if (!match) throw new Error(`Could not read MCX_HOLIDAYS from ${HOLIDAY_CONFIG_PATH}`);
  const map = new Map();
  for (const item of match[1].matchAll(/["'](\d{4}-\d{2}-\d{2})["']\s*:\s*["'](FULL|MORNING|EVENING)["']/g)) {
    map.set(item[1], item[2]);
  }
  return map;
}
function loadHolidayConfig() {
  const source = readFileSync(HOLIDAY_CONFIG_PATH, "utf8");
  const nse = extractArray(source, "NSE_HOLIDAYS");
  const mcx = extractMcxMap(source);
  if (nse.size === 0 || mcx.size === 0) throw new Error("MarketHolidays.ts contains no usable 2026 holiday data.");
  return { nse, mcx };
}
const HOLIDAYS = loadHolidayConfig();

function istParts(date) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit",
    weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23"
  }).formatToParts(date);
  const get = (key) => parts.find((part) => part.type === key)?.value ?? "";
  return {
    year: Number(get("year")), month: Number(get("month")), day: Number(get("day")),
    weekday: get("weekday"), hour: Number(get("hour")), minute: Number(get("minute")),
    dateKey: `${get("year")}-${get("month")}-${get("day")}`
  };
}
function isWeekend(weekday) { return weekday === "Sat" || weekday === "Sun"; }
function isBetween(value, start, end) { return value >= start && value < end; }
function nthSunday(year, month, occurrence) {
  const first = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
  return 1 + ((7 - first) % 7) + (occurrence - 1) * 7;
}
function isUsDaylightSaving(parts) {
  const start = nthSunday(parts.year, 3, 2);
  const end = nthSunday(parts.year, 11, 1);
  const current = parts.month * 100 + parts.day;
  return current >= 300 + start && current < 1100 + end;
}
function mcxCloseMinute(parts) { return isUsDaylightSaving(parts) ? 23 * 60 + 30 : 23 * 60 + 55; }
function closed(exchange, dateKey, reason) {
  return { exchange, isOpen: false, canEnablePaper: false, date: dateKey, timezone: TZ, reason };
}
export function getExchangeSessionStatus(exchangeValue, now = new Date()) {
  const raw = String(exchangeValue ?? "").trim().toUpperCase();
  const exchange = raw === "NFO" ? "NFO" : raw === "BFO" ? "BFO" : raw === "MCX" ? "MCX" : raw === "BSE" ? "BSE" : "NSE";
  const p = istParts(now);
  const minute = p.hour * 60 + p.minute;
  if (isWeekend(p.weekday)) return closed(exchange, p.dateKey, "Exchange is closed on weekends.");
  // The checked-in MarketHolidays.ts currently contains only 2026. Do not
  // assume a future weekday is a trading day until its exchange calendar exists.
  if (p.year !== 2026) return closed(exchange, p.dateKey, "No verified holiday calendar is configured for this year in src/config/MarketHolidays.ts.");

  if (exchange === "MCX") {
    const holidayType = p.year === 2026 ? HOLIDAYS.mcx.get(p.dateKey) : null;
    if (holidayType) {
      const morningOpen = holidayType === "EVENING";
      const eveningOpen = holidayType === "MORNING";
      if (morningOpen && isBetween(minute, 9 * 60, 17 * 60)) {
        return { exchange, isOpen: true, canEnablePaper: true, date: p.dateKey, timezone: TZ, session: "morning", opensAt: "09:00", closesAt: "17:00", holidaySession: holidayType };
      }
      const close = mcxCloseMinute(p);
      if (eveningOpen && isBetween(minute, 17 * 60, close)) {
        return { exchange, isOpen: true, canEnablePaper: true, date: p.dateKey, timezone: TZ, session: "evening", opensAt: "17:00", closesAt: close === 1410 ? "23:30" : "23:55", holidaySession: holidayType };
      }
      return closed(exchange, p.dateKey, `MCX ${holidayType.toLowerCase()} holiday session is closed at this time.`);
    }
    const close = mcxCloseMinute(p);
    if (isBetween(minute, 9 * 60, 17 * 60)) return { exchange, isOpen: true, canEnablePaper: true, date: p.dateKey, timezone: TZ, session: "morning", opensAt: "09:00", closesAt: "17:00" };
    if (isBetween(minute, 17 * 60, close)) return { exchange, isOpen: true, canEnablePaper: true, date: p.dateKey, timezone: TZ, session: "evening", opensAt: "17:00", closesAt: close === 1410 ? "23:30" : "23:55" };
    return closed(exchange, p.dateKey, "MCX is outside its morning and evening trading sessions.");
  }

  // MarketHolidays.ts explicitly defines NSE/BSE equity, index and options
  // full-day holidays. Use the same source list for NSE, NFO, BSE and BFO.
  if (p.year === 2026 && HOLIDAYS.nse.has(p.dateKey)) return closed(exchange, p.dateKey, "Exchange holiday listed in src/config/MarketHolidays.ts.");
  const close = exchange === "NFO" || exchange === "BFO" ? 15 * 60 + 40 : 15 * 60 + 30;
  if (isBetween(minute, 9 * 60 + 15, close)) {
    return { exchange, isOpen: true, canEnablePaper: true, date: p.dateKey, timezone: TZ, session: "regular", opensAt: "09:15", closesAt: close === 940 ? "15:40" : "15:30" };
  }
  return closed(exchange, p.dateKey, "Outside the regular exchange trading session.");
}
export function getMarketSessionStatus(now = new Date()) {
  const sessions = ["NSE", "NFO", "BSE", "BFO", "MCX"].map((exchange) => getExchangeSessionStatus(exchange, now));
  const open = sessions.filter((session) => session.isOpen);
  return {
    timezone: TZ, checkedAt: now.toISOString(), canEnablePaper: open.length > 0,
    isAnyMarketOpen: open.length > 0, openExchanges: open.map((session) => session.exchange),
    sessions,
    message: open.length ? `Open session: ${open.map((session) => `${session.exchange} ${session.session}`).join(", ")}. Paper orders are checked against their own exchange.` : "All supported exchange sessions are closed."
  };
}
export function assertExchangeSessionOpen(exchange, now = new Date()) {
  const status = getExchangeSessionStatus(exchange, now);
  if (!status.isOpen) {
    throw Object.assign(new Error(`${status.exchange} market is closed. ${status.reason}`), {
      code: "MARKET_SESSION_CLOSED", httpStatus: 423, marketSession: status
    });
  }
  return status;
}

// Backward-compatible alias; the same exchange calendar gates both Quick and Paper order submission.
export const assertPaperExchangeOpen = assertExchangeSessionOpen;
