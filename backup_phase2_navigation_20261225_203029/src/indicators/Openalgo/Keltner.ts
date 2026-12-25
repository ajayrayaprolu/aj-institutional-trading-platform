// File : src/indicators/Openalgo/Keltner.ts
import { calc, type S } from "./_formulaKernel";
/** Keltner formula module. Inputs are chronological; optional high/low/open/volume arrays support OHLCV formulas. */
export function Keltner(close:S, period=14, high:S=close, low:S=close, open:S=close, volume:S=close): ReturnType<typeof calc> { return calc("Keltner", close, period, high, low, open, volume); }
export default Keltner;
