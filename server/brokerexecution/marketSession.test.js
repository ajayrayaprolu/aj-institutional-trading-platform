// File : server/brokerexecution/marketSession.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { getExchangeSessionStatus, getMarketSessionStatus, assertPaperExchangeOpen } from "./marketSession.js";

test("NSE cash and derivatives use their distinct regular-session closes", () => {
  const at1535 = new Date("2026-11-12T15:35:00+05:30");
  assert.equal(getExchangeSessionStatus("NSE", at1535).isOpen, false);
  assert.equal(getExchangeSessionStatus("NFO", at1535).isOpen, true);
  assert.equal(getExchangeSessionStatus("NFO", new Date("2026-11-12T15:41:00+05:30")).isOpen, false);
});

test("NSE holiday blocks cash and F&O sessions", () => {
  const holiday = new Date("2026-11-10T10:00:00+05:30");
  assert.equal(getExchangeSessionStatus("NSE", holiday).isOpen, false);
  assert.equal(getExchangeSessionStatus("NFO", holiday).isOpen, false);
});


test("NSE and BSE both follow the uploaded MarketHolidays.ts full-day holiday list", () => {
  const jan15 = new Date("2026-01-15T10:00:00+05:30");
  assert.equal(getExchangeSessionStatus("NSE", jan15).isOpen, false);
  assert.equal(getExchangeSessionStatus("BSE", jan15).isOpen, false);
  assert.equal(getExchangeSessionStatus("NFO", jan15).isOpen, false);
  assert.equal(getExchangeSessionStatus("BFO", jan15).isOpen, false);
  assert.equal(getExchangeSessionStatus("BSE", new Date("2026-11-10T10:00:00+05:30")).isOpen, false);
});
test("MCX partial holiday permits the published evening session only", () => {
  const holidayMorning = new Date("2026-11-10T10:00:00+05:30");
  const holidayEvening = new Date("2026-11-10T19:00:00+05:30");
  assert.equal(getExchangeSessionStatus("MCX", holidayMorning).isOpen, false);
  assert.equal(getExchangeSessionStatus("MCX", holidayEvening).isOpen, true);
});

test("weekends are closed and MCX winter evening session is supported", () => {
  assert.equal(getExchangeSessionStatus("NFO", new Date("2026-11-14T10:00:00+05:30")).isOpen, false);
  assert.equal(getExchangeSessionStatus("MCX", new Date("2026-11-12T23:40:00+05:30")).isOpen, true);
});


test("MCX evening close follows the US daylight-saving calendar", () => {
  assert.equal(getExchangeSessionStatus("MCX", new Date("2026-03-05T23:40:00+05:30")).isOpen, true);
  assert.equal(getExchangeSessionStatus("MCX", new Date("2026-03-12T23:40:00+05:30")).isOpen, false);
});
test("paper session assertion returns a clear closed-market error", () => {
  assert.throws(
    () => assertPaperExchangeOpen("NFO", new Date("2026-11-12T16:00:00+05:30")),
    (error) => error.code === "MARKET_SESSION_CLOSED" && error.httpStatus === 423,
  );
});

test("global status reports whether any supported exchange is currently open", () => {
  const status = getMarketSessionStatus(new Date("2026-11-12T20:00:00+05:30"));
  assert.equal(status.canEnablePaper, true);
  assert.ok(status.openExchanges.includes("MCX"));
});

test("unknown calendar years fail closed instead of assuming weekdays are trading days", () => {
  const futureWeekday = new Date("2027-01-04T10:00:00+05:30");
  assert.equal(getExchangeSessionStatus("NSE", futureWeekday).isOpen, false);
  assert.equal(getExchangeSessionStatus("MCX", futureWeekday).isOpen, false);
  assert.match(getExchangeSessionStatus("NSE", futureWeekday).reason, /No verified holiday calendar/);
});
