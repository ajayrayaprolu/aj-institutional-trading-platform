//======================================================
// server/indstocks/symbolMaster.js
//=====================================================
// IndStocks Contract Master / Symbol Catalog
//======================================================

import axios from "axios";
import { getAccessToken } from "./token.js";
import {
    replaceContracts,
    getAllContracts,
    getIndstocksContractDatabaseStatus,
    indstocksContractDatabasePath
} from "./IndstocksContractDatabase.js";
import { scheduleDailyAt0830IST } from "../utils/dailyIstScheduler.js";

const INDSTOCKS_BASE =
    "https://api.indstocks.com";

const REFRESH_INTERVAL_MS =
    Number(process.env.INDSTOCKS_SYMBOL_REFRESH_MS ?? 30 * 60 * 1000);

//======================================================
// STATE
//======================================================

let contracts = [];
let loaded = false;
let lastRefresh = 0;
let refreshTimer = null;

const symbolIndex = new Map();
const securityIdIndex = new Map();
const optionIndex = new Map();

//======================================================
// HELPERS
//======================================================

function clean(value) {
    return String(value ?? "").trim().toUpperCase();
}

function num(value) {
    if (value === undefined || value === null || value === "") return undefined;
    const n = Number(value);
    return Number.isFinite(n) ? n : undefined;
}

// Parse the provider's explicit expiry fields without guessing a year from
// yearless option labels. IndStocks master dates are normally MM/DD/YYYY.
function indstocksExpiryTime(contract) {
    const values = [contract?.expiryDate, contract?.expiryCode, contract?.tradingSymbol, contract?.customSymbol]
        .filter(Boolean).map(value => String(value).trim().toUpperCase());

    for (const value of values) {
        let match = value.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
        if (match) return Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));

        match = value.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
        if (match) {
            const first = Number(match[1]);
            const second = Number(match[2]);
            const month = first > 12 ? second : first;
            const day = first > 12 ? first : second;
            if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
                return Date.UTC(Number(match[3]), month - 1, day);
            }
        }

        match = value.match(/^(\d{1,2})\s*[- ]?\s*(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)\s*[- ]?\s*(\d{2}|\d{4})/);
        if (match) {
            const months = ["JAN","FEB","MAR","APR","MAY","JUN","JUL","AUG","SEP","OCT","NOV","DEC"];
            let year = Number(match[3]);
            if (year < 100) year += 2000;
            return Date.UTC(year, months.indexOf(match[2]), Number(match[1]));
        }
        const parsed = Date.parse(value);
        if (Number.isFinite(parsed) && /\d{4}/.test(value)) return parsed;
    }
    return Number.MAX_SAFE_INTEGER;
}

function indiaTodayUtc() {
    const parts = new Intl.DateTimeFormat("en-CA", {
        timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit"
    }).formatToParts(new Date());
    const part = type => parts.find(item => item.type === type)?.value;
    return Date.UTC(Number(part("year")), Number(part("month")) - 1, Number(part("day")));
}

//======================================================
// CSV PARSER (simple, no embedded-comma fields expected)
//======================================================

function parseCsv(text) {
    const lines = text.split(/\r?\n/).filter(l => l.trim().length > 0);
    if (lines.length === 0) {
        return [];
    }

    const headers = lines[0].split(",").map(h => h.trim());
    const rows = [];
    for (let i = 1; i < lines.length; i++) {
        const cols = lines[i].split(",");
        const row = {};
        headers.forEach((h, idx) => {
            row[h] = cols[idx] !== undefined ? cols[idx].trim() : "";
        });
        rows.push(row);
    }
    return rows;
}

//======================================================
// UNDERLYING EXTRACTION
//
// TRADING_SYMBOL is cleanly delimited by "-":
//   MIDCPNIFTY-Sep2026-13275-PE  -> "MIDCPNIFTY"
//   BANDHANBNK-Oct2026-225-CE    -> "BANDHANBNK"
// No regex/digit-boundary guessing needed, unlike AliceBlue.
//======================================================

function extractUnderlying(contract) {

    const ts = clean(contract.tradingSymbol);

    if (ts.includes("-")) {
        return ts.split("-")[0];
    }

    const cs = clean(contract.customSymbol);

    if (cs.includes(" ")) {
        return cs.split(" ")[0];
    }

    return clean(contract.symbolName) || ts || cs;
}

//======================================================
// NORMALIZATION - FNO / EQUITY ROWS (full column set)
//======================================================

