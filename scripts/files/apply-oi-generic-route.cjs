// File : scripts/files/apply-oi-generic-route.cjs
//======================================================
// Wires the broker-agnostic OI Profile route into the project.
//
// Run from C:\AI-Institutional:   node .\scripts\files\apply-oi-generic-route.cjs
//
// What it does (every step is checked; on any problem it stops and restores):
//   1. backs up server\index.js and OIProfileProvider.ts to .patch-backups\
//   2. installs server\oiProfile\oiProfileRoute.js and providers.js
//      (from scripts\files; adds `await` before resolveScope)
//   3. server\index.js: replaces the FYERS-only inline /oi-profile route with
//      ONE route  /api/:broker/options/oi-profile  that uses the chart's own broker
//   4. rewrites src\indicators\_catalog\OIProfileProvider.ts so the chart calls
//      /api/<its own broker>/options/oi-profile instead of always FYERS
//   5. syntax-checks the server files
// Safe to run twice: a second run says "already wired" and changes nothing.
//======================================================
"use strict";
const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");

const root = process.cwd();
const P = (...p) => path.join(root, ...p);

const files = {
    indexJs: P("server", "index.js"),
    optionChain: P("server", "fyers", "optionChain.js"),
    routeSrc: P("scripts", "files", "oiProfileRoute.js"),
    providersSrc: P("scripts", "files", "providers.js"),
    routeDst: P("server", "oiProfile", "oiProfileRoute.js"),
    providersDst: P("server", "oiProfile", "providers.js"),
    providerTs: P("src", "indicators", "_catalog", "OIProfileProvider.ts")
};

function fail(msg) {
    console.error("\nSTOPPED: " + msg);
    restore();
    process.exit(1);
}

for (const key of ["indexJs", "optionChain", "routeSrc", "providersSrc", "providerTs"]) {
    if (!fs.existsSync(files[key])) {
        console.error("STOPPED: missing file " + files[key] + "\nRun this from C:\\AI-Institutional and make sure the files are in scripts\\files\\.");
        process.exit(1);
    }
}

//--------------------------------------------------
// backup
//--------------------------------------------------
const stamp = new Date().toISOString().replace(/[-:T.Z]/g, "");
const backupDir = P(".patch-backups", "OI_Generic_Route_" + stamp);
const backedUp = [];     // { original, copy }
const created = [];      // files that did not exist before

function backup(file) {
    fs.mkdirSync(backupDir, { recursive: true });
    const copy = path.join(backupDir, path.basename(file));
    fs.copyFileSync(file, copy);
    backedUp.push({ original: file, copy });
}
function restore() {
    for (const b of backedUp) fs.copyFileSync(b.copy, b.original);
    for (const f of created) { try { fs.unlinkSync(f); } catch { /* ignore */ } }
    if (backedUp.length || created.length) console.error("Restored the original files. Backup folder: " + path.relative(root, backupDir));
}
function read(file) { return fs.readFileSync(file, "utf8"); }
function write(file, text) { fs.writeFileSync(file, text, "utf8"); }
function nlOf(text) { return text.includes("\r\n") ? "\r\n" : "\n"; }
function withNl(text, nl) { return text.replace(/\r?\n/g, nl); }
function nodeCheck(file) {
    return spawnSync(process.execPath, ["--check", file], { encoding: "utf8" });
}

//--------------------------------------------------
// 1. server\oiProfile\*
//--------------------------------------------------
fs.mkdirSync(path.dirname(files.routeDst), { recursive: true });

let routeText = read(files.routeSrc);
const scopeOld = "const scope = resolveScope(req, broker);";
const scopeNew = "const scope = await resolveScope(req, broker);";
if (routeText.includes(scopeNew)) {
    // already awaited
} else if (routeText.includes(scopeOld)) {
    routeText = routeText.replace(scopeOld, scopeNew);
} else {
    fail("oiProfileRoute.js in scripts\\files is not the version I expected (cannot find the resolveScope line).");
}
function install(dst, text) {
    if (fs.existsSync(dst)) {
        if (read(dst) === text) return;
        backup(dst);
    } else {
        created.push(dst);
    }
    write(dst, text);
}
install(files.routeDst, routeText);
install(files.providersDst, read(files.providersSrc));
console.log("1. server\\oiProfile\\oiProfileRoute.js and providers.js are in place");

