// File : src/indicators/Openalgo/BollingerBands.ts
import { sma, rollingStd, type Series } from "./_helpers";
export function BollingerBands(x:Series,period=20,multiplier=2){const middle=sma(x,period),sd=rollingStd(x,period);return {middle,upper:middle.map((v,i)=>v+multiplier*sd[i]),lower:middle.map((v,i)=>v-multiplier*sd[i])};} export default BollingerBands;
