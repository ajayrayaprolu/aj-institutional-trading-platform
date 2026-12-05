// File : src/indicators/Openalgo/DPO.ts
import { calc, type S } from "./_formulaKernel";
/** DPO formula module. Inputs are chronological; optional high/low/open/volume arrays support OHLCV formulas. */
export function DPO(close:S, period=14, high:S=close, low:S=close, open:S=close, volume:S=close): ReturnType<typeof calc> { return calc("DPO", close, period, high, low, open, volume); }
export default DPO;
