// File : src/indicators/Openalgo/highest.ts
import { calc, type S } from "./_formulaKernel";
/** highest formula module. Inputs are chronological; optional high/low/open/volume arrays support OHLCV formulas. */
export function highest(close:S, period=14, high:S=close, low:S=close, open:S=close, volume:S=close): ReturnType<typeof calc> { return calc("highest", close, period, high, low, open, volume); }
export default highest;
