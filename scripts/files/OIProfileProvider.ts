// File : src/indicators/_catalog/OIProfileProvider.ts
//======================================================
// Real OI data for the OI Profile indicator.
//
// Calls the server route that returns open interest per strike for the index
// the chart shows. The browser never talks to the broker directly: the server
// uses the logged-in user's own broker session.
//
// Brokers connected so far:  Fyers
// Not connected yet:         IndStocks, Zerodha, AliceBlue (they show a clear message)
//======================================================
import type { IndicatorContext, OIProfileSnapshot, OIStrikeRow } from "./IndicatorMeta";

const STRIKES_REQUESTED = 40;

/** NIFTY 50 / NIFTY BANK / SENSEX ... -> NIFTY / BANKNIFTY / SENSEX, or null when not a known index. */
export function canonicalIndexUnderlying(symbol: string): string | null {
    const root = String(symbol ?? "").trim().toUpperCase()
        .replace(/^(?:BSE|NSE|NFO|BFO|MCX|FYERS|ALICEBLUE|INDSTOCKS|ZERODHA)\s*:/, "")
        .replace(/\s+/g, " ").trim();
    if (["NIFTY 50", "NIFTY50", "NIFTY"].includes(root)) return "NIFTY";
    if (["NIFTY BANK", "BANK NIFTY", "NIFTYBANK", "BANKNIFTY", "NIFTY BANK INDEX"].includes(root)) return "BANKNIFTY";
    if (["BSE SENSEX", "SENSEX 30", "SENSEX"].includes(root)) return "SENSEX";
    if (["FINNIFTY", "NIFTY FIN SERVICE", "NIFTY FINANCIAL SERVICES"].includes(root)) return "FINNIFTY";
    if (["MIDCPNIFTY", "NIFTY MIDCAP SELECT", "NIFTY MID SELECT"].includes(root)) return "MIDCPNIFTY";
    if (root === "BANKEX") return "BANKEX";
    return null;
}

function finite(v: unknown): number {
    const n = Number(v);
    return Number.isFinite(n) ? n : 0;
}

export async function fetchOIProfile(ctx: IndicatorContext): Promise<OIProfileSnapshot | null> {
    const broker = String(ctx.datasource ?? "").toLowerCase().replace(/[^a-z]/g, "");
    const underlying = canonicalIndexUnderlying(ctx.symbol);

    if (!underlying) {
        throw new Error("OI Profile works on index charts (NIFTY, BANKNIFTY, SENSEX, ...)");
    }
    if (broker !== "fyers") {
        throw new Error(`OI feed for ${ctx.datasource || "this broker"} is not connected yet (Fyers only for now)`);
    }

    const url = `/api/fyers/options/oi-profile?underlying=${encodeURIComponent(underlying)}&strikes=${STRIKES_REQUESTED}`;
    const response = await fetch(url, { credentials: "include" });
    const payload = await response.json().catch(() => null) as
        { success?: boolean; error?: string; expiry?: string; rows?: unknown } | null;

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
