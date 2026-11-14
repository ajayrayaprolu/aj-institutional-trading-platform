//===============================================
// server\brokerexecution\service.js
//==============================================
import { FyersExecutionAdapter } from "./brokers/FyersExecutionAdapter.js";
import { IndstocksExecutionAdapter } from "./brokers/IndstocksExecutionAdapter.js";
import { AliceBlueExecutionAdapter } from "./brokers/AliceBlueExecutionAdapter.js";
import { ZerodhaExecutionAdapter } from "./brokers/ZerodhaExecutionAdapter.js";
import { assertReadAdapterContract, assertExecutionAdapterContract } from "./adapter-contract.js";
import { summarizePnl } from "./normalizers.js";
import { validateOrderIntent } from "./validation.js";
import { createHash } from "node:crypto";

function positiveLimit(envName, fallback) {
  const parsed=Number(process.env[envName]);
  return Number.isFinite(parsed) && parsed >= 1 ? Math.floor(parsed) : fallback;
}

function resolveScopedAccountKey(scope, requestedAccountKey = "primary") {
  const userId = String(scope?.userId ?? "").trim();
  if (!userId) throw new ExecutionServiceError("Authenticated user scope is required.", { code: "EXECUTION_SCOPE_REQUIRED", httpStatus: 401 });
  const tenantId = String(scope?.tenantId ?? "").trim();
  if (!tenantId) throw new ExecutionServiceError("Authenticated tenant scope is required.", { code: "EXECUTION_SCOPE_REQUIRED", httpStatus: 401 });
  const accountLabel = String(requestedAccountKey ?? "primary").trim();
  if (!accountLabel || accountLabel.length > 128 || /[\r\n\0]/.test(accountLabel)) {
    throw new ExecutionServiceError("Invalid broker account selector.", { code: "INVALID_ACCOUNT_KEY", httpStatus: 400 });
  }
  const namespace = createHash("sha256").update(`${tenantId}\0${userId}`).digest("hex").slice(0, 32);
  return `ajscope:v1:${namespace}:${accountLabel}`;
}

// Live trading is controlled by the persisted, tenant/user/broker Quick Trade gate.
// A global environment switch is intentionally not sufficient to activate it.
export const LIVE_ORDER_HANDLER_AVAILABLE = true;
export const SUPPORTED_READ_BROKERS = Object.freeze(["fyers", "indstocks", "aliceblue", "zerodha"]);

export class ExecutionServiceError extends Error {
  constructor(message, { code = "EXECUTION_SERVICE_ERROR", httpStatus = 500, details = null } = {}) {
    super(message);
    this.name = "ExecutionServiceError";
    this.code = code;
    this.httpStatus = httpStatus;
    this.details = details;
  }
}

function sanitizeReadError(error) {
  return {
    code: String(error?.code ?? "BROKER_READ_FAILED"),
    message: String(error?.message ?? "Broker read failed."),
    httpStatus: Number(error?.httpStatus ?? 502),
  };
}

