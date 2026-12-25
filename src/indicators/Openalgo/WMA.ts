import { nan, type Series } from "./_helpers";
export function WMA(x: Series, period = 14): number[] { const o = nan(x.length), d = period * (period + 1) / 2; for (let i = period - 1; i < x.length; i++) { let s = 0; for (let j = 0; j < period; j++)s += x[i - period + 1 + j] * (j + 1); o[i] = s / d; } return o; } export default WMA;
