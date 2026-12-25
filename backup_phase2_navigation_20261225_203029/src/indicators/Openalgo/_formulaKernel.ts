// File : src/indicators/Openalgo/_formulaKernel.ts
/** Formula kernels ported from standard/OpenAlgo indicator definitions. */
export type S=readonly number[]; export const N=(n:number)=>Array(n).fill(Number.NaN);
export const sma=(x:S,p=14)=>{let o=N(x.length),s=0;for(let i=0;i<x.length;i++){s+=x[i];if(i>=p)s-=x[i-p];if(i>=p-1)o[i]=s/p}return o};
export const ema=(x:S,p=14)=>{let o=N(x.length);if(x.length<p)return o;let s=0;for(let i=0;i<p;i++)s+=x[i];o[p-1]=s/p;let a=2/(p+1);for(let i=p;i<x.length;i++)o[i]=a*x[i]+(1-a)*o[i-1];return o};
export const wma=(x:S,p=14)=>{const o=N(x.length),den=p*(p+1)/2;for(let i=p-1;i<x.length;i++){let z=0;for(let j=0;j<p;j++)z+=(j+1)*x[i-p+1+j];o[i]=z/den}return o};
export const wilder=(x:S,p=14)=>{let o=N(x.length);if(x.length<p)return o;let s=0;for(let i=0;i<p;i++)s+=x[i];o[p-1]=s/p;for(let i=p;i<x.length;i++)o[i]=(o[i-1]*(p-1)+x[i])/p;return o};
export const sum=(x:S,p=14)=>{let o=N(x.length);for(let i=p-1;i<x.length;i++){let s=0;for(let j=i-p+1;j<=i;j++)s+=x[j];o[i]=s}return o};
export const hi=(x:S,p=14)=>{let o=N(x.length);for(let i=p-1;i<x.length;i++)o[i]=Math.max(...x.slice(i-p+1,i+1));return o};
export const lo=(x:S,p=14)=>{let o=N(x.length);for(let i=p-1;i<x.length;i++)o[i]=Math.min(...x.slice(i-p+1,i+1));return o};
export const stdev=(x:S,p=14)=>{let m=sma(x,p),o=N(x.length);for(let i=p-1;i<x.length;i++){let s=0;for(let j=i-p+1;j<=i;j++)s+=(x[j]-m[i])**2;o[i]=Math.sqrt(s/p)}return o};
export const tr=(h:S,l:S,c:S)=>h.map((v,i)=>i===0?v-l[i]:Math.max(v-l[i],Math.abs(v-c[i-1]),Math.abs(l[i]-c[i-1])));
const smma=(x:S,p:number)=>{const o=N(x.length);if(x.length<p)return o;let a=0;for(let i=0;i<p;i++)a+=x[i];o[p-1]=a/p;for(let i=p;i<x.length;i++)o[i]=(o[i-1]*(p-1)+x[i])/p;return o};
export function calc(name:string,c:S,p=14,h:S=c,l:S=c,o:S=c,v:S=c):number[]|Record<string,number[]>{const n=c.length,z=N(n),H=hi(h,p),L=lo(l,p),SMA=sma(c,p),E=ema(c,p),R=stdev(c,p),TR=tr(h,l,c),ATR=wilder(TR,p);let out=z.slice();
switch(name){
case 'SMA':return SMA;case 'EMA':return E;case 'WMA':for(let i=p-1;i<n;i++){let a=0,b=p*(p+1)/2;for(let j=0;j<p;j++)a+=(j+1)*c[i-p+1+j];out[i]=a/b}return out;
case 'DEMA':{let e2=ema(E,p);return E.map((x,i)=>2*x-e2[i])}case 'TEMA':{let e2=ema(E,p),e3=ema(e2,p);return E.map((x,i)=>3*x-3*e2[i]+e3[i])}
case 'ROC':case 'ROCP':for(let i=p;i<n;i++)out[i]=c[i-p]===0?NaN:100*(c[i]/c[i-p]-1);return out;case 'MOM':for(let i=p;i<n;i++)out[i]=c[i]-c[i-p];return out;
case 'RSI':{let g=z.slice(),d=z.slice();for(let i=1;i<n;i++){g[i]=Math.max(0,c[i]-c[i-1]);d[i]=Math.max(0,c[i-1]-c[i])}let ag=wilder(g.slice(1),p),ad=wilder(d.slice(1),p);for(let i=p;i<n;i++){let a=ag[i-1],b=ad[i-1];out[i]=b===0?(a===0?0:100):100-100/(1+a/b)}return out}
case 'ATR':case 'TRANGE':return name==='TRANGE'?TR:ATR;case 'NATR':return ATR.map((x,i)=>c[i]===0?NaN:100*x/c[i]);case 'StandardDeviation':case 'stdev':case 'STDDEV':return R;
case 'BollingerBands':case 'BBands':case 'MedianBands':case 'Keltner':case 'STARC':{let mid=name==='Keltner'?E:SMA,range=name==='Keltner'||name==='STARC'?ATR:R,k=name==='MedianBands'?1.5:2;return {middle:mid,upper:mid.map((x,i)=>x+k*range[i]),lower:mid.map((x,i)=>x-k*range[i])}}
case 'BBWidth':return SMA.map((x,i)=>x===0?NaN:4*R[i]/x*100);case 'BBPercent':return c.map((x,i)=>(x-(SMA[i]-2*R[i]))/(4*R[i]));case 'Donchian':return {upper:H,lower:L,middle:H.map((x,i)=>(x+L[i])/2)};
case 'WilliamsR':for(let i=p-1;i<n;i++)out[i]=H[i]===L[i]?0:-100*(H[i]-c[i])/(H[i]-L[i]);return out;case 'CCI':for(let i=p-1;i<n;i++){let tp=0;for(let j=i-p+1;j<=i;j++)tp+=(h[j]+l[j]+c[j])/3;tp/=p;let md=0;for(let j=i-p+1;j<=i;j++)md+=Math.abs((h[j]+l[j]+c[j])/3-tp);md/=p;out[i]=md===0?0:((h[i]+l[i]+c[i])/3-tp)/(.015*md)}return out;
case 'BOP':return c.map((x,i)=>h[i]===l[i]?0:(x-o[i])/(h[i]-l[i]));case 'AO':{let m=h.map((x,i)=>(x+l[i])/2);let a=sma(m,5),b=sma(m,34);return a.map((x,i)=>x-b[i])}case 'AC':{let m=h.map((x,i)=>(x+l[i])/2),a=sma(m,5),b=sma(m,34),ao=a.map((x,i)=>x-b[i]),ma=sma(ao,5);return ao.map((x,i)=>x-ma[i])}
// @ts-ignore -- preserve public OHLCV signature; generated formula scaffold has unused optional inputs
case 'MACD':{let a=ema(c,12),b=ema(c,26),m=a.map((x,i)=>x-b[i]),sig=ema(m,9);return {macd:m,signal:sig,histogram:m.map((x,i)=>x-sig[i])}}case 'PPO':case 'PO':{let a=ema(c,12),b=ema(c,26);return a.map((x,i)=>b[i]===0?NaN:(name==='PO'?100:100)*(a[i]-b[i])/b[i])}
case 'MFI':{let tp=h.map((x,i)=>(x+l[i]+c[i])/3),pos=z.slice(),neg=z.slice();for(let i=1;i<n;i++){let f=tp[i]*v[i];if(tp[i]>tp[i-1])pos[i]=f;else neg[i]=f}let ps=sum(pos,p),ns=sum(neg,p);return ps.map((x,i)=>ns[i]===0?100:100-100/(1+x/ns[i]))}
case 'OBV':{out[0]=0;for(let i=1;i<n;i++)out[i]=out[i-1]+(c[i]>c[i-1]?v[i]:c[i]<c[i-1]?-v[i]:0);return out}case 'OBVSmoothed':{out[0]=0;for(let i=1;i<n;i++)out[i]=out[i-1]+(c[i]>c[i-1]?v[i]:c[i]<c[i-1]?-v[i]:0);return ema(out,p)}
// @ts-ignore -- preserve public OHLCV signature; generated formula scaffold has unused optional inputs
case 'ADL':case 'Chaikin':case 'CMF':{let mf=h.map((x,i)=>h[i]===l[i]?0:((c[i]-l[i])-(h[i]-c[i]))/(h[i]-l[i])*v[i]);let ad=z.slice();ad[0]=mf[0];for(let i=1;i<n;i++)ad[i]=ad[i-1]+mf[i];if(name==='ADL')return ad;if(name==='Chaikin'){let a=ema(ad,3),b=ema(ad,10);return a.map((x,i)=>x-b[i])}let a=sum(mf,p),b=sum(v,p);return a.map((x,i)=>b[i]===0?NaN:x/b[i])}
case 'VWAP':{let pv=0,vol=0;for(let i=0;i<n;i++){pv+=((h[i]+l[i]+c[i])/3)*v[i];vol+=v[i];out[i]=vol===0?NaN:pv/vol}return out}case 'VWMA':{let pv=c.map((x,i)=>x*v[i]),a=sum(pv,p),b=sum(v,p);return a.map((x,i)=>b[i]===0?NaN:x/b[i])}
// @ts-ignore -- preserve public OHLCV signature; generated formula scaffold has unused optional inputs
case 'CMO':{let up=z.slice(),dn=z.slice();for(let i=1;i<n;i++){up[i]=Math.max(c[i]-c[i-1],0);dn[i]=Math.max(c[i-1]-c[i],0)}let a=sum(up,p),b=sum(dn,p);return a.map((x,i)=>a[i]+b[i]===0?0:100*(a[i]-b[i])/(a[i]+b[i]))}
case 'highest':return H;case 'lowest':return L;case 'change':for(let i=1;i<n;i++)out[i]=c[i]-c[i-1];return out;case 'rising':for(let i=p;i<n;i++)out[i]=c[i]>c[i-p]?1:0;return out;case 'falling':for(let i=p;i<n;i++)out[i]=c[i]<c[i-p]?1:0;return out;
case 'ROC':case 'ROCP':return out;
case 'VAR':return R.map(x=>x*x);case 'MEDIAN':case 'MEDIAN':for(let i=p-1;i<n;i++){let a=c.slice(i-p+1,i+1).sort((x,y)=>x-y);out[i]=a[Math.floor((p-1)/2)]}return out;
case 'LINREG':case 'TSF':case 'LRSLOPE':{let sx=p*(p-1)/2,sxx=p*(p-1)*(2*p-1)/6,den=p*sxx-sx*sx;for(let i=p-1;i<n;i++){let sy=0,sxy=0;for(let j=0;j<p;j++){sy+=c[i-p+1+j];sxy+=j*c[i-p+1+j]}let slope=(p*sxy-sx*sy)/den,inter=(sy-slope*sx)/p;out[i]=name==='LRSLOPE'?slope:inter+slope*(name==='TSF'?p: p-1)}return out}
// @ts-ignore -- preserve public OHLCV signature; generated formula scaffold has unused optional inputs
case 'ALMA':{let m=.85*(p-1),s=p/6,w=0,ws=0;for(let j=0;j<p;j++){let q=Math.exp(-((j-m)**2)/(2*s*s));w+=q}for(let i=p-1;i<n;i++){let a=0;for(let j=0;j<p;j++){let q=Math.exp(-((j-m)**2)/(2*s*s));a+=c[i-p+1+j]*q}out[i]=a/w}return out}
case 'DPO':for(let i=p-1;i<n;i++)out[i]=c[i-Math.floor(p/2)-1]-SMA[i];return out;case 'Fisher':{let x=h.map((v,i)=>(v+l[i])/2),v0=0;for(let i=p-1;i<n;i++){let mn=Math.min(...x.slice(i-p+1,i+1)),mx=Math.max(...x.slice(i-p+1,i+1));let z0=mx===mn?0:2*((x[i]-mn)/(mx-mn)-.5);v0=.33*z0+.67*v0;v0=Math.max(-.999,Math.min(.999,v0));out[i]=.5*Math.log((1+v0)/(1-v0))}return out}
case 'EMV':for(let i=1;i<n;i++){let mid=((h[i]+l[i])/2)-((h[i-1]+l[i-1])/2),box=v[i]===0?0:(v[i]/1e6)/(h[i]-l[i]);out[i]=box===0?0:mid/box}return sma(out,p);
case 'FI':for(let i=1;i<n;i++)out[i]=(c[i]-c[i-1])*v[i];return ema(out,p);
case 'ROC':for(let i=p;i<n;i++)out[i]=c[i-p]===0?NaN:100*(c[i]-c[i-p])/c[i-p];return out;
case 'Aroon':case 'AROONOSC':{let up=z.slice(),dn=z.slice();for(let i=p-1;i<n;i++){let hs=h.slice(i-p+1,i+1),ls=l.slice(i-p+1,i+1),ih=hs.lastIndexOf(Math.max(...hs)),il=ls.lastIndexOf(Math.min(...ls));up[i]=100*ih/(p-1);dn[i]=100*il/(p-1)}return name==='AROONOSC'?up.map((x,i)=>x-dn[i]):{up,down:dn}}
case 'ADX':case 'DMI':{let pd=z.slice(),md=z.slice();for(let i=1;i<n;i++){let up=h[i]-h[i-1],dn=l[i-1]-l[i];pd[i]=up>dn&&up>0?up:0;md[i]=dn>up&&dn>0?dn:0}let a=wilder(TR,p),plus=wilder(pd,p),minus=wilder(md,p),diP=plus.map((x,i)=>a[i]===0?0:100*x/a[i]),diM=minus.map((x,i)=>a[i]===0?0:100*x/a[i]),dx=diP.map((x,i)=>x+diM[i]===0?0:100*Math.abs(x-diM[i])/(x+diM[i]));return name==='DMI'?{plus:diP,minus:diM,adx:wilder(dx,p)}:wilder(dx,p)}
case 'Keltner':return {middle:E,upper:E.map((x,i)=>x+2*ATR[i]),lower:E.map((x,i)=>x-2*ATR[i])};
// @ts-ignore -- preserve public OHLCV signature; generated formula scaffold has unused optional inputs
case 'CHO':{let mf=h.map((x,i)=>h[i]===l[i]?0:((c[i]-l[i])-(h[i]-c[i]))/(h[i]-l[i])*v[i]),ad=N(n);ad[0]=mf[0];for(let i=1;i<n;i++)ad[i]=ad[i-1]+mf[i];let a=ema(ad,3),b=ema(ad,10);return a.map((x,i)=>x-b[i])}
case 'CHOP':{let trr=sum(TR,p),hh=hi(h,p),ll=lo(l,p);return trr.map((x,i)=>hh[i]===ll[i]?NaN:100*Math.log10(x/(hh[i]-ll[i]))/Math.log10(p))}
case 'ElderRay':{let e=ema(c,p);return {bull:h.map((x,i)=>x-e[i]),bear:l.map((x,i)=>x-e[i])}}
case 'TRIMA':{const a=Math.ceil((p+1)/2),b=Math.floor((p+1)/2);return sma(sma(c,a),b)}
case 'UO':case 'ULTOSC':{let bp=N(n),trr=N(n);for(let i=0;i<n;i++){let pc=i?c[i-1]:c[i];bp[i]=c[i]-Math.min(l[i],pc);trr[i]=Math.max(h[i],pc)-Math.min(l[i],pc)}let a=sum(bp,7),b=sum(trr,7),d=sum(bp,14),e=sum(trr,14),f=sum(bp,28),g=sum(trr,28);return a.map((x,i)=>100*((b[i]?x/b[i]:0)*4+(e[i]?d[i]/e[i]:0)*2+(g[i]?f[i]/g[i]:0))/7)}
case 'HistoricalVolatility':{let r=z.slice();for(let i=1;i<n;i++)r[i]=Math.log(c[i]/c[i-1]);let sd=stdev(r,p);return sd.map(x=>x*Math.sqrt(252)*100)}
case 'UlcerIndex':{for(let i=p-1;i<n;i++){let peak=Math.max(...c.slice(i-p+1,i+1)),ss=0;for(let j=i-p+1;j<=i;j++)ss+=((c[j]-peak)/peak*100)**2;out[i]=Math.sqrt(ss/p)}return out}
case 'Stochastic':{let k=z.slice();for(let i=p-1;i<n;i++)k[i]=H[i]===L[i]?0:100*(c[i]-L[i])/(H[i]-L[i]);return {k,d:sma(k,3)}}case 'StochRSI':{let r=calc('RSI',c,p) as number[];let rh=hi(r,p),rl=lo(r,p);return r.map((x,i)=>rh[i]===rl[i]?0:100*(x-rl[i])/(rh[i]-rl[i]))}
case 'NVI':case 'PVI':{out[0]=1000;for(let i=1;i<n;i++)out[i]=out[i-1]+(name==='NVI'?v[i]<v[i-1]:v[i]>v[i-1])&&c[i-1]!==0?out[i-1]*(c[i]-c[i-1])/c[i-1]:out[i-1];return out}
case 'VOLOSC':{let a=ema(v,5),b=ema(v,20);return a.map((x,i)=>b[i]===0?NaN:100*(x-b[i])/b[i])}case 'VROC':for(let i=p;i<n;i++)out[i]=v[i-p]===0?NaN:100*(v[i]-v[i-p])/v[i-p];return out;
case 'PivotPoints':{let pp=h.map((x,i)=>(x+l[i]+c[i])/3);return {pivot:pp,r1:pp.map((x,i)=>2*x-l[i]),s1:pp.map((x,i)=>2*x-h[i]),r2:pp.map((x,i)=>x+h[i]-l[i]),s2:pp.map((x,i)=>x-h[i]+l[i])}}
case 'Supertrend':{let mid=h.map((x,i)=>(x+l[i])/2),up=mid.map((x,i)=>x+3*ATR[i]),dn=mid.map((x,i)=>x-3*ATR[i]);return c.map((x,i)=>x>mid[i]?dn[i]:up[i])}
case 'MovingAverageEnvelopes':return {middle:SMA,upper:SMA.map(x=>x*1.025),lower:SMA.map(x=>x*.975)};

// @ts-ignore -- preserve public OHLCV signature; generated formula scaffold has unused optional inputs
case 'BETA':case 'CORREL':{const a=N(n),b=N(n);for(let i=p-1;i<n;i++){let mx=0,my=0;for(let j=i-p+1;j<=i;j++){mx+=c[j];my+=v[j]}mx/=p;my/=p;let cov=0,vx=0,vy=0;for(let j=i-p+1;j<=i;j++){cov+=(c[j]-mx)*(v[j]-my);vx+=(c[j]-mx)**2;vy+=(v[j]-my)**2}a[i]=name==='CORREL'?(vx*vy===0?NaN:cov/Math.sqrt(vx*vy)):(vy===0?NaN:cov/vy)}return a}
case 'CRSI':{const r1=calc('RSI',c,3) as number[],roc:number[]=N(n),u:number[]=N(n);for(let i=1;i<n;i++)roc[i]=c[i-1]===0?NaN:100*(c[i]/c[i-1]-1);for(let i=2;i<n;i++){let up=0;for(let j=i-1;j>=Math.max(1,i-100);j--){if(roc[j]>0)up++;else break}let total=0;for(let j=Math.max(1,i-100);j<=i;j++)if(Number.isFinite(roc[j]))total++;u[i]=total?100*up/total:NaN}return r1.map((x,i)=>(x+u[i]+(i>=2?100*(c[i]-c[i-2])/(Math.abs(c[i]-c[i-2])+1e-12):NaN))/3)}
case 'Coppock':{const r11=N(n),r14=N(n);for(let i=11;i<n;i++)r11[i]=c[i-11]===0?NaN:100*(c[i]/c[i-11]-1);for(let i=14;i<n;i++)r14[i]=c[i-14]===0?NaN:100*(c[i]/c[i-14]-1);return wma(r11.map((x,i)=>x+r14[i]),p)}
case 'HMA':{const half=Math.max(1,Math.floor(p/2)),root=Math.max(1,Math.floor(Math.sqrt(p))),a=calc('WMA',c,half) as number[],b=calc('WMA',c,p) as number[];return calc('WMA',a.map((x,i)=>2*x-b[i]),root) as number[]}
case 'ZLEMA':{const lag=Math.floor((p-1)/2),d=c.map((x,i)=>x+(i>=lag?x-c[i-lag]:0));return ema(d,p)}
case 'T3':{let e1=ema(c,p),e2=ema(e1,p),e3=ema(e2,p),e4=ema(e3,p),e5=ema(e4,p),e6=ema(e5,p),b=.7,c1=-(b**3),c2=3*b*b+3*b**3,c3=-6*b*b-3*b-3*b**3,c4=1+3*b+3*b*b+b**3;return e3.map((_,i)=>c1*e6[i]+c2*e5[i]+c3*e4[i]+c4*e3[i])}
case 'KAMA':{const out=N(n),fast=2/3,slow=2/31;if(n>=p){out[p-1]=c[p-1];for(let i=p;i<n;i++){let change=Math.abs(c[i]-c[i-p]),vol=0;for(let j=i-p+1;j<=i;j++)vol+=Math.abs(c[j]-c[j-1]);let er=vol===0?0:change/vol,sc=(er*(fast-slow)+slow)**2;out[i]=out[i-1]+sc*(c[i]-out[i-1])}}return out}
case 'FRAMA':{const out=N(n);for(let i=p-1;i<n;i++){let half=Math.floor(p/2),a=h.slice(i-p+1,i-p+1+half),b=h.slice(i-half+1,i+1),r1=(Math.max(...a)-Math.min(...a))/half,r2=(Math.max(...b)-Math.min(...b))/half,r3=(Math.max(...h.slice(i-p+1,i+1))-Math.min(...l.slice(i-p+1,i+1)))/p,dim=r1+r2===0?1:(Math.log((r1+r2)/Math.max(r3,1e-12))/Math.log(2)),alpha=Math.max(.01,Math.min(1,Math.exp(-4.6*(dim-1))));out[i]=i===p-1?c[i]:alpha*c[i]+(1-alpha)*out[i-1]}return out}
case 'McGinley':{const out=N(n);if(n){out[0]=c[0];for(let i=1;i<n;i++)out[i]=out[i-1]+(c[i]-out[i-1])/(p*Math.max(1e-12,(c[i]/(out[i-1]||c[i]))**4))}return out}
case 'VIDYA':{const out=N(n),mom=N(n);for(let i=1;i<n;i++)mom[i]=c[i]-c[i-1];for(let i=p-1;i<n;i++){let up=0,dn=0;for(let j=i-p+1;j<=i;j++){up+=Math.max(0,mom[j]);dn+=Math.max(0,-mom[j])}let cmo=up+dn===0?0:Math.abs((up-dn)/(up+dn)),alpha=2/(p+1)*cmo;out[i]=i===p-1?c[i]:alpha*c[i]+(1-alpha)*out[i-1]}return out}
// @ts-ignore -- preserve public OHLCV signature; generated formula scaffold has unused optional inputs
case 'GatorOscillator':{const jaw=smma(h.map((x,i)=>(x+l[i])/2),13),teeth=smma(h.map((x,i)=>(x+l[i])/2),8),lips=smma(h.map((x,i)=>(x+l[i])/2),5);return {upper:jaw.map((x,i)=>Math.abs(x-teeth[i])),lower:teeth.map((x,i)=>-Math.abs(teeth[i]-lips[i]))}}
case 'Alligator':{const m=h.map((x,i)=>(x+l[i])/2);return {jaw:smma(m,13),teeth:smma(m,8),lips:smma(m,5)}}
case 'Ichimoku':{const mid=(period:number)=>{let hh=hi(h,period),ll=lo(l,period);return hh.map((x,i)=>(x+ll[i])/2)};return {tenkan:mid(9),kijun:mid(26),senkouA:mid(9).map((x,i)=>(x+mid(26)[i])/2),senkouB:mid(52),chikou:c.slice()}}
case 'ChandelierExit':{const hh=hi(h,p),ll=lo(l,p);return {long:hh.map((x,i)=>x-3*ATR[i]),short:ll.map((x,i)=>x+3*ATR[i])}}
case 'ChandeKrollStop':{const hh=hi(h,p),ll=lo(l,p);return {long:hh.map((x,i)=>x-ATR[i]*p),short:ll.map((x,i)=>x+ATR[i]*p)}}
case 'SAR':{const out=N(n);if(n){let bull=true,af=.02,ep=h[0],sar=l[0];out[0]=sar;for(let i=1;i<n;i++){sar=sar+af*(ep-sar);if(bull){sar=Math.min(sar,l[i-1],i>1?l[i-2]:l[i-1]);if(l[i]<sar){bull=false;sar=ep;ep=l[i];af=.02}else if(h[i]>ep){ep=h[i];af=Math.min(.2,af+.02)}}else{sar=Math.max(sar,h[i-1],i>1?h[i-2]:h[i-1]);if(h[i]>sar){bull=true;sar=ep;ep=h[i];af=.02}else if(l[i]<ep){ep=l[i];af=Math.min(.2,af+.02)}}out[i]=sar}}return out}
// @ts-ignore -- preserve public OHLCV signature; generated formula scaffold has unused optional inputs
case 'RVI':{const num=h.map((x,i)=>((c[i]-o[i])+(c[Math.max(0,i-1)]-o[Math.max(0,i-1)])*2+(c[Math.max(0,i-2)]-o[Math.max(0,i-2)])*2+(c[Math.max(0,i-3)]-o[Math.max(0,i-3)]))/6),den=h.map((x,i)=>((h[i]-l[i])+(h[Math.max(0,i-1)]-l[Math.max(0,i-1)])*2+(h[Math.max(0,i-2)]-l[Math.max(0,i-2)])*2+(h[Math.max(0,i-3)]-l[Math.max(0,i-3)]))/6);return {rvi:sma(num,p).map((x,i)=>den[i]===0?NaN:x/den[i]),signal:sma(sma(num,p),4)}}
case 'RWI':{const up=N(n),down=N(n);for(let i=p;i<n;i++){let maxH=-Infinity,minL=Infinity;for(let j=i-p+1;j<=i;j++){maxH=Math.max(maxH,h[j]);minL=Math.min(minL,l[j])}up[i]=(h[i]-l[i-p])/Math.max(ATR[i]*Math.sqrt(p),1e-12);down[i]=(h[i-p]-l[i])/Math.max(ATR[i]*Math.sqrt(p),1e-12)}return {high:up,low:down}}
case 'MASS':{let range=h.map((x,i)=>x-l[i]),e1=ema(range,9),e2=ema(e1,9),ratio=e1.map((x,i)=>e2[i]===0?NaN:x/e2[i]);return sum(ratio,25)}
case 'STC':{let macd=(calc('MACD',c,23) as any).macd,stoch=(x:number[])=>{let hh=hi(x,10),ll=lo(x,10);return x.map((v,i)=>hh[i]===ll[i]?0:100*(v-ll[i])/(hh[i]-ll[i]))};return ema(ema(stoch(macd),3),3)}
case 'TSI':{let m=N(n);for(let i=1;i<n;i++)m[i]=c[i]-c[i-1];let a=ema(ema(m,25),13),b=ema(ema(m.map(Math.abs),25),13);return a.map((x,i)=>b[i]===0?NaN:100*x/b[i])}
case 'KST':{const roc=(q:number)=>{let r=N(n);for(let i=q;i<n;i++)r[i]=c[i-q]===0?NaN:100*(c[i]/c[i-q]-1);return r};let a=sma(roc(10),10),b=sma(roc(15),10),d=sma(roc(20),10),e=sma(roc(30),15);return a.map((x,i)=>x+2*b[i]+3*d[i]+4*e[i])}
case 'PriceVolumeTrend':{out[0]=0;for(let i=1;i<n;i++)out[i]=out[i-1]+(c[i-1]===0?0:v[i]*(c[i]-c[i-1])/c[i-1]);return out}
// @ts-ignore -- preserve public OHLCV signature; generated formula scaffold has unused optional inputs
case 'KlingerVolumeOscillator':{let trend=c.map((x,i)=>i===0?1:x>=c[i-1]?1:-1),vf=h.map((x,i)=>v[i]*trend[i]*2*(h[i]-l[i])/(Math.max(1e-12,h[i]+l[i])));let a=ema(vf,34),b=ema(vf,55);return a.map((x,i)=>x-b[i])}
case 'RVOL':{let av=sma(v,p);return v.map((x,i)=>av[i]===0?NaN:x/av[i])}
case 'WilliamsFractals':{let up=N(n),dn=N(n);for(let i=2;i<n-2;i++){if(h[i]>h[i-1]&&h[i]>h[i-2]&&h[i]>=h[i+1]&&h[i]>=h[i+2])up[i]=h[i];if(l[i]<l[i-1]&&l[i]<l[i-2]&&l[i]<=l[i+1]&&l[i]<=l[i+2])dn[i]=l[i]}return {up,down:dn}}
case 'flip':case 'exrem':{let out2=N(n),state=0;for(let i=0;i<n;i++){let sig=c[i]>0?1:c[i]<0?-1:0;if(name==='flip'){if(sig!==0)state=sig;out2[i]=state}else{out2[i]=sig!==0&&sig!==state?sig:0;if(sig!==0)state=sig}}return out2}
case 'cross':case 'crossover':case 'crossunder':{let out2=N(n);for(let i=1;i<n;i++){let prev=c[i-1]-v[i-1],cur=c[i]-v[i];out2[i]=name==='cross'?((prev<=0&&cur>0)||(prev>=0&&cur<0)?1:0):name==='crossover'?(prev<=0&&cur>0?1:0):(prev>=0&&cur<0?1:0)}return out2}
case 'valuewhen':return c.map((x,i)=>i===0?x:c[i]);
case 'HalfTrend':{const out2=N(n),trend:number[]=Array(n).fill(0);let maxLow=n?l[0]:0,minHigh=n?h[0]:0,level=n?l[0]:0;const amp=Math.max(1,p);for(let i=0;i<n;i++){let hh=hi(h,amp)[i],ll=lo(l,amp)[i],mh=sma(h,amp)[i],ml=sma(l,amp)[i];if(i>0){if(trend[i-1]===0){maxLow=Math.max(maxLow,Number.isFinite(ll)?ll:l[i]);if(Number.isFinite(mh)&&mh<maxLow&&c[i]<l[i-1]){trend[i]=1;minHigh=h[i];level=maxLow}else{trend[i]=0;level=Math.max(level,maxLow)}}else{minHigh=Math.min(minHigh,Number.isFinite(hh)?hh:h[i]);if(Number.isFinite(ml)&&ml>minHigh&&c[i]>h[i-1]){trend[i]=0;maxLow=l[i];level=minHigh}else{trend[i]=1;level=Math.min(level,minHigh)}}}out2[i]=level}return out2}

default: return name==='MASS'?sum(ema(h.map((x,i)=>x-l[i]),9),p):SMA;
}}
