#!/usr/bin/env node
// File : server/utils/brokerintegration/diagnose-settings.mjs
// Run:   node server\utils\brokerintegration\diagnose-settings.mjs
//
// Finds out WHY "Configuration save failed. The SQLite transaction failed" happens when saving broker keys
// (Dhan or any other). Nothing is modified: the one write test runs inside a transaction that is always rolled back.
// Secrets are never printed: only key NAMES, counts, ids shortened to 8 characters and a short key fingerprint.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..", "..", "..");
const require = createRequire(path.join(ROOT, "package.json"));
const Database = require("better-sqlite3");
const out = []; const say = (s = "") => { console.log(s); out.push(s); };
const ok = (m) => say(`  [ OK ] ${m}`), bad = (m) => say(`  [FAIL] ${m}`), warn = (m) => say(`  [WARN] ${m}`), info = (m) => say(`         ${m}`);
const findings = [];
const short = (v) => String(v ?? "").slice(0, 8) + (String(v ?? "").length > 8 ? "…" : "");

//------------------------------------------------------------------ 1. encryption key (same rules as sqliteUserSettings.js)
say("\n=== 1. AJ_CONFIG_ENCRYPTION_KEY ===");
let raw = String(process.env.AJ_CONFIG_ENCRYPTION_KEY || "").trim(), source = "process environment";
if (!raw) {
  try {
    const env = fs.readFileSync(path.join(ROOT, ".env"), "utf8");
    const m = env.match(/^\s*AJ_CONFIG_ENCRYPTION_KEY\s*=\s*(.*)$/m);
    if (m) { raw = m[1].trim().replace(/^["']|["']$/g, ""); source = ".env file"; }
  } catch { /* no .env */ }
}
let key = null;
if (!raw) { bad("AJ_CONFIG_ENCRYPTION_KEY is not set (neither in the environment nor in .env)."); findings.push("KEY_MISSING"); }
else {
  key = /^[0-9a-fA-F]{64}$/.test(raw) ? Buffer.from(raw, "hex") : Buffer.from(raw, "base64");
  if (key.length !== 32) { bad(`The key found in the ${source} does not decode to 32 bytes (got ${key.length}).`); findings.push("KEY_INVALID"); key = null; }
  else { ok(`Key found in the ${source}, valid. Fingerprint: ${crypto.createHash("sha256").update(key).digest("hex").slice(0, 8)}  (must be the same every run and the same as when the credentials were saved)`); }
}
const decrypt = (payload) => {
  const [v, iv, tag, data] = String(payload).split(":");
  if (v !== "v1" || !iv || !tag || !data) throw new Error("unknown format");
  const d = crypto.createDecipheriv("aes-256-gcm", key, Buffer.from(iv, "base64")); d.setAuthTag(Buffer.from(tag, "base64"));
  return Buffer.concat([d.update(Buffer.from(data, "base64")), d.final()]).toString("utf8");
};
const encrypt = (value) => {
  const iv = crypto.randomBytes(12), c = crypto.createCipheriv("aes-256-gcm", key, iv);
  const e = Buffer.concat([c.update(String(value), "utf8"), c.final()]);
  return ["v1", iv.toString("base64"), c.getAuthTag().toString("base64"), e.toString("base64")].join(":");
};

//------------------------------------------------------------------ 2. database file(s)
say("\n=== 2. Database file ===");
const target = path.join(ROOT, "server", "uiauth", "data", "aj-auth.sqlite");
const others = [];
(function scan(dir, depth) {
  if (depth > 4) return;
  let list; try { list = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const d of list) {
    if (["node_modules", ".git", ".broker-integration-backups", "dist"].includes(d.name)) continue;
    const p = path.join(dir, d.name);
    if (d.isDirectory()) scan(p, depth + 1); else if (d.name === "aj-auth.sqlite") others.push(p);
  }
})(ROOT, 0);
for (const p of others) { const st = fs.statSync(p); info(`${path.relative(ROOT, p)}  ${(st.size / 1024).toFixed(0)} KB  modified ${st.mtime.toISOString()}${p === target ? "   <- the server uses this one (process.cwd()/server/uiauth/data)" : ""}`); }
if (!fs.existsSync(target)) { bad(`${path.relative(ROOT, target)} does not exist. If the server is started from a different folder it creates/uses ITS OWN empty database (path is built from process.cwd()).`); findings.push("DB_MISSING"); finish(); }
try { fs.accessSync(target, fs.constants.R_OK | fs.constants.W_OK); ok("File is readable and writable by this user."); }
catch { bad("File is NOT writable by the user running this script. If the server runs as another user (service/PM2), fix owner/permissions."); findings.push("DB_NOT_WRITABLE"); }
for (const ext of ["-wal", "-shm"]) if (fs.existsSync(target + ext)) info(`${path.basename(target)}${ext} present (${fs.statSync(target + ext).size} bytes) - normal while the server is running`);

const db = new Database(target, { fileMustExist: true });
db.pragma("busy_timeout = 3000");
try { const q = db.pragma("quick_check", { simple: true }); q === "ok" ? ok("PRAGMA quick_check: ok") : (bad(`PRAGMA quick_check: ${q}`), findings.push("DB_CORRUPT")); } catch (e) { bad(`quick_check failed: ${e.message}`); }
info(`journal_mode=${db.pragma("journal_mode", { simple: true })}`);

//------------------------------------------------------------------ 3. schema / constraints / triggers
say("\n=== 3. Settings table schema (constraints and triggers can reject keys) ===");
const rows = db.prepare("SELECT type, name, sql FROM sqlite_master WHERE sql LIKE '%aj_user_settings%' OR tbl_name='aj_user_settings'").all();
if (!rows.length) { bad("Table aj_user_settings does not exist in this database."); findings.push("NO_SETTINGS_TABLE"); }
for (const r of rows) {
  info(`${r.type} ${r.name}`);
  const sql = String(r.sql ?? "").replace(/\s+/g, " ");
  if (r.type === "trigger") { warn(`A TRIGGER exists on the settings table: ${sql.slice(0, 400)}`); findings.push("TRIGGER"); }
  if (/CHECK\s*\(/i.test(sql)) { warn(`CHECK constraint found: ${(sql.match(/CHECK\s*\([^)]*\)/i) || [""])[0].slice(0, 300)}`); findings.push("CHECK"); }
}

//------------------------------------------------------------------ 4. stored rows + decrypt test
say("\n=== 4. Stored settings (names only) and decrypt test ===");
let scopes = [];
try {
  const data = db.prepare("SELECT scope_type, scope_id, setting_group, setting_key, value_ciphertext FROM aj_user_settings").all();
  const map = new Map();
  for (const r of data) {
    const k = `${r.scope_type}:${short(r.scope_id)} / ${r.setting_group}`;
    const e = map.get(k) ?? { scope: { type: r.scope_type, id: r.scope_id }, rows: 0, okN: 0, failed: [], keys: [] };
    e.rows++; e.keys.push(r.setting_key);
    if (key) { try { decrypt(r.value_ciphertext); e.okN++; } catch { e.failed.push(r.setting_key); } }
    map.set(k, e);
  }
  for (const [k, e] of map) {
    const dhan = e.keys.filter((x) => x.startsWith("DHAN_"));
    say(`  ${k}: ${e.rows} value(s)${key ? `, decrypt OK ${e.okN}, FAILED ${e.failed.length}` : ""}${dhan.length ? `, Dhan keys: ${dhan.join(", ")}` : ""}`);
    if (e.failed.length) { bad(`    cannot decrypt: ${e.failed.join(", ")}  -> these were saved with a DIFFERENT AJ_CONFIG_ENCRYPTION_KEY than the one in use now.`); findings.push("DECRYPT_FAILED"); }
    if (e.scope.type !== "tenant" || true) scopes.push(e.scope);
  }
  if (!data.length) warn("No settings rows at all - this looks like an empty/new database (wrong file, or the server runs from another folder).");
} catch (e) { bad(`Reading settings failed: ${e.message}`); findings.push("READ_FAILED"); }

//------------------------------------------------------------------ 5. who may use which broker
say("\n=== 5. Broker assignments (a non-admin user can only save brokers assigned to them) ===");
try {
  const acc = db.prepare("SELECT tenant_id, user_id, brokers_json FROM aj_tenant_access").all();
  if (!acc.length) info("(no rows in aj_tenant_access)");
  for (const r of acc.slice(0, 25)) {
    let list = []; try { list = JSON.parse(r.brokers_json).map((x) => String(x).toLowerCase()); } catch { list = ["<invalid json>"]; }
    say(`  tenant ${short(r.tenant_id)} user ${short(r.user_id)}: ${list.join(", ") || "(none)"}${list.includes("dhan") ? "" : "   <- dhan NOT assigned"}`);
  }
} catch (e) { info(`aj_tenant_access not readable: ${e.message}`); }

//------------------------------------------------------------------ 6. reproduce the save (always rolled back)
say("\n=== 6. Write test (rolled back, nothing is kept) ===");
if (!key) info("Skipped: no valid encryption key.");
else {
  const uniq = [...new Map(scopes.map((s) => [`${s.type}:${s.id}`, s])).values()];
  if (!uniq.some((s) => s.type === "platform")) uniq.unshift({ type: "platform", id: "platform" });
  for (const s of uniq.slice(0, 6)) {
    try {
      db.exec("BEGIN IMMEDIATE");
      try {
        const up = db.prepare("INSERT INTO aj_user_settings(scope_type,scope_id,setting_group,setting_key,value_ciphertext,updated_at) VALUES(?,?,?,?,?,?) ON CONFLICT(scope_type,scope_id,setting_group,setting_key) DO UPDATE SET value_ciphertext=excluded.value_ciphertext, updated_at=excluded.updated_at");
        for (const k of ["DHAN_CLIENT_ID", "DHAN_ACCESS_TOKEN", "DHAN_PIN", "DHAN_TOTP_SECRET"]) up.run(s.type, s.id, "broker", k, encrypt("diagnostic-value"), new Date().toISOString());
        ok(`${s.type}:${short(s.id)} - inserting the 4 Dhan keys works (rolled back)`);
      } finally { db.exec("ROLLBACK"); }
    } catch (e) {
      bad(`${s.type}:${short(s.id)} - ${e.code ?? "ERROR"}: ${e.message}`);
      findings.push(/BUSY|LOCKED/i.test(e.code + e.message) ? "DB_LOCKED" : /readonly/i.test(e.message) ? "DB_READONLY" : /constraint/i.test(e.code + e.message) ? "CONSTRAINT" : "WRITE_FAILED");
    }
  }
}
finish();

function finish() {
  say("\n=== Diagnosis ===");
  const f = new Set(findings);
  const advice = {
    KEY_MISSING: "The server is running WITHOUT AJ_CONFIG_ENCRYPTION_KEY, so every read/save of broker credentials throws. Start the server the same way as before (the way that loads .env), or add the key back to .env, then restart.",
    KEY_INVALID: "AJ_CONFIG_ENCRYPTION_KEY exists but is not 64 hex characters / 32 bytes. Restore the original value in .env.",
    DECRYPT_FAILED: "Saved values were encrypted with a different key than the one now configured. Restore the ORIGINAL AJ_CONFIG_ENCRYPTION_KEY in .env (compare the fingerprint with an older run) and restart. Do not generate a new key unless you accept re-entering every broker credential.",
    DB_MISSING: "The server uses process.cwd()/server/uiauth/data/aj-auth.sqlite. Start the server from C:\\AI-Institutional (the project root) - starting it from another folder makes it use a different, empty database.",
    DB_NOT_WRITABLE: "Give the account that runs the server write access to the database file and its folder (and the -wal/-shm files).",
    DB_LOCKED: "Another process holds the database write lock (a second server copy, a DB browser, a backup tool). Stop it and retry.",
    DB_READONLY: "SQLite opened the database read-only: check file permissions and that the folder is writable.",
    TRIGGER: "A trigger on aj_user_settings is rejecting writes - send me the trigger SQL printed above.",
    CHECK: "A CHECK constraint on aj_user_settings may be rejecting the new setting_key values - send me the constraint printed above.",
    CONSTRAINT: "A constraint rejects the insert - send me the error line above.",
    WRITE_FAILED: "The write failed for the reason printed above - send me that line.",
    DB_CORRUPT: "The database reports corruption. Restore a backup of aj-auth.sqlite before anything else.",
    NO_SETTINGS_TABLE: "This is not the live auth database (wrong file/folder).",
    READ_FAILED: "Reading settings failed - see the error above.",
  };
  if (!f.size) say("  No problem found in the database/key. The save error then comes from the request itself: run the server in a console, press Save again and send me the line that starts with  [CONFIG] Save failed:");
  for (const k of f) say(`  - ${k}: ${advice[k] ?? ""}`);
  say("\nSend me this whole output (it contains no secrets). The server console line  [CONFIG] Save failed: ...  right after you press Save also shows the exact reason.");
  try { fs.writeFileSync(path.join(HERE, "diagnose-settings.last.txt"), out.join("\n")); } catch { /* ignore */ }
  process.exit(f.size ? 1 : 0);
}
