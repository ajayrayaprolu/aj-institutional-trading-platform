// File : src/indicators/Volume.ts
//======================================================
// Volume  (modelled on the TradingView "Volume" indicator)
//
//  - histogram bars: volume, coloured up/down
//      * default: up when close >= open
//      * "Color based on previous close": up when close >= previous close
//  - "Volume MA" line  : MA(volume, maLength) of type SMA / EMA / SMMA / WMA / VWMA
//  - "Smoothing Line"  : optional MA(Volume MA, smoothingLength)
//
// Defaults come from the TradingView settings dialog: MA length 20, SMA,
// colour-by-previous-close off, smoothing line SMA with length 9.
//
// Framework neutral: no chart library import. build() returns plain
// {time, value, color} arrays that a chart layer can feed to a histogram
// series and two line series.
//
// Same dual API as the other indicators:
//   Volume.calculate(candles)  -> number[]        (volume per candle)
//   Volume.build(candles)      -> VolumeSeries     (bars + MA + smoothing, for plotting)
//   Volume.analyze(candles)    -> VolumeResult     (latest bar, for decision engines)
//
// Note: index feeds (e.g. SENSEX spot) often carry no volume. hasVolume is
// false then; plot nothing instead of a flat zero histogram.
//======================================================

import type { Candle } from "../types/Candle";
import type { IndicatorMeta, IndicatorParams, IndicatorPlot } from "./_catalog/IndicatorMeta";

export type VolumeMAType = "SMA" | "EMA" | "SMMA" | "WMA" | "VWMA";
export type VolumeSmoothingType = "None" | VolumeMAType;

export interface VolumeSettings {
    maLength: number;
    maType: VolumeMAType;
    colorByPrevClose: boolean;
    smoothingType: VolumeSmoothingType;
    smoothingLength: number;
    upColor: string;
    downColor: string;
    maColor: string;
    smoothingColor: string;
}

export const VOLUME_DEFAULT_SETTINGS: VolumeSettings = {
    maLength: 20,
    maType: "SMA",
    colorByPrevClose: false,
    smoothingType: "SMA",
    smoothingLength: 9,
    upColor: "rgba(38, 166, 154, 0.5)",
    downColor: "rgba(239, 83, 80, 0.5)",
    maColor: "#ff9800",
    smoothingColor: "#c9a227"
};

export interface VolumeBar {
    time: number;
    value: number;
    color: string;
    up: boolean;
}

export interface VolumeLinePoint {
    time: number;
    value: number;
}

export interface VolumeSeries {
    bars: VolumeBar[];
    ma: VolumeLinePoint[];          // points only where the MA is defined (warm-up omitted)
    smoothing: VolumeLinePoint[];
    hasVolume: boolean;
}

export interface VolumeResult {
    value: number;
    ma: number;                     // NaN while warming up
    smoothing: number;              // NaN while warming up or when smoothing is off
    ratio: number;                  // volume / volume MA (NaN while warming up)
    aboveAverage: boolean;
    up: boolean;
    hasVolume: boolean;
    valid: boolean;
}

//--------------------------------------------------
// helpers
//--------------------------------------------------
function safeLength(n: number, fallback: number): number {
    const v = Math.floor(Number(n));
    return Number.isFinite(v) && v >= 1 ? v : fallback;
}

function volumeOf(c: Candle): number {
    const v = Number(c.volume);
    return Number.isFinite(v) && v > 0 ? v : 0;
}

/**
 * Moving average of x (NaN = not available yet). Works on the part of the
 * series that starts at the first finite value, so it can smooth another MA.
 * w = per-bar weights, only used by VWMA.
 */
function movingAverage(
    type: VolumeMAType,
    x: readonly number[],
    p: number,
    w: readonly number[]
): number[] {
    const out: number[] = new Array<number>(x.length).fill(Number.NaN);
    let first = 0;
    while (first < x.length && !Number.isFinite(x[first])) first++;
    if (first >= x.length) return out;

    const n = x.length - first;
    if (n < p) return out;
    const v = (i: number): number => x[first + i];
    const set = (i: number, val: number): void => { out[first + i] = val; };

    switch (type) {
        case "SMA": {
            let sum = 0;
            for (let i = 0; i < n; i++) {
                sum += v(i);
                if (i >= p) sum -= v(i - p);
                if (i >= p - 1) set(i, sum / p);
            }
            break;
        }
        case "EMA": {
            const a = 2 / (p + 1);
            let seed = 0;
            for (let i = 0; i < p; i++) seed += v(i);
            let prev = seed / p;
            set(p - 1, prev);
            for (let i = p; i < n; i++) {
                prev = a * v(i) + (1 - a) * prev;
                set(i, prev);
            }
            break;
        }
        case "SMMA": {   // Wilder / RMA
            let seed = 0;
            for (let i = 0; i < p; i++) seed += v(i);
            let prev = seed / p;
            set(p - 1, prev);
            for (let i = p; i < n; i++) {
                prev = (prev * (p - 1) + v(i)) / p;
                set(i, prev);
            }
            break;
        }
        case "WMA": {
            const denom = (p * (p + 1)) / 2;
            for (let i = p - 1; i < n; i++) {
                let s = 0;
                for (let k = 0; k < p; k++) s += v(i - p + 1 + k) * (k + 1);
                set(i, s / denom);
            }
            break;
        }
        case "VWMA": {
            for (let i = p - 1; i < n; i++) {
                let sw = 0;
                let sv = 0;
                for (let k = 0; k < p; k++) {
                    const wt = w[first + i - p + 1 + k] ?? 0;
                    sw += wt;
                    sv += v(i - p + 1 + k) * wt;
                }
                set(i, sw > 0 ? sv / sw : Number.NaN);
            }
            break;
        }
    }
    return out;
}

