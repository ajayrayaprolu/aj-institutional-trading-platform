#!/usr/bin/env node
// File : server/utils/brokerintegration/newbrokerintegration.mjs
//
// End-to-end broker integration orchestrator for AJ Institutional AlgoHomes.
//
//   node server\utils\brokerintegration\newbrokerintegration.mjs plan <broker>       dry run: shows every file it would create/edit, writes nothing
//   node server\utils\brokerintegration\newbrokerintegration.mjs apply <broker>      asks for inputs -> backup -> create /server/<broker>/* -> wire /server + /src
//                                                                                    -> verify (syntax, imports, tsc, npm run build). Any new problem = automatic rollback
//   node server\utils\brokerintegration\newbrokerintegration.mjs rollback <broker> [tag]   restore the latest (or the given) backup
//   node server\utils\brokerintegration\newbrokerintegration.mjs test <broker>          live READ-ONLY end-to-end test against your running server (status, login, symbols, candles, options, live ticks, funds)
//   node server\utils\brokerintegration\newbrokerintegration.mjs list               installed brokers, brokers available in brokersconfig, backups
//
// Fixed locations (no options):
//   project root  = the folder that contains /server and /src (found from this script's location)
//   configs       = server\utils\brokerintegration\brokersconfig\<broker>\   (extracted broker.zip)
//   backups       = <root>\.broker-integration-backups\<broker>\<tag>\
//
// New files use the SAME names as server/indstocks/ and server/fyers/ (<Name>Feed.js, <Name>ContractDatabase.js,
// <Name>CandleDatabase.js, token.js, websocket.js, history.js, symbolMaster.js, optionsRoute.js, equitySearchRoute.js,
// data/), plus server/brokerexecution/brokers/<Name>ExecutionAdapter.js, <id>OrderMapping.js and oiProfile/<id>Oi.js.
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline/promises";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { Vfs, sha256 } from "./lib/vfs.mjs";
import { discover, findBrokerDir, listAvailableBrokers, proposeCredentials } from "./lib/discover.mjs";
import { buildPlan, installedBrokers, REFERENCE } from "./lib/wire.mjs";
import { runLiveTest, resolveBase, readEnvPort } from "./lib/livetest.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const MAX_BROKERS = 5;
const args = process.argv.slice(2).filter((x) => !x.startsWith("--"));
const [command = "help", brokerArg, extraArg] = args;
const YES = process.env.AJ_YES === "1"; // automation/testing only: accept every default

const CONFIG_DIR = path.join(HERE, "brokersconfig");
function findRoot() {
  const root = path.resolve(HERE, "..", "..", "..");
  if (fs.existsSync(path.join(root, "server", "index.js")) && fs.existsSync(path.join(root, "src"))) return root;
  die("Run this script from <project>\\server\\utils\\brokerintegration\\ (could not find server\\index.js and src\\ three levels up).");
}
const die = (m) => { console.error(`\nERROR: ${m}`); process.exit(1); };
const ROOT = findRoot();
const BACKUP_ROOT = path.join(ROOT, ".broker-integration-backups");
const normId = (v) => {
  const id = String(v ?? "").trim().toLowerCase().replace(/[^a-z0-9]/g, "");
  if (!/^[a-z][a-z0-9]{1,30}$/.test(id)) die("Broker id must be 2-31 letters/digits starting with a letter (e.g. dhan, fivepaisa).");
  return id;
};
const cap = (s) => s[0].toUpperCase() + s.slice(1);
const hr = (t) => console.log(`\n=== ${t} ${"=".repeat(Math.max(2, 70 - t.length))}`);

//---------------------------------------------------------------------------- spec
function loadSpec(id, discovery) {
  const curated = path.join(HERE, "specs", `${id}.json`);
  if (!fs.existsSync(curated)) return null;
  const s = JSON.parse(fs.readFileSync(curated, "utf8"));
  const label = s.label ?? cap(id);
  const accent = s.accent ?? "#22d3ee";
  return {
    ...s, id, label, pascal: s.pascal ?? cap(id), upper: s.upper ?? id.toUpperCase(), markText: s.markText ?? label.slice(0, 2).toUpperCase(),
    accent, softAccent: s.softAccent ?? "rgba(34,211,238,.14)", markBg: s.markBg ?? "#0e2a33",
    cardDescription: s.cardDescription ?? `Enter your ${label} API credentials.`, discovery,
  };
}

