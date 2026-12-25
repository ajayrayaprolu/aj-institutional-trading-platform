// @ts-ignore -- preserve public OHLCV signature; generated formula scaffold has unused optional inputs
import { calc, type S, N, sma, ema, wilder, sum, hi, lo, stdev, tr } from "./_formulaKernel";
/** KST: formula implementation. Inputs are oldest-to-newest arrays. Multi-series functions use high/low/open/volume optional arguments. */
// @ts-ignore -- preserve public OHLCV signature; generated formula scaffold has unused optional inputs
export function KST(close: S, period = 14, high: S = close, low: S = close, open: S = close, volume: S = close): any { const c = close, h = high, l = low, o = open, v = volume, n = c.length, p = period, z = Array(n).fill(Number.NaN), out = z.slice(); const r1 = calc('ROC', c, 10) as number[], r2 = calc('ROC', c, 15) as number[], r3 = calc('ROC', c, 20) as number[], r4 = calc('ROC', c, 30) as number[]; const a = sma(r1, 10), b = sma(r2, 10), d = sma(r3, 10), e = sma(r4, 15); return a.map((x, i) => x + 2 * b[i] + 3 * d[i] + 4 * e[i]); }
export default KST;
