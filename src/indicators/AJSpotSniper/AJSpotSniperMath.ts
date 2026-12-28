// Small self-contained helpers (no dependency on other AJ engines)

import type { AJCandle } from "./AJSpotSniperTypes";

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

// Pine ta.atr(14): no value for the first 13 bars, seeded with a simple average, then RMA.
export function pineAtr(c: AJCandle[], n = 14): number[] {
  let sum = 0;
  let prev = NaN;
  return c.map((k, i) => {
    const tr = i === 0 ? k.high - k.low
      : Math.max(k.high - k.low, Math.abs(k.high - c[i - 1].close), Math.abs(k.low - c[i - 1].close));
    if (i < n) sum += tr;
    if (i === n - 1) prev = sum / n;
    else if (i >= n) prev = (prev * (n - 1) + tr) / n;
    return prev;
  });
}

// Pine ta.sma(volume, 20): no value until 20 bars exist.
export function pineVolumeSma(c: AJCandle[], n = 20): number[] {
  let sum = 0;
  return c.map((k, i) => {
    sum += k.volume ?? 0;
    if (i >= n) sum -= c[i - n].volume ?? 0;
    return i >= n - 1 ? sum / n : NaN;
  });
}

export function volumeSma(c: AJCandle[], n = 20): number[] {
  return c.map((_, i) => {
    const s = Math.max(0, i - n + 1);
    let t = 0;
    for (let k = s; k <= i; k++) {
      t += c[k].volume ?? 0;
    }
    return t / (i - s + 1);
  });
}

/** Session VWAP, resets every IST trading day. */
export function sessionVwap(c: AJCandle[]): number[] {
  let day: number | null = null;
  let pv = 0;
  let v = 0;
  const out: number[] = [];
  for (const k of c) {
    const d = istDay(k.time);
    if (d !== day) {
      day = d;
      pv = 0;
      v = 0;
    }
    const vol = (k.volume ?? 0) > 0 ? (k.volume as number) : 1;
    pv += ((k.high + k.low + k.close) / 3) * vol;
    v += vol;
    out.push(pv / v);
  }
  return out;
}

export interface Pivot {
  idx: number;
  confirm: number;
  price: number;
}

/** Pivot highs/lows; each pivot is confirmed `right` bars later (no repainting). */
export function pivotPoints(
  c: AJCandle[],
  left: number,
  right: number
): { highs: Pivot[]; lows: Pivot[]; } {
  const highs: Pivot[] = [];
  const lows: Pivot[] = [];
  for (let i = left; i < c.length - right; i++) {
    let ph = true;
    let pl = true;
    for (let k = 1; k <= left; k++) {
      if (c[i - k].high > c[i].high) ph = false;
      if (c[i - k].low < c[i].low) pl = false;
    }
    for (let k = 1; k <= right; k++) {
      if (c[i + k].high >= c[i].high) ph = false;
      if (c[i + k].low <= c[i].low) pl = false;
    }
    if (ph) highs.push({ idx: i, confirm: i + right, price: c[i].high });
    if (pl) lows.push({ idx: i, confirm: i + right, price: c[i].low });
  }
  return { highs, lows };
}

/** Feeds sometimes give ms / string times and unsorted or duplicate bars. */
export function normalizeCandles(raw: readonly AJCandle[]): AJCandle[] {
  const map = new Map<number, AJCandle>();
  for (const c of raw) {
    const num = Number(c.time);
    if (!Number.isFinite(num)) continue;
    const time = num > 1e12 ? Math.floor(num / 1000) : Math.floor(num);
    const open = Number(c.open);
    const high = Number(c.high);
    const low = Number(c.low);
    const close = Number(c.close);
    if (![open, high, low, close].every(Number.isFinite)) continue;
    map.set(time, { time, open, high, low, close, volume: Number(c.volume) || 0 });
  }
  return Array.from(map.values()).sort((a, b) => a.time - b.time);
}
