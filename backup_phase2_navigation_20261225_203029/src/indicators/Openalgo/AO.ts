// File : src/indicators/Openalgo/AO.ts
import { calc, type S } from "./_formulaKernel";
/** AO formula module. Inputs are chronological; optional high/low/open/volume arrays support OHLCV formulas. */
export function AO(close:S, period=14, high:S=close, low:S=close, open:S=close, volume:S=close): ReturnType<typeof calc> { return calc("AO", close, period, high, low, open, volume); }
export default AO;
