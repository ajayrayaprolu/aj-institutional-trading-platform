//======================================================
// server/oiProfile/providers.js
//
// One OI provider per broker:  async ({ underlying, strikeCount }, scope) => profile
// where profile = { underlying, expiry, spot, rows: [{ strike, ceOi, ceOiChg, peOi, peOiChg }] }
// and `scope` is that user's own session for that broker.
//
// To add a broker, write its provider (it must use ONLY that broker's own
// session) and list it here.
//======================================================
import { getFyersOiProfile } from "../fyers/optionChain.js";

export const OI_PROVIDERS = {
    fyers: getFyersOiProfile
    // indstocks: ...   (next)
    // zerodha:   ...
    // aliceblue: ...
};