function normalizeFullRow(row, exchangeFallback) {

    const exchange =
        clean(row.EXCH) || exchangeFallback;

    const securityId =
        String(row.SECURITY_ID ?? "").trim();

    if (!exchange || !securityId) {
        return null;
    }

    return {

        exchange,
        securityId,

        segment: clean(row.SEGMENT),

        tradingSymbol: clean(row.TRADING_SYMBOL),
        customSymbol: row.CUSTOM_SYMBOL ?? "",
        symbolName: row.SYMBOL_NAME ?? "",
        instrumentName: clean(row.INSTRUMENT_NAME),

        expiryDate: row.EXPIRY_DATE || null,
        expiryCode: row.EXPIRY_CODE || null,

        strike: num(row.STRIKE_PRICE),
        optionType: clean(row.OPTION_TYPE),

        lotSize: num(row.LOT_UNITS),
        tickSize: num(row.TICK_SIZE),

        instrumentType: clean(row.SEM_EXCH_INSTRUMENT_TYPE),
        series: row.SERIES ?? "",

        raw: row

    };

}

//======================================================
// NORMALIZATION - INDEX ROWS (EXCH,SEGMENT,SECURITY_ID only,
// where SEGMENT is actually the index display name)
//======================================================

function normalizeIndexRow(row) {

    const exchange = clean(row.EXCH);
    const securityId = String(row.SECURITY_ID ?? "").trim();
    const name = clean(row.SEGMENT);

    if (!exchange || !securityId) {
        return null;
    }

    return {

        exchange,
        securityId,

        segment: "INDEX",

        tradingSymbol: name,
        customSymbol: name,
        symbolName: name,
        instrumentName: "INDEX",

        expiryDate: null,
        expiryCode: null,

        strike: undefined,
        optionType: "",

        lotSize: undefined,
        tickSize: undefined,

        instrumentType: "INDEX",
        series: "",

        raw: row

    };

}

//======================================================
// INDEX BUILD
//======================================================

function clearIndexes() {
    symbolIndex.clear();
    securityIdIndex.clear();
    optionIndex.clear();
}

function addToArrayMap(map, key, value) {
    if (!key) return;
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(value);
}

function buildIndexes() {

    clearIndexes();

    for (const c of contracts) {

        securityIdIndex.set(`${c.exchange}_${c.securityId}`, c);

        const names = [
            clean(c.tradingSymbol),
            clean(c.customSymbol),
            clean(c.symbolName)
        ].filter(Boolean);

        for (const name of names) {
            addToArrayMap(symbolIndex, name, c);
        }

        if (c.optionType === "CE" || c.optionType === "PE") {

            const underlying = extractUnderlying(c);

            const key = [
                c.exchange,
                underlying,
                c.expiryDate ?? "",
                c.strike ?? "",
                c.optionType
            ].join("|");

            addToArrayMap(optionIndex, key, c);

        }

    }

}

//======================================================
// DOWNLOAD CONTRACT MASTER
//======================================================

function requireIndstocksScope(scope) {
    const tenantId = String(scope?.tenantId ?? "").trim();
    const userId = String(scope?.userId ?? "").trim();
    const accountKey = String(scope?.accountKey ?? "primary").trim();
    if (!tenantId || !userId || !accountKey) {
        throw new Error("[INDSTOCKS SYMBOLS] tenantId, userId and accountKey are required for contract-master download.");
    }
    return { ...scope, tenantId, userId, accountKey };
}

