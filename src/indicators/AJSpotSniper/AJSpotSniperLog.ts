//======================================================
// src/indicators/AJSpotSniper/AJSpotSniperLog.ts
// AJ-SPOT+SNIPER logging gate. Everything here is OFF until the existing "Enable logging" button
// (Workspace8 -> AJLoggingGate.toggle) is switched on - it reads that same global gate.
// When ON it writes to:
//   1. the browser console, through AJLoggingGate.log (prefix [AJ-SNIPER])
//   2. the backend file  logs\aj-spot-sniper.log  (POST /api/aj-spot-sniper/log) so it can be read from PowerShell:
//        Get-Content .\logs\aj-spot-sniper.log -Wait -Tail 60
// Logs are summaries, written only when something changed (plus a heartbeat every 60 s) - no per-tick spam.
//======================================================

import { AJLoggingGate } from "../AJIndicator/debug/AJLoggingGate";
import { analyzeSniper, entryConfirm, sarmaSweepBar } from "./AJSniperEngine";
import { pineAtr, istMinutes, istDay, normalizeCandles } from "./AJSpotSniperMath";
import { SNIPER_END_MIN, SNIPER_MAX_TRADES_PER_DAY, SNIPER_START_MIN } from "./AJSpotSniperTypes";
import type { AJCandle, AJSpotSniperSettings } from "./AJSpotSniperTypes";

const PREFIX = "[AJ-SNIPER]";
const ENDPOINT = "/api/aj-spot-sniper/log";
const HEARTBEAT_MS = 60000;
const CAPTURE_ENDPOINT = "/api/aj-spot-sniper/capture";
const CAPTURE_MS = 60000;
const lastCapture = new Map<string, number>();

interface TradeLike {
    id: number; idx: number; time: number; entry: number; sl: number; sl0: number;
    t1: number; t2: number; t3: number; status: string; exit: number | null; exitIdx: number | null;
    reason: string; spotMood: string | null; isReEntry: boolean;
}

interface ResultLike {
    sniper?: { trades: TradeLike[]; sweeps: unknown[]; stats?: { trades: number; wins: number; points: number } };
    spot?: { moodSeries: string[] } | null;
    spotDashboard?: { gate?: string; marketMood?: string; mentorAdvice?: string } | null;
    runtimePanel?: Record<string, unknown> | null;
    tradeLevels?: unknown[];
    markers?: unknown[];
}

export interface SniperLogContext {
    chartKey: string;
    symbol: string;
    index: string;
    optionType: string;
    timeframe: string;
    datasource: string;
    isOptionChart: boolean;
    settings: AJSpotSniperSettings;
    candles: readonly AJCandle[];
    spotCandles: readonly AJCandle[] | null;
    result: unknown;
}

const ist = (ts: number): string => new Date((ts + 19800) * 1000).toISOString().replace("T", " ").slice(5, 16);
const f2 = (n: unknown): string => typeof n === "number" && Number.isFinite(n) ? n.toFixed(2) : "-";

//------------------------------------------------------
// backend file sink (batched, never throws)
//------------------------------------------------------
const buffer: string[] = [];
let flushTimer: number | null = null;
let sinkFailures = 0;
let sinkPausedUntil = 0;

async function flush(): Promise<void> {
    flushTimer = null;
    if (buffer.length === 0) return;
    if (Date.now() < sinkPausedUntil) { buffer.length = 0; return; }
    const lines = buffer.splice(0, buffer.length).slice(-400);
    try {
        const res = await fetch(ENDPOINT, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ lines }),
            keepalive: true
        });
        if (!res.ok) throw new Error("HTTP " + res.status);
        sinkFailures = 0;
    } catch {
        sinkFailures++;
        if (sinkFailures >= 5) { sinkPausedUntil = Date.now() + 5 * 60000; sinkFailures = 0; }
    }
}

function emit(chartKey: string, text: string): void {
    const line = `${new Date().toISOString()} ${PREFIX} [${chartKey}] ${text}`;
    AJLoggingGate.log(`${PREFIX} [${chartKey}]`, text);
    buffer.push(line);
    if (flushTimer === null && typeof window !== "undefined") flushTimer = window.setTimeout(() => { void flush(); }, 1500);
}

