// File : src/indicators/Openalgo/RSI.ts
import { nan, type Series } from "./_helpers";
/** Wilder RSI. Flat gain/loss window returns 0 when average loss is zero. */
export function RSI(x:Series,period=14):number[]{const o=nan(x.length);if(x.length<=period)return o;let g=0,l=0;for(let i=1;i<=period;i++){const d=x[i]-x[i-1];g+=Math.max(d,0);l+=Math.max(-d,0);}g/=period;l/=period;o[period]=l===0?(g===0?0:100):100-100/(1+g/l);for(let i=period+1;i<x.length;i++){const d=x[i]-x[i-1];g=(g*(period-1)+Math.max(d,0))/period;l=(l*(period-1)+Math.max(-d,0))/period;o[i]=l===0?(g===0?0:100):100-100/(1+g/l);}return o;} export default RSI;
