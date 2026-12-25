//======================================================
// server/oiProfile/zerodhaOi.js   (OI-PROFILE-PROVIDER-ZERODHA-V1)
//
// Zerodha (Kite Connect) open interest per strike for the OI Profile indicator.
//
//   OI now         GET https://api.kite.trade/quote?i=NFO:...&i=NFO:...
//                  one call for the whole strike window (Kite allows up to 500 instruments)
//   OI yesterday   GET /instruments/historical/{token}/day?oi=1
//                  only for "OI Change" (the quote has no previous-day OI). It runs in a slow
//                  background queue (about 2 requests per second, well under Kite's limit of 3),
//                  is cached for the day, and covers the strikes closest to the money. Until a
//                  contract's previous OI has arrived its OI change is 0; it fills in on the
//                  next 30-second refresh.
//
// Session: the SAME per-user scope as server/zerodha/history.js. The caller passes
// resolveBrokerSessionScope(req, "zerodha"), so one user never uses another user's login.
//======================================================
import axios from "axios";
import { getScopedSession } from "../zerodha/token.js";
import { getAllInstruments } from "../zerodha/instruments/instruments.js";
import {
    reasonError, canonicalIndexUnderlying, istDateKey, shiftDateKey, dateKey,
    toNumber, clampStrikes, windowAroundSpot, chunk
} from "./common.js";

const KITE_BASE = "https://api.kite.trade";
const REQUEST_TIMEOUT_MS = 15000;
const CACHE_TTL_MS = 15000;
const QUOTE_CHUNK = 200;
const PREV_OI_STRIKES_EACH_SIDE = 12;
const PREV_OI_SPACING_MS = 500;
const PREV_OI_MAX_QUEUE = 150;
const PREV_OI_RETRY_MS = 60_000;
const PREV_OI_AUTH_RETRY_MS = 5 * 60_000;

const INDEX_QUOTE_SYMBOL = {
    NIFTY: "NSE:NIFTY 50",
    BANKNIFTY: "NSE:NIFTY BANK",
    FINNIFTY: "NSE:NIFTY FIN SERVICE",
    MIDCPNIFTY: "NSE:NIFTY MID SELECT",
    SENSEX: "BSE:SENSEX",
    BANKEX: "BSE:BANKEX"
};

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

const defaultDeps = {
    http: axios,
    getScopedSession,
    getAllInstruments,
    now: () => Date.now(),
    today: () => istDateKey(),
    sleep
};

//------------------------------------------------------
// Kite HTTP
//------------------------------------------------------
function kiteHeaders(session) {
    return {
        Authorization: `token ${session.apiKey}:${session.accessToken}`,
        "X-Kite-Version": "3"
    };
}

function mapKiteError(error) {
    const status = error?.response?.status;
    const data = error?.response?.data;
    if (status === 401 || status === 403 || data?.error_type === "TokenException") {
        return reasonError(
            "Zerodha rejected the access token. Log in to Zerodha again, then retry.",
            "SESSION_EXPIRED", 401
        );
    }
    if (status === 429) {
        return reasonError("Zerodha rate limit reached; the profile will retry on the next refresh.", "RATE_LIMITED", 429);
    }
    const providerMessage = data?.message;
    return reasonError(
        providerMessage
            ? `Zerodha rejected the request: ${providerMessage}`
            : `Zerodha request failed: ${error?.message ?? "unknown error"}`,
        providerMessage ? "REQUEST_REJECTED" : "REQUEST_FAILED",
        providerMessage ? 422 : 502
    );
}

async function kiteGet(deps, session, path, query) {
    const url = `${KITE_BASE}${path}${query ? "?" + query.toString() : ""}`;
    let response;
    try {
        response = await deps.http.get(url, { headers: kiteHeaders(session), timeout: REQUEST_TIMEOUT_MS });
    } catch (error) {
        throw mapKiteError(error);
    }
    const body = response?.data;
    if (!body || body.status !== "success") {
        throw reasonError(`Zerodha: ${body?.message ?? "unexpected response"}`, "REQUEST_REJECTED", 422);
    }
    return body.data;
}

