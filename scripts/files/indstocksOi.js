//======================================================
// server/oiProfile/indstocksOi.js   (OI-PROFILE-PROVIDER-INDSTOCKS-V1)
//
// IndStocks open interest per strike for the OI Profile indicator.
//
//   GET https://api.indstocks.com/market/quotes/full?scrip-codes=NFO_<id>,NFO_<id>,...
//   Auth header: Authorization: <access_token>   (raw token, same as server/indstocks/history.js)
//
// IndStocks documents `open_interest` and `open_interest_change` on derivative quotes, so one
// call (up to 1000 instruments) covers the whole strike window. Every code must exist in the
// IndStocks instrument master or the whole request is rejected; the codes below come from
// that same master (server/indstocks/symbolMaster.js).
//
// The IndStocks quote API lists NSE F&O (NFO) and MCX only, so SENSEX / BANKEX options
// (BSE) are reported as unsupported and the route falls back to another connected broker.
//
// Session: the SAME per-user scope as server/indstocks/history.js (resolveBrokerSessionScope).
//======================================================
import axios from "axios";
import { getAccessToken, refreshToken } from "../indstocks/token.js";
import { getAllIndstocksSymbols, extractUnderlying } from "../indstocks/symbolMaster.js";
import {
    reasonError, canonicalIndexUnderlying, istDateKey, toNumber,
    clampStrikes, windowAroundSpot, chunk
} from "./common.js";

const INDSTOCKS_BASE = "https://api.indstocks.com";
const REQUEST_TIMEOUT_MS = 15000;
const CACHE_TTL_MS = 15000;
const QUOTE_CHUNK = 300;
const SUPPORTED_UNDERLYINGS = ["NIFTY", "BANKNIFTY", "FINNIFTY", "MIDCPNIFTY"];
const QUOTE_EXCHANGES = ["NFO"];

const defaultDeps = {
    http: axios,
    getAccessToken,
    refreshToken,
    getAllIndstocksSymbols,
    extractUnderlying,
    now: () => Date.now(),
    today: () => istDateKey()
};

/** Same expiry parsing as server/indstocks/optionsRoute.js. */
function expiryIso(contract) {
    for (const candidate of [contract?.expiryDate, contract?.expiryCode]) {
        const raw = String(candidate ?? "").trim();
        let m = raw.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
        if (m) return `${m[3]}-${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}`;
        m = raw.match(/^(\d{1,2})\s+(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)\s+(\d{4})$/i);
        if (m) {
            const months = { JAN: "01", FEB: "02", MAR: "03", APR: "04", MAY: "05", JUN: "06", JUL: "07", AUG: "08", SEP: "09", OCT: "10", NOV: "11", DEC: "12" };
            return `${m[3]}-${months[m[2].toUpperCase()]}-${m[1].padStart(2, "0")}`;
        }
        m = raw.match(/^(\d{4}-\d{2}-\d{2})/);
        if (m) return m[1];
    }
    return "";
}

function mapIndstocksError(error) {
    const status = error?.response?.status;
    const data = error?.response?.data;
    const text = [data?.message, data?.error, data?.details, error?.message]
        .filter(value => typeof value === "string").join(" ");
    if (status === 401 || status === 403 ||
        (/access[_\s-]?token/i.test(text) && /(incorrect|invalid|expired|revoked|re-authenticate)/i.test(text))) {
        return reasonError(
            "IndStocks rejected the access token. Log in to IndStocks again, then retry.",
            "SESSION_EXPIRED", 401
        );
    }
    if (status === 429) {
        return reasonError("IndStocks rate limit reached; it will retry on the next refresh.", "RATE_LIMITED", 429);
    }
    if (status === 400) {
        return reasonError(`IndStocks rejected the quote request: ${text || "invalid scrip codes"}`, "REQUEST_REJECTED", 422);
    }
    return reasonError(`IndStocks quote request failed: ${text || "unknown error"}`, "REQUEST_FAILED", 502);
}

async function fetchQuotes(deps, scope, codes) {
    const out = {};
    for (const part of chunk(codes, QUOTE_CHUNK)) {
        const url = `${INDSTOCKS_BASE}/market/quotes/full?scrip-codes=${part.join(",")}`;
        let response;
        for (let attempt = 0; attempt < 2; attempt++) {
            const token = await deps.getAccessToken(scope);
            try {
                response = await deps.http.get(url, { headers: { Authorization: token }, timeout: REQUEST_TIMEOUT_MS });
                break;
            } catch (error) {
                const mapped = mapIndstocksError(error);
                if (mapped.oiReason === "SESSION_EXPIRED" && attempt === 0) {
                    // same recovery as server/indstocks/history.js: refresh once, then retry
                    try { await deps.refreshToken(scope); } catch { throw mapped; }
                    continue;
                }
                throw mapped;
            }
        }
        const body = response?.data;
        if (!body || String(body.status ?? "").toLowerCase() !== "success" || typeof body.data !== "object" || !body.data) {
            throw reasonError(`IndStocks quote: ${body?.message ?? "unexpected response"}`, "REQUEST_REJECTED", 422);
        }
        Object.assign(out, body.data);
    }
    return out;
}

