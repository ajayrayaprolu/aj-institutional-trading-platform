// File : src/indicators/Openalgo/FRAMA.ts
// @ts-ignore -- preserve public OHLCV signature; generated formula scaffold has unused optional inputs
import { calc, type S, N, sma, ema, wilder, sum, hi, lo, stdev, tr } from "./_formulaKernel";
/** FRAMA: formula implementation. Inputs are oldest-to-newest arrays. Multi-series functions use high/low/open/volume optional arguments. */
// @ts-ignore -- preserve public OHLCV signature; generated formula scaffold has unused optional inputs
export function FRAMA(close:S, period=14, high:S=close, low:S=close, open:S=close, volume:S=close): any { const c=close,h=high,l=low,o=open,v=volume,n=c.length,p=period,z=Array(n).fill(Number.NaN),out=z.slice(); const out2=N(n);for(let i=p-1;i<n;i++){let half=Math.floor(p/2),r1=Math.max(...h.slice(i-p+1+half,i+1))-Math.min(...l.slice(i-p+1+half,i+1)),r2=Math.max(...h.slice(i-p+1,i-p+1+half))-Math.min(...l.slice(i-p+1,i-p+1+half)),r3=Math.max(...h.slice(i-p+1,i+1))-Math.min(...l.slice(i-p+1,i+1)),d=(r1+r2)===0?1:(Math.log((r1+r2)/r3)/Math.log(2)),a=Math.exp(-4.6*(d-1));out2[i]=i===p-1?c[i]:a*c[i]+(1-a)*out2[i-1]}return out2; }
export default FRAMA;
