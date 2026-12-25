import { nan, type Series } from "./_helpers";
export function CMO(x: Series, period = 14): number[] { const o = nan(x.length); for (let i = period; i < x.length; i++) { let up = 0, dn = 0; for (let j = i - period + 1; j <= i; j++) { const d = x[j] - x[j - 1]; if (d > 0) up += d; else dn -= d; } o[i] = up + dn === 0 ? 0 : 100 * (up - dn) / (up + dn); } return o; } export default CMO;
