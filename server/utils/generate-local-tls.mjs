#!/usr/bin/env node
"use strict";

/**
 * AJ Institutional — per-clone local TLS material generator.
 *
 * Creates a unique self-signed certificate for this checkout. The private key
 * is runtime material and must never be committed or copied between clones.
 *
 * Output:
 *   server/.aj-runtime/tls/local-key.pem
 *   server/.aj-runtime/tls/local-cert.pem
 *
 * This certificate is for local/private HTTPS only. Public HTTPS (including
 * Binder) must terminate at the hosting platform's trusted ingress.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const UTILS_DIR = path.dirname(fileURLToPath(import.meta.url));
const SERVER_DIR = path.resolve(UTILS_DIR, "..");
const PROJECT_ROOT = path.resolve(SERVER_DIR, "..");
const TLS_DIR = path.join(SERVER_DIR, ".aj-runtime", "tls");
const KEY_FILE = path.join(TLS_DIR, "local-key.pem");
const CERT_FILE = path.join(TLS_DIR, "local-cert.pem");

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
    fs.mkdirSync(TLS_DIR, { recursive: true, mode: 0o700 });

    // Keep an existing complete pair stable across repeated builds. If only
    // one file exists, replace the incomplete pair rather than using a mismatch.
    if (fs.existsSync(KEY_FILE) && fs.existsSync(CERT_FILE)) {
        console.log("[LOCAL TLS] Existing per-clone certificate found; keeping it.");
        console.log(`[LOCAL TLS] Certificate: ${path.relative(PROJECT_ROOT, CERT_FILE)}`);
        return;
    }
    for (const file of [KEY_FILE, CERT_FILE]) {
        try { fs.rmSync(file, { force: true }); } catch {}
    }

    const openssl = findOpenSSL();
    const args = [
        "req", "-x509", "-newkey", "rsa:2048", "-sha256",
        "-nodes", "-days", "365",
        "-keyout", KEY_FILE,
        "-out", CERT_FILE,
        "-subj", "/CN=AJ-Institutional-Local",
        "-addext", "subjectAltName=DNS:localhost,DNS:*.localhost,IP:127.0.0.1,IP:::1",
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
            `OpenSSL certificate generation failed.\n${result.stderr || result.stdout || result.error?.message || "Unknown OpenSSL error"}`
        );
    }

    if (!fs.existsSync(KEY_FILE) || !fs.existsSync(CERT_FILE)) {
        throw new Error("OpenSSL completed but the local TLS key/certificate pair is incomplete.");
    }
    try { fs.chmodSync(KEY_FILE, 0o600); } catch {}
    try { fs.chmodSync(CERT_FILE, 0o644); } catch {}

    console.log("[LOCAL TLS] Generated a unique TLS key and self-signed certificate for this clone.");
    console.log(`[LOCAL TLS] Private key: ${path.relative(PROJECT_ROOT, KEY_FILE)}`);
    console.log(`[LOCAL TLS] Certificate: ${path.relative(PROJECT_ROOT, CERT_FILE)}`);
    console.log("[LOCAL TLS] These files are local runtime material; do not commit or distribute them.");
}

try {
    generate();
} catch (error) {
    console.error(`[LOCAL TLS ERROR] ${error?.message || error}`);
    process.exitCode = 1;
}
