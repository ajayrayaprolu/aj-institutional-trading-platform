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

const MAX_LIVE_ZONES = 12;   // Pine keeps 12 zones in total (oldest dropped first)
const BIG_VOLUME_MULT = 1.5;
const NEAR_VWAP_ATR_MULT = 1.0;   // same as the Pine mentor: nearVwap = |close - vwap| <= 1 ATR

type MutableZone = Omit<SpotZone, "label">;

export function strikeStepFor(index: string): number {
    return STRIKE_STEP[String(index).toUpperCase()] ?? 50;
}

export function mentorOptionStrikes(spotPrice: number, index: string): { bestCE: number | null; bestPE: number | null } {
    if (!Number.isFinite(spotPrice) || spotPrice <= 0) return { bestCE: null, bestPE: null };
    const step = strikeStepFor(index);
    return {
        bestCE: Math.floor(spotPrice / step) * step - 2 * step,
        bestPE: Math.ceil(spotPrice / step) * step + 2 * step,
    };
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
            // zone age counts from the bar where the swing was confirmed (Pine: bornBar)
            if (i - (z.start + s.swingRight) > Math.max(1, s.zoneMaxAgeBars)) { z.end = i; continue; }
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

        // ---- keep the live list bounded: 12 zones in total, oldest dropped first (as in Pine) ----
        const liveAll = zones.filter(z => z.end === null);
        for (let n = 0; n < liveAll.length - MAX_LIVE_ZONES; n++) {
            liveAll[n].end = i;
        }

        // ---- nearest zones above / below price -> no-trade zone ----
        const live = zones.filter(z => z.end === null && z.start < i);
        const above = live
            .filter(z => z.bottom > k.close)
            .sort((a, b) => a.bottom - b.bottom)[0];
        const below = live
            .filter(z => z.top < k.close)
            .sort((a, b) => b.top - a.top)[0];

        // No-trade box: inside the nearest zones (offset), height capped at ntzMaxWidth and kept
        // around the current price, clamped to the zone boundaries (same maths as the Pine mentor).
        let ntz: NoTradeZone | null = null;
        if (above && below) {
            const gap = above.bottom - below.top;
            const availTop = above.bottom - s.ntzOffset;
            const availBottom = below.top + s.ntzOffset;
            const availWidth = availTop - availBottom;
            if (
                gap >= s.ntzGap &&
                k.close - below.top > s.ntzOffset &&
                above.bottom - k.close > s.ntzOffset &&
                availWidth > 0
            ) {
                const width = Math.min(availWidth, Math.max(1, s.ntzMaxWidth));
                const bottom = Math.max(availBottom, Math.min(k.close - width / 2, availTop - width));
                const top = Math.min(availTop, bottom + width);
                ntz = { bottom, top, start: i };
            }
        }

        // ---- structure: HH/HL vs LH/LL ----
        const h2 = seenH.slice(-2);
        const l2 = seenL.slice(-2);
        const bullStructure = h2.length === 2 && l2.length === 2 && h2[1] > h2[0] && l2[1] > l2[0];
        const bearStructure = h2.length === 2 && l2.length === 2 && h2[1] < h2[0] && l2[1] < l2[0];

        // Mood = side of session VWAP. Swing structure (15/15 pivots confirm 15 bars late, so it
        // lags on a trend day) may only veto the VWAP side while price is within 1 ATR of VWAP.
        // The no-trade zone does NOT force SIDEWAYS (the Pine mentor does not gate on it either).
        const nearVwap = Math.abs(k.close - VW[i]) <= A[i] * NEAR_VWAP_ATR_MULT;
        let mood: SpotMood = "SIDEWAYS";
        if (k.close > VW[i] && (!bearStructure || !nearVwap)) mood = "BULLISH";
        else if (k.close < VW[i] && (!bullStructure || !nearVwap)) mood = "BEARISH";
        moodSeries[i] = mood;
        if (i === c.length - 1) ntzNow = ntz;
    }

    // ---- dashboard ----
    const last = c[c.length - 1];
    const mood = c.length > 0 ? moodSeries[c.length - 1] : "SIDEWAYS";
    const step = strikeStepFor(index);

    // Strike rule fitted from the screenshots: CE two steps ITM below spot, PE two steps ITM above spot.
    // Always suggested (the reference dashboard shows both strikes even in a sideways mood).
    const mentorStrikes = last ? mentorOptionStrikes(last.close, index) : { bestCE: null, bestPE: null };
    const bestCE = mentorStrikes.bestCE;
    const bestPE = mentorStrikes.bestPE;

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
