//======================================================
// src/indicators/AJSpotSniper/SniperEngine.ts
// SMC Sniper (option premium chart):
//   sell-side liquidity sweep -> displacement / order block / FVG demand
//   -> BUY (option buyer) with ENTRY, SL (capped), T1/T2/T3, trailing SL
//   and SL / TP1 / TP2 / TP3 hit events.
// gate(i) lets the merged indicator veto entries using the spot mood.
//======================================================

import { SNIPER_END_MIN, SNIPER_MAX_TRADES_PER_DAY, SNIPER_START_MIN } from "./AJSpotSniperTypes";
import type {
    AJCandle,
    AJSpotSniperSettings,
    SniperResult,
    SniperSweep,
    SniperTrade,
    SniperTrap,
    SniperZone
} from "./AJSpotSniperTypes";
import {
    atrSeries,
    istDay,
    istMinutes,
    pivotPoints,
    sessionVwap,
    volumeSma
} from "./AJSpotSniperMath";
import type { Pivot } from "./AJSpotSniperMath";

interface PendingReEntry {
    root: SniperTrade;     // the original trade (re-entries always point at the root)
    exitIdx: number;
    touched: boolean;      // price has come back to the original entry
    low: number;           // lowest low since the exit (basis for the re-entry SL)
}

//------------------------------------------------------
// SARMA targets - FIXED distances from the entry price, independent of the stop distance.
// Verified on 12 SARMA entries (every T1/T2/T3 label matched, e.g. entry 116.75 -> 135 / 152 / 167):
//   Nifty  : +18 / +35 / +50
//   Sensex : +32 / +63 / +90
// Other indices keep 1R / 2R / 2.8R of the stop distance.
//------------------------------------------------------
const SARMA_TARGETS: Record<string, [number, number, number]> = {
    SENSEX: [32, 63, 90],
    NIFTY: [18, 35, 50]
};

export function targetsFor(
    entry: number,
    risk: number,
    index: string,
    s: AJSpotSniperSettings
): { t1: number; t2: number; t3: number } {
    const fixed = SARMA_TARGETS[index];
    if (fixed) return { t1: entry + fixed[0], t2: entry + fixed[1], t3: entry + fixed[2] };
    const unit = Math.max(risk, s.minTargetPoints);
    return { t1: entry + unit, t2: entry + s.t2Mult * unit, t3: entry + s.t3Mult * unit };
}

// SARMA entry (fitted on 6 SARMA entries over 3 days of real IndStocks candles, with the "no entry here" checks):
//   1) a bar j "sweeps": it pierces one of the previous 5 lows and closes back above that low by at least 0.1 x ATR
//      (a tiny reclaim does not count - that was producing entries SARMA never took)
//   2) the entry is the first GREEN candle that closes 2 to 4 bars after that sweep bar (entry price = that candle's close)
export function sarmaSweepBar(c: AJCandle[], i: number, A: number[]): number {
    for (let d = 2; d <= 4; d++) {
        const j = i - d;
        if (j < 6) break;
        for (let x = j - 5; x < j; x++) {
            if (c[j].low < c[x].low && c[j].close > c[x].low + 0.1 * A[j]) return j;
        }
    }
    return -1;
}

// entry confirmation candle.
//   strict  : green, closes above the previous high, body >= 50% of the range   (original rule)
//   bull    : green, body >= 30% of the range
//   reclaim : green, closes above the previous close, body >= 30% of the range
//   green   : any green candle
//   none    : no confirmation candle at all (sweep + zone only)
export function entryConfirm(k: AJCandle, pk: AJCandle, s: AJSpotSniperSettings): boolean {
    const body = Math.abs(k.close - k.open);
    const rng = k.high - k.low;
    switch (s.confirmMode) {
        case "none": return true;
        case "green": return k.close > k.open;
        case "bull": return k.close > k.open && body >= 0.3 * rng;
        case "reclaim": return k.close > k.open && k.close > pk.close && body >= 0.3 * rng;
        default: return k.close > k.open && k.close > pk.high && body >= 0.5 * rng;
    }
}

