//=========================================================================
// File : src\strategyBuilder\customstrategies\AJSpotSniperStrategyMath.ts
//=========================================================================

import type { AJCandle } from "../../indicators/AJSpotSniper/AJSpotSniperTypes";

const IST_OFFSET_SEC = 19800;

export function istMinutes(ts: number): number {
    const s = (((ts + IST_OFFSET_SEC) % 86400) + 86400) % 86400;
    return Math.floor(s / 60);
}

export function istDay(ts: number): number {
    return Math.floor((ts + IST_OFFSET_SEC) / 86400);
}

export function atrSeries(c: AJCandle[], n = 14): number[] {
    const out: number[] = [];
    let prev: number | null = null;

    for (let i = 0; i < c.length; i++) {
        const k = c[i];
        const tr = i > 0
            ? Math.max(
                k.high - k.low,
                Math.abs(k.high - c[i - 1].close),
                Math.abs(k.low - c[i - 1].close)
            )
            : k.high - k.low;

        prev = prev === null ? tr : (prev * (n - 1) + tr) / n;
        out.push(prev);
    }

    return out;
}

export function volumeSma(c: AJCandle[], n = 20): number[] {
    return c.map((_, i) => {
        const start = Math.max(0, i - n + 1);
        let total = 0;

        for (let k = start; k <= i; k++) {
            total += c[k].volume ?? 0;
        }

        return total / (i - start + 1);
    });
}

export function sessionVwap(c: AJCandle[]): number[] {
    let day: number | null = null;
    let pv = 0;
    let volume = 0;
    const out: number[] = [];

    for (const k of c) {
        const currentDay = istDay(k.time);

        if (currentDay !== day) {
            day = currentDay;
            pv = 0;
            volume = 0;
        }

        const vol = (k.volume ?? 0) > 0 ? k.volume! : 1;

        pv += ((k.high + k.low + k.close) / 3) * vol;
        volume += vol;

        out.push(pv / volume);
    }

    return out;
}

export interface Pivot {
    idx: number;
    confirm: number;
    price: number;
}

export function pivotPoints(
    c: AJCandle[],
    left: number,
    right: number
): { highs: Pivot[]; lows: Pivot[] } {
    const highs: Pivot[] = [];
    const lows: Pivot[] = [];

    for (let i = left; i < c.length - right; i++) {
        let isHigh = true;
        let isLow = true;

        for (let k = 1; k <= left; k++) {
            if (c[i - k].high > c[i].high) isHigh = false;
            if (c[i - k].low < c[i].low) isLow = false;
        }

        for (let k = 1; k <= right; k++) {
            if (c[i + k].high >= c[i].high) isHigh = false;
            if (c[i + k].low <= c[i].low) isLow = false;
        }

        if (isHigh) {
            highs.push({
                idx: i,
                confirm: i + right,
                price: c[i].high
            });
        }

        if (isLow) {
            lows.push({
                idx: i,
                confirm: i + right,
                price: c[i].low
            });
        }
    }

    return { highs, lows };
}

export function normalizeCandles(raw: readonly AJCandle[]): AJCandle[] {
    const map = new Map<number, AJCandle>();

    for (const candle of raw) {
        const num = Number(candle.time);
        if (!Number.isFinite(num)) continue;

        const time = num > 1e12
            ? Math.floor(num / 1000)
            : Math.floor(num);

        const open = Number(candle.open);
        const high = Number(candle.high);
        const low = Number(candle.low);
        const close = Number(candle.close);

        if (![open, high, low, close].every(Number.isFinite)) continue;
        if (high < low) continue;

        map.set(time, {
            time,
            open,
            high,
            low,
            close,
            volume: Number(candle.volume) || 0
        });
    }

    return Array.from(map.values()).sort((a, b) => a.time - b.time);
}
