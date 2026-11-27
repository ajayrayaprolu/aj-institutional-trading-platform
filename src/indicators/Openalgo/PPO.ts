// File : src/indicators/Openalgo/PPO.ts
import { ema, type Series } from "./_helpers";
export function PPO(x:Series,fast=12,slow=26):number[]{const a=ema(x,fast),b=ema(x,slow);return x.map((_,i)=>!Number.isFinite(a[i])||!Number.isFinite(b[i])||b[i]===0?Number.NaN:100*(a[i]-b[i])/b[i]);} export default PPO;
