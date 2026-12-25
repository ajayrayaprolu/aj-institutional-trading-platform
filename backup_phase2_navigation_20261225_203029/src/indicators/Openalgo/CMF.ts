// File : src/indicators/Openalgo/CMF.ts
import { rollingSum, type Series } from "./_helpers";
export function CMF(high:Series,low:Series,close:Series,volume:Series,period=20):number[]{const mf=close.map((c,i)=>(high[i]===low[i]?0:((c-low[i])-(high[i]-c))/(high[i]-low[i]))*volume[i]),a=rollingSum(mf,period),b=rollingSum(volume,period);return a.map((v,i)=>i<period-1||b[i]===0?Number.NaN:v/b[i]);} export default CMF;