//------------------------------------------------------
// why did the engine NOT enter on bar i  (replays the engine truncated at i, so state is exact)
//------------------------------------------------------
function explainBar(
    c: AJCandle[], i: number, ctx: SniperLogContext
): string {
    const s = ctx.settings;
    const sub = c.slice(0, i + 1);
    const r = analyzeSniper(sub, ctx.index, s);
    if (r.trades.some(t => t.idx === i)) return "ENTRY TAKEN";
    const k = c[i];
    const pk = c[i - 1];
    const last = r.trades.length ? r.trades[r.trades.length - 1] : null;
    if (last && last.exit === null) return `TRADE #${last.id} ALREADY OPEN`;
    const m = istMinutes(k.time);
    if (m < SNIPER_START_MIN || m > SNIPER_END_MIN) return "OUTSIDE SESSION WINDOW";
    const day = istDay(k.time);
    if (r.trades.filter(t => istDay(t.time) === day).length >= SNIPER_MAX_TRADES_PER_DAY) return "MAX TRADES/DAY reached";
    const roots = r.trades.filter(t => !t.isReEntry);
    const lastSig = roots.length ? roots[roots.length - 1].idx : -1e9;
    if (i - lastSig < s.cooldownBars) return "COOLDOWN after last signal";
    if (s.entryMode === "sarma") {
        if (sarmaSweepBar(c, i, pineAtr(sub), s.sarmaFirstBack, s.sarmaLastBack) < 0) return "no sweep in the SARMA window (a bar that pierced one of the previous 5 lows and closed back above it by 0.1 ATR)";
        if (!(k.close > k.open)) return "not a green candle";
        return "entry conditions met by another path";
    }
    const sw = [...r.sweeps].reverse().find(q => i - q.idx <= s.sweepLookback);
    if (!sw) return `no liquidity sweep in last ${s.sweepLookback} bars`;
    if (!entryConfirm(k, pk, s)) return "no bullish confirm candle (green, close > prev high, body >= 50% range)";
    const zone = [...r.demand].reverse().find(z => z.end === null && z.start <= i && k.close > z.bottom);
    if (!zone && sw.idx < i - 1) return "no demand-zone tap (sweep older than 1 bar)";
    return "entry conditions met by another path / volume-vwap filter";
}

//------------------------------------------------------
// public API
//------------------------------------------------------
const lastSig = new Map<string, string>();
const lastBeat = new Map<string, number>();

// raw candles + settings of this chart -> logs\aj-sniper-capture.json (text/plain so the global JSON size limit does not apply)
function captureMaybe(ctx: SniperLogContext): void {
    const now = Date.now();
    if (now - (lastCapture.get(ctx.chartKey) ?? 0) < CAPTURE_MS) return;
    lastCapture.set(ctx.chartKey, now);
    const payload = {
        chartKey: ctx.chartKey,
        data: {
            chartId: ctx.chartKey,
            symbol: ctx.symbol,
            index: ctx.index,
            optionType: ctx.optionType,
            isOptionChart: ctx.isOptionChart,
            timeframe: ctx.timeframe,
            datasource: ctx.datasource,
            settings: ctx.settings,
            candles: ctx.candles,
            spotCandles: ctx.spotCandles,
            capturedAt: new Date().toISOString()
        }
    };
    try {
        void fetch(CAPTURE_ENDPOINT, {
            method: "POST",
            headers: { "Content-Type": "text/plain" },
            body: JSON.stringify(payload)
        }).catch(() => undefined);
    } catch {
        // capture is best effort
    }
}

// newest candles of each chart, kept in the browser for "Download candles"
const lastContext = new Map<string, SniperLogContext>();

