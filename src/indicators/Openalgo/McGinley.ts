// @ts-ignore -- preserve public OHLCV signature; generated formula scaffold has unused optional inputs
import { calc, type S, N, sma, ema, wilder, sum, hi, lo, stdev, tr } from "./_formulaKernel";
/** McGinley: formula implementation. Inputs are oldest-to-newest arrays. Multi-series functions use high/low/open/volume optional arguments. */
// @ts-ignore -- preserve public OHLCV signature; generated formula scaffold has unused optional inputs
export function McGinley(close: S, period = 14, high: S = close, low: S = close, open: S = close, volume: S = close): any { const c = close, h = high, l = low, o = open, v = volume, n = c.length, p = period, z = Array(n).fill(Number.NaN), out = z.slice(); let a = N(n); for (let i = 0; i < n; i++) { a[i] = i === 0 ? c[i] : a[i - 1] + (c[i] - a[i - 1]) / (p * Math.pow(c[i] / (a[i - 1] || c[i]), 4)); } return a; }
export default McGinley;
