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
// Each chart shows only its own broker's OI. There is no cross-broker fallback: if the
// chart's broker is not connected for this user, or has no OI source, the error is shown.
//======================================================
import type { IndicatorContext, OIProfileSnapshot, OIStrikeRow } from "./IndicatorMeta";

const STRIKES_REQUESTED = 40;
const KNOWN_BROKERS: readonly string[] = ["fyers", "indstocks", "zerodha", "aliceblue"];

function finite(v: unknown): number {
    const n = Number(v);
    return Number.isFinite(n) ? n : 0;
}

interface OIProfilePayload {
    success?: boolean;
    error?: string;
    expiry?: string;
    rows?: unknown;
    oiSource?: string;
    usedFallback?: boolean;
}

export async function fetchOIProfile(ctx: IndicatorContext): Promise<OIProfileSnapshot | null> {
    const broker = String(ctx.datasource ?? "").toLowerCase().replace(/[^a-z]/g, "");
    const underlying = canonicalIndexUnderlying(ctx.symbol);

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
        throw new Error(payload?.error || "OI request failed (HTTP " + response.status + ")");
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