// File : server/__id__/symbolMaster.js
// AJ_BROKER_ORCHESTRATOR:__id__  (generated from scripts/broker-orchestrator/templates/server/symbolMaster.js)
//
// Instrument master: https://images.dhan.co/api-data/api-scrip-master-detailed.csv (public, no token).
//
// Platform exchange codes used by every __label__ module (identity is `${exchange}_${securityId}`):
//   NSE  -> NSE_EQ     BSE  -> BSE_EQ     NFO -> NSE_FNO    BFO -> BSE_FNO    MCX -> MCX_COMM
//   NSEIDX / BSEIDX -> IDX_I   (index values; separate codes because Dhan security IDs are only
//                               unique INSIDE a segment, e.g. NIFTY 50 = IDX_I/13 vs an NSE equity id 13)
import axios from "axios";
import {
    replaceContracts, getAllContracts, getContractCount,
    get__Pascal__ContractDatabaseStatus, __id__ContractDatabasePath
} from "./__Pascal__ContractDatabase.js";
import { scheduleDailyAt0830IST } from "../utils/dailyIstScheduler.js";

export const MASTER_URL = process.env.__UPPER___INSTRUMENT_MASTER_URL || "https://images.dhan.co/api-data/api-scrip-master-detailed.csv";
const REFRESH_INTERVAL_MS = 24 * 60 * 60 * 1000;
export const SEGMENT_BY_EXCHANGE = Object.freeze({
    NSE: "NSE_EQ", BSE: "BSE_EQ", NFO: "NSE_FNO", BFO: "BSE_FNO", MCX: "MCX_COMM", NSEIDX: "IDX_I", BSEIDX: "IDX_I"
});
export const SEGMENT_CODE = Object.freeze({ IDX_I: 0, NSE_EQ: 1, NSE_FNO: 2, BSE_EQ: 4, MCX_COMM: 5, BSE_FNO: 8 });
const MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];

let contracts = [];
let byKey = new Map();          // "NSE_1333" -> contract
let bySymbol = new Map();       // "RELIANCE|NSE" -> contract (equity / index / future first)
let loaded = false;
let lastRefresh = null;
let refreshTimer = null;

const clean = (v) => String(v ?? "").trim().toUpperCase();

function exchangeFor(row) {
    const exch = clean(row.EXCH_ID ?? row.SEM_EXM_EXCH_ID);
    const seg = clean(row.SEGMENT ?? row.SEM_SEGMENT);
    const instrument = clean(row.INSTRUMENT ?? row.SEM_INSTRUMENT_NAME);
    if (instrument === "INDEX" || seg === "I") return exch === "BSE" ? "BSEIDX" : exch === "NSE" ? "NSEIDX" : "";
    if (exch === "NSE") return seg === "D" ? "NFO" : seg === "E" ? "NSE" : "";
    if (exch === "BSE") return seg === "D" ? "BFO" : seg === "E" ? "BSE" : "";
    if (exch === "MCX") return "MCX";
    return "";
}
function isoDate(value) {
    const m = String(value ?? "").trim().match(/^(\d{4})-(\d{2})-(\d{2})/) || String(value ?? "").trim().match(/^(\d{2})\/(\d{2})\/(\d{4})/);
    if (!m) return "";
    return m[1].length === 4 ? `${m[1]}-${m[2]}-${m[3]}` : `${m[3]}-${m[2]}-${m[1]}`;
}
function expiryCodeOf(iso) {
    const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    return m ? `${m[3]} ${MONTHS[Number(m[2]) - 1]} ${m[1]}` : "";
}
function num(v) { const n = Number(String(v ?? "").replace(/,/g, "")); return Number.isFinite(n) ? n : undefined; }

// Minimal RFC-4180 CSV parser (the master has quoted fields with commas).
function parseCsv(text) {
    const rows = []; let row = [], field = "", quoted = false;
    for (let i = 0; i < text.length; i++) {
        const c = text[i];
        if (quoted) {
            if (c === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else quoted = false; }
            else field += c;
        } else if (c === '"') quoted = true;
        else if (c === ",") { row.push(field); field = ""; }
        else if (c === "\n") { row.push(field); field = ""; if (row.length > 1 || row[0] !== "") rows.push(row); row = []; }
        else if (c !== "\r") field += c;
    }
    if (field !== "" || row.length) { row.push(field); rows.push(row); }
    return rows;
}

