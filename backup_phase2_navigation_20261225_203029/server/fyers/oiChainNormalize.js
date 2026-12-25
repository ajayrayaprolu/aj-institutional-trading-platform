//======================================================
// server/fyers/oiChainNormalize.js
//
// Pure helper (no imports): turns the `data` object of the FYERS option-chain
// response into the per-strike OI rows used by the OI Profile indicator.
//
// Assumed FYERS response shape (FYERS API v3 "options-chain-v3"):
//   data.optionsChain = [
//     { option_type: "",   strike_price: -1,    ltp: <underlying price>, ... },   // the underlying
//     { option_type: "CE", strike_price: 25650, oi: ..., oich: ..., prev_oi: ..., ltp: ..., symbol: ... },
//     { option_type: "PE", ... } ... ]
//   data.expiryData  = [ { date: "02-12-2025", expiry: "<epoch seconds>" }, ... ]
//   data.callOi / data.putOi = totals
// Anything missing is handled defensively; a clear error is thrown if the
// response has no CE/PE rows at all, so a changed format is visible, not silent.
//======================================================

function num(value) {
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
}

/** "02-12-2025" | "2025-12-02" | epoch seconds/ms  ->  "2025-12-02" (IST date) or "" */
export function toIsoDate(value) {
    const s = String(value ?? "").trim();
    let m = /^(\d{1,2})-(\d{1,2})-(\d{4})$/.exec(s);
    if (m) return `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
    m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
    if (m) return `${m[1]}-${m[2]}-${m[3]}`;
    if (/^\d{9,13}$/.test(s)) {
        const ms = s.length >= 13 ? Number(s) : Number(s) * 1000;
        return new Date(ms + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
    }
    return "";
}

export function normalizeOiChain(data) {
    if (!data || typeof data !== "object") {
        throw new Error("FYERS option chain response has no data object.");
    }
    const chain = Array.isArray(data.optionsChain) ? data.optionsChain : null;
    if (!chain) {
        throw new Error("FYERS option chain response has no optionsChain array.");
    }

    let spot = null;
    const byStrike = new Map();

    for (const row of chain) {
        const type = String(row?.option_type ?? "").trim().toUpperCase();

        if (type !== "CE" && type !== "PE") {
            // the underlying's own row carries no option type
            const ltp = num(row?.ltp);
            if (spot === null && ltp !== null && ltp > 0) spot = ltp;
            continue;
        }

        const strike = num(row?.strike_price ?? row?.strike);
        if (strike === null || strike <= 0) continue;

        const oi = num(row?.oi) ?? 0;
        const prev = num(row?.prev_oi);
        const change = num(row?.oich) ?? (prev !== null ? oi - prev : 0);

        const entry = byStrike.get(strike) ?? { strike, ceOi: 0, ceOiChg: 0, peOi: 0, peOiChg: 0 };
        if (type === "CE") {
            entry.ceOi = oi;
            entry.ceOiChg = change;
        } else {
            entry.peOi = oi;
            entry.peOiChg = change;
        }
        byStrike.set(strike, entry);
    }

    const rows = [...byStrike.values()].sort((a, b) => a.strike - b.strike);
    if (!rows.length) {
        throw new Error("FYERS option chain response contained no CE/PE rows.");
    }

    const first = Array.isArray(data.expiryData) ? data.expiryData[0] : null;
    const expiry = toIsoDate(first?.date) || toIsoDate(first?.expiry);

    return {
        expiry,
        spot,
        rows,
        callOi: num(data.callOi),
        putOi: num(data.putOi)
    };
}
