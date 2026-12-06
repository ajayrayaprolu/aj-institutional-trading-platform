/*
 * AJ Institutional Production Server Startup .
 * Cross-platform: Windows and Linux (Node.js 18+).
 *  File " .\start-production.js
 *
 * Commands:
 *   node ajalgohomes -start production
 *   node ajalgohomes -status
 *
 * The HTTPS proxy is deliberately independent from the backend supervisor.
 * Stop only terminates the recorded production supervisor tree; it NEVER
 * terminates a shared HTTPS proxy or an unrecognized Node.js process.
 */
 
import { spawn } from "node:child_process";
import https from "node:https";
import path from "node:path";
import fs from "node:fs";
import dotenv from "dotenv";

const ROOT = process.cwd();
dotenv.config({ path: path.join(ROOT, ".env"), quiet: true });

const DIST_INDEX = path.join(ROOT, "dist", "index.html");
const RUNTIME_TLS_DIR = path.join(ROOT, "server", ".runtime-cert", "tls");

for (const file of [DIST_INDEX]) {
    if (!fs.existsSync(file)) {
        console.error(`[PRODUCTION] Required file missing: ${path.relative(ROOT, file)}`);
        process.exit(1);
    }
}

const env = {
    ...process.env,
    AJ_INSTITUTIONAL_ROOT: ROOT,
    AJ_INSTITUTIONAL_BACKEND_PORT: "3001",
    PORT: "3001",
    BACKEND_HOST: "127.0.0.1",
    AJ_RUNTIME_TLS_DIR: RUNTIME_TLS_DIR,
    // Prevent repeated dotenv "injected env" banners from backend modules.
    DOTENV_CONFIG_QUIET: "true"
};

const children = [];
let stopping = false;

function start(label, args, childEnv = env) {
    const child = spawn(process.execPath, args, {
        cwd: ROOT,
        env: childEnv,
        stdio: "inherit",
        windowsHide: true
    });
    child.on("exit", (code, signal) => {
        if (!stopping) {
            console.error(`[PRODUCTION] ${label} exited (code=${code}, signal=${signal}).`);
            stop(code || 1);
        }
    });
    children.push(child);
    return child;
}

function stop(exitCode = 0) {
    if (stopping) return;
    stopping = true;
    for (const child of children) {
        if (!child.killed) {
            try { child.kill("SIGTERM"); } catch {}
        }
    }
    setTimeout(() => process.exit(exitCode), 700);
}

function request(url) {
    return new Promise((resolve) => {
        const req = https.get(url, { rejectUnauthorized: false, timeout: 5000 }, (res) => {
            let body = "";
            res.setEncoding("utf8");
            res.on("data", chunk => { body += chunk; });
            res.on("end", () => resolve({
                ok: res.statusCode >= 200 && res.statusCode < 300,
                status: res.statusCode,
                contentType: String(res.headers["content-type"] || ""),
                body
            }));
        });
        req.on("timeout", () => req.destroy(new Error("request timeout")));
        req.on("error", () => resolve({ ok: false, status: 0, contentType: "", body: "" }));
    });
}

async function waitFor(label, url, timeoutMs, validate = result => result.ok) {
    const deadline = Date.now() + timeoutMs;
    let last = null;
    while (Date.now() < deadline) {
        if (stopping) throw new Error("Startup interrupted.");
        last = await request(url);
        if (validate(last)) {
            console.log(`[PRODUCTION] ${label} READY (${url})`);
            return last;
        }
        await new Promise(resolve => setTimeout(resolve, 1000));
    }
    throw new Error(`[PRODUCTION] ${label} did not become ready. Last status: ${last?.status ?? "no response"}`);
}

process.on("SIGINT", () => stop(0));
process.on("SIGTERM", () => stop(0));

try {
    // ajalgohomes prepares hostname-specific certificates before launching
    // this detached supervisor. Avoid running the same generator a second time.
    // Direct invocation remains supported and performs TLS preparation here.
    if (process.env.AJ_TLS_ALREADY_PREPARED !== "1") {
        const tlsGenerator = path.join(ROOT, "server", "utils", "generate-local-tls.mjs");
        const tlsResult = spawn(process.execPath, [tlsGenerator], {
            cwd: ROOT,
            env: {
                ...env,
                AJ_PUBLIC_ORIGIN: process.env.AJ_PUBLIC_ORIGIN || env.AJ_PUBLIC_ORIGIN || "https://localhost"
            },
            stdio: "ignore",
            windowsHide: true
        });
        await new Promise((resolve, reject) => {
            tlsResult.on("error", reject);
            tlsResult.on("exit", code => code === 0
                ? resolve()
                : reject(new Error(`Local TLS generation failed (exit ${code}).`)));
        });
    }
    // Console output disabled; Express backend still starts immediately below.
    start("BACKEND", [path.join(ROOT, "server", "index.js")]);
    await waitFor("Express backend health", "https://127.0.0.1:3001/health", 300000);

    const backendOnly = process.env.AJ_BACKEND_ONLY === "1";
    // Backend-only mode deliberately leaves TCP 443 and all proxy processes untouched.
    if (backendOnly) {
        console.log("[PRODUCTION] AJ_BACKEND_ONLY=1 detected — backend is running without starting or waiting for the HTTPS proxy.");
    } else {
        // Check if an external proxy is already managing HTTPS ingress (e.g., ajalgohomes shared proxy)
        const useExternalProxy = process.env.AJ_PROXY_EXTERNAL === "1";
        if (!useExternalProxy) {
            console.log("[PRODUCTION] Starting HTTPS reverse proxy on port 443.");
            start("PROXY", [path.join(ROOT, "proxy-server.js")], {
                ...env,
                PROXY_HOST: process.env.PROXY_HOST || "0.0.0.0"
            });

            await waitFor(
                "Production frontend through proxy",
                "https://127.0.0.1/",
                30000,
                result => result.ok && result.contentType.toLowerCase().includes("text/html")
            );
        } else {
            console.log("[PRODUCTION] AJ_PROXY_EXTERNAL=1 detected — skipping local proxy startup; using shared HTTPS ingress.");
            // Still verify the frontend is reachable through the external proxy.
            await waitFor(
                "Production frontend through external proxy",
                "https://127.0.0.1/",
                30000,
                result => result.ok && result.contentType.toLowerCase().includes("text/html")
            );
        }
    }

    console.log("");
    console.log("==============================================");
    if (backendOnly) {
        console.log(" AJ INSTITUTIONAL BACKEND-ONLY READY");
        console.log("==============================================");
        console.log("Backend  : https://127.0.0.1:3001");
        console.log("Health   : https://127.0.0.1:3001/health");
        console.log("Proxy    : NOT STARTED OR MODIFIED");
        console.log("Vite     : NOT RUNNING");
        console.log("Use node ajalgohomes -stop backend to stop the backend.");
    } else {
        console.log(" AJ INSTITUTIONAL PRODUCTION RUNTIME READY");
        console.log("==============================================");
        console.log("Frontend : https://localhost/");
        console.log("Backend  : https://127.0.0.1:3001");
        console.log("Health   : https://127.0.0.1:3001/health");
        console.log("Vite     : NOT RUNNING");
        console.log("Market WS: wss://<host>/ws/market -> backend:3001");
        console.log("Use node ajalgohomes -stop to stop the production backend.");
    }
    console.log("==============================================");
} catch (error) {
    console.error(error?.stack || error);
    stop(1);
}
