// File : src/indicators/Openalgo/ALMA.ts
import { calc, type S } from "./_formulaKernel";
/** ALMA module. Formula is routed to the shared OpenAlgo formula kernel. */
export function ALMA(close:S, period=14, high:S=close, low:S=close, open:S=close, volume:S=close): ReturnType<typeof calc> { return calc("ALMA", close, period, high, low, open, volume); }
export default ALMA;
