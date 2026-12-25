// File : server/brokerexecution/brokers/DhanExecutionAdapter.js
// AJ_BROKER_ORCHESTRATOR:dhan  (generated from scripts/broker-orchestrator/templates/brokerexecution/ExecutionAdapter.js)
//
// Dhan REST v2 (https://api.dhan.co/v2): GET /orders, /trades, /positions, POST /orders, PUT|DELETE /orders/{id}.
// IMPORTANT (SEBI rule enforced by Dhan): order place/modify/cancel only work from the user's whitelisted STATIC IP.
// Reads work from any IP once the access token is valid. Auth: header `access-token`.
import { getAccessToken as getDhanAccessToken, getClientId as getDhanClientId } from "../../dhan/token.js";
import { BrokerExecutionAdapter, BrokerAdapterError } from "../adapter-contract.js";
import { canonicalExchange, providerExchange } from "../dhanOrderMapping.js";

const BASE_URL = "https://api.dhan.co/v2";

function num(...values) {
  for (const value of values) {
    if (value === null || value === undefined || value === "") continue;
    const n = Number(String(value).replace(/,/g, ""));
    if (Number.isFinite(n)) return n;
  }
  return null;
}
function str(...values) {
  const value = values.find((v) => v !== undefined && v !== null && v !== "");
  return value === undefined ? "" : String(value).trim();
}
function timestamp(...values) {
  const raw = values.find((v) => v !== undefined && v !== null && v !== "" && v !== "NA");
  if (raw === undefined) return null;
  // Dhan timestamps are IST wall-clock strings: "2026-12-08 10:15:02"
  const text = String(raw).trim();
  const date = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(\.\d+)?$/.test(text) ? new Date(`${text.replace(" ", "T")}+05:30`) : new Date(text);
  return Number.isNaN(date.getTime()) ? text : date.toISOString();
}
function unwrapList(payload, resource) {
  if (Array.isArray(payload)) return payload;
  if (Array.isArray(payload?.data)) return payload.data;
  if (payload && typeof payload === "object" && (payload.errorCode || payload.status === "failure")) { /* AJ_DHAN_UNWRAP_REAL_STATUS_V1 */
    const unwrapStatus = (payload.httpStatus || payload.statusCode) ? Number(payload.httpStatus ?? payload.statusCode) : 502;
    throw new BrokerAdapterError(`Dhan rejected the ${resource} request${payload.errorCode ? ` (${payload.errorCode})` : ""}.`, {
      broker: "dhan", resource, code: String(payload.errorCode ?? "BROKER_API_REJECTED"), httpStatus: unwrapStatus,
    });
  }
  throw new BrokerAdapterError(`Dhan ${resource} response did not contain a list.`, {
    broker: "dhan", resource, code: "MALFORMED_BROKER_RESPONSE", httpStatus: 502,
  });
}
function orderStatus(value, filled, quantity) {
  const s = str(value).toUpperCase();
  if (s === "TRADED") return "FILLED";
  if (s === "PART_TRADED") return filled > 0 && filled < quantity ? "PARTIALLY_FILLED" : "OPEN";
  if (s === "CANCELLED") return filled > 0 ? "CANCELLED" : "CANCELLED";
  if (s === "REJECTED") return "REJECTED";
  if (s === "EXPIRED") return "EXPIRED";
  if (s === "TRIGGERED") return "OPEN";
  if (s === "PENDING" || s === "TRANSIT" || s === "CONFIRM") return "OPEN";
  return "UNKNOWN";
}
function product(value) {
  const p = str(value).toUpperCase();
  if (p === "INTRADAY") return "MIS";
  if (p === "MARGIN") return "NRML";
  return p || "UNKNOWN"; // CNC, MTF, CO, BO pass through
}
function orderType(value) {
  const t = str(value).toUpperCase();
  if (t === "STOP_LOSS") return "SL";
  if (t === "STOP_LOSS_MARKET") return "SL-M";
  return t || "UNKNOWN";
}
function normalizeOrder(row) {
  const quantity = Math.max(0, Math.trunc(num(row.quantity) ?? 0));
  const filledQuantity = Math.max(0, Math.trunc(num(row.filledQty, row.tradedQty) ?? 0));
  const symbol = str(row.tradingSymbol, row.displayName, row.securityId);
  const exchange = canonicalExchange(row.exchangeSegment);
  return {
    broker: "dhan", brokerOrderId: str(row.orderId) || null, symbol,
    brokerSymbol: exchange !== "UNKNOWN" && row.securityId ? `${exchange}_${row.securityId}` : str(row.securityId, symbol),
    exchange, product: product(row.productType), side: str(row.transactionType).toUpperCase(),
    orderType: orderType(row.orderType), quantity, filledQuantity, remainingQuantity: Math.max(0, quantity - filledQuantity),
    averageFillPrice: num(row.averageTradedPrice), limitPrice: num(row.price), triggerPrice: num(row.triggerPrice),
    status: orderStatus(row.orderStatus, filledQuantity, quantity), rawStatus: str(row.orderStatus) || null,
    statusMessage: str(row.omsErrorDescription) || null, orderTime: timestamp(row.createTime, row.updateTime), raw: row,
  };
}
function normalizeTrade(row) {
  const quantity = Math.max(0, Math.trunc(num(row.tradedQuantity, row.quantity) ?? 0));
  const price = num(row.tradedPrice, row.price);
  const symbol = str(row.tradingSymbol, row.customSymbol, row.securityId);
  const fillId = str(row.exchangeTradeId, row.tradeId);
  const exchange = canonicalExchange(row.exchangeSegment);
  return {
    broker: "dhan", tradeKey: fillId || [row.orderId, row.createTime, symbol, quantity, price].join("|"), brokerTradeId: fillId || null,
    brokerOrderId: str(row.orderId) || null, symbol, brokerSymbol: exchange !== "UNKNOWN" && row.securityId ? `${exchange}_${row.securityId}` : symbol,
    exchange, product: product(row.productType), side: str(row.transactionType).toUpperCase() || "UNKNOWN", quantity, price,
    tradeValue: price === null ? null : price * quantity, timestamp: timestamp(row.exchangeTime, row.createTime, row.updateTime),
    segment: str(row.exchangeSegment), raw: row,
  };
}
function normalizePosition(row) {
  const symbol = str(row.tradingSymbol, row.securityId);
  const netQuantity = Math.trunc(num(row.netQty) ?? 0);
  const exchange = canonicalExchange(row.exchangeSegment);
  const averagePrice = num(row.costPrice, netQuantity > 0 ? row.buyAvg : row.sellAvg);
  const unrealized = num(row.unrealizedProfit);
  return {
    broker: "dhan", accountKey: String(row.accountKey ?? "primary"), positionKey: [symbol, exchange, product(row.productType)].join("|"),
    symbol, brokerSymbol: exchange !== "UNKNOWN" && row.securityId ? `${exchange}_${row.securityId}` : symbol, exchange,
    segment: str(row.exchangeSegment).toUpperCase(), product: product(row.productType), netQuantity, averagePrice, ltp: null,
    brokerReportedPnl: unrealized, estimatedOpenPnl: null, pnl: unrealized, pnlSource: unrealized !== null ? "BROKER_REPORTED" : "UNAVAILABLE",
    realizedPnl: num(row.realizedProfit), unrealizedPnl: unrealized, isOpen: netQuantity !== 0, asOf: new Date().toISOString(), raw: row,
  };
}

