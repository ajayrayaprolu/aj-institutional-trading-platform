// @ts-ignore -- preserve public OHLCV signature; generated formula scaffold has unused optional inputs
import { calc, type S, N, sma, ema, wilder, sum, hi, lo, stdev, tr } from "./_formulaKernel";
/** ULTOSC: formula implementation. Inputs are oldest-to-newest arrays. Multi-series functions use high/low/open/volume optional arguments. */
// @ts-ignore -- preserve public OHLCV signature; generated formula scaffold has unused optional inputs
export function ULTOSC(close: S, period = 14, high: S = close, low: S = close, open: S = close, volume: S = close): any { const c = close, h = high, l = low, o = open, v = volume, n = c.length, p = period, z = Array(n).fill(Number.NaN), out = z.slice(); let bp = N(n), trr = N(n); for (let i = 0; i < n; i++) { let pc = i ? c[i - 1] : c[i]; bp[i] = c[i] - Math.min(l[i], pc); trr[i] = Math.max(h[i], pc) - Math.min(l[i], pc); } let a = sum(bp, 7), b = sum(trr, 7), d = sum(bp, 14), e = sum(trr, 14), f = sum(bp, 28), g = sum(trr, 28); return a.map((x, i) => 100 * ((b[i] ? x / b[i] : 0) * 4 + (e[i] ? d[i] / e[i] : 0) * 2 + (g[i] ? f[i] / g[i] : 0)) / 7); }
export default ULTOSC;
