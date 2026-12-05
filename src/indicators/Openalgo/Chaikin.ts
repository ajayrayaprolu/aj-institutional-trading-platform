// File : src/indicators/Openalgo/Chaikin.ts
import { calc, type S } from "./_formulaKernel";
/** Chaikin module. Formula is routed to the shared OpenAlgo formula kernel. */
export function Chaikin(close:S, period=14, high:S=close, low:S=close, open:S=close, volume:S=close): ReturnType<typeof calc> { return calc("Chaikin", close, period, high, low, open, volume); }
export default Chaikin;
