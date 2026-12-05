// File : src/indicators/Openalgo/CHOP.ts
import { calc, type S } from "./_formulaKernel";
/** CHOP module. Formula is routed to the shared OpenAlgo formula kernel. */
export function CHOP(close:S, period=14, high:S=close, low:S=close, open:S=close, volume:S=close): ReturnType<typeof calc> { return calc("CHOP", close, period, high, low, open, volume); }
export default CHOP;
