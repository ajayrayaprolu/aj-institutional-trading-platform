import type { OHLCV, IndicatorOptions, IndicatorResult } from './types';

const NAN = Number.NaN;
function period(p: number): number { if (!Number.isInteger(p) || p < 1) throw new RangeError(`period must be a positive integer; got ${p}`); return p; }
function assertLengths(data: OHLCV): number {
  const n = data.close.length; if (!n) throw new RangeError('close cannot be empty');
  for (const [k, v] of Object.entries(data)) if (v && v.length !== n) throw new RangeError(`${k} length ${v.length} does not match close length ${n}`);
  return n;
}
function requireSeries(data: OHLCV, key: 'open' | 'high' | 'low' | 'close' | 'volume'): readonly number[] {
  const v = data[key]; if (!v) throw new Error(`${key} series is required for this indicator`); return v;
}
export function smaSeries(x: readonly number[], p = 14): number[] {
  period(p); const out = Array(x.length).fill(NAN); let sum = 0;
  for (let i = 0; i < x.length; i++) { sum += x[i]; if (i >= p) sum -= x[i - p]; if (i >= p - 1) out[i] = sum / p; } return out;
}
export function emaSeries(x: readonly number[], p = 14): number[] {
  period(p); const out = Array(x.length).fill(NAN); if (x.length < p) return out;
  // Start at the first complete contiguous finite window. This also allows EMA-of-EMA
  // indicators to preserve their warm-up periods instead of injecting zeroes.
  let start = -1;
  for (let i = p - 1; i < x.length; i++) { let ok = true; for (let j = i - p + 1; j <= i; j++) if (!Number.isFinite(x[j])) { ok = false; break; } if (ok) { start = i - p + 1; break; } }
  if (start < 0) return out;
  let seed = 0; for (let i = start; i < start + p; i++) seed += x[i]; let prev = seed / p; out[start + p - 1] = prev; const a = 2 / (p + 1);
  for (let i = start + p; i < x.length; i++) {
    if (!Number.isFinite(x[i])) { prev = NAN; continue; } if (!Number.isFinite(prev)) { // restart after a gap using a fresh complete window
      let ok = i - p + 1 >= 0; let ss = 0; for (let j = i - p + 1; j <= i; j++) { if (j < 0 || !Number.isFinite(x[j])) ok = false; else ss += x[j]; }
      if (ok) { prev = ss / p; out[i] = prev; } continue;
    } prev = (x[i] - prev) * a + prev; out[i] = prev;
  } return out;
}
export function wmaSeries(x: readonly number[], p = 14): number[] {
  period(p); const out = Array(x.length).fill(NAN); const den = p * (p + 1) / 2;
  for (let i = p - 1; i < x.length; i++) { let s = 0; for (let j = 0; j < p; j++) s += x[i - p + 1 + j] * (j + 1); out[i] = s / den; } return out;
}
function map2(a: number[], b: number[], fn: (x: number, y: number) => number): number[] { return a.map((x, i) => Number.isFinite(x) && Number.isFinite(b[i]) ? fn(x, b[i]) : NAN); }
export function SMA(data: OHLCV, o: IndicatorOptions = {}): IndicatorResult { assertLengths(data); return smaSeries(data.close, o.period ?? 14); }
export function EMA(data: OHLCV, o: IndicatorOptions = {}): IndicatorResult { assertLengths(data); return emaSeries(data.close, o.period ?? 14); }
export function WMA(data: OHLCV, o: IndicatorOptions = {}): IndicatorResult { assertLengths(data); return wmaSeries(data.close, o.period ?? 14); }
export function DEMA(data: OHLCV, o: IndicatorOptions = {}): IndicatorResult { assertLengths(data); const p = o.period ?? 14, e = emaSeries(data.close, p), e2 = emaSeries(e, p); return e.map((v, i) => Number.isFinite(v) && Number.isFinite(e2[i]) ? 2 * v - e2[i] : NAN); }
export function TEMA(data: OHLCV, o: IndicatorOptions = {}): IndicatorResult { assertLengths(data); const p = o.period ?? 14, e = emaSeries(data.close, p), e2 = emaSeries(e, p), e3 = emaSeries(e2, p); return e.map((v, i) => Number.isFinite(v) && Number.isFinite(e2[i]) && Number.isFinite(e3[i]) ? 3 * v - 3 * e2[i] + e3[i] : NAN); }
export function RSI(data: OHLCV, o: IndicatorOptions = {}): IndicatorResult {
  assertLengths(data); const x = data.close, p = period(o.period ?? 14), out = Array(x.length).fill(NAN); if (x.length <= p) return out;
  let gain = 0, loss = 0; for (let i = 1; i <= p; i++) { const d = x[i] - x[i - 1]; gain += Math.max(d, 0); loss += Math.max(-d, 0); } gain /= p; loss /= p;
  out[p] = loss === 0 ? 100 : 100 - 100 / (1 + gain / loss);
  for (let i = p + 1; i < x.length; i++) { const d = x[i] - x[i - 1]; gain = (gain * (p - 1) + Math.max(d, 0)) / p; loss = (loss * (p - 1) + Math.max(-d, 0)) / p; out[i] = loss === 0 ? 100 : 100 - 100 / (1 + gain / loss); } return out;
}
export function MACD(data: OHLCV, o: IndicatorOptions = {}): IndicatorResult {
  assertLengths(data); const fast = emaSeries(data.close, o.fastPeriod ?? 12), slow = emaSeries(data.close, o.slowPeriod ?? 26), line = map2(fast, slow, (a, b) => a - b);
  const signal = emaSeries(line, o.signalPeriod ?? 9);
  return { macd: line, signal, histogram: map2(line, signal, (a, b) => a - b) };
}
function trueRange(data: OHLCV): number[] { const h = requireSeries(data, 'high'), l = requireSeries(data, 'low'), c = data.close; return c.map((_, i) => i === 0 ? h[i] - l[i] : Math.max(h[i] - l[i], Math.abs(h[i] - c[i - 1]), Math.abs(l[i] - c[i - 1]))); }
export function ATR(data: OHLCV, o: IndicatorOptions = {}): IndicatorResult { assertLengths(data); const tr = trueRange(data), p = period(o.period ?? 14), out = Array(tr.length).fill(NAN); if (tr.length < p) return out; let v = tr.slice(0, p).reduce((a, b) => a + b, 0) / p; out[p - 1] = v; for (let i = p; i < tr.length; i++) { v = (v * (p - 1) + tr[i]) / p; out[i] = v; } return out; }
export function NATR(data: OHLCV, o: IndicatorOptions = {}): IndicatorResult { const a = ATR(data, o); return (a as number[]).map((v, i) => Number.isFinite(v) && data.close[i] !== 0 ? 100 * v / data.close[i] : NAN); }
export function BollingerBands(data: OHLCV, o: IndicatorOptions = {}): IndicatorResult { assertLengths(data); const p = period(o.period ?? 20), m = smaSeries(data.close, p), k = o.multiplier ?? 2, upper = Array(m.length).fill(NAN), lower = Array(m.length).fill(NAN); for (let i = p - 1; i < data.close.length; i++) { let ss = 0; for (let j = i - p + 1; j <= i; j++)ss += (data.close[j] - m[i]) ** 2; const sd = Math.sqrt(ss / p); upper[i] = m[i] + k * sd; lower[i] = m[i] - k * sd; } return { upper, middle: m, lower }; }
export function Stochastic(data: OHLCV, o: IndicatorOptions = {}): IndicatorResult { assertLengths(data); const h = requireSeries(data, 'high'), l = requireSeries(data, 'low'), p = period(o.kPeriod ?? 14), d = period(o.dPeriod ?? 3), k = Array(h.length).fill(NAN); for (let i = p - 1; i < h.length; i++) { const hh = Math.max(...h.slice(i - p + 1, i + 1)), ll = Math.min(...l.slice(i - p + 1, i + 1)); k[i] = hh === ll ? 0 : 100 * (data.close[i] - ll) / (hh - ll); } return { k, d: smaSeries(k.map(v => Number.isFinite(v) ? v : 0), d).map((v, i) => i < p + d - 2 ? NAN : v) }; }
export function WilliamsR(data: OHLCV, o: IndicatorOptions = {}): IndicatorResult { const h = requireSeries(data, 'high'), l = requireSeries(data, 'low'), p = period(o.period ?? 14); return h.map((_, i) => { if (i < p - 1) return NAN; const hh = Math.max(...h.slice(i - p + 1, i + 1)), ll = Math.min(...l.slice(i - p + 1, i + 1)); return hh === ll ? 0 : -100 * (hh - data.close[i]) / (hh - ll); }); }
export function CCI(data: OHLCV, o: IndicatorOptions = {}): IndicatorResult { const h = requireSeries(data, 'high'), l = requireSeries(data, 'low'), p = period(o.period ?? 20), tp = h.map((v, i) => (v + l[i] + data.close[i]) / 3), m = smaSeries(tp, p), out = Array(tp.length).fill(NAN); for (let i = p - 1; i < tp.length; i++) { let dev = 0; for (let j = i - p + 1; j <= i; j++)dev += Math.abs(tp[j] - m[i]); dev /= p; out[i] = dev === 0 ? 0 : (tp[i] - m[i]) / (0.015 * dev); } return out; }
export function BOP(data: OHLCV): IndicatorResult { const o = requireSeries(data, 'open'); return o.map((v, i) => { const den = requireSeries(data, 'high')[i] - requireSeries(data, 'low')[i]; return den === 0 ? 0 : (data.close[i] - v) / den; }); }
export function ROC(data: OHLCV, o: IndicatorOptions = {}): IndicatorResult { const p = period(o.period ?? 10), x = data.close; return x.map((v, i) => i < p || x[i - p] === 0 ? NAN : 100 * (v - x[i - p]) / x[i - p]); }
export function MOM(data: OHLCV, o: IndicatorOptions = {}): IndicatorResult { const p = period(o.period ?? 10), x = data.close; return x.map((v, i) => i < p ? NAN : v - x[i - p]); }
export function CMO(data: OHLCV, o: IndicatorOptions = {}): IndicatorResult { const x = data.close, p = period(o.period ?? 14), out = Array(x.length).fill(NAN); for (let i = p; i < x.length; i++) { let up = 0, dn = 0; for (let j = i - p + 1; j <= i; j++) { const d = x[j] - x[j - 1]; up += Math.max(d, 0); dn += Math.max(-d, 0); } out[i] = up + dn === 0 ? 0 : 100 * (up - dn) / (up + dn); } return out; }
export function TRIX(data: OHLCV, o: IndicatorOptions = {}): IndicatorResult { const p = period(o.period ?? 18), e1 = emaSeries(data.close, p), e2 = emaSeries(e1, p), e3 = emaSeries(e2, p); return e3.map((v, i) => i === 0 || !Number.isFinite(v) || !Number.isFinite(e3[i - 1]) || e3[i - 1] === 0 ? NAN : 100 * (v - e3[i - 1]) / e3[i - 1]); }
export function OBV(data: OHLCV): IndicatorResult { const c = data.close, v = requireSeries(data, 'volume'), out = Array(c.length).fill(0); for (let i = 1; i < c.length; i++)out[i] = out[i - 1] + (c[i] > c[i - 1] ? v[i] : c[i] < c[i - 1] ? -v[i] : 0); return out; }
export function VWAP(data: OHLCV): IndicatorResult { const h = requireSeries(data, 'high'), l = requireSeries(data, 'low'), v = requireSeries(data, 'volume'), pv = 0; let cumPV = pv, cumV = 0; return data.close.map((c, i) => { cumPV += ((h[i] + l[i] + c) / 3) * v[i]; cumV += v[i]; return cumV === 0 ? NAN : cumPV / cumV; }); }
export function ADL(data: OHLCV): IndicatorResult { const h = requireSeries(data, 'high'), l = requireSeries(data, 'low'), v = requireSeries(data, 'volume'); let total = 0; return data.close.map((c, i) => { const den = h[i] - l[i]; total += (den === 0 ? 0 : ((c - l[i]) - (h[i] - c)) / den) * v[i]; return total; }); }
export function CMF(data: OHLCV, o: IndicatorOptions = {}): IndicatorResult { const h = requireSeries(data, 'high'), l = requireSeries(data, 'low'), v = requireSeries(data, 'volume'), p = period(o.period ?? 20), mf = data.close.map((c, i) => { const den = h[i] - l[i]; return den === 0 ? 0 : ((c - l[i]) - (h[i] - c)) / den * v[i]; }), out = Array(mf.length).fill(NAN); for (let i = p - 1; i < mf.length; i++) { const vs = v.slice(i - p + 1, i + 1).reduce((a, b) => a + b, 0); out[i] = vs === 0 ? 0 : mf.slice(i - p + 1, i + 1).reduce((a, b) => a + b, 0) / vs; } return out; }
export function MFI(data: OHLCV, o: IndicatorOptions = {}): IndicatorResult { const h = requireSeries(data, 'high'), l = requireSeries(data, 'low'), v = requireSeries(data, 'volume'), p = period(o.period ?? 14), tp = data.close.map((c, i) => (h[i] + l[i] + c) / 3), pos = Array(tp.length).fill(0), neg = Array(tp.length).fill(0); for (let i = 1; i < tp.length; i++) { const flow = tp[i] * v[i]; if (tp[i] > tp[i - 1]) pos[i] = flow; else if (tp[i] < tp[i - 1]) neg[i] = flow; } const out = Array(tp.length).fill(NAN); for (let i = p; i < tp.length; i++) { const a = pos.slice(i - p + 1, i + 1).reduce((x, y) => x + y, 0), b = neg.slice(i - p + 1, i + 1).reduce((x, y) => x + y, 0); out[i] = b === 0 ? 100 : 100 - 100 / (1 + a / b); } return out; }
export function Keltner(data: OHLCV, o: IndicatorOptions = {}): IndicatorResult { const p = period(o.period ?? 20), mid = emaSeries(data.close, p), a = ATR(data, { period: o.period ?? 10 }) as number[], k = o.multiplier ?? 2; return { upper: mid.map((v, i) => Number.isFinite(v) && Number.isFinite(a[i]) ? v + k * a[i] : NAN), middle: mid, lower: mid.map((v, i) => Number.isFinite(v) && Number.isFinite(a[i]) ? v - k * a[i] : NAN) }; }
export function Donchian(data: OHLCV, o: IndicatorOptions = {}): IndicatorResult { const h = requireSeries(data, 'high'), l = requireSeries(data, 'low'), p = period(o.period ?? 20), upper = Array(h.length).fill(NAN), lower = Array(h.length).fill(NAN); for (let i = p - 1; i < h.length; i++) { upper[i] = Math.max(...h.slice(i - p + 1, i + 1)); lower[i] = Math.min(...l.slice(i - p + 1, i + 1)); } return { upper, middle: map2(upper, lower, (a, b) => (a + b) / 2), lower }; }
export const INDICATORS: Record<string, (data: OHLCV, options?: IndicatorOptions) => IndicatorResult> = { SMA, EMA, WMA, DEMA, TEMA, RSI, MACD, ATR, NATR, BollingerBands, Stochastic, WilliamsR, CCI, BOP, ROC, MOM, CMO, TRIX, OBV, VWAP, ADL, CMF, MFI, Keltner, Donchian };
export function calculateIndicator(name: string, data: OHLCV, options: IndicatorOptions = {}): IndicatorResult { const fn = INDICATORS[name]; if (!fn) throw new Error(`Indicator ${name} is not ported yet. Check openalgo-migration-manifest.csv before using it.`); return fn(data, options); }