export async function downloadContractMaster(scope) {

    const token = await getAccessToken(requireIndstocksScope(scope));

    console.log("[INDSTOCKS SYMBOLS] Downloading master contracts...");

    const allContracts = [];
    const failedSources = [];

    //--------------------------------------------------
    // FNO
    //--------------------------------------------------

    try {

        const res = await axios.get(
            `${INDSTOCKS_BASE}/market/instruments?source=fno`,
            { headers: { Authorization: token }, responseType: "text", timeout: 60000 }
        );

        const rows = parseCsv(res.data);

        for (const row of rows) {
            const c = normalizeFullRow(row, "NSE");
            if (c) allContracts.push(c);
        }

        console.log(`[INDSTOCKS SYMBOLS] fno: ${rows.length} rows`);

    } catch (error) {

        failedSources.push("fno");
        console.warn("[INDSTOCKS SYMBOLS] fno download failed:", error?.message ?? error);

    }

    //--------------------------------------------------
    // EQUITY
    //--------------------------------------------------

    try {

        const res = await axios.get(
            `${INDSTOCKS_BASE}/market/instruments?source=equity`,
            { headers: { Authorization: token }, responseType: "text", timeout: 60000 }
        );

        const rows = parseCsv(res.data);

        for (const row of rows) {
            const c = normalizeFullRow(row, "NSE");
            if (c) allContracts.push(c);
        }

        console.log(`[INDSTOCKS SYMBOLS] equity: ${rows.length} rows`);

    } catch (error) {

        failedSources.push("equity");
        console.warn("[INDSTOCKS SYMBOLS] equity download failed:", error?.message ?? error);

    }

    //--------------------------------------------------
    // INDEX
    //--------------------------------------------------

    try {

        const res = await axios.get(
            `${INDSTOCKS_BASE}/market/instruments?source=index`,
            { headers: { Authorization: token }, responseType: "text", timeout: 60000 }
        );

        const rows = parseCsv(res.data);

        for (const row of rows) {
            const c = normalizeIndexRow(row);
            if (c) allContracts.push(c);
        }

        console.log(`[INDSTOCKS SYMBOLS] index: ${rows.length} rows`);

    } catch (error) {

        failedSources.push("index");
        console.warn("[INDSTOCKS SYMBOLS] index download failed:", error?.message ?? error);

    }

    //--------------------------------------------------
    // MCX COMMODITIES
    // Reuse the same authenticated, tenant/user/account-scoped
    // token acquired above. Never use a global or environment token.
    //--------------------------------------------------

    let mcxContractsAdded = 0;

    try {

        const res = await axios.get(
            `${INDSTOCKS_BASE}/market/instruments?source=mcx`,
            { headers: { Authorization: token }, responseType: "text", timeout: 60000 }
        );

        const rows = parseCsv(res.data);

        for (const row of rows) {
            const c = normalizeFullRow(row, "MCX");
            if (!c) continue;

            // The source itself is MCX; normalize the exchange explicitly
            // so rows with a blank/missing EXCH still classify correctly.
            c.exchange = "MCX";
            c.segment = c.segment || "MCX";
            allContracts.push(c);
            mcxContractsAdded++;
        }

        console.log(`[INDSTOCKS SYMBOLS] mcx: ${rows.length} rows (${mcxContractsAdded} valid contracts)`);

    } catch (error) {

        failedSources.push("mcx");
        console.warn("[INDSTOCKS SYMBOLS] mcx download failed; retaining cached MCX contracts:", error?.message ?? error);

    }

    // Do not erase previously indexed MCX instruments if the MCX endpoint
    // is temporarily unavailable or returns an empty/unusable response.
    if (mcxContractsAdded === 0) {
        const cachedMcxContracts = getAllContracts().filter(
            c => clean(c.exchange) === "MCX"
        );
        allContracts.push(...cachedMcxContracts);
        if (cachedMcxContracts.length) {
            console.log(`[INDSTOCKS SYMBOLS] Retained ${cachedMcxContracts.length} cached MCX contracts.`);
        }
    }

    if (failedSources.length > 0) {
        throw new Error(
            `[INDSTOCKS SYMBOLS] Contract-master refresh aborted; source download failed: ${failedSources.join(", ")}. Existing SQLite master was preserved.`
        );
    }

    if (allContracts.length === 0) {
        throw new Error("[INDSTOCKS SYMBOLS] No contracts downloaded from any source.");
    }

    const downloadedAt = new Date().toISOString();

    replaceContracts(allContracts, downloadedAt);

    contracts = getAllContracts();

    buildIndexes();

    loaded = true;
    lastRefresh = Date.now();

    console.log(`[INDSTOCKS SYMBOLS] Total contracts loaded: ${contracts.length}`);

    return { success: true, count: contracts.length };

}
//======================================================
// LOCAL CACHE
//======================================================

export function loadContractMaster() {

    try {

        const cached = getAllContracts();

        if (!Array.isArray(cached) || cached.length === 0) {
            return false;
        }

        contracts = cached;
        buildIndexes();
        loaded = true;

        const status =
            getIndstocksContractDatabaseStatus();

        lastRefresh =
            status?.lastRefresh
                ? Date.parse(status.lastRefresh) || 0
                : 0;

        console.log(
            `[INDSTOCKS SYMBOLS] Loaded ${contracts.length} contracts from SQLite.`
        );

        return true;

    } catch (error) {

        console.error(
            "[INDSTOCKS SYMBOLS] SQLite cache load failed:",
            error?.message ?? error
        );

        return false;

    }

}
//======================================================
// INITIALIZE
//======================================================

