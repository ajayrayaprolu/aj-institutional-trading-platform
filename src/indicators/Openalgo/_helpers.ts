/**
 * Shared array helpers for OpenAlgo indicator ports.
 * Inputs are chronological (oldest -> newest). Undefined warm-up values are NaN.
 */
export type Series = readonly number[];
export const nan = (n: number): number[] => Array(n).fill(Number.NaN);
export function sma(x: Series, p: number): number[] {
  const out = nan(x.length); if (!Number.isInteger(p) || p < 1) throw new RangeError("period must be >= 1");
  let sum = 0; for (let i = 0; i < x.length; i++) { sum += x[i]; if (i >= p) sum -= x[i - p]; if (i >= p - 1) out[i] = sum / p; } return out;
}
export function ema(x: Series, p: number): number[] {
  const out = nan(x.length); if (!Number.isInteger(p) || p < 1) throw new RangeError("period must be >= 1");
  if (x.length < p) return out; const a = 2 / (p + 1); let seed = 0; for (let i = 0; i < p; i++)seed += x[i]; out[p - 1] = seed / p;
  for (let i = p; i < x.length; i++)out[i] = a * x[i] + (1 - a) * out[i - 1]; return out;
}
export function rollingStd(x: Series, p: number): number[] { const m = sma(x, p), o = nan(x.length); for (let i = p - 1; i < x.length; i++) { let s = 0; for (let j = i - p + 1; j <= i; j++)s += (x[j] - m[i]) ** 2; o[i] = Math.sqrt(s / p); } return o; }
export function rollingSum(x: Series, p: number): number[] { const o = nan(x.length); let s = 0; for (let i = 0; i < x.length; i++) { s += x[i]; if (i >= p) s -= x[i - p]; if (i >= p - 1) o[i] = s; } return o; }
export function highest(x: Series, p: number): number[] { const o = nan(x.length); for (let i = p - 1; i < x.length; i++)o[i] = Math.max(...x.slice(i - p + 1, i + 1)); return o; }
export function lowest(x: Series, p: number): number[] { const o = nan(x.length); for (let i = p - 1; i < x.length; i++)o[i] = Math.min(...x.slice(i - p + 1, i + 1)); return o; }
export function trueRange(h: Series, l: Series, c: Series): number[] { const o = nan(c.length); for (let i = 0; i < c.length; i++)o[i] = i === 0 ? h[i] - l[i] : Math.max(h[i] - l[i], Math.abs(h[i] - c[i - 1]), Math.abs(l[i] - c[i - 1])); return o; }
export function wilder(x: Series, p: number): number[] { const o = nan(x.length); if (x.length < p) return o; let s = 0; for (let i = 0; i < p; i++)s += x[i]; o[p - 1] = s / p; for (let i = p; i < x.length; i++)o[i] = (o[i - 1] * (p - 1) + x[i]) / p; return o; }
