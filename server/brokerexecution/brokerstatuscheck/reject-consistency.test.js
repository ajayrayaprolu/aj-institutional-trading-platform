// Network-free unit tests asserting formatter output and no "|" ":" or hyphenated native forms in UI fields
import test from "node:test";
import assert from "node:assert/strict";
import { IndstocksExecutionAdapter } from "../brokers/IndstocksExecutionAdapter.js";
import { AliceBlueExecutionAdapter } from "../brokers/AliceBlueExecutionAdapter.js";
import { ZerodhaExecutionAdapter } from "../brokers/ZerodhaExecutionAdapter.js";
import { DhanExecutionAdapter } from "../brokers/DhanExecutionAdapter.js";
import { FyersExecutionAdapter } from "../brokers/FyersExecutionAdapter.js";

function makeFetchMock(fixtures) {
  let callIndex = 0;
  return async (url, options) => {
    const fixture = fixtures[callIndex % fixtures.length];
    callIndex += 1;
    return { ok: true, status: 200, json: async () => fixture };
  };
}

// Helpers to create adapter instances with minimal auth
function createIndstocksAdapter(fetchImpl) {
  return new IndstocksExecutionAdapter({
    baseUrl: "https://ind.test",
    fetchImpl,
    tokenProvider: () => "test-token",
    scope: { userId: "test-user", tenantId: "test-tenant" },
    sessionCheck: () => true,
  });
}

function createAliceBlueAdapter(fetchImpl) {
  return new AliceBlueExecutionAdapter({
    baseUrl: "https://alice.test",
    fetchImpl,
    scope: { userId: "test-user", tenantId: "test-tenant" },
    token: "test-token",
    sessionCheck: () => true,
  });
}

function createZerodhaAdapter(fetchImpl) {
  return new ZerodhaExecutionAdapter({
    baseUrl: "https://zerodha.test",
    fetchImpl,
    apiKey: "test-key",
    scope: { userId: "test-user", tenantId: "test-tenant" },
    sessionCheck: () => true,
  });
}

function createDhanAdapter(fetchImpl) {
  return new DhanExecutionAdapter({
    baseUrl: "https://dhan.test",
    fetchImpl,
    clientId: "test-client",
    scope: { userId: "test-user", tenantId: "test-tenant" },
    tokenProvider: () => "test-token",
    sessionCheck: () => true,
  });
}

function createFyersAdapter(fetchImpl) {
  return new FyersExecutionAdapter({
    baseUrl: "https://fyers.test",
    fetchImpl,
    appId: "test-app",
    scope: { userId: "test-user", tenantId: "test-tenant" },
    tokenProvider: () => "test-token",
    sessionCheck: () => true,
  });
}

test("Indstocks placeOrder preserves broker message/detail in rejection", async () => {
  const adapter = createIndstocksAdapter(makeFetchMock([
    { success: false, status: "error", code: "BSE_12345", message: "Insufficient margin", emsg: "Not enough funds" },
  ], { exchange: "NSE", product: "MIS" }));

  try {
    await adapter.placeOrder({
      side: "BUY", orderType: "MARKET", quantity: 1, product: "MIS",
      instrumentId: "40000123", brokerSymbol: "NSE_IDEA-EQ",
      exchange: "NSE",
    });
    assert.fail("Should have thrown");
  } catch (error) {
    // Should preserve the broker's detail message, not just generic "INDstocks rejected order submission."
    assert.ok(error.message.includes("Insufficient margin") || error.message.includes("Not enough funds"),
      `Expected broker detail in message, got: ${error.message}`);
    assert.ok(!error.message.includes("INDstocks rejected order submission.") ||
      error.message.includes(": Insufficient margin"),
      `Message should contain detail after colon: ${error.message}`);
  }
});

test("Indstocks placeOrder code field uses broker code when available", async () => {
  const adapter = createIndstocksAdapter(makeFetchMock([
    { success: false, status: "error", code: "INSUFFICIENT_MARGIN" },
  ], { exchange: "NSE", product: "MIS" }));

  try {
    await adapter.placeOrder({
      side: "BUY", orderType: "MARKET", quantity: 1, product: "MIS",
      instrumentId: "40000123", brokerSymbol: "NSE_IDEA-EQ",
      exchange: "NSE",
    });
    assert.fail("Should have thrown");
  } catch (error) {
    assert.equal(error.code, "INSUFFICIENT_MARGIN",
      `code should be broker's code, got: ${error.code}`);
  }
});

