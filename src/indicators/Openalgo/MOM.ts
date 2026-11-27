// File : src/indicators/Openalgo/MOM.ts
import { nan, type Series } from "./_helpers";
export function MOM(x:Series,period=10):number[]{const o=nan(x.length);for(let i=period;i<x.length;i++)o[i]=x[i]-x[i-period];return o;} export default MOM;
