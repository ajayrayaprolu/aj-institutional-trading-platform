import { getScopedSession } from "../../aliceblue/token.js";
import { BrokerExecutionAdapter, BrokerAdapterError } from "../adapter-contract.js";

const first = (...values) => values.find((v) => v !== undefined && v !== null && v !== "");
const num = (...values) => { for (const v of values) { if (v === null || v === undefined || v === "") continue; const n = Number(String(v).replace(/,/g, "")); if (Number.isFinite(n)) return n; } return null; };
const arr = (payload, resource) => {
  if (Array.isArray(payload)) return payload;
  for (const key of [resource, "data", "result", "values", "records"]) {
    const v = payload?.[key]; if (Array.isArray(v)) return v;
    if (v && typeof v === "object") for (const nested of [resource, "data", "result", "values", "records"]) if (Array.isArray(v[nested])) return v[nested];
  }
  if (payload?.stat === "Ok" && payload?.data && Array.isArray(payload.data)) return payload.data;
  if (String(payload?.status ?? "").toLowerCase() === "ok" && (payload.result === null || payload.result === undefined || payload.result === "")) return [];
  if ((payload?.result === null || payload?.result === undefined) && /no\s+(orders|trades|positions)\s+found/i.test(String(payload?.message ?? ""))) return [];
  if (String(payload?.status ?? "").toLowerCase() === "ok" && payload.result === null && /no\s+(orders|trades|positions)\s+found/i.test(String(payload?.message ?? ""))) return [];
  throw new BrokerAdapterError(`AliceBlue ${resource} response did not contain a record list.`, { broker: "aliceblue", resource, code: "BROKER_PAYLOAD_ERROR", httpStatus: 502 });
};
const side = (v) => { const s = String(v ?? "").toUpperCase(); return s.includes("SELL") || s === "S" ? "SELL" : s.includes("BUY") || s === "B" ? "BUY" : "UNKNOWN"; };
const status = (v, filled, qty) => { const s = String(v ?? "").toUpperCase().replaceAll("_", " "); if (/COMPLETE|TRADED|FILLED/.test(s)) return "FILLED"; if (/CANCEL/.test(s)) return "CANCELLED"; if (/REJECT|ERROR/.test(s)) return "REJECTED"; if (/TRIGGER/.test(s)) return "TRIGGER_PENDING"; if (/PARTIAL/.test(s)) return "PARTIALLY_FILLED"; if (/OPEN|PENDING|TRANSIT/.test(s)) return "OPEN"; return filled > 0 && filled < qty ? "PARTIALLY_FILLED" : "UNKNOWN"; };
export class AliceBlueExecutionAdapter extends BrokerExecutionAdapter {
  constructor({ fetchImpl = globalThis.fetch, scope, baseUrl = "https://a3.aliceblueonline.com/open-api/od/v1" } = {}) {
    super("aliceblue", { ordersRead: true, tradesRead: true, positionsRead: true, orderUpdateStream: false, liveSubmit: true, cancel: true, modify: true });
    if (!scope?.userId || !scope?.tenantId) throw new BrokerAdapterError("AliceBlue requires authenticated tenant/user scope.", { broker: "aliceblue", code: "EXECUTION_SCOPE_REQUIRED", httpStatus: 401 });
    this.scope = { ...scope, accountKey: String(scope.accountKey || "primary") }; this.fetchImpl = fetchImpl; this.baseUrl = baseUrl.replace(/\/+$/, "");
  }
  async request(resource, path, { method = "GET", body = undefined } = {}) {
    const session = getScopedSession(this.scope); const token = String(session?.userSession || session?.sessionToken || session?.accessToken || "").trim();
    if (!token) throw new BrokerAdapterError("AliceBlue session is missing for this user/account. Reconnect AliceBlue in Broker Configurations.", { broker: "aliceblue", resource, code: "BROKER_NOT_AUTHENTICATED", httpStatus: 401 });
    let response; try {
      response = await this.fetchImpl(`${String(path).startsWith("http") ? "" : this.baseUrl}${path}`, {
        method,
        headers: { Accept: "application/json", "Content-Type": "application/json", Authorization: `Bearer ${token}`, "X-Authorization": token },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: AbortSignal.timeout(7500)
      });
    }
    catch (cause) { throw new BrokerAdapterError(`AliceBlue ${resource} endpoint could not be reached.`, { broker: "aliceblue", resource, code: "BROKER_NETWORK_ERROR", httpStatus: 502, cause }); }
    if (!response.ok) {
      /* for order submission keep the real 4xx status and the broker's own message */
      let brokerMessage = "";
      if (resource === "order submission") {
        try { const raw = await response.text(); try { const parsed = JSON.parse(raw); brokerMessage = String(parsed?.message ?? parsed?.emsg ?? parsed?.error ?? parsed?.errorMessage ?? "").trim(); } catch { brokerMessage = String(raw ?? "").replace(/<[^>]*>/g, " ").trim(); } } catch { /* body unreadable */ }
        brokerMessage = brokerMessage.replace(/\s+/g, " ").slice(0, 240);
      }
      const authFailed = response.status === 401 || response.status === 403;
      const definiteClientError = resource === "order submission" && response.status >= 400 && response.status < 500;
      throw new BrokerAdapterError(brokerMessage && !authFailed ? brokerMessage : `AliceBlue ${resource} request failed with HTTP ${response.status}. Verify this account's session and API permissions.${brokerMessage ? ` Broker said: ${brokerMessage}` : ""}`, { broker: "aliceblue", resource, code: authFailed ? "BROKER_NOT_AUTHENTICATED" : `BROKER_HTTP_${response.status}`, httpStatus: authFailed ? 401 : definiteClientError ? response.status : 502 });
    }
    const payload = await response.json().catch(() => null);
    if (!payload || payload.stat === "Not_Ok" || payload.status === "error" || payload.success === false) throw new BrokerAdapterError(`AliceBlue rejected the ${resource} request${payload?.message || payload?.emsg ? `: ${String(payload.message || payload.emsg).replace(/\s+/g, " ").slice(0, 200)}` : ""}.`, { broker: "aliceblue", resource, code: "BROKER_REPORTED_ERROR", httpStatus: payload && resource === "order submission" ? 422 : 502 });
    return payload;
  }
  _ack(resource, raw, orderIdHint = null) {
    const status = String(raw?.status ?? raw?.stat ?? "").toLowerCase();
    if (!raw || raw.success === false || status === "error" || status === "not_ok" || status === "not ok" || status === "failed") {
      const ackStatus = (raw && typeof raw === "object" && (raw.httpStatus || raw.statusCode)) ? Number(raw.httpStatus ?? raw.statusCode) : 422;
      throw new BrokerAdapterError(`AliceBlue rejected ${resource}.`, { broker: "aliceblue", resource, code: String(raw?.errorCode ?? raw?.code ?? "BROKER_API_REJECTED"), httpStatus: ackStatus });
    }
    const rows = Array.isArray(raw?.result) ? raw.result : (raw?.result && typeof raw.result === "object" ? [raw.result] : []);
    const id = first(rows[0]?.brokerOrderId, rows[0]?.orderId, raw?.brokerOrderId, raw?.orderId, orderIdHint);
    if (!id) throw new BrokerAdapterError(`AliceBlue ${resource} response did not include a broker order ID.`, { broker: "aliceblue", resource, code: "BROKER_ACK_MISSING_ORDER_ID", httpStatus: 502 });
    return { brokerOrderId: String(id), orderId: String(id), status: resource === "order submission" ? "OPEN" : resource === "order cancellation" ? "CANCEL_PENDING" : "MODIFY_PENDING", rawStatus: status || null, raw };
  }
  async placeOrder(order) {
    const instrumentId = String(order.instrumentId ?? (/^\d+$/.test(String(order.brokerSymbol ?? "")) ? order.brokerSymbol : "")).trim();
    if (!/^\d+$/.test(instrumentId)) throw new BrokerAdapterError("AliceBlue requires the broker's numeric instrumentId for the selected contract.", { broker: "aliceblue", resource: "orders", code: "ALICEBLUE_INSTRUMENT_ID_REQUIRED", httpStatus: 400 });
    const products = { CNC: "LONGTERM", MIS: "INTRADAY", MTF: "MTF", INTRADAY: "INTRADAY", LONGTERM: "LONGTERM" };
    const types = { MARKET: "MARKET", LIMIT: "LIMIT", SL: "SL", "SL-M": "SLM" };
    const payload = [{
      exchange: String(order.exchange).toUpperCase(),
      instrumentId,
      transactionType: String(order.side).toUpperCase(),
      quantity: Number(order.quantity),
      product: products[String(order.product).toUpperCase()],
      orderComplexity: "REGULAR",
      orderType: types[String(order.orderType).toUpperCase()],
      validity: String(order.validity ?? "DAY").toUpperCase(),
      price: Number(order.limitPrice ?? 0),
      slTriggerPrice: Number(order.triggerPrice ?? 0),
      slLegPrice: 0,
      targetLegPrice: 0,
      disclosedQuantity: Number(order.disclosedQuantity ?? 0),
      marketProtectionPercent: order.marketProtectionPercent ?? "",
      ...(order.deviceId ? { deviceId: String(order.deviceId) } : {}),
      trailingSlAmount: "",
      orderTag: String(order.clientRequestId ?? "").slice(0, 50)
    }];
    if (!payload[0].product || !payload[0].orderType) throw new BrokerAdapterError("Order fields cannot be mapped to the AliceBlue order schema.", { broker: "aliceblue", resource: "orders", code: "INVALID_ALICEBLUE_ORDER_MAPPING", httpStatus: 400 });
    if (["LIMIT", "SL"].includes(payload[0].orderType) && !(payload[0].price > 0)) throw new BrokerAdapterError("AliceBlue requires a positive price for this order type.", { broker: "aliceblue", resource: "orders", code: "INVALID_ALICEBLUE_PRICE", httpStatus: 400 });
    if (["SL", "SLM"].includes(payload[0].orderType) && !(payload[0].slTriggerPrice > 0)) throw new BrokerAdapterError("AliceBlue stop orders require a positive trigger price.", { broker: "aliceblue", resource: "orders", code: "INVALID_ALICEBLUE_TRIGGER", httpStatus: 400 });
    const raw = await this.request("order submission", "/orders/placeorder", { method: "POST", body: payload });
    return this._ack("order submission", raw);
  }
  async cancelOrder(orderId) {
    const id = String(orderId ?? "").trim();
    if (!id) throw new BrokerAdapterError("A broker order ID is required for AliceBlue cancellation.", { broker: "aliceblue", resource: "orders", code: "INVALID_ORDER_ID", httpStatus: 400 });
    const raw = await this.request("order cancellation", "/orders/cancel", { method: "POST", body: { brokerOrderId: id } });
    return this._ack("order cancellation", raw, id);
  }
  async modifyOrder(orderId, changes = {}) {
    const id = String(orderId ?? "").trim();
    const order = changes.order ?? changes;
    const types = { MARKET: "MARKET", LIMIT: "LIMIT", SL: "SL", "SL-M": "SLM" };
    const body = {
      brokerOrderId: id,
      quantity: Number(order.quantity),
      orderType: types[String(order.orderType ?? "LIMIT").toUpperCase()],
      price: Number(order.limitPrice ?? 0),
      slTriggerPrice: Number(order.triggerPrice ?? 0),
      validity: String(order.validity ?? "DAY").toUpperCase(),
      disclosedQuantity: Number(order.disclosedQuantity ?? 0),
      marketProtectionPercent: order.marketProtectionPercent ?? "",
      ...(order.deviceId ? { deviceId: String(order.deviceId) } : {}),
      slLegPrice: 0,
      targetLegPrice: 0,
      trailingSlAmount: 0
    };
    if (!id || !Number.isInteger(body.quantity) || body.quantity < 1 || !body.orderType) throw new BrokerAdapterError("AliceBlue order modification fields are invalid.", { broker: "aliceblue", resource: "orders", code: "INVALID_ALICEBLUE_MODIFICATION", httpStatus: 400 });
    if (["LIMIT", "SL"].includes(body.orderType) && !(body.price > 0)) throw new BrokerAdapterError("AliceBlue order modification requires a positive price.", { broker: "aliceblue", resource: "orders", code: "INVALID_ALICEBLUE_PRICE", httpStatus: 400 });
    const raw = await this.request("order modification", "/orders/modify", { method: "POST", body });
    return this._ack("order modification", raw, id);
  }
  async getQuote(instrumentId, exchange = "NSE", { allowStale = false } = {}) {
    const token = String(instrumentId ?? "").trim();
    const ex = String(exchange ?? "NSE").toUpperCase();
    if (!/^\d+$/.test(token)) throw new BrokerAdapterError("AliceBlue market pricing requires the numeric instrument token from the selected contract.", { broker: "aliceblue", resource: "quotes", code: "ALICEBLUE_INSTRUMENT_ID_REQUIRED", httpStatus: 400 });
    const apiSuffix = "/open-api/od/v1";
    const url = this.baseUrl.endsWith(apiSuffix) ? `${this.baseUrl.slice(0, -apiSuffix.length)}/open-api/od/ChartAPIService/chart/get/multi/ohlc` : `${this.baseUrl}/ChartAPIService/chart/get/multi/ohlc`;
    const payload = await this.request("quotes", url, { method: "POST", body: [{ exchange: ex, token }] });
    const row = Array.isArray(payload?.result) ? payload.result[0] : null;
    const price = Number(row?.ltp);
    const feedTime = String(row?.ft ?? "").trim();
    if (!row || !Number.isFinite(price) || price <= 0 || !/^\d{1,2}:\d{2}$/.test(feedTime)) throw new BrokerAdapterError("AliceBlue quote response is missing a valid price or feed time.", { broker: "aliceblue", resource: "quotes", code: "INVALID_OR_STALE_QUOTE", httpStatus: 502 });
    const parts = feedTime.split(":").map(Number);
    const nowParts = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
    const date = Object.fromEntries(nowParts.map(p => [p.type, p.value]));
    const stamp = new Date(`${date.year}-${date.month}-${date.day}T${String(parts[0]).padStart(2, "0")}:${String(parts[1]).padStart(2, "0")}:00+05:30`);
    const timestamp = stamp.toISOString();
    const ageMs = Date.now() - stamp.getTime();
    if (!Number.isFinite(ageMs) || (!allowStale && (ageMs < -60000 || ageMs > 60000))) throw new BrokerAdapterError("AliceBlue market quote is stale.", { broker: "aliceblue", resource: "quotes", code: "INVALID_OR_STALE_QUOTE", httpStatus: 502 });
    return { price, timestamp, symbol: token, source: "ALICEBLUE_CHART_OHLC", maxAgeMs: 60000 };
  }
  async getOrders() { const rows = arr(await this.request("orders", "/orders/book"), "orders"); return rows.map((r) => { const qty = Math.max(0, Math.trunc(num(r.quantity, r.qty, r.orderQty) || 0)), filled = Math.max(0, Math.trunc(num(r.filledQuantity, r.filledQty, r.tradedQty, r.fillshares) || 0)), rawStatus = first(r.status, r.orderStatus, r.order_status); return { brokerOrderId: String(first(r.brokerOrderId, r.NOrdNo, r.orderid, r.orderId, r.orderNumber, r.order_no) || ""), clientRequestId: first(r.clientRequestId, r.orderTag, r.tag) || null, symbol: String(first(r.Trsym, r.tradingsymbol, r.symbol, r.tradingSymbol) || ""), brokerSymbol: String(first(r.Trsym, r.tradingsymbol, r.symbol) || ""), exchange: String(first(r.Exchange, r.exchange) || ""), product: String(first(r.Pcode, r.product, r.productType) || "UNKNOWN"), side: side(first(r.Trantype, r.transactionType, r.side)), orderType: (String(first(r.Prctype, r.orderType, r.type) || "UNKNOWN").toUpperCase() === "SLM" ? "SL-M" : String(first(r.Prctype, r.orderType, r.type) || "UNKNOWN").toUpperCase()), instrumentId: String(first(r.instrumentId, r.token, r.Token) || ""), quantity: qty, limitPrice: num(r.Price, r.price, r.limitPrice), triggerPrice: num(r.TrigPrice, r.slTriggerPrice, r.triggerPrice, r.trigger_price), filledQuantity: filled, remainingQuantity: Math.max(0, qty - filled), averageFillPrice: num(r.Avgprc, r.averageTradedPrice, r.averagePrice, r.avgPrice, r.average_fill_price), status: status(rawStatus, filled, qty), rawStatus: rawStatus == null ? null : String(rawStatus), statusMessage: first(r.RejReason, r.rejectionReason, r.reason, r.message) || null, orderTime: first(r.OrderedTime, r.orderTime, r.exchangeTimestamp, r.brokerUpdateTime, r.exchangeUpdateTime, r.timestamp, r.exchOrdId) || null, raw: r }; }).filter(r => r.brokerOrderId && r.symbol); }
  async getTrades() { const rows = arr(await this.request("trades", "/orders/trades"), "trades"); return rows.map((r) => { const symbol = String(first(r.Trsym, r.tradingsymbol, r.tradingSymbol, r.symbol) || ""); const quantity = Math.max(0, Math.trunc(num(r.filledQuantity, r.Fillshares, r.fillshares, r.quantity, r.qty) || 0)); const price = num(r.tradedPrice, r.Avgprc, r.Price, r.price, r.tradePrice); const id = String(first(r.exchangeTradeId, r.Nstordno, r.TradeNo, r.tradeid, r.tradeId, r.id) || `${symbol}|${first(r.timestamp, r.TradeTime) || ""}|${quantity}|${price}`); return { broker: "aliceblue", accountKey: this.scope.accountKey, tradeKey: id, brokerTradeId: id, brokerOrderId: first(r.brokerOrderId, r.Nstordno, r.orderid, r.orderId) || null, symbol, brokerSymbol: symbol, exchange: String(first(r.Exchange, r.exchange) || ""), product: String(first(r.Pcode, r.product) || "UNKNOWN"), side: side(first(r.Trantype, r.transactionType, r.side)), quantity, price, tradeValue: price === null ? null : price * quantity, timestamp: first(r.fillTimestamp, r.TradeTime, r.tradeTime, r.timestamp, r.orderTime, r.OrderedTime) || null, raw: r }; }).filter(r => r.symbol && r.quantity > 0); }
  async getPositions() { const rows = arr(await this.request("positions", "/positions"), "positions"); return rows.map((r) => { const symbol = String(first(r.Trsym, r.tradingsymbol, r.tradingSymbol, r.symbol) || ""); const qty = Math.trunc(num(r.netQuantity, r.Netqty, r.netqty, r.netQty, r.quantity, r.qty) || 0), avg = num(r.netAveragePrice, r.NetBuyavgprc, r.netBuyAvgPrice, r.averagePrice, r.avgPrice, r.Avgprc), ltp = num(r.LTP, r.ltp, r.lastPrice, r.last_price), pnl = num(r.MtoM, r.mtm, r.Pnl, r.pnl, r.realizedPnl); return { broker: "aliceblue", accountKey: this.scope.accountKey, positionKey: [symbol, first(r.Exchange, r.exchange) || "", first(r.Pcode, r.product) || ""].join("|"), symbol, brokerSymbol: symbol, exchange: String(first(r.Exchange, r.exchange) || ""), product: String(first(r.Pcode, r.product) || "UNKNOWN"), netQuantity: qty, averagePrice: avg, ltp, brokerReportedPnl: pnl, estimatedOpenPnl: avg !== null && ltp !== null ? (ltp - avg) * qty : null, pnl: pnl ?? (avg !== null && ltp !== null ? (ltp - avg) * qty : null), pnlSource: pnl !== null ? "BROKER_REPORTED" : avg !== null && ltp !== null ? "LOCAL_ESTIMATE" : "UNAVAILABLE", realizedPnl: num(r.realizedPnl, r.realized_profit), unrealizedPnl: num(r.unrealizedPnl, r.unrealized_profit), isOpen: qty !== 0, asOf: new Date().toISOString(), raw: r }; }).filter(r => r.symbol); }
}
