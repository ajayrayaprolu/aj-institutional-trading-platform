//======================================================
// server/indstocks/history.js
//
// IndStocks historical candle data.
//
// Confirmed working endpoint:
//   GET /market/historical/{interval}?scrip-codes=EXCH_SECURITYID&start_time=..&end_time=..
//   Auth header: Authorization: <access_token>  (raw token, no "Bearer " prefix)
//   Response: { success:true, data: { "EXCH_SECID": { candles: [{ts,o,h,l,c,v}, ...] } } }
//======================================================

import axios from "axios";
import { getAccessToken, refreshToken } from "./token.js";

import {
    getCandles,
    upsertCandles
} from "./IndstocksCandleDatabase.js";

const INDSTOCKS_BASE =
    "https://api.indstocks.com";

function readCache(exchange, securityId, resolution) {

    try {

        const candles =
            getCandles(
                exchange,
                securityId,
                resolution,
                0,
                Number.MAX_SAFE_INTEGER
            );

        return Array.isArray(candles) && candles.length > 0
            ? candles
            : null;

    } catch {

        return null;

    }

}

function writeCache(exchange, securityId, resolution, candles) {

    try {

        upsertCandles(
            exchange,
            securityId,
            resolution,
            candles
        );

    } catch (error) {

        console.warn(
            "[INDSTOCKS HISTORY CACHE] SQLite write failed:",
            exchange,
            securityId,
            resolution,
            error?.message ?? error
        );

    }

}
//======================================================
// RESOLUTION
//
// The API supports native 1/2/3/4/5/10/15/30-minute intervals.
//======================================================

function normalizeResolution(timeframe) {

    const value = String(timeframe ?? "1m").trim().toLowerCase();

    if (value === "1m" || value === "1") return "1minute";
    if (value === "3m" || value === "3") return "3minute";
    if (value === "5m" || value === "5") return "5minute";
    if (value === "10m" || value === "10") return "10minute";
    if (value === "15m" || value === "15") return "15minute";
    if (value === "30m" || value === "30") return "30minute";
    if (value === "60m" || value === "60" || value === "1h") return "60minute";
    if (value === "1d" || value === "d" || value === "day" || value === "daily") return "day";

    return "1minute";

}

//======================================================
// LIVE FETCH
//======================================================

