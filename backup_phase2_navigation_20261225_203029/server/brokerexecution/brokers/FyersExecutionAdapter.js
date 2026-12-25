// File : server/brokerexecution/brokers/FyersExecutionAdapter.js
//==========================================================
// server/brokerexwecution/brokers/FyersExecutionAdapter.js
//===========================================================
import { getFullAccessToken, isLoggedIn } from "../../fyers/token.js";
import { BrokerExecutionAdapter, BrokerAdapterError } from "../adapter-contract.js";
import {
  normalizeFyersOrders,
  normalizeFyersPositions,
  normalizeFyersTrades,
  BrokerPayloadError,
} from "../normalizers.js";

/**
 * FYERS broker execution adapter.
 *
 * Read and write paths use the authenticated tenant/user/account scope captured
 * at construction. Mutating requests are never automatically retried; uncertain
 * outcomes are persisted by ExecutionService and must be reconciled before retry.
 * Read endpoints are /api/v3/orders, /api/v3/tradebook and /api/v3/positions.
 */
export class FyersExecutionAdapter extends BrokerExecutionAdapter {
  constructor({
    fetchImpl = globalThis.fetch,
    baseUrl = process.env.FYERS_API_BASE_URL || "https://api-t1.fyers.in",
    tokenProvider = getFullAccessToken,
    sessionCheck = isLoggedIn,
    scope = null,
    timeoutMs = 8_000,
    maxRetries = 2,
    sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  } = {}) {
    super("fyers", {
      ordersRead: true, tradesRead: true, positionsRead: true,
      orderUpdateStream: false, liveSubmit: true, cancel: true, modify: true,
    });
    if (typeof fetchImpl !== "function") throw new TypeError("A fetch implementation is required.");
    this.fetchImpl = fetchImpl;
    this.baseUrl = String(baseUrl).replace(/\/+$/, "");
    if (!scope?.userId || !scope?.tenantId) {
      throw new BrokerAdapterError("FYERS adapter requires an authenticated tenant and user scope.", { broker: "fyers", code: "EXECUTION_SCOPE_REQUIRED", httpStatus: 401 });
    }
    this.scope = Object.freeze({ userId: String(scope.userId), tenantId: String(scope.tenantId), accountKey: String(scope.accountKey ?? "primary") });
    this.tokenProvider = () => tokenProvider(this.scope);
    this.sessionCheck = () => sessionCheck(this.scope);
    this.timeoutMs = timeoutMs;
    this.maxRetries = Math.max(0, Math.min(3, Math.trunc(Number(maxRetries) || 0)));
    this.sleep = sleep;
  }

  _retryDelay(response, attempt) {
    const retryAfter = response?.headers?.get?.("Retry-After");
    if (retryAfter) {
      const seconds = Number(retryAfter);
      if (Number.isFinite(seconds) && seconds >= 0) return Math.min(10_000, seconds * 1000);
      const when = Date.parse(retryAfter);
      if (Number.isFinite(when)) return Math.max(0, Math.min(10_000, when - Date.now()));
    }
    return Math.min(2_000, 250 * (2 ** attempt));
  }

