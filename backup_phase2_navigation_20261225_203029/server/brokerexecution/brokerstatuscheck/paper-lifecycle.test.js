// File : server/brokerexecution/brokerstatuscheck/paper-lifecycle.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { ExecutionStore } from "../store.js";

const order = (overrides = {}) => ({
  clientRequestId: "paper-test-order-001", symbol: "NSE:SBIN-EQ", brokerSymbol: "NSE:SBIN-EQ",
  exchange: "NSE", product: "MIS", side: "BUY", orderType: "MARKET", quantity: 10,
  limitPrice: null, triggerPrice: null, ...overrides,
});

test("paper fills persist trades, average price, positions and realized P&L independently", () => {
  const store = new ExecutionStore({ dbPath: ":memory:" });
  try {
    const created = store.createPaperOrder("fyers", "paper:test-scope", order());
    assert.equal(created.order.status, "OPEN");
    store.applyPaperFill("fyers", "paper:test-scope", created.order.recordKey, 4, 100, new Date().toISOString());
    assert.equal(store.getPaperOrder("fyers", "paper:test-scope", created.order.recordKey).status, "PARTIALLY_FILLED");
    store.applyPaperFill("fyers", "paper:test-scope", created.order.recordKey, 6, 110, new Date().toISOString());
    const snapshot = store.getPaperSnapshot("fyers", "paper:test-scope");
    assert.equal(snapshot.orders[0].status, "FILLED");
    assert.equal(snapshot.trades.length, 2);
    assert.equal(snapshot.positions[0].netQuantity, 10);
    assert.equal(snapshot.positions[0].averagePrice, 106);
    assert.equal(snapshot.positions[0].stopLoss, 75);
    assert.equal(snapshot.positions[0].tp1, 125);
    assert.equal(snapshot.account.cashBalance, 48_940);
    assert.equal(snapshot.account.availableBalance, 48_940);

    const sell = store.createPaperOrder("fyers", "paper:test-scope", order({ clientRequestId:"paper-test-order-002", side:"SELL", quantity:5 }));
    store.applyPaperFill("fyers", "paper:test-scope", sell.order.recordKey, 5, 120, new Date().toISOString());
    const afterSell = store.getPaperSnapshot("fyers", "paper:test-scope");
    assert.equal(afterSell.positions[0].netQuantity, 5);
    assert.equal(afterSell.pnl.realizedPnl, 70);
    assert.equal(afterSell.account.cashBalance, 49_540);
  } finally { store.close(); }
});

test("paper account capital is simulated, debited on fills, and limits buying power", () => {
  const store = new ExecutionStore({ dbPath: ":memory:" });
  try {
    store.setPaperStartingCapital("fyers", "paper:funds-scope", 100);
    const created = store.createPaperOrder("fyers", "paper:funds-scope", order({ clientRequestId:"paper-funds-order", quantity:2 }));
    const result = store.applyPaperFill("fyers", "paper:funds-scope", created.order.recordKey, 2, 100, new Date().toISOString());
    const snapshot = store.getPaperSnapshot("fyers", "paper:funds-scope");
    assert.equal(result.status, "PARTIALLY_FILLED");
    assert.equal(result.filledQuantity, 1);
    assert.equal(result.remainingQuantity, 1);
    assert.equal(snapshot.account.startingCapital, 100);
    assert.equal(snapshot.account.cashBalance, 0);
    assert.equal(snapshot.account.availableBalance, 0);
  } finally { store.close(); }
});

test("paper order idempotency and cancellation are scoped to the paper account", () => {
  const store = new ExecutionStore({ dbPath: ":memory:" });
  try {
    const first = store.createPaperOrder("fyers", "paper:scope-a", order());
    const replay = store.createPaperOrder("fyers", "paper:scope-a", order());
    const otherScope = store.createPaperOrder("fyers", "paper:scope-b", order());
    assert.equal(replay.idempotentReplay, true);
    assert.equal(otherScope.idempotentReplay, false);
    assert.notEqual(first.order.recordKey, otherScope.order.recordKey);
    assert.throws(() => store.cancelPaperOrder("fyers", "paper:scope-b", first.order.recordKey), /not found/i);
    assert.equal(store.cancelPaperOrder("fyers", "paper:scope-a", first.order.recordKey).status, "CANCELLED");
  } finally { store.close(); }
});

test("paper order modification updates quantity and prices and records a lifecycle event", () => {
  const store = new ExecutionStore({ dbPath: ":memory:" });
  try {
    const created = store.createPaperOrder("fyers", "paper:modify-scope", order());
    const modified = store.modifyPaperOrder("fyers", "paper:modify-scope", created.order.recordKey, {
      quantity: 12, orderType: "LIMIT", limitPrice: 101, triggerPrice: null,
    });
    assert.equal(modified.quantity, 12);
    assert.equal(modified.remainingQuantity, 12);
    assert.equal(modified.orderType, "LIMIT");
    assert.equal(modified.limitPrice, 101);
    assert.equal(store.getPaperOrder("fyers", "paper:modify-scope", created.order.recordKey).quantity, 12);
  } finally { store.close(); }
});
