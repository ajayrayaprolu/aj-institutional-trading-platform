#!/usr/bin/env node
"use strict";

/*
 * Targeted Zerodha gate repair for the primary-admin account identified in
 * the supplied Diagnose-Zerodha-Scope output.
 *
 * Scope is intentionally narrow:
 *   user:       a83c5158-6fe7-4198-a40e-fde8ecbc2151
 *   broker:     zerodha
 *   account:    primary
 *   tenants:    platform and c12f5812-1b02-4688-94d6-c556d7a23290
 *   desired:    Paper ON, Quick OFF
 *
 * Default is DRY RUN. Apply only with --apply.
 * Creates a SQLite online backup before any write.
 */

const path = require("node:path");
const fs = require("node:fs");
const { createRequire } = require("node:module");

const rootArgIndex = process.argv.indexOf("--root");
const root = path.resolve(rootArgIndex >= 0 ? (process.argv[rootArgIndex + 1] || process.cwd()) : process.cwd());
const apply = process.argv.includes("--apply");

const USER_ID = "a83c5158-6fe7-4198-a40e-fde8ecbc2151";
const BROKER = "zerodha";
const ACCOUNT = "primary";
const DESIRED = { paper: 1, quick: 0 };
const SCOPES = [
  "platform",
  "c12f5812-1b02-4688-94d6-c556d7a23290"
];

function fail(message) {
  console.error(`ERROR: ${message}`);
  process.exit(1);
}

if (!fs.existsSync(path.join(root, "package.json"))) {
  fail(`Project root not found: ${root}. Run from C:\\AI-Institutional or pass --root.`);
}

const req = createRequire(path.join(root, "package.json"));
let Database;
try {
  Database = req("better-sqlite3");
} catch {
  fail("Cannot load better-sqlite3 from this project. Run npm install only if this dependency is missing; do not run the repair yet.");
}

const dbPath = path.join(root, "server", "brokerexecution", "data", "execution-controls.sqlite");
if (!fs.existsSync(dbPath)) fail(`Execution gate database not found: ${dbPath}`);

const db = new Database(dbPath);
try {
  db.pragma("busy_timeout = 5000");

  const cols = db.prepare("PRAGMA table_info(execution_gates_v2)").all();
  const names = new Set(cols.map(c => c.name));
  const required = ["tenant_id", "user_id", "account_key", "broker", "mode", "enabled", "updated_at", "updated_by"];
  const missing = required.filter(c => !names.has(c));
  if (missing.length) fail(`execution_gates_v2 schema mismatch; missing: ${missing.join(", ")}`);

  const select = db.prepare(`
    SELECT tenant_id, user_id, account_key, broker, mode, enabled, updated_at
    FROM execution_gates_v2
    WHERE tenant_id=? AND user_id=? AND account_key=? AND broker=?
    ORDER BY mode
  `);

  console.log("TARGETED ZERODHA EXECUTION-GATE REPAIR");
  console.log("--------------------------------------");
  console.log(`User ID:  ${USER_ID}`);
  console.log(`Broker:   ${BROKER}`);
  console.log(`Account:  ${ACCOUNT}`);
  console.log("Desired:  PAPER ON / QUICK OFF");
  console.log("Scopes:   platform + the primary-admin scope shown in your diagnostic");
  console.log("");

  const before = [];
  for (const tenant of SCOPES) {
    const rows = select.all(tenant, USER_ID, ACCOUNT, BROKER);
    const state = Object.fromEntries(rows.map(r => [r.mode, Number(r.enabled)]));
    before.push({ tenant, state, rows });
    console.log(`${tenant}: Paper=${state.paper === 1 ? "ON" : "OFF/MISSING"}; Quick=${state.quick === 1 ? "ON" : "OFF/MISSING"}`);
  }

  if (before.every(x => x.state.paper === 1 && x.state.quick === 0)) {
    console.log("\nNo repair needed: both targeted scopes already match Paper ON / Quick OFF.");
    process.exitCode = 0;
  } else if (!apply) {
    console.log("\nDRY RUN ONLY. No database rows changed.");
    console.log("If Paper ON / Quick OFF is the intended mode, rerun this exact script with --apply.");
  } else {
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const backupPath = `${dbPath}.before-zerodha-gate-repair-${stamp}.bak`;
    db.backup(backupPath);

    const now = new Date().toISOString();
    const upsert = db.prepare(`
      INSERT INTO execution_gates_v2
        (tenant_id,user_id,account_key,broker,mode,enabled,updated_at,updated_by)
      VALUES (?,?,?,?,?,?,?,?)
      ON CONFLICT(tenant_id,user_id,account_key,broker,mode)
      DO UPDATE SET enabled=excluded.enabled, updated_at=excluded.updated_at, updated_by=excluded.updated_by
    `);
    const audit = db.prepare(`
      INSERT INTO execution_gate_audit_v2
        (tenant_id,user_id,account_key,broker,mode,enabled,actor_user_id,created_at)
      VALUES (?,?,?,?,?,?,?,?)
    `);

    db.transaction(() => {
      for (const tenant of SCOPES) {
        upsert.run(tenant, USER_ID, ACCOUNT, BROKER, "quick", DESIRED.quick, now, USER_ID);
        audit.run(tenant, USER_ID, ACCOUNT, BROKER, "quick", DESIRED.quick, USER_ID, now);
        upsert.run(tenant, USER_ID, ACCOUNT, BROKER, "paper", DESIRED.paper, now, USER_ID);
        audit.run(tenant, USER_ID, ACCOUNT, BROKER, "paper", DESIRED.paper, USER_ID, now);
      }
    })();

    console.log(`\nBACKUP: ${backupPath}`);
    console.log("\nVerified state after repair:");
    for (const tenant of SCOPES) {
      const rows = select.all(tenant, USER_ID, ACCOUNT, BROKER);
      const state = Object.fromEntries(rows.map(r => [r.mode, Number(r.enabled)]));
      console.log(`${tenant}: Paper=${state.paper === 1 ? "ON" : "OFF"}; Quick=${state.quick === 1 ? "ON" : "OFF"}`);
      if (state.paper !== 1 || state.quick !== 0) {
        fail(`Post-write verification failed for tenant scope ${tenant}. Restore from backup: ${backupPath}`);
      }
    }
    console.log("\nPASS: targeted Zerodha scopes now have Paper ON / Quick OFF.");
    console.log("Only this user, Zerodha, primary account and the two listed tenant scopes were changed.");
  }
} finally {
  db.close();
}
