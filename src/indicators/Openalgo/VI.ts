// @ts-ignore -- preserve public OHLCV signature; generated formula scaffold has unused optional inputs
import { calc, type S, N, sma, ema, wilder, sum, hi, lo, stdev, tr } from "./_formulaKernel";
/** VI: formula implementation. Inputs are oldest-to-newest arrays. Multi-series functions use high/low/open/volume optional arguments. */
// @ts-ignore -- preserve public OHLCV signature; generated formula scaffold has unused optional inputs
export function VI(close: S, period = 14, high: S = close, low: S = close, open: S = close, volume: S = close): any { const c = close, h = high, l = low, o = open, v = volume, n = c.length, p = period, z = Array(n).fill(Number.NaN), out = z.slice(); let plus = N(n), minus = N(n), trr = tr(h, l, c); for (let i = 1; i < n; i++) { plus[i] = Math.abs(h[i] - l[i - 1]); minus[i] = Math.abs(l[i] - h[i - 1]); } let a = sum(plus, p), b = sum(minus, p), d = sum(trr, p); return { plus: a.map((x, i) => x / d[i]), minus: b.map((x, i) => x / d[i]) }; }
export default VI;
