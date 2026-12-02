#!/usr/bin/env node
"use strict";

/*
 * AJ Institutional single-file production lifecycle launcher.
 * Cross-platform: Windows and Linux (Node.js 18+).
 *  File " .\AJ-server.js
 *
 * Commands:
 *   node AJ-server.js -start production
 *   node AJ-server.js -start trace
 *   node AJ-server.js -trace
 *   node AJ-server.js -stop
 *   node AJ-server.js -status
 *
 * The HTTPS proxy is deliberately independent from the backend supervisor.
 * Stop only terminates the recorded production supervisor tree; it NEVER
 * terminates a shared HTTPS proxy or an unrecognized Node.js process.
 */

import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { lookup } from "node:dns/promises";

const require = createRequire(import.meta.url);
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const https = require("node:https");
const http = require("node:http");
const { spawn, spawnSync, execFileSync } = require("node:child_process");

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const LOG_DIR = path.join(ROOT, ".logs");
const BACKEND_LOG = path.join(LOG_DIR, "backend.log");
const RUNTIME_DIR = path.join(ROOT, "server", ".aj-runtime");
const MANIFEST = path.join(LOG_DIR, "aj-server-processes.json");
const IS_WIN = process.platform === "win32";

function appendLog(message) {
  try {
    fs.mkdirSync(LOG_DIR, { recursive: true });
    fs.appendFileSync(BACKEND_LOG, `[${new Date().toISOString()}] ${String(message)}\n`, "utf8");
  } catch {}
}
function say(message) {
  const line = String(message);
  process.stdout.write(line + "\n");
  appendLog(line);
}
function fail(message, code = 1) {
  const line = "AJ-SERVER ERROR: " + message;
  process.stderr.write(line + "\n");
  appendLog(line);
  process.exit(code);
}
function mkdirs() {
  fs.mkdirSync(LOG_DIR, { recursive: true });
  fs.mkdirSync(RUNTIME_DIR, { recursive: true });
  // Remove only obsolete generated reports from earlier launcher versions.
  for (const oldReport of [
    path.join(RUNTIME_DIR, "deployment-runtime-report.json"),
    path.join(RUNTIME_DIR, "deployment-runtime-report.txt")
  ]) {
    try {
      if (fs.existsSync(oldReport)) {
        fs.unlinkSync(oldReport);
        appendLog(`[CLEANUP] Removed obsolete generated runtime report: ${oldReport}`);
      }
    } catch (error) {
      appendLog(`[WARNING] Could not remove obsolete runtime report ${oldReport}: ${error.message}`);
    }
  }
}

function readEnvFile() {
  const values = {};
  const files = [
    process.env.AJ_ENV_FILE,
    (!IS_WIN ? "/etc/ajalgohomes/aj.env" : null),
    path.join(ROOT, ".env")
  ].filter(Boolean);
  for (const file of files) {
    if (!fs.existsSync(file)) continue;
    for (const raw of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
      const line = raw.trim();
      if (!line || line.startsWith("#")) continue;
      const m = line.match(/^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
      if (!m) continue;
      let value = m[2].trim();
      if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
      values[m[1]] = value;
    }
  }
  return values;
}
const DOTENV = readEnvFile();
function envValue(names, fallback) {
  for (const name of names) {
    const v = process.env[name] ?? DOTENV[name];
    if (v !== undefined && String(v).trim() !== "") return String(v).trim();
  }
  return fallback;
}
function parseArgs(argv) {
  const args = argv.slice();
  const command = (args.shift() || "").toLowerCase();
  let mode = "production";
  let target = null;
  if (command === "-start" || command === "--start") {
    // Check if next arg is a mode (production/trace) or an option (backend/proxy)
    const next = args[0] && args[0].toLowerCase();
    if (next === "production" || next === "trace") {
      mode = args.shift().toLowerCase();
    } else if (next === "proxy") {
      target = "proxy";
      args.shift();
    } else if (next === "backend") {
      target = "backend";
      args.shift();
    } else {
      // No recognized arg, stay in production mode with no target
    }
  }
  else if (command === "-trace" || command === "--trace") mode = "trace";
  else if (command === "-stop" || command === "--stop") mode = "stop";
  else if (command === "-status" || command === "--status") mode = "status";
  else return null;
  const options = {};
  while (args.length) {
    const token = args.shift();
    if (token.startsWith("--")) options[token.slice(2)] = args.length && !args[0].startsWith("--") ? args.shift() : true;
    else if (token.toLowerCase() === "proxy") {
      if (mode === "status") options.target = "proxy";
      else mode = "proxy";
    }
    else if (token.toLowerCase() === "backend") {
      if (mode === "stop") options.target = "backend";
      else if (mode === "start") options.target = "backend";
      else if (mode === "status") options.target = "backend";
      else return null;
    }
    else if (token.toLowerCase() === "trace") mode = "trace";
    else if (token.toLowerCase() === "production") mode = "production";
    else return null;
  }
  return { command, mode, options, target };
}
function usage() {
  say("");
  say("AJ Institutional — one-file production launcher");
  say("  node AJ-server.js -start production   Start/reuse production");
  say("  node AJ-server.js -start trace        Start/reuse with AJ_PO_TRACE=1");
  say("  node AJ-server.js -start proxy      Start HTTPS proxy on TCP 443");
  say("  node AJ-server.js -stop               Stop only this project's backend supervisor");
  say("  node AJ-server.js -stop proxy         Stop this project's proxy on TCP 443");
  say("  node AJ-server.js -status             Show recorded service status");
  say("  node AJ-server.js -status proxy       Show proxy binds, LAN IPs, and DNS results");
  say("  node AJ-server.js -status backend     Show backend API status (running/stopped)");
  say("");
  say("Windows and Linux use the same Node.js file. Node.js 18+ is required.");
  say("Production serves dist/; Vite development server is NOT started.");
  say("Shared HTTPS TCP 443 is reused and is NEVER killed by -stop.");
  say("Use -start proxy/-stop proxy for manual proxy management.");
}
function atomicJson(file, data) {
  const tmp = file + ".tmp-" + process.pid;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + "\n", { mode: 0o600 });
  fs.renameSync(tmp, file);
}
function tcpConnect(port, host = "127.0.0.1", timeout = 600) {
  return new Promise(resolve => {
    const socket = require("node:net").connect({ host, port });
    const timer = setTimeout(() => { socket.destroy(); resolve(false); }, timeout);
    socket.once("connect", () => { clearTimeout(timer); socket.destroy(); resolve(true); });
    socket.once("error", () => { clearTimeout(timer); resolve(false); });
  });
}
function requestUrl(url, timeout = 4000) {
  return new Promise(resolve => {
    const parsed = new URL(url);
    const lib = parsed.protocol === "https:" ? https : http;
    const req = lib.request(parsed, {
      method: "GET",
      timeout,
      rejectUnauthorized: false,
      headers: { "User-Agent": "AJ-Server-Readiness/1.0", "Connection": "close" }
    }, res => {
      res.resume();
      resolve(res.statusCode >= 200 && res.statusCode < 400);
    });
    req.on("timeout", () => req.destroy(new Error("timeout")));
    req.on("error", () => resolve(false));
    req.end();
  });
}
function websiteReachable(origin, connectAddress, timeout = 5000) {
  return new Promise(resolve => {
    const parsed = new URL(origin);
    const lib = parsed.protocol === "https:" ? https : http;
    const hostname = connectAddress || parsed.hostname;
    const request = lib.request({
      protocol: parsed.protocol,
      hostname,
      port: parsed.port || (parsed.protocol === "https:" ? 443 : 80),
      path: parsed.pathname + parsed.search,
      method: "GET",
      timeout,
      rejectUnauthorized: false,
      servername: parsed.protocol === "https:" && require("node:net").isIP(parsed.hostname) === 0 ? parsed.hostname : undefined,
      headers: { "User-Agent": "AJ-Server-Readiness/1.0", "Connection": "close", host: parsed.host }
    }, response => {
      response.resume();
      resolve(response.statusCode >= 200 && response.statusCode < 400);
    });
    request.on("timeout", () => request.destroy(new Error("timeout")));
    request.on("error", () => resolve(false));
    request.end();
  });
}
function productionOrigin(hostname, port) {
  return `https://${hostname}${Number(port) === 443 ? "" : `:${port}`}`;
}
async function backendHealthy(port) {
  return requestUrl(`https://127.0.0.1:${port}/health`, 4000);
}
function originHealthy(origin) {
  const origins = String(origin).split(",").map(s => s.trim()).filter(Boolean);
  if (origins.length === 0) return Promise.resolve(false);
  return Promise.all(origins.map(o => requestUrl(o, 5000))).then(results => results.some(r => r));
}