export function parseMaster(csvText) {
    const rows = parseCsv(csvText);
    if (rows.length < 2) throw new Error("[__UPPER__ SYMBOLS] Instrument master is empty.");
    const header = rows[0].map((h) => h.trim());
    const idx = Object.fromEntries(header.map((h, i) => [h, i]));
    const get = (r, ...names) => { for (const n of names) if (idx[n] !== undefined) return r[idx[n]]; return ""; };
    if (idx.SECURITY_ID === undefined && idx.SEM_SMST_SECURITY_ID === undefined) {
        throw new Error(`[__UPPER__ SYMBOLS] Instrument master has no security id column. Headers: ${header.slice(0, 12).join(",")}`);
    }
    const out = [];
    for (let i = 1; i < rows.length; i++) {
        const r = rows[i];
        const row = Object.fromEntries(header.map((h, j) => [h, r[j]]));
        const exchange = exchangeFor(row);
        const securityId = String(get(r, "SECURITY_ID", "SEM_SMST_SECURITY_ID")).trim();
        if (!exchange || !securityId) continue;
        const instrumentName = clean(get(r, "INSTRUMENT", "SEM_INSTRUMENT_NAME"));
        const optionType = clean(get(r, "OPTION_TYPE", "SEM_OPTION_TYPE"));
        const expiry = isoDate(get(r, "SM_EXPIRY_DATE", "SEM_EXPIRY_DATE"));
        const symbolName = String(get(r, "SYMBOL_NAME", "SM_SYMBOL_NAME")).trim();
        const underlyingSymbol = String(get(r, "UNDERLYING_SYMBOL")).trim();
        const display = String(get(r, "DISPLAY_NAME", "SEM_CUSTOM_SYMBOL")).trim();
        const tradingSymbol = String(get(r, "TRADING_SYMBOL", "SEM_TRADING_SYMBOL")).trim() || symbolName || display;
        out.push({
            exchange, securityId, segment: SEGMENT_BY_EXCHANGE[exchange],
            tradingSymbol, customSymbol: display, symbolName, instrumentName,
            instrumentType: instrumentName,
            underlying: underlyingSymbol || (["OPTIDX", "OPTSTK", "OPTFUT", "FUTIDX", "FUTSTK", "FUTCOM"].includes(instrumentName) ? symbolName.split(/[\s-]/)[0] : ""),
            underlyingSecurityId: String(get(r, "UNDERLYING_SECURITY_ID")).trim() || undefined,
            expiryDate: expiry || undefined, expiryCode: expiry ? expiryCodeOf(expiry) : undefined,
            strike: optionType === "CE" || optionType === "PE" ? num(get(r, "STRIKE_PRICE", "SEM_STRIKE_PRICE")) : undefined,
            optionType: optionType === "CE" || optionType === "PE" ? optionType : undefined,
            lotSize: num(get(r, "LOT_SIZE", "SEM_LOT_UNITS")), tickSize: num(get(r, "TICK_SIZE", "SEM_TICK_SIZE")),
            series: String(get(r, "SERIES", "SEM_SERIES")).trim() || undefined,
            isin: String(get(r, "ISIN")).trim() || undefined,
            expiryFlag: String(get(r, "EXPIRY_FLAG", "SEM_EXPIRY_FLAG")).trim() || undefined,
        });
    }
    return out;
}

function index(list) {
    contracts = list; byKey = new Map(); bySymbol = new Map();
    for (const c of list) {
        byKey.set(`${c.exchange}_${c.securityId}`, c);
        if (c.optionType) continue;
        for (const name of [c.tradingSymbol, c.symbolName, c.customSymbol, c.underlying]) {
            const k = `${clean(name)}|${c.exchange}`;
            if (name && !bySymbol.has(k)) bySymbol.set(k, c);
        }
    }
    loaded = list.length > 0; lastRefresh = Date.now();
}

export async function downloadContractMaster(_scope) {
    const response = await axios.get(MASTER_URL, { responseType: "text", timeout: 120000, maxContentLength: 400 * 1024 * 1024, transformResponse: (d) => d });
    const parsed = parseMaster(String(response.data));
    if (parsed.length < 1000) throw new Error(`[__UPPER__ SYMBOLS] Master looks truncated (${parsed.length} rows); keeping existing data.`);
    replaceContracts(parsed);
    index(parsed);
    console.log(`[__UPPER__ SYMBOLS] Instrument master downloaded: ${parsed.length} contracts.`);
    return { loaded, count: contracts.length, lastRefresh };
}

