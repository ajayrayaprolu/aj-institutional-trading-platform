import fs from "node:fs";
import path from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const DEFAULT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const ROOT = path.resolve(process.argv[2] || DEFAULT_ROOT);
const PREFIX = String(process.argv[3] || "");
const require = createRequire(path.join(ROOT, "package.json"));
const Database = require("better-sqlite3");
const ms = (t) => Math.round(performance.now() - t);
const ALL = ["fyers", "indstocks", "aliceblue", "zerodha"];

const dir = path.join(ROOT, "server", "brokerexecution");
const mod = await import(pathToFileURL(path.join(dir, "service.js")).href);
const svc = await mod.getExecutionService();

const authDb = new Database(path.join(ROOT, "server", "uiauth", "data", "aj-auth.sqlite"), { readonly: true, fileMustExist: true });
const u = authDb.prepare("SELECT id FROM aj_users WHERE id LIKE ? || '%'").all(PREFIX);
if (u.length !== 1) { console.log(`User prefix ${PREFIX} matched ${u.length} users - need exactly 1.`); process.exit(2); }
const userId = u[0].id;
const role = String(authDb.prepare("SELECT role FROM aj_platform_roles WHERE user_id=?").get(userId)?.role ?? "").toLowerCase();
const admin = ["primary_admin", "secondary_admin"].includes(role);
let tenantId = "platform";
let brokers = ALL;
if (!admin) {
  const m = authDb.prepare("SELECT m.tenant_id FROM aj_tenant_memberships m JOIN aj_tenants t ON t.id=m.tenant_id WHERE m.user_id=? AND m.status='active' AND t.status='active' ORDER BY m.created_at ASC LIMIT 1").get(userId);
  if (!m) { console.log("No active tenant membership."); process.exit(2); }
  tenantId = String(m.tenant_id);
  const a = authDb.prepare("SELECT brokers_json FROM aj_tenant_access WHERE tenant_id=? AND user_id=?").get(tenantId, userId);
  brokers = JSON.parse(a?.brokers_json || "[]");
}
console.log(`user=${String(userId).slice(0, 8)} role=${role || "tenant_user"} tenant=${tenantId} brokers=${brokers.join(",")}`);
console.log("NOTE: scope passed is { userId, tenantId } exactly as routes.js passes it (no credentialScope).");

for (const b of brokers) {
  const t = performance.now();
  try {
    const r = await svc.syncSnapshot(b, { force: true, scope: { userId, tenantId }, accountKey: "primary" });
    const refresh = JSON.stringify(r.refresh ?? null);
    console.log(`${b.padEnd(9)} ${String(ms(t)).padStart(6)} ms | orders=${r.data?.orders?.length} trades=${r.data?.trades?.length} positions=${r.data?.positions?.length}`);
    console.log(`          refresh: ${refresh.length > 700 ? refresh.slice(0, 700) + " ...[cut]" : refresh}`);
    const sync = (r.sync || []).map((x) => `${x.resource}:${x.lastSuccessAt ? "ok" : "never"}${x.lastErrorCode ? "!" + x.lastErrorCode : ""}`).join(" ");
    console.log(`          sync: ${sync}`);
  } catch (e) {
    console.log(`${b.padEnd(9)} ${String(ms(t)).padStart(6)} ms | ERROR ${e?.code || ""} http=${e?.httpStatus || ""} ${String(e?.message || e).slice(0, 220)}`);
  }
}
process.exit(0);
