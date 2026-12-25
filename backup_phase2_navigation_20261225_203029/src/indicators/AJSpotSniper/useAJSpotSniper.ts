//======================================================
// src/indicators/AJSpotSniper/useAJSpotSniper.ts
// React hook used by ChartWindow:
//  - reads per-chart settings
//  - on an OPTION chart, fetches the candles of the underlying (spot) through
//    the SAME /api/<broker>/history route the chart itself uses; the server's
//    own resolver maps the canonical underlying name (NIFTY, BANKNIFTY, SENSEX,
//    RELIANCE ...) to the broker instrument - no instrument ids live here
//  - runs the merged engine and returns a HostResult-shaped object
//  - publishes the mentor dashboard for the right-side dock
//======================================================

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { SPOT_FETCH_TF } from "./AJSpotSniperTypes";
import type { AJCandle } from "./AJSpotSniperTypes";
import { AJSpotSniperSettingsStore } from "./AJSpotSniperSettingsStore";
import { inferIndex, runAJSpotSniper } from "./AJSpotSniperHost";
import type { AJSpotSniperHostResult } from "./AJSpotSniperHost";
import { AJSpotMentorStore } from "./AJSpotMentorStore";
import { recordSniperDebug } from "./AJSpotSniperDebug";
import { SymbolRegistry } from "../../config/SymbolRegistry";
import { AJSpotSniperLog } from "./AJSpotSniperLog";

export interface UseAJSpotSniperArgs {
    enabled: boolean;
    chartId: string | number;
    candles: readonly AJCandle[];
    datasource: string;
    timeframe: string;
    symbol: string;          // canonical chart name (runtimeSymbol), shown in the dock
    expiry?: string;
    strike?: number;
    isOptionChart: boolean;
    underlying: string;
    optionType: string;
    signalPublisher?: {
        broker: string;
        accountKey: string;
        exchange: string;
        brokerSymbol?: string;
        instrumentId?: string;
        lotSize?: number;
        tickSize?: number;
        userConfig?: Record<string, unknown>;
        manualProposalSubmission?: boolean;
        tradeMode?: "quick" | "paper" | null;
        product?: string;
        tradable?: boolean;
    };
}

//------------------------------------------------------
// Which names to try for the underlying, in order:
//   1. the canonical app symbol (what the chart already carries)
//   2. the name the existing SymbolRegistry holds for this broker
//   3. common index display names
// The first one the server resolves to candles is remembered per broker.
//------------------------------------------------------
const NAME_ALIASES: Record<string, string[]> = {
    NIFTY: ["NIFTY 50"],
    BANKNIFTY: ["BANK NIFTY", "NIFTY BANK"],
    FINNIFTY: ["NIFTY FIN SERVICE"],
    MIDCPNIFTY: ["NIFTY MID SELECT"]
};

const REGISTRY = SymbolRegistry as unknown as Record<string, Record<string, string> | undefined>;

function candidateNames(ds: string, underlying: string): string[] {
    const u = underlying.trim().toUpperCase();
    const out: string[] = [];
    const add = (v: string | undefined) => {
        const t = String(v ?? "").trim();
        if (t && !out.includes(t)) out.push(t);
    };
    add(u);
    add(REGISTRY[u]?.[ds]);
    (NAME_ALIASES[u] ?? []).forEach(add);
    return out;
}

// Same endpoints ChartWindow already calls for the chart's own candles.
function historyUrl(ds: string, name: string, timeframe: string): string | null {
    const sym = encodeURIComponent(name);
    const tf = encodeURIComponent(timeframe);
    switch (ds) {
        case "zerodha": return `/api/zerodha/history/${sym}?timeframe=${tf}`;
        case "fyers":
        case "indstocks":
        case "dhan":
        case "aliceblue": return `/api/${ds}/history?symbol=${sym}&timeframe=${tf}`;
        default: return null;   // feeds without a history route: spot gate stays open
    }
}

