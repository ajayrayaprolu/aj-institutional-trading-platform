//============================================================
// server\brokerexecution\brokers\IndstocksExecutionAdapter.js
//=============================================================

import { getAccessToken as getIndstocksAccessToken } from "../../indstocks/token.js";
import { BrokerExecutionAdapter, BrokerAdapterError } from "../adapter-contract.js";
import { canonicalExchange, providerExchange } from "../indstocksOrderMapping.js";

const BASE_URL = "https://api.indstocks.com";
const SEGMENTS = ["EQUITY", "DERIVATIVE", "COMMODITY"];

function unwrap(payload, resource) {
  const status = String(payload?.status ?? "").trim().toLowerCase();
  if (!payload || payload.success === false || ["error", "failed", "not_ok", "not ok"].includes(status)) {
    throw new BrokerAdapterError(`INDstocks rejected the ${resource} request.`, {
      broker: "indstocks", resource, code: String(payload?.code ?? "BROKER_API_REJECTED"), httpStatus: 502,
    });
  }
  const data = payload?.data ?? payload?.result ?? payload;
  if (Array.isArray(data)) return data;
  if (Array.isArray(data?.orders)) return data.orders;
  if (Array.isArray(data?.trades)) return data.trades;
  if (Array.isArray(data?.positions)) return data.positions;
  if (Array.isArray(data?.netPositions)) return data.netPositions;
  if (Array.isArray(data?.netPositions)) return data.netPositions;
  throw new BrokerAdapterError(`INDstocks ${resource} response did not contain a list.`, {
    broker: "indstocks", resource, code: "MALFORMED_BROKER_RESPONSE", httpStatus: 502,
  });
}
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
function status(value, filled, quantity) {
  const s = str(value).toUpperCase().replaceAll("_", " ").replace(/\s+/g, " ");
  if (["SUCCESS", "FILLED", "TRADED", "EXECUTED", "COMPLETE", "COMPLETED"].includes(s)) return "FILLED";
  if (s.includes("PARTIALLY FILLED") && s.includes("CANCELLED")) return "CANCELLED";
  if (s.includes("PARTIALLY FILLED") || (filled > 0 && filled < quantity)) return "PARTIALLY_FILLED";
  if (["CANCELLED", "CANCELED", "ABORTED"].includes(s)) return "CANCELLED";
  if (["FAILED", "REJECTED"].includes(s)) return "REJECTED";
  if (["EXPIRED"].includes(s)) return "EXPIRED";
  if (["SL-PENDING", "TRIGGER_PENDING", "TRIGGER PENDING"].includes(s)) return "TRIGGER_PENDING";
  if (["QUEUED", "O-PENDING", "PROCESSING", "INITIATED", "PENDING", "MODIFIED", "OPEN"].includes(s)) return "OPEN";
  return "UNKNOWN";
}
function product(value) {
  const p = str(value).toUpperCase();
  if (p === "INTRADAY") return "MIS";
  if (p === "MARGIN") return "NRML";
  return p || "UNKNOWN";
}
function orderType(value) {
  const t = str(value).toUpperCase().replaceAll("_", "-");
  if (t === "STOP-LOSS") return "SL";
  if (t === "STOP-LOSS-MARKET") return "SL-M";
  return t || "UNKNOWN";
}
function timestamp(...values) {
  const raw = values.find((v) => v !== undefined && v !== null && v !== "");
  if (raw === undefined) return null;
  const date = new Date(raw);
  return Number.isNaN(date.getTime()) ? String(raw) : date.toISOString();
}
function normalizeOrder(row) {
  const quantity = Math.max(0, Math.trunc(num(row.requested_qty, row.quantity, row.qty, row.order_qty) ?? 0));
  const filledQuantity = Math.max(0, Math.trunc(num(row.traded_qty, row.filled_qty, row.filledQuantity, row.filled_quantity) ?? 0));
  const symbol = str(row.name, row.symbol, row.tradingsymbol, row.trading_symbol, row.security_id);
  return {
    broker: "indstocks",
    brokerOrderId: str(row.id, row.order_id, row.orderId) || null,
    symbol,
    brokerSymbol: str(row.security_id, row.scrip_code, row.name, row.symbol) || symbol,
    exchange: canonicalExchange(row.exchange, row.segment),
    product: product(row.product),
    side: str(row.txn_type, row.transaction_type, row.side).toUpperCase(),
    orderType: orderType(row.order_type),
    quantity,
    filledQuantity,
    remainingQuantity: Math.max(0, quantity - filledQuantity),
    averageFillPrice: num(row.traded_price, row.average_price, row.avg_price),
    limitPrice: num(row.requested_price, row.limit_price, row.price),
    triggerPrice: num(row.sl_trigger_price, row.trigger_price),
    status: status(row.status ?? row.order_status, filledQuantity, quantity),
    rawStatus: str(row.status, row.order_status) || null,
    statusMessage: str(row.extra_info, row.message) || null,
    orderTime: timestamp(row.created_at, row.order_time, row.timestamp),
    raw: row,
  };
}
function normalizeTrade(row, segment) {
  const quantity = Math.max(0, Math.trunc(num(row.quantity, row.traded_qty, row.qty) ?? 0));
  const price = num(row.price, row.traded_price, row.trade_price);
  const symbol = str(row.name, row.symbol, row.tradingsymbol, row.security_id, row.scrip_code);
  const fillId = str(row.fill_id, row.trade_serial_no, row.trade_id, row.id);
  return {
    broker: "indstocks",
    tradeKey: fillId || [row.exch_order_id, row.trade_date, symbol, quantity, price].join("|"),
    brokerTradeId: fillId || null,
    brokerOrderId: str(row.order_id, row.orderId, row.id) || null,
    symbol,
    brokerSymbol: str(row.scrip_code, row.security_id, symbol),
    exchange: canonicalExchange(row.exchange, row.segment ?? segment),
    product: product(row.product),
    side: str(row.txn_type, row.side).toUpperCase() || "UNKNOWN",
    quantity,
    price,
    tradeValue: price === null ? null : price * quantity,
    timestamp: timestamp(row.trade_date, row.timestamp, row.created_at),
    segment,
    raw: row,
  };
}
function normalizePosition(row) {
  const symbol = str(row.name, row.symbol, row.tradingsymbol, row.trading_symbol, row.security_id, row.scrip_code);
  const netQuantity = Math.trunc(num(row.net_qty, row.net_quantity, row.netQty, row.quantity, row.qty, row.netqty) ?? 0);
  const averagePrice = num(row.avg_price, row.average_price, row.averagePrice, row.buy_avg, row.net_avg);
  const ltp = num(row.ltp, row.last_price, row.lastPrice, row.close_price);
  const brokerReportedPnl = num(row.unrealized_pnl, row.unrealised_pnl, row.pnl, row.pl, row.profit_loss, row.profitLoss);
  const estimatedOpenPnl = averagePrice !== null && ltp !== null ? (ltp - averagePrice) * netQuantity : null;
  return {
    broker: "indstocks",
    accountKey: String(row.accountKey ?? "primary"),
    positionKey: [symbol, canonicalExchange(row.exchange, row.segment), product(row.product)].join("|"),
    symbol,
    brokerSymbol: str(row.security_id, row.scrip_code, symbol),
    exchange: canonicalExchange(row.exchange, row.segment),
    segment: str(row.segment).toUpperCase(),
    product: product(row.product),
    netQuantity,
    averagePrice,
    ltp,
    brokerReportedPnl,
    estimatedOpenPnl,
    pnl: brokerReportedPnl ?? estimatedOpenPnl,
    pnlSource: brokerReportedPnl !== null ? "BROKER_REPORTED" : estimatedOpenPnl !== null ? "LOCAL_ESTIMATE" : "UNAVAILABLE",
    realizedPnl: num(row.realized_pnl, row.realised_pnl, row.realizedProfit),
    unrealizedPnl: num(row.unrealized_pnl, row.unrealised_pnl, row.unrealizedPnl),
    isOpen: netQuantity !== 0,
    asOf: new Date().toISOString(),
    raw: row,
  };
}

