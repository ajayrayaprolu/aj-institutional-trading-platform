#!/usr/bin/env node
"use strict";
// Read-only comparison of the current platform-admin execution scope against persisted broker gates.
const path = require("node:path");
const fs = require("node:fs");
const { createRequire } = require("node:module");
const root = path.resolve(process.argv.includes("--root") ? process.argv[process.argv.indexOf("--root") + 1] : path.resolve(__dirname, "..", ".."));
const userIdArg = process.argv.includes("--user") ? process.argv[process.argv.indexOf("--user") + 1] : null;
const req = createRequire(path.join(root, "package.json"));
const Database = req("better-sqlite3");
const gatePath = path.join(root, "server", "brokerexecution", "data", "execution-controls.sqlite");
const authPath = path.join(root, "server", "uiauth", "data", "aj-auth.sqlite");
for (const f of [gatePath, authPath]) if (!fs.existsSync(f)) { console.error("Missing DB:", f); process.exit(2); }
const gate = new Database(gatePath, { readonly: true, fileMustExist: true });
const auth = new Database(authPath, { readonly: true, fileMustExist: true });
try {
  const users = auth.prepare(`
 SELECT u.id,u.email,pr.role,
   (SELECT s.tenant_id FROM aj_tenant_memberships s WHERE s.user_id=u.id AND s.status='active' ORDER BY s.created_at DESC LIMIT 1) AS membership_tenant
 FROM aj_users u LEFT JOIN aj_platform_roles pr ON pr.user_id=u.id
 WHERE (? IS NULL OR u.id=?)
 ORDER BY u.email
 `).all(userIdArg, userIdArg);
  const brokers = ["fyers", "indstocks", "aliceblue", "zerodha"];
  const rows = gate.prepare(`
 SELECT tenant_id,user_id,account_key,broker,mode,enabled,updated_at
 FROM execution_gates_v2 WHERE user_id=? ORDER BY tenant_id,account_key,broker,mode
 `);
  console.log("READ-ONLY EXECUTION SCOPE COMPARISON");
  console.log("For platform admins, resolveExecutionScope defaults to tenantId='platform' unless request supplies tenantId.");
  for (const u of users) {
    const isPlatform = ["primary_admin", "secondary_admin"].includes(String(u.role || ""));
    const defaultScope = isPlatform ? "platform" : u.membership_tenant;
    console.log(`\nUSER ${u.email} (${u.id}) role=${u.role || "tenant-user"}`);
    console.log(`membershipTenant=${u.membership_tenant || "(none)"} effectiveDefaultExecutionTenant=${defaultScope || "(unresolved)"}`);
    const all = rows.all(u.id);
    for (const b of brokers) {
      const exact = all.filter(x => x.tenant_id === defaultScope && x.account_key === "primary" && x.broker === b);
      const byScope = all.filter(x => x.account_key === "primary" && x.broker === b);
      const pair = { paper: exact.find(x => x.mode === "paper")?.enabled === 1, quick: exact.find(x => x.mode === "quick")?.enabled === 1 };
      console.log(JSON.stringify({ broker: b, accountKey: "primary", effectiveTenant: defaultScope, gateRowsAtEffectiveScope: exact.length, paperEnabled: pair.paper, quickEnabled: pair.quick, rowsForBrokerAcrossTenants: byScope.map(x => ({ tenantId: x.tenant_id, mode: x.mode, enabled: x.enabled })) }));
    }
  }
  console.log("\nNo rows changed. This compares stored gate rows to the execution scope default; a request-supplied tenantId overrides that default.");
} finally { gate.close(); auth.close(); }
