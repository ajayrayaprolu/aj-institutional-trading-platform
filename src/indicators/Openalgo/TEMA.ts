import { ema, type Series } from "./_helpers";
export function TEMA(x: Series, period = 14): number[] { const a = ema(x, period), b = ema(a.map(v => Number.isFinite(v) ? v : 0), period), c = ema(b.map(v => Number.isFinite(v) ? v : 0), period); return x.map((_, i) => i < 3 * (period - 1) ? Number.NaN : 3 * a[i] - 3 * b[i] + c[i]); } export default TEMA;
