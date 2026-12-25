import { highest, lowest, nan, type Series } from "./_helpers";
export function WilliamsR(high: Series, low: Series, close: Series, period = 14): number[] { const hh = highest(high, period), ll = lowest(low, period), o = nan(close.length); for (let i = period - 1; i < close.length; i++)o[i] = hh[i] === ll[i] ? 0 : -100 * (hh[i] - close[i]) / (hh[i] - ll[i]); return o; } export default WilliamsR;
