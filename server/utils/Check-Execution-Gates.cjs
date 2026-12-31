#!/usr/bin/env node
"use strict";

// Read-only execution-gate diagnostic.
// Usage:
//   node .\server\utils\Check-Execution-Gates.cjs --user user@example.com
//   node .\server\utils\Check-Execution-Gates.cjs --user <user-id> --tenant platform
//   node .\server\utils\Check-Execution-Gates.cjs --user user@example.com --tenant <tenant-id> --account primary
//   node .\server\utils\Check-Execution-Gates.cjs --user user@example.com --broker zerodha

const path = require("node:path");
const { createRequire } = require("node:module");

function arg(name, fallback = null) {
  const i = process.argv.indexOf(name);
  return i >= 0 ? (process.argv[i + 1] ?? fallback) : fallback;
}
function hasFlag(name) { return process.argv.includes(name); }
function fail(message, code = 1) {
  console.error(`ERROR: ${message}`);
  process.exit(code);
}

const root = path.resolve(arg("--root", path.resolve(__dirname, "..", "..")));
const userInput = arg("--user");
const tenantOverride = arg("--tenant");
const accountKey = String(arg("--account", "primary")).trim();
const brokerFilter = arg("--broker");
const validBrokers = ["fyers", "indstocks", "aliceblue", "zerodha"];
const validModes = ["paper", "quick"];

if (!userInput) {
  console.log("Read-only Paper / Quick Live gate checker");
  console.log("");
  console.log("Usage:");
  console.log("  node .\\server\\utils\\Check-Execution-Gates.cjs --user <email-or-user-id>");
  console.log("  node .\\server\\utils\\Check-Execution-Gates.cjs --user <email-or-user-id> --tenant platform");
  console.log("  node .\\server\\utils\\Check-Execution-Gates.cjs --user <email-or-user-id> --tenant <tenant-id> --account primary");
  console.log("  node .\\server\\utils\\Check-Execution-Gates.cjs --user <email-or-user-id> --broker zerodha");
  process.exit(0);
}
if (!accountKey || accountKey.length > 128 || /[\r\n\0]/.test(accountKey)) fail("Invalid account key.");
if (brokerFilter && !validBrokers.includes(brokerFilter.toLowerCase())) {
  fail(`Unsupported broker '${brokerFilter}'. Valid brokers: ${validBrokers.join(", ")}`);
}

const req = createRequire(path.join(root, "package.json"));
const Database = req("better-sqlite3");
const authPath = path.join(root, "server", "uiauth", "data", "aj-auth.sqlite");
const gatePath = path.join(root, "server", "brokerexecution", "data", "execution-controls.sqlite");

for (const p of [authPath, gatePath]) {
  const fs = require("node:fs");
  if (!fs.existsSync(p)) fail(`Database not found: ${p}`);
}