export async function initializeIndstocksSymbols(options = {}) {

    const { forceRefresh = false, downloadIfMissing = true, scope = null } = options;
    const localLoaded = loadContractMaster();

    if ((forceRefresh || (!localLoaded && downloadIfMissing)) && scope) {

        try {
            await downloadContractMaster(scope);
        } catch (error) {
            if (localLoaded) {
                console.warn("[INDSTOCKS SYMBOLS] Refresh failed, using cache.");
            } else {
                throw error;
            }
        }
    }

    return { loaded, count: contracts.length, lastRefresh };
}

export function startSymbolRefresh(scope) {
    const scoped = requireIndstocksScope(scope);
    if (refreshTimer) return;

    refreshTimer = scheduleDailyAt0830IST(async () => {
        await downloadContractMaster(scoped);
    });

    console.log("[INDSTOCKS SYMBOLS] Daily refresh scheduled for 08:30 IST.");
}

export function stopSymbolRefresh() {
    if (refreshTimer) {
        refreshTimer();
        refreshTimer = null;
    }
}

//======================================================
// SEARCH
//======================================================

export function searchIndstocksSymbols(query = "", limit = 50) {

    const text = clean(query);
    const max = Math.min(Math.max(Number(limit) || 50, 1), 500);

    if (!text) {
        return contracts.slice(0, max);
    }

    function matchRank(c) {

        const ts = clean(c.tradingSymbol);
        const cs = clean(c.customSymbol);
        const sn = clean(c.symbolName);

        if (c.instrumentType === "INDEX") {

            // Full-name match ("SENSEX") or the query matches one
            // whole word of a multi-word name ("NIFTY" inside
            // "NIFTY 50", "BANK" or "NIFTY" inside "BANK NIFTY").
            // Anything less strict (mid-word substrings) still
            // falls through to the generic buckets below.
            const words = ts.split(/\s+/);

            if (ts === text || sn === text || words.includes(text)) {
                return -2;
            }

            if (words.some(w => w.startsWith(text))) {
                return -1;
            }

        }

        if (ts === text || cs === text || sn === text) return 0;
        if (ts.startsWith(text) || cs.startsWith(text) || sn.startsWith(text)) return 1;
        return 2;

    }

    const results = contracts.filter(c => {
        // Options have their own broker-native search route. Mixing every
        // option contract into ordinary symbol search makes broad queries
        // such as "NIFTY" sort a huge derivative catalogue on every keypress.
        // Keep this route focused on indices/equities; exact strike searches
        // still use searchIndstocksStrike above.
        if (c.optionType === "CE" || c.optionType === "PE") return false;
        const ts = clean(c.tradingSymbol);
        const cs = clean(c.customSymbol);
        const sn = clean(c.symbolName);
        return ts.includes(text) || cs.includes(text) || sn.includes(text);
    });

    const sorted =
        results.sort((a, b) => {

            const rankDiff = matchRank(a) - matchRank(b);

            if (rankDiff !== 0) return rankDiff;

            const aLen = (a.tradingSymbol || a.customSymbol || "").length;
            const bLen = (b.tradingSymbol || b.customSymbol || "").length;

            return aLen - bLen;

        });

    // Indices are rare and always relevant when they match at all -
    // never let them get pushed out of the visible window by a
    // flood of unrelated option/equity matches for the same query.
    const indexMatches =
        sorted.filter(c => c.instrumentType === "INDEX");

    const nonIndexMatches =
        sorted.filter(c => c.instrumentType !== "INDEX");

    const today = indiaTodayUtc();
    const mcxUpcoming = nonIndexMatches
        .filter(c => clean(c.exchange) === "MCX")
        .map((contract, index) => ({ contract, index, expiryTime: indstocksExpiryTime(contract) }))
        .filter(item => item.expiryTime !== Number.MAX_SAFE_INTEGER && item.expiryTime >= today)
        .sort((a, b) => a.expiryTime - b.expiryTime || a.index - b.index)
        .map(item => item.contract);
    const nonMcxOrUndated = nonIndexMatches.filter(c =>
        clean(c.exchange) !== "MCX" || indstocksExpiryTime(c) === Number.MAX_SAFE_INTEGER
    );

    return [
        ...indexMatches,
        ...mcxUpcoming,
        ...nonMcxOrUndated
    ].slice(0, max);

}