export function loadContractMaster() {
    try {
        if (getContractCount() === 0) return false;
        index(getAllContracts());
        console.log(`[__UPPER__ SYMBOLS] Loaded ${contracts.length} contracts from SQLite.`);
        return true;
    } catch (error) {
        console.warn("[__UPPER__ SYMBOLS] SQLite master load failed:", error?.message ?? error);
        return false;
    }
}

export async function initialize__Pascal__Symbols(options = {}) {
    const { forceRefresh = false, downloadIfMissing = true, scope = null } = options;
    const localLoaded = loadContractMaster();
    if (forceRefresh || (!localLoaded && downloadIfMissing)) {
        try { await downloadContractMaster(scope); }
        catch (error) {
            if (localLoaded) console.warn("[__UPPER__ SYMBOLS] Refresh failed, using cache:", error?.message ?? error);
            else throw error;
        }
    }
    return { loaded, count: contracts.length, lastRefresh };
}

export function startSymbolRefresh(scope) {
    if (refreshTimer) return;
    refreshTimer = scheduleDailyAt0830IST(async () => { await downloadContractMaster(scope); });
    console.log("[__UPPER__ SYMBOLS] Daily refresh scheduled for 08:30 IST.");
}
export function stopSymbolRefresh() { if (refreshTimer) { refreshTimer(); refreshTimer = null; } }

export function extractUnderlying(c) {
    return clean(c?.underlying || c?.symbolName?.split(/[\s-]/)[0] || c?.tradingSymbol?.split(/[\s-]/)[0]);
}

function todayIst() {
    const p = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" })
        .formatToParts(new Date()).map((x) => [x.type, x.value]));
    return `${p.year}-${p.month}-${p.day}`;
}

/** Accepts 2026-09-29, 29SEP, 29SEP26, 29SEP2026, "29 SEP 2026". Returns a predicate over a contract. */
function expiryPredicate(wanted) {
    const w = clean(wanted).replace(/\s+/g, "");
    if (!w) return () => true;
    let m = w.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (m) return (c) => c.expiryDate === w;
    m = w.match(/^(\d{1,2})([A-Z]{3})(\d{2}|\d{4})?$/);
    if (!m) return () => false;
    const mm = String(MONTHS.indexOf(m[2]) + 1).padStart(2, "0"), dd = m[1].padStart(2, "0");
    if (mm === "00") return () => false;
    if (m[3]) { const iso = `${m[3].length === 2 ? "20" + m[3] : m[3]}-${mm}-${dd}`; return (c) => c.expiryDate === iso; }
    const today = todayIst();
    return (c) => c.expiryDate && c.expiryDate.slice(5) === `${mm}-${dd}` && c.expiryDate >= today;
}

export function search__Pascal__Options(options = {}) {
    const { underlying = "", expiry = "", strike, optionType = "", exchange = "", limit = 100, spot } = options;
    const wantedUnderlying = clean(underlying), wantedExchange = clean(exchange), wantedType = clean(optionType);
    const wantedStrike = strike !== undefined && strike !== null && strike !== "" ? Number(strike) : undefined;
    const max = Math.min(Math.max(Number(limit) || 100, 1), 500);
    const matchExpiry = expiryPredicate(expiry), today = todayIst();
    let rows = contracts.filter((c) => c.optionType && (!wantedType || c.optionType === wantedType)
        && (!wantedExchange || c.exchange === wantedExchange)
        && (!wantedUnderlying || extractUnderlying(c) === wantedUnderlying || clean(c.symbolName).startsWith(`${wantedUnderlying} `))
        && (wantedStrike === undefined || Number(c.strike) === wantedStrike)
        && (!c.expiryDate || c.expiryDate >= today) && matchExpiry(c));
    const spotN = Number(spot);
    rows.sort((a, b) => (a.expiryDate ?? "").localeCompare(b.expiryDate ?? "")
        || (Number.isFinite(spotN) && spotN > 0 ? Math.abs(a.strike - spotN) - Math.abs(b.strike - spotN) : a.strike - b.strike));
    return rows.slice(0, max);
}

export function search__Pascal__Strike(strike, underlying = "", limit = 100) {
    return search__Pascal__Options({ strike, underlying, limit });
}