export class DhanExecutionAdapter extends BrokerExecutionAdapter {
  constructor({ fetchImpl = globalThis.fetch, baseUrl = process.env.DHAN_API_BASE_URL || BASE_URL, tokenProvider = getDhanAccessToken, clientIdProvider = getDhanClientId, scope = null, timeoutMs = 8_000 } = {}) {
    super("dhan", { ordersRead: true, tradesRead: true, positionsRead: true, orderUpdateStream: false, liveSubmit: true, cancel: true, modify: true });
    if (!scope?.userId || !scope?.tenantId) {
      throw new BrokerAdapterError("Dhan adapter requires an authenticated tenant and user scope.", { broker: "dhan", code: "EXECUTION_SCOPE_REQUIRED", httpStatus: 401 });
    }
    this.fetchImpl = fetchImpl;
    this.baseUrl = String(baseUrl).replace(/\/+$/, "");
    this.scope = Object.freeze({ userId: String(scope.userId), tenantId: String(scope.tenantId), accountKey: String(scope.accountKey ?? "primary"), ...(scope.credentialScope ? { credentialScope: scope.credentialScope } : {}) });
    this.tokenProvider = () => tokenProvider(this.scope);
    this.clientIdProvider = clientIdProvider;
    this.timeoutMs = timeoutMs;
  }

