// File : src/indicators/Openalgo/StochRSI.ts
import { calc, type S } from "./_formulaKernel";
/** StochRSI formula module. Inputs are chronological; optional high/low/open/volume arrays support OHLCV formulas. */
export function StochRSI(close:S, period=14, high:S=close, low:S=close, open:S=close, volume:S=close): ReturnType<typeof calc> { return calc("StochRSI", close, period, high, low, open, volume); }
export default StochRSI;
