// File : src/indicators/Openalgo/BBPercent.ts
import { calc, type S } from "./_formulaKernel";
/** BBPercent formula module. Inputs are chronological; optional high/low/open/volume arrays support OHLCV formulas. */
export function BBPercent(close:S, period=14, high:S=close, low:S=close, open:S=close, volume:S=close): ReturnType<typeof calc> { return calc("BBPercent", close, period, high, low, open, volume); }
export default BBPercent;
