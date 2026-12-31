#!/usr/bin/env node
"use strict";
const fs = require("node:fs"), path = require("node:path"), { createRequire } = require("node:module");
function val(flag, def) { const i = process.argv.indexOf(flag); return i >= 0 ? process.argv[i + 1] : def; }
const root = path.resolve(val("--root", path.resolve(__dirname, "..", "..")));
const apply = process.argv.includes("--apply");
const tenantId = val("--tenant", "platform");
const userId = val("--user", "a83c5158-6fe7-4198-a40e-fde8ecbc2151");
const accountKey = val("--account", "primary");
const broker = "zerodha";
if (tenantId !== "platform" || userId !== "a83c5158-6fe7-4198-a40e-fde8ecbc2151" || accountKey !== "primary") {
  console.error("SAFETY STOP: this packaged correction is scoped only to the diagnosed primary_admin platform/primary account. Supply no alternate scope.");
  process.exit(2);
}
const req = createRequire(path.join(root, "package.json"));
const Database = req("better-sqlite3");
const dbPath = path.join(root, "server", "brokerexecution", "data", "execution-controls.sqlite");
if (!fs.existsSync(dbPath)) { console.error("Gate DB not found:", dbPath); process.exit(3); }
const db = new Database(dbPath, { fileMustExist: true });
const backupDir = path.join(root, ".backups");
const stamp = new Date().toISOString().replace(/[:.]/g, "-");
const backupPath = path.join(backupDir, `zerodha-gate-${stamp}.sqlite`);
const statePath = path.join(backupDir, `zerodha-gate-${stamp}.rollback.json`);
const select = db.prepare(`SELECT tenant_id,user_id,account_key,broker,mode,enabled,updated_at,updated_by FROM execution_gates_v2 WHERE tenant_id=? AND user_id=? AND account_key=? AND broker=? ORDER BY mode`);

const allBefore = select.all(tenantId, userId, accountKey, broker);
const desired = { paper: 1, quick: 0 };
console.log("Zerodha gate correction scope:");
console.log(JSON.stringify({ tenantId, userId, accountKey, broker, desiredModes: { paper: "ON", quick: "OFF" }, existingRows: allBefore }, null, 2));
if (!apply) { console.log("\nDRY RUN ONLY. No rows changed. Re-run with --apply to apply this exact scoped correction."); db.close(); process.exit(0); }
fs.mkdirSync(backupDir, { recursive: true });
db.pragma("wal_checkpoint(TRUNCATE)");
fs.copyFileSync(dbPath, backupPath);
const snapshot = { backupPath, dbPath, tenantId, userId, accountKey, broker, before: allBefore, createdAt: new Date().toISOString() };
const now = new Date().toISOString();
const upsert = db.prepare(`INSERT INTO execution_gates_v2(tenant_id,user_id,account_key,broker,mode,enabled,updated_at,updated_by)
 VALUES(?,?,?,?,?,?,?,?)
 ON CONFLICT(tenant_id,user_id,account_key,broker,mode)
 DO UPDATE SET enabled=excluded.enabled,updated_at=excluded.updated_at,updated_by=excluded.updated_by`);
const audit = db.prepare(`INSERT INTO execution_gate_audit_v2(tenant_id,user_id,account_key,broker,mode,enabled,actor_user_id,created_at) VALUES(?,?,?,?,?,?,?,?)`);
db.transaction(() => {
  for (const mode of ["paper", "quick"]) {
    upsert.run(tenantId, userId, accountKey, broker, mode, desired[mode], now, userId);
    audit.run(tenantId, userId, accountKey, broker, mode, desired[mode], userId, now);
  }
})();
const after = select.all(tenantId, userId, accountKey, broker);
snapshot.after = after;
fs.writeFileSync(statePath, JSON.stringify(snapshot, null, 2));
console.log("\nAPPLIED. Verified rows:");
console.log(JSON.stringify(after, null, 2));
console.log("Backup:", backupPath);
console.log("Rollback manifest:", statePath);
db.close();
