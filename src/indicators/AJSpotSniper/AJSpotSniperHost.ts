//======================================================
// src/indicators/AJSpotSniper/AJSpotSniperHost.ts
// Host adapter: engine results -> the HostResult contract that
// ChartEngine already renders for AJIndicator
// (markers, runtimePanel, zones, price-level inputs).
//======================================================

import type { Time } from "lightweight-charts";
import type { InstitutionalZone } from "../../charts/primitives/InstitutionalZonePrimitive";
import type {
    AJCandle,
    AJSpotSniperSettings,
    SniperResult,
    SniperTrade,
    SpotMood,
    SpotResult,
    SpotZone
} from "./AJSpotSniperTypes";
import type { TradeLevelSegment } from "./TradeLevelSegmentsPrimitive";
import { analyzeSpot } from "./AJSpotMentorEngine";
import { analyzeSniper } from "./AJSniperEngine";
import { istDay, normalizeCandles } from "./AJSpotSniperMath";

//------------------------------------------------------
// OUTPUT CONTRACT
//------------------------------------------------------
export interface HostMarker {
    time: number;
    position: "aboveBar" | "belowBar";
    shape: "arrowUp" | "arrowDown";
    color: string;
    text: string;
    action: "BUY" | "SELL";
}

export interface AJSpotSniperDashboard {
    scope: "SPOT" | "PREMIUM";
    marketMood: string;
    mentorAdvice: string;
    bestCE: string;
    bestPE: string;
    timeframeRule: string;
    spotPrice: number;
    strikeStep: number;
    expiry?: string | null;
    gate: string;
    stats: string;
}

export interface AJSpotSniperHostResult {
    source: "AJ_SPOT_SNIPER";
    markers: HostMarker[];
    runtimePanel: Record<string, unknown> | null;
    demandZones: InstitutionalZone[];
    supplyZones: InstitutionalZone[];
    fvgZones: InstitutionalZone[];
    liquidityZones: InstitutionalZone[];
    orderBlockZones: InstitutionalZone[];
    targetZones: InstitutionalZone[];
    neutralZones: InstitutionalZone[];
    tradeLevels: TradeLevelSegment[];
    spotDashboard: AJSpotSniperDashboard | null;
    sniper: SniperResult | null;
    spot: SpotResult | null;
}

export interface AJSpotSniperRunInput {
    candles: readonly AJCandle[];
    spotCandles: readonly AJCandle[] | null;
    index: string;
    optionType: string;
    isOptionChart: boolean;
    symbol: string;
    expiry?: string;
    settings: AJSpotSniperSettings;
}

//------------------------------------------------------
// COLORS
//------------------------------------------------------
const GREEN = "rgba(0,200,120,0.18)";
const GREEN_B = "rgba(0,200,120,0.85)";
const RED = "rgba(255,70,90,0.18)";
const RED_B = "rgba(255,70,90,0.85)";
const AMBER = "rgba(255,170,0,0.20)";
const AMBER_B = "rgba(255,170,0,0.9)";
const GREY = "rgba(150,150,150,0.28)";
const GREY_B = "rgba(190,190,190,0.8)";
const BLUE = "rgba(64,140,255,0.16)";
const BLUE_B = "rgba(64,140,255,0.85)";

function zone(
    id: string,
    type: InstitutionalZone["type"],
    from: number,
    to: number,
    low: number,
    high: number,
    color: string,
    borderColor: string,
    label: string
): InstitutionalZone {
    return {
        id, type,
        from: from as Time,
        to: to as Time,
        low: Math.min(low, high),
        high: Math.max(low, high),
        color, borderColor, label
    };
}

//------------------------------------------------------
// TRADE LEVEL SEGMENTS (drawn by TradeLevelSegmentsPrimitive)
//   ENTRY (blue) | SL staircase (red) | T1 T2 dashed + T3 solid (green) | RE-ENTRY / RE-SL (cyan / red)
//------------------------------------------------------
const C_ENTRY = "#2196f3";
const C_RE = "#00bcd4";
const C_SL = "#f23645";
const C_TP = "#1fd11f";
const C_TP3 = "#2e7d32";