const WINNING_NAME = new Map<string, string>();   // "<broker>|<underlying>" -> name that worked
const SPOT_REFRESH_MS = 20000;

async function fetchSpot(ds: string, underlying: string, timeframe: string): Promise<AJCandle[] | null> {

    const key = `${ds}|${underlying.toUpperCase()}`;
    const names = candidateNames(ds, underlying);
    const first = WINNING_NAME.get(key);
    if (first) {
        names.splice(names.indexOf(first) >= 0 ? names.indexOf(first) : names.length, 1);
        names.unshift(first);
    }

    for (const name of names) {
        const url = historyUrl(ds, name, timeframe);
        if (!url) return null;
        try {
            const res = await fetch(url);
            if (!res.ok) continue;
            const data: unknown = await res.json();
            const rows = Array.isArray(data)
                ? data
                : Array.isArray((data as { candles?: unknown })?.candles)
                    ? (data as { candles: unknown[] }).candles
                    : [];
            if (rows.length >= 2) {
                WINNING_NAME.set(key, name);
                return rows as AJCandle[];
            }
        } catch {
            // try the next candidate name
        }
    }
    return null;
}

//------------------------------------------------------
// ONE spot request per broker/underlying/timeframe, shared by every chart (FYERS answers 429 when 8 charts each
// poll the same index every 20 s). A failed refresh keeps serving the last good candles instead of dropping the
// spot (which used to open the gate and flip trades), and a failure backs off for 60 s.
//------------------------------------------------------
const SPOT_TTL_MS = 45000;
const SPOT_BACKOFF_MS = 60000;
const SPOT_MAX_STALE_MS = 20 * 60000;
const SPOT_CACHE = new Map<string, { at: number; rows: AJCandle[]; failedAt: number }>();
const SPOT_INFLIGHT = new Map<string, Promise<AJCandle[] | null>>();

async function fetchSpotShared(ds: string, underlying: string, timeframe: string, chartKey: string): Promise<AJCandle[] | null> {

    const key = `${ds}|${underlying.toUpperCase()}|${timeframe}`;
    const now = Date.now();
    const hit = SPOT_CACHE.get(key);

    if (hit && now - hit.at < SPOT_TTL_MS) return hit.rows;
    if (hit && hit.failedAt && now - hit.failedAt < SPOT_BACKOFF_MS) return now - hit.at < SPOT_MAX_STALE_MS ? hit.rows : null;

    const running = SPOT_INFLIGHT.get(key);
    if (running) return running;

    const job = (async (): Promise<AJCandle[] | null> => {
        const rows = await fetchSpot(ds, underlying, timeframe);
        if (rows && rows.length >= 2) {
            SPOT_CACHE.set(key, { at: Date.now(), rows, failedAt: 0 });
            AJSpotSniperLog.event(chartKey, "SPOT-FETCH", `ok ${key} bars=${rows.length}`);
            return rows;
        }
        const prev = SPOT_CACHE.get(key);
        if (prev) {
            prev.failedAt = Date.now();
            const ageMin = Math.round((Date.now() - prev.at) / 60000);
            AJSpotSniperLog.event(chartKey, "SPOT-FETCH", `FAILED ${key} - serving cached spot (${ageMin} min old)`);
            return Date.now() - prev.at < SPOT_MAX_STALE_MS ? prev.rows : null;
        }
        SPOT_CACHE.set(key, { at: 0, rows: [], failedAt: Date.now() });
        AJSpotSniperLog.event(chartKey, "SPOT-FETCH", `FAILED ${key} - no cached spot, gate stays open`);
        return null;
    })();

    SPOT_INFLIGHT.set(key, job);
    try {
        return await job;
    } finally {
        SPOT_INFLIGHT.delete(key);
    }
}

