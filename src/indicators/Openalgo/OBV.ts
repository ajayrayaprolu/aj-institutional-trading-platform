// File : src/indicators/Openalgo/OBV.ts
import { type Series } from "./_helpers";
export function OBV(close:Series,volume:Series):number[]{if(close.length!==volume.length)throw new RangeError("close/volume lengths must match");const o=Array(close.length).fill(0);for(let i=1;i<close.length;i++)o[i]=o[i-1]+(close[i]>close[i-1]?volume[i]:close[i]<close[i-1]?-volume[i]:0);return o;} export default OBV;