  unwrapList(payload, resource) {
    if (Array.isArray(payload)) return payload;
    if (Array.isArray(payload?.data)) return payload.data;
    if (payload && typeof payload === "object" && (payload.errorCode || payload.status === "failure")) {
      const unwrapStatus = (payload.httpStatus || payload.statusCode) ? Number(payload.httpStatus ?? payload.statusCode) : 502;
      throw new BrokerAdapterError(`Dhan rejected the ${resource} request${payload.errorCode ? ` (${payload.errorCode})` : ""}.`, {
        broker: "dhan", resource, code: String(payload.errorCode ?? "BROKER_API_REJECTED"), httpStatus: unwrapStatus,
      });
    }
    throw new BrokerAdapterError(`Dhan ${resource} response did not contain a list.`, {
      broker: "dhan", resource, code: "MALFORMED_BROKER_RESPONSE", httpStatus: 502,
    });
  }

  async request(resource, path, { method = "GET", body = undefined } = {}) {
    let token;
    try { token = await this.tokenProvider(); } catch { token = ""; }
    if (!token || typeof token !== "string") {
      throw new BrokerAdapterError("Dhan access token is unavailable. Re-authenticate the broker.", { broker: "dhan", resource, code: "BROKER_NOT_AUTHENTICATED", httpStatus: 401 });
    }
    const clientId = this.clientIdProvider(this.scope);
    let response;
    try {
      response = await this.fetchImpl(`${this.baseUrl}${path}`, {
        method, headers: { "access-token": token, ...(clientId ? { "client-id": clientId } : {}), Accept: "application/json", "Content-Type": "application/json" },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (cause) {
      const timedOut = cause?.name === "TimeoutError" || cause?.name === "AbortError";
      throw new BrokerAdapterError(timedOut ? `Dhan ${resource} request timed out after ${this.timeoutMs} ms.` : `Unable to reach Dhan ${resource} endpoint.`,
        { broker: "dhan", resource, code: timedOut ? "BROKER_TIMEOUT" : "BROKER_NETWORK_ERROR", httpStatus: 502, cause });
    }
    let payload = null;
    try { payload = await response.json(); } catch { payload = null; }
    if (!response.ok) {
      const code = String(payload?.errorCode ?? `BROKER_HTTP_${response.status}`);
      const unauthorized = response.status === 401 || ["DH-901", "DH-906"].includes(code);
      const ipBlocked = /static ip|ip not whitelisted|DH-905|DH-911/i.test(`${code} ${payload?.errorMessage ?? ""}`);
      throw new BrokerAdapterError(
        unauthorized ? "Dhan rejected the current access token." : ipBlocked ? "Dhan rejected this request: orders must come from the whitelisted static IP." : `Dhan ${resource} request failed with HTTP ${response.status}${payload?.errorMessage ? `: ${String(payload.errorMessage).slice(0, 120)}` : ""}.`,
        { broker: "dhan", resource, code, httpStatus: unauthorized ? 401 : response.status === 429 ? 429 : (resource === "order submission" && response.status >= 400 && response.status < 500) ? response.status : 502 }); /* AJ_BROKER_REJECT_DETAIL_V1 */
    }
    if (payload === null) throw new BrokerAdapterError(`Dhan ${resource} response was not valid JSON.`, { broker: "dhan", resource, code: "BROKER_INVALID_JSON", httpStatus: 502 });
    return payload;
  }

  async getOrders() { return unwrapList(await this.request("orders", "/orders"), "orders").map(normalizeOrder).filter((r) => r.brokerOrderId && r.symbol); }
  async getTrades() { return unwrapList(await this.request("trades", "/trades"), "trades").map(normalizeTrade).filter((r) => r.symbol); }
  async getPositions() {
    return unwrapList(await this.request("positions", "/positions"), "positions").map((row) => normalizePosition({ ...row, accountKey: this.scope.accountKey })).filter((r) => r.symbol);
  }
  async getQuote() {
    throw new BrokerAdapterError("Dhan REST quotes are not enabled here; live prices come from the market feed.", { broker: "dhan", resource: "quote", code: "BROKER_CAPABILITY_UNVERIFIED", httpStatus: 501 });
  }

  async placeOrder(order) {
    const productMap = { CNC: "CNC", MIS: "INTRADAY", NRML: "MARGIN", INTRADAY: "INTRADAY", MARGIN: "MARGIN" };
    const typeMap = { MARKET: "MARKET", LIMIT: "LIMIT", SL: "STOP_LOSS", "SL-M": "STOP_LOSS_MARKET" };
    const symbolSecurityId = String(order.brokerSymbol ?? order.symbol ?? "").replace(/^(?:NSE|BSE|NFO|BFO|MCX)_(\d+)$/i, "$1");
    const instrumentSecurityId = String(order.instrumentId ?? "").trim(); /* AJ_BROKER_REJECT_DETAIL_V1: numeric instrumentId when the symbol is a text name */
    const securityId = /^\d+$/.test(symbolSecurityId) ? symbolSecurityId : /^\d+$/.test(instrumentSecurityId) ? instrumentSecurityId : symbolSecurityId;
    const body = {
      dhanClientId: this.clientIdProvider(this.scope), correlationId: String(order.clientRequestId ?? "").slice(0, 30) || undefined,
      transactionType: String(order.side ?? "").toUpperCase(), exchangeSegment: providerExchange(order.exchange),
      productType: productMap[String(order.product ?? "").toUpperCase()], orderType: typeMap[String(order.orderType ?? "").toUpperCase()],
      validity: String(order.validity ?? "DAY").toUpperCase() === "IOC" ? "IOC" : "DAY", securityId, quantity: Number(order.quantity),
      price: Number(order.limitPrice ?? 0), triggerPrice: Number(order.triggerPrice ?? 0), disclosedQuantity: 0, afterMarketOrder: false,
    };
    const needsPrice = body.orderType === "LIMIT" || body.orderType === "STOP_LOSS";
    const needsTrigger = body.orderType === "STOP_LOSS" || body.orderType === "STOP_LOSS_MARKET";
    if (!body.dhanClientId || !body.productType || !body.orderType || !/^\d+$/.test(securityId) || !(body.quantity > 0) || !["BUY", "SELL"].includes(body.transactionType)
      || (needsPrice && !(body.price > 0)) || (needsTrigger && !(body.triggerPrice > 0))) {
      throw new BrokerAdapterError("Order fields cannot be mapped to the verified Dhan order schema.", { broker: "dhan", resource: "orders", code: "INVALID_DHAN_ORDER_MAPPING", httpStatus: 400 });
    }
    const raw = await this.request("order submission", "/orders", { method: "POST", body });
    const id = raw?.orderId ?? raw?.data?.orderId;
    if (!id) throw new BrokerAdapterError("Dhan response did not include an order ID. Reconcile the order book before retrying.", { broker: "dhan", resource: "orders", code: "BROKER_ACK_MISSING_ORDER_ID", httpStatus: 502 });
    return { brokerOrderId: String(id), orderId: String(id), status: "OPEN", rawStatus: raw?.orderStatus ?? null, raw };
  }

  async cancelOrder(orderId) { /* AJ_DHAN_CANCEL_REJECT_CHECK_V1 */
    const raw = await this.request("order cancellation", `/orders/${encodeURIComponent(String(orderId))}`, { method: "DELETE" });
    if (raw && typeof raw === "object" && (raw.errorCode || raw.status === "failure" || raw.status === "rejected")) {
      throw new BrokerAdapterError(`Dhan rejected order cancellation${raw.errorCode ? ` (${raw.errorCode})` : ""}.`, {
        broker: "dhan", resource: "order cancellation", code: String(raw.errorCode ?? "BROKER_CANCEL_REJECTED"), httpStatus: (raw.httpStatus || raw.statusCode) ? Number(raw.httpStatus ?? raw.statusCode) : 502,
      });
    }
    return { brokerOrderId: String(orderId), status: "CANCEL_PENDING", raw };
  }

  async modifyOrder(orderId, changes = {}) {
    const typeMap = { MARKET: "MARKET", LIMIT: "LIMIT", SL: "STOP_LOSS", "SL-M": "STOP_LOSS_MARKET" };
    const body = { dhanClientId: this.clientIdProvider(this.scope), orderId: String(orderId), orderType: typeMap[String(changes.orderType ?? "LIMIT").toUpperCase()] ?? "LIMIT", legName: "NA", validity: "DAY", disclosedQuantity: 0 };
    if (changes.quantity !== undefined) body.quantity = Number(changes.quantity);
    if (changes.limitPrice !== undefined) body.price = Number(changes.limitPrice);
    if (changes.triggerPrice !== undefined) body.triggerPrice = Number(changes.triggerPrice);
    if (!(body.quantity > 0) || (body.orderType === "LIMIT" && !(body.price > 0))) {
      throw new BrokerAdapterError("Dhan modification requires a positive quantity and limit price.", { broker: "dhan", resource: "order", code: "INVALID_DHAN_MODIFY", httpStatus: 400 });
    }
    const raw = await this.request("order modification", `/orders/${encodeURIComponent(String(orderId))}`, { method: "PUT", body });
    return { brokerOrderId: String(orderId), status: "MODIFY_PENDING", raw };
  }
}
export default DhanExecutionAdapter;
