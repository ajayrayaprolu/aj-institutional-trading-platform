// File : src/indicators/Openalgo/SMA.ts
import { sma, type Series } from "./_helpers";
/** Simple moving average; first valid value at period-1. */
export const SMA=(close:Series, period=14)=>sma(close,period);
export default SMA;
