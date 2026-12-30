import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";
import { mergeOrderState } from "./order-state.js";

const MODULE_DIR = path.dirname(fileURLToPath(import.meta.url));
const EXECUTION_DATA_DIR = path.join(MODULE_DIR, "data");
const DEFAULT_DB_PATH = path.join(EXECUTION_DATA_DIR, "execution.sqlite");
const LEGACY_DB_PATH = path.resolve(MODULE_DIR, "..", "data", "execution.sqlite");

// Persist the same deterministic target split used by the chart.
function defaultPaperTargetLots(quantity, lotSize) {
  const lots = Math.max(1, Math.ceil(Math.abs(Number(quantity) || 0) / Math.max(1, Math.trunc(Number(lotSize) || 1))));
  const targetCount = Math.min(3, lots);
  const allocation = [0, 0, 0];
  for (let index = 0; index < targetCount; index += 1) allocation[index] = 1;
  const weightedOrder = targetCount === 1 ? [0] : targetCount === 2 ? [0, 0, 1] : [0, 0, 1, 2];
  let remaining = lots - targetCount;
  let cursor = 0;
  while (remaining > 0) {
    allocation[weightedOrder[cursor % weightedOrder.length]] += 1;
    cursor += 1;
    remaining -= 1;
  }
  return { tp1Lots: allocation[0], tp2Lots: allocation[1], tp3Lots: allocation[2] };
}

// Recalculate the complete open-position allocation after every additional fill,
// using the saved user weights (default 2:1:1) and excluding completed targets.
function weightedPaperTargetLots(quantity, lotSize, completedTargets, weights) {
  const lots = Math.max(1, Math.ceil(Math.abs(Number(quantity) || 0) / Math.max(1, Math.trunc(Number(lotSize) || 1))));
  const completed = completedTargets instanceof Set ? completedTargets : new Set();
  const eligible = [1, 2, 3].filter((target) => !completed.has(target)).slice(0, lots);
  const allocation = [0, 0, 0];
  if (!eligible.length) return { tp1Lots: 0, tp2Lots: 0, tp3Lots: 0 };
  const values = [Number(weights?.tp1), Number(weights?.tp2), Number(weights?.tp3)];
  const totalWeight = eligible.reduce((sum, target) => sum + (Number.isFinite(values[target - 1]) && values[target - 1] > 0 ? values[target - 1] : 1), 0);
  const exact = eligible.map((target) => lots * (Number.isFinite(values[target - 1]) && values[target - 1] > 0 ? values[target - 1] : 1) / totalWeight);
  const floors = exact.map(Math.floor);
  eligible.forEach((target, index) => { allocation[target - 1] = floors[index]; });
  let remaining = lots - floors.reduce((sum, value) => sum + value, 0);
  const order = eligible.map((target, index) => ({ target, remainder: exact[index] - floors[index] }))
    .sort((a, b) => b.remainder - a.remainder || a.target - b.target);
  for (let index = 0; remaining > 0; index += 1, remaining -= 1) allocation[order[index % order.length].target - 1] += 1;
  for (const target of eligible) {
    if (allocation[target - 1] > 0) continue;
    const donor = eligible.slice().sort((a, b) => allocation[b - 1] - allocation[a - 1] || b - a)
      .find((candidate) => allocation[candidate - 1] > 1);
    if (donor !== undefined) { allocation[donor - 1] -= 1; allocation[target - 1] += 1; }
  }
  return { tp1Lots: allocation[0], tp2Lots: allocation[1], tp3Lots: allocation[2] };
}

