//======================================================
// src/core/MarketCalendar.ts
// MARKET-AWARE SESSIONS for the chart countdown / live status.
//
//   NSE / BSE       Mon-Fri 09:15-15:30 IST (pre-open 09:00-09:15)
//   NSE currency    Mon-Fri 09:00-17:00 IST
//   MCX             Mon-Fri 09:00-17:00 + 17:00-23:30 IST
//                   (evening closes 23:55 while US DST is off)
//   Crypto          24x7
//   Forex           Sun 17:00 ET -> Fri 17:00 ET
//   Gold / Crude    Sun 18:00 ET -> Fri 17:00 ET, daily break 17:00-18:00 ET
//   US equities     Mon-Fri 09:30-16:00 ET
//   Unknown         never gated (always running)
//
// Holiday data lives in src/config/MarketHolidays.ts
//======================================================

import {
    NSE_HOLIDAYS,
    MCX_HOLIDAYS,
    US_HOLIDAYS,
    EXTRA_NSE_SYMBOLS,
    MARKET_OVERRIDES
} from "../config/MarketHolidays.ts";

export type MarketKind =
    | "CRYPTO"
    | "NSE"
    | "NSE_CDS"
    | "MCX"
    | "FOREX"
    | "GLOBAL_COMMODITY"
    | "US"
    | "UNKNOWN";

export interface MarketState {
    market: MarketKind;
    open: boolean;
    label: string; // "" when open, else CLOSED / HOLIDAY / PRE-OPEN / BREAK
}

//------------------------------------------------------
// TUNABLES (minutes after midnight, local exchange time)
//------------------------------------------------------

const NSE_PRE_OPEN = 9 * 60;
const NSE_OPEN = 9 * 60 + 15;
const NSE_CLOSE = 15 * 60 + 30;

const CDS_OPEN = 9 * 60;
const CDS_CLOSE = 17 * 60;

const MCX_OPEN = 9 * 60;
const MCX_SPLIT = 17 * 60;
const MCX_CLOSE_US_DST = 23 * 60 + 30;
const MCX_CLOSE_US_STD = 23 * 60 + 55;

const US_OPEN = 9 * 60 + 30;
const US_CLOSE = 16 * 60;

const NY_ROLLOVER = 17 * 60;
const NY_COMMODITY_REOPEN = 18 * 60;

const NSE_SET = new Set(NSE_HOLIDAYS);
const US_SET = new Set(US_HOLIDAYS);

//------------------------------------------------------
// CLOCK HELPERS
//------------------------------------------------------

interface Clock {
    dow: number;
    minutes: number;
    date: string;
}

function istClock(ms: number): Clock {
    const d = new Date(ms + 330 * 60000);
    return {
        dow: d.getUTCDay(),
        minutes: d.getUTCHours() * 60 + d.getUTCMinutes(),
        date: d.toISOString().slice(0, 10)
    };
}

const NY_FORMAT = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    hour12: false,
    weekday: "short",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    timeZoneName: "short"
});

const DOW: Record<string, number> = {
    Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6
};

function nyClock(ms: number): Clock & { dst: boolean } {
    const p: Record<string, string> = {};
    for (const part of NY_FORMAT.formatToParts(new Date(ms))) {
        p[part.type] = part.value;
    }
    const hour = Number(p.hour) % 24;
    return {
        dow: DOW[p.weekday] ?? 0,
        minutes: hour * 60 + Number(p.minute),
        date: `${p.year}-${p.month}-${p.day}`,
        dst: p.timeZoneName === "EDT"
    };
}

//------------------------------------------------------
// SYMBOL -> MARKET
//------------------------------------------------------

const CRYPTO_TOKEN =
    /^(BTC|ETH|SOL|XRP|DOGE|BNB|ADA|LTC|AVAX|DOT|LINK|TRX|SHIB|MATIC|POL|PEPE|SUI|TON|NEAR|ATOM|UNI|APT|ARB|OP|BCH|ETC|XLM|FIL|HBAR|INJ|WIF|BONK)(USD|USDT|USDC|PERP)?$/;

const CRYPTO_WORD =
    /BITCOIN|ETHEREUM|SOLANA|RIPPLE|DOGECOIN|CARDANO|USDT$|USDC$|PERP$/;

