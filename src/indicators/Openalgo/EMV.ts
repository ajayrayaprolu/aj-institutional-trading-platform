// File : src/indicators/Openalgo/EMV.ts
import { calc, type S } from "./_formulaKernel";
/** EMV formula module. Inputs are chronological; optional high/low/open/volume arrays support OHLCV formulas. */
export function EMV(close:S, period=14, high:S=close, low:S=close, open:S=close, volume:S=close): ReturnType<typeof calc> { return calc("EMV", close, period, high, low, open, volume); }
export default EMV;
