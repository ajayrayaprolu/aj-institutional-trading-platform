// File : src/indicators/Openalgo/ElderRay.ts
import { calc, type S } from "./_formulaKernel";
/** ElderRay module. Formula is routed to the shared OpenAlgo formula kernel. */
export function ElderRay(close:S, period=14, high:S=close, low:S=close, open:S=close, volume:S=close): ReturnType<typeof calc> { return calc("ElderRay", close, period, high, low, open, volume); }
export default ElderRay;