const MCX_TOKEN =
    /^(GOLDGUINEA|GOLDPETAL|GOLDTEN|GOLDM|GOLD|SILVERMIC|SILVERM|SILVER|CRUDEOILM|CRUDEOIL|NATGASMINI|NATURALGAS|COPPER|ZINCMINI|ZINC|ALUMINIUM|ALUMINI|LEADMINI|LEAD|NICKEL|MENTHAOIL|COTTON|CPO)(?![A-Z])/;

const GLOBAL_COMMODITY =
    /^(XAU|XAG|XPT|XPD)(USD|USDT)?$|^(USOIL|UKOIL|WTI|BRENT|BRENTOIL|NATGAS|WTICOUSD|BCOUSD)$/;

const GLOBAL_FUTURES = /^(CL|GC|SI|NG|HG)=F$/;

const CURRENCIES = new Set([
    "USD", "EUR", "GBP", "JPY", "CHF", "AUD", "NZD", "CAD",
    "SGD", "HKD", "CNH", "ZAR", "MXN", "NOK", "SEK", "TRY"
]);

const NSE_INDEX =
    /^(NIFTY|BANKNIFTY|FINNIFTY|MIDCPNIFTY|NIFTYNXT50|NIFTY50|NIFTYBANK|SENSEX|BANKEX|INDIAVIX|CNXNIFTY)/;

const NSE_COMMON = new Set([
    "RELIANCE", "TCS", "INFY", "HDFCBANK", "ICICIBANK", "SBIN", "AXISBANK",
    "KOTAKBANK", "ITC", "LT", "HINDUNILVR", "BHARTIARTL", "BAJFINANCE",
    "MARUTI", "SUNPHARMA", "TITAN", "ASIANPAINT", "NTPC", "ONGC", "POWERGRID",
    "TATAMOTORS", "TATASTEEL", "WIPRO", "HCLTECH", "ADANIENT", "ADANIPORTS",
    "COALINDIA", "JSWSTEEL", "ULTRACEMCO", "NESTLEIND", "TECHM", "INDUSINDBK",
    "BAJAJFINSV", "GRASIM", "HINDALCO", "DRREDDY", "CIPLA", "EICHERMOT",
    "HEROMOTOCO", "BPCL", "APOLLOHOSP", "DIVISLAB", "BRITANNIA", "SBILIFE",
    "HDFCLIFE", "TATACONSUM", "IRCTC", "ZOMATO", "PAYTM", "YESBANK", "IDEA",
    "VEDL", "SAIL", "PNB", "BANKBARODA", "TATAPOWER", "DLF", "HAL", "BEL",
    "IOC", "GAIL"
]);

const US_SYMBOLS = new Set([
    "^GSPC", "^IXIC", "^DJI", "SPX", "NDX", "SPY", "QQQ", "DIA",
    "AAPL", "MSFT", "NVDA", "TSLA", "AMZN", "GOOGL", "GOOG", "META"
]);

export function classifyMarket(
    symbol: string | null | undefined
): MarketKind {

    const s = String(symbol ?? "").toUpperCase().trim();
    if (!s) { return "UNKNOWN"; }

    // user override first
    const bare = s.replace(/^[A-Z]+:/, "");
    const forced = MARKET_OVERRIDES[s] ?? MARKET_OVERRIDES[bare];
    if (forced) { return forced as MarketKind; }

    // exchange prefixes
    if (/^(NSE|BSE|NFO|BFO):/.test(s)) { return "NSE"; }
    if (/^MCX:/.test(s)) { return "MCX"; }
    if (/^(NASDAQ|NYSE|AMEX):/.test(s)) { return "US"; }
    if (/^(BINANCE|DELTA|BYBIT|COINBASE|KRAKEN):/.test(s)) { return "CRYPTO"; }

    // broker instrument keys (INDstocks): "NSE_40000001", "BSE_40000006", "NFO_123456", "MCX_...", "CDS_..."
    if (/^(NSE|BSE|NFO|BFO)_\d+$/.test(s)) { return "NSE"; }
    if (/^MCX_\d+$/.test(s)) { return "MCX"; }
    if (/^CDS_\d+$/.test(s)) { return "NSE_CDS"; }

    const t = bare.replace(/[^A-Z0-9]/g, "");

    if (CRYPTO_TOKEN.test(t) || CRYPTO_WORD.test(t)) { return "CRYPTO"; }

    if (GLOBAL_COMMODITY.test(t) || GLOBAL_FUTURES.test(bare)) {
        return "GLOBAL_COMMODITY";
    }

    if (MCX_TOKEN.test(t)) { return "MCX"; }

    if (/^(USDINR|EURINR|GBPINR|JPYINR)/.test(t)) { return "NSE_CDS"; }

    if (t.length === 6) {
        const a = t.slice(0, 3);
        const b = t.slice(3);
        if (CURRENCIES.has(a) && CURRENCIES.has(b)) { return "FOREX"; }
    }

    if (
        NSE_INDEX.test(t) ||
        /^\^(NSEI|NSEBANK|BSESN|INDIAVIX)$/.test(s) ||
        /-EQ$|\.NS$|\.BO$/.test(s) ||
        /\d(CE|PE)$/.test(t) ||
        NSE_COMMON.has(t) ||
        EXTRA_NSE_SYMBOLS.includes(t)
    ) {
        return "NSE";
    }

    if (US_SYMBOLS.has(s) || US_SYMBOLS.has(t)) { return "US"; }

    return "UNKNOWN";
}

