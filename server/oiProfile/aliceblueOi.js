//======================================================
// server/oiProfile/aliceblueOi.js   (OI-PROFILE-ALICEBLUE-V1)
//
// OI Profile provider for AliceBlue index charts.
//
// To enable: use getScopedSession(scope) from
// server/aliceblue/token.js (this user's session only) to authorize calls
// to the Alice Blue Option Chain API. Returns
// { underlying, expiry, spot, rows: [{ strike, ceOi, ceOiChg, peOi, peOiChg }] }.
//
// The Alice Blue Option Chain endpoint:
//   POST {{BASE_URL}}/obrest/optionChain/getOptionChain
// Docs: https://v2api.aliceblueonline.com/Option%20Chain
//======================================================

import axios from "axios";
import { getScopedSession } from "../aliceblue/token.js";

const ALICEBLUE_BASE_URL = "https://v2api.aliceblueonline.com";
const OPTION_CHAIN_ENDPOINT = "/obrest/optionChain/getOptionChain";

export async function getAliceBlueOiProfile(request, scope) {
    if (!scope?.tenantId || !scope?.userId) {
        const error = new Error("AliceBlue OI requires an authenticated user scope.");
        error.oiReason = "SCOPE_REQUIRED";
        throw error;
    }

    // Build authenticated headers: appId:accessToken format
    const session = getScopedSession(scope);
    if (!session?.userSession) {
        const error = new Error("AliceBlue session not found. User must log in first.");
        error.oiReason = "NO_OI_API";
        throw error;
    }

    const appId = session.appCode || "";
    const accessToken = session.userSession || "";
    const authHeader = `${appId}:${accessToken}`;

    // The frontend provides: underlying (e.g. "NIFTY"), expiry (e.g. "24DEC25"),
    // and spot price. Extract from request query params.
    const underlying = String(request.query?.underlying ?? "").trim().toUpperCase();
    const expiry = String(request.query?.expiry ?? "").trim().toUpperCase();
    const spot = Number(request.query?.spot ?? 0);

    if (!underlying) {
        const error = new Error("AliceBlue OI: underlying symbol is required.");
        error.oiReason = "REQUEST_REJECTED";
        throw error;
    }

    try {
        const response = await axios.post(
            `${ALICEBLUE_BASE_URL}${OPTION_CHAIN_ENDPOINT}`,
            {
                underlying,
                expiry,
                // Alice Blue may accept optional strike filter; pass through if provided
                ...(request.query?.strike && { strike: Number(request.query.strike) })
            },
            {
                headers: {
                    "Authorization": authHeader,
                    "Content-Type": "application/json"
                },
                timeout: 20000
            }
        );

        const data = response.data || {};

        // Normalize the response into the shared OI profile format:
        // { underlying, expiry, spot, rows: [{ strike, ceOi, ceOiChg, peOi, peOiChg }] }
        const rows = (data?.optionChain || data?.data || [])
            .filter((item) => item && item.strike != null)
            .map((item) => ({
                strike: Number(item.strike || item.StrikePrice || 0),
                ceOi: Number(item.ceOi ?? item.CEOpenInterest ?? 0),
                ceOiChg: Number(item.ceOiChg ?? item.CEChange ?? 0),
                peOi: Number(item.peOi ?? item.PEOpenInterest ?? 0),
                peOiChg: Number(item.peOiChg ?? item.PEChange ?? 0)
            }));

        const profile = {
            underlying,
            expiry: data?.expiry || expiry || "nearest",
            spot: spot || Number(data?.spotPrice || data?.SpotPrice || 0),
            rows
        };

        if (rows.length === 0) {
            const error = new Error("AliceBlue OI: no option contracts found for the given underlying and expiry.");
            error.oiReason = "NO_CONTRACTS";
            throw error;
        }

        return profile;
    } catch (err) {
        console.error("[ALICEBLUE OI PROFILE] API error:", err?.message ?? err);

        if (err?.response?.status === 401 || err?.response?.status === 403) {
            const error = new Error("AliceBlue OI: session expired or unauthorized. Re-authenticate.");
            error.oiReason = "SESSION_EXPIRED";
            throw error;
        }

        if (err?.oiReason) {
            throw err;
        }

        const error = new Error("AliceBlue OI: failed to fetch option chain data.");
        error.oiReason = "NO_OI_API";
        throw error;
    }
}
export default { getAliceBlueOiProfile };