export function get__Pascal__ContractBySymbol(symbol, exchange = "") {
    const raw = String(symbol ?? "").trim();
    if (!raw) return null;
    const direct = byKey.get(clean(raw)); if (direct) return direct;
    const ex = clean(exchange);
    const name = clean(raw);
    const order = ex ? [ex] : ["NSEIDX", "NSE", "BSEIDX", "BSE", "MCX"];
    for (const e of order) { const hit = bySymbol.get(`${name}|${e}`); if (hit) return hit; }
    // index aliases used by the charts
    const alias = { "NIFTY 50": "NIFTY", NIFTY50: "NIFTY", "NIFTY BANK": "BANKNIFTY", BANKNIFTY: "BANKNIFTY", "BSE SENSEX": "SENSEX" }[name];
    if (alias) for (const e of order) { const hit = bySymbol.get(`${alias}|${e}`); if (hit) return hit; }
    return null;
}

export function resolve__Pascal__SecurityId(exchange, symbol) {
    return get__Pascal__ContractBySymbol(symbol, exchange)?.securityId ?? null;
}

export function search__Pascal__Symbols(query = "", limit = 50) {
    const q = clean(query); if (!q) return [];
    const max = Math.min(Math.max(Number(limit) || 50, 1), 200);
    const hits = [];
    for (const c of contracts) {
        if (c.optionType || ["FUTIDX", "FUTSTK", "FUTCOM", "OPTFUT"].includes(c.instrumentName)) continue;
        const names = [c.tradingSymbol, c.symbolName, c.customSymbol, c.underlying].map(clean);
        const exact = names.includes(q), starts = names.some((n) => n.startsWith(q)), has = names.some((n) => n.includes(q));
        if (!has) continue;
        hits.push({ c, score: (exact ? 0 : starts ? 1 : 2) * 10 + (c.exchange === "NSEIDX" || c.exchange === "BSEIDX" ? 0 : c.exchange === "NSE" ? 1 : 2) });
        if (hits.length > 4000) break;
    }
    hits.sort((a, b) => a.score - b.score || a.c.tradingSymbol.length - b.c.tradingSymbol.length);
    return hits.slice(0, max).map((h) => h.c);
}

export function search__Pascal__SymbolsForUI(query = "", limit = 50) {
    return search__Pascal__Symbols(query, limit).map((c) => ({
        symbol: `${c.exchange}_${c.securityId}`, nativeSymbol: `${c.exchange}_${c.securityId}`,
        brokerNativeId: c.securityId, instrumentId: c.securityId, securityId: c.securityId,
        exchange: c.exchange, tradingSymbol: c.tradingSymbol, name: c.symbolName || c.customSymbol || c.tradingSymbol,
        displayName: c.customSymbol || c.symbolName || c.tradingSymbol, instrumentType: c.instrumentType,
        type: c.exchange.endsWith("IDX") ? "INDEX" : "EQUITY", lotSize: c.lotSize, tickSize: c.tickSize,
    }));
}

export function get__Pascal__SymbolStatus() {
    return {
        loaded, count: contracts.length, lastRefresh: lastRefresh ? new Date(lastRefresh).toISOString() : null,
        databaseFile: __id__ContractDatabasePath(), refreshIntervalMs: REFRESH_INTERVAL_MS,
        exchangeCounts: contracts.reduce((acc, c) => { const e = clean(c.exchange) || "UNKNOWN"; acc[e] = (acc[e] || 0) + 1; return acc; }, {}),
        mcxCrudeOilOptionCount: contracts.filter((c) => c.exchange === "MCX" && extractUnderlying(c) === "CRUDEOIL" && c.optionType).length,
        sourceUrl: MASTER_URL, database: get__Pascal__ContractDatabaseStatus(),
    };
}
export function getAll__Pascal__Symbols() { return [...contracts]; }
export function __id__SymbolCount() { return contracts.length; }

export default {
    initialize__Pascal__Symbols, downloadContractMaster, loadContractMaster, startSymbolRefresh, stopSymbolRefresh,
    search__Pascal__Symbols, search__Pascal__SymbolsForUI, search__Pascal__Options, search__Pascal__Strike,
    get__Pascal__ContractBySymbol, resolve__Pascal__SecurityId, getAll__Pascal__Symbols, __id__SymbolCount, get__Pascal__SymbolStatus,
};