async function ask(rl, question, def) {
  if (YES) return def;
  const a = (await rl.question(`${question}${def !== undefined && def !== "" ? ` [${def}]` : ""}: `)).trim();
  return a === "" ? def : a;
}
async function confirm(rl, question, def = true) {
  if (YES) return def;
  const a = (await rl.question(`${question} (${def ? "Y/n" : "y/N"}): `)).trim().toLowerCase();
  return a === "" ? def : a.startsWith("y");
}

function printDiscovery(id, d, proposed) {
  hr(`Reference configuration for "${id}" (server/utils/brokerintegration/brokersconfig)`);
  console.log(`  plugin            : ${d.plugin.name} - ${d.plugin.description ?? ""}`);
  console.log(`  exchanges         : ${d.plugin.exchanges.join(", ") || "n/a"}`);
  console.log(`  auth flow(s)      : ${d.flows.join(" + ") || "unknown"}`);
  console.log(`  REST base URL(s)  : ${d.baseUrls.slice(0, 4).join("  ") || "n/a"}`);
  console.log(`  auth endpoints    : ${d.authEndpoints.slice(0, 4).join("  ") || "n/a"}`);
  console.log(`  websocket(s)      : ${d.wsUrls.slice(0, 4).join("  ") || "none found"}`);
  console.log(`  instrument master : ${d.masterUrls.slice(0, 2).join("  ") || "n/a"}`);
  console.log(`  order endpoints   : ${d.orderPaths.slice(0, 6).join("  ") || "n/a"}`);
  console.log(`  key format        : ${d.keyParts.length ? d.keyParts.join(" ::: ") : "single key"}  (BROKER_API_SECRET used: ${d.usesSecret})`);
  console.log(`  login parameters  : ${d.loginParams.join(", ") || "none"}`);
  console.log("\n  Inputs the broker needs (what the user must enter on Integrations & Settings):");
  for (const f of proposed) console.log(`    - ${f.key.padEnd(28)} ${f.label}${f.secret ? "  (secret)" : ""}   <- ${f.source}`);
}

//---------------------------------------------------------------------------- verification
const npx = process.platform === "win32" ? "npx.cmd" : "npx";
function tscErrors() {
  const r = spawnSync(npx, ["tsc", "-b"], { cwd: ROOT, encoding: "utf8", shell: process.platform === "win32", maxBuffer: 64 * 1024 * 1024 });
  const out = `${r.stdout ?? ""}\n${r.stderr ?? ""}`;
  return [...new Set(out.split("\n").filter((l) => /error TS\d+/.test(l)).map((l) => l.replace(/\(\d+,\d+\)/, "").trim()))].sort();
}
function syntaxCheck(files) {
  const bad = [];
  for (const rel of files.filter((f) => /\.(m?js|cjs)$/.test(f))) {
    const r = spawnSync(process.execPath, ["--check", path.join(ROOT, rel)], { encoding: "utf8" });
    if (r.status !== 0) bad.push(`${rel}: ${(r.stderr || "").split("\n").find((l) => l.trim()) ?? "syntax error"}`);
  }
  return bad;
}

