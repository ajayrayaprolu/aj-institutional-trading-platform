// @ts-ignore -- preserve public OHLCV signature; generated formula scaffold has unused optional inputs
import { calc, type S, N, sma, ema, wilder, sum, hi, lo, stdev, tr } from "./_formulaKernel";
/** VIDYA: formula implementation. Inputs are oldest-to-newest arrays. Multi-series functions use high/low/open/volume optional arguments. */
// @ts-ignore -- preserve public OHLCV signature; generated formula scaffold has unused optional inputs
export function VIDYA(close: S, period = 14, high: S = close, low: S = close, open: S = close, volume: S = close): any { const c = close, h = high, l = low, o = open, v = volume, n = c.length, p = period, z = Array(n).fill(Number.NaN), out = z.slice(); let a = N(n), base = 2 / (p + 1); for (let i = 0; i < n; i++) { let up = 0, dn = 0; for (let j = Math.max(1, i - p + 1); j <= i; j++) { let d = c[j] - c[j - 1]; if (d > 0) up += d; else dn -= d; } let cmo = up + dn === 0 ? 0 : Math.abs((up - dn) / (up + dn)); a[i] = i === 0 ? c[i] : a[i - 1] + base * cmo * (c[i] - a[i - 1]); } return a; }
export default VIDYA;