  async request(resource, endpoint, { method = "GET", body = undefined } = {}) {
    if (!this.sessionCheck()) {
      throw new BrokerAdapterError("FYERS is not authenticated. Complete broker login first.", {
        broker: "fyers", resource, code: "BROKER_NOT_AUTHENTICATED", httpStatus: 401,
      });
    }

    let authorization;
    try {
      authorization = this.tokenProvider();
    } catch {
      authorization = "";
    }
    if (!authorization || !String(authorization).includes(":")) {
      throw new BrokerAdapterError("FYERS authorization is not available.", {
        broker: "fyers", resource, code: "BROKER_NOT_AUTHENTICATED", httpStatus: 401,
      });
    }

    let response;
    for (let attempt = 0; attempt <= this.maxRetries; attempt += 1) {
      try {
        response = await this.fetchImpl(`${this.baseUrl}${endpoint}`, {
          method,
          headers: { Authorization: String(authorization), Accept: "application/json", "Content-Type": "application/json" },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
          signal: AbortSignal.timeout(this.timeoutMs),
        });
      } catch (cause) {
        const timeout = cause?.name === "TimeoutError" || cause?.name === "AbortError";
        const retryable = timeout || cause instanceof TypeError;
        if (method === "GET" && retryable && attempt < this.maxRetries) {
          await this.sleep(Math.min(2_000, 250 * (2 ** attempt)));
          continue;
        }
        throw new BrokerAdapterError(
          timeout ? `FYERS ${resource} request timed out.` : `Unable to reach FYERS ${resource} endpoint.`,
          { broker: "fyers", resource, code: timeout ? "BROKER_TIMEOUT" : "BROKER_NETWORK_ERROR", httpStatus: 502, cause },
        );
      }

      const retryableStatus = response.status === 429 || [500, 502, 503, 504].includes(response.status);
      if (method === "GET" && retryableStatus && attempt < this.maxRetries) {
        await this.sleep(this._retryDelay(response, attempt));
        continue;
      }
      break;
    }

    if (!response.ok) {
      const code = `BROKER_HTTP_${response.status}`;
      const unauthorized = response.status === 401 || response.status === 403;
      // AJ_BROKER_REJECT_DETAIL_V1: for order submission keep the real 4xx status and the broker's own message
      let brokerMessage = "";
      if (resource === "order submission") {
        try {
          const raw = await response.text();
          try {
            const parsed = JSON.parse(raw);
            brokerMessage = String(parsed?.message ?? parsed?.msg ?? parsed?.error ?? "").trim();
          } catch { brokerMessage = String(raw ?? "").replace(/<[^>]*>/g, " ").trim(); }
        } catch { /* body unreadable */ }
        brokerMessage = brokerMessage.replace(/\s+/g, " ").slice(0, 240);
      }
      const definiteClientError = resource === "order submission" && response.status >= 400 && response.status < 500;
      throw new BrokerAdapterError(
        unauthorized
          ? `FYERS rejected the current session. Re-authenticate and retry.${brokerMessage ? ` Broker said: ${brokerMessage}` : ""}`
          : (brokerMessage || `FYERS ${resource} request failed with HTTP ${response.status}.`),
        { broker: "fyers", resource, code, httpStatus: unauthorized ? 401 : definiteClientError ? response.status : 502 },
      );
    }

    let payload;
    try {
      payload = await response.json();
    } catch (cause) {
      throw new BrokerAdapterError(`FYERS ${resource} response was not valid JSON.`, {
        broker: "fyers", resource, code: "BROKER_INVALID_JSON", httpStatus: 502, cause,
      });
    }

    const brokerStatus = String(payload?.s ?? payload?.status ?? "").toLowerCase();
    if (brokerStatus === "error" || payload?.success === false) {
      const code = String(payload?.code ?? payload?.errorCode ?? "BROKER_REPORTED_ERROR");
      throw new BrokerAdapterError(`FYERS rejected the ${resource} request (${code}).`, {
        broker: "fyers", resource, code, httpStatus: 502,
      });
    }

    return payload;
  }

  async getQuotes(symbols) {
    const unique=[...new Set((Array.isArray(symbols)?symbols:[symbols]).map((v)=>String(v ?? "").trim()).filter(Boolean))];
    if (!unique.length || unique.length>50 || unique.some((symbol)=>!symbol.includes(":"))) throw new BrokerAdapterError("FYERS quote lookup requires 1–50 broker-native symbols such as NSE:SBIN-EQ.", { broker:"fyers", resource:"quotes", code:"INVALID_QUOTE_SYMBOL", httpStatus:400 });
    const payload=await this.request("quotes", `/data/quotes?symbols=${encodeURIComponent(unique.join(","))}`);
    const result=new Map();
    for(const row of (Array.isArray(payload?.d)?payload.d:[])) {
      const symbol=String(row?.n ?? row?.v?.symbol ?? "").trim();
      const price=Number(row?.v?.lp), rawTime=Number(row?.v?.tt);
      const timestamp=Number.isFinite(rawTime) ? new Date(rawTime < 1e12 ? rawTime*1000 : rawTime).toISOString() : null;
      if(String(row?.s ?? "").toLowerCase()==="ok" && Number.isFinite(price) && price>0 && timestamp) result.set(symbol.toUpperCase(),{price,timestamp,symbol,source:"FYERS_QUOTES_API"});
    }
    return result;
  }
  async getQuote(symbol) {
    const result=await this.getQuotes([symbol]);
    const quote=result.get(String(symbol ?? "").trim().toUpperCase());
    if(!quote) throw new BrokerAdapterError("FYERS quote did not contain a valid price and market timestamp.",{broker:"fyers",resource:"quotes",code:"INVALID_OR_STALE_QUOTE",httpStatus:502});
    return quote;
  }

  async getOrders() {
    const raw = await this.request("orders", "/api/v3/orders");
    try {
      return normalizeFyersOrders(raw);
    } catch (cause) {
      if (cause instanceof BrokerPayloadError) throw cause;
      throw new BrokerAdapterError("Unable to normalize FYERS order book.", {
        broker: "fyers", resource: "orders", code: "BROKER_PAYLOAD_ERROR", httpStatus: 502, cause,
      });
    }
  }

  async getTrades() {
    const raw = await this.request("trades", "/api/v3/tradebook");
    try {
      return normalizeFyersTrades(raw);
    } catch (cause) {
      if (cause instanceof BrokerPayloadError) throw cause;
      throw new BrokerAdapterError("Unable to normalize FYERS trade book.", {
        broker: "fyers", resource: "trades", code: "BROKER_PAYLOAD_ERROR", httpStatus: 502, cause,
      });
    }
  }

