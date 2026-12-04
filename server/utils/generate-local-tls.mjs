#!/usr/bin/env node
"use strict";

/**
 * AJ Institutional — per-clone local TLS material generator.
 *
 * Creates a unique self-signed certificate for this checkout. The private key
 * is runtime material and must never be committed or copied between clones.
 *
 * Output:
 *   server/.aj-runtime/tls/<hostname>-local-key.pem
 *   server/.aj-runtime/tls/<hostname>-local-cert.pem
 *
 * This certificate is for local/private HTTPS only. Public HTTPS must use a
 * certificate issued by a publicly trusted CA at the public ingress.
 */
import fs from "node:fs";
import path from "node:path";
import net from "node:net";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const UTILS_DIR = path.dirname(fileURLToPath(import.meta.url));
const SERVER_DIR = path.resolve(UTILS_DIR, "..");
const PROJECT_ROOT = path.resolve(SERVER_DIR, "..");
const TLS_DIR = path.join(SERVER_DIR, ".aj-runtime", "tls");

function readDotEnvValue(name) {
    const envFile = path.join(PROJECT_ROOT, ".env");
    if (!fs.existsSync(envFile)) return "";
    try {
        const contents = fs.readFileSync(envFile, "utf8");
        const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        const match = contents.match(new RegExp(`^\\s*(?:export\\s+)?${escaped}\\s*=\\s*(.*?)\\s*$`, "m"));
        if (!match) return "";
        return match[1].replace(/^(['"])(.*)\1$/, "$2").trim();
    } catch {
        return "";
    }
}

function isValidHostname(candidate) {
    const hostname = String(candidate || "")
        .trim()
        .toLowerCase()
        .replace(/^\[|\]$/g, "")
        .replace(/\.$/, "");

    if (!hostname || /[\s/\\,;]/.test(hostname) || hostname.includes("..")) return "";
    if (net.isIP(hostname) !== 0) return hostname;

    const labels = hostname.split(".");
    if (hostname.length > 253 || labels.some(label =>
        !label || label.length > 63 ||
        !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(label)
    )) return "";
    return hostname;
}

function hostnameFromCandidate(candidate) {
    const value = String(candidate || "").trim();
    if (!value) return "";

    // A URL must be parsed as a URL before any hostname validation.
    if (/^https?:\/\//i.test(value)) {
        try {
            return isValidHostname(new URL(value).hostname);
        } catch {
            return "";
        }
    }

    // Support host:port, but do not strip an IPv6 literal's colons.
    if (net.isIP(value) === 0) {
        return isValidHostname(value.replace(/:\d+$/, ""));
    }
    return isValidHostname(value);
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

    // Common project configuration can contain values such as
    // "ajtrade.in,https". Split on actual whitespace, commas and semicolons.
    // Do not use /[;,\\s]+/ here: that incorrectly treats the letter "s"
    // as a separator and can turn "https://..." into the hostname "http".
    const candidates = raw.split(/[;,\s]+/).filter(Boolean);
    for (const candidate of candidates) {
        const hostname = hostnameFromCandidate(candidate);
        if (hostname) return hostname;
    }

    if (!raw) return "localhost";
    throw new Error(`No valid DNS hostname or IP address found in AJ_PUBLIC_HOST/AJ_PUBLIC_ORIGIN: ${raw}`);
}

function filenameSlug(hostname) {
    // Preserve DNS dots and hyphens: ajalgohomes.in -> ajalgohomes.in-local-key.pem.
    return hostname.replace(/[^a-z0-9.-]/g, "-").replace(/^\.+|\.+$/g, "");
}

function findOpenSSL() {
    const candidates = [
        process.env.OPENSSL_BIN,
        "openssl",
        ...(process.platform === "win32" ? [
            path.join(process.env.ProgramFiles || "C:\\Program Files", "Git", "usr", "bin", "openssl.exe"),
            path.join(process.env.ProgramFiles || "C:\\Program Files", "OpenSSL-Win64", "bin", "openssl.exe"),
            path.join(process.env["ProgramFiles(x86)"] || "C:\\Program Files (x86)", "OpenSSL-Win64", "bin", "openssl.exe")
        ] : ["/usr/bin/openssl", "/usr/local/bin/openssl"])
    ].filter(Boolean);

    for (const candidate of candidates) {
        const result = spawnSync(candidate, ["version"], { encoding: "utf8", windowsHide: true });
        if (result.status === 0) return candidate;
    }
    throw new Error(
        "OpenSSL was not found. Install OpenSSL or set OPENSSL_BIN to its executable path."
    );
}

function generate() {
    const hostname = resolveHostname();
    const slug = filenameSlug(hostname);
    if (!slug) throw new Error("Hostname produced an empty local TLS filename.");

    const KEY_FILE = path.join(TLS_DIR, `${slug}.local-key.pem`);
    const CERT_FILE = path.join(TLS_DIR, `${slug}.local-cert.pem`);
    fs.mkdirSync(TLS_DIR, { recursive: true, mode: 0o700 });

    // Keep an existing complete pair for this exact hostname stable across
    // repeated builds. A partial pair is removed and regenerated as a pair.
    const hasExistingPair =
        fs.existsSync(KEY_FILE) &&
        fs.existsSync(CERT_FILE) &&
        fs.statSync(KEY_FILE).size > 0 &&
        fs.statSync(CERT_FILE).size > 0;

    if (hasExistingPair) {
        console.log(`[LOCAL TLS] Existing hostname-specific certificate pair for ${hostname} found; skipping generation.`);
        console.log(`[LOCAL TLS] Private key: ${path.relative(PROJECT_ROOT, KEY_FILE)}`);
        console.log(`[LOCAL TLS] Certificate: ${path.relative(PROJECT_ROOT, CERT_FILE)}`);
        return;
    }
    for (const file of [KEY_FILE, CERT_FILE]) {
        try { fs.rmSync(file, { force: true }); } catch {}
    }

    const openssl = findOpenSSL();
    const san = net.isIP(hostname) === 4
        ? `IP:${hostname},DNS:localhost,IP:127.0.0.1,IP:::1`
        : net.isIP(hostname) === 6
            ? `IP:${hostname},DNS:localhost,IP:127.0.0.1,IP:::1`
            : `DNS:${hostname},DNS:localhost,DNS:*.localhost,IP:127.0.0.1,IP:::1`;

    const args = [
        "req", "-x509", "-newkey", "rsa:2048", "-sha256",
        "-nodes", "-days", "365",
        "-keyout", KEY_FILE,
        "-out", CERT_FILE,
        "-subj", `/CN=${hostname}`,
        "-addext", `subjectAltName=${san}`,
        "-addext", "extendedKeyUsage=serverAuth"
    ];
    const result = spawnSync(openssl, args, {
        cwd: PROJECT_ROOT,
        encoding: "utf8",
        windowsHide: true,
        maxBuffer: 2 * 1024 * 1024
    });
    if (result.status !== 0) {
        try { fs.rmSync(KEY_FILE, { force: true }); } catch {}
        try { fs.rmSync(CERT_FILE, { force: true }); } catch {}
        throw new Error(
            `OpenSSL certificate generation failed.\\n${result.stderr || result.stdout || result.error?.message || "Unknown OpenSSL error"}`
        );
    }

    if (!fs.existsSync(KEY_FILE) || !fs.existsSync(CERT_FILE)) {
        throw new Error("OpenSSL completed but the hostname-specific local TLS key/certificate pair is incomplete.");
    }
    try { fs.chmodSync(KEY_FILE, 0o600); } catch {}
    try { fs.chmodSync(CERT_FILE, 0o644); } catch {}

    // Remove the old generic pair only after the new hostname-specific pair
    // has been generated successfully. Never leave the app pointed at stale
    // generic filenames.
    for (const legacyFile of [
        path.join(TLS_DIR, "local-key.pem"),
        path.join(TLS_DIR, "local-cert.pem")
    ]) {
        try { fs.rmSync(legacyFile, { force: true }); } catch {}
    }

    console.log(`[LOCAL TLS] Generated a unique self-signed certificate for hostname: ${hostname}`);
    console.log(`[LOCAL TLS] Private key: ${path.relative(PROJECT_ROOT, KEY_FILE)}`);
    console.log(`[LOCAL TLS] Certificate: ${path.relative(PROJECT_ROOT, CERT_FILE)}`);
    console.log("[LOCAL TLS] These files are local runtime material; do not commit or distribute them.");
    console.log("[LOCAL TLS] Self-signed local TLS is not a publicly trusted production certificate.");
}

try {
    generate();
} catch (error) {
    console.error(`[LOCAL TLS ERROR] ${error?.message || error}`);
    process.exitCode = 1;
}
