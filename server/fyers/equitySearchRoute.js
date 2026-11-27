//======================================================
// server/fyers/equitySearchRoute.js
//
// GET /api/fyers/symbols/search?q=ADANI
//
// Mount in server/index.js with:
//   import fyersEquitySearchRouter from "./fyers/equitySearchRoute.js";
//   app.use("/api/fyers/symbols", fyersEquitySearchRouter);
//	
//	Fyers equity master
//        │
//        ├── symbol       = ADANIENT
//        ├── symbolTicker = NSE:ADANIENT-EQ
//        └── companyName  = ADANI ENTERPRISES LIMITED
//                  │
//                  ▼
//          SymbolSelector
//                  │
//          ┌───────┴────────┐
//          │                │
//      displayName       symbol/identity
//          │                │
//          ▼                ▼
//       ADANI          ADANIENT
//                         │
//                         ▼
//               Option Focus metadata
//                         │
//                         ▼
//              ADANIENT 29SEP 3000PE
//                         │
//                         ▼
//             Fyers /options/resolve
//                         │
//                         ▼
//          NSE:ADANIENT26SEP3000PE
//======================================================

import express from "express";

import { searchFyersEquities } from "./equityMaster.js";

const router = express.Router();

router.get("/search", (req, res) => {
    const startedAt = Date.now();
    const query = String(req.query.q ?? req.query.query ?? "").trim();
    console.log(`[FYERS SEARCH HTTP] START GET /symbols/search q=${query.slice(0, 48)}`);

    try {

        const limit = req.query.limit;

        if (!query) {
            return res.json({ success: true, query, count: 0, results: [] });
        }

        const matches = searchFyersEquities(query, limit);

		const results = matches.map(item => ({
			symbol: item.symbol,
			underlyingSymbol: item.symbol,
			symbolTicker: item.symbolTicker,
			tradingSymbol: item.symbolTicker,
			brokerSymbol: item.symbolTicker,
			displayName: item.companyName,
			companyName: item.companyName,
			instrumentId: String(item.fyToken || item.scripCode || item.symbolTicker),
			tokenIdentifier: String(item.fyToken || item.scripCode || item.symbolTicker),
			fyToken: item.fyToken,
			exchange: item.symbolTicker.split(":")[0] ?? "NSE",
			type: item.kind === "INDEX" ? "INDEX" : "EQUITY",
			feedSource: "FYERS"
		}));

        console.log(`[FYERS SEARCH HTTP] FINISH GET /symbols/search count=${results.length} durationMs=${Date.now() - startedAt}`);
        res.json({ success: true, query, count: results.length, results });

    } catch (error) {
        console.warn(`[FYERS SEARCH HTTP] FINISH GET /symbols/search status=500 durationMs=${Date.now() - startedAt} message=${error?.message ?? error}`);

        res.status(500).json({
            success: false,
            error: error?.message ?? "FYERS equity search failed.",
            results: []
        });
    }
});

export default router;
