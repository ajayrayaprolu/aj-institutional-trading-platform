//====================================
// server/zerodha/optionsRoute.js
//====================================

import express from "express";
import { getAllInstruments } from "./instruments/instruments.js";

const router = express.Router();

function cleanName(value) {
    return String(value ?? "").replace(/^"+|"+$/g, "").trim();
}

function canonicalUnderlying(value) {
    const root = cleanName(value).toUpperCase().replace(/\s+/g, " ").trim();
    if (["NIFTY 50", "NIFTY50"].includes(root)) return "NIFTY";
    if (["NIFTY BANK", "BANK NIFTY", "NIFTYBANK", "NIFTY BANK INDEX"].includes(root)) return "BANKNIFTY";
    if (["BSE SENSEX", "SENSEX 30"].includes(root)) return "SENSEX";
    return root;
}

router.get("/expiries", (req, res) => {
    try {
        const underlying = canonicalUnderlying(req.query.underlying);
        if (!underlying) return res.json({ success: true, underlying: "", expiries: [] });

        const parts = Object.fromEntries(
            new Intl.DateTimeFormat("en-GB", {
                timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit"
            }).formatToParts(new Date()).map(part => [part.type, part.value])
        );
        const todayIST = `${parts.year}-${parts.month}-${parts.day}`;
        const dateKey = value => {
            const raw = String(value ?? "").trim();
            const iso = raw.match(/^(\d{4}-\d{2}-\d{2})/);
            if (iso) return iso[1];
            const parsed = new Date(raw);
            if (!Number.isFinite(parsed.getTime())) return "";
            return `${parsed.getUTCFullYear()}-${String(parsed.getUTCMonth() + 1).padStart(2, "0")}-${String(parsed.getUTCDate()).padStart(2, "0")}`;
        };

        const expiries = [...new Set(getAllInstruments()
            .filter(row =>
                (row.instrument_type === "CE" || row.instrument_type === "PE") &&
                canonicalUnderlying(row.name) === underlying
            )
            .map(row => dateKey(row.expiry))
            .filter(value => value && value >= todayIST)
        )].sort();

        return res.json({ success: true, underlying, expiries });
    } catch (error) {
        return res.status(500).json({
            success: false,
            error: error?.message ?? "Zerodha expiry discovery failed."
        });
    }
});

