// File : src/indicators/Openalgo/NATR.ts
import { ATR } from "./ATR"; import { type Series } from "./_helpers";
export function NATR(high:Series,low:Series,close:Series,period=14):number[]{const a=ATR(high,low,close,period);return a.map((v,i)=>close[i]===0?Number.NaN:100*v/close[i]);} export default NATR;
