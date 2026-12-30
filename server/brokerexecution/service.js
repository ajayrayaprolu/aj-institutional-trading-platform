import { FyersExecutionAdapter } from "./brokers/FyersExecutionAdapter.js";
import { IndstocksExecutionAdapter } from "./brokers/IndstocksExecutionAdapter.js";
import { DhanExecutionAdapter } from "./brokers/DhanExecutionAdapter.js";
import { AliceBlueExecutionAdapter } from "./brokers/AliceBlueExecutionAdapter.js";
import { ZerodhaExecutionAdapter } from "./brokers/ZerodhaExecutionAdapter.js";
import { assertReadAdapterContract, assertExecutionAdapterContract } from "./adapter-contract.js";
import { summarizePnl } from "./normalizers.js";
import { validateOrderIntent } from "./validation.js";
import { createHash } from "node:crypto";
import feedManager from "../feeds/FeedManager.js";

const scopedTickQuotes = new Map();
const paperOrderTickSubscriptions = new Map();
const PAPER_POSITION_RISK_FIELDS = Object.freeze([
  "stopLoss", "tp1", "tp2", "tp3", "trailingDistance", "highWatermark", "lotSize", "tp1Lots", "tp2Lots", "tp3Lots", "tpAllocationWeights",
  "initialQuantity", "targetAllocationMode", "hitTargets", "targetEvents", "stopEvents", "exitEvents",
  "stopLossArmed", "tp1Armed", "tp2Armed", "tp3Armed",
]);
function paperRiskFromPosition(position = {}) {
  const risk = { ...(position.risk && typeof position.risk === "object" ? position.risk : {}) };
  for (const field of PAPER_POSITION_RISK_FIELDS) {
    if (position[field] !== undefined) risk[field] = position[field];
  }
  return risk;
}
function allocatePaperTargetLots(totalLots, completedTargets, weights) {
  const active = [1, 2, 3].filter((target) => !completedTargets.has(target));
  const eligible = active.slice(0, Math.max(0, Math.min(active.length, totalLots)));
  const result = [0, 0, 0];
  if (!eligible.length) return result;
  const weightValues = [weights.tp1, weights.tp2, weights.tp3];
  const weightTotal = eligible.reduce((sum, target) => sum + weightValues[target - 1], 0);
  if (!(weightTotal > 0)) throw new ExecutionServiceError("At least one positive target allocation weight is required.", { code: "INVALID_PAPER_TARGET_WEIGHTS", httpStatus: 422 });
  const exact = eligible.map((target) => totalLots * weightValues[target - 1] / weightTotal);
  const floors = exact.map(Math.floor);
  eligible.forEach((target, index) => { result[target - 1] = floors[index]; });
  let remaining = totalLots - floors.reduce((sum, value) => sum + value, 0);
  const order = eligible.map((target, index) => ({ target, remainder: exact[index] - floors[index] }))
    .sort((a, b) => b.remainder - a.remainder || a.target - b.target);
  for (let index = 0; remaining > 0; index++, remaining--) result[order[index % order.length].target - 1] += 1;
  for (const target of eligible) {
    if (result[target - 1] >= 1) continue;
    const donor = eligible.slice().sort((a, b) => result[b - 1] - result[a - 1] || b - a).find((candidate) => result[candidate - 1] > 1);
    if (donor !== undefined) { result[donor - 1] -= 1; result[target - 1] += 1; }
  }
  return result;
}
const normalizeTickIdentity = (value) => String(value ?? "").trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
const timestampMs = (value) => {
  const numeric = Number(value);
  if (Number.isFinite(numeric) && numeric > 0) return numeric < 1e12 ? numeric * 1000 : numeric;
  const parsed = Date.parse(String(value ?? ""));
  return Number.isFinite(parsed) ? parsed : 0;
};
feedManager.onTick((tick) => {
  const provider = String(tick?.provider ?? tick?.feedSource ?? "").trim().toLowerCase();
  const scopeKey = String(tick?.scopeKey ?? "");
  const exchange = String(tick?.exchange ?? tick?.exchangeSegment ?? "").trim().toUpperCase();
  const price = Number(tick?.ltp ?? tick?.lastPrice ?? tick?.price);
  const at = timestampMs(tick?.timestamp ?? tick?.time);
  if (!provider || !scopeKey || !exchange || !Number.isFinite(price) || price <= 0 || !at) return;
  const identities = new Set([
    tick?.symbol, tick?.providerSymbol, tick?.instrumentKey, tick?.key,
    tick?.token && `${exchange}_${tick.token}`,
    tick?.securityId && `${exchange}_${tick.securityId}`,
  ].map(normalizeTickIdentity).filter(Boolean));
  for (const identity of identities) {
    scopedTickQuotes.set(`${provider}|${scopeKey}|${exchange}|${identity}`, { price, timestamp: new Date(at).toISOString(), maxAgeMs: 15_000, source: "SCOPED_BROKER_WEBSOCKET" });
  }
  if (scopedTickQuotes.size > 20_000) {
    const cutoff = Date.now() - 15_000;
    for (const [key, quote] of scopedTickQuotes) if (Date.parse(quote.timestamp) < cutoff) scopedTickQuotes.delete(key);
  }
});

function recentScopedTickQuote(broker, scope, accountKey, symbol, exchange, instrumentId = "") {
  const tenantId = String(scope?.tenantId ?? "").trim();
  const userId = String(scope?.userId ?? "").trim();
  if (!tenantId || !userId) return null;
  const scopeKey = `${tenantId}:${userId}:${String(accountKey || "primary")}`;
  const segment = String(exchange ?? "").trim().toUpperCase();
  // INDstocks identifies BFO derivatives by BSE security ID on its WebSocket;
  // the order contract itself correctly remains BFO. Match both segment names
  // while keeping the lookup scoped to the same user/account and exact token.
  const segments = segment === "BFO" ? ["BFO", "BSE"] : segment === "NFO" ? ["NFO", "NSE"] : [segment];
  const identities = [symbol, instrumentId, ...segments.map((name) => instrumentId && `${name}_${instrumentId}`)]
    .map(normalizeTickIdentity).filter(Boolean);
  for (const quoteSegment of segments) for (const identity of identities) {
    const quote = scopedTickQuotes.get(`${String(broker).toLowerCase()}|${scopeKey}|${quoteSegment}|${identity}`);
    if (quote && Date.now() - Date.parse(quote.timestamp) >= 0 && Date.now() - Date.parse(quote.timestamp) <= quote.maxAgeMs) return quote;
  }
  return null;
}

function scopedOrderSubscriptionKey(broker, scope, accountKey, order) {
  return `${String(broker).toLowerCase()}|${String(scope?.tenantId ?? "")}|${String(scope?.userId ?? "")}|${String(accountKey || "primary")}|${String(order?.recordKey ?? order?.clientRequestId ?? "")}`;
}