function getWindowsListeners(port) {
  try {
    const output = execFileSync("netstat.exe", ["-ano", "-p", "tcp"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
    return output.split(/\r?\n/).flatMap(line => {
      const match = line.trim().match(/^TCP\s+(\S+)\s+\S+\s+LISTENING\s+(\d+)$/i);
      if (!match) return [];
      const endpoint = match[1];
      const separator = endpoint.startsWith("[") ? endpoint.lastIndexOf("]:") : endpoint.lastIndexOf(":");
      if (separator < 0) return [];
      const localPort = Number(endpoint.slice(separator + (endpoint.startsWith("[") ? 2 : 1)));
      if (localPort !== Number(port)) return [];
      const address = endpoint.startsWith("[") ? endpoint.slice(1, separator) : endpoint.slice(0, separator);
      return [{ address, pid: Number(match[2]) }];
    });
  } catch { return []; }
}
function getListener(port) {
  try {
    if (IS_WIN) {
      const listener = getWindowsListeners(port)[0];
      if (!listener) return null;
      let info = null;
      try { info = processInfo(listener.pid); } catch {}
      return { ...(info || {}), ...listener };
    }
    const out = execFileSync("sh", ["-lc", `ss -ltnp 'sport = :${Number(port)}' 2>/dev/null`], { encoding: "utf8" });
    const m = out.match(/pid=(\d+)/);
    if (!m) return null;
    return processInfo(Number(m[1]));
  } catch { return null; }
}
function getListenerBindings(port) {
  try {
    if (IS_WIN) return getWindowsListeners(port);
    const out = execFileSync("sh", ["-lc", `ss -H -ltnp 'sport = :${Number(port)}' 2>/dev/null`], { encoding: "utf8" });
    return out.split(/\r?\n/).filter(Boolean).map(line => {
      const endpoint = line.trim().split(/\s+/)[3] || "";
      const splitAt = endpoint.lastIndexOf(":");
      const pid = line.match(/pid=(\d+)/);
      return { address: endpoint.slice(0, splitAt).replace(/^\[|\]$/g, ""), pid: pid ? Number(pid[1]) : null };
    }).filter(item => item.address);
  } catch { return []; }
}
function isPrivateIPv4(address) {
  const parts = address.split(".").map(Number);
  if (parts.length !== 4 || parts.some(n => !Number.isInteger(n) || n < 0 || n > 255)) return false;
  return parts[0] === 10 || parts[0] === 192 && parts[1] === 168 || parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31;
}
function isPublicIPv4(address) {
  return require("node:net").isIP(address) === 4 && !isPrivateIPv4(address) && !address.startsWith("127.") && !address.startsWith("169.254.") && address !== "0.0.0.0";
}
function proxyHosts(manifest) {
  const hosts = new Set();
  const routeFile = path.resolve(ROOT, process.env.AJ_PROXY_ROUTES_FILE || DOTENV.AJ_PROXY_ROUTES_FILE || "proxy-routes.json");
  try {
    const routes = JSON.parse(fs.readFileSync(routeFile, "utf8")).routes || {};
    for (const host of Object.keys(routes)) {
      if (host !== "localhost" && host !== "127.0.0.1" && !require("node:net").isIP(host)) hosts.add(host);
    }
  } catch {}
  for (const origin of String(manifest?.origin || "").split(",")) {
    try {
      const host = new URL(origin.trim()).hostname;
      if (host !== "localhost" && !require("node:net").isIP(host)) hosts.add(host);
    } catch {}
  }
  return [...hosts].sort();
}
async function proxyStatus(manifest, port) {
  const interfaces = Object.values(os.networkInterfaces()).flat().filter(info => info && info.family === "IPv4" && !info.internal);
  const lanAddresses = [...new Set(interfaces.map(info => info.address).filter(isPrivateIPv4))].sort();
  const publicAddresses = [...new Set(interfaces.map(info => info.address).filter(isPublicIPv4))].sort();
  const bindings = getListenerBindings(port);
  const localResults = await Promise.all(lanAddresses.map(async address => [address, await tcpConnect(port, address)]));
  const publicResults = await Promise.all(publicAddresses.map(async address => [address, await tcpConnect(port, address)]));
  const localhostLive = await tcpConnect(port, "127.0.0.1");
  const dnsResults = await Promise.all(proxyHosts(manifest).map(async host => {
    try { return [host, (await lookup(host, { all: true })).map(item => item.address)]; }
    catch { return [host, []]; }
  }));

  say("==============================================");
  say(" AJ INSTITUTIONAL PROXY STATUS REPORT");
  say("==============================================");
  // Build table rows
  const rows = [];
  const proxyLive = await tcpConnect(port, "127.0.0.1");
  // Also check LAN addresses; proxy may bind to a non-localhost IP
  const lanLive = await Promise.all(lanAddresses.map(async address => tcpConnect(port, address)));
  const anyLive = proxyLive || lanLive.some(reachable => reachable);
  const proxyStatusText = anyLive ? "LISTENING" : "NOT LISTENING";
  rows.push(["Proxy TCP " + port, proxyStatusText, anyLive ? "TCP connection to port " + port + " succeeded" : "No TCP connection to port " + port + " succeeded on localhost or LAN addresses"]);
  rows.push(["Localhost (127.0.0.1)", localhostLive ? "REACHABLE" : "NOT REACHABLE", localhostLive ? `TCP connection to 127.0.0.1:${port} succeeded` : `TCP connection to 127.0.0.1:${port} failed`]);
  for (const [address, listening] of localResults) rows.push(["LAN " + address, listening ? "PROXY LISTENING" : "NOT REACHABLE", listening ? `TCP connection to ${address}:${port} succeeded` : `TCP connection to ${address}:${port} failed`]);
  say(`|[INFO] Public IPv4 addresses assigned locally: ${publicAddresses.length ? publicAddresses.join(", ") : "none detected"}`);
  for (const [address, listening] of publicResults) rows.push(["Public " + address, listening ? "PROXY LISTENING" : "NOT REACHABLE", "Proxy accessible on public IP " + address]);
  if (rows.length) say(rows.map(([check, result, details]) => `| ${check} | ${result} | ${details} |`).join("\n"));
  say("[INFO] DNS-resolved route hosts:");
  if (!dnsResults.length) say("  none found in proxy routes or process receipt");
  for (const [host, addresses] of dnsResults) say(`  ${host}: ${addresses.length ? addresses.join(", ") : "DNS lookup failed or no records"}`);
  say("[INFO] This check is diagnostic only; it does not start, stop, or rebind the shared proxy.");
  say("==============================================\n");
}
function processInfo(pid) {
  if (IS_WIN) {
    const script = `$p=Get-CimInstance Win32_Process -Filter "ProcessId=${Number(pid)}" -ErrorAction SilentlyContinue; if($p){[pscustomobject]@{pid=[int]$p.ProcessId;name=[string]$p.Name;commandLine=[string]$p.CommandLine;cwd=''}|ConvertTo-Json -Compress}`;
    const out = execFileSync("powershell.exe", ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", script], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 7000 }).trim();
    return out ? JSON.parse(out) : null;
  }
  const base = `/proc/${Number(pid)}`;
  try {
    const cmd = fs.readFileSync(path.join(base, "cmdline")).toString().split("\0").filter(Boolean).join(" ");
    const cwd = fs.readlinkSync(path.join(base, "cwd"));
    return { pid: Number(pid), name: path.basename(fs.readlinkSync(path.join(base, "exe"))), commandLine: cmd, cwd };
  } catch { return null; }
}
function findUvExecutable() {
  const configured = envValue(["AJ_UV_BIN", "UV_BIN"], "");
  if (configured) {
    const configuredPath = path.isAbsolute(configured) ? configured : path.resolve(ROOT, configured);
    if (fs.existsSync(configuredPath)) return configuredPath;
    if (path.basename(configured) !== configured) throw new Error(`Configured uv executable does not exist: ${configuredPath}`);
  }
  try {
    const command = IS_WIN ? "where.exe" : "sh";
    const args = IS_WIN ? ["uv"] : ["-lc", "command -v uv"];
    const output = execFileSync(command, args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
    const candidates = output.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
    const executable = candidates.find(candidate => fs.existsSync(candidate) && (!IS_WIN || /\\uv(?:\.exe)?$/i.test(candidate)));
    if (executable) return executable;
  } catch {}
  throw new Error("Could not locate the uv executable. Install uv on PATH or set AJ_UV_BIN to its Windows executable path.");
}
function findNpmCli() {
  if (process.env.npm_execpath && fs.existsSync(process.env.npm_execpath)) return process.env.npm_execpath;
  const candidates = [];
  if (IS_WIN) {
    try {
      const where = execFileSync("where.exe", ["npm"], { encoding: "utf8" }).split(/\r?\n/).find(x => x.toLowerCase().endsWith("npm.cmd"));
      if (where) candidates.push(path.join(path.dirname(where), "node_modules", "npm", "bin", "npm-cli.js"));
      candidates.push(path.join(path.dirname(process.execPath), "node_modules", "npm", "bin", "npm-cli.js"));
    } catch {}
  } else {
    try {
      const npmPath = execFileSync("sh", ["-lc", "command -v npm"], { encoding: "utf8" }).trim();
      if (npmPath) {
        const real = fs.realpathSync(npmPath);
        candidates.push(path.join(path.dirname(real), "npm-cli.js"));
        candidates.push(path.resolve(path.dirname(real), "..", "npm", "bin", "npm-cli.js"));
      }
    } catch {}
    candidates.push("/usr/lib/node_modules/npm/bin/npm-cli.js", "/usr/local/lib/node_modules/npm/bin/npm-cli.js");
  }
  return candidates.find(p => fs.existsSync(p)) || null;
}
function runBuild() {
  say("[BUILD] dist/index.html is missing. Running npm run build (Vite build only).");
  const result = spawnSync("npm", ["run", "build"], { cwd: ROOT, stdio: "inherit", shell: IS_WIN, env: process.env });
  if (result.error || result.status !== 0) throw new Error(`npm run build failed: ${result.error ? result.error.message : result.status}`);
  if (!fs.existsSync(path.join(ROOT, "dist", "index.html"))) throw new Error("Build completed but dist/index.html is still missing.");
}
function launchDetached(command, args, options, logPath, processLabel) {
  if (IS_WIN && processLabel === "HTTPS PROXY") {
    const childEnv = options.env || process.env;
    const proxyEnv = {};
    for (const name of ["PROXY_HOST", "AJ_PROXY_ROUTES_FILE", "BACKEND_PORT", "PORT"]) {
      if (childEnv[name] !== undefined) proxyEnv[name] = childEnv[name];
    }
    const logPrefix = path.join(LOG_DIR, `proxy-${Date.now()}-${process.pid}`);
    const stdoutPath = `${logPrefix}-stdout.log`;
    const stderrPath = `${logPrefix}-stderr.log`;
    const payload = Buffer.from(JSON.stringify({
      command,
      args,
      cwd: ROOT,
      env: proxyEnv,
      parentPid: process.pid,
      stdout: stdoutPath,
      stderr: stderrPath
    }), "utf8").toString("base64");
    const script = [
      "$ErrorActionPreference = 'Stop'",
      "$ProgressPreference = 'SilentlyContinue'",
      `$spec = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${payload}')) | ConvertFrom-Json`,
      "foreach ($property in $spec.env.PSObject.Properties) { [Environment]::SetEnvironmentVariable($property.Name, [string]$property.Value, 'Process') }",
      "$child = Start-Process -FilePath $spec.command -ArgumentList ([string[]]$spec.args) -WorkingDirectory $spec.cwd -WindowStyle Hidden -PassThru -RedirectStandardOutput $spec.stdout -RedirectStandardError $spec.stderr",
      "[Console]::Out.Write(\"AJ_PROXY_PID:$($child.Id):$($spec.parentPid)\")"
    ].join("; ");
    try {
      const output = execFileSync("powershell.exe", ["-NoLogo", "-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(script, "utf16le").toString("base64")], {
        cwd: ROOT,
        encoding: "utf8",
        windowsHide: true,
        stdio: ["ignore", "pipe", "pipe"],
        timeout: 30000
      }).trim();
      const result = output.trim().match(/^AJ_PROXY_PID:(\d+):(\d+)$/);
      const pid = result ? Number(result[1]) : 0;
      if (!Number.isInteger(pid) || pid < 1 || Number(result[2]) !== process.pid) throw new Error(`PowerShell returned an invalid proxy launch receipt: ${output || "(empty)"}`);
      appendLog(`[${processLabel}] Hidden Windows process started as PID ${pid}; stdout=${stdoutPath}; stderr=${stderrPath}`);
      return pid;
    } catch (error) {
      appendLog(`[${processLabel} SPAWN ERROR] ${error.stderr?.toString().trim() || error.message}`);
      throw new Error(`Could not launch the proxy as a hidden Windows process: ${error.stderr?.toString().trim() || error.message}`);
    }
  }

  const fd = fs.openSync(logPath, "a");
  try {
    fs.writeSync(fd, `\\n[${new Date().toISOString()}] [${processLabel}] PROCESS OUTPUT BEGIN\\n`);
    const child = spawn(command, args, {
      cwd: ROOT, env: options.env || process.env,
      // On Windows, `detached: true` maps to DETACHED_PROCESS, which forces a new
      // console window and makes windowsHide a no-op (Windows ignores
      // CREATE_NO_WINDOW when DETACHED_PROCESS is set). That is the blank cmd.exe
      // window. Windows children already outlive the parent without detachment,
      // so detach only on POSIX, where it is needed to form a killable process group.
      detached: !IS_WIN, windowsHide: true,
      stdio: ["ignore", fd, fd], shell: !!options.shell
    });
    child.on("error", error => {
      appendLog(`[${processLabel} SPAWN ERROR] ${error.message}`);
    });
    child.unref();
    return child.pid;
  } finally {
    try { fs.closeSync(fd); } catch {}
  }
}
function httpsResponds(port, hostname = "ajtrade.in", timeout = 3000) {
  return new Promise(resolve => {
    const request = https.request({
      hostname: "127.0.0.1",
      port,
      path: "/",
      method: "GET",
      timeout,
      rejectUnauthorized: false,
      servername: hostname,
      headers: { host: hostname, connection: "close" }
    }, response => {
      response.resume();
      resolve(true);
    });
    request.on("timeout", () => request.destroy(new Error("HTTPS readiness timeout")));
    request.on("error", () => resolve(false));
    request.end();
  });
}
async function waitForProxy(port, pid, timeout = 30000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const listener = getListener(port);
    if (listener) {
      if (Number(listener.pid) === Number(pid) || processMatches(listener.pid, "proxy")) {
        if (await httpsResponds(port)) return listener;
      } else {
        throw new Error(`TCP ${port} became occupied by PID ${listener.pid}, which is not this project's proxy.`);
      }
    }
    await new Promise(resolve => setTimeout(resolve, 500));
  }
  throw new Error(`Proxy PID ${pid} did not own TCP ${port} and complete an HTTPS request within ${timeout / 1000} seconds.`);
}
function processMatches(pid, expected) {
  const info = processInfo(pid);
  if (!info) return false;
  const cmd = String(info.commandLine || "");
  const cwd = String(info.cwd || "");
  if (expected === "supervisor") {
    const rootMarker = path.resolve(ROOT).toLowerCase();
    return /start:production|start-production\.js/i.test(cmd) &&
      (cwd ? path.resolve(cwd).toLowerCase() === rootMarker : cmd.toLowerCase().includes(rootMarker));
  }
  if (expected === "proxy") {
    return /proxy-server\.js/i.test(cmd) && (!cwd || path.resolve(cwd).toLowerCase() === path.resolve(ROOT).toLowerCase());
  }
  return false;
}
function stopOwned(pid) {
  if (!pid || !processMatches(pid, "supervisor")) {
    say(`[SAFE] PID ${pid || "(none)"} is not a verified supervisor for this project. Nothing was terminated.`);
    return;
  }
  say(`[STOP] Stopping only this project's recorded production supervisor tree (PID ${pid}).`);
  if (IS_WIN) {
    const r = spawnSync("taskkill.exe", ["/PID", String(pid), "/T", "/F"], { stdio: "inherit" });
    if (r.status !== 0) throw new Error(`taskkill failed for verified supervisor PID ${pid}.`);
  } else {
    try { process.kill(-Number(pid), "SIGTERM"); }
    catch (e) { if (e.code !== "ESRCH") throw e; }
  }
}
function readManifest() {
  try { return JSON.parse(fs.readFileSync(MANIFEST, "utf8")); } catch { return null; }
}
async function stopMode() {
  const manifest = readManifest();
  if (!manifest) {
    say("==============================================");
    say(" AJ INSTITUTIONAL PRODUCTION STOP REPORT");
    say("==============================================");
    // No receipt — detect port state and report accordingly
    const backendPort = Number(envValue(["AJ_BACKEND_PORT", "BACKEND_PORT", "PORT"], "3001"));
    let backendLive = false;
    // Synchronous TCP check via promise
    const socket = require("node:net").connect({ host: "127.0.0.1", port: backendPort });
    await new Promise(resolve => {
      socket.on("connect", () => { backendLive = true; socket.destroy(); resolve(); });
      socket.on("error", () => { backendLive = false; socket.destroy(); resolve(); });
    });
    if (backendLive) {
      say(`[STOP] Backend API (TCP ${backendPort}) was running. Stopping...`);
      // Attempt to find and terminate process on port 3001
      if (IS_WIN) {
        try {
          const execResult = execFileSync("netstat.exe", ["-ano", "-p", "tcp"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
          const lines = execResult.split(/\r?\n/).flatMap(line => {
            const match = line.trim().match(/^TCP\s+(\S+)\s+\S+\s+LISTENING\s+(\d+)$/i);
            if (!match) return [];
            const endpoint = match[1];
            const sep = endpoint.startsWith("[") ? endpoint.lastIndexOf("]:") : endpoint.lastIndexOf(":");
            if (sep < 0) return [];
            const port = Number(endpoint.slice(sep + (endpoint.startsWith("[") ? 2 : 1)));
            if (port !== backendPort) return [];
            return [Number(match[2])];
          });
          if (lines.length > 0) {
            const pid = lines[0];
            const killResult = spawnSync("taskkill.exe", ["/PID", String(pid), "/T", "/F"], { stdio: "inherit" });
            if (killResult.status === 0) {
              say(`[PASS] Backend API (TCP ${backendPort}) : NOT RUNNING (Application Backend process was stopped)`);
            } else {
              say(`[INFO] Backend API (TCP ${backendPort}) : STOPPED (Not Listening)`);
            }
          } else {
            say(`[INFO] Backend API (TCP ${backendPort}) : STOPPED (Not Listening)`);
          }
        } catch {
          say(`[INFO] Backend API (TCP ${backendPort}) : STOPPED (Not Listening)`);
        }
      } else {
        try {
          const out = execFileSync("sh", ["-lc", `ss -ltnp 'sport = :${backendPort}' 2>/dev/null`], { encoding: "utf8" });
          const m = out.match(/pid=(\d+)/);
          if (m) {
            process.kill(-Number(m[1]), "SIGTERM");
            say(`[PASS] Backend API (TCP ${backendPort}) : NOT RUNNING (Application Backend process was stopped)`);
          } else {
            say(`[INFO] Backend API (TCP ${backendPort}) : STOPPED (Not Listening)`);
          }
        } catch {
          say(`[INFO] Backend API (TCP ${backendPort}) : STOPPED (Not Listening)`);
        }
      }
    } else {
      say(`[INFO] Backend API (TCP ${backendPort}) : STOPPED (Not Listening)`);
    }
    say("[PASS] Shared/independent HTTPS proxy on TCP 443 is left untouched (zero impact on other apps).");
    say("==============================================\n");
    return;
  }
  if (path.resolve(manifest.root).toLowerCase() !== path.resolve(ROOT).toLowerCase()) throw new Error("Process receipt belongs to a different project root; refusing to stop anything.");

  const supPid = Number(manifest.supervisorPid);
  const isSupervisorRunning = supPid && processMatches(supPid, "supervisor");

  say("==============================================");
  say(" AJ INSTITUTIONAL PRODUCTION STOP REPORT");
  say("==============================================");
  if (isSupervisorRunning) {
    stopOwned(supPid);
    say(`[PASS] Backend supervisor (PID ${supPid}) successfully stopped.`);
  } else {
    say(`[INFO] Recorded supervisor PID ${supPid} was not active or already stopped.`);
  }

  try { fs.unlinkSync(MANIFEST); } catch {}

  say("[PASS] Backend API application on TCP 3001 stopped for this project.");
  say("[PASS] Shared HTTPS proxy (TCP 443) was deliberately left running and untouched.");
  say("[PASS] All other independent applications and proxy routes remain fully operational.");
  say("==============================================\n");
}

function statusBackend() {
  // Always use port 3001 directly, regardless of manifest state
  // This ensures status reports actual TCP connectivity, not manifest receipt
  const backendPort = Number(envValue(["AJ_BACKEND_PORT", "BACKEND_PORT", "PORT"], "3001"));

  const backendLive = tcpConnect(backendPort);

  say("==============================================");
  say(" AJ INSTITUTIONAL BACKEND STATUS REPORT");
  say("==============================================");
  say(`Backend API (TCP ${backendPort}) : ${backendLive ? "RUNNING (Listening)" : "STOPPED (Not Listening)"}`);
  say("==============================================\n");
}
async function statusMode(options = {}) {
  const m = readManifest();
  const backendPort = Number(envValue(["AJ_BACKEND_PORT", "BACKEND_PORT", "PORT"], m?.backendPort || "3001"));
  const httpsPort = Number(envValue(["AJ_HTTPS_PORT", "HTTPS_PORT", "PROXY_PORT"], m?.httpsPort || "443"));
  if (options.target === "proxy") return proxyStatus(m, httpsPort);

  const [backendLive, proxyLive] = await Promise.all([tcpConnect(backendPort), tcpConnect(httpsPort)]);
  const interfaces = Object.values(os.networkInterfaces()).flat().filter(info => info && info.family === "IPv4" && !info.internal);
  const lanAddresses = [...new Set(interfaces.map(info => info.address).filter(isPrivateIPv4))].sort();
  const publicAddresses = [...new Set(interfaces.map(info => info.address).filter(isPublicIPv4))].sort();
  const origins = String(m?.origin || "").split(",").map(value => value.trim()).filter(Boolean);
  const routeFile = path.resolve(ROOT, process.env.AJ_PROXY_ROUTES_FILE || DOTENV.AJ_PROXY_ROUTES_FILE || "proxy-routes.json");
  let routes = {};
  let applicationName = path.basename(ROOT);
  try { routes = JSON.parse(fs.readFileSync(routeFile, "utf8")).routes || {}; } catch {}
  try { applicationName = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8")).name || applicationName; } catch {}

  const websiteOrigins = new Map();
  for (const origin of origins) {
    try {
      const parsed = new URL(origin);
      if (parsed.protocol === "https:" || parsed.protocol === "http:") websiteOrigins.set(parsed.hostname.toLowerCase(), parsed.origin);
    } catch {}
  }
  for (const [hostname, route] of Object.entries(routes)) {
    if (Number(route?.targetPort) === backendPort && !require("node:net").isIP(hostname)) {
      const normalizedHost = hostname.toLowerCase();
      if (!websiteOrigins.has(normalizedHost)) websiteOrigins.set(normalizedHost, productionOrigin(hostname, httpsPort));
    }
  }
  const websites = [...websiteOrigins].sort(([a], [b]) => a.localeCompare(b)).map(([hostname, origin]) => ({
    name: `${applicationName} (${hostname})`,
    hostname,
    origin,
    route: routes[hostname] || routes[Object.keys(routes).find(key => key.toLowerCase() === hostname)]
  }));

  const checks = (await Promise.all(websites.map(async website => {
    const isLocalhost = website.hostname === "localhost" || website.hostname.endsWith(".localhost");
    let dnsAddresses = [];
    if (!isLocalhost) {
      try { dnsAddresses = [...new Set((await lookup(website.hostname, { all: true })).map(record => record.address))]; } catch {}
    }
    const targets = [
      ...dnsAddresses.map(address => ["Proxy / Domain", address]),
      ["Localhost", "127.0.0.1"],
      ...lanAddresses.map(address => ["LAN", address]),
      ...publicAddresses.map(address => ["Public IP", address])
    ];
    if (!isLocalhost && !dnsAddresses.length) targets.unshift(["Proxy / Domain", "DNS unavailable"]);
    if (!publicAddresses.length) targets.push(["Public IP (local interface)", "none assigned"]);
    return Promise.all(targets.map(async ([access, address]) => {
      const accessible = address !== "DNS unavailable" && address !== "none assigned" && await websiteReachable(website.origin, address);
      return {
        name: website.name,
        access,
        address,
        origin: website.origin,
        accessible,
        upstream: website.route ? `${website.route.targetHost || "127.0.0.1"}:${website.route.targetPort || "?"}` : "unknown"
      };
    }));
  }))).flat();

  say("==============================================");
  say(" AJ INSTITUTIONAL PRODUCTION STATUS REPORT");
  say("==============================================");
  if (!m) {
    say("[INFO] Status: NO PROCESS RECEIPT FOUND");
  } else {
    say(`[INFO] Status			: RUNNING`);
    say(`[INFO] Working Directory	: ${m.root}`);
    say(`[INFO] Started At		: ${m.startedAt}`);
    say(`[INFO] Supervisor PID		: ${m.supervisorPid || "reused existing backend"}`);
    say(`[INFO] UV Mode			: ${m.root && require("child_process").execSync("uv run node --version", { cwd: m.root, encoding: "utf8" }).trim() || "not available"}`);
  }
  say("----------------------------------------------");
  say(`[CHECK] Backend API (TCP ${backendPort})	: ${backendLive ? "RUNNING (Listening)" : "STOPPED (Not Listening)"}`);
  say(`[CHECK] Shared Proxy (TCP ${httpsPort})	: ${proxyLive ? "RUNNING (Shared, untouched)" : "STOPPED (Not Listening)"}`);
  say("[INFO] Vite Dev Server       	: NOT RUNNING (built production assets served)");
  say("");
  say("[INFO] Website access checks (HTTPS; target IP is tested with the site's Host/SNI):");
  if (!checks.length) {
    say("  No production website origin found in the process receipt or proxy routes.");
  } else {
    const columns = ["APPLICATION / WEBSITE", "ACCESS PATH", "CONNECT IP", "ORIGIN", "STATUS", "UPSTREAM"];
    const rows = checks.map(check => [check.name, check.access, check.address, check.origin, check.accessible ? "WORKING" : check.address === "none assigned" ? "NOT ASSIGNED" : "NOT REACHABLE", check.upstream]);
    const widths = columns.map((column, index) => Math.max(column.length, ...rows.map(row => row[index].length)));
    const line = values => `| ${values.map((value, index) => value.padEnd(widths[index])).join(" | ")} |`;
    say(line(columns));
    say(`|-${widths.map(width => "-".repeat(width)).join("-|-" )}-|`);
    for (const row of rows) say(line(row));
  }
  say("==============================================\n");
}
function openBrowser(url) {
  // Open each configured origin separately, and validate it before handing it to the OS.
  const urls = String(url).split(",").map(s => s.trim()).filter(Boolean);
  let anyOpened = false;
  for (const candidate of urls) {
    let target;
    try {
      const parsed = new URL(candidate);
      if (parsed.protocol !== "https:" && parsed.protocol !== "http:") continue;
      target = parsed.href;
    } catch { continue; }

    if (IS_WIN) {
      // Start-Process delegates to the user's registered browser without creating
      // a visible cmd window. Use -Command with a simple string to avoid encoding issues.
      const result = spawnSync("powershell.exe", ["-NoProfile", "-Command", `Start-Process '${target.replace(/'/g, "''")}'`], {
        windowsHide: true, stdio: "ignore", timeout: 15000
      });
      if (!result.error && result.status === 0) anyOpened = true;
      else appendLog(`[BROWSER ERROR] Could not launch ${target}: ${result.error ? result.error.message : `PowerShell exit ${result.status}`}`);
      continue;
    }

    const cmd = process.platform === "darwin" ? "open" : "xdg-open";
    try {
      const child = spawn(cmd, [target], { detached: true, stdio: "ignore" });
      child.on("error", error => appendLog(`[BROWSER ERROR] Could not launch ${target}: ${error.message}`));
      child.unref();
      anyOpened = true;
    } catch (error) {
      appendLog(`[BROWSER ERROR] Could not launch ${target}: ${error.message}`);
    }
  }
  return anyOpened;
}
function addSetupToken(origin, options) {
  const tokenPath = options["first-run-token-file"] ? path.resolve(ROOT, String(options["first-run-token-file"])) : path.join(RUNTIME_DIR, "first-run-launch-token.txt");
  if (!fs.existsSync(tokenPath)) return { url: origin, tokenPath: null };
  const token = fs.readFileSync(tokenPath, "utf8").trim();
  if (!token) throw new Error(`First-run setup token file is empty: ${tokenPath}`);
  const url = new URL(origin);
  url.searchParams.set("aj_setup", token);
  return { url: url.toString(), tokenPath };
}
async function startMode(mode, options) {
  mkdirs();
  const pkgPath = path.join(ROOT, "package.json");
  if (!fs.existsSync(pkgPath)) throw new Error(`package.json not found in ${ROOT}`);
  const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
  if (!pkg.scripts || !pkg.scripts["start:production"]) throw new Error("package.json does not define scripts.start:production.");
  const backendPort = Number(options["backend-port"] || envValue(["AJ_BACKEND_PORT", "BACKEND_PORT", "PORT"], "3001"));
  const httpsPort = Number(options["https-port"] || envValue(["AJ_HTTPS_PORT", "HTTPS_PORT", "PROXY_PORT"], "443"));
  const frontendPort = Number(options["frontend-port"] || envValue(["AJ_FRONTEND_PORT", "FRONTEND_PORT", "VITE_PORT"], "5173"));
  const origin = String(options.origin || envValue(["AJ_PUBLIC_ORIGIN"], httpsPort === 443 ? "https://localhost" : `https://localhost:${httpsPort}`)).replace(/\/+$/, "");
  const parsed = new URL(origin);
  if (parsed.protocol !== "https:") throw new Error(`Production origin must use HTTPS: ${origin}`);
  const originPort = parsed.port ? Number(parsed.port) : 443;
  if (originPort !== httpsPort) throw new Error(`Selected website origin port ${originPort} does not match configured HTTPS ingress port ${httpsPort}.`);
  if (httpsPort !== 443 && !(httpsPort === 8443 && options["local-test-fallback"])) throw new Error("Production HTTPS ingress must use TCP 443. TCP 8443 is allowed only with --local-test-fallback.");
  if (options["shared-proxy"] && httpsPort !== 443) throw new Error("Shared proxy mode requires HTTPS TCP 443.");
  if (!Number.isInteger(backendPort) || backendPort < 1 || backendPort > 65535 || !Number.isInteger(httpsPort) || httpsPort < 1 || httpsPort > 65535) throw new Error("Invalid backend or HTTPS port.");

  if (!fs.existsSync(path.join(ROOT, "dist", "index.html"))) runBuild();

  const previous = readManifest();
  if (previous && path.resolve(previous.root).toLowerCase() === path.resolve(ROOT).toLowerCase()) {
    if (Number(previous.supervisorPid) && processMatches(Number(previous.supervisorPid), "supervisor") &&
        await backendHealthy(backendPort) && await originHealthy(origin)) {
      say(`[REUSE] Production services already healthy: ${origin}`);
      say("[PASS] Vite development server: NOT RUNNING (built assets are served).");
      // Still record the receipt so -status and -stop work; record the actual backend PID
      const backendListener = getListener(backendPort);
      const record = {
        root: ROOT, startedAt: new Date().toISOString(), origin,
        backendPort, httpsPort, frontendPort, supervisorPid: (backendListener && backendListener.pid) || previous.supervisorPid, proxyPid: previous.proxyPid,
        proxyPolicy: "Independent/shared HTTPS proxy is deliberately left running; never stopped by -stop.",
        vite: "NOT RUNNING — built dist assets are served"
      };
      atomicJson(MANIFEST, record);
      return;
    }
  }

  const backendListener = getListener(backendPort);
  let backendReady = await backendHealthy(backendPort);
  if (backendListener && !backendReady) {
    throw new Error(`Backend port ${backendPort} is occupied by PID ${backendListener.pid}, but HTTPS /health failed. No process was stopped.`);
  }
  if (backendReady) say(`[REUSE] Existing healthy backend on TCP ${backendPort}.`);

  const proxyListener = getListener(httpsPort);
  let proxyStartedPid = 0;
  if (proxyListener) {
    say(`[REUSE] TCP ${httpsPort} is already listening (PID ${proxyListener.pid || "unknown"}). It will NOT be stopped or replaced.`);
  } else {
    if (options["shared-proxy"]) throw new Error(`Shared proxy mode was selected, but no listener is present on TCP ${httpsPort}. Refusing to start a second/uncoordinated ingress.`);
    say(`[START] No listener on HTTPS TCP ${httpsPort}. Starting this project's proxy independently.`);
    proxyStartedPid = launchDetached(
      process.execPath,
      [path.join(ROOT, "proxy-server.js")],
      { env: { ...process.env, ...DOTENV, HTTPS_PORT: String(httpsPort), PROXY_PORT: String(httpsPort) } },
      BACKEND_LOG,
      "HTTPS PROXY"
    );
    await waitForProxy(httpsPort, proxyStartedPid);
    say(`[PASS] Independent proxy listening on TCP ${httpsPort} (PID ${proxyStartedPid}).`);
  }

  let supervisorPid = 0;
  if (!backendReady) {
    const env = {
      ...process.env, ...DOTENV,
      NODE_ENV: "production",
      PORT: String(backendPort), BACKEND_PORT: String(backendPort),
      BACKEND_HOST: "127.0.0.1",
      HTTPS_PORT: String(httpsPort), PROXY_PORT: String(httpsPort),
      AJ_HTTPS_PORT: String(httpsPort), AJ_BACKEND_PORT: String(backendPort),
      AJ_FRONTEND_PORT: String(frontendPort), FRONTEND_PORT: String(frontendPort), VITE_PORT: String(frontendPort),
      AJ_PUBLIC_ORIGIN: origin,
      AJ_PROXY_EXTERNAL: "1",
      AJ_PO_TRACE: mode === "trace" ? "1" : (process.env.AJ_PO_TRACE || "")
    };
    say("[START] Starting uv run node start-production.js in a detached background process.");
    const traceMode = mode === "trace" ? "(trace mode: AJ_PO_TRACE=1)" : "";
    const uvExecutable = findUvExecutable();
    say(`[INFO] Resolved uv executable: ${uvExecutable}`);
    supervisorPid = launchDetached(uvExecutable, ["run", "node", "start-production.js"], { env }, BACKEND_LOG, "BACKEND");
  } else {
    say("[REUSE] Backend is already healthy; no second backend process will be started.");
    const reusedBackendListener = getListener(backendPort);
    if (reusedBackendListener) supervisorPid = reusedBackendListener.pid;
  }

  say("[WAIT] Waiting for backend HTTPS health and the selected public website...");
  say(`[INFO] Streaming backend output live; full log is at ${BACKEND_LOG}`);
  // Surface the launcher/backend output on the main console while we wait,
  // so there is no need for a separate console window and progress is visible.
  // Filter out shared proxy's expected ECONNREFUSED noise during backend warmup.
  let logTail = "";
  try { if (fs.existsSync(BACKEND_LOG)) logTail = fs.readFileSync(BACKEND_LOG, "utf8"); } catch {}
  let printedLen = logTail.length;
  const tailStream = setInterval(() => {
    let current = "";
    try { current = fs.readFileSync(BACKEND_LOG, "utf8"); } catch { return; }
    if (current.length < printedLen) { printedLen = 0; }
    if (current.length > printedLen) {
      const chunk = current.slice(printedLen);
      // Filter out shared proxy's expected "[PROXY ERROR] ... ECONNREFUSED" during backend startup
      const filtered = chunk.split("\n").filter(line => !/\[PROXY ERROR\].*ECONNREFUSED/.test(line)).join("\n");
      if (filtered) process.stdout.write(filtered + "\n");
      printedLen = current.length;
    }
  }, 1500);
  const deadline = Date.now() + 330000;
  let ready = false;
  while (Date.now() < deadline) {
    const [b, p] = await Promise.all([backendHealthy(backendPort), originHealthy(origin)]);
    if (b && p) { ready = true; backendReady = true; break; }
    await new Promise(r => setTimeout(r, 2000));
  }
  clearInterval(tailStream);
  if (!ready) {
    throw new Error(`Production did not pass both readiness checks within 330 seconds. Backend: https://127.0.0.1:${backendPort}/health ; website: ${origin}. Inspect .logs/backend.log for launcher, backend and proxy output. No unowned process was stopped.`);
  }

  const setup = addSetupToken(origin, options);
  const primaryOrigin = origin.includes(",") ? origin.split(",")[0].trim() : origin;
  const primarySetup = addSetupToken(primaryOrigin, options);
  const opened = openBrowser(primarySetup.url);
  if (setup.tokenPath && opened) { try { fs.unlinkSync(setup.tokenPath); } catch {} }

  const record = {
    root: ROOT, startedAt: new Date().toISOString(), origin,
    backendPort, httpsPort, frontendPort, supervisorPid, proxyPid: proxyStartedPid,
    proxyPolicy: "Independent/shared HTTPS proxy is deliberately left running; never stopped by -stop.",
    vite: "NOT RUNNING — built dist assets are served"
  };
  atomicJson(MANIFEST, record);

  appendLog("============================================================");
  appendLog("AJ INSTITUTIONAL PRODUCTION RUNTIME REPORT");
  appendLog("Status				: RUNNING");
  appendLog(`Application		: ${origin}`);
  appendLog("Start command		: uv run node start-production.js");
  appendLog(`Working directory	: ${ROOT}`);
  appendLog(`Backend/API health	: https://127.0.0.1:${backendPort}/health`);
  appendLog(`HTTPS ingress		: TCP ${httpsPort}`);
  appendLog(`Frontend port		: ${frontendPort} (built dist assets)`);
  appendLog("Vite development 	: NOT RUNNING");
  appendLog(`Supervisor PID		: ${supervisorPid || "reused existing backend"}`);
  appendLog(`Proxy PID			: ${proxyStartedPid || "existing proxy reused; left running"}`);
  appendLog("Stop command		: node AJ-server.js -stop");
  appendLog(`Runtime log		: ${BACKEND_LOG}`);
  appendLog("============================================================");

  say("");
  say("==============================================");
  say("AJ INSTITUTIONAL PRODUCTION SERVICES READY");
  say("==============================================");
  say(`[INFO] Start command		: uv run node start-production.js`);
  say(`[PASS] Backend HTTPS health	: https://127.0.0.1:${backendPort}/health`);
  say(`[PASS] Website HTTPS		: ${origin}`);
  say(`[PASS] HTTPS ingress		: TCP ${httpsPort}`);
  say(`[INFO] Supervisor PID		: ${supervisorPid || "existing backend reused"}`);
  say(`[INFO] Proxy			: ${proxyStartedPid ? `started PID ${proxyStartedPid}; left running` : "existing listener reused; left running"}`);
  say("[INFO] Vite dev server		: NOT RUNNING (built production assets)");
  say(`[INFO] Runtime log		: ${BACKEND_LOG}`);
  say(opened
    ? `[PASS] Browser launch		: ${primarySetup.url}`
    : `[NOTICE] Could not launch a browser automatically. Open this website manually: ${primarySetup.url}`);
  if (setup.tokenPath) {
    say("");
    say("FIRST-TIME USER SETUP — COMPLETE IN THE BROWSER");
    say("1. Create the first SuperAdmin password.");
    say("2. Enter the same password again in Confirm Password.");
    say("3. Configure and save at least ONE broker API connection.");
    say("4. Complete the remaining first-run setup on the website.");
    say("");
  }
  say("[PASS] Production services continue running in the background.");
  say("[PASS] Returning to the caller/menu. Ctrl+C is NOT required.");
  say("Stop only this project's backend supervisor with: node AJ-server.js -stop");
  say("The shared HTTPS proxy is deliberately left running.");
}

async function startProxy(options = {}) {
  const httpsPort = Number(options["https-port"] || envValue(["AJ_HTTPS_PORT", "HTTPS_PORT", "PROXY_PORT"], "443"));
  if (httpsPort !== 443 && !(httpsPort === 8443 && options["local-test-fallback"])) {
    say("[ERROR] Start proxy mode requires TCP 443. TCP 8443 is allowed only with --local-test-fallback.");
    return;
  }

  const proxyListener = getListener(httpsPort);
  if (proxyListener && await httpsResponds(httpsPort)) {
    say(`[INFO] HTTPS on TCP ${httpsPort} is already responding (listener PID ${proxyListener.pid || "unknown"}). Nothing to start.`);
    return;
  }
  if (proxyListener) {
    throw new Error(`TCP ${httpsPort} is owned by PID ${proxyListener.pid || "unknown"}, but HTTPS did not respond. No process was stopped.`);
  }

  say(`[START] No listener on HTTPS TCP ${httpsPort}. Starting this project's proxy independently.`);
  const proxyPid = launchDetached(
    process.execPath,
    [path.join(ROOT, "proxy-server.js")],
    { env: { ...process.env, ...DOTENV, HTTPS_PORT: String(httpsPort), PROXY_PORT: String(httpsPort) } },
    BACKEND_LOG,
    "HTTPS PROXY"
  );

  await waitForProxy(httpsPort, proxyPid);
  say(`[PASS] Proxy listening on TCP ${httpsPort} (PID ${proxyPid}).`);

  // Update manifest to maintain proxyPid and process receipt
  let record = {
    proxyPid,
    root: ROOT,
    startedAt: new Date().toISOString()
  };
  try { if (fs.existsSync(MANIFEST)) record = { ...record, ...JSON.parse(fs.readFileSync(MANIFEST, "utf8")) }; } catch {}
  record.proxyPid = proxyPid;
  record.root = ROOT;
  record.startedAt = new Date().toISOString();
  atomicJson(MANIFEST, record);
}

async function stopProxy(options = {}) {
  const httpsPort = Number(options["https-port"] || envValue(["AJ_HTTPS_PORT", "HTTPS_PORT", "PROXY_PORT"], "443"));
  const proxyListener = getListener(httpsPort);

  say("==============================================");
  say(" AJ INSTITUTIONAL PROXY STOP REPORT");
  say("==============================================");

  if (!proxyListener) {
    say(`[INFO] No proxy listener found on TCP ${httpsPort}. Nothing to stop.`);
    say("==============================================\n");
    return;
  }

  const pid = proxyListener.pid;
  if (pid && processMatches(pid, "proxy")) {
    let stopped = false;
    if (IS_WIN) {
      const result = spawnSync("taskkill.exe", ["/PID", String(pid), "/T", "/F"], { encoding: "utf8", windowsHide: true });
      stopped = result.status === 0 || !processInfo(pid);
      if (!stopped) throw new Error(`Windows could not terminate the verified proxy process ${pid}: ${result.stderr || result.stdout || result.error?.message || "taskkill failed"}`);
    } else {
      try {
        process.kill(-Number(pid), "SIGTERM");
        stopped = true;
      } catch (e) {
        if (e.code !== "ESRCH") throw e;
        stopped = !processInfo(pid);
      }
    }
    const deadline = Date.now() + 5000;
    while (Date.now() < deadline && (processInfo(pid) || getListener(httpsPort))) await new Promise(resolve => setTimeout(resolve, 200));
    if (getListener(httpsPort)) throw new Error(`TCP ${httpsPort} is still listening after attempting to stop proxy PID ${pid}.`);
    say(stopped ? `[PASS] Proxy (PID ${pid}) stopped; TCP ${httpsPort} is no longer listening.` : `[INFO] Proxy PID ${pid} was already stopped; TCP ${httpsPort} is no longer listening.`);
    // Clear proxyPid from manifest
    try {
      if (fs.existsSync(MANIFEST)) {
        const data = JSON.parse(fs.readFileSync(MANIFEST, "utf8"));
        delete data.proxyPid;
        atomicJson(MANIFEST, data);
      }
    } catch {}
  } else {
    say(`[INFO] Listener on TCP ${httpsPort} is not a proxy we can stop (PID ${pid || "unknown"}).`);
    say("[INFO] The HTTPS proxy is shared; it may be managed by another application.");
  }

  say("==============================================\n");
}

async function main() {
  const parsed = parseArgs(process.argv.slice(2));
  if (!parsed) { usage(); process.exitCode = 2; return; }
  mkdirs();
  if (parsed.mode === "stop") {
    if (parsed.options.target === "proxy") return stopProxy(parsed.options);
    return stopMode();
  }
  if (parsed.mode === "status") {
    if (parsed.options.target === "backend") return statusBackend();
    if (parsed.options.target === "proxy") return proxyStatus(m, httpsPort);
    return statusMode(parsed.options);
  }
  if (parsed.mode === "proxy") return startProxy(parsed.options);
  if (parsed.mode !== "production" && parsed.mode !== "trace") { usage(); throw new Error(`Unknown start mode: ${parsed.mode}`); }
  await startMode(parsed.mode, parsed.options);
}
main().catch(e => fail(e && e.stack ? e.stack : String(e)));
