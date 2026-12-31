import fs from "node:fs";
import path from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const DEFAULT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const ROOT = path.resolve(process.argv[2] || DEFAULT_ROOT);
const require = createRequire(path.join(ROOT, "package.json"));
const Database = require("better-sqlite3");
const ms = (t) => Math.round(performance.now() - t);
const ALL = ["fyers", "indstocks", "aliceblue", "zerodha"];

const dir = path.join(ROOT, "server", "brokerexecution");
let modFile = null;
for (const f of fs.readdirSync(dir).filter((f) => /\.m?js$/.test(f))) {
  const t = fs.readFileSync(path.join(dir, f), "utf8");
  if (/export\s+(async\s+)?function\s+getExecutionService\b|export\s+(const|let)\s+getExecutionService\b|export\s*\{[^}]*\bgetExecutionService\b/.test(t)) { modFile = f; break; }
}
if (!modFile) { console.log("getExecutionService export not found in server/brokerexecution"); process.exit(2); }
console.log("getExecutionService exported by:", modFile);

let t0 = performance.now();
const mod = await import(pathToFileURL(path.join(dir, modFile)).href);
console.log(`import module: ${ms(t0)} ms`);
t0 = performance.now();
const svc = await mod.getExecutionService();
console.log(`getExecutionService(): ${ms(t0)} ms`);

// store facts (no row data)
try {
  t0 = performance.now();
  const st = svc._store();
  console.log(`_store(): ${ms(t0)} ms  class=${st?.constructor?.name}`);
  const db = Object.values(st || {}).find((v) => v && typeof v.prepare === "function");
  if (db) {
    console.log("store db file:", db.name);
    try { console.log("store size MB:", (fs.statSync(db.name).size / 1048576).toFixed(1)); } catch { }
    try { console.log("journal_mode:", db.pragma("journal_mode", { simple: true })); } catch { }
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all();
    for (const { name } of tables) {
      t0 = performance.now();
      try { const n = db.prepare(`SELECT COUNT(*) AS n FROM "${name}"`).get().n; console.log(`  table ${name}: ${n} rows (${ms(t0)} ms)`); }
      catch (e) { console.log(`  table ${name}: count failed ${e.message}`); }
    }
  } else { console.log("could not locate the sqlite handle on the store object; keys:", Object.keys(st || {}).join(",")); }
} catch (e) { console.log("_store() failed:", e?.code || "", e?.message); }

// users
const authPath = path.join(ROOT, "server", "uiauth", "data", "aj-auth.sqlite");
const authDb = new Database(authPath, { readonly: true, fileMustExist: true });
const cols = authDb.prepare("PRAGMA table_info(aj_users)").all().map((c) => c.name);
const users = authDb.prepare(`SELECT id${cols.includes("email") ? ", email" : ""} FROM aj_users`).all();
console.log(`users found: ${users.length}`);

for (const u of users) {
  const label = `${String(u.id).slice(0, 8)} ${u.email ? String(u.email).replace(/^(.{3}).*(@.*)$/, "$1***$2") : ""}`.trim();
  const role = String(authDb.prepare("SELECT role FROM aj_platform_roles WHERE user_id=?").get(u.id)?.role ?? "").toLowerCase();
  const admin = ["primary_admin", "secondary_admin"].includes(role);
  let tenantId = "platform";
  let brokers = ALL;
  if (!admin) {
    const m = authDb.prepare("SELECT m.tenant_id FROM aj_tenant_memberships m JOIN aj_tenants t ON t.id=m.tenant_id WHERE m.user_id=? AND m.status='active' AND t.status='active' ORDER BY m.created_at ASC LIMIT 1").get(u.id);
    if (!m) { console.log(`${label} | role=${role || "none"} | SKIP: no active tenant membership`); continue; }
    tenantId = String(m.tenant_id);
    const a = authDb.prepare("SELECT brokers_json FROM aj_tenant_access WHERE tenant_id=? AND user_id=?").get(tenantId, u.id);
    if (!a) { console.log(`${label} | tenant=${tenantId} | SKIP: no aj_tenant_access row`); continue; }
    try { brokers = JSON.parse(a.brokers_json); } catch { console.log(`${label} | tenant=${tenantId} | SKIP: invalid brokers_json`); continue; }
  }
  for (const b of brokers) {
    const s = performance.now();
    try {
      const snap = svc.getStoredSnapshot(b, { scope: { userId: u.id, tenantId }, accountKey: "primary" });
      const sync = (snap.sync || []).map((r) => `${r.resource}:${r.lastSuccessAt ? "ok@" + String(r.lastSuccessAt).slice(5, 16) : "never"}${r.lastErrorCode ? "!" + r.lastErrorCode : ""}`).join(" ");
      console.log(`${label} | ${admin ? "admin" : "user"} tenant=${tenantId} | ${b.padEnd(9)} ${String(ms(s)).padStart(5)} ms | orders=${snap.data.orders.length} trades=${snap.data.trades.length} positions=${snap.data.positions.length} | ${sync}`);
    } catch (e) {
      console.log(`${label} | tenant=${tenantId} | ${b.padEnd(9)} ${String(ms(s)).padStart(5)} ms | ERROR ${e?.code || ""} ${String(e?.message || e).slice(0, 160)}`);
    }
  }
}
process.exit(0);
