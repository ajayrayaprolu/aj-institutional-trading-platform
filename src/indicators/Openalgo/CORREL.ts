// @ts-ignore -- preserve public OHLCV signature; generated formula scaffold has unused optional inputs
import { calc, type S, N, sma, ema, wilder, sum, hi, lo, stdev, tr } from "./_formulaKernel";
/** CORREL: formula implementation. Inputs are oldest-to-newest arrays. Multi-series functions use high/low/open/volume optional arguments. */
// @ts-ignore -- preserve public OHLCV signature; generated formula scaffold has unused optional inputs
export function CORREL(close: S, period = 14, high: S = close, low: S = close, open: S = close, volume: S = close): any { const c = close, h = high, l = low, o = open, v = volume, n = c.length, p = period, z = Array(n).fill(Number.NaN), out = z.slice(); for (let i = p - 1; i < n; i++) { let a = c.slice(i - p + 1, i + 1), b = h.slice(i - p + 1, i + 1), ma = a.reduce((s, x) => s + x, 0) / p, mb = b.reduce((s, x) => s + x, 0) / p, num = 0, da = 0, db = 0; for (let j = 0; j < p; j++) { num += (a[j] - ma) * (b[j] - mb); da += (a[j] - ma) ** 2; db += (b[j] - mb) ** 2; } out[i] = da * db === 0 ? NaN : num / Math.sqrt(da * db); } return out; }
export default CORREL;