function migrateLegacyExecutionDatabase() {
  fs.mkdirSync(EXECUTION_DATA_DIR, { recursive: true });
  if (!fs.existsSync(LEGACY_DB_PATH)) return;

  // Never overwrite an existing destination: both databases may contain live records.
  if (fs.existsSync(DEFAULT_DB_PATH)) {
    throw new Error(
      `[EXECUTION_DB_MIGRATION_CONFLICT] Both legacy and target databases exist. ` +
      `Preserving both. Reconcile ${LEGACY_DB_PATH} and ${DEFAULT_DB_PATH} before startup.`
    );
  }

  const legacyDb = new Database(LEGACY_DB_PATH, { readonly: true, fileMustExist: true });
  try {
    // better-sqlite3 backup reads a consistent SQLite snapshot, including committed WAL data.
    legacyDb.backup(DEFAULT_DB_PATH);
  } finally {
    legacyDb.close();
  }

  const verifyDb = new Database(DEFAULT_DB_PATH, { readonly: true, fileMustExist: true });
  try {
    const integrity = verifyDb.pragma("integrity_check", { simple: true });
    if (integrity !== "ok") {
      verifyDb.close();
      fs.rmSync(DEFAULT_DB_PATH, { force: true });
      throw new Error(`[EXECUTION_DB_MIGRATION_FAILED] Target integrity check failed: ${integrity}`);
    }
  } finally {
    if (verifyDb.open) verifyDb.close();
  }

  const archiveDir = path.join(EXECUTION_DATA_DIR, "migration-backups");
  fs.mkdirSync(archiveDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  for (const suffix of ["", "-wal", "-shm"]) {
    const source = `${LEGACY_DB_PATH}${suffix}`;
    if (!fs.existsSync(source)) continue;
    const destination = path.join(archiveDir, `execution.sqlite.legacy-${stamp}${suffix}`);
    fs.renameSync(source, destination);
  }

  // Remove the old root data directory only when it is empty.
  const legacyDir = path.dirname(LEGACY_DB_PATH);
  try { fs.rmdirSync(legacyDir); } catch { /* Other databases/data are intentionally preserved. */ }
}

const SCHEMA = `
PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS execution_orders (
  broker TEXT NOT NULL,
  account_key TEXT NOT NULL,
  record_key TEXT NOT NULL,
  client_request_id TEXT,
  broker_order_id TEXT,
  symbol TEXT NOT NULL,
  exchange TEXT NOT NULL DEFAULT '',
  product TEXT NOT NULL DEFAULT '',
  side TEXT NOT NULL DEFAULT '',
  order_type TEXT NOT NULL DEFAULT '',
  quantity INTEGER NOT NULL DEFAULT 0,
  limit_price REAL,
  trigger_price REAL,
  filled_quantity INTEGER NOT NULL DEFAULT 0,
  remaining_quantity INTEGER NOT NULL DEFAULT 0,
  average_fill_price REAL,
  status TEXT NOT NULL,
  raw_status TEXT,
  status_message TEXT,
  order_time TEXT,
  raw_json TEXT,
  is_local INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (broker, account_key, record_key)
);
CREATE UNIQUE INDEX IF NOT EXISTS execution_orders_broker_order_id_uq
  ON execution_orders(broker, account_key, broker_order_id)
  WHERE broker_order_id IS NOT NULL AND broker_order_id <> '';
CREATE UNIQUE INDEX IF NOT EXISTS execution_orders_client_request_id_uq
  ON execution_orders(broker, account_key, client_request_id)
  WHERE client_request_id IS NOT NULL AND client_request_id <> '';
CREATE INDEX IF NOT EXISTS execution_orders_status_idx
  ON execution_orders(broker, account_key, status, updated_at DESC);

CREATE TABLE IF NOT EXISTS execution_trades (
  broker TEXT NOT NULL,
  account_key TEXT NOT NULL,
  trade_key TEXT NOT NULL,
  broker_trade_id TEXT,
  broker_order_id TEXT,
  symbol TEXT NOT NULL,
  exchange TEXT NOT NULL DEFAULT '',
  product TEXT NOT NULL DEFAULT '',
  side TEXT NOT NULL DEFAULT '',
  quantity INTEGER NOT NULL DEFAULT 0,
  price REAL,
  trade_value REAL,
  trade_time TEXT,
  raw_json TEXT,
  fetched_at TEXT NOT NULL,
  PRIMARY KEY (broker, account_key, trade_key)
);
CREATE INDEX IF NOT EXISTS execution_trades_time_idx
  ON execution_trades(broker, account_key, trade_time DESC);

CREATE TABLE IF NOT EXISTS execution_positions (
  broker TEXT NOT NULL,
  account_key TEXT NOT NULL,
  position_key TEXT NOT NULL,
  symbol TEXT NOT NULL,
  exchange TEXT NOT NULL DEFAULT '',
  product TEXT NOT NULL DEFAULT '',
  net_quantity INTEGER NOT NULL DEFAULT 0,
  average_price REAL,
  ltp REAL,
  broker_reported_pnl REAL,
  estimated_open_pnl REAL,
  pnl REAL,
  pnl_source TEXT NOT NULL DEFAULT 'UNAVAILABLE',
  realized_pnl REAL,
  unrealized_pnl REAL,
  is_open INTEGER NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1,
  as_of TEXT NOT NULL,
  raw_json TEXT,
  PRIMARY KEY (broker, account_key, position_key)
);
CREATE INDEX IF NOT EXISTS execution_positions_active_idx
  ON execution_positions(broker, account_key, is_active, is_open);

CREATE TABLE IF NOT EXISTS execution_sync_state (
  broker TEXT NOT NULL,
  account_key TEXT NOT NULL,
  resource TEXT NOT NULL,
  last_attempt_at TEXT NOT NULL,
  last_success_at TEXT,
  last_error_code TEXT,
  last_error_message TEXT,
  record_count INTEGER,
  PRIMARY KEY (broker, account_key, resource)
);

CREATE TABLE IF NOT EXISTS paper_orders (
  broker TEXT NOT NULL, account_key TEXT NOT NULL, record_key TEXT NOT NULL,
  client_request_id TEXT NOT NULL, symbol TEXT NOT NULL, broker_symbol TEXT NOT NULL DEFAULT '', exchange TEXT NOT NULL,
  instrument_id TEXT NOT NULL DEFAULT '',
  product TEXT NOT NULL, side TEXT NOT NULL, order_type TEXT NOT NULL,
  quantity INTEGER NOT NULL, lot_size INTEGER NOT NULL DEFAULT 1, limit_price REAL, trigger_price REAL,
  filled_quantity INTEGER NOT NULL DEFAULT 0, remaining_quantity INTEGER NOT NULL,
  average_fill_price REAL, status TEXT NOT NULL, status_message TEXT,
  order_time TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  PRIMARY KEY (broker, account_key, record_key), UNIQUE (broker, account_key, client_request_id)
);
CREATE TABLE IF NOT EXISTS paper_accounts (
  broker TEXT NOT NULL, account_key TEXT NOT NULL,
  starting_capital REAL NOT NULL, cash_balance REAL NOT NULL,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  PRIMARY KEY (broker, account_key)
);
CREATE TABLE IF NOT EXISTS paper_trades (
  broker TEXT NOT NULL, account_key TEXT NOT NULL, trade_key TEXT NOT NULL,
  order_key TEXT NOT NULL, symbol TEXT NOT NULL, broker_symbol TEXT NOT NULL DEFAULT '', exchange TEXT NOT NULL, product TEXT NOT NULL,
  side TEXT NOT NULL, quantity INTEGER NOT NULL, price REAL NOT NULL, trade_value REAL NOT NULL,
  trade_time TEXT NOT NULL, PRIMARY KEY (broker, account_key, trade_key),
  FOREIGN KEY (broker, account_key, order_key) REFERENCES paper_orders(broker, account_key, record_key)
);
CREATE TABLE IF NOT EXISTS paper_positions (
  broker TEXT NOT NULL, account_key TEXT NOT NULL, position_key TEXT NOT NULL,
  symbol TEXT NOT NULL, broker_symbol TEXT NOT NULL DEFAULT '', instrument_id TEXT NOT NULL DEFAULT '', exchange TEXT NOT NULL, product TEXT NOT NULL,
  net_quantity INTEGER NOT NULL DEFAULT 0, average_price REAL, realized_pnl REAL NOT NULL DEFAULT 0,
  last_price REAL, unrealized_pnl REAL, risk_json TEXT NOT NULL DEFAULT '{}', updated_at TEXT NOT NULL,
  PRIMARY KEY (broker, account_key, position_key)
);
CREATE TABLE IF NOT EXISTS paper_order_events (
  event_id TEXT PRIMARY KEY, broker TEXT NOT NULL, account_key TEXT NOT NULL,
  record_key TEXT NOT NULL, event_type TEXT NOT NULL, from_status TEXT, to_status TEXT,
  event_at TEXT NOT NULL, details_json TEXT
);
CREATE INDEX IF NOT EXISTS paper_order_events_idx ON paper_order_events(broker, account_key, record_key, event_at DESC);

CREATE TABLE IF NOT EXISTS execution_order_events (
  event_id TEXT PRIMARY KEY,
  broker TEXT NOT NULL,
  account_key TEXT NOT NULL,
  record_key TEXT NOT NULL,
  broker_order_id TEXT,
  event_type TEXT NOT NULL,
  from_status TEXT,
  to_status TEXT,
  source TEXT NOT NULL,
  event_at TEXT NOT NULL,
  details_json TEXT
);
CREATE INDEX IF NOT EXISTS execution_order_events_order_idx
  ON execution_order_events(broker, account_key, record_key, event_at DESC);
`;

function jsonOrNull(value) {
  try { return value === undefined ? null : JSON.stringify(value); }
  catch { return null; }
}

function viewOrderRow(row) {
  if (!row) return null;
  return {
    broker: row.broker,
    accountKey: row.account_key,
    recordKey: row.record_key,
    clientRequestId: row.client_request_id,
    brokerOrderId: row.broker_order_id,
    symbol: row.symbol,
    exchange: row.exchange,
    product: row.product,
    side: row.side,
    orderType: row.order_type,
    quantity: row.quantity,
    limitPrice: row.limit_price,
    triggerPrice: row.trigger_price,
    filledQuantity: row.filled_quantity,
    remainingQuantity: row.remaining_quantity,
    averageFillPrice: row.average_fill_price,
    status: row.status,
    rawStatus: row.raw_status,
    statusMessage: row.status_message,
    orderTime: row.order_time,
    isLocal: Boolean(row.is_local),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function getRecordKey(order) {
  return order.brokerOrderId ? String(order.brokerOrderId) : `local:${order.clientRequestId ?? randomUUID()}`;
}

// ---- Unconfirmed ("orphan") orders ----
const TAG_LENGTH = { fyers: 20, zerodha: 20, dhan: 30, aliceblue: 50, indstocks: 100 };
const CLOSED_BY_APP = "AJ_CLOSED_BY_APP"; // if the broker later shows the order, the broker status wins
const UNCONFIRMED = ["NEW", "SUBMITTING", "SUBMISSION_UNKNOWN", "UNKNOWN"];
const UNFINISHED = [...UNCONFIRMED, "OPEN", "TRIGGER_PENDING", "PARTIALLY_FILLED", "MODIFY_PENDING", "CANCEL_PENDING"];
const alnum = (value) => String(value ?? "").replace(/[^a-z0-9]/gi, "");
const indiaDay = (ms) => new Date(ms + 19_800_000).toISOString().slice(0, 10);

function isSameTag(broker, clientRequestId, order) {
  const raw = order?.raw ?? {};
  const tag = [order?.clientRequestId, raw.orderTag, raw.order_tag, raw.tag, raw.correlationId, raw.remarks]
    .map((value) => String(value ?? "").trim()).find(Boolean) ?? "";
  const mine = alnum(String(clientRequestId ?? "").slice(0, TAG_LENGTH[broker] ?? 20));
  return mine !== "" && alnum(tag.replace(/^\d+:/, "")) === mine; // FYERS puts "1:" before the tag
}

// Same side and quantity at about the same time. Used only to AVOID a wrong rejection.
function couldBeSame(row, order) {
  const side = String(order.side ?? "").toUpperCase();
  if (side && side !== "UNKNOWN" && side !== row.side) return false;
  if (Number(order.quantity) !== Number(row.quantity)) return false;
  const time = String(order.orderTime ?? "");
  const at = /^\d{4}-\d{2}-\d{2}/.test(time) ? Date.parse(time) : NaN;
  if (!Number.isFinite(at)) return true;
  const sent = Date.parse(row.created_at);
  return at >= sent - 120_000 && at <= sent + 300_000;
}

export class ExecutionStore {
  constructor({ db = null, dbPath = DEFAULT_DB_PATH } = {}) {
    if (db) {
      this.db = db;
      this.dbPath = dbPath;
    } else {
      // Production execution storage has one fixed location; env overrides are disabled.
      if (dbPath === DEFAULT_DB_PATH) migrateLegacyExecutionDatabase();
      if (dbPath !== ":memory:") fs.mkdirSync(path.dirname(path.resolve(dbPath)), { recursive: true });
      this.db = new Database(dbPath);
      this.dbPath = dbPath;
    }
    this.db.pragma("journal_mode = WAL");
    this.db.pragma("busy_timeout = 5000");
    this.db.exec(SCHEMA);
    const paperColumns = this.db.prepare(`PRAGMA table_info(paper_orders)`).all().map((row) => row.name);
    if (!paperColumns.includes("broker_symbol")) this.db.exec(`ALTER TABLE paper_orders ADD COLUMN broker_symbol TEXT NOT NULL DEFAULT ''`);
    if (!paperColumns.includes("lot_size")) this.db.exec(`ALTER TABLE paper_orders ADD COLUMN lot_size INTEGER NOT NULL DEFAULT 1`);
    if (!paperColumns.includes("instrument_id")) this.db.exec(`ALTER TABLE paper_orders ADD COLUMN instrument_id TEXT NOT NULL DEFAULT ''`);
    const positionColumns = this.db.prepare(`PRAGMA table_info(paper_positions)`).all().map((row) => row.name);
    const tradeColumns = this.db.prepare(`PRAGMA table_info(paper_trades)`).all().map((row) => row.name);
    if (!tradeColumns.includes("broker_symbol")) this.db.exec(`ALTER TABLE paper_trades ADD COLUMN broker_symbol TEXT NOT NULL DEFAULT ''`);
    if (!positionColumns.includes("broker_symbol")) this.db.exec(`ALTER TABLE paper_positions ADD COLUMN broker_symbol TEXT NOT NULL DEFAULT ''`);
    if (!positionColumns.includes("instrument_id")) this.db.exec(`ALTER TABLE paper_positions ADD COLUMN instrument_id TEXT NOT NULL DEFAULT ''`);
    if (!positionColumns.includes("risk_json")) this.db.exec(`ALTER TABLE paper_positions ADD COLUMN risk_json TEXT NOT NULL DEFAULT '{}'`);
    this._prepareStatements();
  }

  _prepareStatements() {
    this.readOrder = this.db.prepare(
      "SELECT * FROM execution_orders WHERE broker = ? AND account_key = ? AND record_key = ?",
    );
    this.upsertOrder = this.db.prepare(`
      INSERT INTO execution_orders (
        broker, account_key, record_key, client_request_id, broker_order_id,
        symbol, exchange, product, side, order_type, quantity, limit_price,
        trigger_price, filled_quantity, remaining_quantity, average_fill_price,
        status, raw_status, status_message, order_time, raw_json, is_local,
        created_at, updated_at
      ) VALUES (
        @broker, @accountKey, @recordKey, @clientRequestId, @brokerOrderId,
        @symbol, @exchange, @product, @side, @orderType, @quantity, @limitPrice,
        @triggerPrice, @filledQuantity, @remainingQuantity, @averageFillPrice,
        @status, @rawStatus, @statusMessage, @orderTime, @rawJson, @isLocal,
        @createdAt, @updatedAt
      ) ON CONFLICT(broker, account_key, record_key) DO UPDATE SET
        client_request_id = excluded.client_request_id,
        broker_order_id = excluded.broker_order_id,
        symbol = excluded.symbol,
        exchange = excluded.exchange,
        product = excluded.product,
        side = excluded.side,
        order_type = excluded.order_type,
        quantity = excluded.quantity,
        limit_price = excluded.limit_price,
        trigger_price = excluded.trigger_price,
        filled_quantity = excluded.filled_quantity,
        remaining_quantity = excluded.remaining_quantity,
        average_fill_price = excluded.average_fill_price,
        status = excluded.status,
        raw_status = excluded.raw_status,
        status_message = excluded.status_message,
        order_time = COALESCE(execution_orders.order_time, excluded.order_time),
        raw_json = excluded.raw_json,
        is_local = excluded.is_local,
        updated_at = excluded.updated_at
    `);
    this.insertEvent = this.db.prepare(`
      INSERT INTO execution_order_events (
        event_id, broker, account_key, record_key, broker_order_id,
        event_type, from_status, to_status, source, event_at, details_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    this.upsertTrade = this.db.prepare(`
      INSERT INTO execution_trades (
        broker, account_key, trade_key, broker_trade_id, broker_order_id,
        symbol, exchange, product, side, quantity, price, trade_value,
        trade_time, raw_json, fetched_at
      ) VALUES (
        @broker, @accountKey, @tradeKey, @brokerTradeId, @brokerOrderId,
        @symbol, @exchange, @product, @side, @quantity, @price, @tradeValue,
        @timestamp, @rawJson, @fetchedAt
      ) ON CONFLICT(broker, account_key, trade_key) DO UPDATE SET
        broker_trade_id = excluded.broker_trade_id,
        broker_order_id = excluded.broker_order_id,
        symbol = excluded.symbol,
        exchange = excluded.exchange,
        product = excluded.product,
        side = excluded.side,
        quantity = excluded.quantity,
        price = excluded.price,
        trade_value = excluded.trade_value,
        trade_time = excluded.trade_time,
        raw_json = excluded.raw_json,
        fetched_at = excluded.fetched_at
    `);
    this.upsertPosition = this.db.prepare(`
      INSERT INTO execution_positions (
        broker, account_key, position_key, symbol, exchange, product,
        net_quantity, average_price, ltp, broker_reported_pnl, estimated_open_pnl,
        pnl, pnl_source, realized_pnl, unrealized_pnl, is_open, is_active, as_of, raw_json
      ) VALUES (
        @broker, @accountKey, @positionKey, @symbol, @exchange, @product,
        @netQuantity, @averagePrice, @ltp, @brokerReportedPnl, @estimatedOpenPnl,
        @pnl, @pnlSource, @realizedPnl, @unrealizedPnl, @isOpen, 1, @asOf, @rawJson
      ) ON CONFLICT(broker, account_key, position_key) DO UPDATE SET
        symbol = excluded.symbol,
        exchange = excluded.exchange,
        product = excluded.product,
        net_quantity = excluded.net_quantity,
        average_price = excluded.average_price,
        ltp = excluded.ltp,
        broker_reported_pnl = excluded.broker_reported_pnl,
        estimated_open_pnl = excluded.estimated_open_pnl,
        pnl = excluded.pnl,
        pnl_source = excluded.pnl_source,
        realized_pnl = excluded.realized_pnl,
        unrealized_pnl = excluded.unrealized_pnl,
        is_open = excluded.is_open,
        is_active = 1,
        as_of = excluded.as_of,
        raw_json = excluded.raw_json
    `);
    this.upsertSyncState = this.db.prepare(`
      INSERT INTO execution_sync_state (
        broker, account_key, resource, last_attempt_at, last_success_at,
        last_error_code, last_error_message, record_count
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(broker, account_key, resource) DO UPDATE SET
        last_attempt_at = excluded.last_attempt_at,
        last_success_at = COALESCE(excluded.last_success_at, execution_sync_state.last_success_at),
        last_error_code = excluded.last_error_code,
        last_error_message = excluded.last_error_message,
        record_count = COALESCE(excluded.record_count, execution_sync_state.record_count)
    `);
  }

  upsertBrokerOrders(broker, accountKey, orders, fetchedAt = new Date().toISOString()) {
    let changed = 0;
    const transaction = this.db.transaction(() => {
      for (const order of orders) {
        if (!order.brokerOrderId) continue;
        const existingByBrokerId = this.db.prepare(`SELECT * FROM execution_orders WHERE broker=? AND account_key=? AND broker_order_id=? LIMIT 1`).get(broker, accountKey, String(order.brokerOrderId));
        const existingByTag = !existingByBrokerId
          ? this.db.prepare(`SELECT * FROM execution_orders WHERE broker=? AND account_key=? AND COALESCE(broker_order_id,'')='' AND client_request_id IS NOT NULL AND is_local=0`)
            .all(broker, accountKey).find((row) => isSameTag(broker, row.client_request_id, order))
          : null;
        const recordKey = existingByBrokerId?.record_key ?? existingByTag?.record_key ?? String(order.brokerOrderId);
        const priorRow = this.readOrder.get(broker, accountKey, recordKey);
        const prior = priorRow ? {
          broker: priorRow.broker,
          accountKey: priorRow.account_key,
          recordKey: priorRow.record_key,
          clientRequestId: priorRow.client_request_id,
          brokerOrderId: priorRow.broker_order_id,
          symbol: priorRow.symbol,
          exchange: priorRow.exchange,
          product: priorRow.product,
          side: priorRow.side,
          orderType: priorRow.order_type,
          quantity: priorRow.quantity,
          limitPrice: priorRow.limit_price,
          triggerPrice: priorRow.trigger_price,
          filledQuantity: priorRow.filled_quantity,
          remainingQuantity: priorRow.remaining_quantity,
          averageFillPrice: priorRow.average_fill_price,
          status: priorRow.status,
          rawStatus: priorRow.raw_status,
          statusMessage: priorRow.status_message,
          orderTime: priorRow.order_time,
          raw: priorRow.raw_json ? JSON.parse(priorRow.raw_json) : null,
        } : null;
        // A row we could not confirm, or closed ourselves, takes the broker's answer.
        if (prior && (priorRow.raw_status === CLOSED_BY_APP || !priorRow.broker_order_id)) {
          prior.status = "UNKNOWN";
          prior.rawStatus = null;
          prior.statusMessage = null;
        }
        const merged = mergeOrderState(prior, order);
        const createdAt = priorRow?.created_at ?? fetchedAt;
        const params = {
          broker,
          accountKey,
          recordKey,
          clientRequestId: priorRow?.client_request_id ?? order.clientRequestId ?? null,
          brokerOrderId: order.brokerOrderId,
          symbol: merged.symbol || "",
          exchange: merged.exchange || "",
          product: merged.product || "",
          side: merged.side || "",
          orderType: merged.orderType || "",
          quantity: Math.max(0, Math.trunc(Number(merged.quantity ?? 0))),
          limitPrice: merged.limitPrice ?? null,
          triggerPrice: merged.triggerPrice ?? null,
          filledQuantity: Math.max(0, Math.trunc(Number(merged.filledQuantity ?? 0))),
          remainingQuantity: Math.max(0, Math.trunc(Number(merged.remainingQuantity ?? 0))),
          averageFillPrice: merged.averageFillPrice ?? null,
          status: merged.status || "UNKNOWN",
          rawStatus: merged.rawStatus ?? null,
          statusMessage: merged.statusMessage ?? null,
          orderTime: merged.orderTime ?? null,
          rawJson: jsonOrNull(order.raw),
          isLocal: 0,
          createdAt,
          updatedAt: fetchedAt,
        };
        this.upsertOrder.run(params);
        if (!priorRow || String(priorRow.status) !== String(params.status)) {
          this.insertEvent.run(
            randomUUID(), broker, accountKey, recordKey, order.brokerOrderId,
            priorRow ? "BROKER_STATUS_CHANGED" : "BROKER_ORDER_DISCOVERED",
            priorRow?.status ?? null, params.status, "BROKER_RECONCILIATION", fetchedAt,
            jsonOrNull({ quantity: params.quantity, filledQuantity: params.filledQuantity, rawStatus: params.rawStatus }),
          );
        }
        changed += 1;
      }
    });
    transaction();
    return changed;
  }

  createDryRunOrder(broker, accountKey, orderRequest, now = new Date().toISOString()) {
    const existing = this.db.prepare(`
      SELECT * FROM execution_orders
      WHERE broker = ? AND account_key = ? AND client_request_id = ?
      LIMIT 1
    `).get(broker, accountKey, orderRequest.clientRequestId);
    if (existing) return { order: viewOrderRow(existing), idempotentReplay: true };

    const recordKey = `local:${orderRequest.clientRequestId}`;
    const row = {
      broker,
      accountKey,
      recordKey,
      clientRequestId: orderRequest.clientRequestId,
      brokerOrderId: null,
      symbol: orderRequest.symbol,
      exchange: orderRequest.exchange,
      product: orderRequest.product,
      side: orderRequest.side,
      orderType: orderRequest.orderType,
      quantity: orderRequest.quantity,
      limitPrice: orderRequest.limitPrice,
      triggerPrice: orderRequest.triggerPrice,
      filledQuantity: 0,
      remainingQuantity: orderRequest.quantity,
      averageFillPrice: null,
      status: "DRY_RUN",
      rawStatus: null,
      statusMessage: "Simulation only. No broker request was sent.",
      orderTime: now,
      rawJson: jsonOrNull({ dryRun: true, source: "AJ_EXECUTION_SERVICE" }),
      isLocal: 1,
      createdAt: now,
      updatedAt: now,
    };
    this.upsertOrder.run(row);
    this.insertEvent.run(randomUUID(), broker, accountKey, recordKey, null, "DRY_RUN_INTENT_CREATED", null, "DRY_RUN", "LOCAL_SIMULATION", now, jsonOrNull({ clientRequestId: row.clientRequestId }));
    return { order: viewOrderRow(this.readOrder.get(broker, accountKey, recordKey)), idempotentReplay: false };
  }

  findOrderByClientRequestId(broker, accountKey, clientRequestId) {
    const row = this.db.prepare(`SELECT * FROM execution_orders WHERE broker=? AND account_key=? AND client_request_id=? LIMIT 1`).get(broker, accountKey, clientRequestId);
    return viewOrderRow(row);
  }

  createLiveOrderIntent(broker, accountKey, orderRequest, now = new Date().toISOString()) {
    const transaction = this.db.transaction(() => {
      const existing = this.db.prepare(`SELECT * FROM execution_orders WHERE broker=? AND account_key=? AND client_request_id=? LIMIT 1`).get(broker, accountKey, orderRequest.clientRequestId);
      if (existing) return { order: viewOrderRow(existing), idempotentReplay: true };
      const recordKey = `local:${orderRequest.clientRequestId}`;
      const row = {
        broker, accountKey, recordKey, clientRequestId: orderRequest.clientRequestId, brokerOrderId: null,
        symbol: orderRequest.symbol, exchange: orderRequest.exchange, product: orderRequest.product, side: orderRequest.side,
        orderType: orderRequest.orderType, quantity: orderRequest.quantity, limitPrice: orderRequest.limitPrice, triggerPrice: orderRequest.triggerPrice,
        filledQuantity: 0, remainingQuantity: orderRequest.quantity, averageFillPrice: null, status: "SUBMITTING", rawStatus: null,
        statusMessage: "Submission started; reconcile before retrying if the result is uncertain.", orderTime: now,
        rawJson: jsonOrNull({ mode: "live", source: "AJ_EXECUTION_SERVICE" }), isLocal: 0, createdAt: now, updatedAt: now
      };
      this.upsertOrder.run(row);
      this.insertEvent.run(randomUUID(), broker, accountKey, recordKey, null, "LIVE_SUBMISSION_STARTED", null, "SUBMITTING", "AJ_EXECUTION_SERVICE", now, jsonOrNull({ clientRequestId: orderRequest.clientRequestId }));
      return { order: viewOrderRow(this.readOrder.get(broker, accountKey, recordKey)), idempotentReplay: false };
    });
    return transaction();
  }

  recordLiveOrderAcknowledgement(broker, accountKey, recordKey, acknowledgement, now = new Date().toISOString()) {
    const transaction = this.db.transaction(() => {
      const prior = this.readOrder.get(broker, accountKey, recordKey);
      if (!prior) throw new Error("Live order intent disappeared before acknowledgement persistence.");
      const brokerOrderId = String(acknowledgement?.brokerOrderId ?? acknowledgement?.orderId ?? acknowledgement?.id ?? "").trim();
      if (!brokerOrderId) throw Object.assign(new Error("Broker response did not include an order ID; reconcile the order book."), { code: "BROKER_ACK_MISSING_ORDER_ID", httpStatus: 502 });
      const status = String(acknowledgement?.status ?? "OPEN").toUpperCase();
      this.db.prepare(`UPDATE execution_orders SET broker_order_id=?,status=?,raw_status=?,status_message=?,raw_json=?,updated_at=? WHERE broker=? AND account_key=? AND record_key=?`)
        .run(brokerOrderId, status, acknowledgement?.rawStatus ?? status, acknowledgement?.message ?? "Broker acknowledged order; status will be reconciled.", jsonOrNull(acknowledgement?.raw ?? acknowledgement), now, broker, accountKey, recordKey);
      this.insertEvent.run(randomUUID(), broker, accountKey, recordKey, brokerOrderId, "BROKER_ACKNOWLEDGED", prior.status, status, "BROKER_API", now, jsonOrNull({ brokerOrderId }));
      return viewOrderRow(this.readOrder.get(broker, accountKey, recordKey));
    });
    return transaction();
  }

  recordLiveSubmissionError(broker, accountKey, recordKey, error, now = new Date().toISOString()) {
    const prior = this.readOrder.get(broker, accountKey, recordKey);
    if (!prior) return;
    const definiteReject = Number(error?.httpStatus) >= 400 && Number(error?.httpStatus) < 500;
    const status = definiteReject ? "REJECTED" : "SUBMISSION_UNKNOWN";
    const message = (typeof error?.message === "string" && error.message.trim()) ? error.message.trim().slice(0, 400) : (definiteReject ? "Broker rejected the order request; reconcile broker order book before any new submission." : "Submission result uncertain; reconcile broker order book before retrying.");
    const transaction = this.db.transaction(() => {
      this.db.prepare(`UPDATE execution_orders SET status=?, status_message=?, raw_json=?, updated_at=? WHERE broker=? AND account_key=? AND record_key=?`)
        .run(status, message, jsonOrNull({ code: error?.code, message }), now, broker, accountKey, recordKey);
      this.insertEvent.run(randomUUID(), broker, accountKey, recordKey, prior.broker_order_id, definiteReject ? "LIVE_SUBMISSION_REJECTED" : "LIVE_SUBMISSION_UNCERTAIN", prior.status, status, "BROKER_API", now, jsonOrNull({ code: error?.code }));
    }); transaction();
  }

  // Unfinished day orders from an earlier day can no longer be working.
  closeOldOrders(broker, accountKey, nowMs = Date.now()) {
    const today = indiaDay(nowMs);
    const marks = UNFINISHED.map(() => "?").join(",");
    const rows = this.db.prepare(`SELECT * FROM execution_orders WHERE broker=? AND account_key=? AND is_local=0 AND status IN (${marks})`)
      .all(broker, accountKey, ...UNFINISHED);
    for (const row of rows) {
      const touched = Date.parse(row.updated_at);
      if (!Number.isFinite(touched) || indiaDay(touched) >= today) continue;
      if (row.broker_order_id) this._closeByApp(row, "EXPIRED", "Unfinished day order from an earlier day.", nowMs);
      else this._closeByApp(row, "REJECTED", "Not confirmed by the broker: no order ID was received.", nowMs);
    }
  }

  _closeByApp(row, status, message, nowMs = Date.now()) {
    const now = new Date(nowMs).toISOString();
    this.db.prepare(`UPDATE execution_orders SET status=?, raw_status=?, status_message=?, updated_at=? WHERE broker=? AND account_key=? AND record_key=?`)
      .run(status, CLOSED_BY_APP, message, now, row.broker, row.account_key, row.record_key);
    this.insertEvent.run(randomUUID(), row.broker, row.account_key, row.record_key, row.broker_order_id, `CLOSED_BY_APP_${status}`, row.status, status, "AJ_EXECUTION_SERVICE", now, jsonOrNull({ message }));
  }

  getUnconfirmedOrders(broker, accountKey) {
    const marks = UNCONFIRMED.map(() => "?").join(",");
    return this.db.prepare(`SELECT * FROM execution_orders WHERE broker=? AND account_key=? AND is_local=0 AND COALESCE(broker_order_id,'')='' AND client_request_id IS NOT NULL AND status IN (${marks})`)
      .all(broker, accountKey, ...UNCONFIRMED).map(viewOrderRow);
  }

  // Call after upsertBrokerOrders. book = broker order list, or null if it could not be read.
  resolveUnconfirmedOrder(broker, accountKey, recordKey, book, { final = true, brokerReply = "" } = {}) {
    const row = this.readOrder.get(broker, accountKey, recordKey);
    if (!row) return { outcome: "GONE", order: null };
    if (row.broker_order_id) return { outcome: "FOUND", order: viewOrderRow(row) };
    if (!UNCONFIRMED.includes(row.status)) return { outcome: "CLOSED", order: viewOrderRow(row) };
    const owner = this.db.prepare(`SELECT * FROM execution_orders WHERE broker=? AND account_key=? AND broker_order_id=? LIMIT 1`);
    // The broker order was already saved as its own row: this row is a duplicate.
    const twin = (book ?? []).filter((order) => isSameTag(broker, row.client_request_id, order))
      .map((order) => owner.get(broker, accountKey, String(order.brokerOrderId))).find(Boolean);
    if (twin) {
      this.db.prepare(`DELETE FROM execution_orders WHERE broker=? AND account_key=? AND record_key=?`).run(broker, accountKey, recordKey);
      this.insertEvent.run(randomUUID(), broker, accountKey, recordKey, twin.broker_order_id, "DUPLICATE_ROW_REMOVED", row.status, twin.status, "BROKER_RECONCILIATION", new Date().toISOString(), null);
      return { outcome: "FOUND", order: viewOrderRow(twin) };
    }
    if (!final) return { outcome: "WAIT", order: viewOrderRow(row) };

    const label = String(broker).toUpperCase();
    const reply = brokerReply ? ` Broker reply: ${brokerReply}` : "";
    const lookAlike = (book ?? []).some((order) => {
      const saved = owner.get(broker, accountKey, String(order.brokerOrderId));
      const takenByOther = saved?.client_request_id && saved.client_request_id !== row.client_request_id;
      return !takenByOther && couldBeSame(row, order);
    });
    if (book && !lookAlike) {
      this._closeByApp(row, "REJECTED", `Not found in the ${label} order book.${reply}`.slice(0, 400));
      return { outcome: "NOT_FOUND", order: viewOrderRow(this.readOrder.get(broker, accountKey, recordKey)) };
    }
    const why = book ? `a similar order is in the ${label} order book` : `the ${label} order book could not be read`;
    this.db.prepare(`UPDATE execution_orders SET status='SUBMISSION_UNKNOWN', status_message=? WHERE broker=? AND account_key=? AND record_key=?`)
      .run(`Not confirmed: ${why}. Check your broker app before ordering again.${reply}`.slice(0, 400), broker, accountKey, recordKey);
    return { outcome: book ? "UNSURE" : "UNREADABLE", order: viewOrderRow(this.readOrder.get(broker, accountKey, recordKey)) };
  }

  getOwnedBrokerOrder(broker, accountKey, brokerOrderId) {
    return viewOrderRow(this.db.prepare(`SELECT * FROM execution_orders WHERE broker=? AND account_key=? AND broker_order_id=? LIMIT 1`).get(broker, accountKey, brokerOrderId));
  }
  getOrderByRecordKey(broker, accountKey, recordKey) { return viewOrderRow(this.readOrder.get(broker, accountKey, recordKey)); }
  recordOrderMutation(broker, accountKey, recordKey, operation, result, now = new Date().toISOString()) {
    const transaction = this.db.transaction(() => {
      const prior = this.readOrder.get(broker, accountKey, recordKey);
      if (!prior) return null;
      const target = operation === "cancel" ? "CANCEL_PENDING" : "MODIFY_PENDING";
      this.db.prepare(`UPDATE execution_orders SET status=?,status_message=?,raw_json=?,updated_at=? WHERE broker=? AND account_key=? AND record_key=?`)
        .run(target, `Broker ${operation} acknowledged; reconcile final state.`, jsonOrNull(result), now, broker, accountKey, recordKey);
      this.insertEvent.run(randomUUID(), broker, accountKey, recordKey, prior.broker_order_id, `BROKER_${operation.toUpperCase()}_ACKNOWLEDGED`, prior.status, target, "BROKER_API", now, jsonOrNull(result));
      return this.getOrderByRecordKey(broker, accountKey, recordKey);
    });
    return transaction();
  }

  createPaperOrder(broker, accountKey, request, now = new Date().toISOString()) {
    this.ensurePaperAccount(broker, accountKey, now);
    const transaction = this.db.transaction(() => {
      const prior = this.db.prepare(`SELECT * FROM paper_orders WHERE broker=? AND account_key=? AND client_request_id=?`).get(broker, accountKey, request.clientRequestId);
      if (prior) return { order: this._paperOrderView(prior), idempotentReplay: true };
      const recordKey = `paper:${randomUUID()}`;
      this.db.prepare(`INSERT INTO paper_orders (broker,account_key,record_key,client_request_id,symbol,broker_symbol,instrument_id,exchange,product,side,order_type,quantity,lot_size,limit_price,trigger_price,filled_quantity,remaining_quantity,average_fill_price,status,status_message,order_time,created_at,updated_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,0,?,?,?, ?,?,?,?)`).run(broker, accountKey, recordKey, request.clientRequestId, request.symbol, request.brokerSymbol ?? request.symbol, request.instrumentId ?? "", request.exchange, request.product, request.side, request.orderType, request.quantity, request.lotSize ?? 1, request.limitPrice, request.triggerPrice, request.quantity, null, "OPEN", "Paper order accepted; awaiting a fresh server-side price.", now, now, now);
      this.recordPaperEvent(broker, accountKey, recordKey, "PAPER_ORDER_ACCEPTED", { clientRequestId: request.clientRequestId }, null, "OPEN", now);
      return { order: this.getPaperOrder(broker, accountKey, recordKey), idempotentReplay: false };
    });
    return transaction();
  }

  _paperOrderView(row) { return row ? { broker: row.broker, accountKey: row.account_key, recordKey: row.record_key, clientRequestId: row.client_request_id, brokerOrderId: null, symbol: row.symbol, brokerSymbol: row.broker_symbol || row.symbol, instrumentId: row.instrument_id || "", exchange: row.exchange, product: row.product, side: row.side, orderType: row.order_type, quantity: row.quantity, lotSize: row.lot_size ?? 1, limitPrice: row.limit_price, triggerPrice: row.trigger_price, filledQuantity: row.filled_quantity, remainingQuantity: row.remaining_quantity, averageFillPrice: row.average_fill_price, status: row.status, statusMessage: row.status_message, orderTime: row.order_time, isLocal: true, createdAt: row.created_at, updatedAt: row.updated_at } : null; }
  getPaperOrder(broker, accountKey, recordKey) { return this._paperOrderView(this.db.prepare(`SELECT * FROM paper_orders WHERE broker=? AND account_key=? AND (record_key=? OR client_request_id=?)`).get(broker, accountKey, recordKey, recordKey)); }
  recordPaperEvent(broker, accountKey, recordKey, eventType, details = {}, fromStatus = null, toStatus = null, now = new Date().toISOString()) {
    this.db.prepare(`INSERT INTO paper_order_events (event_id,broker,account_key,record_key,event_type,from_status,to_status,event_at,details_json) VALUES (?,?,?,?,?,?,?,?,?)`)
      .run(randomUUID(), broker, accountKey, recordKey, eventType, fromStatus, toStatus, now, jsonOrNull(details));
  }
  applyPaperFill(broker, accountKey, recordKey, quantity, price, quoteTime, now = new Date().toISOString()) {
    const run = this.db.transaction(() => {
      const row = this.db.prepare(`SELECT * FROM paper_orders WHERE broker=? AND account_key=? AND record_key=?`).get(broker, accountKey, recordKey);
      if (!row || !["OPEN", "PARTIALLY_FILLED"].includes(row.status)) return this._paperOrderView(row);
      const px = Number(price);
      let qty = Math.min(row.remaining_quantity, Math.max(0, Math.trunc(Number(quantity))));
      if (!qty || !Number.isFinite(px) || px <= 0) return this._paperOrderView(row);
      const account = this.ensurePaperAccount(broker, accountKey, now);
      if (row.side === "BUY") {
        const openPositions = this.db.prepare(`SELECT net_quantity,average_price,last_price FROM paper_positions WHERE broker=? AND account_key=? AND net_quantity<0`).all(broker, accountKey);
        const shortReserve = openPositions.reduce((sum, position) => sum + Math.abs(Number(position.net_quantity)) * Number(position.last_price || position.average_price || 0), 0);
        const pendingLimitReserve = this.db.prepare(`SELECT COALESCE(SUM(remaining_quantity * limit_price),0) AS amount FROM paper_orders WHERE broker=? AND account_key=? AND record_key<>? AND side='BUY' AND order_type='LIMIT' AND status IN ('OPEN','PARTIALLY_FILLED')`).get(broker, accountKey, recordKey)?.amount ?? 0;
        const available = Number(account.cash_balance) - shortReserve - Number(pendingLimitReserve);
        qty = Math.min(qty, Math.max(0, Math.floor((available + 1e-8) / px)));
        if (!qty) {
          const status = Number(row.filled_quantity) > 0 ? "PARTIALLY_FILLED" : "REJECTED";
          const message = "Insufficient simulated Paper buying power for the remaining quantity.";
          this.db.prepare(`UPDATE paper_orders SET status=?,status_message=?,updated_at=? WHERE broker=? AND account_key=? AND record_key=?`)
            .run(status, message, now, broker, accountKey, recordKey);
          this.recordPaperEvent(broker, accountKey, recordKey, "PAPER_INSUFFICIENT_FUNDS", { availableBalance: available, requiredPerUnit: px }, row.status, status, now);
          return this._paperOrderView(this.db.prepare(`SELECT * FROM paper_orders WHERE broker=? AND account_key=? AND record_key=?`).get(broker, accountKey, recordKey));
        }
      }
      const previousFilled = row.filled_quantity;
      const filled = previousFilled + qty;
      const avg = ((Number(row.average_fill_price || 0) * previousFilled) + px * qty) / filled;
      const remaining = row.quantity - filled;
      const status = remaining === 0 ? "FILLED" : "PARTIALLY_FILLED";
      this.db.prepare(`UPDATE paper_orders SET filled_quantity=?,remaining_quantity=?,average_fill_price=?,status=?,status_message=?,updated_at=? WHERE broker=? AND account_key=? AND record_key=?`)
        .run(filled, remaining, avg, status, remaining ? "Partially filled by paper price engine." : "Filled by paper price engine.", now, broker, accountKey, recordKey);
      const tradeKey = `paper-fill:${recordKey}:${filled}`;
      this.db.prepare(`INSERT INTO paper_trades (broker,account_key,trade_key,order_key,symbol,broker_symbol,exchange,product,side,quantity,price,trade_value,trade_time) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`)
        .run(broker, accountKey, tradeKey, recordKey, row.symbol, row.broker_symbol || row.symbol, row.exchange, row.product, row.side, qty, px, qty * px, quoteTime || now);
      const positionKey = [row.symbol, row.exchange, row.product].join("|");
      const pos = this.db.prepare(`SELECT * FROM paper_positions WHERE broker=? AND account_key=? AND position_key=?`).get(broker, accountKey, positionKey);
      const oldQty = Number(pos?.net_quantity || 0), signedFill = row.side === "BUY" ? qty : -qty, newQty = oldQty + signedFill;
      let realized = Number(pos?.realized_pnl || 0), avgPrice = Number(pos?.average_price || 0);
      if (oldQty === 0 || Math.sign(oldQty) === Math.sign(signedFill)) avgPrice = ((Math.abs(oldQty) * avgPrice) + (qty * px)) / Math.abs(newQty);
      else {
        const closed = Math.min(Math.abs(oldQty), qty);
        realized += (px - avgPrice) * closed * Math.sign(oldQty);
        if (newQty === 0) avgPrice = 0;
        else if (Math.sign(newQty) !== Math.sign(oldQty)) avgPrice = px;
      }
      let riskState = {};
      try { riskState = oldQty !== 0 ? JSON.parse(String(pos?.risk_json ?? "{}")) : {}; } catch { riskState = {}; }
      const openedNewDirection = oldQty === 0 || (newQty !== 0 && Math.sign(newQty) !== Math.sign(oldQty));
      const closesExisting = oldQty !== 0 && Math.sign(oldQty) !== Math.sign(signedFill);
      const exitEvent = closesExisting ? { price: px, quantity: Math.min(Math.abs(oldQty), qty), time: quoteTime || now, side: row.side } : null;
      if (openedNewDirection) {
        riskState = {
          entryTime: quoteTime || now,
          initialEntryPrice: avgPrice,
          initialQuantity: Math.abs(newQty),
          initialSide: signedFill > 0 ? "BUY" : "SELL",
          lotSize: Math.max(1, Math.trunc(Number(row.lot_size) || 1)),
          ...defaultPaperTargetLots(Math.abs(newQty), row.lot_size),
          targetAllocationMode: "AUTO",
          // All four pills start at the actual average fill and remain inert
          // until explicitly dragged and confirmed by the user.
          stopLoss: avgPrice,
          tp1: avgPrice,
          tp2: avgPrice,
          tp3: avgPrice,
          stopLossArmed: false,
          tp1Armed: false,
          tp2Armed: false,
          tp3Armed: false,
          hitTargets: [],
          targetEvents: [],
          stopEvents: [],
          exitEvents: exitEvent ? [exitEvent] : [],
        };
      } else if (Math.sign(oldQty) === Math.sign(signedFill)) {
        riskState.entryTime ||= quoteTime || now;
        riskState.initialEntryPrice = avgPrice;
        const previousInitialQuantity = Math.max(0, Math.trunc(Number(riskState.initialQuantity) || Math.abs(oldQty)));
        riskState.initialQuantity = Math.abs(newQty);
        const effectiveLotSize = Math.max(1, Math.trunc(Number(riskState.lotSize) || Number(row.lot_size) || 1));
        const addedLots = Math.max(0, Math.ceil(Math.abs(newQty) / effectiveLotSize) - Math.ceil(previousInitialQuantity / effectiveLotSize));
        if (riskState.targetAllocationMode === "CUSTOM") {
          const completedTargets = new Set((Array.isArray(riskState.hitTargets) ? riskState.hitTargets : []).map(Number));
          const allocationField = [1, 2, 3].find((target) => !completedTargets.has(target));
          if (allocationField) {
            const field = `tp${allocationField}Lots`;
            riskState[field] = Math.max(0, Math.trunc(Number(riskState[field]) || 0)) + addedLots;
          }
        } else if (riskState.targetAllocationMode === "WEIGHTED" && riskState.tpAllocationWeights) {
          const completedTargets = new Set((Array.isArray(riskState.hitTargets) ? riskState.hitTargets : []).map(Number));
          Object.assign(riskState, weightedPaperTargetLots(
            Math.abs(newQty),
            effectiveLotSize,
            completedTargets,
            riskState.tpAllocationWeights
          ));
          riskState.targetAllocationMode = "WEIGHTED";
        } else {
          Object.assign(riskState, defaultPaperTargetLots(Math.abs(newQty), effectiveLotSize));
          riskState.targetAllocationMode = "AUTO";
        }
      } else if (exitEvent) {
        riskState.exitEvents = [...(Array.isArray(riskState.exitEvents) ? riskState.exitEvents : []), exitEvent];
      }
      const priorRisk = JSON.stringify(riskState);
      const insertPos = this.db.prepare(`INSERT INTO paper_positions (broker,account_key,position_key,symbol,broker_symbol,instrument_id,exchange,product,net_quantity,average_price,realized_pnl,last_price,unrealized_pnl,risk_json,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(broker,account_key,position_key) DO UPDATE SET broker_symbol=excluded.broker_symbol,instrument_id=CASE WHEN excluded.instrument_id<>'' THEN excluded.instrument_id ELSE paper_positions.instrument_id END,net_quantity=excluded.net_quantity,average_price=excluded.average_price,realized_pnl=excluded.realized_pnl,last_price=excluded.last_price,unrealized_pnl=excluded.unrealized_pnl,risk_json=excluded.risk_json,updated_at=excluded.updated_at`);
      insertPos.run(broker, accountKey, positionKey, row.symbol, row.broker_symbol || row.symbol, row.instrument_id || "", row.exchange, row.product, newQty, avgPrice, realized, px, (px - avgPrice) * newQty, priorRisk, now);
      const cashDelta = row.side === "BUY" ? -(qty * px) : qty * px;
      this.db.prepare(`UPDATE paper_accounts SET cash_balance=cash_balance+?,updated_at=? WHERE broker=? AND account_key=?`)
        .run(cashDelta, now, broker, accountKey);
      this.recordPaperEvent(broker, accountKey, recordKey, "PAPER_FILL", { quantity: qty, price: px, quoteTime }, row.status, status, now);
      return this.getPaperOrder(broker, accountKey, recordKey);
    });
    return run();
  }
  cancelPaperOrder(broker, accountKey, recordKey) {
    const transaction = this.db.transaction(() => {
      const row = this.db.prepare(`SELECT * FROM paper_orders WHERE broker=? AND account_key=? AND (record_key=? OR client_request_id=?)`).get(broker, accountKey, recordKey, recordKey);
      if (!row) throw Object.assign(new Error("Paper order not found in this account."), { code: "PAPER_ORDER_NOT_FOUND", httpStatus: 404 });
      if (!["OPEN", "PARTIALLY_FILLED"].includes(row.status)) throw Object.assign(new Error("Only open paper orders can be cancelled."), { code: "PAPER_ORDER_TERMINAL", httpStatus: 409 });
      const now = new Date().toISOString();
      this.db.prepare(`UPDATE paper_orders SET status='CANCELLED',status_message='Cancelled by user.',updated_at=? WHERE broker=? AND account_key=? AND record_key=?`).run(now, broker, accountKey, row.record_key);
      this.recordPaperEvent(broker, accountKey, row.record_key, "PAPER_CANCELLED", {}, row.status, "CANCELLED", now);
      return this.getPaperOrder(broker, accountKey, row.record_key);
    });
    return transaction();
  }

  modifyPaperOrder(broker, accountKey, recordKey, changes = {}) {
    const transaction = this.db.transaction(() => {
      const row = this.db.prepare(`SELECT * FROM paper_orders WHERE broker=? AND account_key=? AND (record_key=? OR client_request_id=?)`).get(broker, accountKey, recordKey, recordKey);
      if (!row) throw Object.assign(new Error("Paper order not found in this account."), { code: "PAPER_ORDER_NOT_FOUND", httpStatus: 404 });
      if (!["OPEN", "PARTIALLY_FILLED"].includes(row.status)) throw Object.assign(new Error("Only open paper orders can be modified."), { code: "PAPER_ORDER_TERMINAL", httpStatus: 409 });
      const quantity = changes.quantity === undefined ? row.quantity : Number(changes.quantity);
      const orderType = String(changes.orderType ?? row.order_type).toUpperCase();
      const limitPrice = changes.limitPrice === undefined ? row.limit_price : changes.limitPrice;
      const triggerPrice = changes.triggerPrice === undefined ? row.trigger_price : changes.triggerPrice;
      if (!Number.isInteger(quantity) || quantity < row.filled_quantity || quantity < 1) throw Object.assign(new Error("Modified quantity cannot be less than filled quantity."), { code: "INVALID_QUANTITY", httpStatus: 400 });
      if (!["MARKET", "LIMIT", "SL", "SL-M"].includes(orderType)) throw Object.assign(new Error("Unsupported paper order type."), { code: "INVALID_ORDER_TYPE", httpStatus: 400 });
      if (orderType === "LIMIT" && !(Number(limitPrice) > 0)) throw Object.assign(new Error("A positive limit price is required."), { code: "INVALID_LIMIT_PRICE", httpStatus: 400 });
      if (["SL", "SL-M"].includes(orderType) && !(Number(triggerPrice) > 0)) throw Object.assign(new Error("A positive trigger price is required."), { code: "INVALID_TRIGGER_PRICE", httpStatus: 400 });
      const remaining = quantity - row.filled_quantity;
      const status = remaining === 0 ? "FILLED" : row.filled_quantity > 0 ? "PARTIALLY_FILLED" : "OPEN";
      const now = new Date().toISOString();
      this.db.prepare(`UPDATE paper_orders SET quantity=?,remaining_quantity=?,order_type=?,limit_price=?,trigger_price=?,status=?,status_message='Modified in Paper Trade.',updated_at=? WHERE broker=? AND account_key=? AND record_key=?`)
        .run(quantity, remaining, orderType, limitPrice, triggerPrice, status, now, broker, accountKey, row.record_key);
      this.recordPaperEvent(broker, accountKey, row.record_key, "PAPER_ORDER_MODIFIED", { quantity, orderType, limitPrice, triggerPrice }, row.status, status, now);
      return this.getPaperOrder(broker, accountKey, row.record_key);
    });
    return transaction();
  }

  markPaperPosition(broker, accountKey, positionKey, price, now = new Date().toISOString()) {
    const row = this.db.prepare(`SELECT * FROM paper_positions WHERE broker=? AND account_key=? AND position_key=?`).get(broker, accountKey, positionKey);
    if (!row || !Number.isFinite(Number(price)) || Number(price) <= 0) return;
    this.db.prepare(`UPDATE paper_positions SET last_price=?,unrealized_pnl=?,updated_at=? WHERE broker=? AND account_key=? AND position_key=?`)
      .run(Number(price), (Number(price) - Number(row.average_price || 0)) * Number(row.net_quantity || 0), now, broker, accountKey, positionKey);
  }
  setPaperPositionRisk(broker, accountKey, positionKey, risk, now = new Date().toISOString()) {
    const row = this.db.prepare(`SELECT * FROM paper_positions WHERE broker=? AND account_key=? AND position_key=?`).get(broker, accountKey, positionKey);
    if (!row) throw Object.assign(new Error("The paper position record is no longer available."), { code: "PAPER_POSITION_NOT_FOUND", httpStatus: 404 });
    this.db.prepare(`UPDATE paper_positions SET risk_json=?,updated_at=? WHERE broker=? AND account_key=? AND position_key=?`)
      .run(JSON.stringify(risk), now, broker, accountKey, positionKey);
    return this.getPaperSnapshot(broker, accountKey).positions.find((item) => item.positionKey === positionKey) ?? null;
  }
  getPaperSnapshot(broker, accountKey) {
    const account = this.ensurePaperAccount(broker, accountKey);
    const orders = this.db.prepare(`SELECT * FROM paper_orders WHERE broker=? AND account_key=? ORDER BY order_time DESC LIMIT 500`).all(broker, accountKey).map(r => this._paperOrderView(r));
    const trades = this.db.prepare(`SELECT t.trade_key AS tradeKey,t.order_key AS orderKey,t.symbol,COALESCE(NULLIF(t.broker_symbol,''),o.broker_symbol,t.symbol) AS brokerSymbol,t.exchange,t.product,t.side,t.quantity,t.price,t.trade_value AS tradeValue,t.trade_time AS timestamp FROM paper_trades t LEFT JOIN paper_orders o ON o.broker=t.broker AND o.account_key=t.account_key AND o.record_key=t.order_key WHERE t.broker=? AND t.account_key=? ORDER BY t.trade_time DESC LIMIT 1000`).all(broker, accountKey);
    const allPositions = this.db.prepare(`SELECT position_key AS positionKey,symbol,broker_symbol AS brokerSymbol,instrument_id AS instrumentId,exchange,product,net_quantity AS netQuantity,average_price AS averagePrice,realized_pnl AS realizedPnl,last_price AS lastPrice,unrealized_pnl AS unrealizedPnl,risk_json AS riskJson,updated_at AS updatedAt FROM paper_positions WHERE broker=? AND account_key=? ORDER BY symbol`).all(broker, accountKey).map((row) => {
      let risk = {}; try { risk = JSON.parse(row.riskJson || "{}"); } catch { risk = {}; }
      const { riskJson, ...position } = row;
      return { ...position, ...risk };
    });
    const positions = allPositions.filter(p => Number(p.netQuantity) !== 0);
    const positionHistory = allPositions.filter(p => Number(p.initialQuantity) > 0);
    const realizedPnl = allPositions.reduce((sum, p) => sum + Number(p.realizedPnl || 0), 0); const unrealizedPnl = positions.reduce((sum, p) => sum + Number(p.unrealizedPnl || 0), 0);
    const shortReserve = positions.filter(p => Number(p.netQuantity) < 0).reduce((sum, p) => sum + Math.abs(Number(p.netQuantity)) * Number(p.lastPrice || p.averagePrice || 0), 0);
    const pendingOrderReserve = orders.filter(o => ["OPEN", "PARTIALLY_FILLED"].includes(String(o.status).toUpperCase()) && o.side === "BUY" && o.orderType === "LIMIT" && Number(o.limitPrice) > 0)
      .reduce((sum, o) => sum + Number(o.remainingQuantity) * Number(o.limitPrice), 0);
    const marketValue = positions.reduce((sum, p) => sum + Number(p.netQuantity) * Number(p.lastPrice || p.averagePrice || 0), 0);
    const availableBalance = Number(account.cash_balance) - shortReserve - pendingOrderReserve;
    return {
      orders, trades, positions, positionHistory,
      account: {
        currency: "INR", startingCapital: Number(account.starting_capital), cashBalance: Number(account.cash_balance), availableBalance,
        reservedForShortPositions: shortReserve, reservedForWorkingOrders: pendingOrderReserve, marketValue, equity: Number(account.cash_balance) + marketValue,
        realizedPnl, unrealizedPnl, source: "PAPER_SIMULATION_LEDGER"
      },
      pnl: { realizedPnl, unrealizedPnl, totalPnl: realizedPnl + unrealizedPnl, source: "PAPER_SIMULATION", fees: null },
    };
  }

  ensurePaperAccount(broker, accountKey, now = new Date().toISOString()) {
    let account = this.db.prepare(`SELECT * FROM paper_accounts WHERE broker=? AND account_key=?`).get(broker, accountKey);
    if (account) return account;
    const configured = Number(process.env.AJ_PAPER_STARTING_CAPITAL_INR);
    const startingCapital = Number.isFinite(configured) && configured >= 1 ? configured : 50_000;
    const realized = Number(this.db.prepare(`SELECT COALESCE(SUM(realized_pnl),0) AS amount FROM paper_positions WHERE broker=? AND account_key=?`).get(broker, accountKey)?.amount || 0);
    const openLongCost = Number(this.db.prepare(`SELECT COALESCE(SUM(net_quantity * average_price),0) AS amount FROM paper_positions WHERE broker=? AND account_key=? AND net_quantity>0`).get(broker, accountKey)?.amount || 0);
    const cashBalance = startingCapital + realized - openLongCost;
    this.db.prepare(`INSERT OR IGNORE INTO paper_accounts (broker,account_key,starting_capital,cash_balance,created_at,updated_at) VALUES (?,?,?,?,?,?)`)
      .run(broker, accountKey, startingCapital, cashBalance, now, now);
    account = this.db.prepare(`SELECT * FROM paper_accounts WHERE broker=? AND account_key=?`).get(broker, accountKey);
    return account;
  }

  setPaperStartingCapital(broker, accountKey, startingCapital, now = new Date().toISOString()) {
    const transaction = this.db.transaction(() => {
      const account = this.ensurePaperAccount(broker, accountKey, now);
      const openPosition = this.db.prepare(`SELECT 1 FROM paper_positions WHERE broker=? AND account_key=? AND net_quantity<>0 LIMIT 1`).get(broker, accountKey);
      const openOrder = this.db.prepare(`SELECT 1 FROM paper_orders WHERE broker=? AND account_key=? AND status IN ('OPEN','PARTIALLY_FILLED') LIMIT 1`).get(broker, accountKey);
      if (openPosition || openOrder) throw Object.assign(new Error("Close open Paper positions and complete or cancel working Paper orders before changing starting capital."), { code: "PAPER_CAPITAL_ACCOUNT_ACTIVE", httpStatus: 409 });
      const delta = Number(startingCapital) - Number(account.starting_capital);
      this.db.prepare(`UPDATE paper_accounts SET starting_capital=?,cash_balance=cash_balance+?,updated_at=? WHERE broker=? AND account_key=?`)
        .run(Number(startingCapital), delta, now, broker, accountKey);
      return this.db.prepare(`SELECT * FROM paper_accounts WHERE broker=? AND account_key=?`).get(broker, accountKey);
    });
    const account = transaction();
    return this.getPaperSnapshot(broker, accountKey).account;
  }

  upsertBrokerTrades(broker, accountKey, trades, fetchedAt = new Date().toISOString()) {
    const transaction = this.db.transaction(() => {
      for (const trade of trades) {
        if (!trade.tradeKey) continue;
        this.upsertTrade.run({
          ...trade,
          broker,
          accountKey,
          rawJson: jsonOrNull(trade.raw),
          fetchedAt,
        });
      }
    });
    transaction();
    return trades.length;
  }

  replacePositionSnapshot(broker, accountKey, positions, fetchedAt = new Date().toISOString()) {
    const transaction = this.db.transaction(() => {
      this.db.prepare(`UPDATE execution_positions SET is_active = 0 WHERE broker = ? AND account_key = ?`).run(broker, accountKey);
      for (const position of positions) {
        if (!position.positionKey) continue;
        this.upsertPosition.run({
          ...position,
          broker,
          accountKey,
          isOpen: position.isOpen ? 1 : 0,
          asOf: position.asOf || fetchedAt,
          rawJson: jsonOrNull(position.raw),
        });
      }
    });
    transaction();
    return positions.length;
  }

  updateSyncState({ broker, accountKey, resource, attemptedAt = new Date().toISOString(), success = false, errorCode = null, errorMessage = null, recordCount = null }) {
    this.upsertSyncState.run(
      broker,
      accountKey,
      resource,
      attemptedAt,
      success ? attemptedAt : null,
      success ? null : errorCode,
      success ? null : errorMessage,
      recordCount,
    );
  }

  getSyncState(broker, accountKey) {
    return this.db.prepare(`
      SELECT resource, last_attempt_at AS lastAttemptAt, last_success_at AS lastSuccessAt,
             last_error_code AS lastErrorCode, last_error_message AS lastErrorMessage,
             record_count AS recordCount
      FROM execution_sync_state WHERE broker = ? AND account_key = ? ORDER BY resource
    `).all(broker, accountKey);
  }

  getOrders(broker, accountKey, limit = 500) {
    return this.db.prepare(`
      SELECT * FROM execution_orders WHERE broker = ? AND account_key = ?
      ORDER BY COALESCE(order_time, updated_at) DESC LIMIT ?
    `).all(broker, accountKey, limit).map(viewOrderRow);
  }

  getTrades(broker, accountKey, limit = 1000) {
    return this.db.prepare(`
      SELECT broker, account_key AS accountKey, trade_key AS tradeKey,
             broker_trade_id AS brokerTradeId, broker_order_id AS brokerOrderId,
             symbol, exchange, product, side, quantity, price, trade_value AS tradeValue,
             trade_time AS timestamp, fetched_at AS fetchedAt
      FROM execution_trades WHERE broker = ? AND account_key = ?
      ORDER BY trade_time DESC LIMIT ?
    `).all(broker, accountKey, limit);
  }

  getPositions(broker, accountKey, { includeFlat = false } = {}) {
    const flatClause = includeFlat ? "" : " AND is_open = 1";
    return this.db.prepare(`
      SELECT broker, account_key AS accountKey, position_key AS positionKey,
             symbol, exchange, product, net_quantity AS netQuantity,
             average_price AS averagePrice, ltp, broker_reported_pnl AS brokerReportedPnl,
             estimated_open_pnl AS estimatedOpenPnl, pnl, pnl_source AS pnlSource,
             realized_pnl AS realizedPnl, unrealized_pnl AS unrealizedPnl,
             is_open AS isOpen, is_active AS isActive, as_of AS asOf
      FROM execution_positions WHERE broker = ? AND account_key = ? AND is_active = 1${flatClause}
      ORDER BY symbol
    `).all(broker, accountKey).map((row) => ({ ...row, isOpen: Boolean(row.isOpen), isActive: Boolean(row.isActive) }));
  }

  getOrderEvents(broker, accountKey, limit = 200) {
    return this.db.prepare(`
      SELECT event_id AS eventId, broker, account_key AS accountKey,
             record_key AS recordKey, broker_order_id AS brokerOrderId,
             event_type AS eventType, from_status AS fromStatus,
             to_status AS toStatus, source, event_at AS eventAt
      FROM execution_order_events WHERE broker = ? AND account_key = ?
      ORDER BY event_at DESC LIMIT ?
    `).all(broker, accountKey, limit);
  }

  close() {
    this.db.close();
  }
}

let singleton;
export function getExecutionStore() {
  if (!singleton) singleton = new ExecutionStore();
  return singleton;
}

export function resetExecutionStoreForTests() {
  if (singleton) singleton.close();
  singleton = null;
}