//--------------------------------------------------
// 2. server\index.js
//--------------------------------------------------
let js = read(files.indexJs);
const nl = nlOf(js);
const indexBefore = nodeCheck(files.indexJs);

if (js.includes("createOiProfileHandler")) {
    console.log("2. server\\index.js is already wired - left unchanged");
} else {
    // (a) import line
    const importRe = /^import \{ getFyersOiProfile \} from "\.\/fyers\/optionChain\.js";[ \t]*$/gm;
    const importMatches = [...js.matchAll(importRe)];
    if (importMatches.length !== 1) {
        fail('expected exactly one line:  import { getFyersOiProfile } from "./fyers/optionChain.js";  in server\\index.js, found ' + importMatches.length + ".");
    }
    const newImports = [
        'import { createOiProfileHandler } from "./oiProfile/oiProfileRoute.js";',
        'import { OI_PROVIDERS } from "./oiProfile/providers.js";'
    ].join(nl);

    // (b) the FYERS-only inline route
    const routeRe = /(?:^[ \t]*\/\/[^\r\n]*FYERS open-interest[^\r\n]*\r?\n)?^app\.get\("\/api\/fyers\/options\/oi-profile"[\s\S]*?^\}\);/gm;
    const routeMatches = [...js.matchAll(routeRe)];
    if (routeMatches.length !== 1) {
        fail('expected exactly one app.get("/api/fyers/options/oi-profile", ...) block in server\\index.js, found ' + routeMatches.length + ".");
    }
    const stillUsed = js.replace(routeMatches[0][0], "").split("getFyersOiProfile").length - 1;
    // (the import line itself counts once)
    if (stillUsed !== 1) {
        fail("getFyersOiProfile is used somewhere else in server\\index.js; not touching it.");
    }

    const newRoute = withNl([
        "// OI profile for the OI Profile chart indicator - ONE route for every broker.",
        "// The chart's own broker comes from the URL; each provider uses only that broker's",
        "// session for the logged-in user (no cross-broker fallback).",
        "// To enable a broker: add its provider to server/oiProfile/providers.js and its",
        "// case to resolveScope below.",
        'app.get(',
        '    "/api/:broker/options/oi-profile",',
        "    createOiProfileHandler({",
        "        providers: OI_PROVIDERS,",
        "        resolveScope: (req, broker) => {",
        '            if (broker === "fyers") return fyersSessionScope(req, "fyers");',
        "            throw Object.assign(",
        '                new Error("OI session scope is not wired for " + broker + " yet."),',
        '                { httpStatus: 501, code: "SCOPE_NOT_WIRED" }',
        "            );",
        "        }",
        "    })",
        ");"
    ].join("\n"), nl);

    // apply the later edit first so the earlier index stays valid
    const rm = routeMatches[0];
    const im = importMatches[0];
    const edits = [
        { start: rm.index, end: rm.index + rm[0].length, text: newRoute },
        { start: im.index, end: im.index + im[0].length, text: newImports }
    ].sort((a, b) => b.start - a.start);
    for (const e of edits) js = js.slice(0, e.start) + e.text + js.slice(e.end);
    backup(files.indexJs);
    write(files.indexJs, js);
    console.log("2. server\\index.js: replaced the FYERS-only route with /api/:broker/options/oi-profile");
}