export function searchIndstocksOptions(options = {}) {

    const {
        underlying = "",
        expiry = "",
        strike,
        optionType = "",
        exchange = "",
        limit = 100,
        spot
    } = options;

    const wantedUnderlying = clean(underlying);
    const wantedExchange = clean(exchange);
    const wantedOptionType = clean(optionType);
    const wantedStrike =
        strike !== undefined &&
        strike !== null &&
        strike !== ""
            ? Number(strike)
            : undefined;

    const wantedExpiry = clean(expiry);

    const max = Math.min(
        Math.max(Number(limit) || 100, 1),
        500
    );

function expiryMatches(contract) {

    if (!wantedExpiry) {
        return true;
    }

    const candidates = [
        contract.expiryDate,
        contract.expiryCode,
        contract.tradingSymbol,
        contract.customSymbol
    ]
        .filter(Boolean)
        .map(clean);

    if (candidates.includes(wantedExpiry)) {
        return true;
    }

    // Canonical forms: 29SEP and 15OCT26.
    // The year-qualified form must match the exact contract year.
    const compactMatch = wantedExpiry.match(
        /^(\d{1,2})([A-Z]{3})(\d{2}|\d{4})?$/
    );

    if (compactMatch) {

        const [, day, monthName, yearText] = compactMatch;

        const monthMap = {
            JAN: "01",
            FEB: "02",
            MAR: "03",
            APR: "04",
            MAY: "05",
            JUN: "06",
            JUL: "07",
            AUG: "08",
            SEP: "09",
            OCT: "10",
            NOV: "11",
            DEC: "12"
        };

        const month = monthMap[monthName];
        const paddedDay = day.padStart(2, "0");

        if (month) {

            if (yearText) {
                const year = yearText.length === 2 ? `20${yearText}` : yearText;
                const exactDate = `${month}/${paddedDay}/${year}`;
                const isoDate = `${year}-${month}-${paddedDay}`;
                const dayMonthYear = `${paddedDay}${monthName}${year}`;
                const exactExpiryCode = `${paddedDay} ${monthName} ${year}`;
                const yearSpecificMatch = candidates.some(value =>
                    value.startsWith(exactDate) ||
                    value.startsWith(isoDate) ||
                    value.includes(`${paddedDay}-${month}-${year}`) ||
                    value === exactExpiryCode ||
                    value.includes(dayMonthYear) ||
                    value.includes(`-${monthName}${year}-`) ||
                    value.includes(` ${paddedDay} ${monthName} ${year} `) ||
                    value.endsWith(` ${paddedDay} ${monthName} ${year}`)
                );
                return yearSpecificMatch;
            }

            // IndStocks expiryDate:
            // 09/29/2026 14:00
            if (
                candidates.some(value =>
                    new RegExp(
                        `^${month}/${paddedDay}/\\d{4}`
                    ).test(value)
                )
            ) {
                return true;
            }

            // IndStocks expiryCode:
            // 29 SEP 2026
            if (
                candidates.some(value =>
                    new RegExp(
                        `^${paddedDay} ${monthName} \\d{4}$`
                    ).test(value)
                )
            ) {
                return true;
            }

            // tradingSymbol:
            // NIFTY-SEP2026-23400-CE
            if (
                candidates.some(value =>
                    value.includes(
                        `-${monthName}20`
                    ) &&
                    value.includes(
                        `-${paddedDay}-`
                    )
                )
            ) {
                return true;
            }

            // customSymbol:
            // NIFTY 29 SEP 23400 CE
            if (
                candidates.some(value =>
                    value.includes(
                        ` ${paddedDay} ${monthName} `
                    )
                )
            ) {
                return true;
            }
        }
    }

    // ISO canonical form: 2026-09-29
    const isoMatch = wantedExpiry.match(
        /^(\d{4})-(\d{2})-(\d{2})$/
    );

    if (isoMatch) {

        const [, year, month, day] = isoMatch;
        const paddedDay = day.padStart(2, "0");

        if (
            candidates.some(value =>
                value.includes(
                    `${month}/${paddedDay}/${year}`
                )
            )
        ) {
            return true;
        }

        if (
            candidates.some(value =>
                value.includes(
                    `${day}-${month}-${year}`
                )
            )
        ) {
            return true;
        }
    }

    return false;
}

    //==================================================
    // RESOLVE APPLICATION UNDERLYING -> ACTUAL TICKER
    //
    // The UI may provide a company-name prefix:
    //   ADANI -> ADANIENT
    //   STATE -> SBIN
    //
    // IndStocks option contracts are keyed by the actual
    // exchange ticker, so do not require the first word of
    // the company name to equal the option underlying.
    //==================================================

    let resolvedUnderlyings = new Set();

    if (wantedUnderlying) {

        // Direct ticker match remains authoritative.
        resolvedUnderlyings.add(wantedUnderlying);

        // Find equity/index master rows whose company/display
        // name begins with the supplied application underlying.
        //
        // Example:
        //   ADANI
        //   -> ADANI ENTERPRISES LIMITED
        //   -> tradingSymbol ADANIENT
        //
        //   STATE
        //   -> STATE BANK OF INDIA
        //   -> tradingSymbol SBIN
        //
        // Only equity rows are considered here.
        for (const c of contracts) {

            if (
                c.instrumentType !== "EQUITY" &&
                c.instrumentType !== "EQ"
            ) {
                continue;
            }

            const symbolName =
                clean(c.symbolName);

            const customSymbol =
                clean(c.customSymbol);

            const tradingSymbol =
                clean(c.tradingSymbol);

            const instrumentName =
                clean(c.instrumentName);

            const nameMatches =
                symbolName === wantedUnderlying ||
                symbolName.startsWith(`${wantedUnderlying} `) ||
                customSymbol === wantedUnderlying ||
                customSymbol.startsWith(`${wantedUnderlying} `) ||
                instrumentName === wantedUnderlying ||
                instrumentName.startsWith(`${wantedUnderlying} `);

            if (!nameMatches) {
                continue;
            }

            if (tradingSymbol) {
                resolvedUnderlyings.add(
                    tradingSymbol.replace(/-EQ$/i, "")
                );
            }
        }
    }

    //==================================================
    // OPTION FILTER
    //==================================================

    //==================================================
    // RESOLVE APPLICATION UNDERLYING -> OPTION TICKER
    //
    // The UI may provide a company-name prefix instead of
    // the actual exchange ticker.
    //
    // Examples:
    //   ADANI  -> ADANIENT
    //   STATE  -> SBIN
    //
    // Do NOT blindly map the prefix to the first equity
    // returned by the master. A prefix can match multiple
    // companies. Instead, collect all possible equity
    // tickers and let the requested option contract decide
    // which ticker is correct.
    //==================================================

    const underlyingCandidates = new Set();

    if (wantedUnderlying) {

        // Direct exchange ticker remains the first candidate.
        underlyingCandidates.add(wantedUnderlying);
        const indexAliases = {
            "NIFTY 50": ["NIFTY", "NIFTY50", "NIFTY 50"],
            "NIFTY50": ["NIFTY", "NIFTY50", "NIFTY 50"],
            "NIFTY": ["NIFTY", "NIFTY50", "NIFTY 50"],
            "BANK NIFTY": ["BANKNIFTY", "NIFTYBANK", "BANK NIFTY", "NIFTY BANK"],
            "NIFTY BANK": ["BANKNIFTY", "NIFTYBANK", "BANK NIFTY", "NIFTY BANK"],
            "NIFTYBANK": ["BANKNIFTY", "NIFTYBANK", "BANK NIFTY", "NIFTY BANK"],
            "BANKNIFTY": ["BANKNIFTY", "NIFTYBANK", "BANK NIFTY", "NIFTY BANK"]
        };
        for (const alias of (indexAliases[wantedUnderlying] ?? [])) underlyingCandidates.add(alias);

        // Find equity master rows matching the supplied
        // company/display-name prefix.
        for (const c of contracts) {

            const instrumentName =
                clean(c.instrumentName);

            // Only equity master rows participate in alias
            // resolution. Options/futures must not become
            // underlying candidates.
            if (instrumentName !== "EQUITY") {
                continue;
            }

            const symbolName =
                clean(c.symbolName);

            const customSymbol =
                clean(c.customSymbol);

            const tradingSymbol =
                clean(c.tradingSymbol);

            const nameMatches =
                symbolName === wantedUnderlying ||
                symbolName.startsWith(`${wantedUnderlying} `) ||
                customSymbol === wantedUnderlying ||
                customSymbol.startsWith(`${wantedUnderlying} `);

            if (!nameMatches) {
                continue;
            }

            if (!tradingSymbol) {
                continue;
            }

            underlyingCandidates.add(
                tradingSymbol.replace(/-EQ$/i, "")
            );
        }
    }

    //==================================================
    // OPTION FILTER
    //
    // We first collect every option matching expiry,
    // strike and option type. Then, when the UI supplied
    // a company prefix, we check whether its actual ticker
    // is one of the resolved equity candidates.
    //==================================================

    const result = contracts.filter(c => {

        if (
            c.optionType !== "CE" &&
            c.optionType !== "PE"
        ) {
            return false;
        }

        if (wantedExchange && clean(c.exchange) !== wantedExchange) {
            return false;
        }

        if (!expiryMatches(c)) {
            return false;
        }

        if (
            wantedStrike !== undefined &&
            Number(c.strike) !== wantedStrike
        ) {
            return false;
        }

        if (
            wantedOptionType &&
            c.optionType !== wantedOptionType
        ) {
            return false;
        }

        if (wantedUnderlying) {
            const actualUnderlying = clean(extractUnderlying(c));
            const actualAliases = new Set([actualUnderlying]);
            if (["NIFTY", "NIFTY50", "NIFTY 50"].includes(actualUnderlying)) ["NIFTY", "NIFTY50", "NIFTY 50"].forEach(alias => actualAliases.add(alias));
            if (["BANKNIFTY", "NIFTYBANK", "BANK NIFTY", "NIFTY BANK"].includes(actualUnderlying)) ["BANKNIFTY", "NIFTYBANK", "BANK NIFTY", "NIFTY BANK"].forEach(alias => actualAliases.add(alias));
            if (![...actualAliases].some(alias => underlyingCandidates.has(alias))) return false;
        }

        return true;
    });

    // Trade setup discovery asks for the live chain around a verified spot
    // quote. Sort to the nearest listed expiry and strikes before applying the
    // response cap, so master-file row order cannot hide the actual ATM area.
    const requestedSpot = Number(spot);
    if (!wantedExpiry && Number.isFinite(requestedSpot) && requestedSpot > 0) {
        const today = indiaTodayUtc();
        const liveContracts = result
            .map((contract, index) => ({
                contract,
                index,
                strike: Number(contract.strike),
                expiryTime: indstocksExpiryTime(contract),
            }))
            .filter(item => Number.isFinite(item.strike) && item.strike > 0 && item.expiryTime >= today);
        const nearestExpiry = liveContracts.reduce(
            (earliest, item) => Math.min(earliest, item.expiryTime),
            Number.MAX_SAFE_INTEGER
        );
        if (nearestExpiry !== Number.MAX_SAFE_INTEGER) {
            return liveContracts
                .filter(item => item.expiryTime === nearestExpiry)
                .sort((a, b) => Math.abs(a.strike - requestedSpot) - Math.abs(b.strike - requestedSpot) || a.index - b.index)
                .slice(0, max)
                .map(item => item.contract);
        }
        return [];
    }

    // MCX option searches default to live/upcoming contracts. Keep explicit
    // expiry lookups (including historical dates) intact for chart/history use.
    // Sort before applying the cap so master-file row order cannot hide the
    // nearest expiry behind older contracts.
    const hasMcxMatches = result.some(contract => clean(contract.exchange) === "MCX");
    if (wantedExchange === "MCX" || hasMcxMatches) {
        const today = indiaTodayUtc();
        const mcx = result
            .filter(contract => clean(contract.exchange) === "MCX")
            .map((contract, index) => ({ contract, index, expiryTime: indstocksExpiryTime(contract) }))
            .filter(item => wantedExpiry || item.expiryTime >= today)
            .sort((a, b) => a.expiryTime - b.expiryTime || a.index - b.index)
            .map(item => item.contract);
        const otherExchanges = result.filter(contract => clean(contract.exchange) !== "MCX");
        return [...mcx, ...otherExchanges].slice(0, max);
    }

    return result.slice(0, max);
}