/** 153 -> "153", 122.27 -> "122.27" (compact like the reference, still exact to 2 decimals) */
function fmtPx(v: number): string {
    return String(Number(v.toFixed(2)));
}

// The newest trade is pinned to the right edge like the SARMA reference (open: running, closed: faded);
// the trade before it is drawn where it happened (entry bar -> exit bar), faded.
const PIN_LATEST_RIGHT = true;

function tradeSegments(
    t: SniperTrade,
    c: AJCandle[],
    lastIdx: number,
    isLatest: boolean
): TradeLevelSegment[] {

    const out: TradeLevelSegment[] = [];
    const base = `tl-${t.id}`;
    const closed = t.exit !== null && t.exitIdx !== null;
    const pinRight = isLatest && PIN_LATEST_RIGHT && !closed;     // only a RUNNING trade is pinned to the right edge
    const endIdx = closed ? Math.min(lastIdx, t.exitIdx as number) : lastIdx;
    const common = {
        tradeId: t.id,
        from: c[t.idx].time,
        to: c[Math.max(t.idx, endIdx)].time,
        startIdx: t.idx,
        endIdx: Math.max(t.idx, endIdx),
        anchorIdx: lastIdx,
        anchorTime: c[lastIdx].time,
        pinRight,
        dim: closed
    };
    const hit = (prefix: string): boolean => t.events.some(q => q.type.startsWith(prefix));

    out.push({
        ...common, id: `${base}-entry`, kind: t.isReEntry ? "reentry" : "entry",
        price: t.entry, color: t.isReEntry ? C_RE : C_ENTRY, style: "solid",
        label: `${t.isReEntry ? "RE-ENTRY" : "ENTRY"}: ${fmtPx(t.entry)}`
    });

    out.push({
        ...common, id: `${base}-sl`, kind: t.isReEntry ? "resl" : "sl",
        price: t.sl0, color: C_SL, style: "solid",
        label: `${t.isReEntry ? "RE-SL" : t.status === "SL_HIT" && t.slPath.length === 0 ? "SL HIT" : "SL"}: ${fmtPx(t.sl0)}`
    });
    if (t.slPath.length > 0 && Math.abs(t.sl - t.sl0) > 1e-9) {
        out.push({
            ...common, id: `${base}-tsl`, kind: "tsl",
            price: t.sl, color: C_SL, style: "dashed",
            label: `TSL: ${fmtPx(t.sl)}`
        });
    }

    const targets: [string, string, number, boolean][] = [
        ["T1", "TP1", t.t1, false], ["T2", "TP2", t.t2, false], ["T3", "TP3", t.t3, true]
    ];
    for (const [name, evt, price, solid] of targets) {
        if (t.isReEntry && price <= t.entry) continue;     // already behind a re-entry
        out.push({
            ...common, id: `${base}-${name}`, kind: solid ? "tp3" : "tp",
            price, color: solid ? C_TP3 : C_TP, style: solid ? "solid" : "dashed",
            label: `${name}: ${fmtPx(price)}${hit(evt) ? " \u2713" : ""}`,
            icon: solid ? "target" : undefined
        });
    }

    return out;
}

export function inferIndex(text: string): string {
    const t = String(text ?? "").toUpperCase();
    if (/BANK|40000003/.test(t)) return "BANKNIFTY";
    if (/SENSEX|40000006/.test(t)) return "SENSEX";
    if (/FINNIFTY/.test(t)) return "FINNIFTY";
    if (/MIDCP/.test(t)) return "MIDCPNIFTY";
    if (/NIFTY|40000001/.test(t)) return "NIFTY";
    // not a known index (stock / commodity / crypto underlying): keep its own name so
    // the "other" stop-loss cap applies instead of the Nifty cap
    return t.replace(/[^A-Z0-9&-]/g, "") || "NIFTY";
}

