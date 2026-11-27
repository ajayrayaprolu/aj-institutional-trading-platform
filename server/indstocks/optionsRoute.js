//======================================================
// server/indstocks/optionsRoute.js
//
// GET /api/indstocks/options/search?underlying=NIFTY&strike=24500&type=CE
//======================================================

import express from "express";
import { searchIndstocksOptions, getAllIndstocksSymbols, extractUnderlying } from "./symbolMaster.js";

const router = express.Router();

function canonicalUnderlying(value) {
    const raw = String(value ?? "").trim().toUpperCase().replace(/-EQ$/i, "").replace(/\s+/g, " ");
    if (["NIFTY 50", "NIFTY50"].includes(raw)) return "NIFTY";
    if (["NIFTY BANK", "BANK NIFTY", "NIFTYBANK", "NIFTY BANK INDEX"].includes(raw)) return "BANKNIFTY";
    if (["BSE SENSEX", "SENSEX 30"].includes(raw)) return "SENSEX";
    return raw;
}
function formatOptionLabel(underlying, expiry, strike, optionType) {
    const iso = indstocksExpiryIso({ expiryDate: expiry });
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
    const months = ["JAN","FEB","MAR","APR","MAY","JUN","JUL","AUG","SEP","OCT","NOV","DEC"];
    const compact = match ? `${match[3]}${months[Number(match[2]) - 1]}` : "";
    return compact && strike && ["CE", "PE"].includes(String(optionType).toUpperCase())
        ? `${canonicalUnderlying(underlying)} ${compact} ${Number(strike)}${String(optionType).toUpperCase()}`
        : String(underlying ?? "");
}

function indstocksExpiryIso(contract) {
    const candidates = [contract?.expiryDate, contract?.expiryCode];
    for (const candidate of candidates) {
        const raw = String(candidate ?? "").trim();
        let m = raw.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
        if (m) return `${m[3]}-${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}`;
        m = raw.match(/^(\d{1,2})\s+(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)\s+(\d{4})$/i);
        if (m) {
            const months = { JAN:"01", FEB:"02", MAR:"03", APR:"04", MAY:"05", JUN:"06", JUL:"07", AUG:"08", SEP:"09", OCT:"10", NOV:"11", DEC:"12" };
            return `${m[3]}-${months[m[2].toUpperCase()]}-${m[1].padStart(2, "0")}`;
        }
        m = raw.match(/^(\d{4}-\d{2}-\d{2})/);
        if (m) return m[1];
    }
    return "";
}

router.get("/expiries", (req, res) => {
    try {
        const underlying = canonicalUnderlying(req.query.underlying);
        if (!underlying) return res.status(400).json({ success: false, error: "underlying is required.", expiries: [] });
        const parts = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date()).map(p => [p.type, p.value]));
        const today = `${parts.year}-${parts.month}-${parts.day}`;
        const expiries = [...new Set(getAllIndstocksSymbols()
            .filter(c => ["CE", "PE"].includes(String(c.optionType ?? "").toUpperCase()) && canonicalUnderlying(extractUnderlying(c)) === underlying)
            .map(indstocksExpiryIso).filter(d => d && d >= today)
        )].sort().slice(0, 5);
        return res.json({ success: true, underlying, expiries });
    } catch (error) {
        return res.status(500).json({ success: false, error: error?.message ?? "Indstocks expiry discovery failed.", expiries: [] });
    }
});

router.get("/search", (req, res) => {

    try {

        const underlying = canonicalUnderlying(req.query.underlying);
        const strike = req.query.strike;
        const optionType = String(req.query.type ?? req.query.optionType ?? "").trim();
        const expiry = String(req.query.expiry ?? "").trim();
        const limit = req.query.limit;

        const contracts = searchIndstocksOptions({
            underlying,
            expiry,
            strike,
            optionType,
            exchange: req.query.exchange,
            limit,
            spot: req.query.spot
        });

        const results = contracts.map(c => ({
            symbol: `${c.exchange}_${c.securityId}`,
            nativeSymbol: `${c.exchange}_${c.securityId}`,
            brokerNativeId: String(c.securityId),
            instrumentId: String(c.securityId),
            tokenIdentifier: String(c.securityId),
            securityId: String(c.securityId),
            exchange: c.exchange,
            // Do not echo the request as if it were verified contract identity.
            underlying: extractUnderlying(c),
            strike: c.strike,
            optionType: c.optionType,
            expiry: indstocksExpiryIso(c),
            tradingSymbol: c.tradingSymbol,
            displayName: formatOptionLabel(extractUnderlying(c), indstocksExpiryIso(c), c.strike, c.optionType),
            lotSize: Number(c.lotSize) || undefined,
            tickSize: Number(c.tickSize) || undefined,
            type: "OPTION"
        }));

        res.json({ success: true, count: results.length, results });

    } catch (error) {

        res.status(500).json({
            success: false,
            error: error?.message ?? "IndStocks option search failed.",
            results: []
        });

    }

});

export default router;
