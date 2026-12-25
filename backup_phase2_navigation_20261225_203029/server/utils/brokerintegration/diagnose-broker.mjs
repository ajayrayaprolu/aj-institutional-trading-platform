#!/usr/bin/env node
// File : server/utils/brokerintegration/diagnose-broker.mjs
// Run  : node server\utils\brokerintegration\diagnose-broker.mjs [broker]        (default: dhan)
//
// 1. Checks that the broker is really wired in the LIVE files (server + src) and that every new module loads.
// 2. REPLAYS the "Save configuration" request (PUT /api/config...) through the real brokerConfigRoutes.js router
//    for several user types, against a TEMPORARY COPY of aj-auth.sqlite, and prints the exact server-side error.
// Your real database is never written. No secrets are printed.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createRequire } from "node:module";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..", "..", "..");
const id = String(process.argv[2] || "dhan").toLowerCase().replace(/[^a-z0-9]/g, "");
const Pascal = id[0].toUpperCase() + id.slice(1), UPPER = id.toUpperCase();
const require = createRequire(path.join(ROOT, "package.json"));
const Database = require("better-sqlite3");
const read = (rel) => { try { return fs.readFileSync(path.join(ROOT, ...rel.split("/")), "utf8"); } catch { return null; } };
let fails = 0;
const ok = (m) => console.log(`  [ OK ] ${m}`), bad = (m) => { fails++; console.log(`  [FAIL] ${m}`); }, warn = (m) => console.log(`  [WARN] ${m}`), info = (m) => console.log(`         ${m}`);
const short = (v) => String(v ?? "").slice(0, 8) + "…";

//------------------------------------------------------------------ 1. static wiring checks on the live files
console.log(`\n=== 1. Is "${id}" wired in the live files? ===`);
const files = [`server/${id}/token.js`, `server/${id}/websocket.js`, `server/${id}/history.js`, `server/${id}/symbolMaster.js`, `server/${id}/${Pascal}Feed.js`,
  `server/${id}/${Pascal}ContractDatabase.js`, `server/${id}/${Pascal}CandleDatabase.js`, `server/${id}/optionsRoute.js`, `server/${id}/equitySearchRoute.js`,
  `server/brokerexecution/brokers/${Pascal}ExecutionAdapter.js`, `server/brokerexecution/${id}OrderMapping.js`, `server/oiProfile/${id}Oi.js`];
