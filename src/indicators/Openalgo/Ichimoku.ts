// @ts-ignore -- preserve public OHLCV signature; generated formula scaffold has unused optional inputs
import { calc, type S, N, sma, ema, wilder, sum, hi, lo, stdev, tr } from "./_formulaKernel";
/** Ichimoku: formula implementation. Inputs are oldest-to-newest arrays. Multi-series functions use high/low/open/volume optional arguments. */
// @ts-ignore -- preserve public OHLCV signature; generated formula scaffold has unused optional inputs
export function Ichimoku(close: S, period = 14, high: S = close, low: S = close, open: S = close, volume: S = close): any { const c = close, h = high, l = low, o = open, v = volume, n = c.length, p = period, z = Array(n).fill(Number.NaN), out = z.slice(); const conv = hi(h, 9).map((x, i) => (x + lo(l, 9)[i]) / 2), base = hi(h, 26).map((x, i) => (x + lo(l, 26)[i]) / 2), sa = conv.map((x, i) => (x + base[i]) / 2), sb = hi(h, 52).map((x, i) => (x + lo(l, 52)[i]) / 2); return { tenkan: conv, kijun: base, senkouA: sa, senkouB: sb, chikou: c.slice() }; }
export default Ichimoku;
