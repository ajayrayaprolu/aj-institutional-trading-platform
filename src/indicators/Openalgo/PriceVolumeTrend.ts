// @ts-ignore -- preserve public OHLCV signature; generated formula scaffold has unused optional inputs
import { calc, type S, N, sma, ema, wilder, sum, hi, lo, stdev, tr } from "./_formulaKernel";
/** PriceVolumeTrend: formula implementation. Inputs are oldest-to-newest arrays. Multi-series functions use high/low/open/volume optional arguments. */
// @ts-ignore -- preserve public OHLCV signature; generated formula scaffold has unused optional inputs
export function PriceVolumeTrend(close: S, period = 14, high: S = close, low: S = close, open: S = close, volume: S = close): any { const c = close, h = high, l = low, o = open, v = volume, n = c.length, p = period, z = Array(n).fill(Number.NaN), out = z.slice(); out[0] = 0; for (let i = 1; i < n; i++)out[i] = out[i - 1] + (c[i - 1] === 0 ? 0 : v[i] * (c[i] - c[i - 1]) / c[i - 1]); return out; }
export default PriceVolumeTrend;
