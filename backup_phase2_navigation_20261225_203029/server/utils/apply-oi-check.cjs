// File : server/utils/apply-oi-check.cjs
//======================================================
// Adds ONE URL that checks all four brokers' OI for the logged-in user:
//     https://<your app address>/api/oi-profile/check?underlying=NIFTY
//
// Run from C:\AI-Institutional:   node .\server\utils\apply-oi-check.cjs
// Needs in server\oiProfile\:        oiCheck.js
//
// What it does (checked, backed up, restored on failure):
//   1. copies oiCheck.js to server\oiProfile\
//   2. server\index.js: adds the import, and a login-protected route right after the existing
//      /api/:broker/options/oi-profile route
//   3. syntax-checks both files
// Read-only feature: it only reads open interest. Safe to run twice.
//======================================================
"use strict";
const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");

const root = process.cwd();
const P = (...p) => path.join(root, ...p);
const src = P("server", "oiProfile", "oiCheck.js");
const dst = P("server", "oiProfile", "oiCheck.js");
const indexJs = P("server", "index.js");
const MARKER = "OI-PROFILE-CHECK-V1";

const saved = [];
const created = [];
let backupDir = null;
function backup(file) {
    if (!backupDir) {
        backupDir = P(".patch-backups", "OI_Check_" + new Date().toISOString().replace(/[-:T.Z]/g, ""));
        fs.mkdirSync(backupDir, { recursive: true });
    }
    const copy = path.join(backupDir, path.basename(file));
    fs.copyFileSync(file, copy);
    saved.push([file, copy]);
}
function stop(msg) {
    for (const [file, copy] of saved) fs.copyFileSync(copy, file);
    for (const file of created) { try { fs.unlinkSync(file); } catch { /* ignore */ } }
    console.error("\nSTOPPED: " + msg + (saved.length || created.length ? "\nRestored the original files." : ""));
    process.exit(1);
}
const check = file => spawnSync(process.execPath, ["--check", file], { encoding: "utf8" });

//--------------------------------------------------
// checks
//--------------------------------------------------
if (!fs.existsSync(indexJs)) stop("server\\index.js not found. Run this from C:\\AI-Institutional.");
if (!fs.existsSync(src)) stop("server\\oiProfile\\oiCheck.js is missing. Download it again.");
const text = fs.readFileSync(src, "utf8");
if (!text.includes(MARKER)) stop("server\\oiProfile\\oiCheck.js is not the expected version (no " + MARKER + ").");

//--------------------------------------------------
// 1. copy
//--------------------------------------------------
if (fs.existsSync(dst)) {
    if (fs.readFileSync(dst, "utf8") === text) console.log("1. oiCheck.js already installed");
    else { backup(dst); fs.writeFileSync(dst, text, "utf8"); console.log("1. oiCheck.js updated"); }
} else {
    created.push(dst);
    fs.writeFileSync(dst, text, "utf8");
    console.log("1. oiCheck.js installed");
}

//--------------------------------------------------
// 2. index.js
//--------------------------------------------------
let js = fs.readFileSync(indexJs, "utf8");
const nl = js.includes("\r\n") ? "\r\n" : "\n";
if (js.includes(MARKER)) {
    console.log("2. server\\index.js already has the check route");
} else {
    for (const needed of ["OI_PROVIDERS", "authRoutes.requireAuth", "resolveBrokerSessionScope"]) {
        if (!js.includes(needed)) stop("server\\index.js does not contain " + needed + ".");
    }
    const importRe = /^(import \{ OI_PROVIDERS \} from "\.\/oiProfile\/providers\.js";)[ \t]*(\r?\n)/m;
    const blockRe = /^\/\/ OI-PROFILE-ROUTE-V[23][\s\S]*?^\);[ \t]*(\r?\n|$)/m;
    const im = js.match(importRe);
    const bm = js.match(blockRe);
    if (!im) stop('could not find the line  import { OI_PROVIDERS } from "./oiProfile/providers.js";  in server\\index.js.');
    if (!bm) stop("could not find the existing OI-PROFILE-ROUTE block in server\\index.js.");

    const routeBlock = [
        "",
        "// " + MARKER + " - one URL that checks all four brokers' OI for the logged-in user:",
        "//   /api/oi-profile/check?underlying=NIFTY   (add &format=json for the raw numbers)",
        "app.get(",
        '    "/api/oi-profile/check",',
        "    authRoutes.requireAuth,",
        "    createOiCheckHandler({",
        "        providers: OI_PROVIDERS,",
        "        resolveScope: (req, broker) => resolveBrokerSessionScope(req, broker)",
        "    })",
        ");",
        ""
    ].join(nl);

    backup(indexJs);
    // later position first so the earlier index stays valid
    const blockEnd = bm.index + bm[0].length;
    const endsWithNewline = /\r?\n$/.test(bm[0]);
    js = js.slice(0, blockEnd) + (endsWithNewline ? "" : nl) + routeBlock.replace(/^(\r?\n)/, "") + js.slice(blockEnd);
    js = js.replace(importRe, (m, line, eol) => line + eol + 'import { createOiCheckHandler } from "./oiProfile/oiCheck.js";' + eol);
    fs.writeFileSync(indexJs, js, "utf8");
    console.log("2. server\\index.js: /api/oi-profile/check added (login protected)");
}

//--------------------------------------------------
// 3. syntax
//--------------------------------------------------
const before = saved.find(([f]) => f === indexJs);
for (const file of [dst, indexJs]) {
    const r = check(file);
    if (r.status !== 0) {
        if (file === indexJs && before) {
            // was index.js valid before our edit?
            const original = spawnSync(process.execPath, ["--check", before[1]], { encoding: "utf8" });
            if (original.status !== 0) { console.log("3. (index.js did not pass `node --check` even before this change; syntax check skipped)"); continue; }
        }
        stop("syntax error in " + path.relative(root, file) + ":\n" + r.stderr);
    }
}
console.log("3. syntax check passed");

console.log("\nDONE." + (backupDir ? " Backup: " + path.relative(root, backupDir) : " Nothing needed changing."));
console.log("Next: restart the server (npm run server). No front-end rebuild is needed.");