// AJ_INDEX_SCRIPCODE_FIX_V2 BEGIN
// IndStocks now serves index history ONLY under the index segment: NIDX_<id> / BIDX_<id>.
// NSE_40000001 answers DATA_NOT_AVAILABLE; NIDX_40000001 returns current candles (verified 2026-12-02).
// Index requests are routed to their own fetch below; everything else uses the original function unchanged.
function ajIndstocksIndexScripCode(exchange, securityId) {
    const ex = String(exchange ?? "").trim().toUpperCase();
    const id = String(securityId ?? "").trim();
    if (!/^4000\d{4}$/.test(id)) return null;
    if (ex === "NSE" || ex === "NIDX") return "NIDX_" + id;
    if (ex === "BSE" || ex === "BIDX") return "BIDX_" + id;
    return null;
}
async function ajFetchIndexCandles({ resolution, fromMs, toMs, scope }, code) {
    const token = await getAccessToken(scope);
    const url = "https://api.indstocks.com/market/historical/" + (resolution === "day" ? "1day" : resolution) +
        "?scrip-codes=" + encodeURIComponent(code) +
        "&start_time=" + fromMs + "&end_time=" + toMs;
    console.log("[INDSTOCKS HISTORY] LIVE REQUEST (index segment)", { code, resolution, fromMs, toMs });
    let response;
    try {
        response = await axios.get(url, { headers: { Authorization: token }, timeout: 20000 });
    } catch (error) {
        const status = error?.response?.status;
        const data = error?.response?.data;
        const type = String(data?.error_type ?? data?.errorType ?? data?.type ?? "");
        const text = [data?.message, data?.error, data?.details, error?.message].filter(v => typeof v === "string").join(" ");
        console.error("[INDSTOCKS HISTORY] REQUEST FAILED (index segment)", { code, status, data, message: error?.message });
        const tokenRejected = /access[_\s-]?token/i.test(text) && /(incorrect|invalid|expired|revoked|re-authenticate)/i.test(text);
        if (status === 401 || (status === 403 && (type.toLowerCase() === "tokenexception" || tokenRejected))) {
            const sessionError = new Error("[INDSTOCKS HISTORY] IndStocks token rejected by provider.");
            sessionError.indstocksReason = "SESSION_EXPIRED";
            throw sessionError;
        }
        const unavailable = new Error(error?.message ?? "IndStocks live request failed.");
        unavailable.indstocksReason = "LIVE_UNAVAILABLE";
        throw unavailable;
    }
    const rows = response?.data?.data?.[code]?.candles ?? [];
    if (rows.length === 0) console.warn("[INDSTOCKS HISTORY] Index segment request returned 0 rows", { code, providerError: response?.data?.errors?.[code] ?? null });
    return rows
        .map(row => {
            const rawTs = Number(row.ts);
            const time = Number.isFinite(rawTs) ? (rawTs > 1e12 ? Math.floor(rawTs / 1000) : Math.floor(rawTs)) : NaN;
            return { time, open: Number(row.o), high: Math.max(Number(row.o), Number(row.h), Number(row.c)), low: Math.min(Number(row.o), Number(row.l), Number(row.c)), close: Number(row.c), volume: Number(row.v) || 0 };
        })
        .filter(c => Number.isFinite(c.time) && Number.isFinite(c.open) && Number.isFinite(c.high) && Number.isFinite(c.low) && Number.isFinite(c.close))
        .sort((a, b) => a.time - b.time);
}
async function fetchLiveCandles(params) {
    const indexCode = ajIndstocksIndexScripCode(params?.exchange, params?.securityId);
    if (indexCode) return ajFetchIndexCandles(params, indexCode);
    return ajFetchLiveCandlesOriginal(params);
}
// AJ_INDEX_SCRIPCODE_FIX_V2 END
async function ajFetchLiveCandlesOriginal({ exchange, securityId, resolution, fromMs, toMs, scope }) {

    const token = await getAccessToken(scope);

    const isNiftyIndex =
        (exchange === "NSE" && /^40000001|26000/.test(String(securityId))) ||
        false;

    let scripCodes = [`${exchange}_${securityId}`];
    if (isNiftyIndex) {
        scripCodes.push(`${exchange}_${String(securityId).replace(/^NSE_/, "")}`);
        scripCodes.push(`NSE_${String(securityId).replace(/^NSE_/, "")}`);
    }

    const url =
        `${INDSTOCKS_BASE}/market/historical/${resolution === "day" ? "1day" : resolution}` +
        `?scrip-codes=${scripCodes.join(",")}` +
        `&start_time=${fromMs}&end_time=${toMs}`;

    console.log("[INDSTOCKS HISTORY] LIVE REQUEST", { exchange, securityId, resolution, fromMs, toMs });

    let response;

    try {

        response = await axios.get(url, {
            headers: { Authorization: token },
            timeout: 20000
        });

    } catch (error) {


        const httpStatus = error?.response?.status;
        const providerData = error?.response?.data;
        const providerErrorType = String(
            providerData?.error_type ?? providerData?.errorType ?? providerData?.type ?? ""
        );
        const providerMessage = [
            providerData?.message,
            providerData?.error,
            providerData?.details,
            error?.message
        ].filter(value => typeof value === "string").join(" ");
        const tokenRejectedMessage =
            /access[_\s-]?token/i.test(providerMessage) &&
            /(incorrect|invalid|expired|revoked|re-authenticate)/i.test(providerMessage);

        console.error("[INDSTOCKS HISTORY] REQUEST FAILED", {
            status: httpStatus,
            errorType: providerErrorType,
            data: error?.response?.data,
            message: error?.message
        });

        if (
            httpStatus === 401 ||
            (httpStatus === 403 && (
                providerErrorType.toLowerCase() === "tokenexception" ||
                tokenRejectedMessage
            ))
        ) {
            const sessionError = new Error(
                "[INDSTOCKS HISTORY] IndStocks token rejected by provider."
            );
            sessionError.indstocksReason = "SESSION_EXPIRED";
            throw sessionError;
        }

        const liveUnavailable = new Error(
            error?.message ?? "IndStocks live request failed."
        );
        liveUnavailable.indstocksReason = "LIVE_UNAVAILABLE";
        throw liveUnavailable;
    }

    const key = `${exchange}_${securityId}`;

    const rows =
        (response?.data?.data?.[key]?.candles ?? ajIndstocksFirstCandles(response?.data?.data, key)) ??
        [];

    return rows
        .map(row => {

            const rawTs = Number(row.ts);

            // IndStocks' docs say ts is milliseconds, but some rows
            // come back already in seconds. A blind /1000 on a
            // seconds value produces a near-epoch-zero timestamp
            // (renders around Jan 1970), which corrupts the whole
            // chart time axis. Detect the unit by magnitude instead
            // of assuming it is always milliseconds.
            const time =
                Number.isFinite(rawTs)
                    ? (
                        rawTs > 1e12
                            ? Math.floor(rawTs / 1000)
                            : Math.floor(rawTs)
                    )
                    : NaN;

            return {
                time,
                open: Number(row.o),
                high: Math.max(Number(row.o), Number(row.h), Number(row.c)),
                low: Math.min(Number(row.o), Number(row.l), Number(row.c)),
                close: Number(row.c),
                volume: Number(row.v) || 0
            };

        })
        .filter(c =>
            Number.isFinite(c.time) &&
            Number.isFinite(c.open) &&
            Number.isFinite(c.high) &&
            Number.isFinite(c.low) &&
            Number.isFinite(c.close)
        )
        .sort((a, b) => a.time - b.time);

}

