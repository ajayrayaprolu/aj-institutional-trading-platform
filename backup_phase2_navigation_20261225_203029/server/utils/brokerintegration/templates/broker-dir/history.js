// File : server/__id__/history.js
// AJ_BROKER_ORCHESTRATOR:__id__  (generated from scripts/broker-orchestrator/templates/server/history.js)
//
// POST https://api.dhan.co/v2/charts/intraday   { securityId, exchangeSegment, instrument, interval, oi, fromDate, toDate }
//      interval: 1 | 5 | 15 | 25 | 60   (max 90 days per call)
// POST https://api.dhan.co/v2/charts/historical { securityId, exchangeSegment, instrument, expiryCode, oi, fromDate, toDate }  (daily)
// Response: parallel arrays open/high/low/close/volume/timestamp(epoch seconds)/open_interest.
// Data APIs need an active Data API subscription (DH-902 / 806 otherwise). Rate limit: 5 req/s.
//
// Candles returned to the app: [{ time (epoch seconds), open, high, low, close, volume }] ascending.
import axios from "axios";
import { getAccessToken, getClientId, refreshToken } from "./token.js";
import { getCandles, upsertCandles } from "./__Pascal__CandleDatabase.js";
import { get__Pascal__ContractBySymbol, SEGMENT_BY_EXCHANGE } from "./symbolMaster.js";

const API_BASE = process.env.__UPPER___API_BASE_URL || "https://api.dhan.co/v2";
const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_CHUNK_DAYS = 90;
const MIN_GAP_MS = 220; // 5 req/s data-API limit

// requested timeframe -> { native: dhan interval or "D", factor: aggregate factor over native }
const TIMEFRAMES = {
    "1": { native: "1", factor: 1 }, "2": { native: "1", factor: 2 }, "3": { native: "1", factor: 3 }, "4": { native: "1", factor: 4 },
    "5": { native: "5", factor: 1 }, "10": { native: "5", factor: 2 },
    "15": { native: "15", factor: 1 }, "25": { native: "25", factor: 1 },
    "30": { native: "15", factor: 2 }, "60": { native: "60", factor: 1 },
    "120": { native: "60", factor: 2 }, "240": { native: "60", factor: 4 },
    "D": { native: "D", factor: 1 },
};
const LOOKBACK_DAYS = { "1": 5, "2": 5, "3": 7, "4": 7, "5": 10, "10": 15, "15": 20, "25": 30, "30": 30, "60": 60, "120": 90, "240": 120, "D": 365 };

export function normalizeResolution(timeframe) {
    const v = String(timeframe ?? "1m").trim().toLowerCase();
    if (["d", "1d", "day", "daily"].includes(v)) return "D";
    const h = v.match(/^(\d+)\s*h(?:our)?s?$/); if (h) return String(Number(h[1]) * 60);
    const m = v.match(/^(\d+)\s*m?(?:in(?:ute)?s?)?$/);
    if (m && TIMEFRAMES[String(Number(m[1]))]) return String(Number(m[1]));
    const err = new Error(`[__UPPER__ HISTORY] Unsupported timeframe "${timeframe}".`); err.__id__Reason = "BAD_TIMEFRAME"; err.httpStatus = 400; throw err;
}

let lastCall = 0, chain = Promise.resolve();
function throttled(fn) {
    const run = chain.then(async () => { const wait = Math.max(0, lastCall + MIN_GAP_MS - Date.now()); if (wait) await new Promise((r) => setTimeout(r, wait)); lastCall = Date.now(); return fn(); });
    chain = run.catch(() => {}); return run;
}

function istDate(ms) {
    const p = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
    return `${p.year}-${p.month}-${p.day}`;
}

function mapError(error, resource) {
    const status = error?.response?.status, body = error?.response?.data ?? {};
    const code = String(body?.errorCode ?? body?.data?.["800"] ?? Object.keys(body?.data ?? {})[0] ?? "");
    const text = [body?.errorMessage, body?.message, error?.message].filter((x) => typeof x === "string").join(" ");
    let reason = "REQUEST_FAILED", http = 502;
    if (status === 401 || status === 403 && /DH-901/.test(code) || ["DH-901", "807", "808", "809", "810"].includes(code)) { reason = "SESSION_EXPIRED"; http = 401; }
    else if (["DH-902", "806"].includes(code) || status === 403) { reason = "DATA_API_NOT_SUBSCRIBED"; http = 403; }
    else if (status === 429 || ["DH-904", "805", "RL001"].includes(code)) { reason = "RATE_LIMITED"; http = 429; }
    else if (["DH-905", "811", "812", "813", "814"].includes(code) || status === 400) { reason = "REQUEST_REJECTED"; http = 422; }
    else if (["DH-907"].includes(code)) { reason = "NO_DATA"; http = 404; }
    const err = new Error(`[__UPPER__ HISTORY] ${resource} failed${code ? ` (${code})` : status ? ` (HTTP ${status})` : ""}: ${text.slice(0, 160)}`);
    err.__id__Reason = reason; err.httpStatus = http; err.dhanCode = code || undefined; return err;
}

function toCandles(data) {
    const t = data?.timestamp ?? data?.start_Time ?? [];
    if (!Array.isArray(t)) return [];
    const out = [];
    for (let i = 0; i < t.length; i++) {
        const time = Math.floor(Number(t[i]));
        const open = Number(data.open?.[i]), high = Number(data.high?.[i]), low = Number(data.low?.[i]), close = Number(data.close?.[i]);
        if (![time, open, high, low, close].every(Number.isFinite)) continue;
        out.push({ time, open, high, low, close, volume: Number(data.volume?.[i] ?? 0) || 0 });
    }
    return out;
}

