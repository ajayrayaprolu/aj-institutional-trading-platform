import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import Database from "better-sqlite3";
import { normalizeOptionContract } from "../optionContractResolver.js";
import { sizeLongOption, sizeOptionRiskForLevels } from "../skills/strategies/optionLongStrategy.js";
import { sizeEquityRiskForLevels } from "../skills/strategies/equityRiskSizing.js";
import { normalizeEquityContract } from "../equityContractResolver.js";
import { createExecutionGateStore } from "../executionGateStore.js";
import { createProposalQueueStore } from "../proposalQueueStore.js";
import { canonicalExchange, providerExchange } from "../indstocksOrderMapping.js";

const withTempDir = (fn) => {
  const root = path.join(process.cwd(), ".fix55-test-temp");
  fs.mkdirSync(root, { recursive: true });
  const dir = fs.mkdtempSync(path.join(root, "case-"));
  try { return fn(dir); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
};

test("option contract normalization accepts only complete broker-master identities", () => {
  const cases = [
    ["fyers", { underlying: "NIFTY", exchange: "NFO", expiry: "2026-12-31", strike: 25000, optionType: "CE", symbolTicker: "NFO:NIFTY26DEC25000CE", fyToken: "101", lotSize: 25, tickSize: 0.05 }],
    ["indstocks", { underlying: "NIFTY", exchange: "NFO", expiryDate: "2026-12-31", strike: 25000, optionType: "PE", tradingSymbol: "NIFTY-31DEC-25000-PE", securityId: "102", lotSize: 25, tickSize: 0.05 }],
    ["aliceblue", { underlying: "NIFTY", exchange: "NFO", expiry: "2026-12-31", strike: 25000, optionType: "CE", tradingSymbol: "NIFTY-31DEC-25000-CE", token: "103", lotSize: 25, tickSize: 0.05 }],
    ["zerodha", { name: "NIFTY", exchange: "NFO", expiry: "2026-12-31", strike: 25000, instrument_type: "PE", tradingsymbol: "NIFTY26DEC25000PE", instrument_token: 104, lot_size: 25, tick_size: 0.05 }],
  ];
  for (const [broker, row] of cases) {
    const contract = normalizeOptionContract(broker, row);
    assert.equal(contract.broker, broker);
    assert.equal(contract.exchange, "NFO");
    assert.equal(contract.lotSize, 25);
    assert.equal(contract.tickSize, 0.05);
    assert.ok(contract.instrumentId);
  }
  assert.throws(() => normalizeOptionContract("zerodha", { ...cases[3][1], lot_size: 0 }), { code: "OPTION_CONTRACT_INVALID" });
});

test("long-option sizing rounds to ticks, whole lots, and all configured caps", () => {
  const contract = { lotSize: 25, tickSize: 0.05 };
  const config = { allow_options: true, option_stop_loss_pct: 30, budget: 100000, max_loss_per_trade_inr: 1500,
    cash_buffer_pct: 10, max_position_pct: 30, max_order_inr: 30000, min_order_inr: 1000, min_reward_risk: 2 };
  const result = sizeLongOption({ premium: 100, contract, config });
  assert.equal(result.quantity, 50);
  assert.equal(result.lots, 2);
  assert.equal(result.stopLoss, 70);
  assert.equal(result.target, 160);
  assert.equal(result.risk, 1500);
  assert.ok(result.notional <= config.max_order_inr);
  assert.throws(() => sizeLongOption({ premium: 100, contract, config: { ...config, max_loss_per_trade_inr: 100 } }), { code: "OPTION_RISK_LIMIT_TOO_SMALL" });
});

test("equity contract normalization retains each broker's native identity", () => {
  const cases = [
    ["fyers", { symbol: "RELIANCE", symbolTicker: "NSE:RELIANCE-EQ", tickSize: 0.05 }, { symbol: "RELIANCE", brokerSymbol: "NSE:RELIANCE-EQ", quoteSymbol: "NSE:RELIANCE-EQ" }],
    ["indstocks", { exchange: "NSE", tradingSymbol: "RELIANCE", securityId: "2885", tickSize: 0.05 }, { brokerSymbol: "NSE_2885", instrumentId: "2885", quoteSymbol: "NSE_2885" }],
    ["aliceblue", { exchange: "NSE", tradingSymbol: "RELIANCE-EQ", token: "2885", tickSize: 0.05 }, { brokerSymbol: "RELIANCE-EQ", instrumentId: "2885", quoteSymbol: "2885" }],
    ["zerodha", { exchange: "NSE", tradingsymbol: "RELIANCE", instrument_token: 738561, instrument_type: "EQ", tick_size: 0.05 }, { brokerSymbol: "RELIANCE", instrumentId: "738561", quoteSymbol: "RELIANCE" }],
  ];
  for (const [broker, row, expected] of cases) {
    const contract = normalizeEquityContract(broker, row, "NSE");
    assert.equal(contract.broker, broker);
    assert.equal(contract.exchange, "NSE");
    for (const [key, value] of Object.entries(expected)) assert.equal(contract[key], value);
  }
  assert.throws(() => normalizeEquityContract("aliceblue", { exchange: "NSE", tradingSymbol: "RELIANCE", token: "not-a-token" }, "NSE"), { code: "EQUITY_CONTRACT_INVALID" });
  assert.throws(() => normalizeEquityContract("fyers", { symbol: "RELIANCE", symbolTicker: "NSE:RELIANCE-EQ" }, "NSE"), { code: "EQUITY_CONTRACT_INVALID" });
});

test("equity sizing uses the fresh quote, existing skill quantity and all caps", () => {
  const config = { budget: 100000, max_loss_per_trade_inr: 1000, cash_buffer_pct: 10, max_position_pct: 30,
    max_order_inr: 25000, min_order_inr: 1000, min_reward_risk: 2 };
  const result = sizeEquityRiskForLevels({ price: 100, stopLoss: 90, target: 120, tickSize: 0.05, maxQuantity: 250, config });
  assert.equal(result.quantity, 100);
  assert.equal(result.notional, 10000);
  assert.equal(result.risk, 1000);
  assert.equal(result.rewardRisk, 2);
  assert.throws(() => sizeEquityRiskForLevels({ price: 101.03, stopLoss: 90, target: 123.09, tickSize: 0.05, maxQuantity: 250, config }), { code: "EQUITY_PRICE_TICK_MISMATCH" });
});

test("INDstocks maps derivative exchange identity without treating BFO as NSE", () => {
  assert.equal(providerExchange("NFO", "DERIVATIVE"), "NSE");
  assert.equal(providerExchange("BFO", "DERIVATIVE"), "BSE");
  assert.equal(providerExchange("NSE", "EQUITY"), "NSE");
  assert.throws(() => providerExchange("BFO", "EQUITY"), { code: "INDSTOCKS_EXCHANGE_UNSUPPORTED" });
  assert.equal(canonicalExchange("NSE", "DERIVATIVE"), "NFO");
  assert.equal(canonicalExchange("BSE", "DERIVATIVE"), "BFO");
  assert.equal(canonicalExchange("", "DERIVATIVE"), "UNKNOWN");
  assert.equal(canonicalExchange("NSE", ""), "UNKNOWN");
});

test("chart option risk sizing preserves engine levels and configured lot/risk bounds", () => {
  const result = sizeOptionRiskForLevels({ entry: 100, stopLoss: 75, target: 150, contract: { lotSize: 25, tickSize: 0.05 },
    config: { allow_options: true, budget: 100000, max_loss_per_trade_inr: 2500, cash_buffer_pct: 10, max_position_pct: 30,
      max_order_inr: 30000, min_order_inr: 1000, min_reward_risk: 2 } });
  assert.equal(result.quantity, 100);
  assert.equal(result.risk, 2500);
  assert.equal(result.rewardRisk, 2);
});

test("execution gates migrate only to primary and remain isolated by account", () => withTempDir((dir) => {
  const filename = path.join(dir, "execution-controls.sqlite");
  const old = new Database(filename);
  old.exec(`CREATE TABLE execution_gates (tenant_id TEXT NOT NULL,user_id TEXT NOT NULL,broker TEXT NOT NULL,mode TEXT NOT NULL,enabled INTEGER NOT NULL DEFAULT 0,updated_at TEXT NOT NULL,updated_by TEXT NOT NULL,PRIMARY KEY(tenant_id,user_id,broker,mode));
    CREATE TABLE execution_gate_audit (id INTEGER PRIMARY KEY AUTOINCREMENT,tenant_id TEXT NOT NULL,user_id TEXT NOT NULL,broker TEXT NOT NULL,mode TEXT NOT NULL,enabled INTEGER NOT NULL,actor_user_id TEXT NOT NULL,created_at TEXT NOT NULL);`);
  old.prepare("INSERT INTO execution_gates VALUES (?,?,?,?,?,?,?)").run("tenant-a", "user-a", "fyers", "quick", 1, new Date().toISOString(), "user-a");
  old.close();
  const store = createExecutionGateStore(filename);
  const base = { tenantId: "tenant-a", userId: "user-a" };
  assert.equal(store.read(base, "fyers", "quick", "primary"), true);
  assert.equal(store.read(base, "fyers", "quick", "secondary"), false);
  store.write(base, "fyers", "paper", true, "secondary");
  assert.equal(store.read(base, "fyers", "quick", "primary"), true);
  assert.deepEqual(store.readPair(base, "fyers", "secondary"), { quickEnabled: false, paperEnabled: true, conflictRepaired: false });
  store.close();
}));

test("proposal queue deduplicates chart signals per tenant, user, broker and account", () => withTempDir((dir) => {
  const store = createProposalQueueStore(path.join(dir, "proposals.sqlite"));
  const scope = { tenantId: "tenant-a", userId: "user-a", accountKey: "primary" };
  const first = store.add(scope, "fyers", "AJ_INDICATOR", { symbol: "NIFTY", signal: { signalId: "sniper:trade-1" } });
  assert.equal(first.status, "PENDING_APPROVAL");
  assert.throws(() => store.add(scope, "fyers", "AJ_INDICATOR", { symbol: "NIFTY", signal: { signalId: "sniper:trade-1" } }), { code: "DUPLICATE_SIGNAL" });
  const otherAccount = store.add({ ...scope, accountKey: "secondary" }, "fyers", "AJ_INDICATOR", { symbol: "NIFTY", signal: { signalId: "sniper:trade-1" } });
  assert.notEqual(first.id, otherAccount.id);
  const approved = store.transition(scope, "fyers", first.id, "PENDING_APPROVAL", "APPROVED", { order: { symbol: "NIFTY" } });
  assert.equal(approved.status, "APPROVED");
  assert.equal(store.get({ ...scope, userId: "other-user" }, "fyers", first.id), undefined);
  store.close();
}));
