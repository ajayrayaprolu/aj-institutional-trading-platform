import test from "node:test";
import assert from "node:assert/strict";
import { ExecutionService, ExecutionServiceError } from "../service.js";

const scope = { tenantId: "tenant-live-test", userId: "user-live-test" };
const request = (overrides = {}) => ({
  confirmLiveOrder: true, clientRequestId: "live-idempotency-test-001", symbol: "NSE:SBIN-EQ", brokerSymbol: "NSE:SBIN-EQ",
  exchange: "NSE", product: "MIS", side: "BUY", orderType: "LIMIT", quantity: 1, limitPrice: 100, ...overrides,
});

function mockStore() {
  const orders = new Map();
  return {
    orders,
    findOrderByClientRequestId(_broker, _account, key) { return orders.get(key) ?? null; },
    createLiveOrderIntent(broker, accountKey, order) {
      const prior = orders.get(order.clientRequestId);
      if (prior) return { order: prior, idempotentReplay: true };
      const created = { broker, accountKey, recordKey: `local:${order.clientRequestId}`, clientRequestId: order.clientRequestId, status: "SUBMITTING", quantity: order.quantity };
      orders.set(order.clientRequestId, created); return { order: created, idempotentReplay: false };
    },
    recordLiveOrderAcknowledgement(_broker, _account, recordKey, ack) { const row = [...orders.values()].find(x => x.recordKey === recordKey); row.status = "OPEN"; row.brokerOrderId = ack.brokerOrderId; return row; },
    recordLiveSubmissionError(_broker, _account, recordKey, error) { const row = [...orders.values()].find(x => x.recordKey === recordKey); row.status = error.httpStatus >= 400 && error.httpStatus < 500 ? "REJECTED" : "SUBMISSION_UNKNOWN"; },
    getOwnedBrokerOrder() { return null; },
  };
}

test("live submission fails closed when the gate or order confirmation is missing", async () => {
  const service = new ExecutionService({ store: mockStore(), adapterFactory: () => ({}) });
  await assert.rejects(service.submitLiveOrder({ broker: "fyers", order: request(), scope, liveGateEnabled: false }), (e) => e instanceof ExecutionServiceError && e.code === "EXECUTION_GATE_DISABLED");
  await assert.rejects(service.submitLiveOrder({ broker: "fyers", order: request({ confirmLiveOrder: false }), scope, liveGateEnabled: true }), (e) => e.code === "LIVE_CONFIRMATION_REQUIRED");
});

test("live submission honors Quick Trade and explicit confirmation without arbitrary configured caps", async () => {
  const previousQty = process.env.AJ_LIVE_MAX_ORDER_QUANTITY, previousNotional = process.env.AJ_LIVE_MAX_ORDER_NOTIONAL;
  process.env.AJ_LIVE_MAX_ORDER_QUANTITY = "1"; process.env.AJ_LIVE_MAX_ORDER_NOTIONAL = "100";
  let sends = 0;
  const adapter = { broker: "fyers", capabilities: { ordersRead: true, tradesRead: true, positionsRead: true, liveSubmit: true, cancel: true, modify: true }, getOrders: async () => [], getTrades: async () => [], getPositions: async () => [], placeOrder: async () => { sends++; return { brokerOrderId: "x" }; }, cancelOrder: async () => ({}), modifyOrder: async () => ({}) };
  const service = new ExecutionService({ store: mockStore(), adapterFactory: () => adapter });
  try {
    const result = await service.submitLiveOrder({ broker: "fyers", order: request({ quantity: 3, limitPrice: 600 }), scope, liveGateEnabled: true });
    assert.equal(result.success, true);
    assert.equal(sends, 1);
  } finally {
    if (previousQty === undefined) delete process.env.AJ_LIVE_MAX_ORDER_QUANTITY; else process.env.AJ_LIVE_MAX_ORDER_QUANTITY = previousQty;
    if (previousNotional === undefined) delete process.env.AJ_LIVE_MAX_ORDER_NOTIONAL; else process.env.AJ_LIVE_MAX_ORDER_NOTIONAL = previousNotional;
  }
});

test("repeated idempotency keys never submit a second live order", async () => {
  const store = mockStore(); let sends = 0;
  const adapter = { broker: "fyers", capabilities: { ordersRead: true, tradesRead: true, positionsRead: true, liveSubmit: true, cancel: true, modify: true }, getOrders: async () => [], getTrades: async () => [], getPositions: async () => [], placeOrder: async () => { sends++; return { brokerOrderId: "broker-123", status: "OPEN" }; }, cancelOrder: async () => ({}), modifyOrder: async () => ({}) };
  const service = new ExecutionService({ store, adapterFactory: () => adapter });
  const first = await service.submitLiveOrder({ broker: "fyers", order: request(), scope, liveGateEnabled: true });
  const second = await service.submitLiveOrder({ broker: "fyers", order: request(), scope, liveGateEnabled: true });
  assert.equal(first.idempotentReplay, false); assert.equal(second.idempotentReplay, true); assert.equal(sends, 1);
});