async function ensurePaperOrderTickSubscription(broker, order, scope, accountKey) {
  const provider = String(broker).toLowerCase();
  const exchange = String(order?.exchange ?? "").trim().toUpperCase();
  if (provider === "indstocks" && exchange !== "BFO" && exchange !== "NFO") return;
  const key = scopedOrderSubscriptionKey(broker, scope, accountKey, order);
  if (paperOrderTickSubscriptions.has(key)) return;
  const scoped = { ...scope, accountKey: String(accountKey || "primary") };
  const instrumentId = String(order?.instrumentId ?? "").trim();
  const nativeSymbol = String(order?.brokerSymbol || order?.symbol || "").trim();
  const exactFeedSymbol = provider === "indstocks"
    ? (instrumentId ? `${exchange === "NFO" ? "NSE" : "BSE"}_${instrumentId}` : order.symbol)
    : provider === "aliceblue"
      ? (instrumentId ? `${exchange}|${instrumentId}` : nativeSymbol)
      : provider === "zerodha"
        ? `${exchange}:${nativeSymbol.replace(/^(NSE|NFO|BSE|BFO|MCX):/i, "")}`
        : provider === "fyers"
          ? paperQuoteSymbol(provider, { ...order, brokerSymbol: nativeSymbol })
          : nativeSymbol;
  if (!exactFeedSymbol || exactFeedSymbol.endsWith(":")) return;
  const result = await feedManager.subscribeProvider(broker, exactFeedSymbol, { scope: scoped });
  const resolved = result?.resolved;
  const unsubscribeSymbol = exactFeedSymbol;
  paperOrderTickSubscriptions.set(key, {
    provider,
    unsubscribeSymbol,
    instrumentId: String(typeof resolved === "object" ? resolved?.securityId ?? resolved?.token ?? resolved?.instrumentToken ?? resolved?.instrumentId ?? "" : instrumentId),
    subscriptionKey: result.subscriptionKey,
    context: { scope: scoped },
  });
}

function paperOrderTickInstrumentId(broker, order, scope, accountKey) {
  return paperOrderTickSubscriptions.get(scopedOrderSubscriptionKey(broker, scope, accountKey, order))?.instrumentId ?? "";
}

function releasePaperOrderTickSubscription(broker, order, scope, accountKey) {
  const key = scopedOrderSubscriptionKey(broker, scope, accountKey, order);
  const subscription = paperOrderTickSubscriptions.get(key);
  if (!subscription) return;
  paperOrderTickSubscriptions.delete(key);
  void feedManager.unsubscribeProvider(subscription.provider, subscription.unsubscribeSymbol, subscription.subscriptionKey, subscription.context)
    .catch((error) => console.warn(`[PAPER QUOTE] unsubscribe failed broker=${broker} code=${error?.code ?? "FEED_UNSUBSCRIBE_FAILED"}`));
}

function paperQuoteSymbol(broker, order = {}) {
  const provider = String(broker).toLowerCase();
  const exchange = String(order.exchange ?? "").trim().toUpperCase();
  const native = String(order.brokerSymbol || order.symbol || "").trim();
  const instrumentId = String(order.instrumentId ?? "").trim();
  if (provider === "aliceblue") return `${exchange}:${native}`;
  if (provider === "indstocks" && /^\d+$/.test(instrumentId)) return instrumentId; // IndStocks quote codes need the numeric security ID
  if (provider === "zerodha") return native.replace(/^(NSE|NFO|BSE|BFO|MCX):/i, "");
  if (provider === "fyers") {
    const fyersExchange = exchange === "BFO" ? "BSE" : exchange === "NFO" ? "NSE" : exchange;
    return /^(NSE|NFO|BSE|BFO|MCX):/i.test(native) ? native : `${fyersExchange}:${native}`;
  }
  return native;
}

