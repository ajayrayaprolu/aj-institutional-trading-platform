import { getAccessToken, getScopedSessionApiKey } from "../../zerodha/token.js";
import { getSettings } from "../../uiauth/sqliteUserSettings.js";
import { BrokerExecutionAdapter, BrokerAdapterError } from "../adapter-contract.js";
const first = (...v) => v.find(x => x !== undefined && x !== null && x !== "");
const num = (...v) => { for (const x of v) { if (x === undefined || x === null || x === "") continue; const n = Number(x); if (Number.isFinite(n)) return n; } return null; };
const list = (payload, resource) => { if (Array.isArray(payload?.data)) return payload.data; if (Array.isArray(payload?.data?.[resource])) return payload.data[resource]; throw new BrokerAdapterError(`Zerodha ${resource} response did not contain a record list.`, { broker: "zerodha", resource, code: "BROKER_PAYLOAD_ERROR", httpStatus: 502 }); };
const side = (v) => String(v ?? "").toUpperCase() === "BUY" ? "BUY" : String(v ?? "").toUpperCase() === "SELL" ? "SELL" : "UNKNOWN";
const product = (v) => ({ MIS: "MIS", CNC: "CNC", NRML: "NRML", MTF: "MTF" }[String(v ?? "").toUpperCase()] || String(v ?? "UNKNOWN").toUpperCase());
const orderStatus = (v) => { const s = String(v ?? "").toUpperCase(); if (s === "COMPLETE") return "FILLED"; if (s === "CANCELLED") return "CANCELLED"; if (s === "REJECTED") return "REJECTED"; if (s === "OPEN PENDING" || s === "VALIDATION PENDING" || s === "PUT ORDER REQ RECEIVED") return "OPEN"; if (s.includes("TRIGGER PENDING")) return "TRIGGER_PENDING"; if (s.includes("PARTIAL")) return "PARTIALLY_FILLED"; if (s === "OPEN") return "OPEN"; return "UNKNOWN"; };
export class ZerodhaExecutionAdapter extends BrokerExecutionAdapter {
  constructor({ fetchImpl = globalThis.fetch, scope, baseUrl = process.env.ZERODHA_API_BASE_URL || "https://api.kite.trade" } = {}) { super("zerodha", { ordersRead: true, tradesRead: true, positionsRead: true, orderUpdateStream: false, liveSubmit: true, cancel: true, modify: true }); if (!scope?.userId || !scope?.tenantId) throw new BrokerAdapterError("Zerodha requires authenticated tenant/user scope.", { broker: "zerodha", code: "EXECUTION_SCOPE_REQUIRED", httpStatus: 401 }); this.scope = { ...scope }; this.fetchImpl = fetchImpl; this.baseUrl = baseUrl.replace(/\/+$/, ""); }
  async request(resource, path, { method = "GET", body = undefined } = {}) {
    let apiKey = "", accessToken = ""; try { const cfgScope = this.scope.credentialScope || { type: "user", id: String(this.scope.userId) }; const cfg = getSettings(cfgScope, "broker") || {}; apiKey = String(cfg.ZERODHA_API_KEY || cfg.ZERODHA_APIKEY || cfg.ZERODHA_API_KEY_ID || getScopedSessionApiKey(this.scope) || "").trim(); accessToken = getAccessToken(this.scope) || ""; } catch { } if (!apiKey || !accessToken) throw new BrokerAdapterError("Zerodha read API is not configured for this user/account. Add the user's actual API key in Broker Configurations and complete Zerodha login. This adapter does not use another user's or a global session.", { broker: "zerodha", resource, code: "ZERODHA_API_KEY_OR_SESSION_MISSING", httpStatus: 401 }); let r; try {
      const headers = { Accept: "application/json", "X-Kite-Version": "3", Authorization: `token ${apiKey}:${accessToken}` };
      let requestBody;
      if (body !== undefined) {
        headers["Content-Type"] = "application/x-www-form-urlencoded";
        requestBody = new URLSearchParams(Object.entries(body).filter(([, v]) => v !== undefined && v !== null).map(([k, v]) => [k, String(v)])).toString();
      }
      r = await this.fetchImpl(`${this.baseUrl}${path}`, { method, headers, ...(requestBody === undefined ? {} : { body: requestBody }), signal: AbortSignal.timeout(7500) });
    } catch (cause) { throw new BrokerAdapterError(`Zerodha ${resource} endpoint could not be reached.`, { broker: "zerodha", resource, code: "BROKER_NETWORK_ERROR", httpStatus: 502, cause }); } if (!r.ok) { let brokerMessage = ""; if (resource === "order submission") { try { const parsed = await r.json(); brokerMessage = String(parsed?.message ?? parsed?.error_type ?? "").trim(); } catch { } brokerMessage = brokerMessage.replace(/\s+/g, " ").slice(0, 240); } const authFailed = r.status === 401 || r.status === 403; throw new BrokerAdapterError(brokerMessage && !authFailed ? brokerMessage : `Zerodha ${resource} request failed with HTTP ${r.status}. Check API subscription, API key and login session.${brokerMessage ? ` Broker said: ${brokerMessage}` : ""}`, { broker: "zerodha", resource, code: authFailed ? "BROKER_NOT_AUTHENTICATED" : `BROKER_HTTP_${r.status}`, httpStatus: authFailed ? 401 : (resource === "order submission" && r.status >= 400 && r.status < 500) ? r.status : 502 }); } const p = await r.json().catch(() => null); if (!p || p.status === "error") throw new BrokerAdapterError(`Zerodha rejected the ${resource} request: ${p?.message || p?.error_type || "invalid response"}`, { broker: "zerodha", resource, code: p?.error_type || "BROKER_REPORTED_ERROR", httpStatus: 502 }); return p;
  }
  async getOrders() { return list(await this.request("orders", "/orders"), "orders").map(r => { const qty = Math.max(0, Math.trunc(num(r.quantity) || 0)), filled = Math.max(0, Math.trunc(num(r.filled_quantity) || 0)), s = first(r.status, "UNKNOWN"); return { brokerOrderId: String(first(r.order_id, "")), clientRequestId: r.tag || null, symbol: String(first(r.tradingsymbol, "")), brokerSymbol: String(first(r.tradingsymbol, "")), exchange: String(first(r.exchange, "")), product: product(r.product), side: side(r.transaction_type), orderType: String(first(r.order_type, "UNKNOWN")), quantity: qty, limitPrice: num(r.price), triggerPrice: num(r.trigger_price), filledQuantity: filled, remainingQuantity: Math.max(0, qty - filled), averageFillPrice: num(r.average_price), status: orderStatus(s), rawStatus: String(s), statusMessage: first(r.status_message, r.status_message_raw) || null, orderTime: first(r.order_timestamp, r.exchange_timestamp, r.placed_by) || null, raw: r }; }).filter(r => r.brokerOrderId && r.symbol); }
  async getTrades() { return list(await this.request("trades", "/trades"), "trades").map(r => { const symbol = String(first(r.tradingsymbol, "")), qty = Math.max(0, Math.trunc(num(r.quantity) || 0)), price = num(r.average_price, r.price), id = String(first(r.trade_id, `${first(r.order_id, "")}|${symbol}|${first(r.fill_timestamp, r.exchange_timestamp) || ""}|${qty}|${price}`)); return { broker: "zerodha", accountKey: "primary", tradeKey: id, brokerTradeId: id, brokerOrderId: first(r.order_id) || null, symbol, brokerSymbol: symbol, exchange: String(first(r.exchange, "")), product: product(r.product), side: side(r.transaction_type), quantity: qty, price, tradeValue: price === null ? null : price * qty, timestamp: first(r.fill_timestamp, r.exchange_timestamp, r.order_timestamp) || null, raw: r }; }).filter(r => r.symbol && r.quantity > 0); }
  async getPositions() { const p = await this.request("positions", "/portfolio/positions"); const rows = [...(Array.isArray(p?.data?.net) ? p.data.net : []), ...(Array.isArray(p?.data?.day) ? p.data.day : [])]; const seen = new Set(); return rows.map(r => { const symbol = String(first(r.tradingsymbol, "")), exchange = String(first(r.exchange, "")), prod = product(r.product), qty = Math.trunc(num(r.quantity, r.net_quantity) || 0), avg = num(r.average_price), ltp = num(r.last_price), pnl = num(r.pnl); const key = [symbol, exchange, prod].join("|"); return { broker: "zerodha", accountKey: this.scope.accountKey || "primary", positionKey: key, symbol, brokerSymbol: symbol, exchange, product: prod, netQuantity: qty, averagePrice: avg, ltp, brokerReportedPnl: pnl, estimatedOpenPnl: avg !== null && ltp !== null ? (ltp - avg) * qty : null, pnl: pnl ?? (avg !== null && ltp !== null ? (ltp - avg) * qty : null), pnlSource: pnl !== null ? "BROKER_REPORTED" : avg !== null && ltp !== null ? "LOCAL_ESTIMATE" : "UNAVAILABLE", realizedPnl: num(r.realised), unrealizedPnl: num(r.unrealised), isOpen: qty !== 0, asOf: new Date().toISOString(), raw: r }; }).filter(r => r.symbol && !seen.has(r.positionKey) && seen.add(r.positionKey)); }
  _ack(resource, payload, orderIdHint = null) {
    if (!payload || payload.status === "error" || payload.error_type || payload.success === false) {
      const ackStatus = (payload && typeof payload === "object" && (payload.httpStatus || payload.statusCode)) ? Number(payload.httpStatus ?? payload.statusCode) : 422;
      throw new BrokerAdapterError(`Zerodha rejected ${resource}: ${payload?.message || payload?.error_type || "invalid response"}`, { broker: "zerodha", resource, code: String(payload?.error_type || "BROKER_API_REJECTED"), httpStatus: ackStatus });
    }
    const id = first(payload?.data?.order_id, payload?.data?.orderId, orderIdHint);
    if (!id) throw new BrokerAdapterError(`Zerodha ${resource} response did not contain an order ID.`, { broker: "zerodha", resource, code: "BROKER_ACK_MISSING_ORDER_ID", httpStatus: 502 });
    return { brokerOrderId: String(id), orderId: String(id), status: resource === "order submission" ? "OPEN" : resource === "order cancellation" ? "CANCEL_PENDING" : "MODIFY_PENDING", rawStatus: payload?.status ?? null, raw: payload };
  }
  async getQuote(symbol, exchange = "NSE") {
    const key = `${String(exchange ?? "NSE").toUpperCase()}:${String(symbol ?? "").trim()}`;
    if (!key.includes(":") || !key.split(":")[1]) throw new BrokerAdapterError("Zerodha quote requires exchange and broker trading symbol.", { broker: "zerodha", resource: "quotes", code: "INVALID_QUOTE_SYMBOL", httpStatus: 400 });
    const payload = await this.request("quotes", `/quote?i=${encodeURIComponent(key)}`);
    const row = payload?.data?.[key] ?? payload?.data?.[key.toUpperCase()];
    const price = Number(row?.last_price);
    const rawTime = first(row?.last_trade_time, row?.exchange_timestamp, row?.timestamp);
    const rawText = String(rawTime ?? "");
    const parsed = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}$/.test(rawText)
      ? new Date(`${rawText.replace(" ", "T")}+05:30`)
      : new Date(rawTime ?? NaN);
    if (!row || !Number.isFinite(price) || price <= 0 || Number.isNaN(parsed.getTime())) throw new BrokerAdapterError("Zerodha quote is missing a valid price or timestamp.", { broker: "zerodha", resource: "quotes", code: "INVALID_OR_STALE_QUOTE", httpStatus: 502 });
    return { price, timestamp: parsed.toISOString(), symbol: key, source: "ZERODHA_QUOTE_API" };
  }
  async placeOrder(order) {
    const type = String(order.orderType).toUpperCase();
    const productCode = String(order.product).toUpperCase();
    if (!["MARKET", "LIMIT", "SL", "SL-M"].includes(type)) throw new BrokerAdapterError("Unsupported Zerodha order type.", { broker: "zerodha", resource: "orders", code: "INVALID_ZERODHA_ORDER_TYPE", httpStatus: 400 });
    const payload = {
      exchange: String(order.exchange).toUpperCase(),
      tradingsymbol: String(order.brokerSymbol ?? order.symbol).replace(/^(NSE|NFO|BSE|BFO|MCX):/i, ""),
      transaction_type: String(order.side).toUpperCase(),
      order_type: type,
      quantity: Number(order.quantity),
      product: productCode,
      validity: String(order.validity ?? "DAY").toUpperCase(),
      price: Number(order.limitPrice ?? 0),
      trigger_price: Number(order.triggerPrice ?? 0),
      disclosed_quantity: Number(order.disclosedQuantity ?? 0),
      tag: String(order.clientRequestId ?? "").slice(0, 20)
    };
    const raw = await this.request("order submission", "/orders/regular", { method: "POST", body: payload });
    return this._ack("order submission", raw);
  }
  async cancelOrder(orderId) {
    const id = String(orderId ?? "").trim();
    if (!id) throw new BrokerAdapterError("A broker order ID is required for Zerodha cancellation.", { broker: "zerodha", resource: "orders", code: "INVALID_ORDER_ID", httpStatus: 400 });
    const raw = await this.request("order cancellation", `/orders/regular/${encodeURIComponent(id)}`, { method: "DELETE" });
    return this._ack("order cancellation", raw, id);
  }
  async modifyOrder(orderId, changes = {}) {
    const id = String(orderId ?? "").trim(); const order = changes.order ?? changes;
    if (!id) throw new BrokerAdapterError("A broker order ID is required for Zerodha modification.", { broker: "zerodha", resource: "orders", code: "INVALID_ORDER_ID", httpStatus: 400 });
    const payload = {};
    if (order.quantity !== undefined) payload.quantity = Number(order.quantity);
    if (order.orderType !== undefined) payload.order_type = String(order.orderType).toUpperCase();
    if (order.limitPrice !== undefined) payload.price = Number(order.limitPrice);
    if (order.triggerPrice !== undefined) payload.trigger_price = Number(order.triggerPrice);
    if (order.product !== undefined) payload.product = String(order.product).toUpperCase();
    if (order.validity !== undefined) payload.validity = String(order.validity).toUpperCase();
    if (order.disclosedQuantity !== undefined) payload.disclosed_quantity = Number(order.disclosedQuantity);
    if (!Object.keys(payload).length) throw new BrokerAdapterError("At least one supported order field is required for Zerodha modification.", { broker: "zerodha", resource: "orders", code: "EMPTY_ORDER_MODIFICATION", httpStatus: 400 });
    const raw = await this.request("order modification", `/orders/regular/${encodeURIComponent(id)}`, { method: "PUT", body: payload });
    return this._ack("order modification", raw, id);
  }
}
