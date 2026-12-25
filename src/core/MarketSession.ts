//===================================
// File : src/core/MarketSession.ts
//===================================
import { MCX_HOLIDAYS, NSE_HOLIDAYS, NSE_HOLIDAY_REASONS } from "../config/MarketHolidays";

export type MarketSessionStatus = {
  exchange: string;
  isOpen: boolean;
  message: string;
  opensAt?: string;
  closesAt?: string;
  session?: string;
};

const TZ = "Asia/Kolkata";
const nseHolidaySet = new Set(NSE_HOLIDAYS);
const mcxHolidayMap = MCX_HOLIDAYS;

function istParts(now: Date) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const get = (key: string) => parts.find((part) => part.type === key)?.value ?? "";
  return {
    year: Number(get("year")),
    date: `${get("year")}-${get("month")}-${get("day")}`,
    weekday: get("weekday"),
    minute: Number(get("hour")) * 60 + Number(get("minute")),
    month: Number(get("month")),
    day: Number(get("day")),
  };
}

function nthSunday(year: number, month: number, occurrence: number) {
  const first = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
  return 1 + ((7 - first) % 7) + (occurrence - 1) * 7;
}

function mcxEveningClose(year: number, month: number, day: number) {
  const start = nthSunday(year, 3, 2);
  const end = nthSunday(year, 11, 1);
  const current = month * 100 + day;
  const daylightSaving = current >= 300 + start && current < 1100 + end;
  return daylightSaving ? 23 * 60 + 30 : 23 * 60 + 55;
}

export function getClientMarketSession(exchangeValue: string, now = new Date()): MarketSessionStatus {
  const raw = String(exchangeValue || "NSE").trim().toUpperCase();
  const exchange = ["NSE", "NFO", "BSE", "BFO", "MCX"].includes(raw) ? raw : "NSE";
  const p = istParts(now);
  const closed = (message: string): MarketSessionStatus => ({ exchange, isOpen: false, message: `${exchange} market closed · ${message}` });

  if (p.weekday === "Sat" || p.weekday === "Sun") return closed("weekends are not trading sessions.");
  if (p.year !== 2026 && p.year !== 2027) return closed("Trading calendar unavailable for this date");

  if (exchange === "MCX") {
    const holiday = mcxHolidayMap[p.date as keyof typeof mcxHolidayMap];
    const morningOpen = !holiday || holiday === "EVENING";
    const eveningOpen = !holiday || holiday === "MORNING";
    const eveningClose = mcxEveningClose(p.year, p.month, p.day);
    if (morningOpen && p.minute >= 540 && p.minute < 1020) {
      return { exchange, isOpen: true, message: "MCX morning session open · 09:00–17:00 IST", session: "morning", opensAt: "09:00", closesAt: "17:00" };
    }
    if (eveningOpen && p.minute >= 1020 && p.minute < eveningClose) {
      const close = eveningClose === 1410 ? "23:30" : "23:55";
      return { exchange, isOpen: true, message: `MCX evening session open · 17:00–${close} IST`, session: "evening", opensAt: "17:00", closesAt: close };
    }
    return closed(holiday === "FULL" ? "full-day MCX holiday." : holiday ? `${holiday.toLowerCase()} holiday session is closed now.` : "outside the sessions.");
  }

  if (nseHolidaySet.has(p.date)) {
    const reason = NSE_HOLIDAY_REASONS[p.date] ?? "Today Exchange Holiday";
    return closed(reason);
  }
  const close = exchange === "NFO" || exchange === "BFO" ? 940 : 930;
  if (p.minute >= 555 && p.minute < close) {
    const closeLabel = close === 940 ? "15:40" : "15:30";
    return { exchange, isOpen: true, message: `${exchange} regular session open · 09:15–${closeLabel} IST`, session: "regular", opensAt: "09:15", closesAt: closeLabel };
  }
  return closed(`outside the regular 09:15–${close === 940 ? "15:40" : "15:30"} IST`);
}
