// File : src/indicators/Openalgo/HalfTrend.ts
import { calc, type S } from "./_formulaKernel";
/** HalfTrend trend-level indicator. Inputs are oldest bar first; amplitude defaults to 2. */
export function HalfTrend(close: S, amplitude = 2, high: S = close, low: S = close, open: S = close, volume: S = close): number[] {
  return calc("HalfTrend", close, amplitude, high, low, open, volume) as number[];
}
export default HalfTrend;