//------------------------------------------------------
// SESSION RULES
//------------------------------------------------------

const OPEN: Omit<MarketState, "market"> = { open: true, label: "" };
const CLOSED: Omit<MarketState, "market"> = { open: false, label: "CLOSED" };

function nseState(ms: number): Omit<MarketState, "market"> {
    const c = istClock(ms);
    const weekday = c.dow >= 1 && c.dow <= 5;
    if (!weekday) { return CLOSED; }
    if (NSE_SET.has(c.date)) { return { open: false, label: "HOLIDAY" }; }
    if (c.minutes >= NSE_OPEN && c.minutes < NSE_CLOSE) { return OPEN; }
    if (c.minutes >= NSE_PRE_OPEN && c.minutes < NSE_OPEN) {
        return { open: false, label: "PRE-OPEN" };
    }
    return CLOSED;
}

function cdsState(ms: number): Omit<MarketState, "market"> {
    const c = istClock(ms);
    if (c.dow < 1 || c.dow > 5) { return CLOSED; }
    if (NSE_SET.has(c.date)) { return { open: false, label: "HOLIDAY" }; }
    return c.minutes >= CDS_OPEN && c.minutes < CDS_CLOSE ? OPEN : CLOSED;
}

function mcxState(ms: number): Omit<MarketState, "market"> {
    const c = istClock(ms);
    if (c.dow < 1 || c.dow > 5) { return CLOSED; }

    const holiday = MCX_HOLIDAYS[c.date];
    const close = nyClock(ms).dst ? MCX_CLOSE_US_DST : MCX_CLOSE_US_STD;

    if (c.minutes >= MCX_OPEN && c.minutes < MCX_SPLIT) {
        return holiday === "FULL" || holiday === "MORNING"
            ? { open: false, label: "HOLIDAY" }
            : OPEN;
    }

    if (c.minutes >= MCX_SPLIT && c.minutes < close) {
        return holiday === "FULL" || holiday === "EVENING"
            ? { open: false, label: "HOLIDAY" }
            : OPEN;
    }

    return CLOSED;
}

function forexState(ms: number): Omit<MarketState, "market"> {
    const c = nyClock(ms);
    if (c.dow === 6) { return CLOSED; }
    if (c.dow === 5 && c.minutes >= NY_ROLLOVER) { return CLOSED; }
    if (c.dow === 0 && c.minutes < NY_ROLLOVER) { return CLOSED; }
    return OPEN;
}

function commodityState(ms: number): Omit<MarketState, "market"> {
    const c = nyClock(ms);
    if (c.dow === 6) { return CLOSED; }
    if (c.dow === 5 && c.minutes >= NY_ROLLOVER) { return CLOSED; }
    if (c.dow === 0 && c.minutes < NY_COMMODITY_REOPEN) { return CLOSED; }
    if (
        c.dow >= 1 && c.dow <= 4 &&
        c.minutes >= NY_ROLLOVER && c.minutes < NY_COMMODITY_REOPEN
    ) {
        return { open: false, label: "BREAK" };
    }
    return OPEN;
}

