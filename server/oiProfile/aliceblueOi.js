//======================================================
// server/oiProfile/aliceblueOi.js   (OI-PROFILE-ALICEBLUE-V1)
//
// OI Profile provider for AliceBlue index charts.
//
// STATUS: no verified AliceBlue open-interest / option-chain endpoint exists in
// this repository (server/aliceblue/ has no OI or option-chain code). Rather than
// guess an endpoint, this provider reports NO_OI_API honestly. It never borrows
// another broker's data.
//
// To enable: implement the request using getScopedSession(scope) from
// server/aliceblue/token.js (this user's session only) and return
// { underlying, expiry, spot, rows: [{ strike, ceOi, ceOiChg, peOi, peOiChg }] }.
//======================================================

export async function getAliceBlueOiProfile(_request, scope) {
    if (!scope?.tenantId || !scope?.userId) {
        const error = new Error("AliceBlue OI requires an authenticated user scope.");
        error.oiReason = "SCOPE_REQUIRED";
        throw error;
    }
    const error = new Error("AliceBlue open-interest data is not available in this app yet.");
    error.oiReason = "NO_OI_API";
    throw error;
}

export default { getAliceBlueOiProfile };