// Enforce a service-level deadline as well as the adapter's network timeout.
// This also covers a token/session provider that stalls before fetch() begins.
async function readWithDeadline(read, resource, timeoutMs = positiveLimit("AJ_EXECUTION_READ_TIMEOUT_MS", 10_000)) {
  let timer;
  try {
    return await Promise.race([
      Promise.resolve().then(read),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new ExecutionServiceError(
          `Broker ${resource} read timed out after ${timeoutMs} ms.`,
          { code: "BROKER_TIMEOUT", httpStatus: 504 },
        )), timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export class ExecutionService {
  constructor({
    store = null,
    adapterFactory = (broker, scope) => {
      // The authenticated execution scope is mandatory for every broker adapter.
      // Never let a request fall through to a process-wide/global token provider.
      if (!scope?.userId || !scope?.tenantId) {
        throw new ExecutionServiceError("Authenticated tenant and user scope is required for broker access.", { code: "EXECUTION_SCOPE_REQUIRED", httpStatus: 401 });
      }
      if (broker === "fyers") return new FyersExecutionAdapter({ scope });
      if (broker === "indstocks") return new IndstocksExecutionAdapter({ scope });
      if (broker === "aliceblue") return new AliceBlueExecutionAdapter({ scope });
      if (broker === "zerodha") return new ZerodhaExecutionAdapter({ scope });
      return null;
    },
    accountKey = process.env.AJ_EXECUTION_ACCOUNT_KEY || "primary",
    minimumSyncIntervalMs = 3_000,
    clock = () => Date.now(),
  } = {}) {
    this.store = store;
    this.adapterFactory = adapterFactory;
    this.accountKey = accountKey;
    this.minimumSyncIntervalMs = minimumSyncIntervalMs;
    this.clock = clock;
    this.lastSyncStarted = new Map();
    this.inFlightSync = new Map();
    this.inFlightPaperRefresh = new Map();
    this.lastPaperRefreshAt = new Map();
  }

  _store() {
    if (!this.store) {
      throw new ExecutionServiceError("Execution store has not been initialized.", {
        code: "EXECUTION_STORE_UNAVAILABLE", httpStatus: 503,
      });
    }
    return this.store;
  }

  _checkBroker(broker) {
    const name = String(broker ?? "fyers").trim().toLowerCase();
    if (!SUPPORTED_READ_BROKERS.includes(name)) {
      throw new ExecutionServiceError(
        `The ${name || "requested"} broker has no verified execution adapter enabled.`,
        { code: "BROKER_NOT_SUPPORTED", httpStatus: 501 },
      );
    }
    return name;
  }

  getStoredSnapshot(broker = "fyers", { scope, accountKey = "primary" } = {}) {
    const name = this._checkBroker(broker);
    const scopedAccountKey = resolveScopedAccountKey(scope, accountKey);
    const store = this._store();
    const orders = store.getOrders(name, scopedAccountKey);
    const trades = store.getTrades(name, scopedAccountKey);
    const allPositions = store.getPositions(name, scopedAccountKey, { includeFlat: true });
    const positions = allPositions.filter((position) => position.isOpen !== false && position.netQuantity !== 0);
    const sync = store.getSyncState(name, scopedAccountKey);
    const positionsState = sync.find((row) => row.resource === "positions");
    const positionSnapshotComplete = Boolean(
      positionsState?.lastSuccessAt && !positionsState?.lastErrorCode,
    );

    return {
      success: true,
      broker: name,
      accountKey: String(accountKey ?? "primary"),
      scope: { tenantId: String(scope.tenantId ?? "platform"), userId: String(scope.userId) },
      readOnly: true,
      liveOrderHandlerAvailable: LIVE_ORDER_HANDLER_AVAILABLE,
      data: {
        orders,
        trades,
        positions,
        pnl: summarizePnl(allPositions, trades, { positionSnapshotComplete }),
      },
      sync,
      source: "PERSISTED_BROKER_RECONCILIATION",
      returnedAt: new Date(this.clock()).toISOString(),
    };
  }

  async syncSnapshot(broker = "fyers", { force = false, scope, accountKey = "primary" } = {}) {
    const name = this._checkBroker(broker);
    const scopedAccountKey = resolveScopedAccountKey(scope, accountKey);
    const syncKey = `${name}:${scopedAccountKey}`;
    if (this.inFlightSync.has(syncKey)) return this.inFlightSync.get(syncKey);

    const now = this.clock();
    const priorStart = this.lastSyncStarted.get(syncKey) ?? 0;
    if (!force && now - priorStart < this.minimumSyncIntervalMs) {
      return { ...this.getStoredSnapshot(name, { scope, accountKey }), refresh: { skipped: true, reason: "MINIMUM_SYNC_INTERVAL" } };
    }

    this.lastSyncStarted.set(syncKey, now);
    const task = this._performSync(name, { scope, scopedAccountKey, accountKey });
    this.inFlightSync.set(syncKey, task);
    try {
      return await task;
    } finally {
      if (this.inFlightSync.get(syncKey) === task) this.inFlightSync.delete(syncKey);
    }
  }

  async _performSync(broker, { scope, scopedAccountKey, accountKey } = {}) {
    const store = this._store();
    let adapter;
    try {
      adapter = this.adapterFactory(broker, { ...scope, accountKey: String(accountKey ?? "primary") });
    } catch (error) {
      throw new ExecutionServiceError("Could not initialize the broker read adapter.", {
        code: "BROKER_ADAPTER_INIT_FAILED", httpStatus: 503,
      });
    }
    if (!adapter) {
      throw new ExecutionServiceError(`No verified read adapter is available for ${broker}.`, {
        code: "BROKER_NOT_SUPPORTED", httpStatus: 501,
      });
    }
    try {
      assertReadAdapterContract(adapter, broker);
    } catch (error) {
      throw new ExecutionServiceError(error.message, {
        code: error.code ?? "INVALID_ADAPTER_CONTRACT",
        httpStatus: error.httpStatus ?? 503,
      });
    }

    const storageAccountKey = scopedAccountKey;
    const resources = [
      ["orders", () => adapter.getOrders(), (rows, at) => store.upsertBrokerOrders(broker, storageAccountKey, rows, at)],
      ["trades", () => adapter.getTrades(), (rows, at) => store.upsertBrokerTrades(broker, storageAccountKey, rows, at)],
      ["positions", () => adapter.getPositions(), (rows, at) => store.replacePositionSnapshot(broker, storageAccountKey, rows, at)],
    ];

    // Each resource is independently reconciled. If, for example, position read
    // fails, we preserve the previous stored snapshot and mark it stale/failed;
    // we never interpret a read failure as an empty position book.
    const results = await Promise.all(resources.map(async ([resource, read, persist]) => {
      const attemptedAt = new Date().toISOString();
      try {
        const rows = await readWithDeadline(read, resource);
        if (!Array.isArray(rows)) {
          throw new ExecutionServiceError(`Broker ${resource} adapter did not return a list.`, {
            code: "INVALID_ADAPTER_RESULT", httpStatus: 502,
          });
        }
        const recordCount = persist(rows, attemptedAt);
        store.updateSyncState({
          broker, accountKey: storageAccountKey, resource, attemptedAt, success: true, recordCount,
        });
        return { resource, status: "success", recordCount, lastSuccessAt: attemptedAt };
      } catch (error) {
        const safe = sanitizeReadError(error);
        store.updateSyncState({
          broker,
          accountKey: storageAccountKey,
          resource,
          attemptedAt,
          success: false,
          errorCode: safe.code,
          errorMessage: safe.message,
          recordCount: null,
        });
        return { resource, status: "error", error: safe };
      }
    }));

    const snapshot = this.getStoredSnapshot(broker, { scope, accountKey });
    snapshot.refresh = {
      skipped: false,
      resources: results,
      hasErrors: results.some((result) => result.status === "error"),
    };
    return snapshot;
  }

  async probeBroker(broker = "fyers", { scope, accountKey = "primary" } = {}) {
    const name = this._checkBroker(broker);
    resolveScopedAccountKey(scope, accountKey);
    let adapter;
    try { adapter = this.adapterFactory(name, { ...scope, accountKey:String(accountKey ?? "primary") }); }
    catch (error) { return { broker:name, apiReachable:false, status:"SESSION_UNAVAILABLE", code:error?.code ?? "BROKER_ADAPTER_INIT_FAILED", message:"Broker adapter could not be initialized for this user and tenant." }; }
    try {
      const orders = await adapter.getOrders();
      return { broker:name, apiReachable:true, status:"AUTHENTICATED_API_REACHABLE", ordersCount:Array.isArray(orders)?orders.length:0, checkedAt:new Date(this.clock()).toISOString() };
    } catch (error) {
      const code=String(error?.code ?? "BROKER_API_FAILED");
      const status=["BROKER_NOT_AUTHENTICATED","EXECUTION_SCOPE_REQUIRED"].includes(code) ? "LOGIN_REQUIRED" : ["BROKER_NETWORK_ERROR","BROKER_TIMEOUT"].includes(code) ? "API_UNREACHABLE" : "AUTHENTICATED_OR_CONFIGURED_API_OPERATION_FAILED";
      return { broker:name, apiReachable:false, status, code, message:String(error?.message ?? "Broker health check failed."), checkedAt:new Date(this.clock()).toISOString() };
    }
  }

  async createPaperOrder({ broker = "fyers", order = {}, scope, accountKey = "primary", priceProvider = null } = {}) {
    const name = this._checkBroker(broker);
    const validated = validateOrderIntent(order);
    const scopedAccountKey = `paper:${resolveScopedAccountKey(scope, accountKey)}`;
    const store = this._store();
    const created = store.createPaperOrder(name, scopedAccountKey, validated);
    if (created.idempotentReplay) return { success: true, broker: name, mode: "paper", idempotentReplay: true, order: created.order, message: "Existing paper order returned; no duplicate created." };

    // A paper fill is only possible with a server-side, validated quote provider.
    // No client-supplied price is trusted and missing/stale prices leave the order open.
    const resolvePrice = typeof priceProvider === "function" ? priceProvider : async ({ broker, symbol, exchange, scope, accountKey }) => {
      const adapter=this.adapterFactory(broker,{...scope,accountKey:String(accountKey ?? "primary")});
      if (typeof adapter?.getQuote !== "function") return null;
      return adapter.getQuote(symbol,exchange);
    };
    {
      try {
        const quote = await resolvePrice({ broker: name, symbol: name === "aliceblue" ? (validated.instrumentId || validated.brokerSymbol || validated.symbol) : (validated.brokerSymbol || validated.symbol), exchange: validated.exchange, scope, accountKey });
        const price = Number(quote?.price);
        const quoteAt = Date.parse(quote?.timestamp ?? "");
        const fresh = Number.isFinite(quoteAt) && this.clock() - quoteAt >= 0 && this.clock() - quoteAt <= Number(quote?.maxAgeMs ?? 15_000);
        if (Number.isFinite(price) && price > 0 && fresh) {
          const marketable = validated.orderType === "MARKET" ||
            (validated.side === "BUY" && validated.orderType === "LIMIT" && validated.limitPrice >= price) ||
            (validated.side === "SELL" && validated.orderType === "LIMIT" && validated.limitPrice <= price);
          if (marketable) {
            const perTick=positiveLimit("AJ_PAPER_MAX_FILL_QUANTITY_PER_TICK",1000);
            const fillQuantity = Math.min(validated.quantity, perTick, Math.max(0, Math.trunc(Number(quote.fillableQuantity ?? validated.quantity))));
            if (fillQuantity > 0) store.applyPaperFill(name, scopedAccountKey, created.order.recordKey, fillQuantity, price, quote.timestamp);
          }
        }
      } catch (error) {
        // Price feed errors do not reject or fabricate fills; the accepted paper order remains OPEN.
        store.recordPaperEvent(name, scopedAccountKey, created.order.recordKey, "PRICE_SOURCE_UNAVAILABLE", { code: String(error?.code ?? "PAPER_PRICE_UNAVAILABLE") });
      }
    }
    return { success: true, broker: name, mode: "paper", idempotentReplay: false, order: store.getPaperOrder(name, scopedAccountKey, created.order.recordKey), message: "Paper order accepted. It will fill only when a fresh server-side price source confirms execution." };
  }

  /**
   * One call that the account workspace, AlgoHome and the chart trade widget all
   * share. Returns the live broker book AND the paper book side by side so the UI
   * never has to guess field names or make two round trips. Both books are keyed
   * to the same tenant/user/broker scope.
   */
  async getAccountView(broker = "fyers", { scope, accountKey = "primary", liveGateEnabled = false, paperGateEnabled = false } = {}) {
    const name = this._checkBroker(broker);
    const live = this.getStoredSnapshot(name, { scope, accountKey });
    // Account views must not wait for quote refresh. Return the independent
    // Paper ledger immediately and let bounded quote marking continue separately.
    this.queuePaperSnapshotRefresh(name, { scope, accountKey });
    const paper = this.getStoredPaperSnapshot(name, { scope, accountKey });
    const paperData = paper.data;
    return {
      success: true,
      broker: name,
      accountKey: String(accountKey ?? "primary"),
      scope: { tenantId: String(scope?.tenantId ?? ""), userId: String(scope?.userId ?? "") },
      gates: { live: Boolean(liveGateEnabled), paper: Boolean(paperGateEnabled) },
      live: {
        readOnly: true,
        source: live.source,
        data: live.data,
        sync: live.sync,
        returnedAt: live.returnedAt,
      },
      paper: {
        mode: "PAPER_SIMULATION",
        source: paper.source,
        // Re-shape the paper ledger into the same summary contract the live book
        // uses, so one renderer can show either book without field branching.
        data: {
          orders: paperData.orders,
          trades: paperData.trades,
          positions: paperData.positions.map((position) => ({
            ...position,
            isOpen: Number(position.netQuantity) !== 0,
            pnlSource: "PAPER_SIMULATION",
          })),
          pnl: {
            currency: "INR",
            openPositionCount: paperData.positions.length,
            brokerReportedPnlTotal: null,
            estimatedOpenPnlTotal: paperData.pnl.unrealizedPnl,
            brokerReportedRealizedPnlTotal: paperData.pnl.realizedPnl,
            estimatedGrossRealizedPnlFromAvailableTrades: paperData.pnl.realizedPnl,
            realizedPnl: paperData.pnl.realizedPnl,
            unrealizedPnl: paperData.pnl.unrealizedPnl,
            totalPnl: paperData.pnl.totalPnl,
            chargesAndTaxes: null,
            netPnlAfterCharges: paperData.pnl.totalPnl,
            source: "PAPER_SIMULATION",
          },
        },
        returnedAt: paper.returnedAt,
      },
      returnedAt: new Date(this.clock()).toISOString(),
    };
  }

  /** Server-side quote for the chart widget's order-value display. */
  async getQuoteFor(broker = "fyers", { symbol, exchange = "NSE", scope, accountKey = "primary" } = {}) {
    const name = this._checkBroker(broker);
    const clean = String(symbol ?? "").trim();
    if (!clean) throw new ExecutionServiceError("A symbol is required.", { code: "SYMBOL_REQUIRED", httpStatus: 400 });
    const adapter = this.adapterFactory(name, { ...scope, accountKey: String(accountKey ?? "primary") });
    if (typeof adapter?.getQuote !== "function") {
      throw new ExecutionServiceError("This broker adapter cannot supply quotes.", { code: "BROKER_QUOTE_UNAVAILABLE", httpStatus: 501 });
    }
    const quote = await readWithDeadline(() => adapter.getQuote(clean, exchange), "quote", positiveLimit("AJ_EXECUTION_QUOTE_TIMEOUT_MS", 6_000));
    const price = Number(quote?.price);
    if (!Number.isFinite(price) || price <= 0) throw new ExecutionServiceError("No valid price was returned for this instrument.", { code: "QUOTE_UNAVAILABLE", httpStatus: 502 });
    return { success: true, broker: name, symbol: clean, exchange, price, timestamp: quote?.timestamp ?? null, source: quote?.source ?? "BROKER_QUOTES_API", maxAgeMs: quote?.maxAgeMs ?? 15_000 };
  }

  getStoredPaperSnapshot(broker = "fyers", { scope, accountKey = "primary" } = {}) {
    const name = this._checkBroker(broker);
    const scopedAccountKey = `paper:${resolveScopedAccountKey(scope, accountKey)}`;
    return {
      success: true,
      broker: name,
      mode: "PAPER_SIMULATION",
      readOnly: true,
      accountKey: String(accountKey ?? "primary"),
      data: this._store().getPaperSnapshot(name, scopedAccountKey),
      source: "PAPER_SIMULATION_LEDGER",
      returnedAt: new Date(this.clock()).toISOString(),
    };
  }

  queuePaperSnapshotRefresh(broker = "fyers", { scope, accountKey = "primary" } = {}) {
    const name = this._checkBroker(broker);
    const scopedAccountKey = resolveScopedAccountKey(scope, accountKey);
    const key = `${name}:${scopedAccountKey}`;
    if (this.inFlightPaperRefresh.has(key)) return false;
    const now = this.clock();
    const cooldownMs = positiveLimit("AJ_PAPER_REFRESH_INTERVAL_MS", 60_000);
    const lastAt = this.lastPaperRefreshAt.get(key) ?? 0;
    if (now - lastAt < cooldownMs) return false;
    this.lastPaperRefreshAt.set(key, now);
    const task = this.refreshPaperSnapshot(name, { scope, accountKey })
      .catch((error) => {
        console.warn(`[PAPER SNAPSHOT] background refresh failed broker=${name} code=${error?.code ?? "PAPER_REFRESH_FAILED"}`);
        return null;
      })
      .finally(() => {
        if (this.inFlightPaperRefresh.get(key) === task) this.inFlightPaperRefresh.delete(key);
      });
    this.inFlightPaperRefresh.set(key, task);
    return true;
  }

  getPaperSnapshot(broker = "fyers", { scope, accountKey = "primary" } = {}) {
    const name = this._checkBroker(broker);
    const scopedAccountKey = `paper:${resolveScopedAccountKey(scope, accountKey)}`;
    const store = this._store();
    return {
      success: true, broker: name, mode: "PAPER_SIMULATION", readOnly: true,
      accountKey: String(accountKey ?? "primary"),
      data: store.getPaperSnapshot(name, scopedAccountKey),
      source: "PAPER_SIMULATION_LEDGER",
      returnedAt: new Date(this.clock()).toISOString(),
    };
  }

  async refreshPaperSnapshot(broker = "fyers", { scope, accountKey = "primary" } = {}) {
    const name = this._checkBroker(broker);
    const scopedAccountKey = `paper:${resolveScopedAccountKey(scope, accountKey)}`;
    const store=this._store();
    const before=store.getPaperSnapshot(name,scopedAccountKey);
    const openOrders=before.orders.filter((item)=>["OPEN","PARTIALLY_FILLED"].includes(String(item.status).toUpperCase()));
    const symbols=[...new Set([...openOrders.map((item)=>item.brokerSymbol || item.symbol),...before.positions.map((item)=>item.brokerSymbol || item.symbol)].filter(Boolean))];
    let quotes = new Map();
    if (symbols.length) {
      try {
        const adapter = this.adapterFactory(name, { ...scope, accountKey: String(accountKey ?? "primary") });
        if (typeof adapter?.getQuotes === "function") {
          const result = await readWithDeadline(
            () => adapter.getQuotes(symbols.slice(0, 50)),
            "paper bulk quotes",
            positiveLimit("AJ_PAPER_BULK_QUOTE_TIMEOUT_MS", 5_000),
          );
          if (result instanceof Map) quotes = result;
        } else if (typeof adapter?.getQuote === "function") {
          // Bounded parallel reads replace the old serial loop (up to 50 * 7.5s).
          const targets = symbols.slice(0, 50);
          const concurrency = 10;
          for (let offset = 0; offset < targets.length; offset += concurrency) {
            const batch = targets.slice(offset, offset + concurrency);
            const results = await Promise.allSettled(batch.map(async (symbol) => {
              const quote = await readWithDeadline(
                () => adapter.getQuote(symbol),
                "paper quote",
                positiveLimit("AJ_PAPER_SINGLE_QUOTE_TIMEOUT_MS", 2_500),
              );
              return [String(symbol).toUpperCase(), quote];
            }));
            for (const result of results) {
              if (result.status === "fulfilled") quotes.set(result.value[0], result.value[1]);
            }
          }
        }
      } catch { /* quote/session failures keep orders open and marks unchanged */ }
    }
    for(const order of openOrders){
      const quote=quotes.get(String(order.brokerSymbol || order.symbol).toUpperCase());
      const price=Number(quote?.price), quoteAt=Date.parse(quote?.timestamp ?? "");
      const fresh=Number.isFinite(quoteAt) && this.clock()-quoteAt>=0 && this.clock()-quoteAt<=15_000;
      if(!fresh || !Number.isFinite(price) || price<=0) continue;
      const marketable=order.orderType==="MARKET" || (order.side==="BUY" && order.orderType==="LIMIT" && Number(order.limitPrice)>=price) || (order.side==="SELL" && order.orderType==="LIMIT" && Number(order.limitPrice)<=price);
      if(marketable){
        const perTick=positiveLimit("AJ_PAPER_MAX_FILL_QUANTITY_PER_TICK",1000);
        store.applyPaperFill(name,scopedAccountKey,order.recordKey,Math.min(order.remainingQuantity,perTick),price,quote.timestamp);
      }
      store.markPaperPosition(name,scopedAccountKey,[order.symbol,order.exchange,order.product].join("|"),price);
    }
    for(const position of before.positions){
      const quote=quotes.get(String(position.brokerSymbol || position.symbol).toUpperCase());
      const price=Number(quote?.price), quoteAt=Date.parse(quote?.timestamp ?? "");
      if(Number.isFinite(price) && price>0 && Number.isFinite(quoteAt) && this.clock()-quoteAt>=0 && this.clock()-quoteAt<=15_000) store.markPaperPosition(name,scopedAccountKey,position.positionKey,price);
    }
    return { success:true, broker:name, mode:"PAPER_SIMULATION", readOnly:true, accountKey:String(accountKey ?? "primary"), data:store.getPaperSnapshot(name,scopedAccountKey), source:"PAPER_SIMULATION_LEDGER", returnedAt:new Date(this.clock()).toISOString() };
  }

  cancelPaperOrder({ broker = "fyers", orderId, scope, accountKey = "primary" } = {}) {
    const name = this._checkBroker(broker);
    const scopedAccountKey = `paper:${resolveScopedAccountKey(scope, accountKey)}`;
    return this._store().cancelPaperOrder(name, scopedAccountKey, String(orderId ?? ""));
  }

  modifyPaperOrder({ broker = "fyers", orderId, changes = {}, scope, accountKey = "primary" } = {}) {
    const name = this._checkBroker(broker);
    const scopedAccountKey = `paper:${resolveScopedAccountKey(scope, accountKey)}`;
    const store = this._store();
    const current = store.getPaperOrder(name, scopedAccountKey, String(orderId ?? ""));
    if (!current) throw new ExecutionServiceError("The paper order does not belong to this user and account.", {code:"PAPER_ORDER_NOT_FOUND",httpStatus:404});
    if (!["OPEN","PARTIALLY_FILLED"].includes(String(current.status).toUpperCase())) throw new ExecutionServiceError("Only open paper orders can be modified.", {code:"PAPER_ORDER_TERMINAL",httpStatus:409});
    const nextQuantity = changes.quantity === undefined ? current.quantity : Number(changes.quantity);
    const nextType = String(changes.orderType ?? current.orderType).toUpperCase();
    const nextLimit = changes.limitPrice === undefined ? current.limitPrice : Number(changes.limitPrice);
    const nextTrigger = changes.triggerPrice === undefined ? current.triggerPrice : Number(changes.triggerPrice);
    if (!Number.isInteger(nextQuantity) || nextQuantity < Number(current.filledQuantity || 0) || nextQuantity < 1 || nextQuantity > 1000000) throw new ExecutionServiceError("Paper order quantity must be at least the filled quantity and within the supported range.", {code:"INVALID_QUANTITY",httpStatus:400});
    if (!["MARKET","LIMIT","SL","SL-M"].includes(nextType)) throw new ExecutionServiceError("Unsupported paper order type.", {code:"INVALID_ORDER_TYPE",httpStatus:400});
    if (nextType === "LIMIT" && !(Number.isFinite(nextLimit) && nextLimit > 0)) throw new ExecutionServiceError("A positive limit price is required.", {code:"INVALID_LIMIT_PRICE",httpStatus:400});
    if (["SL","SL-M"].includes(nextType) && !(Number.isFinite(nextTrigger) && nextTrigger > 0)) throw new ExecutionServiceError("A positive trigger price is required.", {code:"INVALID_TRIGGER_PRICE",httpStatus:400});
    return store.modifyPaperOrder(name, scopedAccountKey, String(orderId ?? ""), {quantity:nextQuantity,orderType:nextType,limitPrice:nextLimit,triggerPrice:nextTrigger});
  }

  async submitLiveOrder({ broker = "fyers", order = {}, scope, accountKey = "primary", idempotencyKey, liveGateEnabled = false } = {}) {
    const name = this._checkBroker(broker);
    if (!liveGateEnabled) throw new ExecutionServiceError("Quick Trade is disabled for this user, tenant and broker.", { code: "EXECUTION_GATE_DISABLED", httpStatus: 423 });
    if (order?.confirmLiveOrder !== true) throw new ExecutionServiceError("Explicit live-order confirmation is required.", { code: "LIVE_CONFIRMATION_REQUIRED", httpStatus: 400 });
    const validated = validateOrderIntent({ ...order, clientRequestId: idempotencyKey ?? order.clientRequestId });
    const scopedAccountKey = resolveScopedAccountKey(scope, accountKey);
    const store = this._store();
    const prior = store.findOrderByClientRequestId(name, scopedAccountKey, validated.clientRequestId);
    if (prior) return { success: true, broker: name, idempotentReplay: true, order: prior, message: "Existing order intent returned; no duplicate submission was made." };

    // Validate the market reference using the same scoped broker session before
    // recording a submission intent. A stale/missing quote blocks market orders.
    const adapter = this.adapterFactory(name, { ...scope, accountKey: String(accountKey ?? "primary") });
    try { assertExecutionAdapterContract(adapter, name); }
    catch (error) { throw new ExecutionServiceError(error.message, {code:error.code ?? "INVALID_ADAPTER_CONTRACT",httpStatus:error.httpStatus ?? 503}); }
    let referencePrice = validated.limitPrice ?? validated.triggerPrice;
    if (validated.orderType === "MARKET") {
      if (typeof adapter?.getQuote !== "function") throw new ExecutionServiceError("This broker adapter cannot verify a live reference price; market orders are unavailable.", { code:"LIVE_PRICE_CHECK_UNAVAILABLE", httpStatus:501 });
      let quote;
      try { quote=await adapter.getQuote(name === "aliceblue" ? (validated.instrumentId || validated.brokerSymbol || validated.symbol) : (validated.brokerSymbol || validated.symbol),validated.exchange); }
      catch { throw new ExecutionServiceError("A fresh broker quote is required before a market order can pass risk checks.", { code:"LIVE_PRICE_UNAVAILABLE", httpStatus:422 }); }
      const quoteAt=Date.parse(quote?.timestamp ?? "");
      if (!Number.isFinite(Number(quote?.price)) || Number(quote.price)<=0 || !Number.isFinite(quoteAt) || this.clock()-quoteAt<0 || this.clock()-quoteAt>Number(quote?.maxAgeMs ?? 15_000)) throw new ExecutionServiceError("The broker quote is missing, invalid or stale; market order was not submitted.", { code:"LIVE_PRICE_STALE", httpStatus:422 });
      referencePrice=Number(quote.price);
    }
    if (referencePrice === null || referencePrice === undefined || !Number.isFinite(Number(referencePrice)) || Number(referencePrice)<=0) throw new ExecutionServiceError("A verified reference price is required for the configured notional risk check.", { code:"LIVE_REFERENCE_PRICE_REQUIRED", httpStatus:422 });
    // Persist intent before network I/O. A timeout remains SUBMISSION_UNKNOWN and is never blindly retried.
    const intent = store.createLiveOrderIntent(name, scopedAccountKey, validated);
    if (intent.idempotentReplay) return { success:true, broker:name, idempotentReplay:true, order:intent.order, message:"Existing order intent returned; no duplicate submission was made." };
    try {
      const ack = await adapter.placeOrder(validated);
      const updated = store.recordLiveOrderAcknowledgement(name, scopedAccountKey, intent.order.recordKey, ack);
      return { success: true, broker: name, idempotentReplay: false, order: updated, acknowledgement: ack };
    } catch (error) {
      store.recordLiveSubmissionError(name, scopedAccountKey, intent.order.recordKey, { code: String(error?.code ?? "BROKER_SUBMISSION_UNCERTAIN"), httpStatus:Number(error?.httpStatus ?? 502) });
      const definiteReject=Number(error?.httpStatus)>=400 && Number(error?.httpStatus)<500;
      throw new ExecutionServiceError(definiteReject ? "Broker rejected the order request. Review the broker response and order book; no automatic retry was attempted." : "Order submission outcome may be uncertain. Reconcile the broker order book before attempting another order.", { code: error?.code ?? "BROKER_SUBMISSION_UNCERTAIN", httpStatus: Number(error?.httpStatus ?? 502) });
    }
  }

  async mutateLiveOrder({ broker = "fyers", orderId, operation, changes = {}, scope, accountKey = "primary", liveGateEnabled = false } = {}) {
    const name = this._checkBroker(broker);
    if (!liveGateEnabled) throw new ExecutionServiceError("Quick Trade is disabled for this user, tenant and broker.", {code:"EXECUTION_GATE_DISABLED",httpStatus:423});
    const scopedAccountKey = resolveScopedAccountKey(scope, accountKey);
    const store = this._store();
    const owned = store.getOwnedBrokerOrder(name, scopedAccountKey, String(orderId ?? ""));
    if (!owned || !owned.brokerOrderId) throw new ExecutionServiceError("The order does not belong to this authenticated account scope.", { code: "ORDER_NOT_FOUND_IN_SCOPE", httpStatus: 404 });
    if (!["NSE","BSE","NFO","BFO","MCX","CDS","BCD"].includes(String(owned.exchange).toUpperCase())) throw new ExecutionServiceError("The broker order has no verified exchange segment; mutation is held until reconciliation provides complete contract identity.", { code:"ORDER_EXCHANGE_UNVERIFIED", httpStatus:422 });
    if (["FILLED", "CANCELLED", "REJECTED", "EXPIRED"].includes(String(owned.status).toUpperCase())) throw new ExecutionServiceError("A terminal order cannot be modified or cancelled.", { code: "ORDER_TERMINAL", httpStatus: 409 });
    if (operation !== "cancel" && operation !== "modify") throw new ExecutionServiceError("Unsupported order operation.", { code:"INVALID_ORDER_OPERATION", httpStatus:400 });
    if (operation === "modify") {
      if (name === "indstocks" && String(owned.orderType).toUpperCase() !== "LIMIT") throw new ExecutionServiceError("INDstocks supports modification of existing LIMIT orders through this integration.",{code:"BROKER_OPERATION_UNAVAILABLE",httpStatus:501});
      if (changes.orderType && !["MARKET","LIMIT","SL","SL-M"].includes(String(changes.orderType).toUpperCase())) throw new ExecutionServiceError("Unsupported order type for modification.",{code:"INVALID_ORDER_MODIFICATION",httpStatus:400});
      if (name === "indstocks" && changes.orderType && String(changes.orderType).toUpperCase() !== String(owned.orderType).toUpperCase()) throw new ExecutionServiceError("INDstocks does not support changing order type during modification.",{code:"INVALID_ORDER_MODIFICATION",httpStatus:400});
      if (changes.quantity !== undefined && (!Number.isInteger(Number(changes.quantity)) || Number(changes.quantity)<1 || Number(changes.quantity)>1000000)) throw new ExecutionServiceError("Modified quantity must be a positive integer.",{code:"INVALID_QUANTITY",httpStatus:400});
      if (changes.limitPrice !== undefined && (!Number.isFinite(Number(changes.limitPrice)) || Number(changes.limitPrice)<=0)) throw new ExecutionServiceError("Modified limit price must be positive.",{code:"INVALID_LIMIT_PRICE",httpStatus:400});
      if (changes.triggerPrice !== undefined && (!Number.isFinite(Number(changes.triggerPrice)) || Number(changes.triggerPrice)<=0)) throw new ExecutionServiceError("Modified trigger price must be positive.",{code:"INVALID_TRIGGER_PRICE",httpStatus:400});
    }
    const adapter = this.adapterFactory(name, { ...scope, accountKey: String(accountKey ?? "primary") });
    try { assertExecutionAdapterContract(adapter, name); }
    catch (error) { throw new ExecutionServiceError(error.message, {code:error.code ?? "INVALID_ADAPTER_CONTRACT",httpStatus:error.httpStatus ?? 503}); }
    const segment = ["NFO","BFO"].includes(String(owned.exchange).toUpperCase()) ? "DERIVATIVE" : String(owned.exchange).toUpperCase()==="MCX" ? "COMMODITY" : "EQUITY";
    if (operation === "modify" && name === "indstocks" && String(owned.orderType).toUpperCase() !== "LIMIT") throw new ExecutionServiceError("INDstocks modification is only enabled for existing LIMIT orders in this integration.", {code:"BROKER_OPERATION_UNAVAILABLE",httpStatus:501});
    const result = operation === "cancel" ? await adapter.cancelOrder(owned.brokerOrderId, segment) : await adapter.modifyOrder(owned.brokerOrderId, { ...changes, exchange: owned.exchange, symbol:owned.symbol, product:owned.product, quantity:changes.quantity ?? owned.quantity, limitPrice:changes.limitPrice ?? owned.limitPrice, orderType:changes.orderType ?? owned.orderType });
    store.recordOrderMutation(name, scopedAccountKey, owned.recordKey, operation, result);
    return { success: true, broker: name, operation, acknowledgement: result, order: store.getOrderByRecordKey(name, scopedAccountKey, owned.recordKey) };
  }

  rejectLiveOrderMutation() {
    throw new ExecutionServiceError("A broker operation is unavailable for this broker adapter.", { code: "BROKER_OPERATION_UNAVAILABLE", httpStatus: 501 });
  }

}

let singleton;
export async function getExecutionService() {
  if (!singleton) {
    const { getExecutionStore } = await import("./store.js");
    singleton = new ExecutionService({ store: getExecutionStore() });
  }
  return singleton;
}