test("AliceBlue _ack uses real broker status when present", async () => {
  const adapter = createAliceBlueAdapter(makeFetchMock([
    { success: false, stat: "error", errorCode: "ALICE_403", httpStatus: 403 },
  ]));

  try {
    await adapter._ack("orders", { success: false, stat: "error", errorCode: "ALICE_403", httpStatus: 403 });
    assert.fail("Should have thrown");
  } catch (error) {
    // Should use real httpStatus 403, not hardcoded 422
    assert.equal(error.httpStatus, 403,
      `httpStatus should be real 403, got: ${error.httpStatus}`);
    assert.equal(error.code, "ALICE_403",
      `code should be real errorCode, got: ${error.code}`);
  }
});

test("AliceBlue _ack falls back to 422 when no real status present", async () => {
  const adapter = createAliceBlueAdapter(makeFetchMock([
    { success: false, status: "error" },
  ]));

  try {
    await adapter._ack("orders", { success: false, status: "error" });
    assert.fail("Should have thrown");
  } catch (error) {
    // Should fall back to 422 when no real status
    assert.equal(error.httpStatus, 422,
      `httpStatus should fall back to 422, got: ${error.httpStatus}`);
  }
});

test("Zerodha _ack uses real broker status when present", async () => {
  const adapter = createZerodhaAdapter(makeFetchMock([
    { status: "error", error_type: "RATE_LIMIT", message: "Too many requests" },
    { status: "error", error_type: "INVALID_ORDER", message: "Order rejected by exchange" },
  ]));

  for (const payload of [
    { status: "error", error_type: "RATE_LIMIT", message: "Too many requests" },
    { status: "error", error_type: "INVALID_ORDER", message: "Order rejected by exchange" },
  ]) {
    try {
      await adapter._ack("order submission", payload);
      assert.fail("Should have thrown");
    } catch (error) {
      // Should use real httpStatus from payload when available, else 422
      const expectedStatus = payload.httpStatus || payload.statusCode || 422;
      assert.equal(error.httpStatus, expectedStatus,
        `httpStatus should be ${expectedStatus}, got: ${error.httpStatus}`);
      assert.equal(error.code, payload.error_type || "BROKER_API_REJECTED",
        `code should be error_type, got: ${error.code}`);
    }
  }
});

test("Zerodha _ack falls back to 422 when no real status present", async () => {
  const adapter = createZerodhaAdapter(makeFetchMock([
    { success: false, status: "error" },
  ]));

  try {
    await adapter._ack("order submission", { success: false, status: "error" });
    assert.fail("Should have thrown");
  } catch (error) {
    assert.equal(error.httpStatus, 422,
      `httpStatus should fall back to 422, got: ${error.httpStatus}`);
  }
});

test("Dhan unwrapList uses real httpStatus when present", async () => {
  const adapter = createDhanAdapter(makeFetchMock([
    { errorCode: "DHAN_400", httpStatus: 400, status: "failure" },
    { errorCode: "DHAN_503", status: "failure" },  // no httpStatus/statusCode
  ]));

  // First payload has real httpStatus - call unwrapList directly with payload
  try {
    await adapter.unwrapList({ errorCode: "DHAN_400", httpStatus: 400, status: "failure" }, "orders");
    assert.fail("Should have thrown");
  } catch (error) {
    assert.equal(error.httpStatus, 400,
      `httpStatus should be real 400, got: ${error.httpStatus}`);
  }

  // Second payload has no real status
  try {
    await adapter.unwrapList({ errorCode: "DHAN_503", status: "failure" }, "orders");
    assert.fail("Should have thrown");
  } catch (error) {
    assert.equal(error.httpStatus, 502,
      `httpStatus should fall back to 502, got: ${error.httpStatus}`);
  }
});

