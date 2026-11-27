// File : server/strategyBots/indicators.js
'use strict';
// Pure indicator helpers. All arrays are aligned to the candle array.
const avg = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0);
const ema = (v, p) => { const k = 2 / (p + 1); let e; return v.map((x, i) => { e = i ? x * k + e * (1 - k) : x; return i < p - 1 ? NaN : e; }); };
const rsi = (c, p = 14) => {
  const out = Array(c.length).fill(NaN); let g = 0, l = 0;
  for (let i = 1; i < c.length; i++) {
    const d = c[i] - c[i - 1], up = Math.max(d, 0), dn = Math.max(-d, 0);
    if (i <= p) { g += up; l += dn; if (i === p) { g /= p; l /= p; out[i] = l === 0 ? 100 : 100 - 100 / (1 + g / l); } }
    else { g = (g * (p - 1) + up) / p; l = (l * (p - 1) + dn) / p; out[i] = l === 0 ? 100 : 100 - 100 / (1 + g / l); }
  }
  return out;
};
// highest/lowest of the n values BEFORE index `end` (excludes the current bar)
const highest = (v, n, end) => Math.max(...v.slice(Math.max(0, end - n), end));
const lowest = (v, n, end) => Math.min(...v.slice(Math.max(0, end - n), end));
const crossUp = (a, b, i) => i > 0 && a[i - 1] <= b[i - 1] && a[i] > b[i];
const crossDn = (a, b, i) => i > 0 && a[i - 1] >= b[i - 1] && a[i] < b[i];
export { avg, ema, rsi, highest, lowest, crossUp, crossDn };