async function post(path, body, scope, retried = false) {
    let token = await getAccessToken(scope);
    try {
        const response = await throttled(() => axios.post(`${API_BASE}${path}`, body, {
            timeout: 20000, headers: { "access-token": token, "client-id": getClientId(scope), "Content-Type": "application/json", Accept: "application/json" },
        }));
        return response.data;
    } catch (error) {
        const mapped = mapError(error, path);
        if (mapped.__id__Reason === "SESSION_EXPIRED" && !retried) { try { await refreshToken(scope); return post(path, body, scope, true); } catch { /* fall through */ } }
        throw mapped;
    }
}

function aggregate(candles, factor, bucketSeconds, anchorSeconds = 33300) {
    if (factor <= 1) return candles;
    const out = []; let cur = null;
    for (const c of candles) {
        const bucket = Math.floor((c.time + 19800 - anchorSeconds) / bucketSeconds) * bucketSeconds + anchorSeconds - 19800; // align to session open (09:15 IST; MCX 09:00)
        if (!cur || cur.time !== bucket) { if (cur) out.push(cur); cur = { ...c, time: bucket }; }
        else { cur.high = Math.max(cur.high, c.high); cur.low = Math.min(cur.low, c.low); cur.close = c.close; cur.volume += c.volume; }
    }
    if (cur) out.push(cur);
    return out;
}

async function fetchRange({ segment, securityId, instrument, native, fromMs, toMs, scope }) {
    const all = [];
    if (native === "D") {
        const data = await post("/charts/historical", { securityId, exchangeSegment: segment, instrument, expiryCode: 0, oi: false, fromDate: istDate(fromMs), toDate: istDate(toMs + DAY_MS) }, scope);
        return toCandles(data);
    }
    for (let start = fromMs; start <= toMs; start += MAX_CHUNK_DAYS * DAY_MS) {
        const end = Math.min(toMs, start + MAX_CHUNK_DAYS * DAY_MS);
        const data = await post("/charts/intraday", { securityId, exchangeSegment: segment, instrument, interval: native, oi: false, fromDate: istDate(start), toDate: istDate(end + DAY_MS) }, scope);
        all.push(...toCandles(data));
    }
    return all;
}

export async function get__Pascal__History({ exchange, securityId, timeframe, from, to, scope, forceRefresh = false }) {
    if (!scope?.userId || !scope?.tenantId || !scope?.accountKey) {
        const e = new Error("[__UPPER__ HISTORY] Authenticated tenant/user/account scope is required."); e.__id__Reason = "SCOPE_REQUIRED"; e.httpStatus = 403; throw e;
    }
    await getAccessToken(scope); // validate this scope before serving shared cached candles
    const exch = String(exchange ?? "").trim().toUpperCase(), secId = String(securityId ?? "").trim();
    if (!exch) throw new Error("[__UPPER__ HISTORY] Exchange is required.");
    if (!secId) throw new Error("[__UPPER__ HISTORY] Security ID is required.");
    const segment = SEGMENT_BY_EXCHANGE[exch];
    if (!segment) throw new Error(`[__UPPER__ HISTORY] Unsupported exchange "${exch}".`);
    const resolution = normalizeResolution(timeframe), { native, factor } = TIMEFRAMES[resolution];
    const contract = get__Pascal__ContractBySymbol(`${exch}_${secId}`);
    const instrument = contract?.instrumentName || (exch.endsWith("IDX") ? "INDEX" : exch === "NFO" || exch === "BFO" ? "OPTIDX" : exch === "MCX" ? "FUTCOM" : "EQUITY");

    const now = Date.now(), toMs = Number.isFinite(Number(to)) ? Number(to) : now;
    const fromMs = Number.isFinite(Number(from)) ? Number(from) : now - (LOOKBACK_DAYS[resolution] ?? 5) * DAY_MS;
    const bucketSeconds = Number(resolution === "D" ? 86400 : resolution) * 60;
    const cacheKey = resolution;
    const readCache = () => { try { return getCandles(exch, secId, cacheKey, Math.floor(fromMs / 1000), Math.floor(toMs / 1000)); } catch { return []; } };

    let cached = readCache();
    const lastCached = cached.length ? cached[cached.length - 1].time * 1000 : 0;
    const firstCached = cached.length ? cached[0].time * 1000 : 0;
    const needsHead = !cached.length || firstCached - fromMs > 2 * DAY_MS;      // missing older data
    const needsTail = !cached.length || toMs - lastCached > bucketSeconds * 2000; // stale tail
    if (!forceRefresh && cached.length && !needsHead && !needsTail) return cached;

    try {
        const fetchFrom = forceRefresh || needsHead ? fromMs : Math.max(fromMs, lastCached - DAY_MS);
        const raw = await fetchRange({ segment, securityId: secId, instrument, native, fromMs: fetchFrom, toMs, scope });
        const candles = aggregate(raw.sort((a, b) => a.time - b.time), factor, bucketSeconds, exch === "MCX" ? 32400 : 33300).filter((c) => c.time * 1000 >= fromMs && c.time * 1000 <= toMs + DAY_MS);
        if (candles.length) { try { upsertCandles(exch, secId, cacheKey, candles); } catch (e) { console.warn("[__UPPER__ HISTORY CACHE] write failed:", e?.message ?? e); } }
        const merged = readCache();
        return merged.length ? merged : candles;
    } catch (error) {
        // Serve what we have if the broker is unavailable, but never hide an auth problem on an empty cache.
        if (cached.length && !["SESSION_EXPIRED", "SCOPE_REQUIRED"].includes(error?.__id__Reason)) return cached;
        throw error;
    }
}
export default { get__Pascal__History };