export function searchIndstocksStrike(strike, underlying = "", limit = 100) {

    const numericStrike = Number(strike);

    if (!Number.isFinite(numericStrike)) return [];

    const wantedUnderlying = clean(underlying);

    const result = contracts.filter(c => {

        if (c.optionType !== "CE" && c.optionType !== "PE") return false;
        if (Number(c.strike) !== numericStrike) return false;
        if (wantedUnderlying && extractUnderlying(c) !== wantedUnderlying) return false;

        return true;

    });

    return result.slice(0, Math.min(Number(limit) || 100, 500));

}

//======================================================
// RESOLVE
//======================================================

export function getIndstocksContractBySymbol(symbol, exchange = "") {

    if (!loaded) return null;

    let wanted = clean(symbol);
    const wantedExchange = clean(exchange);

    if (!wanted) return null;

    // Already-resolved "EXCH_SECURITYID" form
    const directMatch = wanted.match(/^([A-Z]+)_(\d+)$/);

    if (directMatch) {
        const direct = securityIdIndex.get(`${directMatch[1]}_${directMatch[2]}`) ?? null;
        return direct && (!wantedExchange || clean(direct.exchange) === wantedExchange)
            ? direct
            : null;
    }

    // IndStocks contract master uses "NIFTY 50" for the
    // canonical NIFTY index. The application symbol is "NIFTY".
    if (wanted === "NIFTY") {
        wanted = "NIFTY 50";
    }

    const candidates = symbolIndex.get(wanted) ?? [];

    for (const c of candidates) {
        if (!wantedExchange || c.exchange === wantedExchange) {
            return c;
        }
    }

    // An explicit exchange is a hard constraint. Never silently return a
    // same-named contract from a different segment (e.g. NSE instead of MCX).
    return wantedExchange ? null : (candidates[0] ?? null);

}