export const AJSpotSniperLog = {

    // save this chart's candles + settings as a file (no server, no sign-in needed)
    downloadCandles(chartKey: string): boolean {
        const ctx = lastContext.get(chartKey);
        if (!ctx || !ctx.candles?.length) return false;
        const data = {
            symbol: ctx.symbol, index: ctx.index, optionType: ctx.optionType, timeframe: ctx.timeframe,
            datasource: ctx.datasource, settings: ctx.settings, candles: ctx.candles,
            exportedAt: new Date().toISOString()
        };
        const link = document.createElement("a");
        link.href = URL.createObjectURL(new Blob([JSON.stringify(data)], { type: "application/json" }));
        link.download = `aj-candles-${ctx.symbol.replace(/[^A-Za-z0-9]+/g, "-")}-${Date.now()}.json`;
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 2000);
        return true;
    },

    isOn(): boolean {
        return AJLoggingGate.isEnabled();
    },

    // small one-line event (spot fetch ok / failed / cache served, ...)
    event(chartKey: string, stage: string, message: string): void {
        if (!AJLoggingGate.isEnabled()) return;
        emit(chartKey, `${stage} ${message}`);
    },

    // full state summary of one chart; only written when it changed (or heartbeat)
    snapshot(ctx: SniperLogContext, force = false): void {

        lastContext.set(ctx.chartKey, ctx);

        if (!AJLoggingGate.isEnabled()) return;
        captureMaybe(ctx);
        if (!ctx.isOptionChart) return;

        try {
            const res = ctx.result as ResultLike | null;
            const c = normalizeCandles(ctx.candles as AJCandle[]);
            if (!res || !res.sniper || c.length < 8) {
                emit(ctx.chartKey, `SNAPSHOT ${ctx.symbol}: no result / too few candles (${c.length})`);
                return;
            }

            const trades = res.sniper.trades;
            const lastBar = c[c.length - 1];
            const open = trades.length && trades[trades.length - 1].exit === null ? trades[trades.length - 1] : null;
            const panel = res.runtimePanel ?? {};
            const gateText = res.spotDashboard?.gate ?? "-";
            const sigParts = [lastBar.time, lastBar.close, trades.length, open?.id ?? "-", gateText, ctx.spotCandles ? ctx.spotCandles.length : 0, String(panel.engineState)];
            const sig = sigParts.join("|");
            const now = Date.now();
            if (!force && lastSig.get(ctx.chartKey) === sig && now - (lastBeat.get(ctx.chartKey) ?? 0) < HEARTBEAT_MS) return;
            lastSig.set(ctx.chartKey, sig);
            lastBeat.set(ctx.chartKey, now);

            const key = ctx.chartKey;
            const barSec = Math.max(60, c[c.length - 1].time - c[c.length - 2].time);
            const ageMin = (now / 1000 - lastBar.time) / 60;
            const istNowMin = new Date(now + 19800000).getUTCHours() * 60 + new Date(now + 19800000).getUTCMinutes();
            const dow = new Date(now + 19800000).getUTCDay();
            const marketOpen = dow >= 1 && dow <= 5 && istNowMin >= 9 * 60 + 15 && istNowMin <= 15 * 60 + 35;
            const stale = marketOpen && ageMin * 60 > 3 * barSec + 60;
            const spotNorm = ctx.spotCandles ? normalizeCandles(ctx.spotCandles as AJCandle[]) : [];
            const spotLast = spotNorm.length ? spotNorm[spotNorm.length - 1] : null;
            const s = ctx.settings;

            emit(key, `==== SNAPSHOT ${ctx.symbol} ${ctx.optionType} ${ctx.timeframe} feed=${ctx.datasource} ====`);
            emit(key, `DATA bars=${c.length} first=${ist(c[0].time)} last=${ist(lastBar.time)} lastClose=${f2(lastBar.close)} age=${ageMin.toFixed(1)}min ${stale ? "*** STALE: market open but last bar is old (feed/rate-limit?) ***" : "ok"}`);
            emit(key, `SPOT bars=${spotNorm.length} last=${spotLast ? ist(spotLast.time) : "-"} tf=5m gate=${gateText} mood=${res.spotDashboard?.marketMood ?? "-"} advice=${res.spotDashboard?.mentorAdvice ?? "-"}`);
            emit(key, `SETTINGS entryMode=${s.entryMode} spotMentor=${s.enableSpotMentor} sniper=${s.enableSniper} waitForTargetSL=${s.waitForTargetSL} cooldown=${s.cooldownBars} sweepLookback=${s.sweepLookback} swingLen=${s.swingLen} cap(S/N/O)=${s.sensexMaxSLCap}/${s.niftyMaxSLCap}/${s.otherMaxSLCap} T2x=${s.t2Mult} T3x=${s.t3Mult} reEntry=${s.enableReEntry}`);
            emit(key, `OUTPUT trades=${trades.length} markers=${res.markers?.length ?? 0} tradeLevels=${res.tradeLevels?.length ?? 0} stats=${res.sniper.stats ? `${res.sniper.stats.wins}/${res.sniper.stats.trades} wins, ${res.sniper.stats.points} pts` : "-"}`);
            emit(key, `DASHBOARD state=${String(panel.engineState)} position=${open ? "OPEN" : "NONE"} entry=${f2(panel.entryPrice)} sl=${f2(panel.stopLoss)} tp1=${f2(panel.tp1)} tp2=${f2(panel.tp2)} tp3=${f2(panel.tp3)} reEntry=${f2(panel.reEntryPrice)}${open ? "" : trades.length ? " (last closed trade shown)" : ""}`);

            for (const t of trades.slice(-3)) {
                emit(key, `TRADE #${t.id}${t.isReEntry ? " RE-ENTRY" : ""} ${ist(t.time)} entry=${f2(t.entry)} sl0=${f2(t.sl0)} sl=${f2(t.sl)} T1=${f2(t.t1)} T2=${f2(t.t2)} T3=${f2(t.t3)} status=${t.status}${t.exitIdx !== null ? ` exit=${ist(c[t.exitIdx]?.time ?? 0)}@${f2(t.exit)}` : ""} reason=${t.reason} spot=${t.spotMood ?? "-"}`);
            }

            // why no entry on the newest bars
            for (let i = Math.max(6, c.length - 3); i < c.length; i++) {
                emit(key, `BAR ${ist(c[i].time)} O=${f2(c[i].open)} H=${f2(c[i].high)} L=${f2(c[i].low)} C=${f2(c[i].close)} -> ${explainBar(c, i, ctx)}`);
            }
        } catch (err) {
            emit(ctx.chartKey, `SNAPSHOT FAILED ${err instanceof Error ? err.message : String(err)}`);
        }
    }
};
