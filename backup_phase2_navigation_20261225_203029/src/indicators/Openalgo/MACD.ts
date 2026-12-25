// File : src/indicators/Openalgo/MACD.ts
// @ts-ignore -- preserve public OHLCV signature; generated formula scaffold has unused optional inputs
import { ema, nan, type Series } from "./_helpers";
export function MACD(x:Series,fast=12,slow=26,signal=9){if(fast>=slow)throw new RangeError("fast period must be less than slow period");const a=ema(x,fast),b=ema(x,slow),line=x.map((_,i)=>Number.isFinite(a[i])&&Number.isFinite(b[i])?a[i]-b[i]:Number.NaN),clean=line.map(v=>Number.isFinite(v)?v:0),sig=ema(clean,signal),hist=line.map((v,i)=>Number.isFinite(v)&&i>=slow+signal-2?v-sig[i]:Number.NaN);return {macd:line,signal:line.map((_,i)=>i<slow+signal-2?Number.NaN:sig[i]),histogram:hist};} export default MACD;
