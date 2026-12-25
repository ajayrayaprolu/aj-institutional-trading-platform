// File : src/indicators/Openalgo/T3.ts
import { ema, type Series } from "./_helpers";
/** Tillson T3. vFactor is the volume factor (commonly 0.7). */
export function T3(x:Series,period=5,vFactor=0.7):number[]{const e1=ema(x,period), clean=(a:number[])=>a.map(v=>Number.isFinite(v)?v:0),e2=ema(clean(e1),period),e3=ema(clean(e2),period),e4=ema(clean(e3),period),e5=ema(clean(e4),period),e6=ema(clean(e5),period);const v=vFactor,v2=v*v,v3=v2*v,c1=-v3,c2=3*v2+3*v3,c3=-6*v2-3*v-3*v3,c4=1+3*v+3*v2+v3;return x.map((_,i)=>i<6*(period-1)?Number.NaN:c1*e6[i]+c2*e5[i]+c3*e4[i]+c4*e3[i]);} export default T3;
