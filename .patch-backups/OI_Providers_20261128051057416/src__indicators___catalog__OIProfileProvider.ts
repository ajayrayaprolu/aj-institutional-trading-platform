// File : src/indicators/_catalog/OIProfileProvider.ts
//======================================================
// Real OI data for the OI Profile indicator.
//
// Each chart gets its OI from ITS OWN broker, under the logged-in user's own
// session for that broker, through the server route
//     /api/<broker>/options/oi-profile
// The browser never talks to a broker directly, and there is no fallback to a
// different broker: if the chart's broker has no OI feed yet, the menu says so.
//======================================================
import type { IndicatorContext, OIProfileSnapshot, OIStrikeRow } from "./IndicatorMeta";

const BROKERS = ["fyers", "indstocks", "aliceblue", "zerodha"];

const STRIKES_REQUESTED = 40;

// keys are the symbol with spaces / dashes / prefixes removed and a trailing "INDEX" dropped
const INDEX_BY_COMPACT: Record<string, string> = {
    NIFTY: "NIFTY", NIFTY50: "NIFTY",
    BANKNIFTY: "BANKNIFTY", NIFTYBANK: "BANKNIFTY",
    FINNIFTY: "FINNIFTY", NIFTYFINSERVICE: "FINNIFTY", NIFTYFINANCIALSERVICES: "FINNIFTY",
    MIDCPNIFTY: "MIDCPNIFTY", NIFTYMIDSELECT: "MIDCPNIFTY", NIFTYMIDCAPSELECT: "MIDCPNIFTY",
    SENSEX: "SENSEX", BSESENSEX: "SENSEX", SENSEX30: "SENSEX",
    BANKEX: "BANKEX", BSEBANKEX: "BANKEX"
};

/**
 * Any broker's name for an index -> NIFTY / BANKNIFTY / SENSEX / ..., or null when the symbol is not a known index.
 * Handles "NIFTY 50", "NSE:NIFTY50-INDEX", "NSE:NIFTYBANK-INDEX", "BSE:SENSEX-INDEX", "NIFTY BANK", "Nifty Fin Service" ...
 */
export function canonicalIndexUnderlying(symbol: string): string | null {
    const noPrefix = String(symbol ?? "").trim().toUpperCase().replace(/^[A-Z]+\s*:/, "");
    const compact = noPrefix.replace(/[^A-Z0-9]/g, "").replace(/INDEX$/, "");
    return INDEX_BY_COMPACT[compact] ?? null;
}

function finite(v: unknown): number {
    const n = Number(v);
    return Number.isFinite(n) ? n : 0;
}

export async function fetchOIProfile(ctx: IndicatorContext): Promise<OIProfileSnapshot | null> {
    const underlying = canonicalIndexUnderlying(ctx.symbol);
    if (!underlying) {
        throw new Error(`OI Profile works on index charts (NIFTY, BANKNIFTY, SENSEX, ...) - this chart's symbol is "${ctx.symbol}"`);
    }
    const broker = String(ctx.datasource ?? "").toLowerCase().replace(/[^a-z]/g, "");
    if (!BROKERS.includes(broker)) {
        throw new Error(`Unknown data source "${ctx.datasource ?? ""}" - OI needs the chart's broker`);
    }

    const url = `/api/${broker}/options/oi-profile?underlying=${encodeURIComponent(underlying)}&strikes=${STRIKES_REQUESTED}`;
    const response = await fetch(url, { credentials: "include" });
    const payload = await response.json().catch(() => null) as
        { success?: boolean; error?: string; expiry?: string; rows?: unknown } | null;

    if (response.status === 404 && !payload) {
        throw new Error("The OI route is missing on the server - add it to server/index.js and restart the server");
    }
    if (!response.ok || payload?.success === false) {
        throw new Error(payload?.error || `OI request failed (HTTP ${response.status})`);
    }
    if (!payload || !Array.isArray(payload.rows) || payload.rows.length === 0) {
        throw new Error("OI response had no strikes");
    }

    const rows: OIStrikeRow[] = (payload.rows as Array<Record<string, unknown>>)
        .map(r => ({
            strike: finite(r.strike),
            ceOi: finite(r.ceOi),
            ceOiChg: finite(r.ceOiChg),
            peOi: finite(r.peOi),
            peOiChg: finite(r.peOiChg)
        }))
        .filter(r => r.strike > 0);

    return { expiry: payload.expiry || "nearest", rows };
}
