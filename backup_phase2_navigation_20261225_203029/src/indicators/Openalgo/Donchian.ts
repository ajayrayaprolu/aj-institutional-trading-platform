// File : src/indicators/Openalgo/Donchian.ts
import { highest, lowest, type Series } from "./_helpers";
export function Donchian(high:Series,low:Series,period=20){return {upper:highest(high,period),middle:highest(high,period).map((v,i)=>(v+lowest(low,period)[i])/2),lower:lowest(low,period)};} export default Donchian;