//------------------------------------------------------
// previous-day OI (background, rate limited, cached per day)
//------------------------------------------------------
const prevOiCache = new Map();     // "TRADINGSYMBOL|yyyy-mm-dd" -> { known:true, oi } | { known:false, retryAt }
const prevOiQueued = new Set();
const prevOiQueue = [];
let prevOiDrain = null;

function prevKey(tradingsymbol, today) { return `${tradingsymbol}|${today}`; }

function purgeOldPrevOi(today) {
    if (prevOiCache.size < 4000) return;
    for (const key of prevOiCache.keys()) if (!key.endsWith(`|${today}`)) prevOiCache.delete(key);
}

function enqueuePrevOi(job, deps) {
    const key = prevKey(job.tradingsymbol, job.today);
    const cached = prevOiCache.get(key);
    if (cached?.known) return;
    if (cached && cached.retryAt > deps.now()) return;
    if (prevOiQueued.has(key) || prevOiQueue.length >= PREV_OI_MAX_QUEUE) return;
    prevOiQueued.add(key);
    prevOiQueue.push({ ...job, key, deps });
    if (!prevOiDrain) prevOiDrain = drainPrevOi().finally(() => { prevOiDrain = null; });
}

async function drainPrevOi() {
    while (prevOiQueue.length) {
        const job = prevOiQueue.shift();
        prevOiQueued.delete(job.key);
        try {
            const query = new URLSearchParams({
                from: `${shiftDateKey(job.today, -10)} 00:00:00`,
                to: `${job.today} 23:59:59`,
                continuous: "0",
                oi: "1"
            });
            const data = await kiteGet(job.deps, job.session, `/instruments/historical/${job.token}/day`, query);
            const candles = Array.isArray(data?.candles) ? data.candles : [];
            // last completed trading day: the final candle dated before today
            let prev = null;
            for (const candle of candles) {
                if (String(candle?.[0] ?? "").slice(0, 10) < job.today) prev = candle;
            }
            if (prev && prev.length < 7) {
                prevOiCache.set(job.key, { known: false, retryAt: job.deps.now() + PREV_OI_RETRY_MS });
            } else {
                // no earlier candle = contract listed today: its whole OI is new
                prevOiCache.set(job.key, { known: true, oi: prev ? toNumber(prev[6]) : 0 });
            }
        } catch (error) {
            const authFailed = error?.oiReason === "SESSION_EXPIRED";
            prevOiCache.set(job.key, {
                known: false,
                retryAt: job.deps.now() + (authFailed ? PREV_OI_AUTH_RETRY_MS : PREV_OI_RETRY_MS)
            });
            if (authFailed) {
                // this login is dead: drop its other queued jobs instead of hammering Kite
                for (let i = prevOiQueue.length - 1; i >= 0; i--) {
                    if (prevOiQueue[i].session.accessToken === job.session.accessToken) {
                        prevOiQueued.delete(prevOiQueue[i].key);
                        prevOiQueue.splice(i, 1);
                    }
                }
            }
        }
        await job.deps.sleep(PREV_OI_SPACING_MS);
    }
}

/** Resolves when the previous-day OI queue is empty (used by tests). */
export function whenZerodhaPrevOiIdle() {
    return prevOiDrain ?? Promise.resolve();
}

//------------------------------------------------------
// provider
//------------------------------------------------------
const cache = new Map();

