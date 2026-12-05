// File : src/indicators/Openalgo/falling.ts
import { calc, type S } from "./_formulaKernel";
/** falling formula module. Inputs are chronological; optional high/low/open/volume arrays support OHLCV formulas. */
export function falling(close:S, period=14, high:S=close, low:S=close, open:S=close, volume:S=close): ReturnType<typeof calc> { return calc("falling", close, period, high, low, open, volume); }
export default falling;