function usState(ms: number): Omit<MarketState, "market"> {
    const c = nyClock(ms);
    if (c.dow < 1 || c.dow > 5) { return CLOSED; }
    if (US_SET.has(c.date)) { return { open: false, label: "HOLIDAY" }; }
    return c.minutes >= US_OPEN && c.minutes < US_CLOSE ? OPEN : CLOSED;
}

//------------------------------------------------------
// PUBLIC
//------------------------------------------------------

export function getMarketState(
    symbol: string | null | undefined,
    nowMs: number = Date.now()
): MarketState {

    const market = classifyMarket(symbol);

    switch (market) {
        case "NSE": return { market, ...nseState(nowMs) };
        case "NSE_CDS": return { market, ...cdsState(nowMs) };
        case "MCX": return { market, ...mcxState(nowMs) };
        case "FOREX": return { market, ...forexState(nowMs) };
        case "GLOBAL_COMMODITY": return { market, ...commodityState(nowMs) };
        case "US": return { market, ...usState(nowMs) };
        default: return { market, ...OPEN };
    }
}

//------------------------------------------------------
// CANONICAL / EXCHANGE-AWARE GATE (works for every broker)
//
// Input is the chart's canonical identity - the friendly name (runtimeSymbol)
// plus the exchange reported by the symbol search - NOT the broker's raw key.
// Broker instrument keys (NSE_40000001, NFO_123456, MCX_..., CDS_...) are
// resolved through their exchange prefix. Explicit MARKET_OVERRIDES still win.
//------------------------------------------------------

export function marketFromExchange(
    exchange: string | null | undefined
): MarketKind | null {

    const e = String(exchange ?? "").toUpperCase().replace(/[^A-Z]/g, "");
    if (!e) { return null; }

    if (/^(NSE|BSE|NFO|BFO|NSEEQ|BSEEQ|NSEFO|BSEFO|NSEFNO|BSEFNO|NSEINDEX|BSEINDEX)$/.test(e)) { return "NSE"; }
    if (/^MCX/.test(e)) { return "MCX"; }
    if (/^(CDS|BCD|NSECDS|BSECDS|NSECD)$/.test(e)) { return "NSE_CDS"; }
    if (/^(CRYPTO|BINANCE|DELTA|BYBIT|COINBASE|KRAKEN)$/.test(e)) { return "CRYPTO"; }
    if (/^(FOREX|FX)$/.test(e)) { return "FOREX"; }
    if (/^(COMEX|NYMEX|CBOT)$/.test(e)) { return "GLOBAL_COMMODITY"; }
    if (/^(NASDAQ|NYSE|AMEX|US)$/.test(e)) { return "US"; }

    return null;
}

function marketFromBrokerKey(
    symbol: string | null | undefined
): MarketKind | null {

    const m = String(symbol ?? "").toUpperCase().trim().match(/^([A-Z]+)_\d+$/);
    return m ? marketFromExchange(m[1]) : null;
}

export function classifyMarketFor(
    symbol: string | null | undefined,
    exchange?: string | null
): MarketKind {

    const byName = classifyMarket(symbol);

    const s = String(symbol ?? "").toUpperCase().trim();
    const bare = s.replace(/^[A-Z]+:/, "");
    if (MARKET_OVERRIDES[s] ?? MARKET_OVERRIDES[bare]) { return byName; }

    return marketFromExchange(exchange) ?? marketFromBrokerKey(s) ?? byName;
}

export function getMarketStateFor(
    symbol: string | null | undefined,
    exchange?: string | null,
    nowMs: number = Date.now()
): MarketState {

    const market = classifyMarketFor(symbol, exchange);

    switch (market) {
        case "NSE": return { market, ...nseState(nowMs) };
        case "NSE_CDS": return { market, ...cdsState(nowMs) };
        case "MCX": return { market, ...mcxState(nowMs) };
        case "FOREX": return { market, ...forexState(nowMs) };
        case "GLOBAL_COMMODITY": return { market, ...commodityState(nowMs) };
        case "US": return { market, ...usState(nowMs) };
        default: return { market, ...OPEN };
    }
}

export default getMarketStateFor;