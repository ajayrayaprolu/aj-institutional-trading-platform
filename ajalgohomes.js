#!/usr/bin/env node
"use strict";

/*
 * AJ Institutional single-file production lifecycle launcher.
 * Cross-platform: Windows and Linux (Node.js 18+).
 *  File " .\ajalgohomes.js
 *
 * Commands:
 *   node ajalgohomes -start production
 *   node ajalgohomes -start trace
 *   node ajalgohomes -trace
 *   node ajalgohomes -stop
 *   node ajalgohomes -status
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
const RUNTIME_DIR = path.join(ROOT, "server", ".runtime-state");
const MANIFEST = path.join(LOG_DIR, "aj-server-processes.json");
const SHARED_PROXY_METADATA = path.join(ROOT, ".shared-proxy.json");
const LEGACY_SHARED_PROXY_METADATA = path.join(ROOT, ".aj-shared-proxy-install.json");
const SHARED_PROXY_PROCESS = path.join(LOG_DIR, "shared-proxy-processes.json");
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
  const line = "AJALGOHOMES ERROR: " + message;
  process.stderr.write(line + "\n");
  appendLog(line);
  process.exit(code);
}
function mkdirs() {
  fs.mkdirSync(LOG_DIR, { recursive: true });
  fs.mkdirSync(RUNTIME_DIR, { recursive: true });
  migrateSharedProxyMetadata();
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

function migrateSharedProxyMetadata() {
  try {
    if (fs.existsSync(LEGACY_SHARED_PROXY_METADATA)) {
      if (!fs.existsSync(SHARED_PROXY_METADATA)) {
        fs.renameSync(LEGACY_SHARED_PROXY_METADATA, SHARED_PROXY_METADATA);
        appendLog(`[MIGRATION] Renamed ${path.basename(LEGACY_SHARED_PROXY_METADATA)} to ${path.basename(SHARED_PROXY_METADATA)}.`);
      } else {
        const current = JSON.parse(fs.readFileSync(SHARED_PROXY_METADATA, "utf8"));
        const legacy = JSON.parse(fs.readFileSync(LEGACY_SHARED_PROXY_METADATA, "utf8"));
        atomicJson(SHARED_PROXY_METADATA, { ...legacy, ...current, migratedFrom: path.basename(LEGACY_SHARED_PROXY_METADATA) });
        fs.unlinkSync(LEGACY_SHARED_PROXY_METADATA);
        appendLog(`[MIGRATION] Merged legacy shared proxy metadata into ${path.basename(SHARED_PROXY_METADATA)}.`);
      }
    }
  } catch (error) {
    appendLog(`[WARNING] Shared proxy metadata migration was not completed: ${error.message}`);
  }
}
function readSharedProxyMetadata() {
  try { return JSON.parse(fs.readFileSync(SHARED_PROXY_METADATA, "utf8")); } catch { return {}; }
}
function proxyRoutesFile() {
  const metadata = readSharedProxyMetadata();
  const explicit = process.env.AJ_PROXY_ROUTES_FILE || DOTENV?.AJ_PROXY_ROUTES_FILE;
  if (explicit) return path.isAbsolute(String(explicit)) ? String(explicit) : path.resolve(ROOT, String(explicit));
  if (metadata.routesFile) {
    const metadataPath = path.isAbsolute(String(metadata.routesFile))
      ? String(metadata.routesFile)
      : path.resolve(ROOT, String(metadata.routesFile));
    if (fs.existsSync(metadataPath)) return metadataPath;
  }
  return path.resolve(ROOT, "proxy-routes.json");
}
function readProxyRoutes() {
  const file = proxyRoutesFile();
  try {
    const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
    return { file, routes: parsed.routes && typeof parsed.routes === "object" ? parsed.routes : {} };
  } catch (error) {
    return { file, routes: {}, error };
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
  const command = String(args.shift() || "").toLowerCase();
  const options = {};
  let mode;

  if (["-start", "--start"].includes(command)) {
    const target = String(args[0] || "").toLowerCase();
    if (target === "proxy") { args.shift(); mode = "proxy"; }
    else if (target === "backend") { args.shift(); mode = "backend"; options.target = "backend"; }
    else if (target === "production" || target === "trace") { mode = args.shift().toLowerCase(); }
    else if (!target || target.startsWith("--")) mode = "production";
    else return null;
  } else if (["-stop", "--stop"].includes(command)) {
    mode = "stop";
    const target = String(args[0] || "").toLowerCase();
    if (target === "proxy" || target === "backend") { args.shift(); options.target = target; }
    else if (target && !target.startsWith("--")) return null;
    else options.target = "backend";
  } else if (["-status", "--status"].includes(command)) {
    mode = "status";
    const target = String(args[0] || "").toLowerCase();
    if (target === "proxy" || target === "backend") { args.shift(); options.target = target; }
    else if (target && !target.startsWith("--")) return null;
  } else if (["-trace", "--trace"].includes(command)) {
    mode = "trace";
  } else return null;

  while (args.length) {
    const token = args.shift();
    if (!token.startsWith("--")) return null;
    const key = token.slice(2).toLowerCase();
    if (!key || Object.prototype.hasOwnProperty.call(options, key)) return null;
    options[key] = args.length && !args[0].startsWith("--") ? args.shift() : true;
  }
  return { command, mode, options };
}
function usage() {
  say("");
  say("AJAlgoHomes — production lifecycle launcher");
  say("  node ajalgohomes -start              Start production (backend + shared proxy)");
  say("  node ajalgohomes -start production   Same as -start");
  say("  node ajalgohomes -start backend      Start backend only; do not touch proxy");
  say("  node ajalgohomes -start proxy        Start/reuse shared HTTPS proxy on TCP 443");
  say("  node ajalgohomes -start trace        Start production with AJ_PO_TRACE=1");
  say("  node ajalgohomes -stop               Stop this project's backend only");
  say("  node ajalgohomes -stop backend       Stop this project's backend only");
  say("  node ajalgohomes -stop proxy         Stop only the verified shared proxy process tree");
  say("  node ajalgohomes -status             Show backend + proxy + website status");
  say("  node ajalgohomes -status backend     Show backend API status");
  say("  node ajalgohomes -status proxy       Show proxy PIDs, routes, and upstreams");
  say("");
  say("Examples:");
  say("  node ajalgohomes -start backend");
  say("  node ajalgohomes -start proxy");
  say("  node ajalgohomes -stop backend");
  say("  node ajalgohomes -stop proxy");
  say("  node ajalgohomes -status");
  say("Windows and Linux use the same command. Node.js 18+ is required.");
  say("Production serves dist/; Vite development server is NOT started.");
  say("IMPORTANT: -stop stops only the backend. Use -stop proxy to stop the proxy.");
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
    const out = execFileSync("ss", ["-ltnp", `sport = :${Number(port)}`], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
    const m = out.match(/pid=(\d+)/);
    if (!m) return null;
    return processInfo(Number(m[1]));
  } catch { return null; }
}
function getListenerBindings(port) {
  try {
    if (IS_WIN) return getWindowsListeners(port);
    const out = execFileSync("ss", ["-H", "-ltnp", `sport = :${Number(port)}`], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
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
  const routeFile = proxyRoutesFile();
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
  const localhostLive = await tcpConnect(port, "127.0.0.1");
  const localResults = await Promise.all(lanAddresses.map(async address => [address, await tcpConnect(port, address)]));
  const publicResults = await Promise.all(publicAddresses.map(async address => [address, await tcpConnect(port, address)]));
  const processReceipt = readSharedProxyProcess();
  const listenerPids = [...new Set(bindings.map(item => Number(item.pid)).filter(pid => pid > 0))];
  const recordedRootPid = Number(processReceipt.proxyPid) || 0;
  let rootPid = recordedRootPid && processMatches(recordedRootPid, "proxy") ? recordedRootPid : 0;
  if (!rootPid && listenerPids.length === 1 && processMatches(listenerPids[0], "proxy")) rootPid = listenerPids[0];
  const tree = rootPid ? getProcessTree(rootPid) : [];
  const known = new Map(tree.map(item => [Number(item.pid), item]));
  for (const pid of [recordedRootPid, ...(processReceipt.childPids || []), ...listenerPids]) {
    if (!Number.isInteger(Number(pid)) || Number(pid) < 1) continue;
    if (!known.has(Number(pid))) {
      const info = processInfo(Number(pid));
      known.set(Number(pid), { ...(info || {}), pid: Number(pid), running: !!info });
    }
  }
  const routeData = readProxyRoutes();
  const routes = Object.entries(routeData.routes);
  const dnsResults = await Promise.all(proxyHosts(manifest).map(async host => {
    try { return [host, (await lookup(host, { all: true })).map(item => item.address)]; }
    catch { return [host, []]; }
  }));
  const anyLive = localhostLive || localResults.some(([, live]) => live) || publicResults.some(([, live]) => live);
  const proxyHealthy = anyLive && await httpsResponds(port);

  say("==============================================");
  say(" AJ INSTITUTIONAL SHARED PROXY STATUS REPORT");
  say("==============================================");
  say(`[CHECK] Shared HTTPS TCP ${port} : ${!anyLive ? "STOPPED / NOT LISTENING" : proxyHealthy ? "RUNNING / HTTPS RESPONDING" : "LISTENING / HTTPS NOT RESPONDING"}`);
  say(`[INFO] Listener PID(s)          : ${listenerPids.length ? listenerPids.join(", ") : "none detected"}`);
  say(`[INFO] Managed proxy root PID   : ${rootPid || "not recorded / not verified"}`);
  say(`[INFO] Process receipt         : ${fs.existsSync(SHARED_PROXY_PROCESS) ? SHARED_PROXY_PROCESS : "not created yet"}`);
  say(`[INFO] Proxy config metadata   : ${SHARED_PROXY_METADATA}`);
  say(`[INFO] Route configuration     : ${routeData.file}`);
  say("[INFO] Proxy process tree (root and descendants):");
  if (!known.size) say("  no managed proxy process tree recorded or verified");
  for (const item of [...known.values()].sort((a, b) => Number(a.pid) - Number(b.pid))) {
    const running = item.running !== undefined ? item.running : !!processInfo(Number(item.pid));
    const role = Number(item.pid) === rootPid ? "ROOT" : Number(item.pid) === recordedRootPid ? "RECORDED ROOT (UNVERIFIED)" : "CHILD / LISTENER";
    say(`  PID ${item.pid} [${role}] : ${running ? "RUNNING" : "STOPPED"} | ${item.name || "process details unavailable"} | ${String(item.commandLine || "").slice(0, 180)}`);
  }
  say("[INFO] Configured website routes and upstream status:");
  if (!routes.length) say("  no routes configured");
  for (const [host, route] of routes) {
    const targetHost = String(route?.targetHost || "127.0.0.1");
    const targetPort = Number(route?.targetPort);
    const upstreamLive = Number.isInteger(targetPort) && targetPort > 0 && targetPort <= 65535
      ? await tcpConnect(targetPort, targetHost)
      : false;
    say(`  https://${host} -> ${targetHost}:${route?.targetPort ?? "?"} | ${upstreamLive ? "UPSTREAM REACHABLE" : "UPSTREAM NOT REACHABLE"}`);
  }
  say(`[INFO] Localhost 127.0.0.1:${port}: ${localhostLive ? "REACHABLE" : "NOT REACHABLE"}`);
  for (const [address, live] of localResults) say(`[INFO] LAN ${address}:${port}: ${live ? "REACHABLE" : "NOT REACHABLE"}`);
  say(`[INFO] Public IPv4 addresses assigned locally: ${publicAddresses.length ? publicAddresses.join(", ") : "none detected"}`);
  for (const [address, live] of publicResults) say(`[INFO] Public ${address}:${port}: ${live ? "REACHABLE" : "NOT REACHABLE"}`);
  say("[INFO] DNS-resolved route hosts:");
  if (!dnsResults.length) say("  none found in proxy routes or process receipt");
  for (const [host, addresses] of dnsResults) say(`  ${host}: ${addresses.length ? addresses.join(", ") : "DNS lookup failed or no records"}`);
  if (routeData.error) say(`[WARNING] Could not read proxy routes: ${routeData.error.message}`);
  say("==============================================\n");
}
function processInfo(pid) {
  if (IS_WIN) {
    const script = `$p=Get-CimInstance Win32_Process -Filter "ProcessId=${Number(pid)}" -ErrorAction SilentlyContinue; if($p){[pscustomobject]@{pid=[int]$p.ProcessId;parentPid=[int]$p.ParentProcessId;name=[string]$p.Name;commandLine=[string]$p.CommandLine;executablePath=[string]$p.ExecutablePath;cwd=''}|ConvertTo-Json -Compress}`;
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
function getProcessSnapshot() {
  if (IS_WIN) {
    const script = "Get-CimInstance Win32_Process | Select-Object @{n='pid';e={[int]$_.ProcessId}},@{n='parentPid';e={[int]$_.ParentProcessId}},Name,CommandLine,ExecutablePath | ConvertTo-Json -Depth 3 -Compress";
    const out = execFileSync("powershell.exe", ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", script], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 15000 }).trim();
    if (!out) return [];
    const parsed = JSON.parse(out);
    return (Array.isArray(parsed) ? parsed : [parsed]).map(p => ({
      pid: Number(p.pid ?? p.Pid ?? p.ProcessId),
      parentPid: Number(p.parentPid ?? p.ParentProcessId ?? 0),
      name: String(p.name ?? p.Name ?? ""),
      commandLine: String(p.commandLine ?? p.CommandLine ?? ""),
      executablePath: String(p.executablePath ?? p.ExecutablePath ?? ""),
      running: true
    }));
  }
  const out = execFileSync("ps", ["-eo", "pid=,ppid=,comm=,args="], { encoding: "utf8" });
  return out.split(/\r?\n/).filter(Boolean).map(line => {
    const m = line.trim().match(/^(\d+)\s+(\d+)\s+(\S+)\s+(.*)$/);
    return m ? { pid: Number(m[1]), parentPid: Number(m[2]), name: m[3], commandLine: m[4], running: true } : null;
  }).filter(Boolean);
}
function getProcessTree(rootPid) {
  const root = Number(rootPid);
  if (!Number.isInteger(root) || root < 1) return [];
  let snapshot = [];
  try { snapshot = getProcessSnapshot(); } catch { return []; }
  const byParent = new Map();
  for (const item of snapshot) {
    const parent = Number(item.parentPid);
    if (!byParent.has(parent)) byParent.set(parent, []);
    byParent.get(parent).push(item);
  }
  const found = [];
  const seen = new Set([root]);
  const queue = [root];
  while (queue.length) {
    const parent = queue.shift();
    for (const child of byParent.get(parent) || []) {
      if (seen.has(Number(child.pid))) continue;
      seen.add(Number(child.pid));
      found.push(child);
      queue.push(Number(child.pid));
    }
  }
  const rootInfo = snapshot.find(item => Number(item.pid) === root) || processInfo(root);
  return [...(rootInfo ? [{ ...rootInfo, pid: root, running: true }] : []), ...found];
}
function readSharedProxyProcess() {
  try { return JSON.parse(fs.readFileSync(SHARED_PROXY_PROCESS, "utf8")); } catch { return {}; }
}
function writeSharedProxyProcess(pid, port, source = "ajalgohomes.js") {
  const tree = getProcessTree(pid);
  const record = {
    version: 1,
    root: ROOT,
    proxyPid: Number(pid),
    childPids: tree.filter(item => Number(item.pid) !== Number(pid)).map(item => Number(item.pid)),
    processTree: tree.map(item => ({ pid: Number(item.pid), parentPid: Number(item.parentPid || 0), name: item.name || "", commandLine: item.commandLine || "" })),
    port: Number(port),
    proxyFile: path.join(ROOT, "proxy-server.js"),
    routesFile: proxyRoutesFile(),
    startedAt: new Date().toISOString(),
    source
  };
  atomicJson(SHARED_PROXY_PROCESS, record);
  const metadata = readSharedProxyMetadata();
  atomicJson(SHARED_PROXY_METADATA, {
    ...metadata,
    version: Number(metadata.version) || 1,
    proxyRoot: metadata.proxyRoot || ROOT,
    proxyFile: metadata.proxyFile || path.join(ROOT, "proxy-server.js"),
    routesFile: metadata.routesFile || proxyRoutesFile(),
    lastManagedProxyPid: Number(pid),
    lastManagedProxyPort: Number(port),
    lastManagedProxyStartedAt: record.startedAt
  });
  return record;
}
function clearSharedProxyProcess() {
  try { fs.unlinkSync(SHARED_PROXY_PROCESS); } catch {}
}

function findUvExecutable() {
  const configured = envValue(["AJ_UV_BIN", "UV_BIN"], "");
  if (configured) {
    const configuredPath = path.isAbsolute(configured) ? configured : path.resolve(ROOT, configured);
    if (fs.existsSync(configuredPath)) return configuredPath;
    if (path.basename(configured) !== configured) throw new Error(`Configured uv executable does not exist: ${configuredPath}`);
  }
  const pathEntries = String(process.env.PATH || "").split(path.delimiter).filter(Boolean);
  const pathCandidates = pathEntries.flatMap(directory => IS_WIN
    ? [path.join(directory, "uv.exe"), path.join(directory, "uv")]
    : [path.join(directory, "uv")]);
  const executable = pathCandidates.find(candidate => {
    try { return fs.statSync(candidate).isFile(); } catch { return false; }
  });
  if (executable) return executable;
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
    for (const directory of String(process.env.PATH || "").split(path.delimiter).filter(Boolean)) {
      const npmPath = path.join(directory, "npm");
      if (!fs.existsSync(npmPath)) continue;
      try {
        const real = fs.realpathSync(npmPath);
        candidates.push(path.join(path.dirname(real), "npm-cli.js"));
        candidates.push(path.resolve(path.dirname(real), "..", "npm", "bin", "npm-cli.js"));
      } catch {}
    }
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
  const fd = fs.openSync(logPath, "a");
  try {
    fs.writeSync(fd, `\n[${new Date().toISOString()}] [${processLabel}] PROCESS OUTPUT BEGIN\n`);
    const child = spawn(command, args, {
      cwd: ROOT, env: options.env || process.env,
      // The backend supervisor must outlive this menu/controller process on Windows too.
      // child.unref() alone does not detach a Windows child from its parent process group.
      detached: true, windowsHide: true,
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
async function launchWindowsHiddenProxy(command, args, options, processLabel) {
  const logPrefix = path.join(LOG_DIR, `proxy-${Date.now()}-${process.pid}`);
  const stdoutPath = `${logPrefix}-stdout.log`;
  const stderrPath = `${logPrefix}-stderr.log`;
  let stdoutFd;
  let stderrFd;
  try {
    fs.mkdirSync(LOG_DIR, { recursive: true });
    stdoutFd = fs.openSync(stdoutPath, "a");
    stderrFd = fs.openSync(stderrPath, "a");
    fs.writeSync(stdoutFd, `\n[${new Date().toISOString()}] [${processLabel}] PROCESS OUTPUT BEGIN\n`);

    // Do not invoke PowerShell here. On some Windows installations its first
    // invocation performs module initialization and emits CLIXML progress;
    // that can delay Start-Process's PID response even though the proxy has
    // already started. A detached, hidden Node child avoids that race entirely.
    const child = spawn(command, args, {
      cwd: ROOT,
      env: options.env || process.env,
      detached: true,
      windowsHide: true,
      stdio: ["ignore", stdoutFd, stderrFd],
      shell: false
    });

    child.on("error", error => {
      appendLog(`[${processLabel} SPAWN ERROR] ${error.message}`);
    });
    const pid = child.pid;
    if (!Number.isInteger(pid) || pid < 1) {
      throw new Error("Windows did not provide a PID for the detached proxy process.");
    }
    child.unref();
    appendLog(`[${processLabel}] Started as detached hidden Node process PID ${pid}; stdout=${stdoutPath}; stderr=${stderrPath}`);
    return pid;
  } catch (error) {
    throw new Error(`Could not launch the detached Windows proxy process: ${error.message}`);
  } finally {
    if (stdoutFd !== undefined) { try { fs.closeSync(stdoutFd); } catch {} }
    if (stderrFd !== undefined) { try { fs.closeSync(stderrFd); } catch {} }
  }
}
async function launchProxyProcess(command, args, options, logPath, processLabel) {
  if (IS_WIN) return launchWindowsHiddenProxy(command, args, options, processLabel);
  return launchDetached(command, args, options, logPath, processLabel);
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
        if (await httpsResponds(port)) {
          // Do not report success on a transient listener. Confirm the same
          // process still owns the port and answers HTTPS after a short hold.
          await new Promise(resolve => setTimeout(resolve, 1500));
          const stableListener = getListener(port);
          if (stableListener && (Number(stableListener.pid) === Number(pid) || processMatches(stableListener.pid, "proxy")) && await httpsResponds(port)) {
            return stableListener;
          }
        }
      } else {
        throw new Error(`TCP ${port} became occupied by PID ${listener.pid}, which is not this project's proxy.`);
      }
    }
    await new Promise(resolve => setTimeout(resolve, 500));
  }
  throw new Error(`Proxy PID ${pid} did not remain alive, own TCP ${port}, and complete stable HTTPS checks within ${timeout / 1000} seconds. Inspect the newest proxy-*-stdout.log and proxy-*-stderr.log under .logs.`);
}

function isNodeProcess(info) {
  return !!info && /^(?:node|node\.exe)$/i.test(String(info.name || path.basename(info.executablePath || "")));
}
function commandUsesScript(commandLine, absoluteScript, relativePattern) {
  const command = String(commandLine || "").replace(/\\/g, "/").toLowerCase();
  const absolute = path.resolve(absoluteScript).replace(/\\/g, "/").toLowerCase();
  if (command.includes(absolute)) return true;
  return relativePattern.test(command);
}
function findManagedBackend(port, manifest = null) {
  const listener = getListener(port);
  if (!listener || !Number(listener.pid)) return { listener: null, supervisor: null, verified: false };
  if (!isNodeProcess(listener) || !commandUsesScript(
    listener.commandLine,
    path.join(ROOT, "server", "index.js"),
    /(?:^|[\s"'])server\/index\.js(?:[\s"']|$)/i
  )) {
    return { listener, supervisor: null, verified: false, reason: "TCP listener is not the expected Node server/index.js process." };
  }
  const parentPid = Number(listener.parentPid || 0);
  const parent = parentPid ? processInfo(parentPid) : null;
  if (!parent || !isNodeProcess(parent)) {
    return { listener, supervisor: parent, verified: false, reason: "Backend parent process is not available or is not Node.js." };
  }
  const normalizedParentCommand = String(parent.commandLine || "").replace(/\\/g, "/").toLowerCase();
  const expectedParentScript = path.resolve(ROOT, "start-production.js").replace(/\\/g, "/").toLowerCase();
  const absoluteParent = normalizedParentCommand.includes(expectedParentScript);
  const receiptMatchesRoot = !!manifest &&
    path.resolve(String(manifest.root || "")).toLowerCase() === path.resolve(ROOT).toLowerCase() &&
    Number(manifest.backendPort || port) === Number(port);
  const legacyRelativeParent = receiptMatchesRoot &&
    /(?:^|[\s"'])start-production\.js(?:[\s"']|$)/i.test(String(parent.commandLine || ""));
  if (!absoluteParent && !legacyRelativeParent) {
    return { listener, supervisor: parent, verified: false, reason: "Parent is not a verified start-production.js process for this project." };
  }
  return { listener, supervisor: parent, verified: true, reason: "Verified backend listener and its direct production-launcher parent." };
}

function processMatches(pid, expected) {
  const info = processInfo(pid);
  if (!info) return false;
  const cmd = String(info.commandLine || "");
  const cwd = String(info.cwd || "");
  if (expected === "supervisor") {
    const expectedScript = path.resolve(ROOT, "start-production.js").replace(/\\/g, "/").toLowerCase();
    const normalizedCommand = cmd.replace(/\\/g, "/").toLowerCase();
    const exactScriptPath = normalizedCommand.includes(expectedScript);
    const exactWorkingDirectory = !!cwd && path.resolve(cwd).toLowerCase() === path.resolve(ROOT).toLowerCase();
    return exactScriptPath || (exactWorkingDirectory && /(?:start:production|start-production\.js)/i.test(cmd));
  }
  if (expected === "proxy") {
    const expectedScript = path.resolve(ROOT, "proxy-server.js").replace(/\\/g, "/").toLowerCase();
    const normalizedCommand = cmd.replace(/\\/g, "/").toLowerCase();
    const exactScriptPath = normalizedCommand.includes(expectedScript);
    const exactWorkingDirectory = !!cwd && path.resolve(cwd).toLowerCase() === path.resolve(ROOT).toLowerCase();
    return exactScriptPath || (exactWorkingDirectory && /(?:^|[\s"'])\.?\/?proxy-server\.js(?:[\s"']|$)/i.test(cmd));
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
  if (manifest && path.resolve(String(manifest.root || "")).toLowerCase() !== path.resolve(ROOT).toLowerCase()) {
    throw new Error("Process receipt belongs to a different project root; refusing to stop anything.");
  }
  const backendPort = Number(envValue(["AJ_BACKEND_PORT", "BACKEND_PORT", "PORT"], manifest?.backendPort || "3001"));
  if (!Number.isInteger(backendPort) || backendPort < 1 || backendPort > 65535) {
    throw new Error(`Invalid backend port in configuration: ${backendPort}`);
  }
  say("==============================================");
  say(" AJ INSTITUTIONAL PRODUCTION STOP REPORT");
  say("==============================================");
  const managed = findManagedBackend(backendPort, manifest);
  if (!managed.listener) {
    if (await tcpConnect(backendPort)) {
      throw new Error(`TCP ${backendPort} still responds, but its listener PID could not be identified. No process was terminated and the process receipt was retained.`);
    }
    try { if (fs.existsSync(MANIFEST)) fs.unlinkSync(MANIFEST); } catch {}
    say(`[INFO] Backend API (TCP ${backendPort}) is already stopped; no listener was found.`);
    say("[PASS] Shared HTTPS proxy (TCP 443) was deliberately left running and untouched.");
    say("[PASS] All other independent applications and proxy routes remain untouched.");
    say("==============================================\n");
    return;
  }
  if (!managed.verified || !managed.supervisor?.pid) {
    throw new Error(
      `TCP ${backendPort} is still listening (PID ${managed.listener.pid || "unknown"}), but AJ Institutional ownership could not be verified: ${managed.reason || "unknown ownership"}. ` +
      "No process was terminated and the process receipt was retained."
    );
  }
  const supervisorPid = Number(managed.supervisor.pid);
  const backendPid = Number(managed.listener.pid);
  say(`[INFO] Verified production launcher PID: ${supervisorPid}`);
  say(`[INFO] Verified backend listener PID: ${backendPid}`);
  say("[STOP] Stopping the verified AJ Institutional production process tree.");
  if (IS_WIN) {
    const result = spawnSync("taskkill.exe", ["/PID", String(supervisorPid), "/T", "/F"], {
      encoding: "utf8", windowsHide: true
    });
    if (result.status !== 0 && processInfo(supervisorPid)) {
      throw new Error(`Could not stop verified production launcher PID ${supervisorPid}: ${result.stderr || result.stdout || result.error?.message || "taskkill failed"}`);
    }
  } else {
    try { process.kill(-supervisorPid, "SIGTERM"); }
    catch (error) {
      if (error.code === "ESRCH") {
        try { process.kill(supervisorPid, "SIGTERM"); }
        catch (inner) { if (inner.code !== "ESRCH") throw inner; }
      } else throw error;
    }
  }
  const deadline = Date.now() + 15000;
  let backendStillListening = true;
  while (Date.now() < deadline) {
    backendStillListening = await tcpConnect(backendPort);
    if (!backendStillListening) break;
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  if (backendStillListening) {
    const remaining = getListener(backendPort);
    throw new Error(
      `Stop was requested for verified AJ Institutional launcher PID ${supervisorPid}, but TCP ${backendPort} is still listening${remaining?.pid ? ` (PID ${remaining.pid})` : ""}. ` +
      "The process receipt was retained; no success is reported."
    );
  }
  try { if (fs.existsSync(MANIFEST)) fs.unlinkSync(MANIFEST); } catch {}
  say(`[PASS] AJ Institutional backend process tree stopped (launcher PID ${supervisorPid}; backend PID ${backendPid}).`);
  say(`[PASS] TCP ${backendPort} is no longer listening.`);
  say("[PASS] Shared HTTPS proxy (TCP 443) was deliberately left running and untouched.");
  say("[PASS] Other independent applications, including AjAlgoHomes, were not targeted.");
  say("==============================================\n");
}
async function statusBackend() {
  const manifest = readManifest();
  const backendPort = Number(envValue(["AJ_BACKEND_PORT", "BACKEND_PORT", "PORT"], manifest?.backendPort || "3001"));
  const backendLive = await tcpConnect(backendPort);
  const managed = backendLive ? findManagedBackend(backendPort, manifest) : null;
  say("==============================================");
  say(" AJ INSTITUTIONAL BACKEND STATUS REPORT");
  say("==============================================");
  say(`Backend API (TCP ${backendPort}) : ${backendLive ? "RUNNING (Listening)" : "STOPPED (Not Listening)"}`);
  if (backendLive && managed?.listener) {
    say(`[INFO] Listener PID             : ${managed.listener.pid}`);
    say(`[INFO] Parent PID               : ${managed.listener.parentPid || "unknown"}`);
    say(`[INFO] Production launcher PID  : ${managed.supervisor?.pid || "not verified"}`);
    say(`[INFO] Project ownership        : ${managed.verified ? "VERIFIED" : `NOT VERIFIED — ${managed.reason}`}`);
  }
  say("==============================================\n");
}
async function statusMode(options = {}) {
  const m = readManifest();
  const backendPort = Number(envValue(["AJ_BACKEND_PORT", "BACKEND_PORT", "PORT"], m?.backendPort || "3001"));
  const httpsPort = Number(envValue(["AJ_HTTPS_PORT", "HTTPS_PORT", "PROXY_PORT"], m?.httpsPort || "443"));
  if (options.target === "proxy") return proxyStatus(m, httpsPort);

  const [backendLive, proxyLive] = await Promise.all([tcpConnect(backendPort), tcpConnect(httpsPort)]);
  const backendManaged = backendLive ? findManagedBackend(backendPort, m) : null;
  const interfaces = Object.values(os.networkInterfaces()).flat().filter(info => info && info.family === "IPv4" && !info.internal);
  const lanAddresses = [...new Set(interfaces.map(info => info.address).filter(isPrivateIPv4))].sort();
  const publicAddresses = [...new Set(interfaces.map(info => info.address).filter(isPublicIPv4))].sort();
  const origins = String(m?.origin || "").split(",").map(value => value.trim()).filter(Boolean);
  const routeFile = proxyRoutesFile();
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
    const runtimeStatus = !backendLive
      ? "STOPPED (receipt exists; backend port is not listening)"
      : backendManaged?.verified
        ? "RUNNING (verified AJ Institutional process tree)"
        : "LISTENING (process ownership not verified)";
    say(`[INFO] Status			: ${runtimeStatus}`);
    say(`[INFO] Working Directory	: ${m.root}`);
    say(`[INFO] Started At		: ${m.startedAt}`);
    say(`[INFO] Supervisor PID		: ${m.supervisorPid || "reused existing backend"}`);
    say(`[INFO] Backend PID\t\t: ${m.backendPid || "not recorded"}`);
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
  const backendOnly = mode === "backend";
  if (process.env.AJ_BINDER_MODE === "1" || process.env.JUPYTERHUB_SERVICE_PREFIX || process.env.BINDER_REQUEST) {
    throw new Error("Binder runtime detected. Do not use the production lifecycle launcher inside Binder. Run `npm run build:binder` once, then `npm run binder:start`; Binder/JupyterHub provides public HTTPS ingress.");
  }
  mkdirs();
  // Validate an existing proxy route file before launching any production process.
  // A missing file remains allowed because proxy-server.js supports legacy defaults.
  const startupRouteData = readProxyRoutes();
  if (!backendOnly && startupRouteData.error && startupRouteData.error.code !== "ENOENT") {
    throw new Error(`Invalid HTTPS proxy route configuration (${startupRouteData.file}): ${startupRouteData.error.message}`);
  }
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

  // Generate both hostname-specific certificate pairs before the shared proxy
  // or backend is launched. The generator preserves externally managed routes.
  const tlsGenerator = path.join(ROOT, "server", "utils", "generate-local-tls.mjs");
  const tlsEnv = { ...process.env, ...DOTENV, AJ_PUBLIC_ORIGIN: origin };
  const tlsResult = spawnSync(process.execPath, [tlsGenerator], {
    cwd: ROOT, env: tlsEnv, encoding: "utf8", windowsHide: true,
    stdio: ["ignore", "pipe", "pipe"]
  });
  if (tlsResult.stdout) process.stdout.write(tlsResult.stdout);
  if (tlsResult.stderr) process.stderr.write(tlsResult.stderr);
  if (tlsResult.status !== 0) {
    throw new Error(`Hostname-specific TLS generation failed (exit ${tlsResult.status ?? "unknown"}).`);
  }

  const previous = readManifest();
  if (previous && path.resolve(previous.root).toLowerCase() === path.resolve(ROOT).toLowerCase()) {
    const previousBackendHealthy = await backendHealthy(backendPort);
    const previousWebsiteHealthy = backendOnly ? true : await originHealthy(origin);
    if (Number(previous.supervisorPid) && processMatches(Number(previous.supervisorPid), "supervisor") &&
        previousBackendHealthy && previousWebsiteHealthy) {
      say(`[REUSE] Production services already healthy: ${origin}`);
      say("[PASS] Vite development server: NOT RUNNING (built assets are served).");
      // Still record the receipt so -status and -stop work; record the actual backend PID
      const managed = findManagedBackend(backendPort, previous);
      const record = {
        root: ROOT, startedAt: previous.startedAt || new Date().toISOString(), origin,
        backendPort, httpsPort, frontendPort,
        supervisorPid: managed.verified ? Number(managed.supervisor.pid) : Number(previous.supervisorPid) || 0,
        backendPid: managed.listener?.pid || 0,
        proxyPid: previous.proxyPid,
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

  let proxyStartedPid = 0;
  if (backendOnly) {
    say("[INFO] Backend-only mode: shared HTTPS proxy will not be started, stopped, or modified.");
  } else {
    const proxyListener = getListener(httpsPort);
    if (proxyListener) {
      say(`[REUSE] TCP ${httpsPort} is already listening (PID ${proxyListener.pid || "unknown"}). It will NOT be stopped or replaced.`);
      if (proxyListener.pid && processMatches(proxyListener.pid, "proxy")) {
        writeSharedProxyProcess(proxyListener.pid, httpsPort, "adopted-by-production-start");
        say(`[INFO] Verified shared proxy process tree recorded under ${SHARED_PROXY_PROCESS}.`);
      }
    } else {
      if (options["shared-proxy"]) throw new Error(`Shared proxy mode was selected, but no listener is present on TCP ${httpsPort}. Refusing to start a second/uncoordinated ingress.`);
      // Console output disabled; proxy startup logic remains active.
      proxyStartedPid = await launchProxyProcess(
        process.execPath,
        [path.join(ROOT, "proxy-server.js")],
        { env: { ...process.env, ...DOTENV, HTTPS_PORT: String(httpsPort), PROXY_PORT: String(httpsPort) } },
        BACKEND_LOG,
        "HTTPS PROXY"
      );
      await waitForProxy(httpsPort, proxyStartedPid);
      writeSharedProxyProcess(proxyStartedPid, httpsPort, "started-by-production-start");
      // Console output disabled; proxy readiness verification remains active.
    }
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
      AJ_PROXY_EXTERNAL: backendOnly ? "0" : "1",
      AJ_BACKEND_ONLY: backendOnly ? "1" : "0",
      // The controller has already generated and verified local TLS material.
      // The production supervisor must not run the generator a second time.
      AJ_TLS_ALREADY_PREPARED: "1",
      // Silence dotenv v17's "injected env" banner in all child processes.
      DOTENV_CONFIG_QUIET: "true",
      AJ_INSTITUTIONAL_ROOT: ROOT,
      AJ_INSTITUTIONAL_BACKEND_PORT: String(backendPort),
      AJ_PO_TRACE: mode === "trace" ? "1" : (process.env.AJ_PO_TRACE || "")
    };
    // Console output disabled; detached production launcher still starts.
    supervisorPid = launchDetached(process.execPath, [path.join(ROOT, "start-production.js")], { env }, BACKEND_LOG, "BACKEND");
  } else {
    say("[REUSE] Backend is already healthy; no second backend process will be started.");
    const reused = findManagedBackend(backendPort, previous);
    if (reused.verified && reused.supervisor) supervisorPid = Number(reused.supervisor.pid);
    else say("[NOTICE] Existing backend is healthy, but its owning launcher cannot be verified; it will be reused without claiming stop ownership.");
  }

  // Console output disabled; backend and website readiness polling still runs.
  // Console output disabled; backend output remains captured in .logs/backend.log.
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
    const [b, p] = await Promise.all([
      backendHealthy(backendPort),
      backendOnly ? Promise.resolve(true) : originHealthy(origin)
    ]);
    if (b && p) { ready = true; backendReady = true; break; }
    await new Promise(r => setTimeout(r, 2000));
  }
  clearInterval(tailStream);
  if (!ready) {
    throw new Error(backendOnly
      ? `Backend did not pass its readiness check within 330 seconds: https://127.0.0.1:${backendPort}/health. Inspect .logs/backend.log. No unowned process was stopped.`
      : `Production did not pass both readiness checks within 330 seconds. Backend: https://127.0.0.1:${backendPort}/health ; website: ${origin}. Inspect .logs/backend.log for launcher, backend and proxy output. No unowned process was stopped.`);
  }

  const setup = backendOnly ? { url: origin, tokenPath: null } : addSetupToken(origin, options);
  const primaryOrigin = origin.includes(",") ? origin.split(",")[0].trim() : origin;
  const primarySetup = backendOnly ? { url: primaryOrigin, tokenPath: null } : addSetupToken(primaryOrigin, options);
  const opened = backendOnly ? false : openBrowser(primarySetup.url);
  if (setup.tokenPath && opened) { try { fs.unlinkSync(setup.tokenPath); } catch {} }

  const finalBackendListener = getListener(backendPort);
  const finalManagedBackend = finalBackendListener ? findManagedBackend(backendPort, previous) : null;
  if (supervisorPid && (
    !finalManagedBackend?.verified ||
    Number(finalManagedBackend.supervisor?.pid) !== Number(supervisorPid)
  )) {
    throw new Error(
      `Backend health passed, but the launched supervisor PID ${supervisorPid} does not own the live TCP ${backendPort} listener. ` +
      "The runtime will not be reported as RUNNING. The shared HTTPS proxy was not changed."
    );
  }
  const record = {
    root: ROOT, startedAt: new Date().toISOString(), origin,
    backendPort, httpsPort, frontendPort,
    supervisorPid: finalManagedBackend?.verified ? Number(finalManagedBackend.supervisor.pid) : supervisorPid,
    backendPid: finalBackendListener?.pid || 0,
    proxyPid: backendOnly ? (Number(previous?.proxyPid) || 0) : proxyStartedPid,
    proxyPolicy: "Independent/shared HTTPS proxy is deliberately left running; never stopped by -stop.",
    vite: "NOT RUNNING — built dist assets are served"
  };
  atomicJson(MANIFEST, record);

  if (backendOnly) {
    appendLog("============================================================");
    appendLog("AJ INSTITUTIONAL BACKEND-ONLY RUNTIME REPORT");
    appendLog("Status\t\t\t: RUNNING");
    appendLog(`Backend/API health\t: https://127.0.0.1:${backendPort}/health`);
    appendLog(`Working directory\t: ${ROOT}`);
    appendLog(`Supervisor PID\t: ${supervisorPid || "existing backend reused"}`);
    appendLog("Proxy\t\t\t: NOT STARTED OR MODIFIED BY THIS COMMAND");
    appendLog(`Stop command\t\t: node ajalgohomes -stop backend`);
    appendLog(`Runtime log\t\t: ${BACKEND_LOG}`);
    appendLog("============================================================");
    say("");
    say("==============================================");
    say(" AJ INSTITUTIONAL BACKEND-ONLY READY");
    say("==============================================");
    say(`[PASS] Backend HTTPS health: https://127.0.0.1:${backendPort}/health`);
    say(`[INFO] Supervisor PID: ${supervisorPid || "existing backend reused"}`);
    say("[PASS] Shared HTTPS proxy was not started, stopped, or modified.");
    say("[INFO] Vite development server: NOT RUNNING.");
    say(`[INFO] Runtime log: ${BACKEND_LOG}`);
    say("[PASS] Backend continues running in the background.");
    say("Stop it with: node ajalgohomes -stop backend");
    say("==============================================");
    return;
  }

  appendLog("============================================================");
  appendLog("AJ INSTITUTIONAL PRODUCTION RUNTIME REPORT");
  appendLog("Status				: RUNNING");
  appendLog(`Application		: ${origin}`);
  appendLog("Start command\t\t: node start-production.js");
  appendLog(`Working directory	: ${ROOT}`);
  appendLog(`Backend/API health	: https://127.0.0.1:${backendPort}/health`);
  appendLog(`HTTPS ingress		: TCP ${httpsPort}`);
  appendLog(`Frontend port		: ${frontendPort} (built dist assets)`);
  appendLog("Vite development 	: NOT RUNNING");
  appendLog(`Supervisor PID		: ${supervisorPid || "reused existing backend"}`);
  appendLog(`Proxy PID			: ${proxyStartedPid || "existing proxy reused; left running"}`);
  appendLog("Stop command		: node ajalgohomes -stop");
  appendLog(`Runtime log		: ${BACKEND_LOG}`);
  appendLog("============================================================");

  say("");
  say("==============================================");
  say("AJ INSTITUTIONAL PRODUCTION SERVICES READY");
  say("==============================================");
  say(`[INFO] Start command\t\t: node start-production.js`);
  say(`[PASS] Backend HTTPS health	: https://127.0.0.1:${backendPort}/health`);
  say(`[PASS] Frontend Website		: ${origin}`);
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
  say("Stop only this project's backend supervisor with: node ajalgohomes -stop");
  say("The shared HTTPS proxy is deliberately left running.");
}

async function startProxy(options = {}) {
  if (process.env.AJ_BINDER_MODE === "1" || process.env.JUPYTERHUB_SERVICE_PREFIX || process.env.BINDER_REQUEST) {
    throw new Error("Binder runtime detected. TCP 443 belongs to Binder/JupyterHub ingress. Use `npm run binder:start` for the internal HTTP application server.");
  }
  const httpsPort = Number(options["https-port"] || envValue(["AJ_HTTPS_PORT", "HTTPS_PORT", "PROXY_PORT"], "443"));
  if (httpsPort !== 443) {
    throw new Error("Shared production proxy must use TCP 443. No alternate SSL ingress port is permitted.");
  }
  const routeData = readProxyRoutes();
  if (routeData.error) throw new Error(`Cannot start shared proxy: route file ${routeData.file} could not be read: ${routeData.error.message}`);
  if (!fs.existsSync(path.join(ROOT, "proxy-server.js"))) throw new Error(`Proxy entry file is missing: ${path.join(ROOT, "proxy-server.js")}`);

  let listener = getListener(httpsPort);
  if (listener && await httpsResponds(httpsPort)) {
    if (listener.pid && processMatches(listener.pid, "proxy")) {
      const record = writeSharedProxyProcess(listener.pid, httpsPort, "adopted-existing-managed-proxy");
      say(`[REUSE] Existing managed shared proxy is healthy on TCP ${httpsPort}.`);
      say(`[INFO] Proxy root PID ${record.proxyPid}; child PID(s): ${record.childPids.length ? record.childPids.join(", ") : "none"}.`);
    } else {
      say(`[SAFE] HTTPS TCP ${httpsPort} is responding under PID ${listener.pid || "unknown"}, but that process is not verified as this shared proxy.`);
      say("[SAFE] It will not be adopted or terminated. No second listener will be started.");
    }
    await reportProxyUpstreams(routeData.routes);
    return;
  }
  if (listener) throw new Error(`TCP ${httpsPort} is owned by PID ${listener.pid || "unknown"}, but HTTPS did not respond. No process was stopped.`);

  const previous = readSharedProxyProcess();
  const previousPid = Number(previous.proxyPid);
  if (previousPid && processMatches(previousPid, "proxy")) {
    say(`[WAIT] Previously recorded proxy PID ${previousPid} is still running; checking its listener.`);
    listener = await waitForProxy(httpsPort, previousPid, 10000);
    const record = writeSharedProxyProcess(previousPid, httpsPort, "recovered-existing-process");
    say(`[PASS] Recovered shared proxy PID ${record.proxyPid}.`);
    await reportProxyUpstreams(routeData.routes);
    return;
  }

  say(`[START] Starting shared HTTPS reverse proxy on TCP ${httpsPort}.`);
  const proxyPid = await launchProxyProcess(
    process.execPath,
    [path.join(ROOT, "proxy-server.js")],
    { env: { ...process.env, ...DOTENV, HTTPS_PORT: String(httpsPort), PROXY_PORT: String(httpsPort), AJ_PROXY_ROUTES_FILE: routeData.file } },
    BACKEND_LOG,
    "HTTPS PROXY"
  );
  await waitForProxy(httpsPort, proxyPid);
  const record = writeSharedProxyProcess(proxyPid, httpsPort, "started-by-start-proxy");
  say(`[PASS] Shared proxy listening on TCP ${httpsPort}.`);
  say(`[INFO] Managed proxy root PID: ${record.proxyPid}`);
  say(`[INFO] Child proxy PID(s): ${record.childPids.length ? record.childPids.join(", ") : "none"}`);
  await reportProxyUpstreams(routeData.routes);
}

async function reportProxyUpstreams(routes) {
  say("[INFO] Configured shared-proxy websites:");
  const entries = Object.entries(routes || {});
  if (!entries.length) say("  no hostname routes configured");
  for (const [hostname, route] of entries) {
    const host = String(route?.targetHost || "127.0.0.1");
    const port = Number(route?.targetPort);
    const live = Number.isInteger(port) && port > 0 && port <= 65535 ? await tcpConnect(port, host) : false;
    say(`  https://${hostname} -> ${host}:${route?.targetPort ?? "?"} | ${live ? "UPSTREAM REACHABLE" : "UPSTREAM NOT REACHABLE (proxy remains running)"}`);
  }
}

async function stopProxy(options = {}) {
  const httpsPort = Number(options["https-port"] || envValue(["AJ_HTTPS_PORT", "HTTPS_PORT", "PROXY_PORT"], "443"));
  const receipt = readSharedProxyProcess();
  const listener = getListener(httpsPort);
  let rootPid = Number(receipt.proxyPid) || 0;
  let source = "recorded process receipt";

  if (rootPid && !processMatches(rootPid, "proxy")) rootPid = 0;
  if (!rootPid && listener?.pid && processMatches(listener.pid, "proxy")) {
    rootPid = Number(listener.pid);
    source = "verified TCP listener process";
  }

  say("==============================================");
  say(" AJ INSTITUTIONAL SHARED PROXY STOP REPORT");
  say("==============================================");
  if (!rootPid) {
    if (listener) {
      say(`[SAFE] TCP ${httpsPort} is owned by PID ${listener.pid || "unknown"}, which is not verified as this project's proxy.`);
      say("[SAFE] No process was terminated. This protects other websites and services sharing TCP 443.");
    } else {
      say(`[INFO] No listener found on TCP ${httpsPort}; shared proxy is already stopped.`);
    }
    clearSharedProxyProcess();
    say("==============================================\n");
    return;
  }

  const treeBefore = getProcessTree(rootPid);
  const childPids = treeBefore.filter(item => Number(item.pid) !== rootPid).map(item => Number(item.pid));
  say(`[STOP] Verified shared proxy root PID: ${rootPid} (${source}).`);
  say(`[STOP] Verified child PID(s): ${childPids.length ? childPids.join(", ") : "none"}.`);
  if (IS_WIN) {
    const result = spawnSync("taskkill.exe", ["/PID", String(rootPid), "/T", "/F"], { encoding: "utf8", windowsHide: true });
    if (result.status !== 0 && processInfo(rootPid)) {
      throw new Error(`Could not stop verified shared proxy PID ${rootPid}: ${result.stderr || result.stdout || result.error?.message || "taskkill failed"}`);
    }
  } else {
    try { process.kill(-rootPid, "SIGTERM"); }
    catch (error) {
      if (error.code === "ESRCH") {
        try { process.kill(rootPid, "SIGTERM"); } catch (inner) { if (inner.code !== "ESRCH") throw inner; }
      } else throw error;
    }
  }

  const deadline = Date.now() + 10000;
  while (Date.now() < deadline) {
    const currentListener = getListener(httpsPort);
    const rootAlive = !!processInfo(rootPid);
    if (!currentListener && !rootAlive) break;
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  const remainingListener = getListener(httpsPort);
  if (remainingListener) {
    throw new Error(`TCP ${httpsPort} remains occupied by PID ${remainingListener.pid || "unknown"} after stopping managed proxy PID ${rootPid}. The remaining listener was not terminated because its ownership is not verified.`);
  }
  if (processInfo(rootPid)) throw new Error(`Proxy root PID ${rootPid} is still running after the stop request.`);
  clearSharedProxyProcess();
  const metadata = readSharedProxyMetadata();
  delete metadata.lastManagedProxyPid;
  delete metadata.lastManagedProxyPort;
  delete metadata.lastManagedProxyStartedAt;
  atomicJson(SHARED_PROXY_METADATA, metadata);
  say(`[PASS] Shared proxy PID ${rootPid} and its managed process tree stopped.`);
  say(`[PASS] TCP ${httpsPort} is no longer listening.`);
  say("[INFO] Backend applications and proxy-routes.json were not changed.");
  say("==============================================\n");
}

async function main() {
  const parsed = parseArgs(process.argv.slice(2));
  if (!parsed) {
    say("[ERROR] Invalid command syntax or unsupported argument.");
    usage();
    process.exitCode = 2;
    return;
  }
  mkdirs();
  if (parsed.mode === "stop") {
    if (parsed.options.target === "proxy") return stopProxy(parsed.options);
    return stopMode();
  }
  if (parsed.mode === "status") {
    if (parsed.options.target === "backend") return statusBackend();
    if (parsed.options.target === "proxy") {
      const manifest = readManifest();
      const httpsPort = Number(envValue(["AJ_HTTPS_PORT", "HTTPS_PORT", "PROXY_PORT"], manifest?.httpsPort || "443"));
      return proxyStatus(manifest, httpsPort);
    }
    return statusMode(parsed.options);
  }
  if (parsed.mode === "proxy") return startProxy(parsed.options);
  if (parsed.mode !== "production" && parsed.mode !== "trace" && parsed.mode !== "backend") {
    say("[ERROR] Unknown start mode.");
    usage();
    process.exitCode = 2;
    return;
  }
  await startMode(parsed.mode, parsed.options);
}
main().catch(e => fail(e && e.stack ? e.stack : String(e)));
