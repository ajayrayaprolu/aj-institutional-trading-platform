// Spot & SMC Mentor (index chart):
//  - swing support / resistance zones
//  - flipped support / resistance
//  - big-player zones (volume spike at the swing)
//  - retailers trap (wick through zone, close back inside)
//  - no-trade zone
//  - market mood, mentor advice, best CE / PE strike

import type {
  AJCandle,
  AJSpotSniperSettings,
  NoTradeZone,
  SpotDebugRow,
  SpotMood,
  SpotResult,
  SpotReversal,
  SpotZone
} from "./AJSpotSniperTypes";
import {
  pineAtr,
  pineVolumeSma,
  pivotPoints,
  sessionVwap
} from "./AJSpotSniperMath";

export const STRIKE_STEP: Record<string, number> = {
  NIFTY: 50,
  SENSEX: 100,
  BANKNIFTY: 100,
  FINNIFTY: 50,
  MIDCPNIFTY: 25
};

const BIG_VOLUME_MULT = 1.5;
const NEAR_VWAP_ATR_MULT = 1.0;   // same as the Pine mentor: nearVwap = |close - vwap| <= 1 ATR

type MutableZone = Omit<SpotZone, "label">;

// Pine zonefix4 display filter: nearest zones at/above and at/below price, overlapping ones hidden.
function markShown(live: MutableZone[], close: number, perSide: number): void {
  live.forEach(z => { z.show = false; });
  for (let side = 0; side < 2; side++) {
    for (let pick = 0; pick < perSide; pick++) {
      let best: MutableZone | null = null;
      let bestDist = Infinity;
      for (const z of live) {
        const onSide = side === 0 ? z.top >= close : z.bottom <= close;
        if (!onSide || z.show) continue;
        const dist = close > z.top ? close - z.top : close < z.bottom ? z.bottom - close : 0;
        const overlaps = live.some(o => o.show && z.bottom <= o.top && z.top >= o.bottom);
        if (!overlaps && dist <= bestDist) { best = z; bestDist = dist; }
      }
      if (best) best.show = true;
    }
  }
}

export function strikeStepFor(index: string): number {
  return STRIKE_STEP[String(index).toUpperCase()] ?? 50;
}