let authDb, gateDb;
try {
  authDb = new Database(authPath, { readonly: true, fileMustExist: true });
  gateDb = new Database(gatePath, { readonly: true, fileMustExist: true });
  authDb.pragma("query_only = ON");
  gateDb.pragma("query_only = ON");
  authDb.pragma("busy_timeout = 5000");
  gateDb.pragma("busy_timeout = 5000");

  const user = authDb.prepare(`
    SELECT u.id, u.email, u.role, u.disabled,
           p.role AS platform_role, p.protected_primary
    FROM aj_users u
    LEFT JOIN aj_platform_roles p ON p.user_id = u.id
    WHERE lower(u.email) = lower(?) OR u.id = ?
    ORDER BY CASE WHEN u.id = ? THEN 0 ELSE 1 END
    LIMIT 2
  `).all(userInput, userInput, userInput);

  if (user.length === 0) fail(`No user found matching '${userInput}'.`);
  if (user.length > 1) fail(`More than one matching user found for '${userInput}'. Use the exact user ID.`);
  const u = user[0];

  const memberships = authDb.prepare(`
    SELECT m.tenant_id, t.name AS tenant_name, m.role AS membership_role, m.status
    FROM aj_tenant_memberships m
    LEFT JOIN aj_tenants t ON t.id = m.tenant_id
    WHERE m.user_id = ?
    ORDER BY m.status, t.name
  `).all(u.id);

  let tenantId = tenantOverride;
  let scopeReason = "Explicit --tenant override";
  if (!tenantId) {
    if (u.platform_role) {
      tenantId = "platform";
      scopeReason = `Platform role '${u.platform_role}'`;
    } else {
      const active = memberships.filter(m => m.status === "active");
      const distinct = [...new Map(active.map(m => [m.tenant_id, m])).values()];
      if (distinct.length === 1) {
        tenantId = distinct[0].tenant_id;
        scopeReason = "Single active tenant membership";
      } else if (distinct.length === 0) {
        fail("User has no platform role and no active tenant membership. Supply --tenant only if you know the intended execution scope.");
      } else {
        console.error("User has multiple active tenant memberships:");
        for (const m of distinct) console.error(`  - ${m.tenant_name || "(unnamed)"} | ${m.tenant_id}`);
        fail("Scope is ambiguous. Re-run with --tenant <tenant-id>.");
      }
    }
  }

  const tableInfo = gateDb.prepare("PRAGMA table_info(execution_gates_v2)").all();
  if (!tableInfo.length) fail("execution_gates_v2 table is missing from the execution-controls database.");
  const required = ["tenant_id", "user_id", "account_key", "broker", "mode", "enabled"];
  const actual = new Set(tableInfo.map(c => c.name));
  const missing = required.filter(c => !actual.has(c));
  if (missing.length) fail(`execution_gates_v2 is missing expected columns: ${missing.join(", ")}`);

  const brokers = brokerFilter ? [brokerFilter.toLowerCase()] : validBrokers;
  const rows = gateDb.prepare(`
    SELECT tenant_id, user_id, account_key, broker, mode, enabled, updated_at, updated_by
    FROM execution_gates_v2
    WHERE tenant_id = ? AND user_id = ? AND account_key = ?
    ORDER BY broker, mode
  `).all(tenantId, u.id, accountKey);

  const indexed = new Map(rows.map(r => [`${r.broker}|${r.mode}`, r]));
  const result = [];
  for (const broker of brokers) {
    const paper = indexed.get(`${broker}|paper`);
    const quick = indexed.get(`${broker}|quick`);
    const paperOn = !!paper && Number(paper.enabled) === 1;
    const quickOn = !!quick && Number(quick.enabled) === 1;
    result.push({
      broker,
      paper: paperOn ? "ON" : "OFF",
      quickLive: quickOn ? "ON" : "OFF",
      paperRow: paper ? "EXISTS" : "MISSING (defaults OFF)",
      quickRow: quick ? "EXISTS" : "MISSING (defaults OFF)",
      conflict: paperOn && quickOn ? "YES — both enabled; inspect/fix" : "no"
    });
  }

  console.log("\nAJ INSTITUTIONAL — EXECUTION GATE STATUS (READ ONLY)");
  console.log("===================================================");
  console.log(`Project:       ${root}`);
  console.log(`User:          ${u.email}`);
  console.log(`User ID:       ${u.id}`);
  console.log(`Account role:  ${u.role || "(not set)"}`);
  console.log(`Platform role: ${u.platform_role || "(none)"}`);
  console.log(`Account state: ${Number(u.disabled) ? "DISABLED" : "enabled"}`);
  console.log(`Tenant scope:  ${tenantId} (${scopeReason})`);
  console.log(`Account key:   ${accountKey}`);
  console.log(`Gate DB:       ${gatePath}`);
  console.log("\nTenant memberships:");
  if (!memberships.length) console.log("  (none)");
  else for (const m of memberships) {
    console.log(`  - ${m.tenant_name || "(unnamed)"} | ${m.tenant_id} | ${m.membership_role} | ${m.status}`);
  }

  console.log("\nBroker gates:");
  console.table(result);

  console.log("Notes:");
  console.log("- Missing gate rows are treated as OFF by executionGateStore.js.");
  console.log("- This script does not create, update, enable, or disable any gate.");
  console.log("- Quick Live and Paper both ON is shown as a conflict; the application store repairs this when readPair() is called.");
  console.log("- If the user has a different effective execution tenant, rerun with the exact --tenant value.");

} catch (e) {
  if (e && e.message && e.message.startsWith("ERROR:")) throw e;
  console.error("Execution-gate check failed:", e.message);
  process.exitCode = 1;
} finally {
  if (gateDb) gateDb.close();
  if (authDb) authDb.close();
}
