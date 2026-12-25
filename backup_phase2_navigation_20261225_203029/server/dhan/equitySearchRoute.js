//======================================================
// server/dhan/equitySearchRoute.js
//
// GET /api/dhan/symbols/search?q=RELIANCE
//======================================================

import express from "express";
import {
    searchDhanSymbolsForUI,
    getAllDhanSymbols,
    dhanSymbolCount,
    getDhanSymbolStatus
} from "./symbolMaster.js";

const router = express.Router();

router.get("/debug", (req, res) => {

    const all = getAllDhanSymbols();

    const indexRows = all.filter(c => c.instrumentType === "INDEX");

    res.json({
        status: getDhanSymbolStatus(),
        totalContractsInMemory: dhanSymbolCount(),
        totalIndexRowsInMemory: indexRows.length,
        indexRowsSample: indexRows.slice(0, 15).map(c => c.symbolName || c.tradingSymbol)
    });

});

router.get("/search", (req, res) => {

    try {

        const query = String(req.query.q ?? req.query.query ?? "").trim();
        const limit = req.query.limit;

        if (!query) {
            return res.json({ success: true, query, count: 0, results: [] });
        }

        const results = searchDhanSymbolsForUI(query, limit);

        res.json({ success: true, query, count: results.length, results });

    } catch (error) {

        res.status(500).json({
            success: false,
            error: error?.message ?? "Dhan symbol search failed.",
            results: []
        });

    }

});

export default router;