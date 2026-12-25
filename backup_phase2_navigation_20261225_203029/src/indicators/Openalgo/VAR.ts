// File : src/indicators/Openalgo/VAR.ts
import { calc, type S } from "./_formulaKernel";
/** VAR formula module. Inputs are chronological; optional high/low/open/volume arrays support OHLCV formulas. */
export function VAR(close:S, period=14, high:S=close, low:S=close, open:S=close, volume:S=close): ReturnType<typeof calc> { return calc("VAR", close, period, high, low, open, volume); }
export default VAR;
