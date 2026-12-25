// File : src/indicators/Openalgo/VWAP.ts
import { type Series } from "./_helpers";
export function VWAP(high:Series,low:Series,close:Series,volume:Series):number[]{const n=close.length;if([high,low,volume].some(a=>a.length!==n))throw new RangeError("OHLCV lengths must match");let pv=0,v=0;return close.map((c,i)=>{pv+=((high[i]+low[i]+c)/3)*volume[i];v+=volume[i];return v===0?Number.NaN:pv/v;});} export default VWAP;
