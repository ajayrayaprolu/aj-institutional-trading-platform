// File : scripts/files/verify-oi-profile.cjs
//======================================================
// READ-ONLY health check for the OI Profile wiring. Changes nothing.
//
// Run from C:\AI-Institutional:   node .\scripts\files\verify-oi-profile.cjs
// Optional:                       node .\scripts\files\verify-oi-profile.cjs --port 3001
//
// Checks: installed files and versions, server\index.js wiring, syntax, that the server
// modules load and export the providers, the fallback logic of the INSTALLED route (with
// fake brokers), the front-end provider, whether the last build is newer than the code,
// and (if the server is running) that the live route exists and demands a login.
//======================================================
"use strict";
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");
const { spawnSync } = require("child_process");
const { pathToFileURL } = require("url");

const root = process.cwd();
const P = (...p) => path.join(root, ...p);
const portArg = process.argv.indexOf("--port");
const PORT = portArg > -1 ? Number(process.argv[portArg + 1]) : 3001;

let pass = 0, fail = 0, warn = 0;
const PASS = m => { pass++; console.log("  PASS  " + m); };
const FAIL = m => { fail++; console.log("  FAIL  " + m); };
const WARN = m => { warn++; console.log("  WARN  " + m); };
const INFO = m => console.log("  info  " + m);
const rd = f => fs.readFileSync(f, "utf8");
const has = f => fs.existsSync(f);
const rel = f => path.relative(root, f);