const missing = files.filter((f) => !fs.existsSync(path.join(ROOT, f)));
missing.length ? bad(`missing files: ${missing.join(", ")}`) : ok(`all ${files.length} broker files exist`);
const checks = [
  ["server/index.js", new RegExp(`registerFeed\\(\\s*["']${id}["']`), `feed registered (registerFeed("${id}", ...))`],
  ["server/index.js", new RegExp(`app\\.get\\(\\s*["']/api/${id}/status["']`), `route GET /api/${id}/status`],
  ["server/index.js", new RegExp(`app\\.post\\(\\s*["']/api/${id}/connect["']`), `route POST /api/${id}/connect`],
  ["server/index.js", new RegExp(`app\\.get\\(\\s*["']/api/${id}/history["']`), `route GET /api/${id}/history`],
  ["server/index.js", new RegExp(`/api/${id}/symbols["']`), `route mount /api/${id}/symbols`],
  ["server/index.js", new RegExp(`\\[[^\\]]*["']${id}["'][^\\]]*\\]\\.includes\\(provider\\)`), `websocket subscribe provider list contains "${id}"`],
  ["server/brokerexecution/brokerConfigRoutes.js", new RegExp(`"${UPPER}_[A-Z_]+"`), `credential keys ${UPPER}_* whitelisted (brokerKeys)`],
  ["server/brokerexecution/brokerConfigRoutes.js", new RegExp(`startsWith\\("${UPPER}_"\\)\\) return "${id}"`), `brokerForKey maps ${UPPER}_* -> "${id}"`],
  ["server/brokerexecution/scopedBrokerSessions.js", new RegExp(`["']${id}["']`), `scoped session store accepts "${id}"`],
  ["server/brokerexecution/service.js", new RegExp(`${Pascal}ExecutionAdapter`), `execution adapter factory`],
  ["server/feeds/FeedManager.js", new RegExp(`["']${id}["']`), `FeedManager provider lists`],
  ["server/uiauth/authRoutes.js", new RegExp(`["']${id}["']`), `authRoutes broker lists (access control)`],
  ["server/oiProfile/providers.js", new RegExp(`${id}\\s*:`), `OI profile provider registered`],
  ["src/components/AJInstitutionalMasterHeader.tsx", new RegExp(`["']${id}["']`), `master header knows "${id}"`],
  ["src/pages/BrokersIntegrationsPage.tsx", new RegExp(`id:\\s*"${id}"`), `Integrations & Settings card`],
  ["src/App.tsx", new RegExp(`${id}\\s*:\\s*["']/api/${id}/status`), `App.tsx status endpoint map`],
];
for (const [file, re, label] of checks) {
  const text = read(file);
  if (text === null) { warn(`${file} not found (${label})`); continue; }
  re.test(text) ? ok(label) : bad(`${label}  <- NOT found in ${file}`);
}
const bcr = read("server/brokerexecution/brokerConfigRoutes.js") ?? "";
const brokerKeysBlock = (bcr.match(/const brokerKeys = \[([\s\S]*?)\];/) || [, ""])[1];
const fieldKeys = [...(read("src/pages/BrokersIntegrationsPage.tsx") ?? "").matchAll(new RegExp(`key:\\s*"(${UPPER}_[A-Z_]+)"`, "g"))].map((m) => m[1]);
const notWhitelisted = fieldKeys.filter((k) => !brokerKeysBlock.includes(`"${k}"`));
fieldKeys.length ? (notWhitelisted.length ? bad(`UI sends keys the server does not accept (would be rejected): ${notWhitelisted.join(", ")}`) : ok(`UI field keys == server whitelist (${fieldKeys.join(", ")})`)) : warn("no UI field keys found for this broker");

