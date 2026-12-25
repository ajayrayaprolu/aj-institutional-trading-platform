// File : src/indicators/Openalgo/BBWidth.ts
import { calc, type S } from "./_formulaKernel";
/** BBWidth formula module. Inputs are chronological; optional high/low/open/volume arrays support OHLCV formulas. */
export function BBWidth(close:S, period=14, high:S=close, low:S=close, open:S=close, volume:S=close): ReturnType<typeof calc> { return calc("BBWidth", close, period, high, low, open, volume); }
export default BBWidth;
