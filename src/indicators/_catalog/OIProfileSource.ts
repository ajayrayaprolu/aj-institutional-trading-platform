// File : src/indicators/_catalog/OIProfileSource.ts
//======================================================
// Where the OI Profile indicator gets its numbers.
//
// The indicator itself never fetches anything. It asks this source for the
// latest snapshot of a symbol; the source calls the registered provider in the
// background (at most once every 30 s per symbol) and tells the chart to redraw
// when the data arrives.
//
// DEFAULT PROVIDER = the real server feed (OIProfileProvider.ts). When it fails
// the reason is kept and shown in the menu; it never silently falls back to fake
// numbers. The synthetic demo provider (demoOIProvider) is still exported for
// tests and can be switched on with OIProfileSource.setProvider(demoOIProvider).
//======================================================
import type { IndicatorContext, OIProfileSnapshot, OIStrikeRow } from "./IndicatorMeta";
import { IndicatorDataBus } from "./IndicatorDataBus";
import { fetchOIProfile, underlyingForChart } from "./OIProfileProvider"; // OI-INDEX-FIX-V1

export type OIProvider = (ctx: IndicatorContext) => Promise<OIProfileSnapshot | null>;

const REFRESH_MS = 30_000;

interface Entry {
    snapshot: OIProfileSnapshot | null;
    error: string | null;
    fetchedAt: number;
    pending: boolean;
}

const cache = new Map<string, Entry>();

//--------------------------------------------------
// demo provider (synthetic, deterministic, flagged as demo)
//--------------------------------------------------
function strikeStepFor(symbol: string): number {
    const s = symbol.toUpperCase();
    if (s.includes("SENSEX") || s.includes("BANKNIFTY") || s.includes("BANKEX")) return 100;
    if (s.includes("MIDCPNIFTY")) return 25;
    return 50;
}

function pseudo(n: number): number {
    const x = Math.sin(n * 12.9898) * 43758.5453;
    return x - Math.floor(x);
}

export const demoOIProvider: OIProvider = async ctx => {
    if (!Number.isFinite(ctx.spot) || ctx.spot <= 0) return null;
    const step = strikeStepFor(ctx.symbol);
    const atm = Math.round(ctx.spot / step) * step;
    const rows: OIStrikeRow[] = [];
    for (let i = -40; i <= 40; i++) {
        const strike = atm + i * step;
        const ceShape = Math.exp(-((i - 8) ** 2) / 90) + 0.12;
        const peShape = Math.exp(-((i + 8) ** 2) / 90) + 0.12;
        const ceOi = 9_000_000 * ceShape * (0.5 + pseudo(strike));
        const peOi = 9_000_000 * peShape * (0.5 + pseudo(strike + 7));
        rows.push({
            strike,
            ceOi,
            peOi,
            ceOiChg: ceOi * (pseudo(strike + 3) - 0.35) * 0.6,
            peOiChg: peOi * (pseudo(strike + 5) - 0.55) * 0.6
        });
    }
    return { expiry: "DEMO", rows, demo: true };
};

let provider: OIProvider = fetchOIProfile;

export const OIProfileSource = {

    /** Replace the data provider (e.g. with the real option-chain fetch). */
    setProvider(next: OIProvider): void {
        provider = next;
        cache.clear();
        IndicatorDataBus.bump();
    },

    /** Latest snapshot for the chart's symbol (null while loading) plus the last error, if any. Never blocks. */
    getStatus(ctx: IndicatorContext): { snapshot: OIProfileSnapshot | null; error: string | null } {
        // OI is read per broker (each user's own session), so the broker is part of the cache key
        const key = `${String(ctx.datasource ?? "").toLowerCase()}|${underlyingForChart(ctx.symbol, ctx.spot) ?? ctx.symbol.toUpperCase()}`;
        let entry = cache.get(key);
        if (!entry) {
            entry = { snapshot: null, error: null, fetchedAt: 0, pending: false };
            cache.set(key, entry);
        }
        const e = entry;
        if (!e.pending && Date.now() - e.fetchedAt > REFRESH_MS) {
            e.pending = true;
            provider(ctx)
                .then(snapshot => {
                    if (snapshot) { e.snapshot = snapshot; e.error = null; }
                })
                .catch(err => {
                    e.error = err instanceof Error ? err.message : String(err);
                    console.warn("[OIProfileSource] provider failed:", e.error);
                })
                .finally(() => {
                    e.fetchedAt = Date.now();
                    e.pending = false;
                    IndicatorDataBus.bump();
                });
        }
        return { snapshot: e.snapshot, error: e.error };
    },

    /** Snapshot only (kept for convenience). */
    get(ctx: IndicatorContext): OIProfileSnapshot | null {
        return OIProfileSource.getStatus(ctx).snapshot;
    }
};
