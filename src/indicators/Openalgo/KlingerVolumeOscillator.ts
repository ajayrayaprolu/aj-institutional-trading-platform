// @ts-ignore -- preserve public OHLCV signature; generated formula scaffold has unused optional inputs
import { calc, type S, N, sma, ema, wilder, sum, hi, lo, stdev, tr } from "./_formulaKernel";
/** KlingerVolumeOscillator: formula implementation. Inputs are oldest-to-newest arrays. Multi-series functions use high/low/open/volume optional arguments. */
// @ts-ignore -- preserve public OHLCV signature; generated formula scaffold has unused optional inputs
export function KlingerVolumeOscillator(close: S, period = 14, high: S = close, low: S = close, open: S = close, volume: S = close): any { const c = close, h = high, l = low, o = open, v = volume, n = c.length, p = period, z = Array(n).fill(Number.NaN), out = z.slice(); const dm = h.map((x, i) => x - l[i]), force = v.map((x, i) => v[i] * (dm[i] === 0 ? 0 : (c[i] - o[i]) / Math.abs(dm[i]))), a = ema(force, 34), b = ema(force, 55); return a.map((x, i) => x - b[i]); }
export default KlingerVolumeOscillator;
