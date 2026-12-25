// File : src/indicators/Openalgo/MFI.ts
import { nan, type Series } from "./_helpers";
export function MFI(high:Series,low:Series,close:Series,volume:Series,period=14):number[]{const o=nan(close.length),tp=close.map((c,i)=>(high[i]+low[i]+c)/3),pos=Array(close.length).fill(0),neg=Array(close.length).fill(0);for(let i=1;i<close.length;i++){const f=tp[i]*volume[i];if(tp[i]>tp[i-1])pos[i]=f;else if(tp[i]<tp[i-1])neg[i]=f;}for(let i=period;i<close.length;i++){let p=0,n=0;for(let j=i-period+1;j<=i;j++){p+=pos[j];n+=neg[j];}o[i]=n===0?(p===0?0:100):100-100/(1+p/n);}return o;} export default MFI;
