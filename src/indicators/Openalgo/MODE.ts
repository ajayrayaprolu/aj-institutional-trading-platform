// @ts-ignore -- preserve public OHLCV signature; generated formula scaffold has unused optional inputs
import { calc, type S, N, sma, ema, wilder, sum, hi, lo, stdev, tr } from "./_formulaKernel";
/** MODE: formula implementation. Inputs are oldest-to-newest arrays. Multi-series functions use high/low/open/volume optional arguments. */
// @ts-ignore -- preserve public OHLCV signature; generated formula scaffold has unused optional inputs
export function MODE(close: S, period = 14, high: S = close, low: S = close, open: S = close, volume: S = close): any { const c = close, h = high, l = low, o = open, v = volume, n = c.length, p = period, z = Array(n).fill(Number.NaN), out = z.slice(); for (let i = p - 1; i < n; i++) { let a = c.slice(i - p + 1, i + 1), freq = new Map<number, number>(); for (let x of a) freq.set(x, (freq.get(x) || 0) + 1); out[i] = a.reduce((best, x) => (freq.get(x)! > freq.get(best)! ? x : best), a[0]); } return out; }
export default MODE;
