// File : scripts/files/apply-oi-providers.cjs
//======================================================
// Installs the OI providers (Zerodha, IndStocks) and the fallback-aware route.
//
// Run from C:\AI-Institutional:   node .\scripts\files\apply-oi-providers.cjs
//
// Needs these 6 files in scripts\files\ (download all of them again):
//   common.js  zerodhaOi.js  indstocksOi.js  providers.js  oiProfileRoute.js  OIProfileProvider.ts
//
// What it does (every step is checked; on any problem it stops and restores):
//   1. checks each file is the new version and that the broker modules it imports exist
//   2. copies the 5 server files to server\oiProfile\ and OIProfileProvider.ts to src\...\_catalog\
//   3. server\index.js: replaces the earlier /api/:broker/options/oi-profile block with the
//      version that has login protection (authRoutes.requireAuth), the per-user scope for ALL
//      brokers (resolveBrokerSessionScope) and the fallback to the user's other brokers
//   4. syntax-checks the server files
// Backups go to .patch-backups\. Safe to run twice: unchanged files are left alone.
//======================================================
"use strict";
const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");

const root = process.cwd();
const P = (...p) => path.join(root, ...p);

const payload = [
    { name: "common.js",            marker: "OI-PROFILE-COMMON-V1",              dst: P("server", "oiProfile", "common.js") },
    { name: "zerodhaOi.js",         marker: "OI-PROFILE-PROVIDER-ZERODHA-V1",    dst: P("server", "oiProfile", "zerodhaOi.js") },
    { name: "indstocksOi.js",       marker: "OI-PROFILE-PROVIDER-INDSTOCKS-V1",  dst: P("server", "oiProfile", "indstocksOi.js") },
    { name: "providers.js",         marker: "OI-PROFILE-PROVIDERS-V2",           dst: P("server", "oiProfile", "providers.js") },
    { name: "oiProfileRoute.js",    marker: "OI-PROFILE-ROUTE-V2",               dst: P("server", "oiProfile", "oiProfileRoute.js") },
    { name: "OIProfileProvider.ts", marker: "OI-PROFILE-PROVIDER-V3",            dst: P("src", "indicators", "_catalog", "OIProfileProvider.ts") }
];
const indexJs = P("server", "index.js");

const dependencies = [
    { file: P("server", "fyers", "optionChain.js"),                          names: ["getFyersOiProfile"] },
    { file: P("server", "zerodha", "token.js"),                              names: ["getScopedSession"] },
    { file: P("server", "zerodha", "instruments", "instruments.js"),         names: ["getAllInstruments"] },
    { file: P("server", "indstocks", "token.js"),                            names: ["getAccessToken", "refreshToken"] },
    { file: P("server", "indstocks", "symbolMaster.js"),                     names: ["getAllIndstocksSymbols", "extractUnderlying"] }
];

//--------------------------------------------------
// helpers
//--------------------------------------------------
const stamp = new Date().toISOString().replace(/[-:T.Z]/g, "");
const backupDir = P(".patch-backups", "OI_Providers_" + stamp);
const backedUp = [];
const created = [];

function read(file) { return fs.readFileSync(file, "utf8"); }
function write(file, text) { fs.writeFileSync(file, text, "utf8"); }
function nlOf(text) { return text.includes("\r\n") ? "\r\n" : "\n"; }
function withNl(text, nl) { return text.replace(/\r?\n/g, nl); }
function nodeCheck(file) { return spawnSync(process.execPath, ["--check", file], { encoding: "utf8" }); }
function backup(file) {
    fs.mkdirSync(backupDir, { recursive: true });
    const copy = path.join(backupDir, path.relative(root, file).replace(/[\\/]/g, "__"));
    fs.copyFileSync(file, copy);
    backedUp.push({ original: file, copy });
}
function restore() {
    for (const b of backedUp) fs.copyFileSync(b.copy, b.original);
    for (const f of created) { try { fs.unlinkSync(f); } catch { /* ignore */ } }
    if (backedUp.length || created.length) console.error("Restored the original files. Backup folder: " + path.relative(root, backupDir));
}
function fail(msg) {
    console.error("\nSTOPPED: " + msg);
    restore();
    process.exit(1);
}

