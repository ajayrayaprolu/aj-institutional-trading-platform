// File : src/indicators/Openalgo/StandardDeviation.ts
import { rollingStd, type Series } from "./_helpers";
export const StandardDeviation=(x:Series,period=5)=>rollingStd(x,period); export default StandardDeviation;
