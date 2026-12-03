// File : src/indicators/_catalog/IndicatorMeta.ts
//======================================================
// Contract for auto-registered indicators.
//
// An indicator file dropped into src/indicators/ is picked up automatically
// when it exports:
//     export const meta: IndicatorMeta = { ... };
//     export function plot(candles, params): IndicatorPlot { ... }
// Files without a valid `meta` + `plot` are ignored (helpers, engines, ...).
//======================================================
import type { Candle } from "../../types/Candle";

export const INDICATOR_CATEGORIES = ["Trend", "Momentum", "Volatility", "Volume", "Custom"] as const;
export type IndicatorCategory = typeof INDICATOR_CATEGORIES[number];

export type IndicatorParamValue = number | boolean | string;
export type IndicatorParams = Record<string, IndicatorParamValue>;

/** One user setting. The settings dialog is generated from this list. */
export interface IndicatorParam {
    key: string;
    label: string;
    type: "number" | "boolean" | "select";
    default: IndicatorParamValue;
    min?: number;
    max?: number;
    step?: number;                       // 1 (default) = whole numbers
    options?: readonly string[];         // for type "select"
}

export interface IndicatorMeta {
    id: string;                          // unique, e.g. "VOLUME"
    name: string;                        // shown in the menu
    category: IndicatorCategory;
    pane: "overlay" | "separate";        // on the price chart, or in its own pane below
    description?: string;
    params?: readonly IndicatorParam[];
}

export interface LinePoint { time: number; value: number }
export interface HistogramPoint { time: number; value: number; color?: string }
export interface MarkerPoint {
    time: number;
    position: "aboveBar" | "belowBar";
    shape: "arrowUp" | "arrowDown" | "circle" | "square";
    color: string;
    text?: string;
}

/** Open-interest numbers for one strike (used by the OI Profile indicator). */
export interface OIStrikeRow {
    strike: number;
    ceOi: number;
    ceOiChg: number;
    peOi: number;
    peOiChg: number;
}

export interface OIProfileSnapshot {
    expiry: string;                      // shown in the hover box, e.g. "2026-11-23"
    rows: OIStrikeRow[];
    source?: string;                     // OI-FALLBACK-V1: set when another broker supplied the data
    demo?: boolean;                      // true while the real option-chain feed is not connected
}

/** What the chart layer tells an indicator about the chart it is drawn on. */
export interface IndicatorContext {
    chartId: string;
    symbol: string;
    spot: number;                        // last close of the chart (NaN when there are no candles)
    datasource?: string;                 // the chart's broker feed, e.g. "Fyers" / "IndStocks"
}

/** Declarative output: the chart layer draws it, the indicator never touches the chart. */
export type PlotSeriesSpec =
    | { kind: "line"; id: string; data: LinePoint[]; color: string; lineWidth?: number; lineStyle?: 0 | 1 | 2 | 3 | 4 }
    | { kind: "histogram"; id: string; data: HistogramPoint[]; color: string }
    | { kind: "markers"; id: string; data: MarkerPoint[] }
    | { kind: "oiProfile"; id: string; snapshot: OIProfileSnapshot; spot: number; showChange: boolean; strikesCount: number };

export interface IndicatorPlot {
    series: PlotSeriesSpec[];
    notice?: string;                     // e.g. "No volume data on this feed"
}

export interface IndicatorModule {
    meta: IndicatorMeta;
    plot(candles: readonly Candle[], params: IndicatorParams, ctx?: IndicatorContext): IndicatorPlot;
}