export function mentorOptionStrikes(spotPrice: number, index: string): { bestCE: number | null; bestPE: number | null; } {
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
  s: AJSpotSniperSettings,
  nowSec: number = Math.floor(Date.now() / 1000)    // decides whether the last candle is closed
): SpotResult {

  const A = pineAtr(c);
  const V = pineVolumeSma(c);
  const VW = sessionVwap(c);
  const P = pivotPoints(c, s.swingLeft, s.swingRight);

  const zones: MutableZone[] = [];
  const moodSeries: SpotMood[] = new Array<SpotMood>(c.length).fill("SIDEWAYS");
  const seenH: number[] = [];
  const seenL: number[] = [];
  let hp = 0;
  let lp = 0;
  let ntzNow: NoTradeZone | null = null;

  const isSensex = String(index).toUpperCase() === "SENSEX";
  const barSec = c.length > 1 ? Math.min(...c.slice(-20).map((k, i, a) => i ? k.time - a[i - 1].time : Infinity)) : 300;
  const maxZones = Math.max(4, s.maxZones);
  const capZones = (i: number): void => {
    const all = zones.filter(z => z.end === null);
    for (let n = 0; n < all.length - maxZones; n++) all[n].end = i;
  };
  let aged = 0;
  let made = 0;
  let lastHpBar = -100;
  let reversal: SpotReversal | null = null;
  let liveCue: SpotResult["liveCue"] = null;

  // display-only probe of swing 15/15 levels (same as the Pine DEBUG row)
  const P15 = pivotPoints(c, 15, 15);
  let h15 = 0;
  let l15 = 0;
  let s15High: number | null = null;
  let s15Low: number | null = null;
  let brk: SpotDebugRow["brk"] = "-";
  let brkBar: number | null = null;
  let debug: SpotDebugRow = {
    vwap: NaN, structure: "MIXED", near: false, live: 0, aged: 0, made: 0,
    above: null, aboveTop: null, belowBottom: null, below: null, inZone: false,
    ph: null, pl: null, s15High: null, s15Low: null, brk: "-", brkBarsAgo: null, range: "INSIDE"
  };

  for (let i = 0; i < c.length; i++) {

    const k = c[i];

    // ---- new confirmed swings become zones ----
    while (hp < P.highs.length && P.highs[hp].confirm <= i) {
      const p = P.highs[hp++];
      seenH.push(p.price);
      const b = c[p.idx];
      const thick = Math.max(p.price - Math.max(b.open, b.close), (Number.isNaN(A[p.idx]) ? A[i] : A[p.idx]) * s.zoneFloorAtr);
      zones.push({
        kind: "RESISTANCE", top: p.price, bottom: p.price - thick,
        start: p.idx, end: null,
        big: (b.volume ?? 0) > BIG_VOLUME_MULT * V[p.idx], trap: false
      });
      made++;
      capZones(i);
    }
    while (lp < P.lows.length && P.lows[lp].confirm <= i) {
      const p = P.lows[lp++];
      seenL.push(p.price);
      const b = c[p.idx];
      const thick = Math.max(Math.min(b.open, b.close) - p.price, (Number.isNaN(A[p.idx]) ? A[i] : A[p.idx]) * s.zoneFloorAtr);
      zones.push({
        kind: "SUPPORT", top: p.price + thick, bottom: p.price,
        start: p.idx, end: null,
        big: (b.volume ?? 0) > BIG_VOLUME_MULT * V[p.idx], trap: false
      });
      made++;
      capZones(i);
    }

    // ---- zone life-cycle: flip / trap / invalidate ----
    for (const z of zones) {
      if (z.end !== null || z.start >= i) continue;
      // zone age counts from the bar where the swing was confirmed (Pine: bornBar)
      if (i - (z.start + s.swingRight) > Math.max(1, s.zoneMaxAgeBars)) { z.end = i; aged++; continue; }
      if (z.kind === "RESISTANCE") {
        if (k.close > z.top) { z.kind = "FLIPPED_SUPPORT"; z.flipIdx = i; z.trap = false; }
        else if (k.high > z.top && k.close < z.top) { z.trap = true; z.trapIdx = i; }
      } else if (z.kind === "SUPPORT") {
        if (k.close < z.bottom) { z.kind = "FLIPPED_RESISTANCE"; z.flipIdx = i; z.trap = false; }
        else if (k.low < z.bottom && k.close > z.bottom) { z.trap = true; z.trapIdx = i; }
      } else if (z.kind === "FLIPPED_SUPPORT") {
        if (k.close < z.bottom) { z.kind = "FLIPPED_RESISTANCE"; z.flipIdx = i; z.trap = false; }   // zonefix: flips back
      } else if (z.kind === "FLIPPED_RESISTANCE") {
        if (k.close > z.top) { z.kind = "FLIPPED_SUPPORT"; z.flipIdx = i; z.trap = false; }
      }
    }

    // ---- nearest zones above / below price -> no-trade zone ----
    const live = zones.filter(z => z.end === null && z.start < i);
    const above = live
      .filter(z => (z.kind === "RESISTANCE" || z.kind === "FLIPPED_RESISTANCE") && z.bottom > k.close)
      .sort((a, b) => a.bottom - b.bottom)[0];
    const below = live
      .filter(z => (z.kind === "SUPPORT" || z.kind === "FLIPPED_SUPPORT") && z.top < k.close)
      .sort((a, b) => b.top - a.top)[0];

    // ---- HIGH PROBABILITY REVERSAL: one box, the latest replaces the previous one ----
    const sup = live.find(z => (z.kind === "SUPPORT" || z.kind === "FLIPPED_SUPPORT")
      && k.low <= z.top + A[i] * 0.15 && k.close >= z.bottom);
    const res = live.find(z => (z.kind === "RESISTANCE" || z.kind === "FLIPPED_RESISTANCE")
      && k.high >= z.bottom - A[i] * 0.15 && k.close <= z.top);
    const bullRev = !!sup && i > 0 && k.close > k.open && k.close > c[i - 1].close;
    const bearRev = !!res && i > 0 && k.close < k.open && k.close < c[i - 1].close;
    const closed = i < c.length - 1 || nowSec >= k.time + barSec;
    if (closed && (bullRev || bearRev) && i - lastHpBar >= 6) {
      lastHpBar = i;
      const hit = (bullRev ? sup : res) as MutableZone;
      reversal = { idx: i, top: hit.top, bottom: hit.bottom, bull: bullRev };
    }
    if (i === c.length - 1 && (bullRev || bearRev) && lastHpBar !== i) {
      liveCue = { bull: bullRev, price: bullRev ? k.low : k.high };
    }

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
    const inZone = live.some(z => k.close >= z.bottom && k.close <= z.top);
    if (s.sensexZoneRule && isSensex && inZone) mood = "SIDEWAYS";
    moodSeries[i] = mood;

    // ---- 15/15 probe ----
    while (h15 < P15.highs.length && P15.highs[h15].confirm <= i) s15High = P15.highs[h15++].price;
    while (l15 < P15.lows.length && P15.lows[l15].confirm <= i) s15Low = P15.lows[l15++].price;
    if (s15High !== null && k.close > s15High && brk !== "UP") { brk = "UP"; brkBar = i; }
    if (s15Low !== null && k.close < s15Low && brk !== "DN") { brk = "DN"; brkBar = i; }

    if (i === c.length - 1) {
      ntzNow = ntz;
      markShown(live, k.close, Math.max(1, s.zonesPerSide));
      debug = {
        vwap: VW[i],
        structure: bullStructure ? "BULL-STR" : bearStructure ? "BEAR-STR" : "MIXED",
        near: nearVwap, live: live.length, aged, made,
        above: above?.bottom ?? null, aboveTop: above?.top ?? null,
        belowBottom: below?.bottom ?? null, below: below?.top ?? null,
        inZone,
        ph: seenH.length ? seenH[seenH.length - 1] : null,
        pl: seenL.length ? seenL[seenL.length - 1] : null,
        s15High, s15Low, brk,
        brkBarsAgo: brkBar === null ? null : i - brkBar,
        range: s15High !== null && k.close > s15High ? "ABOVE" : s15Low !== null && k.close < s15Low ? "BELOW" : "INSIDE"
      };
    }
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
    reversal,
    liveCue,
    debug,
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
