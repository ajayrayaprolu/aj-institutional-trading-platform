// File : src/indicators/Openalgo/BOP.ts
// @ts-ignore -- preserve public OHLCV signature; generated formula scaffold has unused optional inputs
import { nan, type Series } from "./_helpers";
export function BOP(open:Series,high:Series,low:Series,close:Series):number[]{if([high,low,close].some(a=>a.length!==open.length))throw new RangeError("OHLC lengths must match");return open.map((v,i)=>high[i]===low[i]?0:(close[i]-v)/(high[i]-low[i]));} export default BOP;
