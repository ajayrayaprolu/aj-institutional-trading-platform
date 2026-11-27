// File : src/indicators/Openalgo/LINREG.ts
import { nan, type Series } from "./_helpers";
export function LINREG(x:Series,period=14):number[]{const o=nan(x.length),sx=period*(period-1)/2,sxx=period*(period-1)*(2*period-1)/6,den=period*sxx-sx*sx;for(let i=period-1;i<x.length;i++){let sy=0,sxy=0;for(let j=0;j<period;j++){sy+=x[i-period+1+j];sxy+=j*x[i-period+1+j];}const m=(period*sxy-sx*sy)/den,b=(sy-m*sx)/period;o[i]=b+m*(period-1);}return o;} export default LINREG;
