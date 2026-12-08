// File : src/indicators/_catalog/OIProfileProvider.ts   (OI-PROFILE-PROVIDER-V3)
//======================================================
// Real OI data for the OI Profile indicator.
//
// Calls ONE server route for every broker:
//     /api/<broker>/options/oi-profile?underlying=NIFTY&strikes=40&spot=25600
// where <broker> is the chart's own broker (fyers / indstocks / zerodha / aliceblue).
// The browser never talks to a broker directly: the server resolves the logged-in
// user's own session for that broker (server/oiProfile/providers.js).
//
// Each chart shows its own broker's OI. Only when that broker has no OI for the index (for example
// IndStocks has no SENSEX options) is another connected broker used, and the menu says so (OI-FALLBACK-V1);
// every other failure is shown as an error.
//======================================================
import type { IndicatorContext, OIProfileSnapshot, OIStrikeRow } from "./IndicatorMeta";

const STRIKES_REQUESTED = 40;
const KNOWN_BROKERS: readonly string[] = ["fyers", "indstocks", "zerodha", "aliceblue", "dhan"];
const OI_FALLBACK_ENABLED = true;                         // OI-FALLBACK-V1: false = every chart uses its own broker only
const FALLBACK_BROKERS: readonly string[] = ["fyers", "zerodha", "aliceblue"];
const CANNOT_SERVE_REASONS: readonly string[] = ["UNSUPPORTED_UNDERLYING", "UNSUPPORTED_SEGMENT", "NO_OI_API"];

/** NIFTY 50 / NIFTY BANK / SENSEX ... -> NIFTY / BANKNIFTY / SENSEX, or null when not a known index. */
export function canonicalIndexUnderlying(symbol: string): string | null {
    const raw = String(symbol ?? "").trim().toUpperCase();

    // Handle broker token IDs like "NSE_40000001", "NSE|26000", "256265"
    // These may have the index name embedded or be a numeric ID that needs mapping
    const brokerIdMatch = raw.match(/^([A-Z]+)[_|](\d+)$/);
    if (brokerIdMatch) {
        const prefix = brokerIdMatch[1];
        // Map known broker prefixes to index roots
        const prefixMap: Record<string, string> = {
            "NSE": "NIFTY",
            "BSE": "SENSEX",
        };
        const mapped = prefixMap[prefix] ?? prefix;
        const root = mapped.replace(/-INDEX$/, "").trim();
        if (["NIFTY 50", "NIFTY50", "NIFTY"].includes(root)) return "NIFTY";
        if (["NIFTY BANK", "BANK NIFTY", "NIFTYBANK", "BANKNIFTY", "NIFTY BANK INDEX"].includes(root)) return "BANKNIFTY";
        if (["BSE SENSEX", "SENSEX 30", "SENSEX"].includes(root)) return "SENSEX";
        if (["FINNIFTY", "NIFTY FIN SERVICE", "NIFTY FINANCIAL SERVICES"].includes(root)) return "FINNIFTY";
        if (["MIDCPNIFTY", "NIFTY MIDCAP SELECT", "NIFTY MID SELECT"].includes(root)) return "MIDCPNIFTY";
        if (root === "BANKEX") return "BANKEX";
        return root;
    }

    const root = raw
        .replace(/^(?:BSE|NSE|NFO|BFO|MCX|FYERS|ALICEBLUE|INDSTOCKS|ZERODHA|DHAN)\s*:/, "")
        .replace(/-INDEX$/, "")
        .replace(/\s+/g, " ").trim();
    if (["NIFTY 50", "NIFTY50", "NIFTY"].includes(root)) return "NIFTY";
    if (["NIFTY BANK", "BANK NIFTY", "NIFTYBANK", "BANKNIFTY", "NIFTY BANK INDEX"].includes(root)) return "BANKNIFTY";
    if (["BSE SENSEX", "SENSEX 30", "SENSEX"].includes(root)) return "SENSEX";
    if (["FINNIFTY", "NIFTY FIN SERVICE", "NIFTY FINANCIAL SERVICES"].includes(root)) return "FINNIFTY";
    if (["MIDCPNIFTY", "NIFTY MIDCAP SELECT", "NIFTY MID SELECT"].includes(root)) return "MIDCPNIFTY";
    if (root === "BANKEX") return "BANKEX";
    return null;
}

// OI-INDEX-FIX-V1
// NSE chart prices at or above this are BANKNIFTY (NIFTY is far below it).
const BANKNIFTY_MIN_PRICE = 40000;

