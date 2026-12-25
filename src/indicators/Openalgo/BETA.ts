// @ts-ignore -- preserve public OHLCV signature; generated formula scaffold has unused optional inputs
import { calc, type S, N, sma, ema, wilder, sum, hi, lo, stdev, tr } from "./_formulaKernel";
/** BETA: formula implementation. Inputs are oldest-to-newest arrays. Multi-series functions use high/low/open/volume optional arguments. */
// @ts-ignore -- preserve public OHLCV signature; generated formula scaffold has unused optional inputs
export function BETA(close: S, period = 14, high: S = close, low: S = close, open: S = close, volume: S = close): any { const c = close, h = high, l = low, o = open, v = volume, n = c.length, p = period, z = Array(n).fill(Number.NaN), out = z.slice(); const x = c.slice(), y = h.slice(); for (let i = p - 1; i < x.length; i++) { let mx = 0, my = 0; for (let j = i - p + 1; j <= i; j++) { mx += x[j] / p; my += y[j] / p; } let cov = 0, varx = 0; for (let j = i - p + 1; j <= i; j++) { cov += (x[j] - mx) * (y[j] - my); varx += (y[j] - my) ** 2; } out[i] = varx === 0 ? NaN : cov / varx; } return out; }
export default BETA;