export function resolveIndstocksSecurityId(exchange, symbol) {
    const c = getIndstocksContractBySymbol(symbol, exchange);
    return c ? { exchange: c.exchange, securityId: c.securityId } : null;
}

//======================================================
// UI FORMAT
//======================================================

function toUISymbol(c) {

    const displayName =
        c.customSymbol || c.tradingSymbol || c.symbolName;

    return {

        symbol: `${c.exchange}_${c.securityId}`,
        tradingSymbol: c.tradingSymbol,
        displayName,

        exchange: c.exchange,
        exchangeSegment: c.segment,

        type:
            (c.optionType === "CE" || c.optionType === "PE")
                ? "OPTION"
                : clean(c.exchange) === "MCX"
                    ? "COMMODITY"
                    : c.instrumentType === "INDEX"
                        ? "INDEX"
                        : "EQUITY",

        feedSource: "INDSTOCKS",

        token: c.securityId,
        tokenIdentifier: c.securityId,
        instrumentId: c.securityId,

        expiry: c.expiryDate,
        strike: c.strike,
        optionType: c.optionType,
        underlying: extractUnderlying(c),

        lotSize: c.lotSize,
        tickSize: c.tickSize

    };

}

export function searchIndstocksSymbolsForUI(query = "", limit = 50) {

    const text = clean(query);

    const strikeMatch = text.match(/(\d+(?:\.\d+)?)/);
    const hasCE = /\bCE\b/.test(text);
    const hasPE = /\bPE\b/.test(text);

    const optionUnderlying =
        /\b(NIFTY|BANKNIFTY|FINNIFTY|MIDCPNIFTY|SENSEX|BANKEX)\b/.exec(text)?.[1] ?? "";

    if (strikeMatch && (hasCE || hasPE || optionUnderlying)) {

        const strike = Number(strikeMatch[1]);

        let results = searchIndstocksStrike(strike, optionUnderlying, limit);

        if (hasCE) results = results.filter(c => c.optionType === "CE");
        if (hasPE) results = results.filter(c => c.optionType === "PE");

        return results.map(toUISymbol);

    }

    if (/^\d+(?:\.\d+)?$/.test(text)) {
        return searchIndstocksStrike(Number(text), "", limit).map(toUISymbol);
    }

    return searchIndstocksSymbols(text, limit).map(toUISymbol);

}

