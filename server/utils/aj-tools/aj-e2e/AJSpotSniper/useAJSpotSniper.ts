// File : server/utils/aj-tools/aj-e2e/AJSpotSniper/useAJSpotSniper.ts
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

import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import type { AJCandle } from "./AJSpotSniperTypes";
import { AJSpotSniperSettingsStore } from "./AJSpotSniperSettingsStore";
import { inferIndex, runAJSpotSniper } from "./AJSpotSniperHost";
import type { AJSpotSniperHostResult } from "./AJSpotSniperHost";
import { AJSpotMentorStore } from "./AJSpotMentorStore";
import { recordSniperDebug } from "./AJSpotSniperDebug";
import { SymbolRegistry } from "../../config/SymbolRegistry";

export interface UseAJSpotSniperArgs {
    enabled: boolean;
    chartId: string | number;
    candles: readonly AJCandle[];
    datasource: string;
    timeframe: string;
    symbol: string;          // canonical chart name (runtimeSymbol), shown in the dock
    expiry?: string;
    isOptionChart: boolean;
    underlying: string;
    optionType: string;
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
    const needSpot = a.enabled && a.isOptionChart && settings.spotGate && historyUrl(ds, spotName, "5m") !== null;

    useEffect(() => {

        if (!needSpot) {
            setSpotCandles(null);
            return;
        }

        let alive = true;

        const load = async (): Promise<void> => {
            const rows = await fetchSpot(ds, spotName, settings.spotTimeframe);
            // spot is a filter only: on failure the gate stays open (shown in the dashboard)
            if (alive) setSpotCandles(rows);
        };

        void load();
        const timer = window.setInterval(() => { void load(); }, SPOT_REFRESH_MS);

        return () => {
            alive = false;
            window.clearInterval(timer);
        };
    }, [needSpot, ds, spotName, settings.spotTimeframe]);

    const result = useMemo(() => {
        if (!a.enabled) return null;
        return runAJSpotSniper({
            candles: a.candles,
            spotCandles,
            index,
            optionType: a.optionType,
            isOptionChart: a.isOptionChart,
            symbol: a.symbol,
            expiry: a.expiry,
            settings
        });
    }, [a.enabled, a.candles, spotCandles, index, a.optionType, a.isOptionChart, a.symbol, a.expiry, settings]);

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
            spotCandles
        };
        g.ajSniperDump = (): void => {
            const blob = new Blob([JSON.stringify(g.__ajSniperData)], { type: "application/json" });
            const link = document.createElement("a");
            link.href = URL.createObjectURL(blob);
            link.download = "aj-sniper-data.json";
            link.click();
        };
    }, [a.enabled, chartKey, a.symbol, index, a.optionType, a.isOptionChart, a.timeframe, ds, settings, a.candles, spotCandles]);

    return result;
}