export function useAJSpotSniper(a: UseAJSpotSniperArgs): AJSpotSniperHostResult | null {

    const settings = useSyncExternalStore(
        (cb) => AJSpotSniperSettingsStore.subscribe(cb),
        () => AJSpotSniperSettingsStore.get(a.chartId)
    );

    const index = useMemo(
        () => inferIndex(a.underlying || a.symbol),
        [a.underlying, a.symbol]
    );

    const [spotCandles, setSpotCandles] = useState<AJCandle[] | null>(null);

    const ds = String(a.datasource ?? "").trim().toLowerCase();
    const spotName = (a.underlying || index).trim();
    const needSpot = a.enabled && a.isOptionChart && settings.enableSpotMentor && historyUrl(ds, spotName, SPOT_FETCH_TF) !== null;

    useEffect(() => {

        if (!needSpot) {
            let active = true;
            void Promise.resolve().then(() => {
                if (active) setSpotCandles(null);
            });
            return () => { active = false; };
        }

        let alive = true;

        const load = async (): Promise<void> => {
            const rows = await fetchSpotShared(ds, spotName, SPOT_FETCH_TF, String(a.chartId));
            // display only (mentor dock): on failure the last good spot is kept
            if (alive) setSpotCandles(rows);
        };

        void load();
        const timer = window.setInterval(() => { void load(); }, SPOT_REFRESH_MS);

        return () => {
            alive = false;
            window.clearInterval(timer);
        };
    }, [needSpot, ds, spotName, a.chartId]);

    const visibleSpotCandles = needSpot ? spotCandles : null;

    const result = useMemo(() => {
        if (!a.enabled) return null;
        return runAJSpotSniper({
            candles: a.candles,
            spotCandles: visibleSpotCandles,
            index,
            optionType: a.optionType,
            isOptionChart: a.isOptionChart,
            symbol: a.symbol,
            expiry: a.expiry,
            settings
        });
    }, [a.enabled, a.candles, visibleSpotCandles, index, a.optionType, a.isOptionChart, a.symbol, a.expiry, settings]);

    // Publish the mentor dashboard for the right-side dock (Workspace8).
    // A chart counts as "mentor enabled" only while it has a dashboard here.
    const chartKey = String(a.chartId);
    const dashboard = result?.spotDashboard ?? null;

    useEffect(() => {
        if (!a.enabled || !dashboard) {
            AJSpotMentorStore.remove(chartKey);
            return;
        }
        AJSpotMentorStore.publish({
            chartId: chartKey,
            symbol: a.symbol,
            timeframe: a.timeframe,
            dashboard
        });
    }, [a.enabled, dashboard, chartKey, a.symbol, a.timeframe]);

    // The only executable indicator outputs are real, open Sniper trades from
    // option charts. Spot Mentor dashboard/zones are display-only by design.
    const publishedSignals = useRef(new Set<string>());
    useEffect(() => {
        const publisher = a.signalPublisher;
        if (!a.enabled || !a.isOptionChart || !publisher?.broker || publisher.manualProposalSubmission || !result?.sniper) return;
        let disposed = false;
        const publish = async () => {
            for (const trade of result.sniper?.trades ?? []) {
                if (disposed || trade.exit !== null) continue;
                const timeMs = Number(trade.time) > 1e12 ? Number(trade.time) : Number(trade.time) * 1000;
                const ageMs = Date.now() - timeMs;
                if (!Number.isFinite(timeMs) || ageMs < -30_000 || ageMs > 120_000) continue;
                const signalId = [chartKey, publisher.broker.toLowerCase(), a.symbol, trade.id, timeMs].join(":");
                if (publishedSignals.current.has(signalId)) continue;
                const signal = {
                    signalId,
                    indicator: "AJSpotSniper",
                    direction: "BUY",
                    symbol: a.symbol,
                    exchange: publisher.exchange,
                    timestamp: new Date(timeMs).toISOString(),
                    entry: trade.entry,
                    stopLoss: trade.sl0,
                    target: trade.t1,
                    underlying: a.underlying,
                    expiry: a.expiry,
                    strike: a.strike,
                    optionType: a.optionType,
                    instrumentId: publisher.instrumentId,
                    lotSize: publisher.lotSize,
                    tickSize: publisher.tickSize,
                };
                try {
                    const response = await fetch("/api/trader/generate-setup", {
                        method: "POST",
                        credentials: "include",
                        cache: "no-store",
                        headers: { "Content-Type": "application/json", Accept: "application/json" },
                        body: JSON.stringify({
                            broker: publisher.broker,
                            accountKey: publisher.accountKey,
                            source: "AJ_INDICATOR",
                            indicatorSignal: signal,
                            userConfig: publisher.userConfig,
                        }),
                    });
                    const payload = await response.json().catch(() => null);
                    if (response.ok || payload?.code === "DUPLICATE_SIGNAL") {
                        publishedSignals.current.add(signalId);
                    } else if (!disposed) {
                        console.warn("[AJSpotSniper] Proposal publishing was rejected.", payload?.code || response.status);
                    }
                } catch (error) {
                    if (!disposed) console.warn("[AJSpotSniper] Proposal publishing failed.", error);
                }
            }
        };
        void publish();
        return () => { disposed = true; };
    }, [a.enabled, a.isOptionChart, a.symbol, a.underlying, a.expiry, a.strike, a.optionType, a.signalPublisher, chartKey, result]);

    useEffect(() => {
        return () => {
            AJSpotMentorStore.remove(chartKey);
        };
    }, [chartKey]);

    // live parity helper: run  ajSpotSniperDebug()  in the browser console
    useEffect(() => {
        recordSniperDebug(chartKey, a.symbol, a.enabled ? result : null);
    }, [chartKey, a.symbol, a.enabled, result]);

    // parity capture: exactly what this chart's indicator received. In the browser console:  ajSniperDump()
    // downloads aj-sniper-data.json (option candles, spot candles, settings) for tools/sniper-trace.ts
    useEffect(() => {
        if (!a.enabled) return;
        const g = globalThis as unknown as Record<string, unknown>;
        const store = (g.__ajSniperData ?? (g.__ajSniperData = {})) as Record<string, unknown>;
        store[chartKey] = {
            chartId: chartKey,
            symbol: a.symbol,
            index,
            optionType: a.optionType,
            isOptionChart: a.isOptionChart,
            timeframe: a.timeframe,
            datasource: ds,
            settings,
            candles: a.candles,
            spotCandles: visibleSpotCandles
        };
        g.ajSniperDump = (): void => {
            const blob = new Blob([JSON.stringify(g.__ajSniperData)], { type: "application/json" });
            const link = document.createElement("a");
            link.href = URL.createObjectURL(blob);
            link.download = "aj-sniper-data.json";
            link.click();
        };
    }, [a.enabled, chartKey, a.symbol, index, a.optionType, a.isOptionChart, a.timeframe, ds, settings, a.candles, visibleSpotCandles]);

    // logging gate: follows the existing "Enable logging" button (AJLoggingGate). Off = no work at all.
    const logCtx = useRef<Parameters<typeof AJSpotSniperLog.snapshot>[0] | null>(null);

    useEffect(() => {
        logCtx.current = a.enabled ? {
            chartKey,
            symbol: a.symbol,
            index,
            optionType: a.optionType,
            timeframe: a.timeframe,
            datasource: ds,
            isOptionChart: a.isOptionChart,
            settings,
            candles: a.candles,
            spotCandles: visibleSpotCandles,
            result
        } : null;
        if (logCtx.current) AJSpotSniperLog.snapshot(logCtx.current);
    }, [a.enabled, chartKey, a.symbol, index, a.optionType, a.timeframe, ds, a.isOptionChart, settings, a.candles, visibleSpotCandles, result]);

    useEffect(() => {
        if (!a.enabled) return;
        const timer = window.setInterval(() => {
            if (logCtx.current && AJSpotSniperLog.isOn()) AJSpotSniperLog.snapshot(logCtx.current);
        }, 10000);
        return () => window.clearInterval(timer);
    }, [a.enabled, chartKey]);

    return result;
}
