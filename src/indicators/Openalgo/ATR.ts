// File : src/indicators/Openalgo/ATR.ts
import { trueRange, wilder, type Series } from "./_helpers";
export function ATR(high:Series,low:Series,close:Series,period=14):number[]{if(high.length!==low.length||low.length!==close.length)throw new RangeError("OHLC lengths must match");return wilder(trueRange(high,low,close),period);} export default ATR;