/** Static link check: every named import of a relative module must exist in that module's real exports (catches typos node --check can't). */
async function linkCheck(files) {
  const problems = [], cache = new Map();
  const load = async (abs) => { if (!cache.has(abs)) cache.set(abs, import(pathToFileURL(abs).href).catch((e) => ({ __error: e }))); return cache.get(abs); };
  for (const rel of files.filter((f) => /^server\/.*\.(m?js)$/.test(f) && !/brokerintegration\//.test(f))) {
    const text = fs.readFileSync(path.join(ROOT, rel), "utf8");
    for (const m of text.matchAll(/^import\s+([^;'"]*?)\s+from\s+["'](\.{1,2}\/[^"']+\.m?js)["']/gm)) {
      const named = m[1].match(/\{([^}]*)\}/); if (!named) continue;
      const target = path.resolve(path.dirname(path.join(ROOT, rel)), m[2]);
      if (!fs.existsSync(target)) { problems.push(`${rel}: imports missing file ${m[2]}`); continue; }
      const ns = await load(target);
      if (ns.__error) { problems.push(`${rel}: could not load ${m[2]} (${String(ns.__error.message).split("\n")[0].slice(0, 120)})`); continue; }
      for (const part of named[1].split(",").map((x) => x.trim()).filter(Boolean)) {
        const name = part.split(/\s+as\s+/)[0].trim();
        if (!(name in ns)) problems.push(`${rel}: "${name}" is not exported by ${m[2]}`);
      }
    }
  }
  return problems;
}

//---------------------------------------------------------------------------- backup / rollback
const stamp = () => new Date().toISOString().replace(/[-:T]/g, "").slice(0, 14).replace(/^(\d{8})(\d{6})$/, "$1-$2");
function rollback(id, tag) {
  const dir = path.join(BACKUP_ROOT, id);
  if (!fs.existsSync(dir)) die(`No backups for "${id}" in ${BACKUP_ROOT}.`);
  const tags = fs.readdirSync(dir).filter((d) => fs.existsSync(path.join(dir, d, "manifest.json"))).sort();
  const use = tag ?? tags[tags.length - 1];
  if (!use || !tags.includes(use)) die(`Backup tag not found. Available: ${tags.join(", ") || "none"}`);
  const run = path.join(dir, use), manifest = JSON.parse(fs.readFileSync(path.join(run, "manifest.json"), "utf8"));
  for (const row of manifest.files) {
    const abs = path.join(ROOT, ...row.rel.split("/"));
    if (row.existed) { fs.mkdirSync(path.dirname(abs), { recursive: true }); fs.copyFileSync(path.join(run, "files", ...row.rel.split("/")), abs); }
    else if (fs.existsSync(abs)) fs.rmSync(abs);
  }
  for (const row of manifest.files.filter((r) => !r.existed)) {
    for (let d = path.dirname(path.join(ROOT, ...row.rel.split("/"))); d.startsWith(ROOT) && d !== ROOT; d = path.dirname(d)) {
      try { if (fs.readdirSync(d).length === 0) fs.rmdirSync(d); else break; } catch { break; }
    }
  }
  console.log(`Restored ${manifest.files.length} file(s) from backup ${use}. Created files were removed.`);
}

//---------------------------------------------------------------------------- commands
async function main() {
  if (command === "help") {
    console.log(fs.readFileSync(fileURLToPath(import.meta.url), "utf8").split("\n").filter((l) => l.startsWith("//")).slice(1, 21).map((l) => l.replace(/^\/\/ ?/, "")).join("\n"));
    return;
  }
  if (command === "list") {
    const installed = installedBrokers(ROOT);
    hr("Installed in the UI (master header)"); console.log(`  ${installed.join(", ")}   (${installed.length}/${MAX_BROKERS})`);
    hr("Available in brokersconfig"); console.log(`  ${listAvailableBrokers(CONFIG_DIR).join(", ") || "none found - extract broker.zip into server\\utils\\brokerintegration\\brokersconfig\\"}`);
    hr("Backups"); console.log(fs.existsSync(BACKUP_ROOT) ? fs.readdirSync(BACKUP_ROOT).map((b) => `  ${b}: ${fs.readdirSync(path.join(BACKUP_ROOT, b)).join(", ")}`).join("\n") : "  none");
    return;
  }
  if (!brokerArg) die(`Usage: ${path.basename(fileURLToPath(import.meta.url))} <plan|apply|rollback|test|list> <broker>`);
  const id = normId(brokerArg);
  if (command === "rollback") return rollback(id, extraArg);
  if (command === "test") {
    const installedNow = installedBrokers(ROOT);
    if (!installedNow.includes(id)) die(`"${id}" is not installed in the master header yet. Run: apply ${brokerArg}`);
    const rl2 = readline.createInterface({ input: process.stdin, output: process.stdout });
    try {
      const port = readEnvPort(ROOT);
      const baseInput = process.env.AJ_TEST_URL || (await rl2.question(`Server address [localhost:${port ?? 5000}] (or full URL like https://ajtrade.in): `)).trim();
      const base = await resolveBase(baseInput || undefined, port);
      if (!base) die("Could not reach the server. Start it first (your usual start script), then run the test again.");
      console.log(`Using ${base}`);
      console.log("\nThe test signs in with YOUR browser session. In the browser (logged in to the app): F12 -> Application -> Cookies -> aj_session -> copy the Value.");
      const cookie = (process.env.AJ_TEST_COOKIE || (await rl2.question("Paste aj_session value: "))).trim().replace(/^aj_session=/, "");
      if (!cookie) die("A session cookie is required.");
      hr(`Live test: ${cap(id)} (read-only - no orders are placed)`);
      const ok = await runLiveTest({ id, label: cap(id), base, cookie });
      process.exit(ok ? 0 : 1);
    } finally { rl2.close(); }
  }
  if (!["plan", "apply"].includes(command)) die(`Unknown command "${command}". Use: plan, apply, rollback, test, list.`);

  const cfgDir = findBrokerDir(CONFIG_DIR, id);
  const discovery = cfgDir ? discover(cfgDir) : null;
  const proposed = discovery ? proposeCredentials(id.toUpperCase(), discovery) : [];
  if (!discovery) console.warn(`\nNo reference config for "${id}" under server\\utils\\brokerintegration\\brokersconfig (extract broker.zip there - this only affects the discovery report). Available: ${listAvailableBrokers(CONFIG_DIR).join(", ") || "none"}`);
  else printDiscovery(id, discovery, proposed);

  let spec = loadSpec(id, discovery);
  if (!spec) {
    const draft = path.join(HERE, "specs", `${id}.draft.json`);
    fs.writeFileSync(draft, JSON.stringify({ id, label: cap(id), credentials: proposed.map(({ key, label, placeholder, secret }) => ({ key, label, placeholder, secret })), discovery }, null, 2));
    console.log(`\nNo curated integration profile exists for "${id}" yet (specs/${id}.json).`);
    console.log(`A draft with the discovered inputs and endpoints was written to:\n  ${path.relative(ROOT, draft)}`);
    console.log(`The scaffold needs broker-specific API code (auth, symbol master, history, websocket protocol, order schema). Hand that draft to Claude\n"author the ${id} profile from the broker reference config" - it produces specs/${id}.json (+ any template overrides); then re-run apply.`);
    process.exit(2);
  }

  const installed = installedBrokers(ROOT);
  if (installed.includes(id)) die(`"${id}" is already installed in the master header. Roll it back first (rollback ${id}) to redo it.`);
  if (installed.length >= MAX_BROKERS) die(`This instance already has ${installed.length}/${MAX_BROKERS} brokers (${installed.join(", ")}). Replacing a broker is a separate swap run.`);

  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    if (!YES && process.stdin.isTTY) {
      hr(`Confirm inputs for ${spec.label}`);
      spec.label = await ask(rl, "Display name", spec.label);
      spec.markText = (await ask(rl, "Header icon text (max 3 letters, e.g. DH)", spec.markText)).trim().slice(0, 3).toUpperCase();
      spec.accent = await ask(rl, "Accent colour", spec.accent);
      console.log("\n  Credential fields the user will fill on the Integrations & Settings card:");
      const kept = [];
      for (const f of spec.credentials) {
        if (!(await confirm(rl, `    keep ${f.key} (${f.label})?`, true))) continue;
        f.label = await ask(rl, `      label for ${f.key}`, f.label); kept.push(f);
      }
      while (await confirm(rl, "    add another field?", false)) {
        const key = (await ask(rl, "      env-style key (e.g. " + spec.upper + "_API_KEY)", "")).toUpperCase();
        if (!new RegExp(`^${spec.upper}_[A-Z0-9_]+$`).test(key)) { console.log(`      key must start with ${spec.upper}_`); continue; }
        kept.push({ key, label: await ask(rl, "      label", key), placeholder: "Enter value", secret: await confirm(rl, "      secret?", true) });
      }
      spec.credentials = kept;
    }
    if (!spec.credentials?.length) die("At least one credential field is required.");
    spec.credentials.forEach((c) => { if (!new RegExp(`^${spec.upper}_[A-Z0-9_]+$`).test(c.key)) die(`Credential key "${c.key}" must start with ${spec.upper}_.`); });

    const vfs = new Vfs(ROOT), log = [];
    const base = installed;
    buildPlan({ vfs, root: ROOT, spec, tplDir: path.join(HERE, "templates"), base, log });
    const changed = vfs.changed();
    hr(`Plan for ${spec.label} (${log.filter((l) => l.kind === "create").length} created, ${log.filter((l) => l.kind === "edit").length} edits)`);
    for (const l of log.filter((x) => x.kind !== "noop")) console.log(`  ${l.kind.padEnd(7)} ${l.file}  - ${l.detail}`);
    const noops = log.filter((l) => l.kind === "noop").length;
    
    console.log(`\n  ${changed.length} file(s) total. Installed after this run: ${[...installed, id].join(", ")} (${installed.length + 1}/${MAX_BROKERS}).`);
    if (command === "plan") { console.log("\nDry run - nothing was written."); return; }
    if (!(await confirm(rl, "\nBack up the files above and apply?", true))) { console.log("Cancelled."); return; }

    // baseline type errors BEFORE touching anything
    const verify = true;
    const baseline = verify ? (console.log("\nCapturing baseline TypeScript errors (tsc -b)..."), tscErrors()) : [];
    const linkBase = verify ? await linkCheck(changed.filter((e) => e.existed).map((e) => e.rel)) : [];
    const tag = `${id}-${stamp()}`, backupDir = path.join(BACKUP_ROOT, id, tag);
    fs.mkdirSync(backupDir, { recursive: true });
    const rows = vfs.commit(backupDir);
    fs.writeFileSync(path.join(backupDir, "manifest.json"), JSON.stringify({ tag, broker: id, createdAt: new Date().toISOString(), installedBefore: installed, files: rows, baselineTscErrors: baseline.length }, null, 2));
    fs.writeFileSync(path.join(backupDir, "plan.log"), log.map((l) => `${l.kind}\t${l.file}\t${l.detail}`).join("\n"));
    console.log(`Backup tag "${tag}" -> ${path.relative(ROOT, backupDir)}  (${rows.length} files)`);

    hr("Verification");
    const problems = [];
    const bad = syntaxCheck(rows.map((r) => r.rel)); problems.push(...bad.map((b) => `syntax: ${b}`));
    console.log(`  node --check on changed server files: ${bad.length ? "FAILED" : "ok"}`);
    const links = await linkCheck(rows.map((r) => r.rel)); const newLinks = links.filter((l) => !linkBase.includes(l));
    problems.push(...newLinks.map((l) => `link: ${l}`));
    console.log(`  import link check (named imports exist in their modules): ${newLinks.length ? `${newLinks.length} NEW issue(s)` : "ok"}${linkBase.length ? ` (${linkBase.length} pre-existing, e.g. files absent from this bundle)` : ""}`);
    const after = tscErrors(), fresh = after.filter((e) => !baseline.includes(e));
    problems.push(...fresh.map((e) => `tsc: ${e}`));
    console.log(`  tsc -b: ${baseline.length} pre-existing error(s), ${fresh.length} new  ${baseline.length ? "(pre-existing errors are files missing from your bundle/project, not caused by this run)" : ""}`);
    {
      const r = spawnSync("npm", ["run", "build"], { cwd: ROOT, encoding: "utf8", shell: true, maxBuffer: 128 * 1024 * 1024 });
      const out = `${r.stdout}\n${r.stderr}`;
      const buildErrors = [...new Set(out.split("\n").filter((l) => /error TS\d+|\[vite\]|Build failed|Could not resolve/i.test(l)).map((l) => l.replace(/\(\d+,\d+\)/, "").trim()))].filter((e) => !baseline.includes(e));
      console.log(`  npm run build: exit ${r.status}${baseline.length && r.status !== 0 && !buildErrors.length ? " (only pre-existing errors)" : ""}`);
      if (r.status !== 0 && baseline.length === 0) problems.push(`npm run build failed:\n${out.split("\n").slice(-25).join("\n")}`);
      problems.push(...buildErrors.filter((e) => !problems.some((p) => p.endsWith(e))).map((e) => `build: ${e}`));
    }
    if (problems.length) {
      console.error(`\nVerification found ${problems.length} problem(s):\n${problems.slice(0, 25).map((p) => `  - ${p}`).join("\n")}`);
      console.error("\nRestoring the exact pre-run state...");
      rollback(id, tag); process.exit(3);
    }
    hr("Done");
    console.log(`  ${spec.label} is wired. Next:`);
    console.log("   1. Restart your server (npm run build was already run and checked above - nothing else to build).");
    console.log(`   2. Integrations & Settings -> "${spec.label}" card -> enter: ${spec.credentials.map((c) => c.label).join(", ")}`);
    console.log("   3. Master header -> click the new broker tab; use its refresh icon to connect.");
    console.log(`   Undo any time: node server/utils/brokerintegration/newbrokerintegration.mjs rollback ${id} ${tag}`);
    if (spec.docs?.notes) { console.log("\n  Broker notes:"); spec.docs.notes.forEach((n) => console.log(`   - ${n}`)); }
  } finally { rl.close(); }
}
main().catch((e) => { console.error(e?.stack || e); process.exit(1); });
