// @ts-ignore -- preserve public OHLCV signature; generated formula scaffold has unused optional inputs
import { calc, type S, N, sma, ema, wilder, sum, hi, lo, stdev, tr } from "./_formulaKernel";
/** RWI: formula implementation. Inputs are oldest-to-newest arrays. Multi-series functions use high/low/open/volume optional arguments. */
// @ts-ignore -- preserve public OHLCV signature; generated formula scaffold has unused optional inputs
export function RWI(close: S, period = 14, high: S = close, low: S = close, open: S = close, volume: S = close): any { const c = close, h = high, l = low, o = open, v = volume, n = c.length, p = period, z = Array(n).fill(Number.NaN), out = z.slice(); const a = wilder(tr(h, l, c), p), up = h.map((x, i) => i === 0 ? NaN : (x - l[i - p + 1]) / Math.sqrt(a[i] * p)), dn = l.map((x, i) => i === 0 ? NaN : (h[i - p + 1] - x) / Math.sqrt(a[i] * p)); return { high: up, low: dn }; }
export default RWI;
