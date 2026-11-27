// File : server/brokerexecution/brokerstatuscheck/execution-hardening.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { validateOrderIntent, OrderValidationError } from "../validation.js";
import { mergeOrderState, isTerminalOrderStatus } from "../order-state.js";

const valid = (overrides = {}) => validateOrderIntent({
  symbol: "NSE:SBIN-EQ", brokerSymbol: "NSE:SBIN-EQ", exchange: "NSE", product: "MIS",
  side: "BUY", orderType: "MARKET", quantity: 1, clientRequestId: "req-unique-001", ...overrides,
});

test("order intent requires an idempotency key and a bounded positive quantity", () => {
  assert.equal(valid().quantity, 1);
  assert.throws(() => valid({ clientRequestId: "" }), OrderValidationError);
  assert.throws(() => valid({ quantity: 0 }), OrderValidationError);
  assert.throws(() => valid({ quantity: 1.5 }), OrderValidationError);
});

test("stop-limit requires both a positive trigger and limit price", () => {
  assert.throws(() => valid({ orderType: "SL", triggerPrice: 100 }), /limit price/i);
  assert.equal(valid({ orderType: "SL", triggerPrice: 100, limitPrice: 101 }).orderType, "SL");
});

test("broker reconciliation cannot regress a filled order to open", () => {
  const merged = mergeOrderState({ status: "FILLED", quantity: 2, filledQuantity: 2, remainingQuantity: 0 },
    { status: "OPEN", quantity: 2, filledQuantity: 0, remainingQuantity: 2 });
  assert.equal(merged.status, "FILLED");
  assert.equal(merged.filledQuantity, 2);
  assert.equal(merged.remainingQuantity, 0);
});

test("submission-unknown can reconcile to an acknowledged broker state, but terminal orders stay terminal", () => {
  assert.equal(mergeOrderState({ status: "SUBMISSION_UNKNOWN" }, { status: "OPEN" }).status, "OPEN");
  assert.equal(mergeOrderState({ status: "CANCELLED" }, { status: "OPEN" }).status, "CANCELLED");
  assert.equal(isTerminalOrderStatus("FILLED"), true);
});