function positiveLimit(envName, fallback) {
  const parsed = Number(process.env[envName]);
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
export const SUPPORTED_READ_BROKERS = Object.freeze(["fyers", "indstocks", "aliceblue", "zerodha", "dhan"]);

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
      if (broker === "indstocks") return new IndstocksExecutionAdapter({ scope }); else if (broker === "dhan") return new DhanExecutionAdapter({ scope });
      if (broker === "aliceblue") return new AliceBlueExecutionAdapter({ scope });
      if (broker === "zerodha") return new ZerodhaExecutionAdapter({ scope });
      return null;
    },
    accountKey = process.env.AJ_EXECUTION_ACCOUNT_KEY || "primary",
    minimumSyncIntervalMs = 3_000,
    clock = () => Date.now(),
    confirmDelaysMs = [1000, 2000, 3000],
  } = {}) {
    this.confirmDelaysMs = confirmDelaysMs;
    this.lastUnconfirmedCheck = new Map();
    this.store = store;
    this.adapterFactory = adapterFactory;
    // Per-service registry enables explicitly wired adapters without expanding
    // the built-in broker allowlist or sharing mutable registrations globally.
    this.adapterRegistry = new Map();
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

  registerReadAdapter(broker, factory) {
    const name = String(broker ?? "").trim().toLowerCase();
    if (!/^[a-z][a-z0-9_-]{1,39}$/.test(name)) {
      throw new ExecutionServiceError("A valid broker ID is required.", { code: "INVALID_BROKER_ID", httpStatus: 400 });
    }
    if (SUPPORTED_READ_BROKERS.includes(name) || this.adapterRegistry.has(name)) {
      throw new ExecutionServiceError(`An adapter is already registered for ${name}.`, { code: "BROKER_ADAPTER_ALREADY_REGISTERED", httpStatus: 409 });
    }
    if (typeof factory !== "function") {
      throw new ExecutionServiceError("Adapter registration requires a factory function.", { code: "INVALID_ADAPTER_FACTORY", httpStatus: 400 });
    }
    this.adapterRegistry.set(name, factory);
    return () => {
      if (this.adapterRegistry.get(name) !== factory) return false;
      return this.adapterRegistry.delete(name);
    };
  }

  _createAdapter(broker, scope) {
    if (!scope?.userId || !scope?.tenantId) {
      throw new ExecutionServiceError("Authenticated tenant and user scope is required for broker access.", { code: "EXECUTION_SCOPE_REQUIRED", httpStatus: 401 });
    }
    const registeredFactory = this.adapterRegistry.get(broker);
    return registeredFactory ? registeredFactory(scope) : this.adapterFactory(broker, scope);
  }

  _checkBroker(broker) {
    const name = String(broker ?? "fyers").trim().toLowerCase();
    if (!SUPPORTED_READ_BROKERS.includes(name) && !this.adapterRegistry.has(name)) {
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
    store.closeOldOrders(name, scopedAccountKey, this.clock());
    this._checkUnconfirmedOrders(name, scope, accountKey, scopedAccountKey);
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

  // Orders still unconfirmed after 90 seconds: check the order book in the background, at most once a minute.
  _checkUnconfirmedOrders(broker, scope, accountKey, scopedAccountKey) {
    const store = this._store();
    const now = this.clock();
    const waiting = store.getUnconfirmedOrders(broker, scopedAccountKey).filter((order) => now - Date.parse(order.createdAt) > 90_000);
    const key = `${broker}:${scopedAccountKey}`;
    if (!waiting.length || now - (this.lastUnconfirmedCheck.get(key) ?? 0) < 60_000) return;
    this.lastUnconfirmedCheck.set(key, now);
    void (async () => {
      let book = null;
      try {
        const adapter = this._createAdapter(broker, { ...scope, accountKey: String(accountKey ?? "primary") });
        const rows = await readWithDeadline(() => adapter.getOrders(), "orders");
        if (Array.isArray(rows)) {
          store.upsertBrokerOrders(broker, scopedAccountKey, rows, new Date().toISOString());
          book = rows;
        }
      } catch (error) {
        console.warn(`${new Date().toISOString()} [LIVE ORDER] broker=${broker} order book check failed code=${error?.code ?? "UNKNOWN"}`);
      }
      for (const order of waiting) store.resolveUnconfirmedOrder(broker, scopedAccountKey, order.recordKey, book);
    })().catch((error) => console.warn(`${new Date().toISOString()} [LIVE ORDER] unconfirmed order check failed: ${error?.message ?? error}`));
  }

  // The broker gave no clear answer: look for the order in the order book a few times.
  async _confirmWithBroker(broker, scopedAccountKey, recordKey, adapter, brokerReply) {
    const store = this._store();
    let book = null;
    for (const delayMs of this.confirmDelaysMs) {
      await new Promise((resolve) => setTimeout(resolve, delayMs));
      try {
        const rows = await readWithDeadline(() => adapter.getOrders(), "orders");
        book = Array.isArray(rows) ? rows : null;
        if (book) store.upsertBrokerOrders(broker, scopedAccountKey, book, new Date().toISOString());
      } catch {
        book = null;
      }
      if (!book) continue;
      const found = store.resolveUnconfirmedOrder(broker, scopedAccountKey, recordKey, book, { final: false });
      if (found.outcome === "FOUND") return found;
    }
    return store.resolveUnconfirmedOrder(broker, scopedAccountKey, recordKey, book, { brokerReply });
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
      adapter = this._createAdapter(broker, { ...scope, accountKey: String(accountKey ?? "primary") });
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
    try { adapter = this._createAdapter(name, { ...scope, accountKey: String(accountKey ?? "primary") }); }
    catch (error) { return { broker: name, apiReachable: false, status: "SESSION_UNAVAILABLE", code: error?.code ?? "BROKER_ADAPTER_INIT_FAILED", message: "Broker adapter could not be initialized for this user and tenant." }; }
    try {
      const orders = await adapter.getOrders();
      return { broker: name, apiReachable: true, status: "AUTHENTICATED_API_REACHABLE", ordersCount: Array.isArray(orders) ? orders.length : 0, checkedAt: new Date(this.clock()).toISOString() };
    } catch (error) {
      const code = String(error?.code ?? "BROKER_API_FAILED");
      const status = ["BROKER_NOT_AUTHENTICATED", "EXECUTION_SCOPE_REQUIRED"].includes(code) ? "LOGIN_REQUIRED" : ["BROKER_NETWORK_ERROR", "BROKER_TIMEOUT"].includes(code) ? "API_UNREACHABLE" : "AUTHENTICATED_OR_CONFIGURED_API_OPERATION_FAILED";
      return { broker: name, apiReachable: false, status, code, message: String(error?.message ?? "Broker health check failed."), checkedAt: new Date(this.clock()).toISOString() };
    }
  }

  async createPaperOrder({ broker = "fyers", order = {}, scope, accountKey = "primary", priceProvider = null } = {}) {
    const name = this._checkBroker(broker);
    const validated = validateOrderIntent(order);
    const scopedAccountKey = `paper:${resolveScopedAccountKey(scope, accountKey)}`;
    const store = this._store();
    const created = store.createPaperOrder(name, scopedAccountKey, validated);
    if (created.idempotentReplay) return { success: true, broker: name, mode: "paper", idempotentReplay: true, order: created.order, message: "Existing paper order returned; no duplicate created." };
    let fillFailureMessage = "The order has not filled yet; it remains working until a verified executable price is available.";
    try { await ensurePaperOrderTickSubscription(name, { ...created.order, instrumentId: validated.instrumentId }, scope, accountKey); }
    catch (error) { fillFailureMessage = `The live option quote stream could not be started: ${String(error?.message ?? "unknown feed error")}`; }

    // A paper fill is only possible with a server-side, validated quote provider.
    // No client-supplied price is trusted and missing/stale prices leave the order open.
    const resolvePrice = typeof priceProvider === "function" ? priceProvider : async ({ broker, symbol, exchange, scope, accountKey }) => {
      const adapter = this._createAdapter(broker, { ...scope, accountKey: String(accountKey ?? "primary") });
      if (typeof adapter?.getQuote !== "function") return null;
      return adapter.getQuote(symbol, exchange);
    };
    {
      try {
        let quote = null;
        let restQuoteError = "";
        try {
          quote = await resolvePrice({ broker: name, symbol: paperQuoteSymbol(name, { ...validated, instrumentId: validated.instrumentId }), instrumentId: validated.instrumentId, exchange: validated.exchange, scope, accountKey });
        } catch (error) { restQuoteError = String(error?.message ?? "Broker quote request failed."); }
        let quoteAt = Date.parse(quote?.timestamp ?? "");
        const quoteFresh = Number.isFinite(quoteAt) && this.clock() - quoteAt >= 0 && this.clock() - quoteAt <= Number(quote?.maxAgeMs ?? 60_000);
        if (!quoteFresh || !(Number(quote?.price) > 0)) {
          quote = recentScopedTickQuote(name, scope, accountKey, paperQuoteSymbol(name, { ...validated, instrumentId: validated.instrumentId }), validated.exchange,
            validated.instrumentId || paperOrderTickInstrumentId(name, { ...created.order, instrumentId: validated.instrumentId }, scope, accountKey));
          quoteAt = Date.parse(quote?.timestamp ?? "");
        }
        if (!quote) throw new ExecutionServiceError(`No fresh verified quote is available for this exact contract; the Paper order remains unfilled.${restQuoteError ? ` Broker quote detail: ${restQuoteError}` : " The exact-contract stream has not delivered a fresh tick yet."}`, { code: "PAPER_QUOTE_UNAVAILABLE", httpStatus: 502 });
        const price = Number(quote?.price);
        const fresh = Number.isFinite(quoteAt) && this.clock() - quoteAt >= 0 && this.clock() - quoteAt <= Number(quote?.maxAgeMs ?? 60_000);
        if (Number.isFinite(price) && price > 0 && fresh) {
          const marketable = validated.orderType === "MARKET" ||
            (validated.side === "BUY" && validated.orderType === "LIMIT" && validated.limitPrice >= price) ||
            (validated.side === "SELL" && validated.orderType === "LIMIT" && validated.limitPrice <= price);
          if (marketable) {
            const perTick = positiveLimit("AJ_PAPER_MAX_FILL_QUANTITY_PER_TICK", 1000);
            const fillQuantity = Math.min(validated.quantity, perTick, Math.max(0, Math.trunc(Number(quote.fillableQuantity ?? validated.quantity))));
            if (fillQuantity > 0) {
              const updatedOrder = store.applyPaperFill(name, scopedAccountKey, created.order.recordKey, fillQuantity, price, quote.timestamp);
              if (["FILLED", "CANCELLED", "REJECTED", "EXPIRED"].includes(String(updatedOrder?.status).toUpperCase())) releasePaperOrderTickSubscription(name, created.order, scope, accountKey);
            }
            else fillFailureMessage = "The verified quote had no executable quantity; the order remains working without a fill.";
          }
        }
      } catch (error) {
        // Price feed errors do not reject or fabricate fills; the accepted paper order remains OPEN.
        fillFailureMessage = String(error?.message ?? "A verified price was unavailable; the order remains working without a fill.");
        store.recordPaperEvent(name, scopedAccountKey, created.order.recordKey, "PRICE_SOURCE_UNAVAILABLE", { code: String(error?.code ?? "PAPER_PRICE_UNAVAILABLE") });
      }
    }
    const orderResult = store.getPaperOrder(name, scopedAccountKey, created.order.recordKey);
    const message = Number(orderResult?.filledQuantity) > 0
      ? `Paper order filled ${orderResult.filledQuantity} units at ₹${Number(orderResult.averageFillPrice).toFixed(2)}.`
      : String(orderResult?.status).toUpperCase() === "REJECTED"
        ? String(orderResult?.statusMessage || "Paper order rejected by the simulated account checks.")
        : `Paper order accepted but not executed: ${fillFailureMessage}`;
    return { success: true, broker: name, mode: "paper", idempotentReplay: false, order: orderResult, message };
  }

  closePaperPositionAtLastMark({ broker = "fyers", positionKey, order = {}, scope, accountKey = "primary" } = {}) {
    const name = this._checkBroker(broker);
    const scopedAccountKey = `paper:${resolveScopedAccountKey(scope, accountKey)}`;
    const store = this._store();
    const position = store.getPaperSnapshot(name, scopedAccountKey).positions.find(row => String(row.positionKey) === String(positionKey));
    if (!position || !Number(position.netQuantity)) {
      throw new ExecutionServiceError("The Paper position is no longer open.", { code: "PAPER_POSITION_NOT_OPEN", httpStatus: 409 });
    }
    const mark = Number(position.lastPrice) > 0 ? Number(position.lastPrice) : Number(position.averagePrice);
    if (!Number.isFinite(mark) || mark <= 0) {
      throw new ExecutionServiceError("This Paper position has no recorded mark or entry price, so it cannot be closed safely after hours.", { code: "PAPER_EXIT_PRICE_UNAVAILABLE", httpStatus: 422 });
    }
    const validated = validateOrderIntent(order);
    const created = store.createPaperOrder(name, scopedAccountKey, validated);
    if (!created.idempotentReplay) {
      const now = new Date(this.clock()).toISOString();
      store.applyPaperFill(name, scopedAccountKey, created.order.recordKey, Math.abs(Number(position.netQuantity)), mark, now, now);
      releasePaperOrderTickSubscription(name, created.order, scope, accountKey);
      releasePaperOrderTickSubscription(name, { recordKey: position.positionKey }, scope, accountKey);
      store.recordPaperEvent(name, scopedAccountKey, created.order.recordKey, "PAPER_AFTER_HOURS_MARK_EXIT", {
        positionKey: position.positionKey,
        price: mark,
        priceSource: Number(position.lastPrice) > 0 ? "LAST_STORED_MARK" : "AVERAGE_ENTRY_FALLBACK",
      }, "OPEN", "FILLED", now);
    }
    return {
      success: true,
      broker: name,
      mode: "paper",
      order: store.getPaperOrder(name, scopedAccountKey, created.order.recordKey),
      message: `Paper position closed at the last stored mark ₹${mark.toFixed(2)}; this is a simulated after-hours mark, not a live market fill.`,
    };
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
          account: paperData.account,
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
  async getQuoteFor(broker = "fyers", { symbol, exchange = "NSE", scope, accountKey = "primary", allowStale = false } = {}) {
    const name = this._checkBroker(broker);
    const clean = String(symbol ?? "").trim();
    if (!clean) throw new ExecutionServiceError("A symbol is required.", { code: "SYMBOL_REQUIRED", httpStatus: 400 });
    const adapter = this._createAdapter(name, { ...scope, accountKey: String(accountKey ?? "primary") });
    if (typeof adapter?.getQuote !== "function") {
      throw new ExecutionServiceError("This broker adapter cannot supply quotes.", { code: "BROKER_QUOTE_UNAVAILABLE", httpStatus: 501 });
    }
    const quote = await readWithDeadline(() => adapter.getQuote(clean, exchange, { allowStale: allowStale === true }), "quote", positiveLimit("AJ_EXECUTION_QUOTE_TIMEOUT_MS", 6_000));
    const price = Number(quote?.price);
    if (!Number.isFinite(price) || price <= 0) throw new ExecutionServiceError("No valid price was returned for this instrument.", { code: "QUOTE_UNAVAILABLE", httpStatus: 502 });
    // A listed option may have no trade every few seconds even while its market is
    // open. Keep proposal valuation fresh to one minute by default; paper/live fill
    // paths apply their stricter execution-time freshness checks separately.
    return { success: true, broker: name, symbol: clean, exchange, price, timestamp: quote?.timestamp ?? null, source: quote?.source ?? "BROKER_QUOTES_API", maxAgeMs: quote?.maxAgeMs ?? 60_000 };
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

  setPaperStartingCapital({ broker = "fyers", startingCapital, scope, accountKey = "primary" } = {}) {
    const name = this._checkBroker(broker);
    const scopedAccountKey = `paper:${resolveScopedAccountKey(scope, accountKey)}`;
    const value = Number(startingCapital);
    if (!Number.isFinite(value) || value < 1 || value > 100_000_000) throw new ExecutionServiceError("Paper starting capital must be between ₹1 and ₹10 crore.", { code: "INVALID_PAPER_CAPITAL", httpStatus: 400 });
    return this._store().setPaperStartingCapital(name, scopedAccountKey, value);
  }

  queuePaperSnapshotRefresh(broker = "fyers", { scope, accountKey = "primary" } = {}) {
    const name = this._checkBroker(broker);
    const scopedAccountKey = resolveScopedAccountKey(scope, accountKey);
    const key = `${name}:${scopedAccountKey}`;
    if (this.inFlightPaperRefresh.has(key)) return false;
    const now = this.clock();
    const cooldownMs = positiveLimit("AJ_PAPER_REFRESH_INTERVAL_MS", 5_000);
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
    const store = this._store();
    const before = store.getPaperSnapshot(name, scopedAccountKey);
    const openOrders = before.orders.filter((item) => ["OPEN", "PARTIALLY_FILLED"].includes(String(item.status).toUpperCase()));
    const positionSubscriptions = before.positions.map((position) => ({
      recordKey: position.positionKey,
      symbol: position.symbol,
      brokerSymbol: position.brokerSymbol,
      instrumentId: position.instrumentId,
      exchange: position.exchange,
    }));
    await Promise.allSettled([...openOrders, ...positionSubscriptions].map((item) => ensurePaperOrderTickSubscription(name, item, scope, accountKey)));
    const quoteTargets = [...openOrders, ...before.positions.map((position) => ({ ...position, recordKey: position.positionKey }))];
    const quoteSymbols = [...new Set(quoteTargets.map((item) => paperQuoteSymbol(name, item)).filter(Boolean))];
    let quotes = new Map();
    if (quoteSymbols.length) {
      try {
        const adapter = this._createAdapter(name, { ...scope, accountKey: String(accountKey ?? "primary") });
        if (typeof adapter?.getQuotes === "function") {
          const result = await readWithDeadline(
            () => adapter.getQuotes(quoteSymbols.slice(0, 50)),
            "paper bulk quotes",
            positiveLimit("AJ_PAPER_BULK_QUOTE_TIMEOUT_MS", 5_000),
          );
          if (result instanceof Map) quotes = result;
        } else if (typeof adapter?.getQuote === "function") {
          // Bounded parallel reads replace the old serial loop (up to 50 * 7.5s).
          const targets = quoteTargets.slice(0, 50);
          const concurrency = 10;
          for (let offset = 0; offset < targets.length; offset += concurrency) {
            const batch = targets.slice(offset, offset + concurrency);
            const results = await Promise.allSettled(batch.map(async (target) => {
              const symbol = paperQuoteSymbol(name, target);
              const quote = await readWithDeadline(
                () => name === "indstocks" ? adapter.getQuote(symbol) : adapter.getQuote(symbol, target.exchange),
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
    for (const order of openOrders) {
      const quoteSymbol = paperQuoteSymbol(name, order);
      let quote = quotes.get(String(quoteSymbol).toUpperCase());
      const restQuoteAt = Date.parse(quote?.timestamp ?? "");
      const quoteFresh = Number.isFinite(restQuoteAt) && this.clock() - restQuoteAt >= 0 && this.clock() - restQuoteAt <= Number(quote?.maxAgeMs ?? 60_000);
      if (!quoteFresh || !(Number(quote?.price) > 0)) quote = recentScopedTickQuote(name, scope, accountKey, quoteSymbol, order.exchange, order.instrumentId || paperOrderTickInstrumentId(name, order, scope, accountKey));
      const price = Number(quote?.price), quoteAt = Date.parse(quote?.timestamp ?? "");
      const fresh = Number.isFinite(quoteAt) && this.clock() - quoteAt >= 0 && this.clock() - quoteAt <= Number(quote?.maxAgeMs ?? 60_000);
      if (!fresh || !Number.isFinite(price) || price <= 0) continue;
      const marketable = order.orderType === "MARKET" || (order.side === "BUY" && order.orderType === "LIMIT" && Number(order.limitPrice) >= price) || (order.side === "SELL" && order.orderType === "LIMIT" && Number(order.limitPrice) <= price);
      if (marketable) {
        const perTick = positiveLimit("AJ_PAPER_MAX_FILL_QUANTITY_PER_TICK", 1000);
        const updatedOrder = store.applyPaperFill(name, scopedAccountKey, order.recordKey, Math.min(order.remainingQuantity, perTick), price, quote.timestamp);
        if (["FILLED", "CANCELLED", "REJECTED", "EXPIRED"].includes(String(updatedOrder?.status).toUpperCase())) releasePaperOrderTickSubscription(name, order, scope, accountKey);
      }
      store.markPaperPosition(name, scopedAccountKey, [order.symbol, order.exchange, order.product].join("|"), price);
    }
    for (const position of before.positions) {
      const quoteSymbol = paperQuoteSymbol(name, position);
      let quote = quotes.get(String(quoteSymbol).toUpperCase());
      const restQuoteAt = Date.parse(quote?.timestamp ?? "");
      const quoteFresh = Number.isFinite(restQuoteAt) && this.clock() - restQuoteAt >= 0 && this.clock() - restQuoteAt <= Number(quote?.maxAgeMs ?? 60_000);
      if (!quoteFresh || !(Number(quote?.price) > 0)) quote = recentScopedTickQuote(name, scope, accountKey, quoteSymbol, position.exchange, position.instrumentId || paperOrderTickInstrumentId(name, { recordKey: position.positionKey, instrumentId: position.instrumentId }, scope, accountKey));
      const price = Number(quote?.price), quoteAt = Date.parse(quote?.timestamp ?? "");
      const fresh = Number.isFinite(price) && price > 0 && Number.isFinite(quoteAt) && this.clock() - quoteAt >= 0 && this.clock() - quoteAt <= Number(quote?.maxAgeMs ?? 60_000);
      if (!fresh) continue;
      store.markPaperPosition(name, scopedAccountKey, position.positionKey, price);
      const current = store.getPaperSnapshot(name, scopedAccountKey).positions.find((item) => item.positionKey === position.positionKey);
      if (!current) continue;
      // Paper ledger snapshots flatten risk_json onto each position. Read both
      // supported shapes so monitoring sees the persisted stop/target fields.
      const risk = paperRiskFromPosition(current);
      const qty = Number(current.netQuantity), isLong = qty > 0;
      const distance = Number(risk.trailingDistance);
      if (distance > 0 && risk.stopLossArmed === true) {
        const watermark = Number(risk.highWatermark);
        const nextWatermark = isLong ? Math.max(Number.isFinite(watermark) ? watermark : Number(current.averagePrice), price) : Math.min(Number.isFinite(watermark) ? watermark : Number(current.averagePrice), price);
        const oldStop = Number(risk.stopLoss);
        const nextStop = isLong ? Math.max(Number.isFinite(oldStop) ? oldStop : 0, nextWatermark - distance) : Math.min(Number.isFinite(oldStop) ? oldStop : Number.POSITIVE_INFINITY, nextWatermark + distance);
        if (nextWatermark !== watermark || nextStop !== oldStop) { risk.highWatermark = nextWatermark; risk.stopLoss = nextStop; store.setPaperPositionRisk(name, scopedAccountKey, position.positionKey, risk); }
      }
      const stop = Number(risk.stopLoss);
      const stopHit = risk.stopLossArmed === true && Number.isFinite(stop) && stop > 0 && (isLong ? price <= stop : price >= stop);
      const hitTargets = (Array.isArray(risk.hitTargets) ? risk.hitTargets : []).map(Number);
      const targetLevels = [1, 2, 3].map((n) => ({ n, price: Number(risk[`tp${n}`]), lots: Number(risk[`tp${n}Lots`]), armed: risk[`tp${n}Armed`] === true })).filter((level) => level.armed && Number.isFinite(level.price) && level.price > 0 && Number.isInteger(level.lots) && level.lots > 0 && !hitTargets.includes(level.n));
      const reached = targetLevels.filter((level) => isLong ? price >= level.price : price <= level.price).sort((a, b) => isLong ? a.price - b.price : b.price - a.price)[0];
      if (!stopHit && !reached) continue;
      const exiting = Math.abs(Number(current.netQuantity));
      const initial = Math.max(1, Math.trunc(Number(risk.initialQuantity) || exiting));
      const lotSize = Math.max(1, Math.trunc(Number(risk.lotSize) || 1));
      const initialLots = Math.max(1, Math.ceil(initial / lotSize));
      const remainingLots = Math.max(1, Math.ceil(exiting / lotSize));
      const configuredTargetLots = Number(risk[`tp${reached?.n}Lots`]);
      const targetLots = stopHit
        ? remainingLots
        : Number.isInteger(configuredTargetLots) && configuredTargetLots >= 0
          ? configuredTargetLots
          : (initialLots <= 1 || reached.n === 3 ? remainingLots : Math.max(1, Math.ceil(remainingLots / (4 - reached.n))));
      if (!stopHit && targetLots === 0) {
        risk.hitTargets = [...hitTargets, reached.n]; risk[`tp${reached.n}Lots`] = 0;
        store.setPaperPositionRisk(name, scopedAccountKey, position.positionKey, risk);
        continue;
      }
      const exitQuantity = stopHit ? exiting : Math.min(exiting, targetLots * lotSize);
      const exitOrder = validateOrderIntent({
        symbol: current.symbol, brokerSymbol: current.brokerSymbol, instrumentId: current.instrumentId,
        exchange: current.exchange, product: current.product, side: isLong ? "SELL" : "BUY", orderType: "MARKET", quantity: exitQuantity,
        lotSize,
        clientRequestId: `AJPR-${name.toUpperCase()}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      });
      const created = store.createPaperOrder(name, scopedAccountKey, exitOrder);
      store.applyPaperFill(name, scopedAccountKey, created.order.recordKey, exitQuantity, price, quote.timestamp);
      if (stopHit) {
        risk.stopEvents = [...(Array.isArray(risk.stopEvents) ? risk.stopEvents : []), { price, quantity: exitQuantity, time: quote.timestamp || new Date(this.clock()).toISOString() }];
      } else {
        risk.hitTargets = [...hitTargets, reached.n]; risk[`tp${reached.n}Lots`] = 0;
        risk.targetEvents = [...(Array.isArray(risk.targetEvents) ? risk.targetEvents : []), { target: reached.n, targetPrice: reached.price, price, quantity: exitQuantity, time: quote.timestamp || new Date(this.clock()).toISOString() }];
      }
      store.setPaperPositionRisk(name, scopedAccountKey, position.positionKey, risk);
      store.recordPaperEvent(name, scopedAccountKey, created.order.recordKey, stopHit ? "PAPER_STOP_EXIT" : "PAPER_TARGET_EXIT", { positionKey: position.positionKey, price, level: stopHit ? "SL" : `TP${reached.n}` }, "OPEN", "FILLED", new Date(this.clock()).toISOString());
      if (!store.getPaperSnapshot(name, scopedAccountKey).positions.some((item) => item.positionKey === position.positionKey)) {
        releasePaperOrderTickSubscription(name, { recordKey: position.positionKey }, scope, accountKey);
      }
    }
    return { success: true, broker: name, mode: "PAPER_SIMULATION", readOnly: true, accountKey: String(accountKey ?? "primary"), data: store.getPaperSnapshot(name, scopedAccountKey), source: "PAPER_SIMULATION_LEDGER", returnedAt: new Date(this.clock()).toISOString() };
  }

  cancelPaperOrder({ broker = "fyers", orderId, scope, accountKey = "primary" } = {}) {
    const name = this._checkBroker(broker);
    const scopedAccountKey = `paper:${resolveScopedAccountKey(scope, accountKey)}`;
    const store = this._store();
    const current = store.getPaperOrder(name, scopedAccountKey, String(orderId ?? ""));
    const cancelled = store.cancelPaperOrder(name, scopedAccountKey, String(orderId ?? ""));
    if (cancelled) releasePaperOrderTickSubscription(name, current, scope, accountKey);
    return cancelled;
  }

  modifyPaperOrder({ broker = "fyers", orderId, changes = {}, scope, accountKey = "primary" } = {}) {
    const name = this._checkBroker(broker);
    const scopedAccountKey = `paper:${resolveScopedAccountKey(scope, accountKey)}`;
    const store = this._store();
    const current = store.getPaperOrder(name, scopedAccountKey, String(orderId ?? ""));
    if (!current) throw new ExecutionServiceError("The paper order does not belong to this user and account.", { code: "PAPER_ORDER_NOT_FOUND", httpStatus: 404 });
    if (!["OPEN", "PARTIALLY_FILLED"].includes(String(current.status).toUpperCase())) throw new ExecutionServiceError("Only open paper orders can be modified.", { code: "PAPER_ORDER_TERMINAL", httpStatus: 409 });
    const nextQuantity = changes.quantity === undefined ? current.quantity : Number(changes.quantity);
    const nextType = String(changes.orderType ?? current.orderType).toUpperCase();
    const nextLimit = changes.limitPrice === undefined ? current.limitPrice : Number(changes.limitPrice);
    const nextTrigger = changes.triggerPrice === undefined ? current.triggerPrice : Number(changes.triggerPrice);
    if (!Number.isInteger(nextQuantity) || nextQuantity < Number(current.filledQuantity || 0) || nextQuantity < 1 || nextQuantity > 1000000) throw new ExecutionServiceError("Paper order quantity must be at least the filled quantity and within the supported range.", { code: "INVALID_QUANTITY", httpStatus: 400 });
    if (!["MARKET", "LIMIT", "SL", "SL-M"].includes(nextType)) throw new ExecutionServiceError("Unsupported paper order type.", { code: "INVALID_ORDER_TYPE", httpStatus: 400 });
    if (nextType === "LIMIT" && !(Number.isFinite(nextLimit) && nextLimit > 0)) throw new ExecutionServiceError("A positive limit price is required.", { code: "INVALID_LIMIT_PRICE", httpStatus: 400 });
    if (["SL", "SL-M"].includes(nextType) && !(Number.isFinite(nextTrigger) && nextTrigger > 0)) throw new ExecutionServiceError("A positive trigger price is required.", { code: "INVALID_TRIGGER_PRICE", httpStatus: 400 });
    return store.modifyPaperOrder(name, scopedAccountKey, String(orderId ?? ""), { quantity: nextQuantity, orderType: nextType, limitPrice: nextLimit, triggerPrice: nextTrigger });
  }

  setPaperPositionRisk({ broker = "fyers", positionKey, risk = {}, scope, accountKey = "primary" } = {}) {
    const name = this._checkBroker(broker);
    const scopedAccountKey = `paper:${resolveScopedAccountKey(scope, accountKey)}`;
    const position = this._store().getPaperSnapshot(name, scopedAccountKey).positions.find((item) => item.positionKey === String(positionKey ?? ""));
    if (!position) throw new ExecutionServiceError("The paper position is no longer open.", { code: "PAPER_POSITION_NOT_OPEN", httpStatus: 409 });
    const signedQty = Number(position.netQuantity), entry = Number(position.averagePrice), isLong = signedQty > 0;
    const clean = paperRiskFromPosition(position);
    for (const field of ["stopLoss", "tp1", "tp2", "tp3", "trailingDistance", "lotSize"]) {
      if (risk[field] === undefined) continue;
      if (risk[field] === null || risk[field] === "") { delete clean[field]; continue; }
      const value = Number(risk[field]);
      if (!Number.isFinite(value) || value <= 0) throw new ExecutionServiceError(`${field} must be a positive number.`, { code: "INVALID_PAPER_RISK_LEVEL", httpStatus: 400 });
      if (field === "lotSize" && !Number.isInteger(value)) throw new ExecutionServiceError("lotSize must be a whole number.", { code: "INVALID_PAPER_LOT_SIZE", httpStatus: 400 });
      clean[field] = value;
    }
    for (const field of ["stopLossArmed", "tp1Armed", "tp2Armed", "tp3Armed"]) {
      if (risk[field] !== undefined) {
        if (typeof risk[field] !== "boolean") throw new ExecutionServiceError(`${field} must be a boolean.`, { code: "INVALID_PAPER_RISK_ARMED", httpStatus: 400 });
        clean[field] = risk[field];
      }
    }
    const currentMarketPrice = Number(position.lastPrice) || entry;
    if (clean.stopLossArmed === true && clean.stopLoss !== undefined && (isLong ? clean.stopLoss >= currentMarketPrice : clean.stopLoss <= currentMarketPrice)) throw new ExecutionServiceError("The armed stop loss must remain on the protective side of the current market price. A profit-locking stop may be beyond average entry.", { code: "INVALID_PAPER_STOP", httpStatus: 422 });
    const targets = [1, 2, 3].filter(n => clean[`tp${n}Armed`] === true).map(n => Number(clean[`tp${n}`])).filter(Number.isFinite);
    if (targets.some((value) => isLong ? value <= entry : value >= entry)) throw new ExecutionServiceError("Armed profit targets must be beyond average entry in the position direction.", { code: "INVALID_PAPER_TARGET", httpStatus: 422 });
    // TP1/TP2/TP3 are independent partial exits.
    // Each must remain on the profitable side of entry, but their prices need not
    // be numerically ordered by target number. Quantity protection remains below.
    const allocationFields = ["tp1Lots", "tp2Lots", "tp3Lots"];
    if (risk.tpAllocationWeights !== undefined) {
      const weights = risk.tpAllocationWeights;
      if (!weights || !["tp1", "tp2", "tp3"].every((key) => Number.isInteger(Number(weights[key])) && Number(weights[key]) >= 1 && Number(weights[key]) <= 100)) {
        throw new ExecutionServiceError("Target allocation weights must be whole numbers from 1 to 100.", { code: "INVALID_PAPER_TARGET_WEIGHTS", httpStatus: 422 });
      }
      clean.tpAllocationWeights = { tp1: Number(weights.tp1), tp2: Number(weights.tp2), tp3: Number(weights.tp3) };
    }
    if (allocationFields.some((field) => risk[field] !== undefined) || risk.tpAllocationWeights !== undefined) {
      const lotSize = Math.max(1, Math.trunc(Number(clean.lotSize) || 1));
      const remainingLots = Math.max(1, Math.ceil(Math.abs(signedQty) / lotSize));
      const completedTargets = new Set((Array.isArray(clean.hitTargets) ? clean.hitTargets : []).map(Number));
      if (risk.tpAllocationWeights !== undefined && !allocationFields.some((field) => risk[field] !== undefined)) {
        const allocated = allocatePaperTargetLots(remainingLots, completedTargets, clean.tpAllocationWeights);
        clean.tp1Lots = allocated[0]; clean.tp2Lots = allocated[1]; clean.tp3Lots = allocated[2];
        clean.targetAllocationMode = "WEIGHTED";
      }
      for (const field of allocationFields) {
        const value = Number(risk[field] !== undefined ? risk[field] : clean[field]);
        if (!Number.isInteger(value) || value < 0) throw new ExecutionServiceError(`${field} must be a non-negative whole number.`, { code: "INVALID_PAPER_TARGET_ALLOCATION", httpStatus: 400 });
        clean[field] = value;
      }
      const allocation = [clean.tp1Lots, clean.tp2Lots, clean.tp3Lots];
      const activeTargets = [1, 2, 3].filter((target) => !completedTargets.has(target));
      const requiredTargets = activeTargets.slice(0, Math.min(activeTargets.length, remainingLots));
      if (allocationFields.some((field) => risk[field] !== undefined)) clean.targetAllocationMode = "CUSTOM";
      if (allocation.reduce((sum, value) => sum + value, 0) !== remainingLots ||
        allocation.some((value, index) => completedTargets.has(index + 1) ? value !== 0 :
          (requiredTargets.includes(index + 1) ? value < 1 : value !== 0))) {
        throw new ExecutionServiceError(`Allocate exactly ${remainingLots} remaining lot(s) across uncompleted targets only.`, { code: "INVALID_PAPER_TARGET_ALLOCATION", httpStatus: 422 });
      }
    }
    clean.initialQuantity = Math.max(1, Math.trunc(Number(clean.initialQuantity) || Math.abs(signedQty)));
    clean.hitTargets = Array.isArray(clean.hitTargets) ? clean.hitTargets : [];
    // Preserve the best favorable price watermark while trailing remains enabled.
    // Re-saving an unrelated TP/SL field must never reset the trailing reference.
    if (clean.trailingDistance > 0) {
      const wasTrailingEnabled = Number(position.trailingDistance) > 0;
      const existingWatermark = Number(clean.highWatermark);
      if (!wasTrailingEnabled || !Number.isFinite(existingWatermark) || existingWatermark <= 0) {
        clean.highWatermark = Number(position.lastPrice) > 0 ? Number(position.lastPrice) : entry;
      }
    } else {
      delete clean.highWatermark;
    }
    return this._store().setPaperPositionRisk(name, scopedAccountKey, String(positionKey), clean);
  }

  async submitLiveOrder({ broker = "fyers", order = {}, scope, accountKey = "primary", idempotencyKey, liveGateEnabled = false, positionExitReferencePrice = null } = {}) {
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
    const adapter = this._createAdapter(name, { ...scope, accountKey: String(accountKey ?? "primary") });
    try { assertExecutionAdapterContract(adapter, name); }
    catch (error) { throw new ExecutionServiceError(error.message, { code: error.code ?? "INVALID_ADAPTER_CONTRACT", httpStatus: error.httpStatus ?? 503 }); }
    let referencePrice = validated.limitPrice ?? validated.triggerPrice;
    if (validated.orderType === "MARKET") {
      if (Number.isFinite(Number(positionExitReferencePrice)) && Number(positionExitReferencePrice) > 0) {
        referencePrice = Number(positionExitReferencePrice);
      } else {
        if (typeof adapter?.getQuote !== "function") throw new ExecutionServiceError("This broker adapter cannot verify a live reference price; market orders are unavailable.", { code: "LIVE_PRICE_CHECK_UNAVAILABLE", httpStatus: 501 });
        let quote;
        try { quote = await adapter.getQuote(paperQuoteSymbol(name, validated), validated.exchange); }
        catch (error) { console.warn(`${new Date().toISOString()} [LIVE QUOTE] broker quote lookup failed broker=${name} exchange=${validated.exchange} code=${error?.code ?? "UNKNOWN"} symbol=${paperQuoteSymbol(name, validated)} instrumentId=${validated.instrumentId ?? ""}; trying the scoped market stream.`); }
        const brokerQuoteAt = Date.parse(quote?.timestamp ?? "");
        const brokerQuoteFresh = Number.isFinite(Number(quote?.price)) && Number(quote.price) > 0 && Number.isFinite(brokerQuoteAt) && this.clock() - brokerQuoteAt >= 0 && this.clock() - brokerQuoteAt <= Number(quote?.maxAgeMs ?? 15_000);
        if (!brokerQuoteFresh) {
          const quoteSymbol = paperQuoteSymbol(name, validated); // same symbol conversion the paper path uses (for example FYERS needs NSE:SYMBOL)
          const readTick = () => recentScopedTickQuote(name, scope, accountKey, quoteSymbol, validated.exchange, validated.instrumentId || paperOrderTickInstrumentId(name, validated, scope, accountKey));
          quote = readTick();
          if (!quote) {
            // the broker has no usable REST quote for this contract (for example IndStocks BFO options)
            // and nothing is subscribed on this user's scoped feed. Subscribe the exact contract the same way paper orders do,
            // wait briefly for a tick, then release the temporary subscription.
            try {
              await ensurePaperOrderTickSubscription(name, validated, scope, accountKey);
              const tickDeadline = Date.now() + 4000;
              while (!quote && Date.now() < tickDeadline) {
                await new Promise((resolve) => setTimeout(resolve, 200));
                quote = readTick();
              }
            } catch (error) {
              console.warn(`${new Date().toISOString()} [LIVE QUOTE] scoped feed subscription failed broker=${name} exchange=${validated.exchange} code=${error?.code ?? "FEED_SUBSCRIBE_FAILED"}`);
            } finally {
              releasePaperOrderTickSubscription(name, validated, scope, accountKey);
            }
          }
        }
        if (!quote) throw new ExecutionServiceError("A fresh broker quote is required before a market order can pass risk checks.", { code: "LIVE_PRICE_UNAVAILABLE", httpStatus: 422 });
        const quoteAt = Date.parse(quote?.timestamp ?? "");
        if (!Number.isFinite(Number(quote?.price)) || Number(quote.price) <= 0 || !Number.isFinite(quoteAt) || this.clock() - quoteAt < 0 || this.clock() - quoteAt > Number(quote?.maxAgeMs ?? 15_000)) throw new ExecutionServiceError("The broker quote is missing, invalid or stale; market order was not submitted.", { code: "LIVE_PRICE_STALE", httpStatus: 422 });
        referencePrice = Number(quote.price);
      }
    }
    if (referencePrice === null || referencePrice === undefined || !Number.isFinite(Number(referencePrice)) || Number(referencePrice) <= 0) throw new ExecutionServiceError("A verified reference price is required for the configured notional risk check.", { code: "LIVE_REFERENCE_PRICE_REQUIRED", httpStatus: 422 });
    // Persist intent before network I/O. A timeout remains SUBMISSION_UNKNOWN and is never blindly retried.
    const intent = store.createLiveOrderIntent(name, scopedAccountKey, validated);
    if (intent.idempotentReplay) return { success: true, broker: name, idempotentReplay: true, order: intent.order, message: "Existing order intent returned; no duplicate submission was made." };
    try {
      const ack = await adapter.placeOrder(validated);
      console.log(`${new Date().toISOString()} [LIVE ORDER] broker=${name} accepted status=${String(ack?.status ?? "UNKNOWN")} brokerOrderId=${String(ack?.brokerOrderId ?? ack?.orderId ?? ack?.id ?? "(none)")}`);
      const updated = store.recordLiveOrderAcknowledgement(name, scopedAccountKey, intent.order.recordKey, ack);
      return { success: true, broker: name, idempotentReplay: false, order: updated, acknowledgement: ack };
    } catch (error) {
      // readable reason + log of the broker actual rejection
      const brokerStatus = Number(error?.httpStatus ?? 502);
      const brokerLabel = String(name).toUpperCase();
      const brokerDetail = String(error?.message ?? "").replace(/\s+/g, " ").trim().slice(0, 240);
      const definiteReject = brokerStatus >= 400 && brokerStatus < 500;
      const readableMessage = !definiteReject
        ? /* translate non-4xx broker responses to meaningful user messages */
        brokerDetail
          ? /no\s+funds|insufficient\s+margin|not\s+enough/.test(brokerDetail)
            ? `${brokerLabel} rejected the order: ${brokerDetail}. Insufficient funds or margin balance.`
            : /ip.*whitelist|static ip|not\s+whitelisted/.test(brokerDetail)
              ? `${brokerLabel} rejected the order: ${brokerDetail}. Save the IP shown in your ${brokerLabel} API settings.`
              : /rate limit|too many requests/.test(brokerDetail)
                ? `${brokerLabel} is rate limiting orders. Wait a few seconds and try again.`
                : /aliceblue.*response.*did not include a broker order ID/i.test(brokerDetail)
                  ? `${brokerLabel} rejected the order: order submission failed. Check AliceBlue API response format.`
                  : /aliceblue/.test(brokerDetail)
                    ? `${brokerLabel} rejected the order: ${brokerDetail}`
                    : `${brokerLabel} rejected the order: ${brokerDetail}`
          : `${brokerLabel} rejected the order. Reconcile the broker order book before attempting another order.`
        : (brokerStatus === 401 || brokerStatus === 403)
          ? `${brokerLabel} refused to place this order (HTTP ${brokerStatus}). Most common causes: the public IP of this server is not whitelisted for order placement at ${brokerLabel}, the access token expired, or the token has no trading permission. Check the static IP and token in your ${brokerLabel} API settings, then reconnect.`
          : brokerStatus === 429
            ? `${brokerLabel} is rate limiting orders (HTTP 429). Wait a few seconds and try again.`
            : /aliceblue/.test(brokerLabel.toLowerCase()) && brokerStatus === 502
              ? `${brokerLabel} rejected the order (HTTP ${brokerStatus}): ${brokerDetail}. Check AliceBlue API response format and order submission format.`
              : /whitelist|static ip|ip address/i.test(brokerDetail)
                ? `${brokerLabel} refused the order (HTTP ${brokerStatus}): ${brokerDetail} Save the IP shown in your ${brokerLabel} API settings. Brokers usually allow IP changes only about once a week, so a fixed IP is the reliable fix.`
                : `${brokerLabel} rejected the order (HTTP ${brokerStatus}${brokerDetail ? `: ${brokerDetail}` : ""}). Common reasons: not enough funds or margin, order type not allowed for this contract, invalid quantity, or market closed.`;
      console.warn(`${new Date().toISOString()} [LIVE ORDER] broker=${name} http=${brokerStatus} code=${error?.code ?? "UNKNOWN"} reject=${definiteReject} detail=${brokerDetail || "(none)"}`);
      store.recordLiveSubmissionError(name, scopedAccountKey, intent.order.recordKey, { code: String(error?.code ?? "BROKER_SUBMISSION_UNCERTAIN"), httpStatus: brokerStatus, message: definiteReject ? readableMessage : `No clear answer from ${brokerLabel}: ${brokerDetail}` });
      let finalMessage = readableMessage;
      if (!definiteReject) {
        const checked = await this._confirmWithBroker(name, scopedAccountKey, intent.order.recordKey, adapter, brokerDetail);
        const found = checked.outcome === "FOUND" ? checked.order : null;
        if (found && found.status !== "REJECTED") {
          return { success: true, broker: name, idempotentReplay: false, order: found, acknowledgement: { brokerOrderId: found.brokerOrderId, status: found.status }, message: `${brokerLabel} has this order. Status: ${found.status}.` };
        }
        finalMessage = checked.order?.statusMessage || readableMessage;
      }
      throw new ExecutionServiceError(finalMessage, { code: error?.code ?? "BROKER_SUBMISSION_UNCERTAIN", httpStatus: brokerStatus });
    }
  }

  async mutateLiveOrder({ broker = "fyers", orderId, operation, changes = {}, scope, accountKey = "primary", liveGateEnabled = false } = {}) {
    const name = this._checkBroker(broker);
    if (!liveGateEnabled) throw new ExecutionServiceError("Quick Trade is disabled for this user, tenant and broker.", { code: "EXECUTION_GATE_DISABLED", httpStatus: 423 });
    const scopedAccountKey = resolveScopedAccountKey(scope, accountKey);
    const store = this._store();
    const owned = store.getOwnedBrokerOrder(name, scopedAccountKey, String(orderId ?? ""));
    if (!owned || !owned.brokerOrderId) throw new ExecutionServiceError("The order does not belong to this authenticated account scope.", { code: "ORDER_NOT_FOUND_IN_SCOPE", httpStatus: 404 });
    if (!["NSE", "BSE", "NFO", "BFO", "MCX", "CDS", "BCD"].includes(String(owned.exchange).toUpperCase())) throw new ExecutionServiceError("The broker order has no verified exchange segment; mutation is held until reconciliation provides complete contract identity.", { code: "ORDER_EXCHANGE_UNVERIFIED", httpStatus: 422 });
    if (["FILLED", "CANCELLED", "REJECTED", "EXPIRED"].includes(String(owned.status).toUpperCase())) throw new ExecutionServiceError("A terminal order cannot be modified or cancelled.", { code: "ORDER_TERMINAL", httpStatus: 409 });
    if (operation !== "cancel" && operation !== "modify") throw new ExecutionServiceError("Unsupported order operation.", { code: "INVALID_ORDER_OPERATION", httpStatus: 400 });
    if (operation === "modify") {
      if (name === "indstocks" && String(owned.orderType).toUpperCase() !== "LIMIT") throw new ExecutionServiceError("INDstocks supports modification of existing LIMIT orders through this integration.", { code: "BROKER_OPERATION_UNAVAILABLE", httpStatus: 501 });
      if (changes.orderType && !["MARKET", "LIMIT", "SL", "SL-M"].includes(String(changes.orderType).toUpperCase())) throw new ExecutionServiceError("Unsupported order type for modification.", { code: "INVALID_ORDER_MODIFICATION", httpStatus: 400 });
      if (name === "indstocks" && changes.orderType && String(changes.orderType).toUpperCase() !== String(owned.orderType).toUpperCase()) throw new ExecutionServiceError("INDstocks does not support changing order type during modification.", { code: "INVALID_ORDER_MODIFICATION", httpStatus: 400 });
      if (changes.quantity !== undefined && (!Number.isInteger(Number(changes.quantity)) || Number(changes.quantity) < 1 || Number(changes.quantity) > 1000000)) throw new ExecutionServiceError("Modified quantity must be a positive integer.", { code: "INVALID_QUANTITY", httpStatus: 400 });
      if (changes.limitPrice !== undefined && (!Number.isFinite(Number(changes.limitPrice)) || Number(changes.limitPrice) <= 0)) throw new ExecutionServiceError("Modified limit price must be positive.", { code: "INVALID_LIMIT_PRICE", httpStatus: 400 });
      if (changes.triggerPrice !== undefined && (!Number.isFinite(Number(changes.triggerPrice)) || Number(changes.triggerPrice) <= 0)) throw new ExecutionServiceError("Modified trigger price must be positive.", { code: "INVALID_TRIGGER_PRICE", httpStatus: 400 });
    }
    const adapter = this._createAdapter(name, { ...scope, accountKey: String(accountKey ?? "primary") });
    try { assertExecutionAdapterContract(adapter, name); }
    catch (error) { throw new ExecutionServiceError(error.message, { code: error.code ?? "INVALID_ADAPTER_CONTRACT", httpStatus: error.httpStatus ?? 503 }); }
    const segment = ["NFO", "BFO"].includes(String(owned.exchange).toUpperCase()) ? "DERIVATIVE" : String(owned.exchange).toUpperCase() === "MCX" ? "COMMODITY" : "EQUITY";
    if (operation === "modify" && name === "indstocks" && String(owned.orderType).toUpperCase() !== "LIMIT") throw new ExecutionServiceError("INDstocks modification is only enabled for existing LIMIT orders in this integration.", { code: "BROKER_OPERATION_UNAVAILABLE", httpStatus: 501 });
    const result = operation === "cancel" ? await adapter.cancelOrder(owned.brokerOrderId, segment) : await adapter.modifyOrder(owned.brokerOrderId, { ...changes, exchange: owned.exchange, symbol: owned.symbol, product: owned.product, quantity: changes.quantity ?? owned.quantity, limitPrice: changes.limitPrice ?? owned.limitPrice, orderType: changes.orderType ?? owned.orderType });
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
