// @ts-ignore -- preserve public OHLCV signature; generated formula scaffold has unused optional inputs
import { calc, type S, N, sma, ema, wilder, sum, hi, lo, stdev, tr } from "./_formulaKernel";
/** TSI: formula implementation. Inputs are oldest-to-newest arrays. Multi-series functions use high/low/open/volume optional arguments. */
// @ts-ignore -- preserve public OHLCV signature; generated formula scaffold has unused optional inputs
export function TSI(close: S, period = 14, high: S = close, low: S = close, open: S = close, volume: S = close): any { const c = close, h = high, l = low, o = open, v = volume, n = c.length, p = period, z = Array(n).fill(Number.NaN), out = z.slice(); let m = N(n); for (let i = 1; i < n; i++)m[i] = c[i] - c[i - 1]; let a = ema(ema(m, 25), 13), b = ema(ema(m.map(Math.abs), 25), 13); return a.map((x, i) => b[i] === 0 ? NaN : 100 * x / b[i]); }
export default TSI;
