//======================================================
// src/config/MarketHolidays.ts
// USER-EDITABLE market holiday / symbol-hint data.
// Dates are YYYY-MM-DD in the exchange's local calendar.
//
// Sources: NSE / MCX trading-holiday circulars for 2026
// (MCX circular MCX/TRD/636/2025). Re-check against
// nseindia.com and mcxindia.com before each new year.
//======================================================

//------------------------------------------------------
// NSE / BSE (equity, index, options) full-day holidays
// Weekend holidays are not listed (weekends are closed anyway).
// NOTE: Diwali Muhurat trading (Sun 2026-11-08) is a special
// short session - timings are announced by the exchange and
// it is NOT modelled; the chart will show CLOSED that day.
//------------------------------------------------------

export const NSE_HOLIDAYS: string[] = [
    "2026-01-15",
    "2026-01-26",
    "2026-03-03",
    "2026-03-26",
    "2026-03-31",
    "2026-04-03",
    "2026-04-14",
    "2026-05-01",
    "2026-05-28",
    "2026-06-26",
    "2026-09-14",
    "2026-10-02",
    "2026-10-20",
    "2026-11-10",
    "2026-11-24",
    "2026-12-25"
];

//------------------------------------------------------
// MCX (commodities) - sessions can close partially
//   FULL    = morning and evening closed
//   MORNING = morning closed, evening open
//   EVENING = morning open, evening closed
//------------------------------------------------------

export const MCX_HOLIDAYS: Record<string, "FULL" | "MORNING" | "EVENING"> = {
    "2026-01-01": "EVENING",
    "2026-01-26": "FULL",
    "2026-03-03": "MORNING",
    "2026-03-26": "MORNING",
    "2026-03-31": "MORNING",
    "2026-04-03": "FULL",
    "2026-04-14": "MORNING",
    "2026-05-01": "MORNING",
    "2026-05-28": "MORNING",
    "2026-06-26": "MORNING",
    "2026-09-14": "MORNING",
    "2026-10-02": "FULL",
    "2026-10-20": "MORNING",
    "2026-11-10": "MORNING",
    "2026-11-24": "MORNING",
    "2026-12-25": "FULL"
};

//------------------------------------------------------
// US equities (NYSE / Nasdaq) full-day holidays
//------------------------------------------------------

export const US_HOLIDAYS: string[] = [
    "2026-01-01",
    "2026-01-19",
    "2026-02-16",
    "2026-04-03",
    "2026-05-25",
    "2026-06-19",
    "2026-07-03",
    "2026-09-07",
    "2026-11-26",
    "2026-12-25"
];

//------------------------------------------------------
// SYMBOL HINTS
//------------------------------------------------------

// Plain NSE stock tickers that cannot be recognised by shape.
// Add your own here (upper case, no spaces).
export const EXTRA_NSE_SYMBOLS: string[] = [];

// Force a symbol into a market, e.g. { XAUUSD: "CRYPTO" } to
// keep it running 24x7. Values: CRYPTO | NSE | NSE_CDS | MCX |
// FOREX | GLOBAL_COMMODITY | US | UNKNOWN (UNKNOWN = never gated)
export const MARKET_OVERRIDES: Record<string, string> = {};