//--------------------------------------------------
// 3. OIProfileProvider.ts (front end)
//--------------------------------------------------
const oldTs = read(files.providerTs);
const tsNl = nlOf(oldTs);
const newTs = withNl(String.raw`// File : src/indicators/_catalog/OIProfileProvider.ts
//======================================================
// Real OI data for the OI Profile indicator.
//
// Calls ONE server route for every broker:
//     /api/<broker>/options/oi-profile?underlying=NIFTY&strikes=40
// where <broker> is the chart's own broker (fyers / indstocks / zerodha / aliceblue).
// The browser never talks to a broker directly: the server resolves the logged-in
// user's own session for that broker (server/oiProfile/providers.js).
//
// There is no fallback to another broker. A broker whose server provider is not
// written yet answers 501, and that message is shown next to the indicator in the menu.
//======================================================
import type { IndicatorContext, OIProfileSnapshot, OIStrikeRow } from "./IndicatorMeta";

const STRIKES_REQUESTED = 40;
const KNOWN_BROKERS: readonly string[] = ["fyers", "indstocks", "zerodha", "aliceblue"];

/** NIFTY 50 / NIFTY BANK / SENSEX ... -> NIFTY / BANKNIFTY / SENSEX, or null when not a known index. */
export function canonicalIndexUnderlying(symbol: string): string | null {
    const root = String(symbol ?? "").trim().toUpperCase()
        .replace(/^(?:BSE|NSE|NFO|BFO|MCX|FYERS|ALICEBLUE|INDSTOCKS|ZERODHA)\s*:/, "")
        .replace(/\s+/g, " ").trim();
    if (["NIFTY 50", "NIFTY50", "NIFTY"].includes(root)) return "NIFTY";
    if (["NIFTY BANK", "BANK NIFTY", "NIFTYBANK", "BANKNIFTY", "NIFTY BANK INDEX"].includes(root)) return "BANKNIFTY";
    if (["BSE SENSEX", "SENSEX 30", "SENSEX"].includes(root)) return "SENSEX";
    if (["FINNIFTY", "NIFTY FIN SERVICE", "NIFTY FINANCIAL SERVICES"].includes(root)) return "FINNIFTY";
    if (["MIDCPNIFTY", "NIFTY MIDCAP SELECT", "NIFTY MID SELECT"].includes(root)) return "MIDCPNIFTY";
    if (root === "BANKEX") return "BANKEX";
    return null;
}

function finite(v: unknown): number {
    const n = Number(v);
    return Number.isFinite(n) ? n : 0;
}

export async function fetchOIProfile(ctx: IndicatorContext): Promise<OIProfileSnapshot | null> {
    const broker = String(ctx.datasource ?? "").toLowerCase().replace(/[^a-z]/g, "");
    const underlying = canonicalIndexUnderlying(ctx.symbol);

    if (!underlying) {
        throw new Error("OI Profile works on index charts (NIFTY, BANKNIFTY, SENSEX, ...)");
    }
    if (!KNOWN_BROKERS.includes(broker)) {
        throw new Error("OI Profile does not recognise this chart's broker: " + (ctx.datasource || "(none)"));
    }

    const url = "/api/" + broker + "/options/oi-profile?underlying=" + encodeURIComponent(underlying) + "&strikes=" + STRIKES_REQUESTED;
    const response = await fetch(url, { credentials: "include" });
    const payload = await response.json().catch(() => null) as
        { success?: boolean; error?: string; expiry?: string; rows?: unknown } | null;

    if (!response.ok || payload?.success === false) {
        throw new Error(payload?.error || "OI request failed (HTTP " + response.status + ")");
    }
    if (!payload || !Array.isArray(payload.rows) || payload.rows.length === 0) {
        throw new Error("OI response had no strikes");
    }

    const rows: OIStrikeRow[] = (payload.rows as Array<Record<string, unknown>>)
        .map(r => ({
            strike: finite(r.strike),
            ceOi: finite(r.ceOi),
            ceOiChg: finite(r.ceOiChg),
            peOi: finite(r.peOi),
            peOiChg: finite(r.peOiChg)
        }))
        .filter(r => r.strike > 0);

    return { expiry: payload.expiry || "nearest", rows };
}
`, tsNl);
if (oldTs === newTs) {
    console.log("3. OIProfileProvider.ts is already the broker-agnostic version - left unchanged");
} else {
    backup(files.providerTs);
    write(files.providerTs, newTs);
    console.log("3. rewrote src\\indicators\\_catalog\\OIProfileProvider.ts (calls the chart's own broker)");
}

//--------------------------------------------------
// 4. syntax check
//--------------------------------------------------
if (indexBefore.status !== 0) {
    console.log("4. (syntax check skipped: server\\index.js did not pass `node --check` even before this patch)");
} else {
    for (const f of [files.indexJs, files.routeDst, files.providersDst]) {
        const r = nodeCheck(f);
        if (r.status !== 0) fail("syntax error after patching " + path.relative(root, f) + ":\n" + r.stderr);
    }
    console.log("4. syntax check passed for server\\index.js, oiProfileRoute.js, providers.js");
}

console.log("\nDONE." + (backedUp.length ? " Backup of the originals: " + path.relative(root, backupDir) : " Nothing needed changing."));
