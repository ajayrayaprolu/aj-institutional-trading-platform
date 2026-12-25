// @ts-ignore -- preserve public OHLCV signature; generated formula scaffold has unused optional inputs
import { calc, type S, N, sma, ema, wilder, sum, hi, lo, stdev, tr } from "./_formulaKernel";
/** SAR: formula implementation. Inputs are oldest-to-newest arrays. Multi-series functions use high/low/open/volume optional arguments. */
// @ts-ignore -- preserve public OHLCV signature; generated formula scaffold has unused optional inputs
export function SAR(close: S, period = 14, high: S = close, low: S = close, open: S = close, volume: S = close): any { const c = close, h = high, l = low, o = open, v = volume, n = c.length, p = period, z = Array(n).fill(Number.NaN), out = z.slice(); let sar = N(n), bull = true, ep = h[0], af = .02; sar[0] = l[0]; for (let i = 1; i < n; i++) { sar[i] = sar[i - 1] + af * (ep - sar[i - 1]); if (bull) { if (h[i] > ep) { ep = h[i]; af = Math.min(.2, af + .02); } if (l[i] < sar[i]) { bull = false; sar[i] = ep; ep = l[i]; af = .02; } } else { if (l[i] < ep) { ep = l[i]; af = Math.min(.2, af + .02); } if (h[i] > sar[i]) { bull = true; sar[i] = ep; ep = h[i]; af = .02; } } } return sar; }
export default SAR;
