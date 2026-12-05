// File : src/indicators/Openalgo/OBVSmoothed.ts
import { calc, type S } from "./_formulaKernel";
/** OBVSmoothed module. Formula is routed to the shared OpenAlgo formula kernel. */
export function OBVSmoothed(close:S, period=14, high:S=close, low:S=close, open:S=close, volume:S=close): ReturnType<typeof calc> { return calc("OBVSmoothed", close, period, high, low, open, volume); }
export default OBVSmoothed;