//--------------------------------------------------
// 1. checks
//--------------------------------------------------
if (!fs.existsSync(indexJs)) {
    console.error("STOPPED: server\\index.js not found. Run this from C:\\AI-Institutional.");
    process.exit(1);
}
for (const item of payload) {
    item.src = P("scripts", "files", item.name);
    if (!fs.existsSync(item.src)) fail("scripts\\files\\" + item.name + " is missing. Download all 6 files again.");
    item.text = read(item.src);
    if (!item.text.includes(item.marker)) {
        fail("scripts\\files\\" + item.name + " is an older version (marker " + item.marker + " not found). Download it again.");
    }
}
for (const dep of dependencies) {
    if (!fs.existsSync(dep.file)) fail("expected project file not found: " + path.relative(root, dep.file));
    const text = read(dep.file);
    for (const name of dep.names) {
        if (!text.includes(name)) console.warn("   warning: " + path.relative(root, dep.file) + " does not mention " + name + " (the server may fail to start if it is not exported)");
    }
}
console.log("1. all 6 files are the new version; broker modules found");

//--------------------------------------------------
// 2. copy files
//--------------------------------------------------
fs.mkdirSync(P("server", "oiProfile"), { recursive: true });
let changedFiles = 0;
for (const item of payload) {
    if (fs.existsSync(item.dst)) {
        const existing = read(item.dst);
        if (existing === item.text) continue;
        backup(item.dst);
    } else {
        created.push(item.dst);
    }
    write(item.dst, item.text);
    changedFiles++;
}
console.log("2. " + (changedFiles ? changedFiles + " file(s) installed/updated" : "files already up to date"));

//--------------------------------------------------
// 3. server\index.js
//--------------------------------------------------
let js = read(indexJs);
const nl = nlOf(js);
const indexBefore = nodeCheck(indexJs);

if (js.includes("OI-PROFILE-ROUTE-V2")) {
    console.log("3. server\\index.js already has the new route - left unchanged");
} else {
    for (const needed of ["createOiProfileHandler", "OI_PROVIDERS", "authRoutes.requireAuth", "resolveBrokerSessionScope"]) {
        if (!js.includes(needed)) fail("server\\index.js does not contain " + needed + ". Run apply-oi-generic-route.cjs first (and check the file).");
    }
    const blockRe = /^\/\/ OI profile for the OI Profile chart indicator[\s\S]*?^\);/gm;
    const matches = [...js.matchAll(blockRe)];
    if (matches.length !== 1) {
        fail("expected exactly one earlier OI profile route block in server\\index.js, found " + matches.length + ".");
    }
    const m = matches[0];
    if (!m[0].includes('"/api/:broker/options/oi-profile"')) {
        fail("the block found in server\\index.js is not the /api/:broker/options/oi-profile route; not touching it.");
    }
    const newBlock = withNl([
        "// OI-PROFILE-ROUTE-V2",
        "// OI profile for the OI Profile chart indicator - ONE route for every broker.",
        "// The chart's own broker is tried first. If that broker has no OI source yet (AliceBlue) or its",
        "// login/API fails, the SAME logged-in user's other connected brokers are tried (OI is exchange",
        "// data, identical across brokers). Only this user's own broker sessions are ever used.",
        "// Set allowFallback to false to use the chart's own broker only.",
        "app.get(",
        '    "/api/:broker/options/oi-profile",',
        "    authRoutes.requireAuth,",
        "    createOiProfileHandler({",
        "        providers: OI_PROVIDERS,",
        "        allowFallback: true,",
        "        resolveScope: (req, broker) => resolveBrokerSessionScope(req, broker)",
        "    })",
        ");"
    ].join("\n"), nl);
    backup(indexJs);
    js = js.slice(0, m.index) + newBlock + js.slice(m.index + m[0].length);
    write(indexJs, js);
    console.log("3. server\\index.js: route replaced (login protected, per-user scope for all brokers, fallback on)");
}

//--------------------------------------------------
// 4. syntax check
//--------------------------------------------------
const toCheck = [indexJs, ...payload.filter(p => p.dst.endsWith(".js")).map(p => p.dst)];
if (indexBefore.status !== 0) {
    console.log("4. (syntax check skipped: server\\index.js did not pass `node --check` even before this patch)");
} else {
    for (const f of toCheck) {
        const r = nodeCheck(f);
        if (r.status !== 0) fail("syntax error in " + path.relative(root, f) + ":\n" + r.stderr);
    }
    console.log("4. syntax check passed for index.js and the 5 server files");
}

console.log("\nDONE." + (backedUp.length ? " Backup of the originals: " + path.relative(root, backupDir) : " Nothing needed changing."));
console.log("Next: npm run build   then restart the server (npm run server).");
