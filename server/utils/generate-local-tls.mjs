#!/usr/bin/env node
"use strict";

/**
 * AJ Institutional per-deployment TLS generator.
 *
 * Frontend / public-ingress pair:
 *   server/.runtime-cert/<hostname>.pem
 *   server/.runtime-cert/<hostname>-key.pem
 *
 * Backend HTTPS pair:
 *   server/.runtime-cert/tls/<hostname>-tls-cert.pem
 *   server/.runtime-cert/tls/<hostname>-tls-key.pem
 *
 * Both pairs are generated locally for the selected deployment hostname.
 * They are distinct private keys/certificates and are never exported.
 */
import fs from "node:fs";
import path from "node:path";
import net from "node:net";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const UTILS_DIR = path.dirname(fileURLToPath(import.meta.url));
const SERVER_DIR = path.resolve(UTILS_DIR, "..");
const PROJECT_ROOT = path.resolve(SERVER_DIR, "..");
const CERT_ROOT = path.join(SERVER_DIR, ".runtime-cert");
const BACKEND_TLS_DIR = path.join(CERT_ROOT, "tls");

function readDotEnvValue(name) {
    const envFile = path.join(PROJECT_ROOT, ".env");
    if (!fs.existsSync(envFile)) return "";
    try {
        const contents = fs.readFileSync(envFile, "utf8");
        const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        const match = contents.match(new RegExp(`^\\s*(?:export\\s+)?${escaped}\\s*=\\s*(.*?)\\s*$`, "m"));
        return match ? match[1].replace(/^(['"])(.*)\\1$/, "$2").trim() : "";
    } catch { return ""; }
}
function validHostname(value) {
    const host = String(value || "").trim().toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
    if (!host || /[\s/\\,;]/.test(host) || host.includes("..")) return "";
    if (net.isIP(host)) return host;
    const labels = host.split(".");
    if (host.length > 253 || labels.some(label => !label || label.length > 63 ||
        !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(label))) return "";
    return host;
}
function hostnameFrom(value) {
    const raw = String(value || "").trim();
    if (!raw) return "";
    try {
        if (/^https?:\/\//i.test(raw)) return validHostname(new URL(raw).hostname);
    } catch { return ""; }
    return validHostname(net.isIP(raw) ? raw : raw.replace(/:\d+$/, ""));
}
function resolveHostname() {
    const raw = String(
        process.env.AJ_LOCAL_TLS_HOSTNAME ||
        process.env.AJ_PUBLIC_HOST ||
        readDotEnvValue("AJ_PUBLIC_HOST") ||
        process.env.AJ_PUBLIC_ORIGIN ||
        readDotEnvValue("AJ_PUBLIC_ORIGIN") ||
        "localhost"
    ).trim();
    for (const item of raw.split(/[;,\s]+/).filter(Boolean)) {
        const host = hostnameFrom(item);
        if (host) return host;
    }
    if (!raw) return "localhost";
    throw new Error(`No valid hostname found in AJ_LOCAL_TLS_HOSTNAME/AJ_PUBLIC_HOST/AJ_PUBLIC_ORIGIN: ${raw}`);
}
function findOpenSSL() {
    const candidates = [
        process.env.OPENSSL_BIN, "openssl",
        ...(process.platform === "win32" ? [
            path.join(process.env.ProgramFiles || "C:\\\\Program Files", "Git", "usr", "bin", "openssl.exe"),
            path.join(process.env.ProgramFiles || "C:\\\\Program Files", "OpenSSL-Win64", "bin", "openssl.exe")
        ] : ["/usr/bin/openssl", "/usr/local/bin/openssl"])
    ].filter(Boolean);
    for (const candidate of candidates) {
        const result = spawnSync(candidate, ["version"], { encoding: "utf8", windowsHide: true });
        if (result.status === 0) return candidate;
    }
    throw new Error("OpenSSL was not found. Install OpenSSL or set OPENSSL_BIN.");
}
function ensurePair(openssl, hostname, keyFile, certFile, label) {
    fs.mkdirSync(path.dirname(keyFile), { recursive: true, mode: 0o700 });
    const complete = [keyFile, certFile].every(file =>
        fs.existsSync(file) && fs.statSync(file).size > 0
    );
    if (complete) {
        // Console output disabled; existing certificate pair is still retained.
        return;
    }
    for (const file of [keyFile, certFile]) {
        try { fs.rmSync(file, { force: true }); } catch {}
    }
    const san = net.isIP(hostname)
        ? `IP:${hostname},DNS:localhost,IP:127.0.0.1,IP:::1`
        : `DNS:${hostname},DNS:localhost,DNS:*.localhost,IP:127.0.0.1,IP:::1`;
    const result = spawnSync(openssl, [
        "req", "-x509", "-newkey", "rsa:2048", "-sha256", "-nodes", "-days", "365",
        "-keyout", keyFile, "-out", certFile, "-subj", `/CN=${hostname}`,
        "-addext", `subjectAltName=${san}`, "-addext", "extendedKeyUsage=serverAuth"
    ], { cwd: PROJECT_ROOT, encoding: "utf8", windowsHide: true, maxBuffer: 2 * 1024 * 1024 });
    if (result.status !== 0) {
        for (const file of [keyFile, certFile]) { try { fs.rmSync(file, { force: true }); } catch {} }
        throw new Error(`OpenSSL failed generating ${label} certificate: ${result.stderr || result.stdout || result.error?.message || "unknown error"}`);
    }
    if (![keyFile, certFile].every(file => fs.existsSync(file) && fs.statSync(file).size > 0)) {
        throw new Error(`${label} certificate pair is incomplete after generation.`);
    }
    try { fs.chmodSync(keyFile, 0o600); } catch {}
    try { fs.chmodSync(certFile, 0o644); } catch {}
    // Console output disabled; certificate generation and validation remain active.
}
function updateManagedProxyRoutes(hostname) {
    const routeFile = path.resolve(PROJECT_ROOT, process.env.AJ_PROXY_ROUTES_FILE || readDotEnvValue("AJ_PROXY_ROUTES_FILE") || "proxy-routes.json");
    let config = { version: 1, routes: {} };
    if (fs.existsSync(routeFile)) {
        config = JSON.parse(fs.readFileSync(routeFile, "utf8"));
        if (!config.routes || typeof config.routes !== "object" || Array.isArray(config.routes)) {
            throw new Error(`Invalid proxy routes object: ${routeFile}`);
        }
    }
    const frontendKey = path.relative(PROJECT_ROOT, path.join(CERT_ROOT, `${hostname}-key.pem`)).split(path.sep).join("/");
    const frontendCert = path.relative(PROJECT_ROOT, path.join(CERT_ROOT, `${hostname}.pem`)).split(path.sep).join("/");
    // Remove only obsolete AJ-owned default host aliases; never touch a route
    // owned by another proxy/application.
    for (const [host, route] of Object.entries(config.routes)) {
        const legacyManaged = !route.managedBy ||
            String(route.managedBy).startsWith("AJ-legacy-default") ||
            route.managedBy === "AJ-local-runtime";
        if (legacyManaged && ![hostname, "localhost", "127.0.0.1"].includes(host)) {
            delete config.routes[host];
        }
    }
    const backendPort = Number(process.env.AJ_BACKEND_PORT || process.env.BACKEND_PORT || process.env.PORT || 3001);
    const routeHosts = new Set([hostname, "localhost", "127.0.0.1"]);
    for (const host of routeHosts) {
        const old = config.routes[host] || {};
        const isManagedLegacy = !old.managedBy || String(old.managedBy).startsWith("AJ-legacy-default") || old.managedBy === "AJ-local-runtime";
        if (config.routes[host] && !isManagedLegacy) continue; // Preserve externally managed routes.
        config.routes[host] = {
            ...old,
            targetHost: old.targetHost || "127.0.0.1",
            targetPort: Number(old.targetPort || backendPort),
            tlsKey: frontendKey,
            tlsCert: frontendCert,
            upstreamHostHeader: old.upstreamHostHeader || `localhost:${backendPort}`,
            websocketHostHeader: old.websocketHostHeader || hostname,
            websocketPaths: Array.isArray(old.websocketPaths) ? old.websocketPaths : ["/ws/market"],
            managedBy: "AJ-local-runtime"
        };
    }
    config.version = config.version || 1;
    config.updatedAt = new Date().toISOString();
    fs.mkdirSync(path.dirname(routeFile), { recursive: true });
    const tmp = `${routeFile}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(config, null, 2) + "\n", { mode: 0o600 });
    fs.renameSync(tmp, routeFile);
    // Console output disabled; managed proxy routes are still updated.
}
try {
    const hostname = resolveHostname();
    const openssl = findOpenSSL();
    ensurePair(openssl, hostname,
        path.join(CERT_ROOT, `${hostname}-key.pem`),
        path.join(CERT_ROOT, `${hostname}.pem`), "frontend");
    ensurePair(openssl, hostname,
        path.join(BACKEND_TLS_DIR, `${hostname}-tls-key.pem`),
        path.join(BACKEND_TLS_DIR, `${hostname}-tls-cert.pem`), "backend");
    updateManagedProxyRoutes(hostname);
    // Console output disabled; certificate root remains unchanged.
    // Console output disabled; runtime certificates remain local-only.
    // Console output disabled; certificate trust behavior is unchanged.
} catch (error) {
    console.error(`[LOCAL TLS ERROR] ${error?.message || error}`);
    process.exitCode = 1;
}
