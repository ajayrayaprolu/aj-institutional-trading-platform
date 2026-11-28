//======================================================
// server/oiProfile/providers.js   (OI-PROFILE-PROVIDERS-V2)
//
// One OI provider per broker:
//     async ({ underlying, strikeCount, spot }, scope) => profile
// where profile = { underlying, expiry, spot, rows: [{ strike, ceOi, ceOiChg, peOi, peOiChg }] }
// and `scope` is THAT user's own session for THAT broker.
//
// A broker that is not listed here (AliceBlue today) has no OI source in this app yet:
// the route then uses another broker the same user has connected (see oiProfileRoute.js).
//
// To add a broker, write its provider (it must use ONLY that broker's own session) and list it here.
//======================================================
import { getFyersOiProfile } from "../fyers/optionChain.js";
import { getZerodhaOiProfile } from "./zerodhaOi.js";
import { getIndstocksOiProfile } from "./indstocksOi.js";

export const OI_PROVIDERS = {
    fyers: getFyersOiProfile,
    zerodha: getZerodhaOiProfile,
    indstocks: getIndstocksOiProfile
    // aliceblue: no open-interest endpoint in the Alice Blue API that this app can use yet
};
