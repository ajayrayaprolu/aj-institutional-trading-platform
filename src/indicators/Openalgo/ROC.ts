// File : src/indicators/Openalgo/ROC.ts
import { nan, type Series } from "./_helpers";
export function ROC(x:Series,period=10):number[]{const o=nan(x.length);for(let i=period;i<x.length;i++)o[i]=x[i-period]===0?Number.NaN:100*(x[i]/x[i-period]-1);return o;} export default ROC;
