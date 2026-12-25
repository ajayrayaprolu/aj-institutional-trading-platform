// File : src/indicators/Openalgo/EMA.ts
import { ema, type Series } from "./_helpers";
/** Exponential moving average seeded with the first period's SMA. */
export const EMA=(close:Series, period=14)=>ema(close,period);
export default EMA;
