// File : src/indicators/Openalgo/AROONOSC.ts
import { calc, type S } from "./_formulaKernel";
/** AROONOSC formula module. Inputs are chronological; optional high/low/open/volume arrays support OHLCV formulas. */
export function AROONOSC(close:S, period=14, high:S=close, low:S=close, open:S=close, volume:S=close): ReturnType<typeof calc> { return calc("AROONOSC", close, period, high, low, open, volume); }
export default AROONOSC;
