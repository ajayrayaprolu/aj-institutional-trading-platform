//======================================================
// server/oiProfile/fyersOi.js   (OI-PROFILE-FYERS-V1)
//
// OI Profile provider for FYERS index charts.
// Wraps the FYERS option-chain reader in server/fyers/optionChain.js.
// Uses ONLY the scope passed in by the route (this user's FYERS session).
// It never reads another user's or another broker's session.
//======================================================
import { getFyersOiProfile as readFyersOiChain } from "../fyers/optionChain.js";

export async function getFyersOiProfile({ underlying, strikeCount, spot }, scope) {
    if (!scope?.tenantId || !scope?.userId) {
        const error = new Error("FYERS OI requires an authenticated user scope.");
        error.oiReason = "SCOPE_REQUIRED";
        throw error;
    }
    return readFyersOiChain({ underlying, strikeCount, spot }, scope);
}

export default { getFyersOiProfile };
