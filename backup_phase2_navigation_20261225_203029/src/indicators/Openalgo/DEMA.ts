// File : src/indicators/Openalgo/DEMA.ts
import { ema, type Series } from "./_helpers";
export function DEMA(x:Series,period=14):number[]{const e1=ema(x,period),e2=ema(e1.map(v=>Number.isFinite(v)?v:0),period);return x.map((_,i)=>i<2*(period-1)?Number.NaN:2*e1[i]-e2[i]);} export default DEMA;