  async getPositions() {
    const raw = await this.request("positions", "/api/v3/positions");
    try {
      return normalizeFyersPositions(raw);
    } catch (cause) {
      if (cause instanceof BrokerPayloadError) throw cause;
      throw new BrokerAdapterError("Unable to normalize FYERS position book.", {
        broker: "fyers", resource: "positions", code: "BROKER_PAYLOAD_ERROR", httpStatus: 502, cause,
      });
    }
  }

  async placeOrder(order) {
    const typeMap = { LIMIT: 1, MARKET: 2, "SL-M": 3, SL: 4 };
    const productMap = { CNC: "CNC", MIS: "INTRADAY", NRML: "MARGIN", INTRADAY: "INTRADAY", MARGIN: "MARGIN", MTF: "MTF" };
    const payload = {
      symbol: (() => { const native = String(order.brokerSymbol ?? order.symbol ?? "").trim(); const exchange = String(order.exchange ?? "").trim().toUpperCase(); const prefix = exchange === "BFO" ? "BSE" : exchange === "NFO" ? "NSE" : exchange; return /^(NSE|NFO|BSE|BFO|MCX):/i.test(native) || !prefix ? native : `${prefix}:${native}`; })() /* AJ_FYERS_SYMBOL_PREFIX_V1 */, qty: order.quantity,
      type: typeMap[order.orderType], side: order.side === "BUY" ? 1 : -1,
      productType: productMap[order.product], validity: String(order.validity ?? "DAY").toUpperCase(),
      limitPrice: order.limitPrice ?? 0, stopPrice: order.triggerPrice ?? 0,
      disclosedQty: Number(order.disclosedQuantity ?? 0),
      offlineOrder: false, isSliceOrder: false,
      orderTag: String(order.clientRequestId ?? "").slice(0, 20),
    };
    if (!payload.symbol || !payload.type || !payload.productType) throw new BrokerAdapterError("Order fields cannot be mapped to the verified FYERS order schema.", { broker:"fyers", resource:"orders", code:"INVALID_FYERS_ORDER_MAPPING", httpStatus:400 });
    const raw = await this.request("order submission", "/api/v3/orders/sync", { method:"POST", body:payload });
    const id = raw?.id ?? raw?.orderId ?? raw?.data?.id ?? raw?.data?.orderId;
    const rejected = String(raw?.s ?? raw?.status ?? "ok").toLowerCase() === "error"; /* AJ_BROKER_REJECT_DETAIL_V1 */
    if (!id || rejected) throw new BrokerAdapterError(rejected && raw?.message ? String(raw.message).replace(/\s+/g, " ").slice(0, 240) : "FYERS response did not confirm an order ID. Reconcile the order book before retrying.", { broker:"fyers", resource:"orders", code:String(raw?.code ?? "BROKER_ACK_MISSING_ORDER_ID"), httpStatus: rejected ? 422 : 502 });
    return { brokerOrderId:String(id), orderId:String(id), status:"OPEN", rawStatus:raw?.s ?? raw?.status ?? null, raw };
  }

  async cancelOrder(orderId) {
    const raw = await this.request("order cancellation", "/api/v3/orders/sync", { method:"DELETE", body:{ id:String(orderId) } });
    if (String(raw?.s ?? raw?.status ?? "ok").toLowerCase() === "error" || raw?.success === false) throw new BrokerAdapterError("FYERS rejected order cancellation.", { broker:"fyers", resource:"orders", code:String(raw?.code ?? "BROKER_CANCEL_REJECTED"), httpStatus:502 });
    return { brokerOrderId:String(orderId), status:"CANCEL_PENDING", raw };
  }

  async modifyOrder(orderId, changes = {}) {
    const order = changes.order ?? changes;
    const typeMap = { LIMIT: 1, MARKET: 2, "SL-M": 3, SL: 4 };
    const body = { id:String(orderId) };
    if (order.quantity !== undefined) body.qty = Number(order.quantity);
    if (order.orderType) body.type = typeMap[order.orderType];
    if (order.limitPrice !== undefined) body.limitPrice = Number(order.limitPrice);
    if (order.triggerPrice !== undefined) body.stopPrice = Number(order.triggerPrice);
    if (order.disclosedQuantity !== undefined) body.disclosedQty = Number(order.disclosedQuantity);
    if (order.validity !== undefined) body.validity = String(order.validity).toUpperCase();
    if (order.product) body.productType = ({ CNC:"CNC", MIS:"INTRADAY", NRML:"MARGIN", INTRADAY:"INTRADAY", MARGIN:"MARGIN", MTF:"MTF" })[order.product];
    const raw = await this.request("order modification", "/api/v3/orders/sync", { method:"PATCH", body });
    if (String(raw?.s ?? raw?.status ?? "ok").toLowerCase() === "error" || raw?.success === false) throw new BrokerAdapterError("FYERS rejected order modification.", { broker:"fyers", resource:"orders", code:String(raw?.code ?? "BROKER_MODIFY_REJECTED"), httpStatus:502 });
    return { brokerOrderId:String(orderId), status:"MODIFY_PENDING", raw };
  }

}

export default FyersExecutionAdapter;