//--------------------------------------------------
// indicator
//--------------------------------------------------
export class Volume {

    /** Raw volume per candle (0 when the feed has none). */
    static calculate(candles: readonly Candle[]): number[] {
        return candles.map(volumeOf);
    }

    static build(
        candles: readonly Candle[],
        settings: Partial<VolumeSettings> = {}
    ): VolumeSeries {

        const s: VolumeSettings = { ...VOLUME_DEFAULT_SETTINGS, ...settings };
        const maLen = safeLength(s.maLength, VOLUME_DEFAULT_SETTINGS.maLength);
        const smLen = safeLength(s.smoothingLength, VOLUME_DEFAULT_SETTINGS.smoothingLength);

        const vols = Volume.calculate(candles);
        const hasVolume = vols.some(v => v > 0);

        const bars: VolumeBar[] = candles.map((c, i) => {
            const up = s.colorByPrevClose
                ? (i > 0 ? c.close >= candles[i - 1].close : c.close >= c.open)
                : c.close >= c.open;
            return { time: c.time, value: vols[i], color: up ? s.upColor : s.downColor, up };
        });

        const maRaw = movingAverage(s.maType, vols, maLen, vols);
        const smRaw = s.smoothingType === "None"
            ? new Array<number>(vols.length).fill(Number.NaN)
            : movingAverage(s.smoothingType, maRaw, smLen, vols);

        const toPoints = (arr: number[]): VolumeLinePoint[] => {
            const pts: VolumeLinePoint[] = [];
            for (let i = 0; i < arr.length; i++) {
                if (Number.isFinite(arr[i])) pts.push({ time: candles[i].time, value: arr[i] });
            }
            return pts;
        };

        return { bars, ma: toPoints(maRaw), smoothing: toPoints(smRaw), hasVolume };
    }

    static analyze(
        candles: readonly Candle[],
        settings: Partial<VolumeSettings> = {}
    ): VolumeResult {

        if (!candles.length) {
            return {
                value: 0, ma: Number.NaN, smoothing: Number.NaN, ratio: Number.NaN,
                aboveAverage: false, up: false, hasVolume: false, valid: false
            };
        }

        const series = Volume.build(candles, settings);
        const lastBar = series.bars[series.bars.length - 1];
        const lastTime = candles[candles.length - 1].time;
        const ma = series.ma.length && series.ma[series.ma.length - 1].time === lastTime
            ? series.ma[series.ma.length - 1].value : Number.NaN;
        const sm = series.smoothing.length && series.smoothing[series.smoothing.length - 1].time === lastTime
            ? series.smoothing[series.smoothing.length - 1].value : Number.NaN;
        const ratio = Number.isFinite(ma) && ma > 0 ? lastBar.value / ma : Number.NaN;

        return {
            value: lastBar.value,
            ma,
            smoothing: sm,
            ratio,
            aboveAverage: Number.isFinite(ma) && lastBar.value > ma,
            up: lastBar.up,
            hasVolume: series.hasVolume,
            valid: true
        };
    }
}

//--------------------------------------------------
// auto-registration: metadata + declarative plot
//--------------------------------------------------
const MA_TYPES: readonly string[] = ["SMA", "EMA", "SMMA", "WMA", "VWMA"];

export const meta: IndicatorMeta = {
    id: "VOLUME",
    name: "Volume",
    category: "Volume",
    pane: "separate",              // own pane under the price chart
    description: "Volume histogram with a volume moving average and a smoothing line.",
    params: [
        { key: "maLength", label: "MA Length", type: "number", default: 20, min: 1, max: 500 },
        { key: "maType", label: "Volume MA", type: "select", default: "SMA", options: MA_TYPES },
        { key: "colorByPrevClose", label: "Color based on previous close", type: "boolean", default: false },
        { key: "smoothingType", label: "Smoothing Line", type: "select", default: "SMA", options: ["None", ...MA_TYPES] },
        { key: "smoothingLength", label: "Smoothing Length", type: "number", default: 9, min: 1, max: 500 }
    ]
};

export function plot(candles: readonly Candle[], params: IndicatorParams): IndicatorPlot {
    const maType = String(params.maType);
    const smoothingType = String(params.smoothingType);
    const s = Volume.build(candles, {
        maLength: Number(params.maLength),
        maType: MA_TYPES.includes(maType) ? (maType as VolumeMAType) : VOLUME_DEFAULT_SETTINGS.maType,
        colorByPrevClose: Boolean(params.colorByPrevClose),
        smoothingType: smoothingType === "None" || MA_TYPES.includes(smoothingType)
            ? (smoothingType as VolumeSmoothingType) : VOLUME_DEFAULT_SETTINGS.smoothingType,
        smoothingLength: Number(params.smoothingLength)
    });

    if (!s.hasVolume) {
        return { series: [], notice: "No volume data on this feed" };
    }
    return {
        series: [
            { kind: "histogram", id: "volume", data: s.bars.map(b => ({ time: b.time, value: b.value, color: b.color })), color: VOLUME_DEFAULT_SETTINGS.upColor },
            { kind: "line", id: "volume-ma", data: s.ma, color: VOLUME_DEFAULT_SETTINGS.maColor, lineWidth: 2 },
            { kind: "line", id: "volume-smoothing", data: s.smoothing, color: VOLUME_DEFAULT_SETTINGS.smoothingColor, lineWidth: 2 }
        ]
    };
}

export default Volume;