export async function getZerodhaOiProfile({ underlying, strikeCount, spot }, scope, deps = defaultDeps) {
    const root = canonicalIndexUnderlying(underlying);
    if (!INDEX_QUOTE_SYMBOL[root]) {
        throw reasonError(
            `OI Profile supports index charts only (${Object.keys(INDEX_QUOTE_SYMBOL).join(", ")}). Got "${underlying}".`,
            "UNSUPPORTED_UNDERLYING", 400
        );
    }
    if (!scope?.tenantId || !scope?.userId) {
        throw reasonError("Authorized Zerodha session scope is required.", "SCOPE_REQUIRED", 401);
    }
    const session = deps.getScopedSession(scope);
    const apiKey = String(session?.apiKey || "");
    const accessToken = String(session?.accessToken || "");
    if (!apiKey || !accessToken) {
        throw reasonError("Zerodha is not logged in for this account (API key or access token missing).", "SESSION_EXPIRED", 401);
    }
    const creds = { apiKey, accessToken };

    const strikes = clampStrikes(strikeCount);
    const cacheKey = `${scope.tenantId}:${scope.userId}:${scope.accountKey ?? ""}:${root}:${strikes}`;
    const hit = cache.get(cacheKey);
    if (hit && deps.now() - hit.at < CACHE_TTL_MS) return hit.value;

    //--- nearest expiry from the instrument master
    const today = deps.today();
    const options = deps.getAllInstruments().filter(row =>
        (row.instrument_type === "CE" || row.instrument_type === "PE") &&
        canonicalIndexUnderlying(row.name) === root &&
        dateKey(row.expiry) >= today
    );
    if (!options.length) {
        throw reasonError(
            `Zerodha instrument master has no ${root} option contracts (instrument sync may not have finished).`,
            "NO_CONTRACTS", 503
        );
    }
    const expiry = options.map(row => dateKey(row.expiry)).sort()[0];
    const chain = options.filter(row => dateKey(row.expiry) === expiry);

    //--- spot (the chart sends it; otherwise ask Kite for the index)
    let spotValue = Number(spot);
    if (!(spotValue > 0)) {
        const query = new URLSearchParams();
        query.append("i", INDEX_QUOTE_SYMBOL[root]);
        const ltp = await kiteGet(deps, creds, "/quote/ltp", query);
        spotValue = toNumber(ltp?.[INDEX_QUOTE_SYMBOL[root]]?.last_price);
        if (!(spotValue > 0)) throw reasonError("Zerodha did not return the index price.", "NO_SPOT", 502);
    }

    //--- strike window and quotes
    const allStrikes = [...new Set(chain.map(row => Number(row.strike)).filter(Number.isFinite))].sort((a, b) => a - b);
    const window = windowAroundSpot(allStrikes, spotValue, strikes);
    const wanted = new Set(window);
    const contracts = chain.filter(row => wanted.has(Number(row.strike)));

    const quotes = {};
    for (const part of chunk(contracts.map(row => `${row.exchange}:${row.tradingsymbol}`), QUOTE_CHUNK)) {
        const query = new URLSearchParams();
        for (const symbol of part) query.append("i", symbol);
        Object.assign(quotes, await kiteGet(deps, creds, "/quote", query));
    }

    //--- rows
    const near = new Set(windowAroundSpot(window, spotValue, PREV_OI_STRIKES_EACH_SIDE));
    const byStrike = new Map(window.map(strike => [strike, { strike, ceOi: 0, ceOiChg: 0, peOi: 0, peOiChg: 0 }]));
    let pending = 0;
    purgeOldPrevOi(today);

    for (const contract of contracts) {
        const strike = Number(contract.strike);
        const row = byStrike.get(strike);
        const oi = toNumber(quotes[`${contract.exchange}:${contract.tradingsymbol}`]?.oi);

        let change = 0;
        const prev = prevOiCache.get(prevKey(contract.tradingsymbol, today));
        if (prev?.known) {
            change = oi - prev.oi;
        } else if (near.has(strike)) {
            pending += 1;
            enqueuePrevOi({
                tradingsymbol: contract.tradingsymbol,
                token: contract.instrument_token,
                today,
                session: creds
            }, deps);
        }

        if (contract.instrument_type === "CE") { row.ceOi = oi; row.ceOiChg = change; }
        else { row.peOi = oi; row.peOiChg = change; }
    }

    const value = {
        underlying: root,
        expiry,
        spot: spotValue,
        strikeCount: strikes,
        oiChangePending: pending,
        rows: window.map(strike => byStrike.get(strike))
    };
    cache.set(cacheKey, { at: deps.now(), value });
    return value;
}