//======================================================
// STATUS
//======================================================

export function getIndstocksSymbolStatus() {

    return {
        loaded,
        count: contracts.length,
        lastRefresh: lastRefresh ? new Date(lastRefresh).toISOString() : null,
        databaseFile: indstocksContractDatabasePath(),
        refreshIntervalMs: REFRESH_INTERVAL_MS,
        exchangeCounts: contracts.reduce((counts, contract) => {
            const exchange = clean(contract.exchange) || "UNKNOWN";
            counts[exchange] = (counts[exchange] || 0) + 1;
            return counts;
        }, {}),
        mcxCrudeOilOptionCount: contracts.filter(contract =>
            clean(contract.exchange) === "MCX" &&
            (clean(extractUnderlying(contract)) === "CRUDEOIL" ||
             clean(contract.symbolName) === "CRUDEOIL") &&
            (clean(contract.optionType) === "CE" || clean(contract.optionType) === "PE")
        ).length
    };

}

export function getAllIndstocksSymbols() {
    return [...contracts];
}

export function indstocksSymbolCount() {
    return contracts.length;
}

export { extractUnderlying };

export default {
    initializeIndstocksSymbols,
    downloadContractMaster,
    loadContractMaster,
    startSymbolRefresh,
    stopSymbolRefresh,
    searchIndstocksSymbols,
    searchIndstocksSymbolsForUI,
    searchIndstocksOptions,
    searchIndstocksStrike,
    getIndstocksContractBySymbol,
    resolveIndstocksSecurityId,
    getAllIndstocksSymbols,
    indstocksSymbolCount,
    getIndstocksSymbolStatus
};
