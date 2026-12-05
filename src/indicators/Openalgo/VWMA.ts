// File : src/indicators/Openalgo/VWMA.ts
import { calc, type S } from "./_formulaKernel";
/** VWMA formula module. Inputs are chronological; optional high/low/open/volume arrays support OHLCV formulas. */
export function VWMA(close:S, period=14, high:S=close, low:S=close, open:S=close, volume:S=close): ReturnType<typeof calc> { return calc("VWMA", close, period, high, low, open, volume); }
export default VWMA;
