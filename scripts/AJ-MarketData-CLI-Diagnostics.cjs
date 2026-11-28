#!/usr/bin/env node
/**
 * AJ Institutional - read-only CLI diagnostics.
 * Checks: PM2 process, local listener/HTTPS health, scoped broker session
 * presence in SQLite (never decrypts or prints tokens), market WS log events,
 * and per-broker JSONL lifecycle/tick logs.
 *
 * Run from any directory:
 *   node C:\AI-Institutional-Ops\AJ-MarketData-CLI-Diagnostics.cjs --root C:\AI-Institutional
 *
 * Optional:
 *   --email owner@example.com
 *   --tenant TENANT_ID
 */
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const https = require("node:https");
const net = require("node:net");
const { spawnSync } = require("node:child_process");
const { createRequire } = require("node:module");

const args = process.argv.slice(2);
function arg(name, fallback = "") {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
}
const root = path.resolve(arg("--root", process.cwd()));
const wantedEmail = arg("--email", "").trim().toLowerCase();
const wantedTenant = arg("--tenant", "").trim();
const brokers = ["fyers", "indstocks", "aliceblue", "zerodha"];
const upper = Object.fromEntries(brokers.map(x => [x, x.toUpperCase()]));
const now = Date.now();

function line() { console.log("-".repeat(76)); }
function maskEmail(email) {
  const [u, d] = String(email || "").split("@");
  if (!d) return "(unknown)";
  return `${u.slice(0, 1)}***@${d}`;
}
function istDateStamp(date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit"
  }).formatToParts(date);
  const v = t => parts.find(p => p.type === t)?.value;
  return `${v("year")}-${v("month")}-${v("day")}`;
}
function safeRead(file) {
  try { return fs.readFileSync(file, "utf8"); } catch { return ""; }
}
function tailLines(file, max = 5000) {
  const s = safeRead(file);
  return s ? s.split(/\r?\n/).filter(Boolean).slice(-max) : [];
}
function decodeScopeId(value) {
  try {
    const normalized = String(value).replace(/-/g, "+").replace(/_/g, "/");
    const padded = normalized + "=".repeat((4 - normalized.length % 4) % 4);
    const v = JSON.parse(Buffer.from(padded, "base64").toString("utf8"));
    return Array.isArray(v) ? v : null;
  } catch { return null; }
}
function runCommand(command, commandArgs) {
  const r = spawnSync(command, commandArgs, { cwd: root, encoding: "utf8", windowsHide: true });
  return { status: r.status, stdout: r.stdout || "", stderr: r.stderr || "", error: r.error?.message || "" };
}
function tcpCheck(port, timeoutMs = 1200) {
  return new Promise(resolve => {
    const socket = net.createConnection({ host: "127.0.0.1", port });
    const done = value => { socket.destroy(); resolve(value); };
    socket.setTimeout(timeoutMs);
    socket.once("connect", () => done(true));
    socket.once("timeout", () => done(false));
    socket.once("error", () => done(false));
  });
}
function healthCheck() {
  return new Promise(resolve => {
    const req = https.get({
      hostname: "127.0.0.1", port: 3001, path: "/health", method: "GET",
      rejectUnauthorized: false, timeout: 2500, headers: { Host: "localhost:3001" }
    }, res => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", c => body += c);
      res.on("end", () => resolve({ status: res.statusCode, body: body.slice(0, 500) }));
    });
    req.on("timeout", () => req.destroy(new Error("timeout")));
    req.on("error", e => resolve({ error: e.message }));
  });
}

