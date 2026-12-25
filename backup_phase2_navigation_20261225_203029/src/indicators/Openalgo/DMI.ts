// File : src/indicators/Openalgo/DMI.ts
import { calc, type S } from "./_formulaKernel";
/** DMI formula module. Inputs are chronological; optional high/low/open/volume arrays support OHLCV formulas. */
export function DMI(close:S, period=14, high:S=close, low:S=close, open:S=close, volume:S=close): ReturnType<typeof calc> { return calc("DMI", close, period, high, low, open, volume); }
export default DMI;