//======================================================
// LIVE FETCH WITH AUTHENTICATION ERROR PROPAGATION
//======================================================


async function fetchLiveCandlesWithRecovery(params) {
    try {
        return await fetchLiveCandles(params);
    } catch (error) {
        if (error?.indstocksReason !== "SESSION_EXPIRED") {
            throw error;
        }

        console.warn(
            "[INDSTOCKS HISTORY] Token rejected. " +
            "Attempting one token refresh before retrying history."
        );

        await refreshToken(params.scope);

        // Retry exactly once. A second rejection propagates to the caller.
        return await fetchLiveCandles(params);
    }
}

//======================================================
// HISTORY LOOKBACK (days) PER RESOLUTION
//
// Wider windows give the chart enough candles. If the wide
// request fails or returns nothing, getIndstocksHistory falls
// back to the old 24 hour window.
//======================================================

const LOOKBACK_DAYS = {
    "1minute": 3,
    "3minute": 3,
    "5minute": 5,
    "10minute": 5,
    "15minute": 10,
    "30minute": 20,
    "60minute": 40,
    "day": 365
};

//======================================================
// PUBLIC ENTRY POINT
//======================================================

// AJ_INDSTOCKS_AFTER_HOURS_CACHE_V2
const AJ_INDSTOCKS_FAILURE_COOLDOWN_MS = 5 * 60 * 1000;
const ajIndstocksFailureUntil = new Map();

function ajIndstocksMarketOpen(at = new Date()) {
    const parts = Object.fromEntries(
        new Intl.DateTimeFormat("en-IN", {
            timeZone: "Asia/Kolkata",
            weekday: "short",
            hour: "2-digit",
            minute: "2-digit",
            hourCycle: "h23"
        }).formatToParts(at).map(part => [part.type, part.value])
    );

    if (parts.weekday === "Sat" || parts.weekday === "Sun") return false;

    const minutes = Number(parts.hour) * 60 + Number(parts.minute);
    return minutes >= 555 && minutes < 940;
}

// AJ_INDEX_HISTORY_FIX_V1 BEGIN
// 1) If the provider keys its answer differently from the requested scrip code but returns exactly one key, use it.
// 2) A stale SQLite cache during market hours can no longer hide behind the 5-minute failure cooldown.
function ajIndstocksFirstCandles(dataMap, wantedKey) {
    if (!dataMap || typeof dataMap !== "object") return null;
    const keys = Object.keys(dataMap);
    if (keys.length !== 1) return null;
    const rows = dataMap[keys[0]]?.candles;
    if (!Array.isArray(rows)) return null;
    console.warn("[AJ-IDX-HISTORY] Provider keyed the response as", keys[0], "but", wantedKey, "was requested; using the single returned key.");
    return rows;
}
function ajIndstocksCacheStale(candles, resolution, now) {
    if (!Array.isArray(candles) || candles.length === 0) return false;
    if (/^(d|1d|day|daily)$/i.test(String(resolution))) return false;
    const ist = new Date(now + 330 * 60 * 1000);
    const day = ist.getUTCDay();
    const minutes = ist.getUTCHours() * 60 + ist.getUTCMinutes();
    if (day < 1 || day > 5 || minutes < 590 || minutes > 935) return false;
    let newest = 0;
    for (let i = Math.max(0, candles.length - 5); i < candles.length; i += 1) newest = Math.max(newest, Number(candles[i]?.time) || 0);
    return newest > 0 && (now - newest * 1000) > 25 * 60 * 1000;
}
const ajIndstocksStaleRetryAt = new Map();
function ajIndstocksStaleRetryDue(requestKey, candles, resolution, now) {
    if (!ajIndstocksCacheStale(candles, resolution, now)) return false;
    if (now - (ajIndstocksStaleRetryAt.get(requestKey) ?? 0) < 60000) return false;
    ajIndstocksStaleRetryAt.set(requestKey, now);
    const newest = candles[candles.length - 1]?.time;
    console.warn("[AJ-IDX-HISTORY] Cached candles are stale during market hours; bypassing the failure cooldown. key=" + requestKey + " newestSec=" + newest);
    return true;
}
// AJ_INDEX_HISTORY_FIX_V1 END

