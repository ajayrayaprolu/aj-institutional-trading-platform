import fs from "node:fs";
import path from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const argv = process.argv.slice(2);
// Accept the documented short form `node po_user_check.mjs --list` from the
// project root, as well as the explicit `node po_user_check.mjs <ROOT> --list`.
const shortListMode = argv[0] === "--list";
const DEFAULT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const ROOT = path.resolve(shortListMode ? DEFAULT_ROOT : (argv[0] || DEFAULT_ROOT));
const WHO_RAW = shortListMode ? "--list" : (argv[1] ?? "");
const ONLY_RAW = shortListMode ? "-" : (argv[2] ?? "-");
const SYNC = shortListMode ? "0" : (argv[3] ?? "0");
const AS_JSON = shortListMode ? "0" : (argv[4] ?? "0");
const LIMIT_RAW = shortListMode ? "25" : (argv[5] ?? "25");
const WHO = WHO_RAW.trim().toLowerCase();
const ONLY = ONLY_RAW === "-" ? "" : ONLY_RAW.trim().toLowerCase();
const DO_SYNC = SYNC === "1";
const LIMIT = Math.max(1, Number(LIMIT_RAW) || 25);
const ALL = ["fyers", "indstocks", "aliceblue", "zerodha"];

const require = createRequire(path.join(ROOT, "package.json"));
const Database = require("better-sqlite3");
const ms = (t) => Math.round(performance.now() - t);
const mask = (s) => String(s)
  .replace(/eyJ[\w-]+\.[\w-]+\.[\w-]+/g, "***JWT***")
  .replace(/(token|secret|password|authorization|cookie)(["']?\s*[:=]\s*["']?)[^\s"',}]{6,}/gi, "$1$2***");
const out = (s = "") => console.log(mask(s));
const maskEmail = (e) => (e ? String(e).replace(/^(.{2}).*(@.*)$/, "$1***$2") : "");
const pick = (o, ...keys) => { for (const k of keys) { const v = o?.[k]; if (v !== undefined && v !== null && v !== "") return v; } return ""; };
const cut = (s, n) => String(s ?? "").slice(0, n);
const strip = ({ raw, ...rest }) => rest;

// ---------- users ----------
const authDb = new Database(path.join(ROOT, "server", "uiauth", "data", "aj-auth.sqlite"), { readonly: true, fileMustExist: true });
const cols = authDb.prepare("PRAGMA table_info(aj_users)").all().map((c) => c.name);
const emailCol = ["email", "user_email", "username", "login"].find((c) => cols.includes(c)) || null;
const users = authDb.prepare(`SELECT id${emailCol ? `, ${emailCol} AS email` : ""} FROM aj_users`).all();

function describe(u) {
  const role = String(authDb.prepare("SELECT role FROM aj_platform_roles WHERE user_id=?").get(u.id)?.role ?? "").toLowerCase();
  const admin = ["primary_admin", "secondary_admin"].includes(role);
  if (admin) return { role, admin, tenantId: "platform", brokers: ALL, note: "" };
  const m = authDb.prepare("SELECT m.tenant_id FROM aj_tenant_memberships m JOIN aj_tenants t ON t.id=m.tenant_id WHERE m.user_id=? AND m.status='active' AND t.status='active' ORDER BY m.created_at ASC LIMIT 1").get(u.id);
  if (!m) return { role: role || "tenant_user", admin: false, tenantId: null, brokers: [], note: "no active tenant membership" };
  const tenantId = String(m.tenant_id);
  const a = authDb.prepare("SELECT brokers_json FROM aj_tenant_access WHERE tenant_id=? AND user_id=?").get(tenantId, u.id);
  let brokers = []; let note = "";
  if (!a) note = "no aj_tenant_access row";
  else { try { brokers = JSON.parse(a.brokers_json); } catch { note = "invalid brokers_json"; } }
  return { role: role || "tenant_user", admin: false, tenantId, brokers, note };
}

if (WHO === "--list") {
  out(`users: ${users.length}`);
  for (const u of users) {
    const d = describe(u);
    out(`${String(u.id).slice(0, 8)}  ${maskEmail(u.email).padEnd(28)} role=${d.role.padEnd(14)} tenant=${d.tenantId ?? "-"}  brokers=${d.brokers.join(",") || "-"} ${d.note}`);
  }
  process.exit(0);
}

let matches = users.filter((u) => String(u.id).toLowerCase().startsWith(WHO) || String(u.email ?? "").toLowerCase() === WHO);
if (matches.length === 0) matches = users.filter((u) => WHO.length >= 3 && String(u.email ?? "").toLowerCase().includes(WHO));
if (matches.length !== 1) {
  out(`"${WHO_RAW}" matched ${matches.length} users (need exactly 1).`);
  for (const u of matches.slice(0, 10)) out(`  ${String(u.id).slice(0, 8)}  ${maskEmail(u.email)}`);
  if (!emailCol) out(`(aj_users has no email-like column; columns: ${cols.join(",")} - use the user id prefix)`);
  process.exit(2);
}

