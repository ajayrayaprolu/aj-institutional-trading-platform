// File : server/brokerexecution/brokerstatuscheck/paper-quote-freshness.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { ExecutionStore } from "../store.js";
import { ExecutionService } from "../service.js";

const scope = { tenantId: "tenant-paper-freshness", userId: "user-paper-freshness" };
const order = (clientRequestId) => ({
  clientRequestId,
  symbol: "NIFTY 17NOV 25200 CE",
  brokerSymbol: "NFO_40000123",
  instrumentId: "40000123",
  exchange: "NFO",
  product: "MIS",
  side: "BUY",
  orderType: "MARKET",
  quantity: 65,
});

test("paper order fills from a timestamped broker quote up to 60 seconds old", async () => {
  const now = Date.parse("2026-11-17T04:00:30.000Z");
  const store = new ExecutionStore({ dbPath: ":memory:" });
  try {
    const service = new ExecutionService({
      store,
      clock: () => now,
      adapterFactory: () => ({
        getQuote: async () => ({ price: 125.5, timestamp: new Date(now - 30_000).toISOString() }),
      }),
    });
    const result = await service.createPaperOrder({ broker: "indstocks", order: order("paper-quote-30s"), scope });
    assert.equal(result.order.status, "FILLED");
    assert.equal(result.order.averageFillPrice, 125.5);
    assert.equal(result.order.filledQuantity, 65);
  } finally {
    store.close();
  }
});

test("paper order is kept open when the broker quote is older than 60 seconds", async () => {
  const now = Date.parse("2026-11-17T04:00:30.000Z");
  const store = new ExecutionStore({ dbPath: ":memory:" });
  try {
    const service = new ExecutionService({
      store,
      clock: () => now,
      adapterFactory: () => ({
        getQuote: async () => ({ price: 125.5, timestamp: new Date(now - 60_001).toISOString() }),
      }),
    });
    const result = await service.createPaperOrder({ broker: "indstocks", order: order("paper-quote-stale"), scope });
    assert.equal(result.order.status, "OPEN");
    assert.equal(result.order.filledQuantity, 0);
  } finally {
    store.close();
  }
});

test("server quote lookup requests stale-tolerant broker data only for saved drafts", async () => {
  const calls = [];
  const service = new ExecutionService({
    adapterFactory: () => ({
      getQuote: async (symbol, exchange, options) => {
        calls.push({ symbol, exchange, allowStale: options?.allowStale === true });
        return { price: 125.5, timestamp: new Date().toISOString() };
      },
    }),
  });
  await service.getQuoteFor("aliceblue", { symbol: "123456", exchange: "NFO", scope, allowStale: true });
  await service.getQuoteFor("aliceblue", { symbol: "123456", exchange: "NFO", scope });
  assert.deepEqual(calls.map((call) => call.allowStale), [true, false]);
});
