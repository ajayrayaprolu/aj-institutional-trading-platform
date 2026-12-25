// @ts-ignore -- preserve public OHLCV signature; generated formula scaffold has unused optional inputs
import { calc, type S, N, sma, ema, wilder, sum, hi, lo, stdev, tr } from "./_formulaKernel";
/** KAMA: formula implementation. Inputs are oldest-to-newest arrays. Multi-series functions use high/low/open/volume optional arguments. */
// @ts-ignore -- preserve public OHLCV signature; generated formula scaffold has unused optional inputs
export function KAMA(close: S, period = 14, high: S = close, low: S = close, open: S = close, volume: S = close): any { const c = close, h = high, l = low, o = open, v = volume, n = c.length, p = period, z = Array(n).fill(Number.NaN), out = z.slice(); let out2 = N(n), fast = 2 / 3, slow = 2 / 31; for (let i = p; i < n; i++) { let change = Math.abs(c[i] - c[i - p]), vol = 0; for (let j = i - p + 1; j <= i; j++)vol += Math.abs(c[j] - c[j - 1]); let er = vol === 0 ? 0 : change / vol, sc = (er * (fast - slow) + slow) ** 2; out2[i] = i === p ? c[i - p + 1] : out2[i - 1] + sc * (c[i] - out2[i - 1]); } return out2; }
export default KAMA;
