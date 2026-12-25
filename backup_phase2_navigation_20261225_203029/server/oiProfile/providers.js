//======================================================
// server/oiProfile/providers.js   (OI-PROFILE-PROVIDERS-V3)
//
// One OI provider per broker:
//     async ({ underlying, strikeCount, spot }, scope) => profile
// where profile = { underlying, expiry, spot, rows: [{ strike, ceOi, ceOiChg, peOi, peOiChg }] }
// and `scope` is THAT user's own session for THAT broker.
//
// A chart shows only the broker it is set to. There is no cross-broker fallback.
// A broker with no provider here returns NO_OI_API for its own chart.
//
// To add a broker, write its provider (it must use ONLY that broker's own session) and list it here.
//======================================================
import { getFyersOiProfile } from "./fyersOi.js";
import { getZerodhaOiProfile } from "./zerodhaOi.js";
import { getIndstocksOiProfile } from "./indstocksOi.js";
import { getDhanOiProfile } from "./dhanOi.js";
import { getAliceBlueOiProfile } from "./aliceblueOi.js";

export const OI_PROVIDERS = {
    fyers: getFyersOiProfile,
    zerodha: getZerodhaOiProfile,
    indstocks: getIndstocksOiProfile,
    dhan: getDhanOiProfile,
    aliceblue: getAliceBlueOiProfile
};
