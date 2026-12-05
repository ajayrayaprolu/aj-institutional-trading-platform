// File : src/indicators/Openalgo/CHO.ts
import { calc, type S } from "./_formulaKernel";
/** CHO module. Formula is routed to the shared OpenAlgo formula kernel. */
export function CHO(close:S, period=14, high:S=close, low:S=close, open:S=close, volume:S=close): ReturnType<typeof calc> { return calc("CHO", close, period, high, low, open, volume); }
export default CHO;
