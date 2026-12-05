// File : src/indicators/Openalgo/UO.ts
import { calc, type S } from "./_formulaKernel";
/** UO module. Formula is routed to the shared OpenAlgo formula kernel. */
export function UO(close:S, period=14, high:S=close, low:S=close, open:S=close, volume:S=close): ReturnType<typeof calc> { return calc("UO", close, period, high, low, open, volume); }
export default UO;
