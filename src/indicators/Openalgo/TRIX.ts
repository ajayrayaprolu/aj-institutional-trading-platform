import { ema, type Series } from "./_helpers";
export function TRIX(x: Series, period = 15): number[] { const clean = (a: number[]) => a.map(v => Number.isFinite(v) ? v : 0), a = ema(x, period), b = ema(clean(a), period), c = ema(clean(b), period); return c.map((v, i) => i === 0 || i < 3 * (period - 1) || c[i - 1] === 0 ? Number.NaN : 100 * (v / c[i - 1] - 1)); } export default TRIX;
