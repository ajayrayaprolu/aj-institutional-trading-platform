// File : src/indicators/Openalgo/Fisher.ts
import { calc, type S } from "./_formulaKernel";
/** Fisher formula module. Inputs are chronological; optional high/low/open/volume arrays support OHLCV formulas. */
export function Fisher(close:S, period=14, high:S=close, low:S=close, open:S=close, volume:S=close): ReturnType<typeof calc> { return calc("Fisher", close, period, high, low, open, volume); }
export default Fisher;
