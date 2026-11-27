// File : server/fyers/tickNormalizer.js
// FYERS SymbolUpdate normalization shared by worker-backed sockets.
export function normalizeFyersTick(message) {
  if (!message || typeof message !== "object" || Array.isArray(message)) return null;
  const symbol = String(message.symbol ?? "").trim();
  if (!symbol) return null;
  const ltp = toNumber(message.ltp);
  if (ltp === null) return null;
  const timestamp = toNumber(message.last_traded_time);
  return {
    symbol,
    providerSymbol: symbol,
    exchange: extractExchange(symbol),
    tradable: true,
    ltp,
    lastPrice: ltp,
    open: toNumber(message.open_price),
    high: toNumber(message.high_price),
    low: toNumber(message.low_price),
    close: toNumber(message.prev_close_price),
    volume: toNumber(message.vol_traded_today) ?? 0,
    averagePrice: toNumber(message.avg_trade_price) ?? 0,
    bid: toNumber(message.bid_price),
    ask: toNumber(message.ask_price),
    bidQuantity: toNumber(message.bid_size) ?? 0,
    askQuantity: toNumber(message.ask_size) ?? 0,
    lastQuantity: toNumber(message.last_traded_qty) ?? 0,
    totalBuyQuantity: toNumber(message.tot_buy_qty) ?? 0,
    totalSellQuantity: toNumber(message.tot_sell_qty) ?? 0,
    timestamp: normalizeTimestamp(timestamp),
    feedSource: "fyers",
    provider: "fyers",
    raw: message
  };
}
function extractExchange(symbol) {
  const value = String(symbol ?? "").trim();
  return value ? (value.split(":")[0] ?? "") : "";
}
function toNumber(value) {
  if (value === undefined || value === null || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}
function normalizeTimestamp(value) {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return Date.now();
  const timestamp = Number(value);
  return timestamp < 100000000000 ? timestamp * 1000 : timestamp;
}
