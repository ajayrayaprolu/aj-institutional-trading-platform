// @ts-ignore -- preserve public OHLCV signature; generated formula scaffold has unused optional inputs
import { calc, type S, N, sma, ema, wilder, sum, hi, lo, stdev, tr } from "./_formulaKernel";
/** GatorOscillator: formula implementation. Inputs are oldest-to-newest arrays. Multi-series functions use high/low/open/volume optional arguments. */
// @ts-ignore -- preserve public OHLCV signature; generated formula scaffold has unused optional inputs
export function GatorOscillator(close: S, period = 14, high: S = close, low: S = close, open: S = close, volume: S = close): any { const c = close, h = high, l = low, o = open, v = volume, n = c.length, p = period, z = Array(n).fill(Number.NaN), out = z.slice(); const a = sma(c, 13), b = sma(c, 8), d = sma(c, 5); return { upper: a.map((x, i) => Math.abs(x - b[i])), lower: b.map((x, i) => -Math.abs(b[i] - d[i])) }; }
export default GatorOscillator;