(async () => {
    if (!has(P("server", "index.js"))) { console.log("Run this from C:\\AI-Institutional (server\\index.js not found)."); process.exit(1); }

    //--------------------------------------------------
    console.log("\n[1] installed files");
    const files = [
        ["server/oiProfile/common.js",            "OI-PROFILE-COMMON-V1"],
        ["server/oiProfile/zerodhaOi.js",         "OI-PROFILE-PROVIDER-ZERODHA-V1"],
        ["server/oiProfile/indstocksOi.js",       "OI-PROFILE-PROVIDER-INDSTOCKS-V1"],
        ["server/oiProfile/providers.js",         ["OI-PROFILE-PROVIDERS-V2", "OI-PROFILE-PROVIDERS-V3"]],
        ["server/oiProfile/oiProfileRoute.js",    ["OI-PROFILE-ROUTE-V2", "OI-PROFILE-ROUTE-V3"]],
        ["src/indicators/_catalog/OIProfileProvider.ts", "OI-PROFILE-PROVIDER-V3"]
    ];
    for (const [f, marker] of files) {
        const full = P(...f.split("/"));
        if (!has(full)) { FAIL(f + " is missing - run apply-oi-providers.cjs"); continue; }
        const markers = Array.isArray(marker) ? marker : [marker];
        const found = markers.find(m => rd(full).includes(m));
        if (!found) { FAIL(f + " is an unknown/older version (none of " + markers.join(", ") + ")"); continue; }
        PASS(f + " (" + found + ")");
    }
    for (const f of ["server/fyers/optionChain.js", "server/fyers/oiChainNormalize.js"]) {
        has(P(...f.split("/"))) ? PASS(f + " present") : FAIL(f + " is missing");
    }

    //--------------------------------------------------
    console.log("\n[2] server\\index.js wiring");
    const js = rd(P("server", "index.js"));
    const lines = js.split(/\r?\n/);
    const lineOf = re => lines.findIndex(l => re.test(l)) + 1;
    /OI-PROFILE-ROUTE-V[23]/.test(js) ? PASS("route block is the new version") : FAIL("index.js still has the old route block");
    /import \{ createOiProfileHandler \} from "\.\/oiProfile\/oiProfileRoute\.js"/.test(js) ? PASS("imports createOiProfileHandler") : FAIL("missing import of createOiProfileHandler");
    /import \{ OI_PROVIDERS \} from "\.\/oiProfile\/providers\.js"/.test(js) ? PASS("imports OI_PROVIDERS") : FAIL("missing import of OI_PROVIDERS");
    const routeLines = lines.map((l, i) => /["'`]\/api\/[^"'`]*oi-profile["'`]/.test(l) ? i + 1 : 0).filter(Boolean);
    routeLines.length === 1 ? PASS("exactly one oi-profile route (line " + routeLines[0] + ")") : FAIL("expected 1 oi-profile route, found " + routeLines.length + " (lines " + routeLines.join(", ") + ") - a leftover old route can shadow the new one");
    const start = lineOf(/OI-PROFILE-ROUTE-V[23]/);
    const block = lines.slice(start - 1, start + 20).join("\n");
    /authRoutes\.requireAuth/.test(block) ? PASS("route requires login (authRoutes.requireAuth)") : FAIL("route has no login check");
    /resolveBrokerSessionScope\(req, broker\)/.test(block) ? PASS("scope resolved per user and broker") : FAIL("scope resolver is not resolveBrokerSessionScope(req, broker)");
    /allowFallback:\s*true/.test(block) ? INFO("route mode: falls back to the user's other brokers") : INFO("route mode: each chart uses ONLY its own broker (no fallback)");
    const firstMount = lineOf(/app\.use\(\s*["']\/api\/(fyers|zerodha|indstocks|aliceblue)\/options["']/);
    if (start && firstMount) {
        start < firstMount ? PASS("route is registered before the per-broker /options routers") : WARN("route (line " + start + ") is after a per-broker /options router (line " + firstMount + "); a router that answers every path could intercept it");
    }

    //--------------------------------------------------
    console.log("\n[3] syntax");
    for (const f of ["server/index.js", "server/oiProfile/common.js", "server/oiProfile/zerodhaOi.js", "server/oiProfile/indstocksOi.js", "server/oiProfile/providers.js", "server/oiProfile/oiProfileRoute.js"]) {
        const full = P(...f.split("/"));
        if (!has(full)) continue;
        const r = spawnSync(process.execPath, ["--check", full], { encoding: "utf8" });
        r.status === 0 ? PASS(f) : FAIL(f + ": " + (r.stderr || "").split("\n").find(l => /Error/.test(l)));
    }

    //--------------------------------------------------
    console.log("\n[4] modules load, providers exported, fallback logic of the installed route");
    const childFile = path.join(os.tmpdir(), "oi-verify-child-" + process.pid + ".mjs");
    fs.writeFileSync(childFile, `
import { pathToFileURL } from "node:url";
const dir = process.argv[2];
const out = {};
try {
  const prov = await import(pathToFileURL(dir + "/providers.js").href);
  const route = await import(pathToFileURL(dir + "/oiProfileRoute.js").href);
  out.providers = Object.fromEntries(Object.entries(prov.OI_PROVIDERS).map(([k, v]) => [k, typeof v]));
  const good = async () => ({ underlying: "NIFTY", expiry: "2026-12-01", spot: 1, rows: [{ strike: 1, ceOi: 1, ceOiChg: 0, peOi: 1, peOiChg: 0 }] });
  const mk = (connected, providers, allowFallback = true) => route.createOiProfileHandler({ providers, allowFallback,
    resolveScope: async (req, b) => { if (!connected.includes(b)) throw new Error("n/a"); return { tenantId: "t", userId: "u", accountKey: "a" }; } });
  const call = (h, broker, query = { underlying: "NIFTY" }) => new Promise(r => { const res = { s: 200, status(s) { this.s = s; return this; }, json(b) { r({ s: this.s, b }); } }; h({ params: { broker }, query }, res); });
  const probe = await call(mk(["fyers"], { fyers: good }), "aliceblue");
  out.mode = probe.s === 200 ? "fallback" : "own-only";
  if (out.mode === "fallback") {
    const a = await call(mk(["zerodha"], { fyers: good, zerodha: good }), "aliceblue");
    out.aliceFallback = [a.s, a.b.oiSource, a.b.usedFallback];
    const b = await call(mk(["aliceblue"], { fyers: good }), "aliceblue");
    out.aliceOnly = [b.s, b.b.success];
    const c = await call(mk(["fyers"], { fyers: good }, false), "aliceblue");
    out.noFallback = [c.s, c.b.success];
  } else {
    const own = await call(mk(["zerodha"], { zerodha: good }), "zerodha");
    out.own = [own.s, own.b.oiSource, own.b.usedFallback];
    const noProv = await call(mk(["aliceblue", "fyers"], { fyers: good }), "aliceblue");
    out.noProvider = [noProv.s, noProv.b.success];
    const nc = await call(mk([], { zerodha: good }), "zerodha");
    out.notConnected = [nc.s, nc.b.success];
  }
  out.unknown = (await call(mk([], {}), "binance")).s;
} catch (e) { out.error = String(e && e.message || e).slice(0, 300); }
console.log("RESULT " + JSON.stringify(out));
process.exit(0);
`);
    const child = spawnSync(process.execPath, [childFile, P("server", "oiProfile")], { cwd: root, encoding: "utf8", timeout: 30000 });
    try { fs.unlinkSync(childFile); } catch { /* ignore */ }
    const line = (child.stdout || "").split(/\r?\n/).find(l => l.startsWith("RESULT "));
    if (!line) {
        FAIL("could not load the modules" + (child.error ? " (timed out)" : "") + ": " + ((child.stderr || "").split("\n").find(l => /Error|Cannot/.test(l)) || "no output"));
    } else {
        const res = JSON.parse(line.slice(7));
        if (res.error) FAIL("module import failed: " + res.error);
        else {
            const p = res.providers || {};
            for (const b of ["fyers", "zerodha", "indstocks"]) p[b] === "function" ? PASS("provider for " + b + " loads") : FAIL("no provider function for " + b);
            if ("aliceblue" in p) INFO("an aliceblue provider is registered (checked in the next step)"); else INFO("no aliceblue provider registered (AliceBlue charts show \"no OI source\")");
            INFO("installed route mode: " + (res.mode === "fallback" ? "falls back to other connected brokers" : "own broker only"));
            if (res.mode === "fallback") {
                JSON.stringify(res.aliceFallback) === JSON.stringify([200, "zerodha", true]) ? PASS("AliceBlue chart falls back to a connected broker") : FAIL("fallback result was " + JSON.stringify(res.aliceFallback));
                res.aliceOnly && res.aliceOnly[0] === 501 && res.aliceOnly[1] === false ? PASS("AliceBlue-only user gets a clear 501") : FAIL("AliceBlue-only result was " + JSON.stringify(res.aliceOnly));
                res.noFallback && res.noFallback[0] === 501 ? PASS("with fallback off, AliceBlue never uses another broker") : FAIL("no-fallback result was " + JSON.stringify(res.noFallback));
            } else {
                JSON.stringify(res.own) === JSON.stringify([200, "zerodha", false]) ? PASS("a chart is served by its own broker's provider") : FAIL("own-broker result was " + JSON.stringify(res.own));
                res.noProvider && res.noProvider[0] === 501 && res.noProvider[1] === false ? PASS("a broker without a provider gets a clear 501 (never another broker's data)") : FAIL("no-provider result was " + JSON.stringify(res.noProvider));
                res.notConnected && res.notConnected[0] === 424 ? PASS("a broker the user has not connected gets 424") : FAIL("not-connected result was " + JSON.stringify(res.notConnected));
            }
            res.unknown === 400 ? PASS("unknown broker rejected") : FAIL("unknown broker returned " + res.unknown);
        }
    }

    // each registered provider must accept ({ underlying, strikeCount, spot }, scope) - a provider that reads
    // request.query / req.query would reject every request the route sends
    const provText = has(P("server", "oiProfile", "providers.js")) ? rd(P("server", "oiProfile", "providers.js")) : "";
    const active = provText.split(/\r?\n/).filter(l => !/^\s*\/\//.test(l)).join("\n");
    for (const m of active.matchAll(/import\s*\{[^}]*\}\s*from\s*["']\.\/(\w+)\.js["']/g)) {
        if (m[1] === "common") continue;
        const f = P("server", "oiProfile", m[1] + ".js");
        if (!has(f)) { FAIL("providers.js imports ./" + m[1] + ".js but the file is missing"); continue; }
        const body = rd(f).split(/\r?\n/).filter(l => !/^\s*\/\//.test(l)).join("\n");
        /\b(request|req)\.query\b/.test(body)
            ? FAIL(m[1] + ".js reads request.query, but the route passes { underlying, strikeCount, spot } - every call would be rejected")
            : PASS(m[1] + ".js takes the request shape the route sends");
    }

    //--------------------------------------------------
    console.log("\n[5] front end");
    const ts = has(P("src", "indicators", "_catalog", "OIProfileProvider.ts")) ? rd(P("src", "indicators", "_catalog", "OIProfileProvider.ts")) : "";
    /"\/api\/" \+ broker \+ "\/options\/oi-profile/.test(ts) ? PASS("chart calls its own broker's route") : FAIL("OIProfileProvider.ts does not build /api/<broker>/options/oi-profile");
    /&spot=/.test(ts) ? PASS("chart sends its index price (spot)") : FAIL("chart does not send spot");
    /fyers.*(only|not connected yet)/i.test(ts) ? FAIL("provider still contains a Fyers-only restriction") : PASS("no Fyers-only restriction");
    if (has(P("src", "charts", "ChartEngine.tsx"))) {
        /useCatalogIndicators\(chart, candles, chartId, symbol, quickTrade\?\.datasource\)/.test(rd(P("src", "charts", "ChartEngine.tsx")))
            ? PASS("ChartEngine passes the chart's broker to the indicator layer")
            : FAIL("ChartEngine.tsx useCatalogIndicators(...) call does not pass quickTrade?.datasource");
    }
    // is the built bundle newer than the code?
    const tsTime = has(P("src", "indicators", "_catalog", "OIProfileProvider.ts")) ? fs.statSync(P("src", "indicators", "_catalog", "OIProfileProvider.ts")).mtimeMs : 0;
    const assetsDir = P("dist", "assets");
    if (has(assetsDir)) {
        const newest = Math.max(0, ...fs.readdirSync(assetsDir).filter(n => n.endsWith(".js")).map(n => fs.statSync(path.join(assetsDir, n)).mtimeMs));
        newest >= tsTime ? PASS("last build (dist\\) is newer than OIProfileProvider.ts") : FAIL("dist\\ is OLDER than OIProfileProvider.ts - run npm run build");
    } else WARN("no dist\\ folder - run npm run build");

    //--------------------------------------------------
    console.log("\n[6] live server on port " + PORT + " (no login: a protected route must answer 401/403)");
    const https = require("https");
    const targets = [
        { name: "http :" + PORT, lib: http, port: PORT, host: "127.0.0.1" },
        { name: "https :" + PORT, lib: https, port: PORT, host: "127.0.0.1", rejectUnauthorized: false },
        { name: "https :443", lib: https, port: 443, host: "localhost", rejectUnauthorized: false }
    ];
    let chosen = null;
    const once = (t, broker) => new Promise(resolve => {
        const req = t.lib.get({ host: t.host, port: t.port, path: "/api/" + broker + "/options/oi-profile?underlying=NIFTY", timeout: 4000, rejectUnauthorized: t.rejectUnauthorized, servername: "localhost" }, res => {
            let body = ""; res.on("data", d => { if (body.length < 300) body += d; }); res.on("end", () => resolve({ status: res.statusCode, body }));
        });
        req.on("timeout", () => { req.destroy(); resolve({ error: "timeout" }); });
        req.on("error", e => resolve({ error: e.code || e.message }));
    });
    const probe = async broker => {
        for (const t of (chosen ? [chosen] : targets)) {
            const r = await once(t, broker);
            if (!r.error) { if (!chosen) { chosen = t; INFO("server answered on " + t.name); } return r; }
        }
        return { error: "no answer on http/https " + PORT + " or https 443" };
    };
    let anyUp = false;
    for (const broker of ["fyers", "indstocks", "zerodha", "aliceblue"]) {
        const r = await probe(broker);
        if (r.error) { INFO(broker + ": no answer (" + r.error + ")"); continue; }
        anyUp = true;
        if ([401, 403].includes(r.status)) PASS(broker + ": route is live and asks for a login (HTTP " + r.status + ")");
        else if (r.status >= 300 && r.status < 400) PASS(broker + ": route is live and redirects to login (HTTP " + r.status + ")");
        else if (r.status === 404) FAIL(broker + ": HTTP 404 - the running server does not have the route. Restart it (npm run server)");
        else if (r.status === 200) FAIL(broker + ": HTTP 200 without a login - the route is NOT protected");
        else WARN(broker + ": HTTP " + r.status + " " + r.body.replace(/\s+/g, " ").slice(0, 100));
    }
    if (!anyUp) WARN("server not reachable on port " + PORT + " (not running, or another port: add --port <n>). Start it, then run this again.");

    //--------------------------------------------------
    console.log("\n==== " + pass + " passed, " + fail + " failed, " + warn + " warnings ====");
    console.log(fail ? "Paste me the FAIL lines. Do NOT re-run apply-oi-providers.cjs: other changes have been made to these files since." : "Code and wiring look right.");
    console.log("\nStill to check by hand, because it needs your logged-in browser session and live market data:");
    console.log("  1. index chart on each broker -> tick OI Profile -> read the message beside it");
    console.log("  2. hover a bar -> Expiry, Strike, CE/PE OI and change; compare one strike with the broker's own option chain");
    console.log("  3. Volume: tick it and read the note beside it");
    process.exit(fail ? 1 : 0);
})();
