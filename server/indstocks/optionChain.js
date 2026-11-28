//======================================================
// IndStocks option chain -> open interest per strike, for the OI Profile indicator.
// Uses the SAME per-user session scope as server/indstocks/history.js:
// the caller passes resolveBrokerSessionScope(req, "indstocks"), so one user can never use
// another user's IndStocks session.
//======================================================
import axios from "axios";
import { getAccessToken, getTokenStatus } from "./token.js";
import { canonicalIndexUnderlying } from "../fyers/symbolMaster.js";

const INDSTOCKS_BASE = "https://api.indstocks.com";

function reasonError(message, reason, cause) {
    const error = new Error(message);
    error.fyersReason = reason;
    if (cause) error.cause = cause;
    return error;
}

export async function getIndstocksOiProfile({ underlying, strikeCount }, scope) {
    const root = canonicalIndexUnderlying(underlying);
    const strikes = Math.min(50, Math.max(1, Math.floor(Number(strikeCount)) || 40));

    // IndStocks API endpoint for option chain with OI
    const url = `${INDSTOCKS_BASE}/option-chain`;

    const accessToken = getAccessToken(scope);
    if (!accessToken) {
        throw reasonError(
            "IndStocks access token is missing. Complete login via /api/indstocks/connect, then retry.",
            "SESSION_EXPIRED"
        );
    }

    try {
        const response = await axios.get(url, {
            params: {
                underlying: root,
                strikes: strikes,
                oi: "1"  // Request OI data
            },
            headers: {
                "Authorization": `Bearer ${accessToken}`,
                "Content-Type": "application/json"
            },
            timeout: 15000
        });

        const data = response.data || {};

        // Expected shape: { result: [{ strike, ceOi, ceOiChg, peOi, peOiChg }] }
        const rows = (data?.result ?? data?.strikes ?? [])
            .map(r => ({
                strike: r?.strike ?? r?.strikePrice ?? 0,
                ceOi: r?.ceOi ?? 0,
                ceOiChg: r?.ceOiChg ?? 0,
                peOi: r?.peOi ?? 0,
                peOiChg: r?.peOiChg ?? 0,
            }))
            .filter(r => r.strike > 0);

        if (!rows.length) {
            throw new Error("IndStocks returned no OI contracts");
        }

        // Determine expiry from first row or "nearest"
        const expiry = data?.expiry ?? rows[0]?.expiry ?? "nearest";

        // Determine spot price
        const spot = data?.spotPrice ?? data?.underlying ?? root;

        return { underlying: root, expiry, spot, rows };
    } catch (error) {
        if (error?.fyersReason) throw error;
        const status = error?.response?.status;
        if (status === 401 || status === 403) {
            throw reasonError(
                `IndStocks rejected the access token (HTTP ${status}). Complete the interactive login via /api/indstocks/connect, then retry.`,
                "SESSION_EXPIRED",
                error
            );
        }
        throw reasonError(
            `IndStocks option chain request failed: ${error?.message ?? "unknown error"}`,
            "REQUEST_FAILED",
            error
        );
    }
}