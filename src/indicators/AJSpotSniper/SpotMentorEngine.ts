//======================================================
// src/indicators/AJSpotSniper/SpotMentorEngine.ts
// Spot & SMC Mentor (index chart):
//  - swing support / resistance zones
//  - flipped support / resistance
//  - big-player zones (volume spike at the swing)
//  - retailers trap (wick through zone, close back inside)
//  - no-trade zone
//  - market mood, mentor advice, best CE / PE strike
//======================================================

import type {
    AJCandle,
    AJSpotSniperSettings,
    NoTradeZone,
    SpotMood,
    SpotResult,
    SpotZone
} from "./AJSpotSniperTypes";
import {
    atrSeries,
    pivotPoints,
    sessionVwap,
    volumeSma
} from "./AJSpotSniperMath";

export const STRIKE_STEP: Record<string, number> = {
    NIFTY: 50,
    SENSEX: 100,
    BANKNIFTY: 100,
    FINNIFTY: 50,
    MIDCPNIFTY: 25
};

const MAX_ZONES_PER_SIDE = 6;
const BIG_VOLUME_MULT = 1.5;

type MutableZone = Omit<SpotZone, "label">;

export function strikeStepFor(index: string): number {
    return STRIKE_STEP[String(index).toUpperCase()] ?? 50;
}