async function main() {
  console.log("AJ INSTITUTIONAL - READ-ONLY CLI DIAGNOSTICS");
  console.log("Project:", root);
  console.log("Checked:", new Date().toISOString());
  console.log("IST date:", istDateStamp());
  line();

  if (!fs.existsSync(path.join(root, "package.json"))) {
    console.error("ERROR: package.json not found. Pass --root C:\\AI-Institutional");
    process.exitCode = 2;
    return;
  }

  console.log("\n[1] PROCESS MANAGER");
  const pm2 = runCommand("cmd.exe", ["/d", "/s", "/c", "pm2 jlist"]);
  let pm2Apps = [];
  try { pm2Apps = JSON.parse(pm2.stdout || "[]"); } catch {}
  if (pm2.error || pm2.status !== 0) {
    console.log("PM2 query:", pm2.error || pm2.stderr.trim() || `exit ${pm2.status}`);
  } else if (!pm2Apps.length) {
    console.log("PM2: NO APPLICATIONS REGISTERED in this PM2_HOME.");
    console.log("This is why 'pm2 restart ai-institutional' returned 'Process not found'.");
    console.log("The ecosystem file defines the app; 'pm2 start ecosystem.config.cjs' is the first-start command.");
  } else {
    for (const app of pm2Apps) {
      console.log(`PM2 ${app.name}: ${app.pm2_env?.status || "unknown"} | pid=${app.pid || 0} | restarts=${app.pm2_env?.restart_time ?? "?"}`);
    }
  }

  console.log("\n[2] LOCAL PORTS + BACKEND HEALTH");
  const listenerQuery = [
    "$ports = @(3001,5173,3000)",
    "Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue | Where-Object { $ports -contains $_.LocalPort } | ForEach-Object {",
    "  $p = Get-CimInstance Win32_Process -Filter (\"ProcessId=$($_.OwningProcess)\") -ErrorAction SilentlyContinue",
    "  [pscustomobject]@{ Port=$_.LocalPort; PID=$_.OwningProcess; Process=$p.Name; CommandLine=($p.CommandLine -replace '[\\r\\n]+',' ') }",
    "} | ConvertTo-Json -Compress"
  ].join("; ");
  const listenerResult = runCommand("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", listenerQuery]);
  let listeners = [];
  try {
    const parsed = JSON.parse(listenerResult.stdout || "[]");
    listeners = Array.isArray(parsed) ? parsed : (parsed ? [parsed] : []);
  } catch {}
  if (listeners.length) {
    for (const item of listeners) console.log(`Port ${item.Port}: PID=${item.PID} process=${item.Process || "?"} command=${String(item.CommandLine || "").slice(0, 180)}`);
  } else {
    console.log("No listeners found on ports 3001, 5173, or 3000 (or listener query unavailable).");
  }
  for (const port of [3001, 5173, 3000]) {
    console.log(`127.0.0.1:${port}: ${(await tcpCheck(port)) ? "LISTENING" : "not listening"}`);
  }
  const health = await healthCheck();
  if (health.status === 200) console.log("Backend /health: HTTP 200", health.body);
  else console.log("Backend /health:", health.status ? `HTTP ${health.status}` : `UNAVAILABLE (${health.error || "no response"})`);

  console.log("\n[3] AUTH DB + BROKER SESSION SCOPE (NO TOKEN DECRYPTION)");
  const dbPath = path.join(root, "server", "uiauth", "data", "aj-auth.sqlite");
  if (!fs.existsSync(dbPath)) {
    console.log("Auth DB not found:", dbPath);
  } else {
    try {
      const require = createRequire(path.join(root, "package.json"));
      const Database = require("better-sqlite3");
      const db = new Database(dbPath, { readonly: true, fileMustExist: true });
      const tables = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(x => x.name));
      if (!tables.has("aj_users") || !tables.has("aj_platform_roles") || !tables.has("aj_user_settings")) {
        console.log("Auth DB schema incomplete; found tables:", [...tables].filter(x => x.startsWith("aj_")).join(", "));
      } else {
        let users = db.prepare(`
          SELECT u.id, u.email, u.role, pr.role AS platform_role,
                 (SELECT COUNT(*) FROM aj_sessions s WHERE s.user_id=u.id AND s.expires_at>?) AS active_app_sessions
          FROM aj_users u
          LEFT JOIN aj_platform_roles pr ON pr.user_id=u.id
          WHERE lower(coalesce(pr.role,'')) IN ('primary_admin','secondary_admin')
          ORDER BY CASE lower(coalesce(pr.role,'')) WHEN 'primary_admin' THEN 0 ELSE 1 END, u.created_at
        `).all(now);
        if (wantedEmail) users = users.filter(u => String(u.email).toLowerCase() === wantedEmail);
        if (!users.length) {
          console.log(wantedEmail ? `No platform-admin account matched ${maskEmail(wantedEmail)}.` : "No primary/secondary platform-admin account found.");
        }
        const rows = db.prepare(`
          SELECT scope_type, scope_id, setting_group, setting_key, updated_at
          FROM aj_user_settings
          WHERE setting_group LIKE 'broker-session:%' AND setting_key='session_json'
        `).all();
        for (const u of users) {
          const userScopes = rows.map(r => ({ ...r, parts: decodeScopeId(r.scope_id) }))
            .filter(r => r.scope_type === "broker_session" && r.parts && r.parts[1] === u.id);
          const defaultTenant = wantedTenant || "platform";
          console.log(`Account: ${maskEmail(u.email)} | role=${u.platform_role} | active AJ sessions=${u.active_app_sessions}`);
          console.log(`  Default credential/session scope: tenant=${defaultTenant}, account=primary`);
          for (const broker of brokers) {
            const matching = userScopes.filter(r =>
              r.parts[0] === defaultTenant && r.parts[2] === "primary" &&
              r.setting_group === `broker-session:${broker}`
            ).sort((a,b) => String(b.updated_at).localeCompare(String(a.updated_at)))[0];
            console.log(`  ${upper[broker]} scoped session: ${matching ? `PRESENT (saved ${matching.updated_at})` : "MISSING"}`);
          }
        }
      }
      db.close();
    } catch (e) {
      console.log("DB inspection failed:", e.message);
      console.log("No DB values or credentials were printed.");
    }
  }

  console.log("\n[4] APPLICATION MARKET WEBSOCKET EVENTS");
  const backendLog = path.join(root, ".logs", "backend.log");
  const backendLines = tailLines(backendLog, 10000);
  const wsPatterns = [
    "MARKET_WS_CONNECT_ATTEMPT", "MARKET_WS_AUTH_ACCEPTED",
    "MARKET_WS_AUTH_REJECTED", "MARKET_WS_SUBSCRIBE_REQUEST",
    "MARKET_WS_SUBSCRIBE_SUCCESS", "BROKER_FIRST_TICK"
  ];
  for (const p of wsPatterns) {
    const hits = backendLines.filter(l => l.includes(p));
    console.log(`${p}: ${hits.length} recent log line(s)`);
    if (hits.length) console.log("  latest:", hits[hits.length - 1].slice(0, 350));
  }

  console.log("\n[5] PROVIDER LIFECYCLE + TICK LOGS");
  const today = istDateStamp();
  for (const broker of brokers) {
    const file = path.join(root, ".logs", `AJ_MarketData_${upper[broker]}_${today}.jsonl`);
    if (!fs.existsSync(file)) {
      console.log(`${upper[broker]}: NO DAILY JSONL FILE (${file})`);
      continue;
    }
    const records = tailLines(file, 20000).map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
    const events = records.filter(r => r.type === "event");
    const count = event => events.filter(r => r.event === event).length;
    const last = events[events.length - 1];
    const tickEvents = events.filter(r => ["first_tick", "health_summary"].includes(r.event));
    console.log(`${upper[broker]}: ${events.length} event(s); modified=${fs.statSync(file).mtime.toISOString()}`);
    console.log(`  connection_started=${count("connection_started")} connected=${count("connected")} disconnected=${count("disconnected")} subscribe=${count("subscribe")} unsubscribe=${count("unsubscribe")}`);
    console.log(`  first_tick=${count("first_tick")} health_summary=${count("health_summary")} socket_error=${count("socket_error")} handshake_rejected=${count("handshake_rejected")}`);
    if (tickEvents.length) console.log("  latest tick/summary:", JSON.stringify(tickEvents[tickEvents.length - 1]));
    if (last) console.log("  latest event:", `${last.timestamp} ${last.event}`);
    else console.log("  No provider lifecycle events recorded.");
  }

  console.log("\n[6] DAILY MASTER-REFRESH EVIDENCE");
  const masterPatterns = /DAILY IST SCHEDULER|SYMBOL MASTER|CONTRACT MASTER|instrument master|MASTER CONTRACT|INDSTOCKS.*MASTER|FYERS.*MASTER|ALICEBLUE.*MASTER|ZERODHA.*MASTER/i;
  const masterHits = backendLines.filter(l => masterPatterns.test(l)).slice(-30);
  if (!masterHits.length) console.log("No master-refresh lines found in the last 10,000 backend.log lines.");
  else for (const l of masterHits) console.log(l.slice(0, 500));

  console.log("\nINTERPRETATION");
  console.log("- A scoped session PRESENT means encrypted session data exists; it does NOT prove a live broker socket.");
  console.log("- feed state 'streaming' requires a tick within 30 seconds; the JSONL first_tick/health_summary records are stronger evidence.");
  console.log("- no provider JSONL file means this process has not written a lifecycle/tick event for that provider today.");
  console.log("- this script never prints cookies, access tokens, refresh tokens, API secrets, or decrypted session payloads.");
  line();
}
main().catch(e => { console.error("Diagnostic failed:", e.stack || e); process.exitCode = 1; });
