// File : src/indicators/Openalgo/ADX.ts
import { calc, type S } from "./_formulaKernel";
/** ADX formula module. Inputs are chronological; optional high/low/open/volume arrays support OHLCV formulas. */
export function ADX(close:S, period=14, high:S=close, low:S=close, open:S=close, volume:S=close): ReturnType<typeof calc> { return calc("ADX", close, period, high, low, open, volume); }
export default ADX;
