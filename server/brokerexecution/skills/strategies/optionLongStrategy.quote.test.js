// File : server/brokerexecution/skills/strategies/optionLongStrategy.quote.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { validateOptionSetupQuote } from "./optionLongStrategy.js";

const now = Date.parse("2026-11-17T10:00:00.000Z");
const quote = (ageMs, extra = {}) => ({
  price: 150,
  timestamp: new Date(now - ageMs).toISOString(),
  maxAgeMs: 60_000,
  ...extra,
});

test("queue draft accepts a timestamped quote up to 15 minutes old", () => {
  const result = validateOptionSetupQuote(quote(5 * 60_000), { allowStaleQuote: true, now });
  assert.equal(result.price, 150);
  assert.equal(result.maxAgeMs, 15 * 60_000);
});

test("direct option setup obeys the broker's execution quote age", () => {
  assert.throws(
    () => validateOptionSetupQuote(quote(5 * 60_000), { now }),
    /last-trade quote is 300 seconds old \(limit 60 seconds\)/,
  );
});

test("queue draft still rejects a quote older than 15 minutes and missing timestamps", () => {
  assert.throws(
    () => validateOptionSetupQuote(quote(15 * 60_000 + 1), { allowStaleQuote: true, now }),
    /last-trade quote is 900 seconds old \(limit 900 seconds\)/,
  );
  assert.throws(
    () => validateOptionSetupQuote({ price: 150 }, { allowStaleQuote: true, now }),
    /no usable exchange timestamp/,
  );
});
