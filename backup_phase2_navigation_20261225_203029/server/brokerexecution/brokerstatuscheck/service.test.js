//================================================================
// File : server/brokerexecution/brokerstatuscheck/service.test.js
//================================================================
import test from "node:test";
import assert from "node:assert/strict";
import { ExecutionService } from "../service.js";

function makeStore(seed = {}) {
  const state = {
    orders: [...(seed.orders ?? [])],
    trades: [...(seed.trades ?? [])],
    positions: [...(seed.positions ?? [])],
    sync: [...(seed.sync ?? [])],
  };
  return {
    state,
    getOrders: () => [...state.orders],
    getTrades: () => [...state.trades],
    getPositions: (_broker, _account, options = {}) => options.includeFlat ? [...state.positions] : state.positions.filter((p) => p.isOpen),
    getSyncState: () => [...state.sync],
    upsertBrokerOrders: (_broker, _account, rows) => { state.orders = [...rows]; return rows.length; },
    upsertBrokerTrades: (_broker, _account, rows) => { state.trades = [...rows]; return rows.length; },
    replacePositionSnapshot: (_broker, _account, rows) => { state.positions = [...rows]; return rows.length; },
    updateSyncState: (next) => {
      const current = state.sync.find((row) => row.resource === next.resource);
      if (current) {
        current.lastAttemptAt = next.attemptedAt;
        current.lastErrorCode = next.success ? null : next.errorCode;
        current.lastErrorMessage = next.success ? null : next.errorMessage;
        current.recordCount = next.recordCount ?? current.recordCount;
        if (next.success) current.lastSuccessAt = next.attemptedAt;
      } else {
        state.sync.push({
          resource: next.resource,
          lastAttemptAt: next.attemptedAt,
          lastSuccessAt: next.success ? next.attemptedAt : null,
          lastErrorCode: next.success ? null : next.errorCode,
          lastErrorMessage: next.success ? null : next.errorMessage,
          recordCount: next.recordCount,
        });
      }
    },
    createDryRunOrder: (_broker, _accountKey, order) => ({ order: { ...order, status: "DRY_RUN" }, idempotentReplay: false }),
  };
}

test("one failed broker resource does not replace the prior saved snapshot with an empty list", async () => {
  const previousPosition = { symbol: "NFO:ABC", netQuantity: 25, averagePrice: 100, ltp: 102, brokerReportedPnl: 50, estimatedOpenPnl: 50, pnl: 50, pnlSource: "BROKER_REPORTED", isOpen: true, isActive: true };
  const store = makeStore({ positions: [previousPosition] });
  const service = new ExecutionService({
    store,
    minimumSyncIntervalMs: 0,
    adapterFactory: () => ({
      broker: "fyers",
      capabilities: { ordersRead: true, tradesRead: true, positionsRead: true },
      getOrders: async () => [{ brokerOrderId: "O-1", symbol: "NFO:ABC", status: "OPEN", quantity: 25, filledQuantity: 0 }],
      getTrades: async () => { throw Object.assign(new Error("timeout"), { code: "BROKER_TIMEOUT", httpStatus: 502 }); },
      getPositions: async () => { throw Object.assign(new Error("positions timeout"), { code: "BROKER_TIMEOUT", httpStatus: 502 }); },
    }),
  });

  const result = await service.syncSnapshot("fyers", { force: true });
  assert.equal(store.state.orders.length, 1);
  assert.equal(store.state.positions.length, 1);
  assert.equal(store.state.positions[0].symbol, "NFO:ABC");
  assert.equal(result.refresh.hasErrors, true);
  assert.equal(result.refresh.resources.find((item) => item.resource === "positions").status, "error");
  assert.equal(result.data.pnl.brokerReportedPnlTotal, null, "stale P&L is not presented as a fresh complete total");
});

test("sample broker can be registered for scoped reads and removed cleanly", async () => {
  const store = makeStore({
    orders: [],
    trades: [],
    positions: [],
  });
  const scope = { tenantId: "sample-tenant", userId: "sample-user" };
  const service = new ExecutionService({ store, minimumSyncIntervalMs: 0 });
  let factoryScope;
  const remove = service.registerReadAdapter("samplexbroker", (receivedScope) => {
    factoryScope = receivedScope;
    return {
      broker: "samplexbroker",
      capabilities: { ordersRead: true, tradesRead: true, positionsRead: true },
      getOrders: async () => [{ brokerOrderId: "SAMPLE-ORDER-1", symbol: "NSE:DEMO", status: "OPEN", quantity: 1 }],
      getTrades: async () => [],
      getPositions: async () => [],
    };
  });

  try {
    const result = await service.syncSnapshot("samplexbroker", { force: true, scope });
    assert.equal(result.refresh.hasErrors, false);
    assert.equal(result.refresh.resources.every((row) => row.status === "success"), true);
    assert.equal(result.data.orders[0].brokerOrderId, "SAMPLE-ORDER-1");
    assert.equal(factoryScope.tenantId, scope.tenantId);
    assert.equal(factoryScope.userId, scope.userId);
    assert.equal(factoryScope.accountKey, "primary", "adapter receives the requested account selector; storage uses the hashed tenant scope");
  } finally {
    remove();
  }

  assert.throws(
    () => service.getStoredSnapshot("samplexbroker", { scope }),
    (error) => error.code === "BROKER_NOT_SUPPORTED",
    "removing the registration immediately disables the sample broker",
  );
});

test("dry-run intent is explicit and response cannot claim a broker order was submitted", () => {
  const store = makeStore();
  const service = new ExecutionService({ store, accountKey: "test-account" });
  const result = service.createDryRunOrderIntent({
    broker: "fyers",
    order: {
      dryRun: true,
      clientRequestId: "test-signal-001",
      symbol: "NSE:NIFTY26OCT25000CE",
      exchange: "NFO",
      product: "MIS",
      side: "BUY",
      orderType: "MARKET",
      quantity: 75,
    },
  });
  assert.equal(result.success, true);
  assert.equal(result.simulationOnly, true);
  assert.equal(result.liveOrderSubmitted, false);
  assert.equal(result.order.status, "DRY_RUN");
});

test("default FYERS adapter does not use process-wide legacy token for a scoped tenant user", async () => {
  const oldAppId = process.env.FYERS_APP_ID;
  const oldAccessToken = process.env.FYERS_ACCESS_TOKEN;
  process.env.FYERS_APP_ID = "legacy-global-app";
  process.env.FYERS_ACCESS_TOKEN = "legacy-global-token";
  try {
    const store = makeStore();
    const service = new ExecutionService({ store, minimumSyncIntervalMs: 0 });
    const result = await service.syncSnapshot("fyers", {
      force: true,
      scope: { tenantId: "tenant-a", userId: "user-a" },
    });
    assert.equal(result.refresh.hasErrors, true);
    assert.equal(result.refresh.resources.find((row) => row.resource === "orders").error.code, "BROKER_NOT_AUTHENTICATED");
    assert.equal(store.state.orders.length, 0, "global environment token must not produce a tenant snapshot");
  } finally {
    if (oldAppId === undefined) delete process.env.FYERS_APP_ID;
    else process.env.FYERS_APP_ID = oldAppId;
    if (oldAccessToken === undefined) delete process.env.FYERS_ACCESS_TOKEN;
    else process.env.FYERS_ACCESS_TOKEN = oldAccessToken;
  }
});
