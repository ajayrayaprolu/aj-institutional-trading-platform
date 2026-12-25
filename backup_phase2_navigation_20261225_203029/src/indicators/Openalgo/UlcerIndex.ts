// File : src/indicators/Openalgo/UlcerIndex.ts
import { calc, type S } from "./_formulaKernel";
/** UlcerIndex module. Formula is routed to the shared OpenAlgo formula kernel. */
export function UlcerIndex(close:S, period=14, high:S=close, low:S=close, open:S=close, volume:S=close): ReturnType<typeof calc> { return calc("UlcerIndex", close, period, high, low, open, volume); }
export default UlcerIndex;
