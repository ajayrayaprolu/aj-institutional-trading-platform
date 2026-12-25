//======================================================
// server/oiProfile/common.js   (OI-PROFILE-COMMON-V1)
//
// Small helpers shared by the OI providers (Zerodha, IndStocks, ...).
//======================================================

export function reasonError(message, reason, httpStatus) {
    const error = new Error(message);
    error.oiReason = reason;
    if (httpStatus) error.httpStatus = httpStatus;
    return error;
}

/** NIFTY 50 / NIFTY BANK / BSE SENSEX ... -> NIFTY / BANKNIFTY / SENSEX. Unknown names are returned upper-cased. */
export function canonicalIndexUnderlying(value) {
    const root = String(value ?? "").trim().toUpperCase()
        .replace(/^(?:BSE|NSE|NFO|BFO|MCX|FYERS|ALICEBLUE|INDSTOCKS|ZERODHA|DHAN)\s*:/, "")
        .replace(/-EQ$/i, "")
        .replace(/^"+|"+$/g, "")
        .replace(/\s+/g, " ").trim();
    if (["NIFTY 50", "NIFTY50", "NIFTY"].includes(root)) return "NIFTY";
    if (["NIFTY BANK", "BANK NIFTY", "NIFTYBANK", "BANKNIFTY", "NIFTY BANK INDEX"].includes(root)) return "BANKNIFTY";
    if (["BSE SENSEX", "SENSEX 30", "SENSEX"].includes(root)) return "SENSEX";
    if (["FINNIFTY", "NIFTY FIN SERVICE", "NIFTY FINANCIAL SERVICES"].includes(root)) return "FINNIFTY";
    if (["MIDCPNIFTY", "NIFTY MIDCAP SELECT", "NIFTY MID SELECT"].includes(root)) return "MIDCPNIFTY";
    if (root === "BANKEX") return "BANKEX";
    return root;
}

/** yyyy-mm-dd of a moment in Indian time. */
export function istDateKey(date = new Date()) {
    const parts = Object.fromEntries(
        new Intl.DateTimeFormat("en-GB", {
            timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit"
        }).formatToParts(date).map(part => [part.type, part.value])
    );
    return `${parts.year}-${parts.month}-${parts.day}`;
}

/** yyyy-mm-dd shifted by whole days (calendar arithmetic, no timezone involved). */
export function shiftDateKey(key, days) {
    const ms = Date.parse(`${key}T00:00:00Z`) + days * 86_400_000;
    return new Date(ms).toISOString().slice(0, 10);
}

/** Any broker expiry value (ISO string, other date string, Date) -> yyyy-mm-dd, or "". */
export function dateKey(value) {
    if (value instanceof Date) return Number.isFinite(value.getTime()) ? istDateKey(value) : "";
    const raw = String(value ?? "").trim();
    const iso = raw.match(/^(\d{4}-\d{2}-\d{2})/);
    if (iso) return iso[1];
    const parsed = new Date(raw);
    if (!Number.isFinite(parsed.getTime())) return "";
    return `${parsed.getUTCFullYear()}-${String(parsed.getUTCMonth() + 1).padStart(2, "0")}-${String(parsed.getUTCDate()).padStart(2, "0")}`;
}

/** "1,23,456" / 1234 / "12.5" / null -> number (0 when not numeric). */
export function toNumber(value) {
    if (value === null || value === undefined) return 0;
    const n = Number(String(value).replace(/,/g, ""));
    return Number.isFinite(n) ? n : 0;
}

/** Strikes on each side of the money: 1..50, default 40. */
export function clampStrikes(value, fallback = 40, max = 50) {
    const n = Math.floor(Number(value));
    return Math.min(max, Math.max(1, Number.isFinite(n) && n > 0 ? n : fallback));
}

/** The `each` strikes below and above the strike nearest to `spot` (sorted unique strikes in, sorted window out). */
export function windowAroundSpot(sortedStrikes, spot, each) {
    if (!sortedStrikes.length) return [];
    let nearest = 0;
    for (let i = 1; i < sortedStrikes.length; i++) {
        if (Math.abs(sortedStrikes[i] - spot) < Math.abs(sortedStrikes[nearest] - spot)) nearest = i;
    }
    return sortedStrikes.slice(Math.max(0, nearest - each), nearest + each + 1);
}

export function chunk(list, size) {
    const out = [];
    for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
    return out;
}
