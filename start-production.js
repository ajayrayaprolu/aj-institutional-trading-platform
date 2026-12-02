import { spawn } from "node:child_process";
import https from "node:https";
import path from "node:path";
import fs from "node:fs";
import dotenv from "dotenv";

const ROOT = process.cwd();
dotenv.config({ path: path.join(ROOT, ".env") });

const DIST_INDEX = path.join(ROOT, "dist", "index.html");
const TLS_KEY = path.join(ROOT, "certs", "ajtrade-key.pem");
const TLS_CERT = path.join(ROOT, "certs", "ajtrade.pem");

for (const file of [DIST_INDEX, TLS_KEY, TLS_CERT]) {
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
    BACKEND_HOST: "127.0.0.1"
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
    console.log("[PRODUCTION] Starting Express backend only; Vite is not started.");
    start("BACKEND", [path.join(ROOT, "server", "index.js")]);
    await waitFor("Express backend health", "https://127.0.0.1:3001/health", 300000);

    // Check if an external proxy is already managing HTTPS ingress (e.g., AJ-server.js shared proxy)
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
        // Still verify the frontend is reachable through the external proxy
        await waitFor(
            "Production frontend through external proxy",
            "https://127.0.0.1/",
            30000,
            result => result.ok && result.contentType.toLowerCase().includes("text/html")
        );
    }

    console.log("");
    console.log("==============================================");
    console.log(" AJ INSTITUTIONAL PRODUCTION RUNTIME READY");
    console.log("==============================================");
    console.log("Frontend : https://localhost/");
    console.log("Backend  : https://127.0.0.1:3001");
    console.log("Health   : https://127.0.0.1:3001/health");
    console.log("Vite     : NOT RUNNING");
    console.log("Market WS: wss://<host>/ws/market -> backend:3001");
    console.log("Press Ctrl+C to stop both production processes.");
    console.log("==============================================");
} catch (error) {
    console.error(error?.stack || error);
    stop(1);
}