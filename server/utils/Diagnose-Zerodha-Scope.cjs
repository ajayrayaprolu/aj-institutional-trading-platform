#!/usr/bin/env node
"use strict";

// Read-only Zerodha execution-gate scope diagnostic.
// Usage: node .\scripts\AJ-Priority-Patch\Diagnose-Zerodha-Scope.cjs --root .
const path = require("node:path");
const fs = require("node:fs");
const { createRequire } = require("node:module");

function arg(name, fallback) {
  const i = process.argv.indexOf(name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}
const root = path.resolve(arg("--root", path.resolve(__dirname, "..", "..")));
const req = createRequire(path.join(root, "package.json"));
let Database;
try { Database = req("better-sqlite3"); }
catch (e) {
  console.error("ERROR: better-sqlite3 could not be resolved from project root:", root);
  console.error(e.message);
  process.exit(2);
}
const gatePath = path.join(root, "server", "brokerexecution", "data", "execution-controls.sqlite");
const authPath = path.join(root, "server", "uiauth", "data", "aj-auth.sqlite");
for (const p of [gatePath, authPath]) {
  if (!fs.existsSync(p)) {
    console.error("ERROR: expected database not found:", p);
    process.exit(3);
  }
}
const gate = new Database(gatePath, { readonly: true, fileMustExist: true });
const auth = new Database(authPath, { readonly: true, fileMustExist: true });
try {
  const tableExists = (db, name) => Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name));
  const hasAuth = tableExists(auth, "aj_users");
  if (!hasAuth) throw new Error("aj-auth.sqlite does not contain aj_users.");
  const users = auth.prepare(`
    SELECT u.id, u.email, u.disabled,
      pr.role AS platform_role,
      m.tenant_id, t.name AS tenant_name, m.role AS membership_role, m.status AS membership_status,
      a.brokers_json, a.features_json,
      (SELECT MAX(s.created_at) FROM aj_sessions s WHERE s.user_id=u.id AND s.expires_at>?) AS latest_active_session
    FROM aj_users u
    LEFT JOIN aj_platform_roles pr ON pr.user_id=u.id
    LEFT JOIN aj_tenant_memberships m ON m.user_id=u.id AND m.status='active'
    LEFT JOIN aj_tenants t ON t.id=m.tenant_id
    LEFT JOIN aj_tenant_access a ON a.user_id=u.id AND a.tenant_id=m.tenant_id
    ORDER BY latest_active_session DESC, u.created_at DESC
  `).all(Date.now());

  const gateRows = gate.prepare(`
    SELECT tenant_id, user_id, account_key, broker, mode, enabled, updated_at, updated_by
    FROM execution_gates_v2
    WHERE lower(broker)='zerodha'
    ORDER BY tenant_id, user_id, account_key, mode
  `).all();

  const userMap = new Map(users.map(u => [u.id, u]));
  const grouped = new Map();
  for (const r of gateRows) {
    const k = [r.tenant_id, r.user_id, r.account_key].join("|");
    if (!grouped.has(k)) grouped.set(k, []);
    grouped.get(k).push(r);
  }
  const sessions = users.filter(u => u.latest_active_session && !u.disabled);
  const report = [];
  for (const [scopeKey, rows] of grouped) {
    const [tenantId, userId, accountKey] = scopeKey.split("|");
    const u = userMap.get(userId);
    const paper = rows.find(x => x.mode === "paper")?.enabled === 1;
    const quick = rows.find(x => x.mode === "quick")?.enabled === 1;
    const platformAdmin = ["primary_admin", "secondary_admin"].includes(String(u?.platform_role || ""));
    let assigned = platformAdmin;
    try {
      const brokers = JSON.parse(u?.brokers_json || "[]");
      assigned = assigned || brokers.includes("zerodha");
    } catch { }
    report.push({
      tenantId, userId, email: u?.email || "(no matching auth user)",
      platformRole: u?.platform_role || null,
      membership: u?.membership_role || null,
      activeSession: Boolean(u?.latest_active_session),
      zerodhaAssigned: assigned,
      accountKey, paperEnabled: paper, quickEnabled: quick,
      bothEnabledConflict: paper && quick,
      apiReadPairExpected: paper && quick ? "CONFLICT: readPair() disables BOTH modes and returns OFF/OFF" : paper ? "PAPER" : quick ? "QUICK" : "OFF/OFF",
      updatedBy: [...new Set(rows.map(x => x.updated_by))]
    });
  }
  console.log("\n=== ZERODHA EXECUTION GATE SCOPE REPORT (READ ONLY) ===");
  console.log("Gate DB:", gatePath);
  console.log("Auth DB:", authPath);
  console.log("\nActive authenticated users found (email is shown locally only):");
  for (const u of sessions) {
    console.log(JSON.stringify({
      userId: u.id, email: u.email, platformRole: u.platform_role || null,
      tenantId: u.tenant_id || (["primary_admin", "secondary_admin"].includes(String(u.platform_role || "")) ? "platform" : null),
      membership: u.membership_role || null,
      zerodhaAssigned: ["primary_admin", "secondary_admin"].includes(String(u.platform_role || "")) ||
        (() => { try { return JSON.parse(u.brokers_json || "[]").includes("zerodha"); } catch { return false; } })()
    }));
  }
  console.log("\nZerodha gate rows grouped by exact tenant/user/account scope:");
  for (const r of report) console.log(JSON.stringify(r));
  const conflicts = report.filter(x => x.bothEnabledConflict);
  console.log("\n=== DIAGNOSIS ===");
  if (conflicts.length) {
    console.log("CONFIRMED: " + conflicts.length + " Zerodha scope(s) have BOTH Paper and Quick enabled.");
    console.log("The application's executionGateStore.readPair() treats this as an invalid mutually-exclusive state,");
    console.log("writes BOTH modes OFF, and returns {paperEnabled:false, quickEnabled:false}.");
    console.log("This directly explains MODE OFF even though the raw SQLite rows show enabled=1.");
    console.log("Do not enable both. For the affected signed-in user/account, keep exactly ONE mode enabled.");
  } else {
    console.log("No both-enabled Zerodha conflict found in execution_gates_v2.");
    console.log("Next check is authenticated scope / broker assignment / Zerodha credentials, not a gate reset.");
  }
  console.log("\nNo database rows were modified.");
} catch (e) {
  console.error("DIAGNOSTIC ERROR:", e.stack || e.message);
  process.exitCode = 4;
} finally {
  gate.close();
  auth.close();
}