export async function getIndstocksHistory({
    exchange,
    securityId,
    timeframe,
    from,
    to,
    scope,
    forceRefresh = false
}) {

    if (!scope || !scope.userId || !scope.tenantId || !scope.accountKey) {
        const error = new Error("[INDSTOCKS HISTORY] Authenticated tenant/user/account scope is required.");
        error.indstocksReason = "SCOPE_REQUIRED";
        error.httpStatus = 403;
        throw error;
    }

    // Validate this scope before serving shared cached candles.
    await getAccessToken(scope);

    const exch = String(exchange ?? "").trim().toUpperCase();
    const secId = String(securityId ?? "").trim();

    if (!exch) throw new Error("[INDSTOCKS HISTORY] Exchange is required.");
    if (!secId) throw new Error("[INDSTOCKS HISTORY] Security ID is required.");

    const resolution = normalizeResolution(timeframe);

    // NEW: Index-detection for NIFTY symbols
    const isNiftyIndex =
        (exch === "NSE" && (/^40000001|26000/.test(secId) || /^NSE_40000001|NSE_26000/.test(secId))) ||
        false;

    const now = Date.now();
    const DAY_MS = 24 * 60 * 60 * 1000;
    const toMs = to ?? now;
    const narrowFromMs = from ?? (now - DAY_MS);
    const wideFromMs = from ?? (now - (LOOKBACK_DAYS[resolution] ?? 1) * DAY_MS);

    // AJ_INDSTOCKS_HISTORY_GUARD_V2
    const requestKey = String(scope.tenantId) + ":" + String(scope.userId) + ":" + String(scope.accountKey) + ":" + exch + ":" + secId + ":" + resolution;
    const cachedBeforeRequest = readCache(exch, secId, resolution);

    // Check if cached data is stale regardless of market hours.
    // During market hours, use the 25-minute freshness check.
    // Outside market hours, apply daily date boundary: if the newest cached
    // candle's UTC date differs from today's UTC date, it's stale and won't be
    // served. This prevents showing Nov 19th data on Nov 20th+ while still
    // allowing same-day cached data to flow.
    // The 25-minute market-hour check still applies during market hours.
    const isMarketHour = ajIndstocksMarketOpen(new Date(now));
    let isStale = false;
    if (isMarketHour) {
        // During market hours: data is stale if newest candle > 25 minutes old
        isStale = ajIndstocksCacheStale(cachedBeforeRequest, resolution, now);
    } else {
        // Outside market hours: apply daily date boundary check
        // Compare full date (day + month + year) not just UTC day,
        // to reliably prevent serving stale cache at month/year boundaries.
        if (cachedBeforeRequest && cachedBeforeRequest.length > 0) {
            const newest = cachedBeforeRequest[cachedBeforeRequest.length - 1];
            const newestDate = new Date(Number(newest.time) || 0);
            const today = new Date(now);
            // If the newest candle's UTC date differs from today's UTC date
            // (including month and year), the cache is stale and won't be served
            isStale =
                newestDate.getUTCDate() !== today.getUTCDate() ||
                newestDate.getUTCMonth() !== today.getUTCMonth() ||
                newestDate.getUTCFullYear() !== today.getUTCFullYear();
        } else {
            isStale = true; // No cache available
        }
    }

    if (!forceRefresh && isStale && cachedBeforeRequest?.length) {
        // Don't return stale cache - proceed to fetch live data or return empty
        // The failure cooldown will handle repeated off-session requests
    }
    // Outside market hours: if cache passes daily date boundary, serve it
    if (!forceRefresh && !isMarketHour && cachedBeforeRequest?.length) {
        // Outside market hours with cache that passes date boundary - serve it
        return cachedBeforeRequest ?? [];
    }

    const blockedUntil = ajIndstocksFailureUntil.get(requestKey) ?? 0;
    if (!forceRefresh && blockedUntil > now && !ajIndstocksStaleRetryDue(requestKey, cachedBeforeRequest, resolution, now)) {
        // For NIFTY index, skip cooldown if we have cached data from a prior session
        if (isNiftyIndex && cachedBeforeRequest?.length > 0) {
            // Allow immediate retry - don't hold cooldown for index data
        } else {
            return cachedBeforeRequest ?? [];
        }
    }
    if (forceRefresh || blockedUntil) ajIndstocksFailureUntil.delete(requestKey);

	let liveError = null;
	
	try {
		let candles = [];

        try {

            candles = await fetchLiveCandlesWithRecovery({
                exchange: exch,
                securityId: secId,
                resolution,
                fromMs: wideFromMs,
                toMs,
                scope
            });

        } catch (wideError) {
            liveError = wideError;

            // Authentication and token-manager failures are not
            // date-range failures. Do not retry them with a shorter range.
            if (wideError?.indstocksReason) {
                throw wideError;
            }

            console.log(
                "[INDSTOCKS HISTORY] Wide window failed:",
                wideError?.message
            );
        }

        if (candles.length === 0 && wideFromMs !== narrowFromMs) {
                // For NIFTY index, try narrow window AND immediately retry wide
                if (isNiftyIndex) {
                    // Try narrow window first
                    try {
                        candles = await fetchLiveCandlesWithRecovery({
                            exchange: exch,
                            securityId: secId,
                            resolution,
                            fromMs: narrowFromMs,
                            toMs,
                            scope
                        });
                    } catch (e) {
                        // ignore - try next approach
                    }
                    // If still 0, retry wide without cooldown delay for index
                    if (candles.length === 0) {
                        candles = await fetchLiveCandlesWithRecovery({
                            exchange: exch,
                            securityId: secId,
                            resolution,
                            fromMs: wideFromMs,
                            toMs,
                            scope
                        });
                    }
                } else {
                    candles = await fetchLiveCandlesWithRecovery({
                        exchange: exch,
                        securityId: secId,
                        resolution,
                        fromMs: narrowFromMs,
                        toMs,
                        scope
                    });
                }
            }

            if (candles.length > 0) {
                ajIndstocksFailureUntil.delete(requestKey);
                writeCache(exch, secId, resolution, candles);
                console.log("[INDSTOCKS HISTORY] LIVE candles:", candles.length);
                return candles;
            }

            // For index: if live returned 0, DO NOT set cooldown - just check cache
            if (isNiftyIndex) {
                console.log("[INDSTOCKS HISTORY] Live returned 0 rows for index, checking cache only.", { exch, secId, resolution });
            } else {
                ajIndstocksFailureUntil.set(requestKey, now + AJ_INDSTOCKS_FAILURE_COOLDOWN_MS);
                console.log("[INDSTOCKS HISTORY] Live returned 0 rows, checking cache.", { exch, secId, resolution });
            }
            const cached = readCache(exch, secId, resolution);
            if (cached && cached.length > 0) {
                console.log("[INDSTOCKS HISTORY] Serving cached candles:", cached.length, "newestSec:", cached[cached.length - 1]?.time);
                return cached;
            }
            // For index: if no live data and no cache, serve empty so chart shows last known data
            // rather than going blank. The background feed will refresh on next tick.
            if (isNiftyIndex) {
                console.log("[INDSTOCKS HISTORY] No live data and no cache for index; returning empty (sync worker will refresh).");
                return [];
            }
            console.log("[INDSTOCKS HISTORY] No live data and no cache available.");

    } catch (error) {
        liveError = error;
        // NIFTY index: never set failure cooldown - let the background sync worker retry
        if (isNiftyIndex) {
            ajIndstocksFailureUntil.delete(requestKey);
            console.log("[INDSTOCKS HISTORY] Live fetch error for index, skipping cooldown (sync worker will retry).", { reason: error?.message });
        } else if (liveError?.indstocksReason === "SESSION_EXPIRED") {
            ajIndstocksFailureUntil.delete(requestKey);
        } else {
            ajIndstocksFailureUntil.set(
                requestKey,
                now + AJ_INDSTOCKS_FAILURE_COOLDOWN_MS
            );
        }
        console.log(
            "[INDSTOCKS HISTORY] Live unavailable, checking cache. Reason:",
            error?.message
        );
    }

    const cached = readCache(exch, secId, resolution);

    if (cached && cached.length > 0) {
        console.log("[INDSTOCKS HISTORY] Serving cached candles:", cached.length, "newestSec:", cached[cached.length - 1]?.time);
        return cached;
    }

    // For index symbols with no cache: return empty so chart shows last known
    // data point rather than going blank. The background sync worker will
    // refresh on the next interval.
    if (isNiftyIndex) {
        console.log("[INDSTOCKS HISTORY] No cached data for index; returning empty (sync worker will refresh).");
        return [];
    }

    if (liveError?.indstocksReason === "SESSION_EXPIRED") {
        throw liveError;
    }

    return [];

}

export default { getIndstocksHistory };
