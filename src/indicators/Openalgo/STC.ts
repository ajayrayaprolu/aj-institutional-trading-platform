// @ts-ignore -- preserve public OHLCV signature; generated formula scaffold has unused optional inputs
import { calc, type S, N, sma, ema, wilder, sum, hi, lo, stdev, tr } from "./_formulaKernel";
/** STC: formula implementation. Inputs are oldest-to-newest arrays. Multi-series functions use high/low/open/volume optional arguments. */
// @ts-ignore -- preserve public OHLCV signature; generated formula scaffold has unused optional inputs
export function STC(close: S, period = 14, high: S = close, low: S = close, open: S = close, volume: S = close): any { const c = close, h = high, l = low, o = open, v = volume, n = c.length, p = period, z = Array(n).fill(Number.NaN), out = z.slice(); const a = ema(c, 23), b = ema(c, 50), mac = a.map((x, i) => x - b[i]), hh = hi(mac, 10), ll = lo(mac, 10), k = mac.map((x, i) => hh[i] === ll[i] ? 0 : 100 * (x - ll[i]) / (hh[i] - ll[i])); return ema(ema(k, 3), 3); }
export default STC;
