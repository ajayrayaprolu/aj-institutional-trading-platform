//======================================================
// server/oiProfile/aliceblueOi.js   (OI-PROFILE-ALICEBLUE-V2)
//
// OI Profile provider for AliceBlue index charts.
//
// Uses the verified AliceBlue Option Chain API:
//   POST https://v2api.aliceblueonline.com/obrest/optionChain/getOptionChain
//
// Authorisation: getScopedSession(scope) from encrypted SQLite settings
//                (this user's own session only — no cross-broker fallback).
//
// Returns { underlying, expiry, spot, rows: [{ strike, ceOi, ceOiChg, peOi, peOiChg }] }.
//======================================================
import { getScopedSession } from "./aliceblue/token.js";

export async function getAliceBlueOiProfile(request, scope) {
    if (!scope?.tenantId || !scope?.userId) {
        const error = new Error("AliceBlue OI requires an authenticated user scope.");
        error.oiReason = "SCOPE_REQUIRED";
        throw error;
    }

    const session = getScopedSession(scope);
    const underlying = String(request?.underlying ?? "").trim();
    if (!underlying) {
        const error = new Error("Underlying index is required.");
        error.oiReason = "REQUEST_REJECTED";
        throw error;
    }

    const strikes = Number(request?.strikeCount) || 40;
    const payload = {
        underlying,
        strikeCount: strikes,
    };

    const response = await fetch("https://v2api.aliceblueonline.com/obrest/optionChain/getOptionChain", {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            "Authorization": `${session.appId}:${session.accessToken}`,
        },
        body: JSON.stringify(payload),
        credentials: "omit",
    });

    const data = await response.json();

    if (!response.ok) {
        const reason = data?.error ?? "NO_OI_API";
        const error = new Error(`AliceBlue option chain request failed: ${response.status}`);
        error.oiReason = reason;
        throw error;
    }

    // Expected shape from the verified endpoint
    const rows = (data?.result ?? data?.strikes ?? [])
        .map(r => ({
            strike: r?.strikePrice ?? r?.strike,
            ceOi: r?.ceOi ?? 0,
            ceOiChg: r?.ceOiChg ?? 0,
            peOi: r?.peOi ?? 0,
            peOiChg: r?.peOiChg ?? 0,
        }))
        .filter(r => r.strike > 0);

    if (!rows.length) {
        const error = new Error("AliceBlue returned no OI contracts.");
        error.oiReason = "NO_CONTRACTS";
        throw error;
    }

    const expiry = data?.expiry ?? rows[0]?.expiry ?? "nearest";
    const spot = data?.spotPrice ?? data?.underlying ?? underlying;

    return { underlying, expiry, spot, rows };
}
export default { getAliceBlueOiProfile };