export function analyzeSpot(
    c: AJCandle[],
    index: string,
    s: AJSpotSniperSettings
): SpotResult {

    const A = atrSeries(c);
    const V = volumeSma(c);
    const VW = sessionVwap(c);
    const P = pivotPoints(c, s.swingLeft, s.swingRight);

    const zones: MutableZone[] = [];
    const moodSeries: SpotMood[] = new Array<SpotMood>(c.length).fill("SIDEWAYS");
    const seenH: number[] = [];
    const seenL: number[] = [];
    let hp = 0;
    let lp = 0;
    let ntzNow: NoTradeZone | null = null;

    for (let i = 0; i < c.length; i++) {

        const k = c[i];

        // ---- new confirmed swings become zones ----
        while (hp < P.highs.length && P.highs[hp].confirm <= i) {
            const p = P.highs[hp++];
            seenH.push(p.price);
            const b = c[p.idx];
            const thick = Math.max(p.price - Math.max(b.open, b.close), A[p.idx] * 0.3);
            zones.push({
                kind: "RESISTANCE", top: p.price, bottom: p.price - thick,
                start: p.idx, end: null,
                big: (b.volume ?? 0) > BIG_VOLUME_MULT * V[p.idx], trap: false
            });
        }
        while (lp < P.lows.length && P.lows[lp].confirm <= i) {
            const p = P.lows[lp++];
            seenL.push(p.price);
            const b = c[p.idx];
            const thick = Math.max(Math.min(b.open, b.close) - p.price, A[p.idx] * 0.3);
            zones.push({
                kind: "SUPPORT", top: p.price + thick, bottom: p.price,
                start: p.idx, end: null,
                big: (b.volume ?? 0) > BIG_VOLUME_MULT * V[p.idx], trap: false
            });
        }

        // ---- zone life-cycle: flip / trap / invalidate ----
        for (const z of zones) {
            if (z.end !== null || z.start >= i) continue;
            if (z.kind === "RESISTANCE") {
                if (k.close > z.top) { z.kind = "FLIPPED_SUPPORT"; z.flipIdx = i; }
                else if (k.high > z.top && k.close < z.top) { z.trap = true; z.trapIdx = i; }
            } else if (z.kind === "SUPPORT") {
                if (k.close < z.bottom) { z.kind = "FLIPPED_RESISTANCE"; z.flipIdx = i; }
                else if (k.low < z.bottom && k.close > z.bottom) { z.trap = true; z.trapIdx = i; }
            } else if (z.kind === "FLIPPED_SUPPORT") {
                if (k.close < z.bottom) z.end = i;
            } else if (z.kind === "FLIPPED_RESISTANCE") {
                if (k.close > z.top) z.end = i;
            }
        }

        // ---- keep the live list bounded (oldest dropped first) ----
        const sides: SpotZone["kind"][][] = [
            ["RESISTANCE", "FLIPPED_RESISTANCE"],
            ["SUPPORT", "FLIPPED_SUPPORT"]
        ];
        for (const side of sides) {
            const live = zones.filter(z => z.end === null && side.includes(z.kind));
            for (let n = 0; n < live.length - MAX_ZONES_PER_SIDE; n++) {
                live[n].end = i;
            }
        }

        // ---- nearest zones above / below price -> no-trade zone ----
        const live = zones.filter(z => z.end === null && z.start < i);
        const above = live
            .filter(z => z.bottom > k.close)
            .sort((a, b) => a.bottom - b.bottom)[0];
        const below = live
            .filter(z => z.top < k.close)
            .sort((a, b) => b.top - a.top)[0];

        let ntz: NoTradeZone | null = null;
        if (above && below) {
            const gap = above.bottom - below.top;
            if (
                gap >= s.ntzGap &&
                k.close - below.top > s.ntzOffset &&
                above.bottom - k.close > s.ntzOffset
            ) {
                ntz = { bottom: below.top + s.ntzOffset, top: above.bottom - s.ntzOffset, start: i };
            }
        }

        // ---- structure: HH/HL vs LH/LL ----
        const h2 = seenH.slice(-2);
        const l2 = seenL.slice(-2);
        const bullStructure = h2.length === 2 && l2.length === 2 && h2[1] > h2[0] && l2[1] > l2[0];
        const bearStructure = h2.length === 2 && l2.length === 2 && h2[1] < h2[0] && l2[1] < l2[0];

        let mood: SpotMood = "SIDEWAYS";
        if (!ntz) {
            if (k.close > VW[i] && !bearStructure) mood = "BULLISH";
            else if (k.close < VW[i] && !bullStructure) mood = "BEARISH";
        }
        moodSeries[i] = mood;
        if (i === c.length - 1) ntzNow = ntz;
    }

    // ---- dashboard ----
    const last = c[c.length - 1];
    const mood = c.length > 0 ? moodSeries[c.length - 1] : "SIDEWAYS";
    const step = strikeStepFor(index);

    // Strike rule fitted from the screenshots: CE two steps ITM below spot, PE two steps ITM above spot.
    // Always suggested (the reference dashboard shows both strikes even in a sideways mood).
    const bestCE = !last ? null : Math.floor(last.close / step) * step - 2 * step;
    const bestPE = !last ? null : Math.ceil(last.close / step) * step + 2 * step;

    const labelOf = (z: MutableZone): string =>
        z.trap ? "RETAILERS TRAP"
            : z.kind === "FLIPPED_SUPPORT" ? "FLIPPED SUPPORT"
                : z.kind === "FLIPPED_RESISTANCE" ? "FLIPPED RESISTANCE"
                    : z.big ? (z.kind === "SUPPORT" ? "BIG PLAYERS SUPPORT" : "BIG PLAYERS RESISTANCE")
                        : z.kind;

    return {
        zones: s.showSMCZones ? zones.map(z => ({ ...z, label: labelOf(z) })) : [],
        noTradeZone: ntzNow,
        vwap: VW,
        moodSeries,
        dashboard: {
            marketMood:
                mood === "BULLISH" ? "BULLISH MOMENTUM"
                    : mood === "BEARISH" ? "BEARISH MOMENTUM"
                        : "SIDEWAYS (TRAP ZONE)",
            mentorAdvice:
                mood === "BULLISH" ? "ONLY PLAN CE ENTRIES"
                    : mood === "BEARISH" ? "ONLY PLAN PE ENTRIES"
                        : "WAIT FOR BREAKOUT",
            bestCE: bestCE !== null ? `${bestCE} CE` : "\u2014",
            bestPE: bestPE !== null ? `${bestPE} PE` : "\u2014",
            timeframeRule: "15m/5m Spot for Zones. Entries on 3m Premium.",
            spotPrice: last ? last.close : 0,
            strikeStep: step
        }
    };
}
