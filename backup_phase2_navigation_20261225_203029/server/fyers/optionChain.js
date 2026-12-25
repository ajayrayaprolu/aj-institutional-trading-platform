//======================================================
// server/fyers/optionChain.js
//
// FYERS option chain -> open interest per strike, for the OI Profile indicator.
//   GET https://api-t1.fyers.in/data/options-chain-v3
//        ?symbol=NSE:NIFTY50-INDEX&strikecount=40&timestamp=
//
// Uses the SAME per-user session scope as server/fyers/history.js:
// the caller passes fyersSessionScope(req, "fyers"), so one user can never use
// another user's FYERS session. An empty timestamp returns the nearest expiry.
//======================================================
import axios from "axios";
import { getAppId, getAccessToken } from "./token.js";
import { normalizeOiChain } from "./oiChainNormalize.js";

const FYERS_DATA_BASE = "https://api-t1.fyers.in/data";
const REQUEST_TIMEOUT_MS = 15000;
const CACHE_TTL_MS = 20000;          // protects the FYERS rate limit when several charts poll

export const FYERS_INDEX_SYMBOL = {
    NIFTY: "NSE:NIFTY50-INDEX",
    BANKNIFTY: "NSE:NIFTYBANK-INDEX",
    FINNIFTY: "NSE:FINNIFTY-INDEX",
    MIDCPNIFTY: "NSE:MIDCPNIFTY-INDEX",
    SENSEX: "BSE:SENSEX-INDEX",
    BANKEX: "BSE:BANKEX-INDEX"
};

export function canonicalIndexUnderlying(value) {
    const root = String(value ?? "").trim().toUpperCase()
        .replace(/^(?:BSE|NSE|NFO|BFO|MCX|FYERS|ALICEBLUE|INDSTOCKS|ZERODHA|DHAN)\s*:/, "")
        .replace(/\s+/g, " ").trim();
    if (["NIFTY 50", "NIFTY50", "NIFTY"].includes(root)) return "NIFTY";
    if (["NIFTY BANK", "BANK NIFTY", "NIFTYBANK", "BANKNIFTY", "NIFTY BANK INDEX"].includes(root)) return "BANKNIFTY";
    if (["BSE SENSEX", "SENSEX 30", "SENSEX"].includes(root)) return "SENSEX";
    if (["FINNIFTY", "NIFTY FIN SERVICE", "NIFTY FINANCIAL SERVICES"].includes(root)) return "FINNIFTY";
    if (["MIDCPNIFTY", "NIFTY MIDCAP SELECT", "NIFTY MID SELECT"].includes(root)) return "MIDCPNIFTY";
    if (root === "BANKEX") return "BANKEX";
    return root;
}

function reasonError(message, reason, cause) {
    const error = new Error(message);
    error.fyersReason = reason;
    if (cause) error.cause = cause;
    return error;
}

const cache = new Map();
const defaultDeps = { http: axios, getAppId, getAccessToken, now: () => Date.now() };

export async function getFyersOiProfile({ underlying, strikeCount }, scope, deps = defaultDeps) {
    const root = canonicalIndexUnderlying(underlying);
    const symbol = FYERS_INDEX_SYMBOL[root];
    if (!symbol) {
        throw reasonError(
            `OI Profile supports index charts only (${Object.keys(FYERS_INDEX_SYMBOL).join(", ")}). Got "${underlying}".`,
            "UNSUPPORTED_UNDERLYING"
        );
    }

    const appId = deps.getAppId(scope);
    const accessToken = deps.getAccessToken(scope);
    if (!appId || !accessToken) {
        throw reasonError(
            "FYERS access token is missing. Complete login via /api/fyers/login.",
            "SESSION_EXPIRED"
        );
    }

    const strikes = Math.min(50, Math.max(1, Math.floor(Number(strikeCount)) || 40));
    const key = `${scope.tenantId}:${scope.userId}:${scope.accountKey}:${symbol}:${strikes}`;
    const hit = cache.get(key);
    if (hit && deps.now() - hit.at < CACHE_TTL_MS) return hit.value;

    let response;
    try {
        response = await deps.http.get(`${FYERS_DATA_BASE}/options-chain-v3`, {
            params: { symbol, strikecount: strikes, timestamp: "" },
            headers: { Authorization: `${appId}:${accessToken}` },
            timeout: REQUEST_TIMEOUT_MS
        });
    } catch (error) {
        const status = error?.response?.status;
        if (status === 401 || status === 403 || Number(error?.response?.data?.code) === -16) {
            throw reasonError(
                `FYERS rejected the access token (HTTP ${status ?? "auth"}). Complete the interactive login via /api/fyers/login, then retry.`,
                "SESSION_EXPIRED",
                error
            );
        }
        const providerMessage = error?.response?.data?.message;
        throw reasonError(
            providerMessage
                ? `FYERS option chain rejected the request: ${providerMessage}`
                : `FYERS option chain request failed: ${error?.message ?? "unknown error"}`,
            providerMessage ? "REQUEST_REJECTED" : "REQUEST_FAILED",
            error
        );
    }

    const body = response?.data;
    if (!body || String(body.s ?? "").toLowerCase() !== "ok") {
        throw reasonError(
            `FYERS option chain: ${body?.message ?? "unexpected response"}`,
            "REQUEST_REJECTED"
        );
    }

    let profile;
    try {
        profile = normalizeOiChain(body.data);
    } catch (error) {
        throw reasonError(error.message, "BAD_RESPONSE_FORMAT", error);
    }

    const value = { underlying: root, symbol, strikeCount: strikes, ...profile };
    cache.set(key, { at: deps.now(), value });
    return value;
}
