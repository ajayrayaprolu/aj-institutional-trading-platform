import path from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const [, , rootArg, PREFIX] = process.argv;
const DEFAULT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const ROOT = path.resolve(rootArg || DEFAULT_ROOT);
const require = createRequire(path.join(ROOT, "package.json"));
const Database = require("better-sqlite3");
const BASE = "https://a3.aliceblueonline.com/open-api/od/v1";

const db = new Database(path.join(ROOT, "server", "uiauth", "data", "aj-auth.sqlite"), { readonly: true, fileMustExist: true });
const u = db.prepare("SELECT id FROM aj_users WHERE id LIKE ? || '%'").all(PREFIX);
if (u.length !== 1) { console.log(`user prefix ${PREFIX} matched ${u.length} users`); process.exit(2); }
const userId = u[0].id;
const role = String(db.prepare("SELECT role FROM aj_platform_roles WHERE user_id=?").get(userId)?.role ?? "").toLowerCase();
let tenantId = "platform";
if (!["primary_admin", "secondary_admin"].includes(role)) {
  const m = db.prepare("SELECT m.tenant_id FROM aj_tenant_memberships m JOIN aj_tenants t ON t.id=m.tenant_id WHERE m.user_id=? AND m.status='active' AND t.status='active' ORDER BY m.created_at ASC LIMIT 1").get(userId);
  if (!m) { console.log("no active tenant membership"); process.exit(2); }
  tenantId = String(m.tenant_id);
}
console.log(`user=${String(userId).slice(0, 8)} role=${role || "tenant_user"} tenant=${tenantId}`);

const tok = await import(pathToFileURL(path.join(ROOT, "server", "aliceblue", "token.js")).href);
const session = tok.getScopedSession({ userId, tenantId, accountKey: "primary" });
const token = String(session?.userSession || session?.sessionToken || session?.accessToken || "").trim();
console.log(`saved AliceBlue session present: ${Boolean(token)}`);
if (!token) process.exit(0);

const SAFE_KEYS = /^(status|stat|message|msg|emsg|code|error|errorCode|description)$/i;
function shape(v, d = 0, key = "") {
  if (v === null) return "null";
  if (Array.isArray(v)) return `array(${v.length})` + (v.length && d < 4 ? " of " + shape(v[0], d + 1) : "");
  if (typeof v === "object") return d >= 4 ? "{...}" : "{" + Object.entries(v).map(([k, x]) => `${k}:${shape(x, d + 1, k)}`).join(", ") + "}";
  if (typeof v === "string") return SAFE_KEYS.test(key) ? JSON.stringify(v.slice(0, 100)) : `string(${v.length})`;
  if (typeof v === "boolean") return String(v);
  return typeof v;
}

for (const p of ["/orders/book", "/orders/trades", "/positions"]) {
  const t = performance.now();
  try {
    const r = await fetch(BASE + p, { method: "GET", headers: { Accept: "application/json", Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(8000) });
    const text = await r.text();
    console.log(`\nGET ${p}  -> HTTP ${r.status}  ${Math.round(performance.now() - t)} ms  content-type=${r.headers.get("content-type")}  bytes=${text.length}`);
    try { console.log("shape: " + shape(JSON.parse(text))); }
    catch { console.log("non-JSON body, first 120 chars: " + text.replace(/\s+/g, " ").slice(0, 120)); }
  } catch (e) { console.log(`\nGET ${p}  -> ERROR ${String(e?.message ?? e).slice(0, 160)}`); }
}
process.exit(0);
