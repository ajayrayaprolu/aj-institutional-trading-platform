// File : src/indicators/Openalgo/Supertrend.ts
import { calc, type S } from "./_formulaKernel";
/** Supertrend formula module. Inputs are chronological; optional high/low/open/volume arrays support OHLCV formulas. */
export function Supertrend(close:S, period=14, high:S=close, low:S=close, open:S=close, volume:S=close): ReturnType<typeof calc> { return calc("Supertrend", close, period, high, low, open, volume); }
export default Supertrend;