/**
 * The index the chart is on. Names (NIFTY BANK, NSE:NIFTYBANK-INDEX, SENSEX ...) are trusted.
 * A bare broker id (NSE|26009, NSE_26009, BSE|1) carries no index name; canonicalIndexUnderlying
 * reads NSE ids as NIFTY, so for those the chart's own price decides between NIFTY and BANKNIFTY.
 */
export function underlyingForChart(symbol: string, spot: number): string | null {
    const base = canonicalIndexUnderlying(symbol);
    const idMatch = String(symbol ?? "").trim().toUpperCase().match(/^([A-Z]+)[_|](\d+)$/);
    if (base === "NIFTY" && idMatch && idMatch[1] === "NSE" && Number.isFinite(spot) && spot >= BANKNIFTY_MIN_PRICE) {
        return "BANKNIFTY";
    }
    return base;
}

function finite(v: unknown): number {
    const n = Number(v);
    return Number.isFinite(n) ? n : 0;
}

interface OIProfilePayload {
    success?: boolean;
    error?: string;
    attempts?: Array<{ reason?: string }>;
    expiry?: string;
    rows?: unknown;
}

type CannotServe = Error & { cannotServe?: boolean };

async function fetchOwnBrokerOI(ctx: IndicatorContext): Promise<OIProfileSnapshot | null> {
    const broker = String(ctx.datasource ?? "").toLowerCase().replace(/[^a-z]/g, "");
    const underlying = underlyingForChart(ctx.symbol, ctx.spot);

    if (!underlying) {
        throw new Error("OI Profile works on index charts (NIFTY, BANKNIFTY, SENSEX, ...)");
    }
    if (!KNOWN_BROKERS.includes(broker)) {
        throw new Error("OI Profile does not recognise this chart's broker: " + (ctx.datasource || "(none)"));
    }

    let url = "/api/" + broker + "/options/oi-profile?underlying=" + encodeURIComponent(underlying) +
        "&strikes=" + STRIKES_REQUESTED;
    if (Number.isFinite(ctx.spot) && ctx.spot > 0) url += "&spot=" + encodeURIComponent(String(ctx.spot));

    const response = await fetch(url, { credentials: "include" });
    const payload = await response.json().catch(() => null) as OIProfilePayload | null;

    if (!response.ok || payload?.success === false) {
        const failure: CannotServe = new Error(payload?.error || "OI request failed (HTTP " + response.status + ")");
        failure.cannotServe = CANNOT_SERVE_REASONS.includes(String(payload?.attempts?.[0]?.reason ?? ""));
        throw failure;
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

    // the strikes must surround the chart's price; otherwise the wrong index was resolved and every bar would sit off-screen
    if (Number.isFinite(ctx.spot) && ctx.spot > 0 && rows.length) {
        const strikes = rows.map(r => r.strike);
        const lo = Math.min(...strikes);
        const hi = Math.max(...strikes);
        if (ctx.spot < lo * 0.99 || ctx.spot > hi * 1.01) {
            throw new Error("OI strikes " + lo + "-" + hi + " do not match the chart price " + Math.round(ctx.spot) +
                " (symbol \"" + ctx.symbol + "\" was read as " + underlying + ")");
        }
    }

    return { expiry: payload.expiry || "nearest", rows };
}

/** The chart's own broker first; another connected broker only when the chart's broker cannot serve this index. */
export async function fetchOIProfile(ctx: IndicatorContext): Promise<OIProfileSnapshot | null> {
    try {
        return await fetchOwnBrokerOI(ctx);
    } catch (error) {
        if (!OI_FALLBACK_ENABLED || !(error as CannotServe).cannotServe) throw error;
        const own = String(ctx.datasource ?? "").toLowerCase().replace(/[^a-z]/g, "");
        const tried: string[] = [];
        for (const other of FALLBACK_BROKERS.filter(b => b !== own)) {
            try {
                const snapshot = await fetchOwnBrokerOI({ ...ctx, datasource: other });
                return snapshot ? { ...snapshot, source: other } : snapshot;
            } catch (inner) {
                tried.push(other + ": " + (inner instanceof Error ? inner.message : String(inner))
                    .replace(/^No OI source available\.\s*/, "").slice(0, 70));
            }
        }
        throw new Error(
            (error instanceof Error ? error.message : String(error)) +
            " | tried " + tried.join("; "),
            { cause: error }
        );
    }
}
