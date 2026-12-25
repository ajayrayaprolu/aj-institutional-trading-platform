import { type Series } from "./_helpers";
export function ADL(high: Series, low: Series, close: Series, volume: Series): number[] { let sum = 0; return close.map((c, i) => { const m = high[i] === low[i] ? 0 : ((c - low[i]) - (high[i] - c)) / (high[i] - low[i]); sum += m * volume[i]; return sum; }); } export default ADL;