export function analyzeSniper(
    c: AJCandle[],
    index: string,
    s: AJSpotSniperSettings,
    gate: (i: number) => boolean = () => true
): SniperResult {

    const A = atrSeries(c);
    const V = volumeSma(c);
    const VW = sessionVwap(c);
    const P = pivotPoints(c, s.swingLen, s.swingLen);

    const idx = String(index).toUpperCase();
    const cap =
        idx === "SENSEX" ? s.sensexMaxSLCap
            : idx === "NIFTY" ? s.niftyMaxSLCap
                : s.otherMaxSLCap;

    const demand: SniperZone[] = [];
    const supply: SniperZone[] = [];
    const trades: SniperTrade[] = [];
    const sweeps: SniperSweep[] = [];
    const traps: SniperTrap[] = [];
    const pH: Pivot[] = [];
    const pL: Pivot[] = [];

    let open: SniperTrade | null = null;
    let pending: PendingReEntry | null = null;
    const reCount = new Map<number, number>();
    let lastSig = -1e9;
    let hp = 0;
    let lp = 0;
    let day: number | null = null;
    let today = 0;

    for (let i = 2; i < c.length; i++) {

        const k = c[i];
        const pk = c[i - 1];

        while (hp < P.highs.length && P.highs[hp].confirm <= i) pH.push(P.highs[hp++]);
        while (lp < P.lows.length && P.lows[lp].confirm <= i) pL.push(P.lows[lp++]);

        const d = istDay(k.time);
        if (d !== day) {
            day = d;
            today = 0;
        }

        // ---- NIFTY / SENSEX option trades are intraday: whatever is still open when the exchange session is over (15:30 IST)
        //      is closed at the last session close. Without this a winner that is still trailing (e.g. entry 63, target 3 hit days ago,
        //      trailing stop far below price) stays "open" for days and "Wait for Target/SL" blocks every new entry.
        //      It runs BEFORE the next morning's candle, which this feed stamps at 15:39 of the previous day. ----
        if (open && (idx === "NIFTY" || idx === "SENSEX") && (istMinutes(k.time) >= 15 * 60 + 30 || d !== istDay(open.time))) {
            const t = open;
            t.exit = pk.close;
            t.exitIdx = Math.max(t.idx, i - 1);
            t.status = "SESSION_END";
            t.events.push({ idx: t.exitIdx, type: "SESSION_END", price: pk.close });
            open = null;
            pending = null;
        }

        // ---- manage the open trade first (SL before targets: conservative) ----
        if (open) {
            const t = open;
            if (k.low <= t.sl) {
                t.exit = t.sl;
                t.exitIdx = i;
                t.status = t.sl > t.sl0 + 1e-9 ? "TRAIL_SL_HIT" : "SL_HIT";
                t.events.push({ idx: i, type: t.status, price: t.sl });
                open = null;

                // protected winner stopped out -> watch for a managed re-entry
                const root: SniperTrade = t.parentId !== null ? trades[t.parentId - 1] : t;
                pending =
                    s.enableReEntry && root.tp1 && (reCount.get(root.id) ?? 0) < s.maxReEntries
                        ? { root, exitIdx: i, touched: false, low: k.low }
                        : null;
            } else {
                t.hh = Math.max(t.hh, k.high);
                const moveStop = (to: number): void => {
                    if (to > t.sl + 1e-9) {
                        t.sl = to;
                        t.slPath.push({ idx: i, sl: to });
                    }
                };
                if (!t.tp1 && k.high >= t.t1) {
                    t.tp1 = true;
                    moveStop(t.entry);                       // TP1 -> stop to break-even
                    t.events.push({ idx: i, type: "TP1_HIT", price: t.t1 });
                }
                if (t.tp1 && !t.tp2 && k.high >= t.t2) {
                    t.tp2 = true;
                    moveStop(t.t1);                          // TP2 -> lock TP1
                    t.events.push({ idx: i, type: "TP2_HIT", price: t.t2 });
                }
                if (t.tp2 && !t.tp3 && k.high >= t.t3) {
                    t.tp3 = true;
                    moveStop(t.t2);                          // TP3 -> lock TP2, trail from here
                    t.events.push({ idx: i, type: "TP3_HIT_TRAIL_NOW", price: t.t3 });
                }
                if (s.useTrailingSL && t.tp1) {
                    const tsl = t.hh - s.trailingATRMult * A[i];
                    if (tsl > t.sl && tsl < k.close) {
                        moveStop(tsl);
                        t.trail = true;
                    }
                }
                const hit = (n: string): boolean => t.events.some(e => e.type.startsWith(n));
                t.status = hit("TP3") ? "TP3_HIT" : hit("TP2") ? "TP2_HIT" : hit("TP1") ? "TP1_HIT" : "RUNNING";
            }
        }

        // ---- demand / supply: displacement -> order block, 3-bar gap -> FVG ----
        const body = Math.abs(k.close - k.open);
        const rng = k.high - k.low;
        if (i > 5 && A[i - 1] > 0) {
            if (k.close > k.open && body >= s.obDisplacement * A[i - 1] && k.close > pk.high) {
                for (let j = i - 1; j >= Math.max(0, i - 5); j--) {
                    if (c[j].close < c[j].open) {
                        demand.push({ kind: "BULL_OB", top: c[j].high, bottom: c[j].low, start: j, end: null });
                        break;
                    }
                }
            }
            if (k.close < k.open && body >= s.obDisplacement * A[i - 1] && k.close < pk.low) {
                for (let j = i - 1; j >= Math.max(0, i - 5); j--) {
                    if (c[j].close > c[j].open) {
                        supply.push({ kind: "BEAR_OB", top: c[j].high, bottom: c[j].low, start: j, end: null });
                        break;
                    }
                }
            }
            if (k.low > c[i - 2].high) {
                demand.push({ kind: "BULL_FVG", top: k.low, bottom: c[i - 2].high, start: i - 2, end: null });
            }
            if (k.high < c[i - 2].low) {
                supply.push({ kind: "BEAR_FVG", top: c[i - 2].low, bottom: k.high, start: i - 2, end: null });
            }
        }
        for (const z of demand) if (z.end === null && k.close < z.bottom) z.end = i;
        for (const z of supply) if (z.end === null && k.close > z.top) z.end = i;

        // ---- liquidity sweeps / retailer traps ----
        const recentLows = pL.filter(p => i - p.idx <= 40).slice(-3);
        const recentHighs = pH.filter(p => i - p.idx <= 40).slice(-3);
        const lowLvl = recentLows.length ? Math.min(...recentLows.map(p => p.price)) : null;
        const highLvl = recentHighs.length ? Math.max(...recentHighs.map(p => p.price)) : null;
        if (lowLvl !== null && k.low < lowLvl && k.close > lowLvl) {
            sweeps.push({ idx: i, level: lowLvl, low: k.low });
        }
        if (highLvl !== null && k.high > highLvl && k.close < highLvl) {
            traps.push({ idx: i, level: highLvl, top: k.high });
        }

        // ---- re-entry bookkeeping: has price come back to the original entry? ----
        if (pending && !open) {
            pending.low = Math.min(pending.low, k.low);
            if (k.low <= pending.root.entry) pending.touched = true;
            if (i - pending.exitIdx > s.reEntryWindowBars) pending = null;
        }

        // ---- entry (option buyer: always BUY the premium) ----
        if (open && s.waitForTargetSL) continue;
        const mins = istMinutes(k.time);
        if (mins < SNIPER_START_MIN || mins > SNIPER_END_MIN) continue;
        if (today >= SNIPER_MAX_TRADES_PER_DAY || !gate(i)) continue;

        // ---- re-entry: pulled back to the original entry + bullish confirmation ----
        if (
            pending &&
            pending.touched &&
            i - pending.exitIdx >= s.reEntryCooldownBars &&
            k.close > k.open && k.close > pk.high && body >= 0.5 * rng
        ) {
            const root = pending.root;
            const reEntry = k.close;
            let reSl = pending.low - 0.05 * A[i];
            if (reEntry - reSl > cap) reSl = reEntry - cap;
            if (reEntry - reSl < 2) reSl = reEntry - 2;

            // a re-entry rides the ORIGINAL targets, unless price is already beyond T1 - then it gets fresh targets
            const fresh = root.t1 <= reEntry ? targetsFor(reEntry, reEntry - reSl, idx, s) : null;
            const re: SniperTrade = {
                id: trades.length + 1,
                idx: i,
                time: k.time,
                entry: reEntry,
                sl: reSl,
                sl0: reSl,
                t1: fresh ? fresh.t1 : root.t1,
                t2: fresh ? fresh.t2 : root.t2,
                t3: fresh ? fresh.t3 : root.t3,
                tp1: fresh ? false : true,   // riding the parent's targets: it already banked TP1; fresh targets start clean
                tp2: fresh ? false : root.tp2,
                tp3: fresh ? false : root.tp3,
                trail: false,
                hh: k.high,
                status: "RUNNING",
                exit: null,
                exitIdx: null,
                reason: "RE-ENTRY (PULLBACK TO ENTRY)",
                spotMood: null,
                isReEntry: true,
                parentId: root.id,
                slPath: [],
                events: [{ idx: i, type: "RE_ENTRY", price: reEntry }]
            };
            trades.push(re);
            open = re;
            reCount.set(root.id, (reCount.get(root.id) ?? 0) + 1);
            pending = null;
            today++;
            continue;
        }

        if (i - lastSig < s.cooldownBars) continue;
        if (s.requireAboveAvgVolume && !((k.volume ?? 0) > V[i])) continue;
        if (s.requireAboveVWAP && !(k.close > VW[i])) continue;

        const entry = k.close;
        let sl: number;
        let reason: string;

        if (s.entryMode === "sarma") {
            if (sarmaSweepBar(c, i, A) < 0) continue;
            if (!(k.close > k.open)) continue;
            let lo = Infinity;
            for (let q = Math.max(0, i - 10); q <= i; q++) lo = Math.min(lo, c[q].low);
            sl = lo - 0.05 * A[i];
            reason = "SWEEP+GREEN (SARMA)";
        } else {
            let sw: SniperSweep | undefined;
            for (let q = sweeps.length - 1; q >= 0; q--) {
                if (i - sweeps[q].idx <= s.sweepLookback) { sw = sweeps[q]; break; }
            }
            if (!sw) continue;

            if (!entryConfirm(k, pk, s)) continue;

            let zone: SniperZone | undefined;
            for (let q = demand.length - 1; q >= 0; q--) {
                const z = demand[q];
                if (z.end === null && z.start <= i && k.low <= z.top + 0.25 * A[i] && k.close > z.bottom) {
                    zone = z;
                    break;
                }
            }
            if (!zone && sw.idx < i - 1) continue;   // needs a demand tap, or an immediate reclaim

            sl = Math.min(sw.low, zone ? zone.bottom : Infinity, k.low) - 0.05 * A[i];
            reason = zone ? `SWEEP+${zone.kind}` : "SWEEP+RECLAIM";
        }

        if (entry - sl > cap) sl = entry - cap;   // Nifty / Sensex max SL cap
        if (entry - sl < 2) sl = entry - 2;
        const tg = targetsFor(entry, entry - sl, idx, s);

        const t: SniperTrade = {
            id: trades.length + 1,
            idx: i,
            time: k.time,
            entry,
            sl,
            sl0: sl,
            t1: tg.t1,
            t2: tg.t2,
            t3: tg.t3,
            tp1: false, tp2: false, tp3: false, trail: false,
            hh: k.high,
            status: "RUNNING",
            exit: null,
            exitIdx: null,
            reason,
            spotMood: null,
            isReEntry: false,
            parentId: null,
            slPath: [],
            events: [{ idx: i, type: "ENTRY", price: entry }]
        };
        trades.push(t);
        open = t;
        pending = null;
        lastSig = i;
        today++;
    }

    const done = trades.filter(t => t.exit !== null);
    const points = done.reduce((sum, t) => sum + ((t.exit as number) - t.entry), 0);

    return {
        trades,
        demand: s.showFVGOB ? demand : [],
        supply: s.showFVGOB ? supply : [],
        sweeps,
        traps,
        stats: {
            trades: trades.length,
            closed: done.length,
            wins: done.filter(t => (t.exit as number) > t.entry).length,
            points: Number(points.toFixed(2))
        }
    };
}