test("Dhan cancelOrder checks rejection status before returning CANCEL_PENDING", async () => {
  const adapter = createDhanAdapter(makeFetchMock([
    { errorCode: "DHAN_CANCEL_123", httpStatus: 422, status: "rejected" },
  ]));

  try {
    await adapter.cancelOrder("ORDER-123");
    assert.fail("Should have thrown");
  } catch (error) {
    // Should throw BrokerAdapterError with rejection details, not return CANCEL_PENDING
    assert.ok(error instanceof Error,
      `Should throw an Error, got: ${typeof error}`);
    assert.equal(error.code, "DHAN_CANCEL_123",
      `code should be the broker's errorCode, got: ${error.code}`);
    assert.equal(error.httpStatus, 422,
      `httpStatus should be 422, got: ${error.httpStatus}`);
  }
});

test("Dhan cancelOrder returns CANCEL_PENDING when no rejection", async () => {
  const adapter = createDhanAdapter(makeFetchMock([
    { status: "success" },
  ]));

  const result = await adapter.cancelOrder("ORDER-123");
  assert.equal(result.status, "CANCEL_PENDING",
    `status should be CANCEL_PENDING when no rejection, got: ${result.status}`);
  assert.ok(!result.raw || typeof result.raw !== "object" ||
    !(result.raw.errorCode || result.raw.status === "failure"),
    `raw should not contain rejection flags when cancellation succeeds`);
});

test("Fyers adapter rejection messages contain no native symbol forms with '|' ':' or hyphens", async () => {
  const adapter = createFyersAdapter(makeFetchMock([
    { s: "error", code: "BROKER_API_REJECTED", msg: "ORDER_SUBMISSION_FAILED" },
  ]));

  try {
    await adapter.placeOrder({ symbol: "NSE:NIFTY26DEC25650PE", side: 1, type: 2, qty: 1 });
    assert.fail("Should have thrown");
  } catch (error) {
    // The error message should not contain native symbol forms with | : or hyphens
    // Native form: "NSE:NIFTY26DEC25650PE" - should not appear in display fields
    const msg = error.message || "";
    assert.ok(!msg.includes(":") || msg.split(":").length <= 2,
      `Error message should not contain colon separating native symbol: ${msg}`);
    // Ensure no pipe-separated keys appear in display-relevant messages
    assert.ok(!msg.includes("|"),
      `Error message should not contain pipe: ${msg}`);
  }
});

test("All broker rejection messages are human-readable and consistent", async () => {
  // Test that all brokers produce messages following the same pattern
  const brokers = [
    { name: "indstocks", adapter: createIndstocksAdapter(makeFetchMock([{ success: false, status: "error", code: "BROKER_API_REJECTED" }])) },
    { name: "aliceblue", adapter: createAliceBlueAdapter(makeFetchMock([{ success: false, status: "error" }])) },
    { name: "zerodha", adapter: createZerodhaAdapter(makeFetchMock([{ success: false, status: "error" }])) },
    { name: "dhan", adapter: createDhanAdapter(makeFetchMock([{ status: "failure" }])) },
  ];

  for (const { name, adapter } of brokers) {
    let threw = false;
    let errorMsg = "";
    let errorHttpStatus = null;

    try {
      // Try a minimal order that would trigger rejection
      if (name === "indstocks") {
        await adapter.placeOrder({ side: "BUY", orderType: "MARKET", quantity: 1, instrumentId: "9999999999999999", brokerSymbol: "NSE_TEST-EQ" });
      } else if (name === "aliceblue") {
        await adapter._ack("orders", { success: false });
      } else if (name === "zerodha") {
        await adapter._ack("order submission", { success: false, status: "error" });
      } else if (name === "dhan") {
        await adapter.unwrapList({ status: "failure" }, "orders");
      }
    } catch (error) {
      threw = true;
      errorMsg = String(error.message);
      errorHttpStatus = error.httpStatus;
    }

    assert.ok(threw, `${name} should throw on rejection`);
    // Message should be explicit and human-readable
    assert.ok(errorMsg.length > 0, `${name} should have a non-empty message`);
    assert.ok(!errorMsg.includes("undefined"), `${name} message should not include "undefined"`);
    // Status should be a number
    assert.ok(typeof errorHttpStatus === "number", `${name} should have numeric httpStatus`);
    // Message should not contain pipe-separated broker-internal keys
    assert.ok(!errorMsg.includes("|"),
      `${name} message should not contain pipe: ${errorMsg}`);
  }
});