//------------------------------------------------------------------ 2. do the new modules load?
console.log(`\n=== 2. Do the ${id} modules load? ===`);
process.chdir(ROOT);
if (!process.env.AJ_CONFIG_ENCRYPTION_KEY) { const m = (read(".env") ?? "").match(/^\s*AJ_CONFIG_ENCRYPTION_KEY\s*=\s*(.*)$/m); if (m) process.env.AJ_CONFIG_ENCRYPTION_KEY = m[1].trim().replace(/^["']|["']$/g, ""); }
const origLog = console.log, origInfo = console.info, origWarn = console.warn;
const quiet = (fn) => async (...a) => { console.log = console.info = console.warn = () => {}; try { return await fn(...a); } finally { console.log = origLog; console.info = origInfo; console.warn = origWarn; } };
for (const f of files.filter((x) => x.endsWith(".js"))) {
  try { await quiet(() => import(pathToFileURL(path.join(ROOT, f)).href))(); ok(f); }
  catch (e) { bad(`${f}: ${String(e.message).split("\n")[0].slice(0, 200)}`); }
}

//------------------------------------------------------------------ 3. replay "Save configuration" on a TEMP COPY of the database
console.log(`\n=== 3. Replaying "Save configuration" for ${UPPER}_* keys (on a temporary copy of the database) ===`);
const realDb = path.join(ROOT, "server", "uiauth", "data", "aj-auth.sqlite");
if (!fs.existsSync(realDb)) { bad("aj-auth.sqlite not found - nothing to replay against."); process.exit(1); }
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "aj-diag-"));
const tmpData = path.join(tmp, "server", "uiauth", "data"); fs.mkdirSync(tmpData, { recursive: true });
const src = new Database(realDb, { readonly: true, fileMustExist: true });
src.exec(`VACUUM INTO '${path.join(tmpData, "aj-auth.sqlite").replace(/'/g, "''")}'`); // consistent copy incl. WAL content
const pick = (sql, ...p) => { try { return src.prepare(sql).all(...p); } catch { return []; } };
const admins = pick("SELECT user_id FROM aj_platform_roles WHERE lower(role) IN ('primary_admin','secondary_admin')");
const access = pick("SELECT tenant_id, user_id, brokers_json FROM aj_tenant_access");
const roleOf = (t, u) => pick("SELECT role FROM aj_tenant_memberships WHERE tenant_id=? AND user_id=? AND status='active'", t, u)[0]?.role ?? "tenant_user";
const has = (r) => { try { return JSON.parse(r.brokers_json).map((x) => String(x).toLowerCase()).includes(id); } catch { return false; } };
const withBroker = access.find(has), withoutBroker = access.find((r) => !has(r));
src.close();
const personas = [];
if (admins[0]) personas.push({ label: `platform admin ${short(admins[0].user_id)}`, user: { id: admins[0].user_id, role: "admin" } });
if (withBroker) personas.push({ label: `tenant user WITH ${id} assigned (${short(withBroker.user_id)})`, user: { id: withBroker.user_id, tenantMembership: { tenant_id: withBroker.tenant_id, role: roleOf(withBroker.tenant_id, withBroker.user_id) } } });
if (withoutBroker) personas.push({ label: `tenant user WITHOUT ${id} assigned (${short(withoutBroker.user_id)})`, user: { id: withoutBroker.user_id, tenantMembership: { tenant_id: withoutBroker.tenant_id, role: roleOf(withoutBroker.tenant_id, withoutBroker.user_id) } } });
if (!personas.length) warn("no users found to replay with");

process.chdir(tmp); // the settings module builds its DB path from process.cwd() -> the temp copy
const routerUrl = pathToFileURL(path.join(ROOT, "server", "brokerexecution", "brokerConfigRoutes.js")).href + `?diag=${Date.now()}`;
const routerMod = await import(routerUrl);
const router = routerMod.default ?? routerMod.router;
const sampleValues = Object.fromEntries((fieldKeys.length ? fieldKeys : [`${UPPER}_CLIENT_ID`]).map((k) => [k, k.includes("CLIENT") ? "1100000000" : "diagnostic-not-a-real-secret"]));

for (const p of personas) {
  const errors = [];
  const saved = console.error; console.error = (...a) => errors.push(a.map(String).join(" "));
  const result = await new Promise((resolve) => {
    const req = { method: "PUT", url: "/", originalUrl: "/", baseUrl: "", headers: {}, query: {}, body: { values: sampleValues }, ajUser: p.user, user: p.user, params: {}, get() { return undefined; } };
    const res = { statusCode: 200, body: null, headers: {}, set(k, v) { this.headers[k] = v; return this; }, header(k, v) { return this.set(k, v); }, status(c) { this.statusCode = c; return this; },
      json(b) { this.body = b; resolve({ status: this.statusCode, body: b }); return this; }, send(b) { resolve({ status: this.statusCode, body: b }); return this; }, end() { resolve({ status: this.statusCode, body: this.body }); return this; } };
    setTimeout(() => resolve({ status: "timeout", body: null }), 8000);
    try { router.handle(req, res, (err) => resolve({ status: "next", body: err ? String(err.message ?? err) : "no route matched" })); }
    catch (e) { resolve({ status: "threw", body: String(e.message ?? e) }); }
  });
  console.error = saved;
  const good = result.status === 200 && result.body?.success;
  const notAssigned = result.status === 403 && /not assigned/i.test(String(result.body?.error));
  (good ? ok : notAssigned ? warn : bad)(`${p.label}: HTTP ${result.status}${result.body?.error ? ` - ${String(result.body.error).slice(0, 140)}` : good ? " - saved (temp copy only)" : ` - ${JSON.stringify(result.body)?.slice(0, 140)}`}`);
  if (notAssigned) info(`expected: an admin must add "${id}" for this user (Admin Access page) before they can save ${UPPER}_* keys`);
  for (const e of errors) info(`server log: ${e.slice(0, 300)}`);
}
try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* ignore */ }

console.log(`\n=== Result: ${fails ? `${fails} problem(s) found - send me this whole output` : "no wiring problem found"} ===`);
console.log("Also: restart the server after any change, and send the console line that starts with  [CONFIG] Save failed:  if the UI still fails.");
process.exit(fails ? 1 : 0);
