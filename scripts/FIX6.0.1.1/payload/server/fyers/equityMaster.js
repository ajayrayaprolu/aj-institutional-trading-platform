//======================================================
// server/fyers/equityMaster.js
//======================================================
// FYERS NSE Cash-Market Symbol Master — equities + a
// small static index list, for company-name search
// (e.g. "ADANI" -> ADANIPORTS, ADANIENT, ADANIGREEN...).
//
// Same CSV column layout as NSE_FO.csv (confirmed against
// a live NSE_CM.csv sample on 2026-08-21), except equity
// rows have strike=-1.0 and optionType=XX instead of a
// real CE/PE contract:
//
// 101000000025,ADANI ENTERPRISES LIMITED,0,1,0.1,
// INE423A01024,0915-1530|1815-1915:,2026-08-20,,
// NSE:ADANIENT-EQ,10,10,25,ADANIENT,25,-1.0,XX,
// 101000000025,None,1,3.0
//
// AJ Institutional Terminal
//======================================================

import axios from "axios";
import { INDEX_MAP } from "./symbolMaster.js";
import * as contractDb from "./data/FyersContractDatabase.js";
import { scheduleDailyAt0830IST } from "../utils/dailyIstScheduler.js";
//======================================================
// CONFIGURATION
//======================================================

const NSE_CM_URL =
    "https://public.fyers.in/sym_details/NSE_CM.csv";

const REFRESH_INTERVAL_MS =
    Number(
        process.env.FYERS_EQUITY_REFRESH_MS ??
        60 * 60 * 1000
    );

//======================================================
// COLUMN LAYOUT — same as symbolMaster.js, confirmed
//======================================================

const COLUMN = {
    FYTOKEN: 0,
    SYMBOL_DETAILS: 1,      // full company name, e.g. "ADANI ENTERPRISES LIMITED"
    LOT_SIZE: 3,
    TICK_SIZE: 4,
    ISIN: 5,
    SYMBOL_TICKER: 9,       // e.g. NSE:ADANIENT-EQ
    UNDERLYING_SYMBOL: 13,  // short symbol, e.g. "ADANIENT"
    STRIKE_PRICE: 15,       // -1.0 for equities
    OPTION_TYPE: 16         // "XX" for equities
};

//======================================================
// STATIC INDICES — merged into every search
//
// Ticker resolution now comes from INDEX_MAP in
// symbolMaster.js (the same map resolveFyersSymbol() uses),
// so this file can no longer drift out of sync with the
// actual resolver — only display names live here.
//======================================================

const INDEX_DISPLAY_NAMES = {
    NIFTY: "NIFTY 50",
    BANKNIFTY: "NIFTY BANK",
    FINNIFTY: "NIFTY FINANCIAL SERVICES",
    MIDCPNIFTY: "NIFTY MIDCAP SELECT",
    SENSEX: "SENSEX",
    BANKEX: "BSE BANKEX"
};

const INDICES =
    Object.entries(INDEX_DISPLAY_NAMES).map(([symbol, companyName]) => ({
        symbol,
        companyName,
        symbolTicker: INDEX_MAP[symbol]
    }));

//======================================================
// STATE
//======================================================

let equities = [];
let loaded = false;
let lastRefresh = 0;
let refreshTimer = null;

//======================================================
// CSV
//======================================================

function splitCsvLine(line) {
    return line.replace(/\r$/, "").split(",");
}

//======================================================
// PARSE
//======================================================

function parseEquityText(text) {

    const lines = text.split("\n").filter(Boolean);
    const parsed = [];

    for (const line of lines) {

        const fields = splitCsvLine(line);

        if (fields.length < 17) {
            continue;
        }

        const optionType =
            String(fields[COLUMN.OPTION_TYPE] ?? "")
                .trim()
                .toUpperCase();

        if (optionType === "CE" || optionType === "PE") {
            continue;
        }

        const symbolTicker =
            String(fields[COLUMN.SYMBOL_TICKER] ?? "").trim();

        const symbol =
            String(fields[COLUMN.UNDERLYING_SYMBOL] ?? "")
                .trim()
                .toUpperCase();

        const companyName =
            String(fields[COLUMN.SYMBOL_DETAILS] ?? "").trim();

        if (!symbolTicker || !symbol) {
            continue;
        }

        parsed.push({
            symbol,
            companyName,
            symbolTicker,
            fyToken: String(fields[COLUMN.FYTOKEN] ?? "").trim(),
            lotSize: Number.isFinite(Number(fields[COLUMN.LOT_SIZE])) && Number(fields[COLUMN.LOT_SIZE]) > 0 ? Number(fields[COLUMN.LOT_SIZE]) : null,
            tickSize: Number.isFinite(Number(fields[COLUMN.TICK_SIZE])) && Number(fields[COLUMN.TICK_SIZE]) > 0 ? Number(fields[COLUMN.TICK_SIZE]) : null,
            isin: String(fields[COLUMN.ISIN] ?? "").trim()
        });
    }

    return parsed;
}

//======================================================
// DOWNLOAD
//======================================================

