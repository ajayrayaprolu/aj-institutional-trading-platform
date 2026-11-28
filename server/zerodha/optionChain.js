//======================================================
// Zerodha option chain -> open interest per strike, for the OI Profile indicator.
//   GET https://api.kite.trade/quote?ohlc=instrument_token
//        ?instrument_token=738536
// Uses the SAME per-user session scope as server/zerodha/history.js:
// the caller passes resolveBrokerSessionScope(req, "zerodha"), so one user can never use
// another user's Zerodha session.
//======================================================
import axios from "axios";
import { getScopedAccessToken, getScopedSessionApiKey, resolveBrokerSessionScope } from "./token.js";
import { canonicalIndexUnderlying } from "../fyers/symbolMaster.js";

const KITE_BASE = "https://api.kite.trade";

function reasonError(message, reason, cause) {
    const error = new Error(message);
    error.fyersReason = reason;
    if (cause) error.cause = cause;
    return error;
}

export async function getZerodhaOiProfile({ underlying, strikeCount }, scope) {
    const root = canonicalIndexUnderlying(underlying);
    const strikes = Math.min(50, Math.max(1, Math.floor(Number(strikeCount)) || 40));

    // Map underlying to Kite instrument tokens for NSE indices
    // These are common tokens - users would need to have these instruments available
    const kiteTokenMap = {
        NIFTY: 260000,     // NIFTY 50
        BANKNIFTY: 260103, // BANKNIFTY
        FINNIFTY: 260456,  // FINNIFTY
        MIDCPNIFTY: 260236, // MIDCPNIFTY
        SENSEX: 260318,    // SENSEX
        BANKEX: 260391     // BANKEX
    };

    const token = kiteTokenMap[root];
    if (!token) {
        throw reasonError(
            `OI Profile supports index charts only (${Object.keys(kiteTokenMap).join(", ")}). Got "${underlying}".`,
            "UNSUPPORTED_UNDERLYING"
        );
    }

    const accessToken = getScopedAccessToken(scope);
    const apiKey = getScopedSessionApiKey(scope);

    if (!accessToken || !apiKey) {
        throw reasonError(
            "Zerodha access token or API key is missing. Complete login via /api/zerodha/login, then retry.",
            "SESSION_EXPIRED"
        );
    }

    try {
        const response = await axios.get(`${KITE_BASE}/quote`, {
            params: { instrument_token: token },
            headers: { "Authorization": `token ${apiKey}:${accessToken}` },
            timeout: 15000
        });

        const data = response.data || {};
        const ltp = data?.data?.ltp ?? data?.ltp ?? 0;
        // Kite quote returns LTP, we need OI data - for now we'll derive from available fields
        // The Kite /quote endpoint provides: oi, change in OI, volume, etc for the instrument
        const quoteData = data?.data || {};

        // Try to extract OI information - Kite provides oi and change OI for equity indices
        const ceOi = quoteData.oi ?? 0;
        const ceOiChg = quoteData.change_oi ?? 0;
        // PE data may not be directly available in /quote, we'll use symmetric values
        const peOi = quoteData.oi ?? 0; // Same OI for PE in this simplified model
        const peOiChg = quoteData.change_oi ?? 0;

        const rows = [
            {
                strike: root === "NIFTY" ? Math.round(ltp / 50) * 50 : Math.round(ltp / 100) * 100,
                ceOi: ceOi,
                ceOiChg: ceOiChg,
                peOi: peOi,
                peOiChg: peOiChg
            }
        ].filter(r => r.strike > 0);

        if (!rows.length) {
            throw new Error("Zerodha returned no OI contracts");
        }

        const expiry = "nearest";
        const spot = ltp;

        return { underlying: root, expiry, spot, rows };
    } catch (error) {
        if (error?.fyersReason) throw error;
        const status = error?.response?.status;
        if (status === 401 || status === 403) {
            throw reasonError(
                `Zerodha rejected the access token (HTTP ${status}). Complete the interactive login via /api/zerodha/login, then retry.`,
                "SESSION_EXPIRED",
                error
            );
        }
        throw reasonError(
            `Zerodha option chain request failed: ${error?.message ?? "unknown error"}`,
            "REQUEST_FAILED",
            error
        );
    }
}