router.get("/search", (req, res) => {
    try {
        // AJ_ZERODHA_NIFTY_STRIKE_RANKING_V2
        const queryText = String(
            req.query.q ?? req.query.query ?? req.query.search ?? req.query.term ?? ""
        ).trim().toUpperCase();

        const explicitUnderlying = canonicalUnderlying(req.query.underlying);

        const underlying = explicitUnderlying ||
            (/\bBANK\s*NIFTY\b|\bBANKNIFTY\b/.test(queryText) ? "BANKNIFTY" :
             /\bNIFTY\b/.test(queryText) ? "NIFTY" :
             /\bSENSEX\b/.test(queryText) ? "SENSEX" : "");

        const queryStrike = queryText.match(/\b\d{4,6}(?:\.\d+)?\b/);

        const limit = Math.min(Math.max(Number(req.query.limit) || 50, 1), 200);
        const strikeText = String(req.query.strike ?? queryStrike?.[0] ?? "").trim();
        const wantedStrike = strikeText ? Number(strikeText) : null;
        const inferredOptionType = /\bCE\b/.test(queryText) ? "CE" :
            /\bPE\b/.test(queryText) ? "PE" : "";
        const optionType = String(
            req.query.type ?? req.query.optionType ?? inferredOptionType
        ).trim().toUpperCase();

        if (!underlying) {
            return res.json({ success: true, count: 0, results: [] });
        }

        // AJ_ZERODHA_OPTIONS_CURRENT_EXPIRY_V1
        const istParts = Object.fromEntries(
            new Intl.DateTimeFormat("en-GB", {
                timeZone: "Asia/Kolkata",
                year: "numeric",
                month: "2-digit",
                day: "2-digit"
            }).formatToParts(new Date()).map(part => [part.type, part.value])
        );
        const todayIST = istParts.year + "-" + istParts.month + "-" + istParts.day;

        function expiryDateKey(value) {
            const raw = String(value ?? "").trim();
            const iso = raw.match(/^(\d{4}-\d{2}-\d{2})/);
            if (iso) return iso[1];

            const parsed = new Date(raw);
            if (!Number.isFinite(parsed.getTime())) return "";

            return parsed.getUTCFullYear() + "-" +
                String(parsed.getUTCMonth() + 1).padStart(2, "0") + "-" +
                String(parsed.getUTCDate()).padStart(2, "0");
        }

        function canonicalExpiry(value) {
            const key = expiryDateKey(value);
            const match = key.match(/^(\d{4})-(\d{2})-(\d{2})$/);
            if (!match) return String(value ?? "");

            const months = [
                "JAN", "FEB", "MAR", "APR", "MAY", "JUN",
                "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"
            ];

            return match[3] + months[Number(match[2]) - 1];
        }

        const requestedExpiryKey = expiryDateKey(req.query.expiry);
        const matches = getAllInstruments()
            .filter(row => {
                if (row.instrument_type !== "CE" && row.instrument_type !== "PE") return false;
                if (canonicalUnderlying(row.name) !== underlying) return false;

                const expiryKey = expiryDateKey(row.expiry);
                if (requestedExpiryKey && expiryKey !== requestedExpiryKey) return false;

                // Do not show expired options, but retain contracts expiring today.
                if (!expiryKey || expiryKey < todayIST) return false;

                if (
                    wantedStrike !== null &&
                    underlying !== "NIFTY" &&
                    Number(row.strike) !== wantedStrike
                ) return false;
                if (optionType && !["CE", "PE"].includes(optionType)) return false;
                if (optionType && String(row.instrument_type).toUpperCase() !== optionType) return false;

                return true;
            })
            .sort((a, b) => {
                // Always prioritize the nearest non-expired expiry.
                const expiryDiff =
                    expiryDateKey(a.expiry).localeCompare(expiryDateKey(b.expiry));

                if (expiryDiff !== 0) return expiryDiff;

                // Zerodha NIFTY: exact/nearest requested strike first inside that expiry.
                if (underlying === "NIFTY" && wantedStrike !== null) {
                    const strikeA = Number(a.strike);
                    const strikeB = Number(b.strike);

                    const distanceA = Number.isFinite(strikeA)
                        ? Math.abs(strikeA - wantedStrike)
                        : Number.MAX_SAFE_INTEGER;

                    const distanceB = Number.isFinite(strikeB)
                        ? Math.abs(strikeB - wantedStrike)
                        : Number.MAX_SAFE_INTEGER;

                    if (distanceA !== distanceB) return distanceA - distanceB;
                }

                const strikeDiff = Number(a.strike) - Number(b.strike);
                if (strikeDiff !== 0) return strikeDiff;

                // Keep CE and PE for the same strike together.
                return a.instrument_type === b.instrument_type
                    ? 0
                    : a.instrument_type === "CE" ? -1 : 1;
            })
            .slice(0, limit)
            .map(row => ({
                symbol: row.tradingsymbol,
                nativeSymbol: row.tradingsymbol,
                brokerNativeId: row.tradingsymbol,
                tradingSymbol: row.tradingsymbol,
                displayName: canonicalUnderlying(row.name) + " " +
                    canonicalExpiry(row.expiry) + " " +
                    row.strike + row.instrument_type,
                exchange: row.exchange,
                segment: row.segment,
                token: Number(row.instrument_token) || undefined,
                instrumentToken: Number(row.instrument_token) || undefined,
                lotSize: Number(row.lot_size) || undefined,
                type: "OPTION",
                feedSource: "ZERODHA",
                expiry: row.expiry,
                strike: Number(row.strike),
                optionType: row.instrument_type,
                underlying: canonicalUnderlying(row.name)
            }));

        res.json({ success: true, count: matches.length, results: matches });
    } catch (error) {
        res.status(500).json({
            success: false,
            error: error?.message ?? "Zerodha option search failed."
        });
    }
});

export default router;