export async function downloadFyersEquityMaster() {

    console.log("[FYERS EQUITY MASTER] Downloading NSE_CM...");

    const response =
        await axios.get(
            NSE_CM_URL,
            {
                timeout: 30000,
                responseType: "text"
            }
        );

    const body =
        typeof response.data === "string"
            ? response.data
            : String(response.data);

    const parsed =
        parseEquityText(body);

    if (parsed.length === 0) {
        throw new Error(
            "[FYERS EQUITY MASTER] Zero equities parsed. NSE_CM.csv format may have changed."
        );
    }

    const downloadedAt =
        new Date().toISOString();

    contractDb.replaceEquities(
        parsed,
        downloadedAt
    );

    equities =
        contractDb.getEquities();

    loaded = true;
    lastRefresh =
        Date.parse(downloadedAt);

    console.log(
        `[FYERS EQUITY MASTER] Ready: ${equities.length} equities`
    );

    return {
        success: true,
        count: equities.length
    };
}

//======================================================
// LOAD SQLITE MASTER
//======================================================

export function loadFyersEquityMasterFromDisk() {

    try {

        const rows =
            contractDb.getEquities();

        if (!Array.isArray(rows) || rows.length === 0) {
            return false;
        }

        equities = rows;
        loaded = true;

        const status =
            contractDb.getFyersContractDatabaseStatus();

        lastRefresh =
            status?.equities?.last_updated
                ? Date.parse(status.equities.last_updated) || 0
                : 0;

        console.log(
            `[FYERS EQUITY MASTER] Loaded ${equities.length} equities from SQLite.`
        );

        return true;

    }
    catch (error) {

        console.error(
            "[FYERS EQUITY MASTER] SQLite load failed:",
            error?.message ?? error
        );

        return false;
    }
}

//======================================================
// INITIALIZE
//======================================================

export async function initializeFyersEquityMaster(options = {}) {

    const { forceRefresh = false, downloadIfMissing = true } = options;
    const localLoaded = loadFyersEquityMasterFromDisk();

    if (forceRefresh || (!localLoaded && downloadIfMissing)) {
        try {
            await downloadFyersEquityMaster();
        } catch (error) {
            if (localLoaded) {
                console.warn("[FYERS EQUITY MASTER] Refresh failed. Continuing with local cache.");
            } else {
                throw error;
            }
        }
    }

    return { loaded, count: equities.length, lastRefresh };
}

//======================================================
// AUTO REFRESH
//======================================================

export function startFyersEquityRefresh() {
    if (refreshTimer) return;

    refreshTimer = scheduleDailyAt0830IST(async () => {
        await downloadFyersEquityMaster();
    });

    console.log("[FYERS EQUITY MASTER] Daily refresh scheduled for 08:30 IST.");
}

export function stopFyersEquityRefresh() {
    if (refreshTimer) {
        refreshTimer();
        refreshTimer = null;
    }
}

//======================================================
// SEARCH — substring match on symbol + company name,
// merged with the static index list, ranked so exact/
// prefix symbol matches come first.
//======================================================

export function searchFyersEquities(query, limit = 20) {
    const normalize = (value) => String(value ?? "")
        .normalize("NFKD")
        .toUpperCase()
        .replace(/[^A-Z0-9]+/g, " ")
        .trim()
        .replace(/\s+/g, " ");

    const text = normalize(query);
    if (!text) return [];

    // Startup order can briefly expose the route before the async master
    // initializer finishes. Hydrate the already-downloaded SQLite cache once
    // rather than returning an intermittent empty result set.
    if (!loaded || equities.length === 0) {
        loadFyersEquityMasterFromDisk();
    }

    const max = Math.min(Math.max(Number(limit) || 20, 1), 100);
    const terms = text.split(" ").filter(Boolean);

    const matchesQuery = (item) => {
        const symbol = normalize(item.symbol);
        const company = normalize(item.companyName);
        const searchable = `${symbol} ${company}`;
        return symbol.includes(text) ||
            company.includes(text) ||
            terms.every((term) => searchable.includes(term));
    };

    const indexMatches = INDICES
        .filter(matchesQuery)
        .map((item) => ({ ...item, kind: "INDEX" }));

    const equityMatches = equities
        .filter(matchesQuery)
        .map((item) => ({ ...item, kind: "EQUITY" }));

    const rank = (item) => {
        const symbol = normalize(item.symbol);
        const company = normalize(item.companyName);
        if (symbol === text) return 0;
        if (symbol.startsWith(text)) return 1;
        if (company.startsWith(text)) return 2;
        if (symbol.includes(text)) return 3;
        if (company.includes(text)) return 4;
        return 5;
    };

    return [...indexMatches, ...equityMatches]
        .sort((a, b) =>
            rank(a) - rank(b) ||
            normalize(a.symbol).localeCompare(normalize(b.symbol))
        )
        .slice(0, max);
}

//======================================================
// STATUS
//======================================================

export function getFyersEquityMasterStatus() {

    return {
        loaded,
        count: equities.length,
        lastRefresh:
            lastRefresh
                ? new Date(lastRefresh).toISOString()
                : null,
        cacheFile:
            contractDb.fyersContractDatabasePath(),
        databaseFile:
            contractDb.fyersContractDatabasePath(),
        refreshIntervalMs:
            REFRESH_INTERVAL_MS
    };
}

export default {
    downloadFyersEquityMaster,
    loadFyersEquityMasterFromDisk,
    initializeFyersEquityMaster,
    startFyersEquityRefresh,
    stopFyersEquityRefresh,
    searchFyersEquities,
    getFyersEquityMasterStatus
};
