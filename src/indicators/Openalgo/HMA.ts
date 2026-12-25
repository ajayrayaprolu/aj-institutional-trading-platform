// @ts-ignore -- preserve public OHLCV signature; generated formula scaffold has unused optional inputs
import { calc, type S, N, sma, ema, wilder, sum, hi, lo, stdev, tr } from "./_formulaKernel";
/** HMA: formula implementation. Inputs are oldest-to-newest arrays. Multi-series functions use high/low/open/volume optional arguments. */
// @ts-ignore -- preserve public OHLCV signature; generated formula scaffold has unused optional inputs
export function HMA(close: S, period = 14, high: S = close, low: S = close, open: S = close, volume: S = close): any { const c = close, h = high, l = low, o = open, v = volume, n = c.length, p = period, z = Array(n).fill(Number.NaN), out = z.slice(); const w = (x: S, k: number) => { let a = N(x.length); for (let i = k - 1; i < x.length; i++) { let s = 0; for (let j = 0; j < k; j++)s += (j + 1) * x[i - k + 1 + j]; a[i] = s / (k * (k + 1) / 2); } return a; }; const half = Math.max(1, Math.floor(p / 2)), root = Math.max(1, Math.floor(Math.sqrt(p))), a = w(c, half), b = w(c, p), d = a.map((x, i) => 2 * x - b[i]); return w(d, root); }
export default HMA;
