// File : src/indicators/Openalgo/FI.ts
import { calc, type S } from "./_formulaKernel";
/** FI formula module. Inputs are chronological; optional high/low/open/volume arrays support OHLCV formulas. */
export function FI(close:S, period=14, high:S=close, low:S=close, open:S=close, volume:S=close): ReturnType<typeof calc> { return calc("FI", close, period, high, low, open, volume); }
export default FI;
