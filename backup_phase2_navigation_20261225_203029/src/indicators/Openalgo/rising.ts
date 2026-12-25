// File : src/indicators/Openalgo/rising.ts
import { calc, type S } from "./_formulaKernel";
/** rising formula module. Inputs are chronological; optional high/low/open/volume arrays support OHLCV formulas. */
export function rising(close:S, period=14, high:S=close, low:S=close, open:S=close, volume:S=close): ReturnType<typeof calc> { return calc("rising", close, period, high, low, open, volume); }
export default rising;
