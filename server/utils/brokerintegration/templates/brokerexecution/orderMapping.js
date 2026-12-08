// File : server/brokerexecution/__id__OrderMapping.js
// AJ_BROKER_ORCHESTRATOR:__id__  (generated from scripts/broker-orchestrator/templates/brokerexecution/orderMapping.js)
// Platform exchange <-> Dhan exchangeSegment, per https://docs.dhanhq.co/markdown/api/v2/orders/place-order.md
const SEGMENT_BY_EXCHANGE = { NSE: "NSE_EQ", BSE: "BSE_EQ", NFO: "NSE_FNO", BFO: "BSE_FNO", MCX: "MCX_COMM" };
const EXCHANGE_BY_SEGMENT = Object.fromEntries(Object.entries(SEGMENT_BY_EXCHANGE).map(([k, v]) => [v, k]));

export function providerExchange(exchange) {
  const ex = String(exchange ?? "").trim().toUpperCase();
  const segment = SEGMENT_BY_EXCHANGE[ex];
  if (!segment) {
    throw Object.assign(new Error("__label__ does not support this exchange in the execution adapter."), {
      broker: "__id__", resource: "orders", code: "__UPPER___EXCHANGE_UNSUPPORTED", httpStatus: 400,
    });
  }
  return segment;
}

export function canonicalExchange(segment) {
  return EXCHANGE_BY_SEGMENT[String(segment ?? "").trim().toUpperCase()] ?? "UNKNOWN";
}
