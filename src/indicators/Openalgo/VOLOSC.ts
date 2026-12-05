// File : src/indicators/Openalgo/VOLOSC.ts
import { calc, type S } from "./_formulaKernel";
/** VOLOSC formula module. Inputs are chronological; optional high/low/open/volume arrays support OHLCV formulas. */
export function VOLOSC(close:S, period=14, high:S=close, low:S=close, open:S=close, volume:S=close): ReturnType<typeof calc> { return calc("VOLOSC", close, period, high, low, open, volume); }
export default VOLOSC;
