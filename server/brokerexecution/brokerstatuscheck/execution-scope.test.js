// File : server/brokerexecution/brokerstatuscheck/execution-scope.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { ExecutionService } from "../service.js";

function makeStore() {
  const calls = [];
  return {
    calls,
    getOrders: (broker, accountKey) => { calls.push(["orders", broker, accountKey]); return []; },
    getTrades: (broker, accountKey) => { calls.push(["trades", broker, accountKey]); return []; },
    getPositions: (broker, accountKey) => { calls.push(["positions", broker, accountKey]); return []; },
    getSyncState: (broker, accountKey) => { calls.push(["sync", broker, accountKey]); return []; },
  };
}

test("execution snapshot storage namespace separates users within a tenant", () => {
  const store = makeStore();
  const service = new ExecutionService({ store });
  service.getStoredSnapshot("fyers", { scope: { tenantId: "tenant-a", userId: "user-a" } });
  service.getStoredSnapshot("fyers", { scope: { tenantId: "tenant-a", userId: "user-b" } });
  const keys = [...new Set(store.calls.filter((x) => x[0] === "orders").map((x) => x[2]))];
  assert.equal(keys.length, 2);
  assert.notEqual(keys[0], keys[1]);
});

test("execution snapshot storage namespace separates tenants and broker records", () => {
  const store = makeStore();
  const service = new ExecutionService({ store });
  service.getStoredSnapshot("fyers", { scope: { tenantId: "tenant-a", userId: "user-a" } });
  service.getStoredSnapshot("fyers", { scope: { tenantId: "tenant-b", userId: "user-a" } });
  service.getStoredSnapshot("indstocks", { scope: { tenantId: "tenant-a", userId: "user-a" } });
  const orderReads = store.calls.filter((x) => x[0] === "orders");
  assert.notEqual(orderReads[0][2], orderReads[1][2]);
  assert.equal(orderReads[0][2], orderReads[2][2]);
  assert.notEqual(orderReads[0][1], orderReads[2][1]);
});

test("execution snapshot rejects a missing authenticated scope", () => {
  const service = new ExecutionService({ store: makeStore() });
  assert.throws(
    () => service.getStoredSnapshot("fyers"),
    (error) => error.code === "EXECUTION_SCOPE_REQUIRED" && error.httpStatus === 401,
  );
});