const user = matches[0];
const userId = String(user.id);
const d = describe(user);
out("=".repeat(78));
out(`USER  id=${userId}  email=${maskEmail(user.email)}`);
out(`      role=${d.role}  tenant=${d.tenantId ?? "-"}  assigned brokers=${d.brokers.join(",") || "-"} ${d.note}`);
out("=".repeat(78));
if (!d.tenantId) { out("This user has no usable tenant scope, so the Positions & Orders API would also refuse them."); process.exit(0); }

// ---------- service ----------
let t0 = performance.now();
const svcMod = await import(pathToFileURL(path.join(ROOT, "server", "brokerexecution", "service.js")).href);
const svc = await svcMod.getExecutionService();
out(`execution service ready in ${ms(t0)} ms`);

const scope = { userId, tenantId: d.tenantId };
const tokScope = { userId, tenantId: d.tenantId, accountKey: "primary" };

async function sessionStatus(b) {
  const res = { known: false, ok: null, text: "" };
  try {
    const mod = await import(pathToFileURL(path.join(ROOT, "server", b, "token.js")).href);
    const fn = mod.getTokenStatus ?? mod.getScopedSession;
    if (!fn) { res.text = `no getTokenStatus/getScopedSession export (exports: ${Object.keys(mod).join(",")})`; return res; }
    const s = await fn(tokScope);
    if (!s) { res.known = true; res.ok = false; res.text = "no session record for this user/account"; return res; }
    res.known = true;
    const parts = [];
    for (const k of ["configured", "loggedIn", "hasToken", "expiresAt", "generatedAt"]) if (k in s) parts.push(`${k}=${s[k]}`);
    for (const k of Object.keys(s)) if (/token|session/i.test(k) && !(k in { hasToken: 1 })) parts.push(`${k}:${s[k] ? "present" : "empty"}`);
    res.text = parts.join(" ");
    res.ok = ("loggedIn" in s) ? Boolean(s.loggedIn) : b === "indstocks" ? Boolean(s.hasToken) : Object.keys(s).some((k) => /token|session/i.test(k) && k !== "sessionSource" && s[k]) || Boolean(s.hasToken);
    return res;
  } catch (e) { res.text = `status check failed: ${cut(e?.message ?? e, 120)}`; return res; }
}

const orderLine = (r) => `${cut(pick(r, "orderTime", "time", "createdAt"), 19).padEnd(19)} | ${cut(pick(r, "brokerOrderId", "orderId", "id"), 16).padEnd(16)} | ${cut(pick(r, "symbol", "brokerSymbol"), 28).padEnd(28)} | ${cut(pick(r, "side"), 4)} ${pick(r, "quantity") || 0} | filled ${pick(r, "filledQuantity") || 0} | ${cut(pick(r, "status", "rawStatus"), 16).padEnd(16)} | px ${pick(r, "limitPrice", "price") || "-"}${pick(r, "isLocal", "is_local") ? " | LOCAL/PAPER" : ""}`;
const tradeLine = (r) => `${cut(pick(r, "timestamp", "tradeTime", "time"), 19).padEnd(19)} | ${cut(pick(r, "brokerTradeId", "tradeKey", "id"), 16).padEnd(16)} | ${cut(pick(r, "symbol"), 28).padEnd(28)} | ${cut(pick(r, "side"), 4)} ${pick(r, "quantity") || 0} @ ${pick(r, "price") || "-"}`;
const posLine = (r) => `${cut(pick(r, "symbol"), 28).padEnd(28)} | ${cut(pick(r, "exchange"), 6).padEnd(6)} | ${cut(pick(r, "product"), 10).padEnd(10)} | net ${pick(r, "netQuantity") === "" ? 0 : pick(r, "netQuantity")} | avg ${pick(r, "averagePrice") || "-"} | ltp ${pick(r, "ltp") || "-"} | pnl ${pick(r, "pnl", "brokerReportedPnl") === "" ? "-" : pick(r, "pnl", "brokerReportedPnl")} | ${Number(pick(r, "netQuantity")) !== 0 ? "OPEN" : "flat"}`;
const sortDesc = (rows, ...keys) => [...rows].sort((a, b) => String(pick(b, ...keys)).localeCompare(String(pick(a, ...keys))));

const summary = [];
const targetBrokers = ONLY ? [ONLY] : d.brokers;
if (!targetBrokers.length) out("No brokers are assigned to this user.");

