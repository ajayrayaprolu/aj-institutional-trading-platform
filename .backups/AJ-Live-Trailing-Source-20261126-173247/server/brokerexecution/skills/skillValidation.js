// File : server/brokerexecution/skills/skillValidation.js
export function finitePositive(value, label) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) throw Object.assign(new Error(`${label} must be a positive finite number`), { httpStatus: 400, code: 'INVALID_INPUT' });
  return n;
}
export function normalizeSymbol(value) {
  const s = String(value || '').trim().toUpperCase();
  if (!/^[A-Z0-9&._-]{1,32}$/.test(s)) throw Object.assign(new Error('A valid exchange symbol is required'), { httpStatus: 400, code: 'INVALID_SYMBOL' });
  return s;
}
export function validateBars(value) {
  if (!Array.isArray(value) || value.length < 3 || value.length > 2000) throw Object.assign(new Error('At least 3 and at most 2000 verified historical bars are required'), { httpStatus: 422, code: 'BARS_REQUIRED' });
  for (const [i, b] of value.entries()) {
    if (typeof b?.date !== 'string' || !Number.isFinite(Date.parse(b.date))) throw Object.assign(new Error(`Invalid or missing candle date at index ${i}`), { httpStatus: 422, code: 'INVALID_MARKET_DATA' });
    const vals = ['open', 'high', 'low', 'close', 'volume'].map(k => Number(b?.[k]));
    if (vals.some(n => !Number.isFinite(n)) || vals[0] <= 0 || vals[1] < Math.max(vals[0], vals[2], vals[3]) || vals[2] > Math.min(vals[0], vals[1], vals[3]) || vals[4] < 0) throw Object.assign(new Error(`Invalid OHLCV bar at index ${i}`), { httpStatus: 422, code: 'INVALID_MARKET_DATA' });
  }
  return value;
}
export function assertBuyOnlyOrders(doc) {
  const orders = Array.isArray(doc) ? doc : doc?.orders;
  if (!Array.isArray(orders) || !orders.length) throw Object.assign(new Error('Budget skill produced no proposed orders'), { httpStatus: 422, code: 'NO_ORDERS' });
  for (const o of orders) if (String(o?.side || o?.transaction_type || '').toLowerCase() !== 'buy') throw Object.assign(new Error('Only BUY proposals are permitted'), { httpStatus: 422, code: 'NON_BUY_ORDER_BLOCKED' });
  return orders;
}
export function assertRiskPass(doc) {
  if (!doc || doc.block === true || String(doc.verdict || '').toUpperCase() === 'BLOCK') throw Object.assign(new Error('Risk skill blocked this proposal'), { httpStatus: 422, code: 'RISK_BLOCKED' });
  return doc;
}
