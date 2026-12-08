// File : server/brokerexecution/executionGateStore.js
import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";

const MODES = new Set(["quick", "paper"]);
const BROKERS = new Set(["fyers", "indstocks", "aliceblue", "zerodha", "dhan"]);

export function createExecutionGateStore(dbPath = path.join(process.cwd(), "server", "brokerexecution", "data", "execution-controls.sqlite")) {
  let db;
  function database() {
    if (!db) {
      fs.mkdirSync(path.dirname(dbPath), { recursive: true });
      db = new Database(dbPath);
      db.pragma("journal_mode = WAL");
      db.pragma("busy_timeout = 5000");
      db.exec(
        "CREATE TABLE IF NOT EXISTS execution_gates (" +
        "tenant_id TEXT NOT NULL, user_id TEXT NOT NULL, broker TEXT NOT NULL," +
        "mode TEXT NOT NULL CHECK (mode IN ('quick','paper')), enabled INTEGER NOT NULL DEFAULT 0," +
        "updated_at TEXT NOT NULL, updated_by TEXT NOT NULL," +
        "PRIMARY KEY (tenant_id, user_id, broker, mode));" +
        "CREATE TABLE IF NOT EXISTS execution_gate_audit (" +
        "id INTEGER PRIMARY KEY AUTOINCREMENT, tenant_id TEXT NOT NULL, user_id TEXT NOT NULL," +
        "broker TEXT NOT NULL, mode TEXT NOT NULL, enabled INTEGER NOT NULL," +
        "actor_user_id TEXT NOT NULL, created_at TEXT NOT NULL);" +
        "CREATE TABLE IF NOT EXISTS execution_gates_v2 (" +
        "tenant_id TEXT NOT NULL, user_id TEXT NOT NULL, account_key TEXT NOT NULL," +
        "broker TEXT NOT NULL, mode TEXT NOT NULL CHECK (mode IN ('quick','paper'))," +
        "enabled INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL, updated_by TEXT NOT NULL," +
        "PRIMARY KEY (tenant_id, user_id, account_key, broker, mode));" +
        "CREATE TABLE IF NOT EXISTS execution_gate_audit_v2 (" +
        "id INTEGER PRIMARY KEY AUTOINCREMENT, tenant_id TEXT NOT NULL, user_id TEXT NOT NULL," +
        "account_key TEXT NOT NULL, broker TEXT NOT NULL, mode TEXT NOT NULL, enabled INTEGER NOT NULL," +
        "actor_user_id TEXT NOT NULL, created_at TEXT NOT NULL);" +
        "CREATE INDEX IF NOT EXISTS execution_gate_audit_v2_scope_idx " +
        "ON execution_gate_audit_v2(tenant_id,user_id,account_key,broker,created_at);"
      );
      // The old gate applied to the default account. Preserve that setting there;
      // other accounts start OFF so a shared legacy gate cannot enable trading.
      db.exec(
        "INSERT OR IGNORE INTO execution_gates_v2 " +
        "(tenant_id,user_id,account_key,broker,mode,enabled,updated_at,updated_by) " +
        "SELECT tenant_id,user_id,'primary',broker,mode,enabled,updated_at,updated_by FROM execution_gates;" +
        "INSERT INTO execution_gate_audit_v2 " +
        "(tenant_id,user_id,account_key,broker,mode,enabled,actor_user_id,created_at) " +
        "SELECT tenant_id,user_id,'primary',broker,mode,enabled,actor_user_id,created_at " +
        "FROM execution_gate_audit WHERE NOT EXISTS (" +
        "SELECT 1 FROM execution_gate_audit_v2 WHERE execution_gate_audit_v2.tenant_id=execution_gate_audit.tenant_id " +
        "AND execution_gate_audit_v2.user_id=execution_gate_audit.user_id " +
        "AND execution_gate_audit_v2.broker=execution_gate_audit.broker " +
        "AND execution_gate_audit_v2.mode=execution_gate_audit.mode " +
        "AND execution_gate_audit_v2.enabled=execution_gate_audit.enabled " +
        "AND execution_gate_audit_v2.created_at=execution_gate_audit.created_at);"
      );
    }
    return db;
  }
  function accountKey(scope, explicit) {
    const value = String(explicit ?? scope?.accountKey ?? "primary").trim();
    if (!value || value.length > 128 || /[\r\n\0]/.test(value)) throw new Error("A valid account scope is required for execution gates.");
    return value;
  }
  function validate(scope, broker, mode, selectedAccount) {
    if (!scope?.tenantId || !scope?.userId) throw new Error("Tenant and user scope are required for execution gates.");
    if ([String(scope.tenantId), String(scope.userId)].some((v) => /[\r\n\0]/.test(v))) throw new Error("Invalid tenant or user execution scope.");
    if (!BROKERS.has(String(broker).toLowerCase())) throw new Error("Unsupported broker execution gate.");
    if (!MODES.has(String(mode).toLowerCase())) throw new Error("Unsupported execution mode.");
    return accountKey(scope, selectedAccount);
  }
  function read(scope, broker, mode, selectedAccount) {
    const account = validate(scope, broker, mode, selectedAccount);
    const handle = database();
    const selectedMode = String(mode).toLowerCase();
    const params = [String(scope.tenantId), String(scope.userId), account, String(broker).toLowerCase()];
    const row = handle.prepare("SELECT enabled FROM execution_gates_v2 WHERE tenant_id=? AND user_id=? AND account_key=? AND broker=? AND mode=?")
      .get(...params, selectedMode);
    if (row) return row.enabled === 1;
    // Missing rows are OFF for both modes. A report refresh or a status read
    // must never turn Paper Trade back on after the user has disabled it.
    return false;
  }
  function write(scope, broker, mode, enabled, selectedAccount) {
    const account = validate(scope, broker, mode, selectedAccount);
    if (typeof enabled !== "boolean") throw new TypeError("enabled must be a boolean.");
    const name = String(broker).toLowerCase();
    const selectedMode = String(mode).toLowerCase();
    const now = new Date().toISOString();
    const handle = database();
    const upsert = handle.prepare("INSERT INTO execution_gates_v2 (tenant_id,user_id,account_key,broker,mode,enabled,updated_at,updated_by) " +
      "VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(tenant_id,user_id,account_key,broker,mode) DO UPDATE SET enabled=excluded.enabled,updated_at=excluded.updated_at,updated_by=excluded.updated_by");
    const audit = handle.prepare("INSERT INTO execution_gate_audit_v2 (tenant_id,user_id,account_key,broker,mode,enabled,actor_user_id,created_at) VALUES (?,?,?,?,?,?,?,?)");
    handle.transaction(() => {
      if (enabled) {
        const otherMode = selectedMode === "quick" ? "paper" : "quick";
        upsert.run(scope.tenantId, scope.userId, account, name, otherMode, 0, now, scope.userId);
        audit.run(scope.tenantId, scope.userId, account, name, otherMode, 0, scope.userId, now);
      }
      upsert.run(scope.tenantId, scope.userId, account, name, selectedMode, enabled ? 1 : 0, now, scope.userId);
      audit.run(scope.tenantId, scope.userId, account, name, selectedMode, enabled ? 1 : 0, scope.userId, now);
    })();
    return readPair(scope, name, account);
  }
  function readPair(scope, broker, selectedAccount) {
    const account = validate(scope, broker, "quick", selectedAccount);
    const name = String(broker).toLowerCase();
    const quickEnabled = read(scope, name, "quick", account);
    const paperEnabled = read(scope, name, "paper", account);
    if (quickEnabled && paperEnabled) {
      const handle = database();
      const now = new Date().toISOString();
      handle.transaction(() => {
        for (const mode of ["quick", "paper"]) {
          handle.prepare("UPDATE execution_gates_v2 SET enabled=0,updated_at=?,updated_by=? WHERE tenant_id=? AND user_id=? AND account_key=? AND broker=? AND mode=?")
            .run(now, scope.userId, scope.tenantId, scope.userId, account, name, mode);
          handle.prepare("INSERT INTO execution_gate_audit_v2 (tenant_id,user_id,account_key,broker,mode,enabled,actor_user_id,created_at) VALUES (?,?,?,?,?,0,?,?)")
            .run(scope.tenantId, scope.userId, account, name, mode, scope.userId, now);
        }
      })();
      return { quickEnabled: false, paperEnabled: false, conflictRepaired: true };
    }
    return { quickEnabled, paperEnabled, conflictRepaired: false };
  }
  function close() { if (db) { db.close(); db = null; } }
  return Object.freeze({ read, write, readPair, close });
}