for (const b of targetBrokers) {
  out("");
  out(`------------------------------ ${b.toUpperCase()} ------------------------------`);
  if (ONLY && !d.brokers.includes(b)) out(`(note: ${b} is NOT in this user's assigned brokers - the UI would not offer it)`);

  const sess = await sessionStatus(b);
  out(`broker session for this user: ${sess.text || "unknown"}`);

  let syncMsg = "";
  if (DO_SYNC) {
    const t = performance.now();
    try {
      const r = await svc.syncSnapshot(b, { force: true, scope, accountKey: "primary" });
      syncMsg = (r.refresh?.resources || []).map((x) => `${x.resource}:${x.status}${x.error?.code ? "!" + x.error.code : ""}${x.recordCount != null ? "(" + x.recordCount + ")" : ""}`).join(" ");
      out(`LIVE SYNC ${ms(t)} ms: ${syncMsg}`);
    } catch (e) { syncMsg = `ERROR ${e?.code || ""}`; out(`LIVE SYNC ERROR after ${ms(t)} ms: ${e?.code || ""} ${cut(e?.message ?? e, 200)}`); }
  }

  let snap;
  const t = performance.now();
  try { snap = svc.getStoredSnapshot(b, { scope, accountKey: "primary" }); }
  catch (e) { out(`stored read ERROR ${e?.code || ""} ${cut(e?.message ?? e, 200)}`); summary.push({ b, verdict: "STORE_READ_ERROR" }); continue; }
  out(`stored read ${ms(t)} ms`);

  const orders = snap.data?.orders ?? [], trades = snap.data?.trades ?? [], positions = snap.data?.positions ?? [];
  const open = positions.filter((p) => Number(pick(p, "netQuantity")) !== 0);
  const sync = snap.sync || [];
  out(`sync state: ${sync.map((r) => `${r.resource}:${r.lastSuccessAt ? "ok@" + String(r.lastSuccessAt).slice(5, 19) : "never"}${r.lastErrorCode ? "!" + r.lastErrorCode : ""}`).join(" ") || "(none)"}`);
  out(`counts: orders=${orders.length} trades=${trades.length} positions=${positions.length} (open=${open.length})`);

  if (AS_JSON === "1") {
    out(JSON.stringify({ positions: positions.map(strip), orders: orders.map(strip), trades: trades.map(strip) }, null, 1));
  } else {
    out(`-- POSITIONS (${positions.length})`);
    for (const r of positions.slice(0, LIMIT)) out("  " + posLine(r));
    out(`-- ORDERS / ORDER HISTORY, newest first (${orders.length})`);
    for (const r of sortDesc(orders, "orderTime", "time", "createdAt").slice(0, LIMIT)) out("  " + orderLine(r));
    out(`-- TRADES (${trades.length})`);
    for (const r of sortDesc(trades, "timestamp", "tradeTime", "time").slice(0, LIMIT)) out("  " + tradeLine(r));
  }

  const errCode = sync.find((r) => r.lastErrorCode)?.lastErrorCode;
  const everOk = sync.some((r) => r.lastSuccessAt);
  let verdict;
  if (sess.known && sess.ok === false) verdict = "NO_BROKER_SESSION (user has no saved login for this broker: no API read and no WS possible)";
  else if (errCode) verdict = `API_GET_ERROR ${errCode} (the broker API read fails for this user)`;
  else if (!everOk) verdict = "NEVER_SYNCED (nothing fetched yet for this user; run with -Sync)";
  else verdict = `DATA_IN_STORE orders=${orders.length} trades=${trades.length} open_positions=${open.length} (if the page shows zero, the HTTP route/UI is the problem)`;
  summary.push({ b, verdict });
}

out("");
out("=".repeat(78));
out("VERDICT PER BROKER");
for (const s of summary) out(`  ${s.b.padEnd(10)} ${s.verdict}`);

// ---------- backend.log evidence ----------
function tailLines(file, bytes) {
  const st = fs.statSync(file);
  const len = Math.min(bytes, st.size);
  const fd = fs.openSync(file, "r");
  const buf = Buffer.alloc(len);
  fs.readSync(fd, buf, 0, len, st.size - len);
  fs.closeSync(fd);
  return buf.toString("utf8").split(/\r?\n/);
}
out("");
out("=".repeat(78));
out("BACKEND.LOG - lines mentioning this user id (last 4 MB of the log)");
try {
  const lines = tailLines(path.join(ROOT, ".logs", "backend.log"), 4 * 1024 * 1024);
  const mine = lines.filter((l) => l.includes(userId));
  out(`lines mentioning this user id: ${mine.length}`);
  const ws = mine.filter((l) => /ws|websocket|socket|feed|subscribe|connect|disconnect/i.test(l));
  out(`of which WS/feed/connect related: ${ws.length}`);
  for (const l of (ws.length ? ws : mine).slice(-15)) out("  " + cut(l.trim(), 240));
  if (!mine.length) out("  (none) - the backend does not currently log this user's activity/WS sessions with the user id.");
} catch (e) { out(`backend.log read failed: ${e.message}`); }

out("");
out("PROXY.LOG - browser WebSocket events to the backend (not per user)");
try {
  const lines = tailLines(path.join(ROOT, ".logs", "proxy.log"), 512 * 1024);
  const up = lines.filter((l) => l.includes("/ws/market upgraded")).length;
  const rst = lines.filter((l) => l.includes("ECONNRESET")).length;
  const ref = lines.filter((l) => l.includes("ECONNREFUSED")).length;
  out(`/ws/market upgraded (101): ${up}   ECONNRESET: ${rst}   ECONNREFUSED: ${ref}   (last 512 KB)`);
} catch (e) { out(`proxy.log read failed: ${e.message}`); }
process.exit(0);
