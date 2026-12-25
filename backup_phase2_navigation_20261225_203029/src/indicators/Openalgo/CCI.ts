// File : src/indicators/Openalgo/CCI.ts
import { calc, type S } from "./_formulaKernel";
/** CCI formula module. Inputs are chronological; optional high/low/open/volume arrays support OHLCV formulas. */
export function CCI(close:S, period=14, high:S=close, low:S=close, open:S=close, volume:S=close): ReturnType<typeof calc> { return calc("CCI", close, period, high, low, open, volume); }
export default CCI;