function spotZoneToChart(z: SpotZone, c: AJCandle[], n: number): InstitutionalZone {
    const from = c[z.start].time;
    const to = z.end !== null ? c[z.end].time : c[c.length - 1].time;
    const id = `spot-${z.kind}-${z.start}-${n}`;
    if (z.trap) return zone(id, "retailersTrap", from, to, z.bottom, z.top, AMBER, AMBER_B, "RETAILERS TRAP");
    switch (z.kind) {
        case "FLIPPED_SUPPORT":
            return zone(id, "flippedSupport", from, to, z.bottom, z.top, GREEN, GREEN_B, "FLIPPED SUPPORT");
        case "FLIPPED_RESISTANCE":
            return zone(id, "flippedResistance", from, to, z.bottom, z.top, RED, RED_B, "FLIPPED RESISTANCE");
        case "SUPPORT":
            return zone(id, "demand", from, to, z.bottom, z.top, GREEN, GREEN_B, z.label);
        default:
            return zone(id, "supply", from, to, z.bottom, z.top, RED, RED_B, z.label);
    }
}

function activeTrade(trades: SniperTrade[]): SniperTrade | null {
    const last = trades.length ? trades[trades.length - 1] : null;
    return last && last.exit === null ? last : null;
}

//------------------------------------------------------
// RUN
//------------------------------------------------------
export function runAJSpotSniper(
    input: AJSpotSniperRunInput
): AJSpotSniperHostResult | null {

    const s = input.settings;
    const c = normalizeCandles(input.candles);
    if (c.length < 30) return null;

    const last = c[c.length - 1];
    const empty: AJSpotSniperHostResult = {
        source: "AJ_SPOT_SNIPER",
        markers: [], runtimePanel: null,
        demandZones: [], supplyZones: [], fvgZones: [], liquidityZones: [],
        orderBlockZones: [], targetZones: [], neutralZones: [], tradeLevels: [],
        spotDashboard: null, sniper: null, spot: null
    };

    //--------------------------------------------------
    // SPOT CHART: mentor only
    //--------------------------------------------------
    if (!input.isOptionChart) {

        if (!s.enableSpotMentor) return empty;

        const spot = analyzeSpot(c, input.index, s);

        const closeNow = last.close;
        const live = spot.zones
            .filter(z => z.end === null)
            .sort((a, b) =>
                Math.abs((a.top + a.bottom) / 2 - closeNow) -
                Math.abs((b.top + b.bottom) / 2 - closeNow))
            .slice(0, 8);

        const neutral = live.map((z, n) => spotZoneToChart(z, c, n));
        if (spot.noTradeZone) {
            neutral.push(zone(
                "spot-ntz", "noTradeZone",
                c[Math.max(0, c.length - 1 - Math.max(1, s.ntzDisplayBars))].time, last.time,
                spot.noTradeZone.bottom, spot.noTradeZone.top,
                GREY, GREY_B, "NO TRADE ZONE"
            ));
        }

        return {
            ...empty,
            neutralZones: s.showSMCZones ? neutral : [],
            spot,
            spotDashboard: s.showMentorDashboard
                ? {
                    scope: "SPOT",
                    ...spot.dashboard,
                    expiry: input.expiry ?? null,
                    gate: "-",
                    stats: "-"
                }
                : null
        };
    }

    //--------------------------------------------------
    // OPTION PREMIUM CHART: sniper, gated by spot mood
    //--------------------------------------------------
	// const want: SpotMood = String(input.optionType).toUpperCase() === "PE" ? "BEARISH" : "BULLISH";

    const spotNorm = input.spotCandles ? normalizeCandles(input.spotCandles) : [];
    const spot = s.enableSpotMentor && spotNorm.length >= 2 ? analyzeSpot(spotNorm, input.index, s) : null;

    const moodAt: SpotMood[] = [];
    if (spot) {
        let p = 0;
        for (let i = 0; i < c.length; i++) {
            while (p + 1 < spotNorm.length && spotNorm[p + 1].time <= c[i].time) p++;
            moodAt.push(spotNorm[p].time <= c[i].time ? spot.moodSeries[p] : "SIDEWAYS");
        }
    }

    // Spot Mentor display only on an option chart: the sniper never depends on the spot (SARMA's sniper has no spot input)
    if (!s.enableSniper) {
        return {
            ...empty,
            spot,
            spotDashboard: s.enableSpotMentor && s.showMentorDashboard && spot
                ? {
                    scope: "PREMIUM",
                    marketMood: spot.dashboard.marketMood,
                    mentorAdvice: spot.dashboard.mentorAdvice,
                    bestCE: spot.dashboard.bestCE,
                    bestPE: spot.dashboard.bestPE,
                    timeframeRule: spot.dashboard.timeframeRule,
                    spotPrice: spot.dashboard.spotPrice,
                    strikeStep: spot.dashboard.strikeStep,
                    expiry: input.expiry ?? null,
                    gate: "SNIPER OFF",
                    stats: "-"
                }
                : null
        };
    }

    const sniper = analyzeSniper(c, input.index, s);
    if (spot) {
        for (const t of sniper.trades) t.spotMood = moodAt[t.idx] ?? null;
    }

    // ---- markers (BUY arrows for the last N trades) ----
    // only trades that are still open or were taken on the latest candle's trading day (no days-old trades on the chart / dashboard)
    const lastDayKey = c.length ? istDay(c[c.length - 1].time) : 0;
    const isCurrent = (t: SniperTrade): boolean => t.exit === null || istDay(t.time) === lastDayKey;
    const drawn = sniper.trades.slice(-2).filter(isCurrent);          // last two current trades only (markers + result boxes)
    const markers: HostMarker[] = drawn.map(t => ({
        time: t.time, position: "belowBar", shape: "arrowUp",
        color: t.isReEntry ? "#40C4FF" : "#00C853",
        text: t.isReEntry ? "RE-BUY" : "BUY",
        action: "BUY"
    }));

    // ---- order blocks / FVG / liquidity / traps ----
    const lastIdx = c.length - 1;
    const orderBlockZones: InstitutionalZone[] = [];
    const fvgZones: InstitutionalZone[] = [];
    if (s.showFVGOB) {
        for (const z of sniper.demand.filter(q => q.end === null)) {
            const bull = zone(`d-${z.kind}-${z.start}`, z.kind === "BULL_OB" ? "orderBlock" : "fvg",
                c[z.start].time, last.time, z.bottom, z.top, GREEN, GREEN_B,
                z.kind === "BULL_OB" ? "BUYER OB" : "FVG");
            (z.kind === "BULL_OB" ? orderBlockZones : fvgZones).push(bull);
        }
        for (const z of sniper.supply.filter(q => q.end === null)) {
            const bear = zone(`s-${z.kind}-${z.start}`, z.kind === "BEAR_OB" ? "orderBlock" : "fvg",
                c[z.start].time, last.time, z.bottom, z.top, RED, RED_B,
                z.kind === "BEAR_OB" ? "SELLER OB" : "FVG");
            (z.kind === "BEAR_OB" ? orderBlockZones : fvgZones).push(bear);
        }
    }

    const lastSweep = sniper.sweeps.length ? sniper.sweeps[sniper.sweeps.length - 1] : null;
    const liquidityZones = lastSweep && lastIdx - lastSweep.idx <= 60
        ? [zone(`sweep-${lastSweep.idx}`, "liquidity", c[lastSweep.idx].time, last.time,
            lastSweep.low, lastSweep.level, BLUE, BLUE_B, "LIQUIDITY SWEEP")]
        : [];

    const neutralZones: InstitutionalZone[] = [];
    const lastTrap = sniper.traps.length ? sniper.traps[sniper.traps.length - 1] : null;
    if (lastTrap && lastIdx - lastTrap.idx <= 60) {
        neutralZones.push(zone(`trap-${lastTrap.idx}`, "retailersTrap", c[lastTrap.idx].time, last.time,
            lastTrap.level, lastTrap.top, AMBER, AMBER_B, "RETAILERS TRAP"));
    }

    // ---- past trades as risk/reward boxes ----
    const targetZones: InstitutionalZone[] = [];
    for (const t of drawn) {
        if (t.exit === null || t.exitIdx === null) continue;
        const reached = t.tp3 ? t.t3 : t.tp2 ? t.t2 : t.tp1 ? t.t1 : t.entry;
        const win = t.exit > t.entry;
        const pts = t.exit - t.entry;
        targetZones.push(zone(
            `trade-${t.id}`, "target", t.time, c[t.exitIdx].time, t.sl0, reached,
            win ? "rgba(0,200,83,0.09)" : "rgba(255,23,68,0.09)",
            win ? "rgba(0,200,83,0.6)" : "rgba(255,23,68,0.6)",
            `${t.status.replace(/_/g, " ")} ${pts >= 0 ? "+" : ""}${pts.toFixed(1)}`
        ));
    }

    // ---- anchored ENTRY / SL staircase / T1-T3 segments for the latest two trades ----
    const tradeLevels: TradeLevelSegment[] = [];
    const levelTrades = sniper.trades.slice(-2).filter(isCurrent);
    levelTrades.forEach((t, n) => {
        tradeLevels.push(...tradeSegments(t, c, lastIdx, n === levelTrades.length - 1));
    });

    // ---- runtime panel (drives TradeLevelRenderer + side panel) ----
    const open = activeTrade(sniper.trades);
    const lastTrade = sniper.trades.length ? sniper.trades[sniper.trades.length - 1] : null;
    const latest = open ?? (lastTrade && isCurrent(lastTrade) ? lastTrade : null);   // no stale trade from a previous day
    // main columns = the original trade; a re-entry is shown in the RE-ENTRY / RE-SL columns
    const shown = latest && latest.isReEntry && latest.parentId !== null
        ? (sniper.trades[latest.parentId - 1] ?? latest)
        : latest;
    const reTrade = latest && latest.isReEntry ? latest : null;
    const runtimePanel: Record<string, unknown> = {
        engineState: open ? (open.tp1 ? "MANAGE" : "EXECUTED") : shown ? "CLOSED" : "IDLE",
        executionAllowed: open !== null,
        tradeMode: "OPTIONS BUY",
        direction: "LONG",
        bias: spot ? moodAt[moodAt.length - 1] : "SIDEWAYS",
        regime: spot ? spot.dashboard.marketMood : "SPOT N/A",
        optionSymbol: input.symbol,
        entryPrice: shown ? shown.entry : null,
        stopLoss: shown ? shown.sl0 : null,
        tp1: shown ? shown.t1 : null,
        tp2: shown ? shown.t2 : null,
        tp3: shown ? shown.t3 : null,
        tp1Hit: shown ? shown.tp1 : false,
        tp2Hit: shown ? shown.tp2 : false,
        tp3Hit: shown ? shown.tp3 : false,
        stopLossHit: latest ? latest.status === "SL_HIT" : false,
        trailingActive: open ? (open.trail || (open.tp1 && !open.isReEntry)) : false,
        trailingStop: open && (open.trail || (open.tp1 && !open.isReEntry)) ? open.sl : null,
        trailingMode: open ? (open.trail ? `ATR x${s.trailingATRMult}` : "BREAKEVEN") : "-",
        reEntryPrice: reTrade ? reTrade.entry : null,
        reEntryStopLoss: reTrade ? reTrade.sl0 : null,
        showRRPosition: true
    };

    const st = sniper.stats;
    const gateText = "NOT USED";      // the sniper is independent of the spot mood

    return {
        ...empty,
        markers,
        runtimePanel,
        fvgZones,
        orderBlockZones,
        liquidityZones,
        neutralZones,
        targetZones,
        tradeLevels,
        sniper,
        spot,
        spotDashboard: s.showMentorDashboard
            ? {
                scope: "PREMIUM",
                marketMood: spot ? spot.dashboard.marketMood : "SPOT N/A",
                mentorAdvice: spot ? spot.dashboard.mentorAdvice : "-",
                bestCE: spot ? spot.dashboard.bestCE : "-",
                bestPE: spot ? spot.dashboard.bestPE : "-",
                timeframeRule: spot ? spot.dashboard.timeframeRule : "-",
                spotPrice: spot ? spot.dashboard.spotPrice : 0,
                strikeStep: spot ? spot.dashboard.strikeStep : 0,
                expiry: input.expiry ?? null,
                gate: gateText,
                stats: `${st.trades} trades \u00B7 ${st.wins} wins \u00B7 ${st.points >= 0 ? "+" : ""}${st.points} pts`
            }
            : null
    };
}