const cache = new Map();

export async function getIndstocksOiProfile({ underlying, strikeCount, spot }, scope, deps = defaultDeps) {
    const root = canonicalIndexUnderlying(underlying);
    if (!SUPPORTED_UNDERLYINGS.includes(root)) {
        throw reasonError(
            `IndStocks OI is available for ${SUPPORTED_UNDERLYINGS.join(", ")} only (its quote API covers NSE F&O). Got "${underlying}".`,
            "UNSUPPORTED_UNDERLYING", 400
        );
    }
    if (!scope?.tenantId || !scope?.userId || !scope?.accountKey) {
        throw reasonError("Authenticated IndStocks tenant/user/account scope is required.", "SCOPE_REQUIRED", 401);
    }
    const spotValue = Number(spot);
    if (!(spotValue > 0)) {
        throw reasonError("IndStocks OI needs the chart's index price (spot), but none was sent.", "SPOT_REQUIRED", 400);
    }

    const strikes = clampStrikes(strikeCount);
    const cacheKey = `${scope.tenantId}:${scope.userId}:${scope.accountKey}:${root}:${strikes}`;
    const hit = cache.get(cacheKey);
    if (hit && deps.now() - hit.at < CACHE_TTL_MS) return hit.value;

    //--- nearest expiry from the IndStocks contract master
    const today = deps.today();
    const options = deps.getAllIndstocksSymbols().filter(contract =>
        ["CE", "PE"].includes(String(contract.optionType ?? "").toUpperCase()) &&
        canonicalIndexUnderlying(deps.extractUnderlying(contract)) === root &&
        expiryIso(contract) >= today
    );
    if (!options.length) {
        throw reasonError(`IndStocks contract master has no ${root} option contracts.`, "NO_CONTRACTS", 503);
    }
    const expiry = options.map(expiryIso).sort()[0];
    const chain = options.filter(contract => expiryIso(contract) === expiry);
    if (!chain.every(contract => QUOTE_EXCHANGES.includes(String(contract.exchange).toUpperCase()))) {
        throw reasonError(
            "IndStocks quotes cover NSE F&O only; these contracts are on another exchange.",
            "UNSUPPORTED_SEGMENT", 501
        );
    }

    //--- strike window and quotes
    const allStrikes = [...new Set(chain.map(contract => Number(contract.strike)).filter(Number.isFinite))].sort((a, b) => a - b);
    const window = windowAroundSpot(allStrikes, spotValue, strikes);
    const wanted = new Set(window);
    const contracts = chain.filter(contract => wanted.has(Number(contract.strike)));
    const codeOf = contract => `${String(contract.exchange).toUpperCase()}_${contract.securityId}`;

    const quotes = await fetchQuotes(deps, scope, contracts.map(codeOf));

    const hasOiField = contracts.some(contract => {
        const q = quotes[codeOf(contract)];
        return q && Object.prototype.hasOwnProperty.call(q, "open_interest");
    });
    if (!hasOiField) {
        const seen = Object.keys(Object.values(quotes)[0] ?? {}).join(", ") || "none";
        console.warn("[OI PROFILE INDSTOCKS] quote has no open_interest field. Fields seen:", seen);
        throw reasonError(
            `IndStocks quotes came back without open_interest (fields: ${seen.slice(0, 120)}).`,
            "NO_OI_FIELD", 502
        );
    }

    //--- rows
    const byStrike = new Map(window.map(strike => [strike, { strike, ceOi: 0, ceOiChg: 0, peOi: 0, peOiChg: 0 }]));
    for (const contract of contracts) {
        const row = byStrike.get(Number(contract.strike));
        const q = quotes[codeOf(contract)] ?? {};
        const oi = toNumber(q.open_interest);
        const change = toNumber(q.open_interest_change);
        if (String(contract.optionType).toUpperCase() === "CE") { row.ceOi = oi; row.ceOiChg = change; }
        else { row.peOi = oi; row.peOiChg = change; }
    }

    const value = {
        underlying: root,
        expiry,
        spot: spotValue,
        strikeCount: strikes,
        rows: window.map(strike => byStrike.get(strike))
    };
    cache.set(cacheKey, { at: deps.now(), value });
    return value;
}
