// File : src/indicators/Openalgo/Stochastic.ts
import { highest, lowest, sma, nan, type Series } from "./_helpers";
export function Stochastic(high:Series,low:Series,close:Series,kPeriod=14,dPeriod=3){const hh=highest(high,kPeriod),ll=lowest(low,kPeriod),k=nan(close.length);for(let i=kPeriod-1;i<close.length;i++)k[i]=hh[i]===ll[i]?0:100*(close[i]-ll[i])/(hh[i]-ll[i]);return {k,d:sma(k.map(v=>Number.isFinite(v)?v:0),dPeriod).map((v,i)=>i<kPeriod+dPeriod-2?Number.NaN:v)};} export default Stochastic;
