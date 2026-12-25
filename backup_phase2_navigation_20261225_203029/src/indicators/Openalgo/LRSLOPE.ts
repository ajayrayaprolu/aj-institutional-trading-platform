// File : src/indicators/Openalgo/LRSLOPE.ts
import { calc, type S } from "./_formulaKernel";
/** LRSLOPE formula module. Inputs are chronological; optional high/low/open/volume arrays support OHLCV formulas. */
export function LRSLOPE(close:S, period=14, high:S=close, low:S=close, open:S=close, volume:S=close): ReturnType<typeof calc> { return calc("LRSLOPE", close, period, high, low, open, volume); }
export default LRSLOPE;