export class IndstocksExecutionAdapter extends BrokerExecutionAdapter {
  constructor({
    fetchImpl = globalThis.fetch,
    baseUrl = process.env.INDSTOCKS_API_BASE_URL || BASE_URL,
    tokenProvider = getIndstocksAccessToken,
    scope = null,
    timeoutMs = 8_000,
  } = {}) {
    super("indstocks", {
      ordersRead: true, tradesRead: true, positionsRead: true,
      orderUpdateStream: false, liveSubmit: true, cancel: true, modify: true,
    });
    if (!scope?.userId || !scope?.tenantId) {
      throw new BrokerAdapterError("INDstocks adapter requires an authenticated tenant and user scope.", { broker: "indstocks", code: "EXECUTION_SCOPE_REQUIRED", httpStatus: 401 });
    }
    this.fetchImpl = fetchImpl;
    this.baseUrl = String(baseUrl).replace(/\/+$/, "");
    this.scope = Object.freeze({ userId: String(scope.userId), tenantId: String(scope.tenantId), accountKey: String(scope.accountKey ?? "primary") });
    this.tokenProvider = () => tokenProvider(this.scope);
    this.timeoutMs = timeoutMs;
  }

  async request(resource, path, { method = "GET", body = undefined } = {}) {
    let token;
    try { token = await this.tokenProvider(); } catch { token = ""; }
    if (!token || typeof token !== "string") {
      throw new BrokerAdapterError("INDstocks access token is unavailable. Re-authenticate the broker.", {
        broker: "indstocks", resource, code: "BROKER_NOT_AUTHENTICATED", httpStatus: 401,
      });
    }
    let response;
    try {
      response = await this.fetchImpl(`${this.baseUrl}${path}`, {
        method,
        headers: { Authorization: token, Accept: "application/json", "Content-Type":"application/json" },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (cause) {
      const timedOut = cause?.name === "TimeoutError" || cause?.name === "AbortError";
      throw new BrokerAdapterError(
        timedOut
          ? `INDstocks ${resource} request timed out after ${this.timeoutMs} ms.`
          : `Unable to reach INDstocks ${resource} endpoint.`,
        {
          broker: "indstocks",
          resource,
          code: timedOut ? "BROKER_TIMEOUT" : "BROKER_NETWORK_ERROR",
          httpStatus: 502,
          cause,
        },
      );
    }
    if (!response.ok) {
      const unauthorized = response.status === 401 || response.status === 403;
      // AJ_BROKER_REJECT_DETAIL_V1: for order submission keep the real 4xx status and the broker's own message
      let brokerMessage = "";
      if (resource === "order submission") {
        try {
          const raw = await response.text();
          try {
            const parsed = JSON.parse(raw);
            brokerMessage = String(parsed?.message ?? parsed?.error ?? parsed?.detail ?? parsed?.msg ?? "").trim();
          } catch { brokerMessage = String(raw ?? "").replace(/<[^>]*>/g, " ").trim(); }
        } catch { /* body unreadable; fall back to the generic text */ }
        brokerMessage = brokerMessage.replace(/\s+/g, " ").slice(0, 240);
      }
      const definiteClientError = resource === "order submission" && response.status >= 400 && response.status < 500;
      throw new BrokerAdapterError(
        unauthorized ? `INDstocks rejected the current access token.${brokerMessage ? ` Broker said: ${brokerMessage}` : ""}` : (brokerMessage || `INDstocks ${resource} request failed with HTTP ${response.status}.`),
        { broker: "indstocks", resource, code: `BROKER_HTTP_${response.status}`, httpStatus: unauthorized ? 401 : definiteClientError ? response.status : 502 },
      );
    }
    let payload;
    try { payload = await response.json(); } catch (cause) {
      throw new BrokerAdapterError(`INDstocks ${resource} response was not valid JSON.`, {
        broker: "indstocks", resource, code: "BROKER_INVALID_JSON", httpStatus: 502, cause,
      });
    }
    return payload;
  }

  async getQuotes(symbols, exchange = "NSE") {
    const requested=[...new Set((Array.isArray(symbols)?symbols:[symbols]).map((v)=>String(v ?? "").trim()).filter(Boolean))];
    if(!requested.length || requested.length>1000) throw new BrokerAdapterError("INDstocks quote lookup requires 1–1000 broker-native security IDs.",{broker:"indstocks",resource:"quotes",code:"INVALID_QUOTE_SYMBOL",httpStatus:400});
    const mappings=requested.map((raw)=>{
      const inferred=raw.match(/^(NSE|BSE|NFO|BFO|MCX)_([A-Za-z0-9-]+)$/i);
      const segment=inferred?inferred[1].toUpperCase():String(exchange).toUpperCase();
      const token=inferred?inferred[2]:raw;
      if(segment==="BFO") throw new BrokerAdapterError("The INDstocks REST quote API does not document BFO scrip codes, so this BSE option quote is unavailable through the verified integration.",{broker:"indstocks",resource:"quotes",code:"INDSTOCKS_BFO_QUOTES_UNSUPPORTED",httpStatus:501});
      const prefix=segment==="NFO"?"NFO":segment==="MCX"?"MCX":segment==="BSE"?"BSE":"NSE";
      if(!token || !/^[A-Za-z0-9-]+$/.test(token)) throw new BrokerAdapterError("A broker-native INDstocks security ID is required for paper pricing.",{broker:"indstocks",resource:"quotes",code:"INVALID_QUOTE_SYMBOL",httpStatus:400});
      return {raw,code:`${prefix}_${token}`};
    });
    const payload=await this.request("quotes", `/market/quotes/full?scrip-codes=${encodeURIComponent(mappings.map((m)=>m.code).join(","))}`);
    const result=new Map();
    for(const mapping of mappings){
      const data=payload?.data?.[mapping.code] ?? payload?.data?.[mapping.code.toUpperCase()];
      const price=Number(data?.live_price ?? data?.ltp);
      const rawTime=data?.timestamp ?? data?.last_trade_time ?? data?.last_traded_time ?? data?.tt;
      const parsed=typeof rawTime === "number" ? new Date(rawTime < 1e12 ? rawTime*1000 : rawTime) : new Date(rawTime ?? NaN);
      if(data && Number.isFinite(price) && price>0 && !Number.isNaN(parsed.getTime())) result.set(mapping.raw.toUpperCase(),{price,timestamp:parsed.toISOString(),symbol:mapping.raw,source:"INDSTOCKS_MARKET_QUOTES_API"}); else { const warned = (globalThis.__ajIndstocksQuoteWarned ??= new Map()); const nowMs = Date.now(); if (nowMs - (warned.get(mapping.code) ?? 0) > 300000) { warned.set(mapping.code, nowMs); console.warn(`${new Date().toISOString()} [INDSTOCKS QUOTE] unusable quote for ${mapping.code}: price=${data?.live_price ?? data?.ltp} time=${rawTime} fields=${JSON.stringify(data ? Object.keys(data).slice(0, 30) : null)} dataKeys=${JSON.stringify(Object.keys(payload?.data ?? {}).slice(0, 5))}`); } } /* AJ_INDSTOCKS_QUOTE_DIAG_V2 */
    }
    return result;
  }
  async getQuote(symbol, exchange = "NSE") {
    const result=await this.getQuotes([symbol],exchange);
    const quote=result.get(String(symbol ?? "").trim().toUpperCase());
    if(!quote) throw new BrokerAdapterError("INDstocks quote lacks a valid market timestamp; paper fill was withheld.",{broker:"indstocks",resource:"quotes",code:"INVALID_OR_STALE_QUOTE",httpStatus:502});
    return quote;
  }

  async getOrders() {
    const payload = await this.request("orders", "/order-book");
    return unwrap(payload, "orders").map(normalizeOrder).filter((row) => row.brokerOrderId && row.symbol);
  }

  async getTrades() {
    const results = await Promise.all(SEGMENTS.map(async (segment) => {
      try {
        const payload = await this.request("trades", `/trade-book?segment=${encodeURIComponent(segment)}`);
        return unwrap(payload, `${segment} trades`).map((row) => normalizeTrade(row, segment));
      } catch (error) {
        // A segment may be unavailable for an account; fail the resource rather than
        // silently claim a complete trade book if any segment request failed.
        throw error;
      }
    }));
    const trades = results.flat();
    // AJ_IND_TRADE_ENRICH_V1 BEGIN -- INDstocks trade-book rows have no side and no instrument name (only fill_id, exch_order_id, quantity, price, trade_date, scrip_code).
    // Fill them from this same user order book: same exch_order_id first, else same security + filled quantity (+ nearest price).
    try {
      const orders = await this.getOrders();
      const byExch = new Map();
      for (const o of orders) { const k = String(o?.raw?.exch_order_id ?? "").trim(); if (k) byExch.set(k, o); }
      for (const t of trades) {
        let o = byExch.get(String(t?.raw?.exch_order_id ?? "").trim()) ?? null;
        if (!o) {
          const sec = String(t?.raw?.scrip_code ?? "").trim();
          let cands = orders.filter((x) => String(x?.raw?.security_id ?? "").trim() === sec && String(x.status).toUpperCase() === "FILLED" && Number(x.filledQuantity) === t.quantity);
          if (cands.length > 1 && t.price !== null) {
            const near = cands.filter((x) => x.averageFillPrice != null && Math.abs(Number(x.averageFillPrice) - Number(t.price)) < 0.5);
            if (near.length) cands = near;
          }
          if (cands.length && cands.every((x) => x.side === cands[0].side)) o = cands.find((x) => /^[\x20-\x7E]+$/.test(String(x.symbol))) ?? cands[0];
        }
        if (o) {
          if (!t.side || t.side === "UNKNOWN") t.side = o.side;
          if (!t.symbol || /^\d+$/.test(t.symbol)) t.symbol = o.symbol;
          if (!t.brokerOrderId) t.brokerOrderId = o.brokerOrderId;
        }
      }
    } catch { /* keep the plain trades when the order book cannot be read */ }
    // AJ_IND_TRADE_ENRICH_V1 END
    return trades.filter((row) => row.symbol && row.quantity > 0);
  }

  async getPositions() {
    const payload = await this.request("positions", "/portfolio/positions");
    const positions = unwrap(payload, "positions").map((row) => normalizePosition({ ...row, accountKey: this.scope.accountKey })).filter((row) => row.symbol);
    if (positions.some((row) => row.exchange === "UNKNOWN")) {
      const master = await import("../../indstocks/symbolMaster.js");
      const contracts = master.getAllIndstocksSymbols();
      for (const position of positions) {
        if (position.exchange !== "UNKNOWN") continue;
        const securityId = String(position.raw?.security_id ?? position.raw?.securityId ?? "").trim();
        const exact = contracts.filter((row) => String(row.securityId ?? "").trim() === securityId);
        const ids = new Map(exact.map((row) => [String(row.exchange).toUpperCase(), row]));
        if (ids.size !== 1) continue;
        const contract = [...ids.values()][0];
        position.exchange = String(contract.exchange).toUpperCase();
        position.symbol = String(contract.tradingSymbol ?? contract.customSymbol ?? position.symbol);
        position.brokerSymbol = `${position.exchange}_${securityId}`;
        position.positionKey = [position.symbol, position.exchange, position.product].join("|");
      }
    }
    return positions;
  }

  _orderSegment(order) {
    if (["NFO","BFO"].includes(order.exchange)) return "DERIVATIVE";
    if (order.exchange === "MCX") return "COMMODITY";
    if (["NSE","BSE"].includes(order.exchange)) return "EQUITY";
    throw new BrokerAdapterError("INDstocks does not support this exchange mapping in the execution adapter.", { broker:"indstocks", resource:"orders", code:"INDSTOCKS_EXCHANGE_UNSUPPORTED", httpStatus:400 });
  }
  async placeOrder(order) {
    const segment = this._orderSegment(order);
    const productMap = { CNC:"CNC", MIS:"INTRADAY", NRML:"MARGIN", INTRADAY:"INTRADAY", MARGIN:"MARGIN" };
    const providerExchangeCode=providerExchange(order.exchange, segment);
    // AJ_INDSTOCKS_SECURITY_ID_V1: quick-trade orders carry a text brokerSymbol (SENSEX-10DEC2026-84200-PE) but IndStocks needs the numeric security ID (instrumentId)
    const symbolSecurityId = String(order.brokerSymbol ?? order.symbol).replace(/^(?:NSE|BSE|NFO|BFO|MCX|CDS|BCD)_([A-Za-z0-9-]+)$/i,"$1");
    const instrumentSecurityId = String(order.instrumentId ?? "").trim();
    const securityId = /^\d+$/.test(symbolSecurityId) ? symbolSecurityId : /^\d+$/.test(instrumentSecurityId) ? instrumentSecurityId : symbolSecurityId;
    const body = { txn_type:order.side, exchange:providerExchangeCode, segment, product:productMap[order.product], order_type:order.orderType === "MARKET" ? "MARKET" : order.orderType === "LIMIT" ? "LIMIT" : null, validity:order.validity ?? "DAY", security_id:securityId, qty:order.quantity, algo_id:["BSE","BFO","BCD"].includes(String(order.exchange).toUpperCase())?"9999999999999999":"99999", remarks:String(order.clientRequestId ?? "").slice(0,100) };
    if (body.order_type === "LIMIT") body.limit_price = order.limitPrice;
    if (!body.product || !body.order_type || !body.security_id || (body.order_type === "LIMIT" && !(Number(body.limit_price) > 0))) throw new BrokerAdapterError("Order fields cannot be mapped to the verified INDstocks order schema.", { broker:"indstocks", resource:"orders", code:"INVALID_INDSTOCKS_ORDER_MAPPING", httpStatus:400 });
    const raw = await this.request("order submission", "/order", { method:"POST", body });
    if (raw?.success === false || ["error","failed","not_ok","not ok"].includes(String(raw?.status ?? "").toLowerCase())) { /* AJ_INDSTOCKS_REJECT_DETAIL_V1 */ const brokerMsg = String(raw?.message ?? raw?.emsg ?? raw?.error ?? raw?.errorMessage ?? "").trim().replace(/\s+/g," ").slice(0,240); const brokerCode = String(raw?.code ?? "BROKER_ORDER_REJECTED"); throw new BrokerAdapterError(brokerMsg ? `INDstocks rejected order submission: ${brokerMsg}` : "INDstocks rejected order submission.", { broker:"indstocks", resource:"orders", code:brokerCode, httpStatus:422 }); }
    const data = raw?.data ?? raw?.result ?? raw;
    const id = data?.order_id ?? data?.orderId ?? data?.id;
    if (!id) throw new BrokerAdapterError("INDstocks response did not include an order ID. Reconcile the order book before retrying.", { broker:"indstocks", resource:"orders", code:"BROKER_ACK_MISSING_ORDER_ID", httpStatus:502 });
    return { brokerOrderId:String(id), orderId:String(id), status:"OPEN", rawStatus:data?.order_status ?? null, raw };
  }
  async cancelOrder(orderId, segment = "EQUITY") {
    const raw = await this.request("order cancellation", "/order/cancel", { method:"POST", body:{ order_id:String(orderId), segment } });
    if (raw?.success === false || ["error","failed","not_ok","not ok"].includes(String(raw?.status ?? "").toLowerCase())) throw new BrokerAdapterError("INDstocks rejected order cancellation.", { broker:"indstocks", resource:"orders", code:String(raw?.code ?? "BROKER_CANCEL_REJECTED"), httpStatus:502 });
    return { brokerOrderId:String(orderId), status:"CANCEL_PENDING", raw };
  }
  async modifyOrder(orderId, changes = {}) {
    const segment = this._orderSegment(changes);
    const body = { order_id:String(orderId), segment };
    if (changes.quantity !== undefined) body.qty = Number(changes.quantity);
    if (changes.limitPrice !== undefined) body.limit_price = Number(changes.limitPrice);
    if (!Number.isInteger(body.qty) || body.qty < 1 || !Number.isFinite(body.limit_price) || body.limit_price <= 0) throw new BrokerAdapterError("INDstocks modification requires positive quantity and limit price.", { broker:"indstocks", resource:"orders", code:"INVALID_INDSTOCKS_MODIFICATION", httpStatus:400 });
    const raw = await this.request("order modification", "/order/modify", { method:"POST", body });
    if (raw?.success === false || ["error","failed","not_ok","not ok"].includes(String(raw?.status ?? "").toLowerCase())) throw new BrokerAdapterError("INDstocks rejected order modification.", { broker:"indstocks", resource:"orders", code:String(raw?.code ?? "BROKER_MODIFY_REJECTED"), httpStatus:502 });
    return { brokerOrderId:String(orderId), status:"MODIFY_PENDING", raw };
  }

}
export default IndstocksExecutionAdapter;
