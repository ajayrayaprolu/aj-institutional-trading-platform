// File : src/indicators/Openalgo/stdev.ts
import { calc, type S } from "./_formulaKernel";
/** stdev formula module. Inputs are chronological; optional high/low/open/volume arrays support OHLCV formulas. */
export function stdev(close:S, period=14, high:S=close, low:S=close, open:S=close, volume:S=close): any { return calc("stdev", close, period, high, low, open, volume); }
export default stdev;
