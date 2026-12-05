// File : src/indicators/Openalgo/PivotPoints.ts
import { calc, type S } from "./_formulaKernel";
/** PivotPoints formula module. Inputs are chronological; optional high/low/open/volume arrays support OHLCV formulas. */
export function PivotPoints(close:S, period=14, high:S=close, low:S=close, open:S=close, volume:S=close): ReturnType<typeof calc> { return calc("PivotPoints", close, period, high, low, open, volume); }
export default PivotPoints;
