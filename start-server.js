//======================================================
// AJ-INSTITUTIONAL SERVER STARTUP
// File: C:\AI-Institutional\start-server.js
//
// Startup order:
//   1. Clean up existing Node.js listeners on required ports
//   2. Start backend and verify HTTPS
//   3. Start Vite and verify HTTPS
//   4. Start proxy and verify HTTPS
//   5. Display the ready banner
//   6. Open broker login routes
//
// Complete subprocess logs:
//   .logs\backend.log
//   .logs\vite.log
//   .logs\proxy.log
//
// Delta Exchange:
//   No startup status checks or automatic login popup.
//   Existing backend session and master-data workflow unchanged.
//======================================================

import { randomBytes } from "node:crypto";
import { spawn, execFileSync } from "node:child_process";
import {
    appendFileSync,
    createWriteStream,
    mkdirSync,
    truncateSync,
    writeFileSync
} from "node:fs";
import path from "node:path";
import https from "node:https";
import axios from "axios";
import dotenv from "dotenv";
import "./server/utils/singleLineConsole.js";

//------------------------------------------------------
// CONFIGURATION
//------------------------------------------------------

const root = process.cwd();
dotenv.config({ path: path.join(root, ".env") });
const logDir = path.join(root, ".logs");

const PORTS_TO_CLEAN = [3001, 5173, 443];

const BACKEND_URL = `https://${process.env.BACKEND_HOST || "localhost"}:3001`;
const VITE_URL = `https://${process.env.VITE_HOST || "localhost"}:5173`;
const PROXY_URL = `https://${process.env.PROXY_HOST || "ajtrade.in"}`;

// Per-run, short-lived nonces let the local startup launcher initiate OAuth
// without copying the browser's AJ app cookie into a script or log.
const STARTUP_OAUTH_NONCE_EXPIRES = Date.now() + 20 * 60 * 1000;
process.env.AJ_STARTUP_OAUTH_NONCE_EXPIRES = String(STARTUP_OAUTH_NONCE_EXPIRES);
for (const broker of ["ZERODHA", "ALICEBLUE", "FYERS"]) {
    process.env["AJ_STARTUP_OAUTH_NONCE_" + broker] = randomBytes(32).toString("hex");
}

const BACKEND_HEALTH_URL = `${BACKEND_URL}/health`;

const BACKEND_TIMEOUT_MS = 300000;
const SERVICE_TIMEOUT_MS = 30000;
const RETRY_INTERVAL_MS = 500;

mkdirSync(logDir, { recursive: true });

const npmCli = process.env.npm_execpath;

if (!npmCli) {
    console.error(
        "[STARTUP ERROR] Run this application using npm run server."
    );
    process.exit(1);
}

//------------------------------------------------------
// PROCESS TRACKING
//------------------------------------------------------

const children = [];
const logStreams = [];

let shuttingDown = false;

const ANSI_GREEN = "\x1b[32m";
const ANSI_RED = "\x1b[31m";
const ANSI_RESET = "\x1b[0m";

const shownAliceBlueSyncDone = new Set();

// Vite LAN URL is captured and shown in the final services summary.
let viteNetworkUrl = "";

function showConsoleLine(originalLine) {
    let line = originalLine;

    // Display each AliceBlue completion message only once per server run.
    const syncMatch = line.match(
        /^\s*\[ALICEBLUE SYNC\]\s*(intraday|daily \(EOD\)): done\./i
    );

    if (syncMatch) {
        const label = syncMatch[1].toLowerCase();

        if (shownAliceBlueSyncDone.has(label)) {
            return;
        }

        shownAliceBlueSyncDone.add(label);
        line = `[ALICEBLUE SYNC] ${syncMatch[1]}: done.`;
    }

    const isFailure =
        /\b(ERROR|FAILED|FAILURE|FATAL|EXCEPTION)\b/i.test(line) ||
        /\bfetch failed\b/i.test(line);

    const isSuccess =
        /\b(READY|LOADED|CONNECTED|LISTENING|DONE|SUCCESSFUL)\b/i.test(line);

    if (isFailure) {
        console.log(`${ANSI_RED}${line}${ANSI_RESET}`);
    } else if (isSuccess) {
        console.log(`${ANSI_GREEN}${line}${ANSI_RESET}`);
    } else {
        console.log(line);
    }
}

//------------------------------------------------------
// QUIETLY FIND EXISTING LISTENERS
//
// Windows: inspect owners of the required TCP ports.
// Node.js listeners are stopped before startup.
// Non-Node listeners are not killed.
//------------------------------------------------------

function getWindowsPortListeners() {
    const script = `
        $ports = @(${PORTS_TO_CLEAN.join(",")})
        $items = @(
            foreach ($port in $ports) {
                Get-NetTCPConnection -LocalPort $port -ErrorAction SilentlyContinue |
                Select-Object -ExpandProperty OwningProcess -Unique |
                ForEach-Object {
                    $proc = Get-CimInstance Win32_Process -Filter "ProcessId = $_" -ErrorAction SilentlyContinue

                    if ($null -ne $proc) {
                        [PSCustomObject]@{
                            Pid = [int]$proc.ProcessId
                            Name = [string]$proc.Name
                            CommandLine = [string]$proc.CommandLine
                        }
                    }
                }
            }
        )
        ConvertTo-Json -InputObject $items -Compress
    `;

    const output = execFileSync(
        "powershell.exe",
        [
            "-NoProfile",
            "-NonInteractive",
            "-ExecutionPolicy",
            "Bypass",
            "-Command",
            script
        ],
        {
            cwd: root,
            encoding: "utf8",
            windowsHide: true,
            stdio: ["ignore", "pipe", "pipe"]
        }
    ).trim();

    if (!output) {
        return [];
    }

    const parsed = JSON.parse(output);
    const items = Array.isArray(parsed) ? parsed : [parsed];

    // Windows can report PID 0 (System Idle Process) for a port entry.
    // Never treat PID 0 as a process to terminate; real port conflicts are
    // still checked and will surface through the service readiness checks.
    return items.filter(item => Number(item?.Pid) > 0);
}

function getPortForPid(pid) {
    const script = `
        $pidToFind = ${Number(pid)}
        $ports = @(${PORTS_TO_CLEAN.join(",")})
        $result = @(
            foreach ($port in $ports) {
                Get-NetTCPConnection -LocalPort $port -ErrorAction SilentlyContinue |
                Where-Object { $_.OwningProcess -eq $pidToFind } |
                Select-Object -ExpandProperty LocalPort -Unique
            }
        )
        ConvertTo-Json -InputObject $result -Compress
    `;

    const output = execFileSync(
        "powershell.exe",
        [
            "-NoProfile",
            "-NonInteractive",
            "-ExecutionPolicy",
            "Bypass",
            "-Command",
            script
        ],
        {
            cwd: root,
            encoding: "utf8",
            windowsHide: true,
            stdio: ["ignore", "pipe", "pipe"]
        }
    ).trim();

    if (!output) {
        return [];
    }

    const parsed = JSON.parse(output);
    const values = Array.isArray(parsed) ? parsed : [parsed];

    return values.map(Number);
}

function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

async function cleanupOccupiedPorts() {
    // Automatic port cleanup is Windows-specific.
    if (process.platform !== "win32") {
        return;
    }

    let listeners;

    try {
        listeners = getWindowsPortListeners();
    } catch {
        throw new Error(
            "Unable to inspect occupied ports. " +
            "Check Windows PowerShell permissions and retry."
        );
    }

    if (listeners.length === 0) {
        return;
    }

    const blockers = listeners.filter(
        item => !/^node\.exe$/i.test(item.Name ?? "")
    );

    if (blockers.length > 0) {
        const details = blockers
            .map(item => `${item.Name} (PID ${item.Pid})`)
            .join(", ");

        throw new Error(
            "A required port is occupied by a non-Node process: " +
            `${details}. Stop that service manually and retry.`
        );
    }

    // Stop each existing Node.js listener and its child processes.
    const pids = [
        ...new Set(
            listeners
                .map(item => Number(item.Pid))
                .filter(pid => Number.isInteger(pid) && pid > 0)
        )
    ];

    for (const pid of pids) {
        // Never terminate this startup process itself.
        if (pid === process.pid) {
            continue;
        }

        try {
            execFileSync(
                "taskkill.exe",
                ["/PID", String(pid), "/T", "/F"],
                {
                    cwd: root,
                    windowsHide: true,
                    stdio: "ignore"
                }
            );
        } catch {
            // The process may already have exited.
        }
    }

    // Give Windows time to release terminated listeners.
    const deadline = Date.now() + 10000;

    while (Date.now() < deadline) {
        let remaining;

        try {
            remaining = getWindowsPortListeners();
        } catch {
            throw new Error(
                "Unable to verify port cleanup. Startup aborted."
            );
        }

        if (remaining.length === 0) {
            return;
        }

        await sleep(250);
    }

    let remaining;

    try {
        remaining = getWindowsPortListeners();
    } catch {
        throw new Error(
            "Unable to verify that required ports were released."
        );
    }

    if (remaining.length > 0) {
        const details = remaining
            .map(item => `${item.Name} (PID ${item.Pid})`)
            .join(", ");

        throw new Error(
            `Unable to release required ports: ${details}`
        );
    }
}

//------------------------------------------------------
// SELECTED CONSOLE OUTPUT
//
// Full subprocess output is written to log files.
// Delta Exchange output is intentionally excluded from
// the selected broker/master status console filters.
// Its backend workflow remains unchanged.
//------------------------------------------------------

function shouldShowOnConsole(line) {
    // Keep Nodemon diagnostics in .logs\backend.log, not the startup console.
    // Remove terminal color codes before filtering child-process output.
    line = String(line).replace(/\x1B\[[0-?]*[ -/]*[@-~]/g, "").replace(/^\uFEFF/, "").trimStart();
    if (/^\[nodemon\]/i.test(line)) return false;
    // AJ_CONSOLE_QUIET_V1 BEGIN -- proxy/connection noise stays in .logs\*.log, never on the console
    if (/\[vite\]\s*http proxy error:/i.test(line)) return false;
    if (/^(?:Aggregate)?Error\b.*\bECONN(?:RESET|REFUSED|ABORTED)\b/i.test(line)) return false;
    if (/^at\s+(?:internalConnectMultiple|afterConnectMultiple|TCPConnectWrap|Socket\.|Object\.onceWrapper)/i.test(line)) return false;
    if (/^\[PROXY[^\]]*ERROR\]/i.test(line)) return false;
    // AJ_CONSOLE_QUIET_V1 END
    // Replace raw Vite Local/Network output with the curated services summary.
    if (/^\s*(?:➜\s*)?(?:Local|Network)\s*:/i.test(line)) return false;

    // Vite proxy errors (HTTP + WS) are written to .logs\proxy.log by the
    // configured proxy error handler. They must never flood the startup console.
    if (/^\[vite\]\s*http proxy error:/i.test(line)) return false;
    if (/^\[PROXY WS (?:UPSTREAM SOCKET ERROR|ERROR)\]/i.test(line)) return false;
    if (/^\[PROXY WS ERROR\]/i.test(line)) return false;
    if (/^\[PROXY TLS SOCKET ERROR\]/i.test(line)) return false;

    // These messages remain in .logs\backend.log because captureOutput()
    // writes each chunk before calling shouldShowOnConsole().
    // Keep repetitive/noisy diagnostics out of the startup terminal.
    if (/^\[INDSTOCKS REFRESH\]/i.test(line)) return false;
    if (/^\[ALICEBLUE HISTORY\].*fetchAndCacheLive failed \(non-session-expired\):/i.test(line)) return false;
    if (/^ZERODHA MASTER CONTRACT DOWNLOAD$/i.test(line)) return false;
    if (/^\[ZERODHA CANDLE DB\] FYERS fallback succeeded, but Zerodha instrument was not found\. SQLite persistence skipped:/i.test(line)) return false;

    return (
        /\[STARTUP\]/i.test(line) ||
        /\[PROXY\]/i.test(line) ||
        /\[BACKEND\]/i.test(line) ||
        /\[FYERS\]|\[ALICEBLUE\]|\[ZERODHA\]|\[INDSTOCKS\]/i.test(line) ||
        /MARKET.?DATA/i.test(line) ||
        /MASTER.?CONTRACT/i.test(line) ||
        /INSTRUMENT.?MASTER/i.test(line) ||
        /INSTRUMENT.?CACHE/i.test(line) ||
        /INSTRUMENT.?SYNCHRON/i.test(line) ||
        /VITE\s+v\d/i.test(line) ||
        /press\s+h\s*\+\s*enter/i.test(line) ||
        /BROKER.*(READY|LOADED|CONNECTED|FAILED|ERROR)/i.test(line) ||
        /(?:FYERS|ALICEBLUE|ZERODHA|INDSTOCKS).*?(?:MASTER|INSTRUMENT|CONTRACT|READY|LOADED|CONNECTED|FAILED|ERROR)/i.test(line) ||
        /(?:MASTER|INSTRUMENT|CONTRACT).*?(?:FYERS|ALICEBLUE|ZERODHA|INDSTOCKS)/i.test(line) ||
        /SERVICES READY/i.test(line) ||
        /LISTENING/i.test(line) ||
        /DEP0190/i.test(line) ||
        /\bWARN(?:ING)?\b/i.test(line) ||
        /\bERROR\b/i.test(line) ||
        /\bFATAL\b/i.test(line)
    );
}

//------------------------------------------------------
// CAPTURE OUTPUT
//------------------------------------------------------

function captureOutput(stream, log, processName) {
    let pending = "";

    stream.on("data", chunk => {
        const output = chunk.toString();

        log.write(output);

        pending += output;

        const lines = pending.split(/\r?\n/);
        pending = lines.pop() ?? "";

        // Capture Vite's actual LAN URL for the final services summary.
        if (processName === "VITE") {
            for (const line of lines) {
                const clean = String(line).replace(/\x1B\[[0-?]*[ -/]*[@-~]/g, "").replace(/^\uFEFF/, "").trimStart();
                const networkMatch = clean.match(/Network\s*:\s*(https?:\/\/\S+)/i);
                if (networkMatch) viteNetworkUrl = networkMatch[1].replace(/[),]+$/, "");
            }
        }

        // Backend stdout/stderr is always retained in .logs\backend.log.
        // Do not mirror backend diagnostics to the interactive terminal.
        if (processName !== "BACKEND") {
            for (const line of lines) {
                if (shouldShowOnConsole(line)) showConsoleLine(line);
            }
        }
    });

    stream.on("end", () => {
        if (processName !== "BACKEND" && pending && shouldShowOnConsole(pending)) showConsoleLine(pending);
        pending = "";
    });

    stream.on("error", error => {
        const message = `[${processName}] Output stream error: ${error.message}`;
        try { log.write(`\n${message}\n`); } catch {}
        if (processName !== "BACKEND") console.error(message);
    });
}

//------------------------------------------------------
// START A CHILD PROCESS
//------------------------------------------------------

function startProcess(name, args) {
    const logFile = path.join(
        logDir,
        `${name.toLowerCase()}.log`
    );

    let log;
    if (name === "BACKEND") {
        const maxLogBytes = 3 * 1024 * 1024;
        let currentLogBytes = 0;

        // Start each backend run with a clean log. Keep the file bounded by
        // truncating it in place once it reaches the requested size.
        writeFileSync(logFile, "", "utf8");
        log = {
            write(output) {
                const text = String(output);
                const bytes = Buffer.byteLength(text, "utf8");
                if (currentLogBytes + bytes >= maxLogBytes) {
                    truncateSync(logFile, 0);
                    currentLogBytes = 0;
                }
                appendFileSync(logFile, text, "utf8");
                currentLogBytes += bytes;
                return true;
            },
            end() {}
        };
    } else {
        log = createWriteStream(
            logFile,
            { flags: "a" }
        );
    }

    logStreams.push(log);

    const child = spawn(
        process.execPath,
        [npmCli, "--silent", ...args],
        {
            cwd: root,
            stdio: ["ignore", "pipe", "pipe"],
            windowsHide: true,
            shell: false
        }
    );

    captureOutput(child.stdout, log, name);
    captureOutput(child.stderr, log, name);

    child.on("error", error => {
        const message =
            `[${name}] Process start error: ` +
            `${error.stack ?? error.message}`;

        log.write(`\n${message}\n`);
        if (name !== "BACKEND") console.error(message);
    });

    child.on("exit", (code, signal) => {
        const message =
            `[${name}] Process exited: ` +
            `code=${code}, signal=${signal ?? "none"}`;

        log.write(`\n${message}\n`);

        if (!shuttingDown && name !== "BACKEND") {
            console.error(message);
        }
    });

    children.push({ name, child });

    return child;
}

//------------------------------------------------------
// WAIT FOR HTTPS
//------------------------------------------------------

function waitForHttps(url, name, timeoutMs) {
    return new Promise((resolve, reject) => {
        const started = Date.now();
        let settled = false;

        function finish(error) {
            if (settled) {
                return;
            }

            settled = true;

            if (error) {
                reject(error);
            } else {
                resolve();
            }
        }

        function retry(message) {
            if (settled) {
                return;
            }

            if (Date.now() - started >= timeoutMs) {
                finish(
                    new Error(
                        `${name} failed readiness check: ${message}`
                    )
                );

                return;
            }

            setTimeout(check, RETRY_INTERVAL_MS);
        }

        function check() {
            if (settled) {
                return;
            }

            const request = https.get(
                url,
                {
                    timeout: 2000,
                    rejectUnauthorized: false
                },
                response => {
                    const status = response.statusCode ?? 0;
                    response.resume();

                    if (status >= 200 && status < 400) {
                        finish();
                        return;
                    }

                    retry(`HTTP ${status}`);
                }
            );

            request.on("error", () => {
                retry("HTTPS endpoint not responding");
            });

            request.on("timeout", () => {
                request.destroy();
            });
        }

        check();
    });
}

//------------------------------------------------------
// OPEN URL IN DEFAULT BROWSER
//------------------------------------------------------

function getRunningFirefoxPath() {
    if (process.platform !== "win32") return "";
    try {
        return execFileSync(
            "powershell.exe",
            ["-NoProfile", "-NonInteractive", "-Command", "$p = Get-Process firefox -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty Path; if ($p) { [Console]::Write($p) }"] ,
            { cwd: root, encoding: "utf8", windowsHide: true, stdio: ["ignore", "pipe", "ignore"] }
        ).trim();
    } catch {
        return "";
    }
}

function openUrl(url) {
    let command;
    let args;

    if (process.platform === "win32") {
        const firefoxPath = getRunningFirefoxPath();
        if (firefoxPath) {
            command = firefoxPath;
            args = ["-new-tab", url];
            console.log("[STARTUP] Reusing the open Firefox profile for broker authorization.");
        } else {
            command = "cmd.exe";
            args = ["/d", "/c", "start", "", url];
        }
    } else if (process.platform === "darwin") {
        command = "open";
        args = [url];
    } else {
        command = "xdg-open";
        args = [url];
    }

    // Skip opening browser for ZERODHA during startup if auth nonce exists
    if (name === "BACKEND" && process.env.AJ_STARTUP_OAUTH_NONCE_ZERODHA) {
        console.log("[STARTUP] Skipping ZERODHA browser open - startup auth nonce configured.");
        command = "echo";
        args = ["STARTUP_NONCE=" + process.env.AJ_STARTUP_OAUTH_NONCE_ZERODHA];
    }

    const opener = spawn(command, args, {
        cwd: root,
        stdio: "ignore",
        windowsHide: true,
        shell: false
    });

    opener.on("error", error => {
        const message = "[STARTUP] Unable to open broker URL: " + error.message;
        console.error(message);
        const log = createWriteStream(path.join(logDir, "startup.log"), { flags: "a" });
        log.end(message + "\n");
    });
}

//------------------------------------------------------
// SHUTDOWN
//------------------------------------------------------

function stopAll() {
    shuttingDown = true;

    for (const { child } of children) {
        if (child.exitCode !== null || !child.pid) {
            continue;
        }

        if (process.platform === "win32") {
            try {
                execFileSync(
                    "taskkill.exe",
                    ["/PID", String(child.pid), "/T", "/F"],
                    {
                        cwd: root,
                        windowsHide: true,
                        stdio: "ignore"
                    }
                );
            } catch {
                // The process may already have exited.
            }
        } else {
            try {
                child.kill("SIGTERM");
            } catch {
                // The process may already have exited.
            }
        }
    }

    for (const log of logStreams) {
        if (!log.destroyed) {
            log.end();
        }
    }
}

process.on("SIGINT", () => {
    stopAll();
    process.exit(0);
});

process.on("SIGTERM", () => {
    stopAll();
    process.exit(0);
});

//------------------------------------------------------
// MAIN STARTUP SEQUENCE
//------------------------------------------------------

async function main() {
    try {
        // Remove stale Node.js listeners before starting services.
        await cleanupOccupiedPorts();

        console.log("[STARTUP] Starting BACKEND...");
        startProcess("BACKEND", ["run", "backend"]);

        await waitForHttps(
            BACKEND_HEALTH_URL,
            "Backend",
            BACKEND_TIMEOUT_MS
        );

        console.log("[STARTUP] BACKEND READY");

        console.log("[STARTUP] Starting VITE...");
        startProcess("VITE", ["run", "dev"]);

        await waitForHttps(
            VITE_URL,
            "Vite",
            SERVICE_TIMEOUT_MS
        );

        console.log("[STARTUP] VITE READY");

        console.log("[STARTUP] Starting PROXY...");
        startProcess("PROXY", ["run", "proxy"]);

        await waitForHttps(
            `${PROXY_URL}/`,
            "Proxy",
            SERVICE_TIMEOUT_MS
        );

        console.log("[STARTUP] PROXY READY");

        // All three services passed their HTTPS readiness checks.
        console.log("");
        console.log("========================================");
        console.log(" AJ-INSTITUTIONAL HTTPS SERVICES READY");
        console.log("========================================");
        const publicHost = new URL(PROXY_URL).hostname;
        const publicViteUrl = `https://${publicHost}:5173/`;
        console.log(`1. BACKEND API : ${BACKEND_URL}`);
        console.log(`2. PUBLIC APP  : ${PROXY_URL}`);
        console.log(`3. VITE DEV    : ${publicViteUrl}`);
        console.log(`4. LAN DEV     : ${viteNetworkUrl || "Not reported by Vite"}`);
        console.log("========================================");
        console.log("Frontend requests can now safely start.");
        console.log("========================================");
        console.log("");

        // Read-only API verification: no session writes, history requests, or orders.

function getIndStocksExpiryMs(value) {
    if (typeof value === "number" && Number.isFinite(value)) return value < 1e12 ? value * 1000 : value;
    if (typeof value === "string" && /^\d{10,13}$/.test(value.trim())) {
        const numeric = Number(value);
        return numeric < 1e12 ? numeric * 1000 : numeric;
    }
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : NaN;
}

async function getApiResult(url, headers) {
    try {
        const response = await axios.get(url, { headers, timeout: 8000, validateStatus: () => true });
        return { response };
    } catch (error) {
        return { errorCode: error?.code || "NETWORK_ERROR" };
    }
}

function apiFailureLabel(name, result) {
    if (!result.response) return "API UNREACHABLE (" + result.errorCode + ")";
    const status = result.response.status;
    const data = result.response.data;
    if (name === "ZERODHA" && /incorrect.*api_key.*access_token/i.test(String(data?.message ?? ""))) {
        return "API KEY OR ACCESS TOKEN REJECTED (HTTP " + status + ")";
    }
    if (name === "ALICEBLUE" && status === 401) return "SESSION TOKEN REJECTED (HTTP 401)";
    if (name === "FYERS" && Number(data?.code) === -16) return "TOKEN INVALID OR EXPIRED (provider code -16)";
    return "API REJECTED (HTTP " + status + ")";
}

let indstocks401RefreshAttempted = false;

async function verifyBrokerApis() {
    const results = [];

    // Check Zerodha using the new scoped session system
    try {
        const zerodhaToken = await import("./server/zerodha/token.js");
        const scope = { userId: "__platform_market_data__", tenantId: "platform", accountKey: "primary" };
        const session = zerodhaToken.getScopedSession(scope);
        if (!session?.accessToken) {
            results.push({ name: "ZERODHA", label: "SESSION MISSING / ACCESS TOKEN MISSING", ok: false });
        } else {
            const apiKey = session.apiKey || process.env.ZERODHA_API_KEY;
            if (!apiKey) results.push({ name: "ZERODHA", label: "CANNOT VERIFY (API KEY MISSING)", ok: false });
            else {
                const result = await getApiResult("https://api.kite.trade/user/profile", {
                    Authorization: "token " + apiKey + ":" + session.accessToken, "X-Kite-Version": "3"
                });
                const ok = result.response?.status >= 200 && result.response?.status < 300 && result.response?.data?.status === "success";
                results.push({ name: "ZERODHA", label: ok ? "API CONNECTED" : apiFailureLabel("ZERODHA", result), ok });
            }
        }
    } catch (error) {
        results.push({ name: "ZERODHA", label: "SQLITE TOKEN CHECK FAILED (" + String(error?.message || "UNKNOWN").slice(0, 100) + ")", ok: false });
    }

    // Check Alice Blue using the new scoped session system
    try {
        const aliceblueToken = await import("./server/aliceblue/token.js");
        const scope = { userId: "__platform_market_data__", tenantId: "platform", accountKey: "primary" };
        const session = aliceblueToken.getScopedSession(scope);
        if (!session?.userSession) {
            results.push({ name: "ALICEBLUE", label: "SESSION MISSING / USER SESSION MISSING", ok: false });
        } else {
            const result = await getApiResult("https://a3.aliceblueonline.com/open-api/od/v1/profile", {
                Authorization: "Bearer " + session.userSession
            });
            const data = result.response?.data;
            const providerStatus = String(data?.stat ?? data?.status ?? "").toLowerCase();
            const ok = result.response?.status >= 200 && result.response?.status < 300 &&
                (!providerStatus || providerStatus === "ok" || providerStatus === "success");
            results.push({ name: "ALICEBLUE", label: ok ? "API CONNECTED" : apiFailureLabel("ALICEBLUE", result), ok });
        }
    } catch (error) {
        results.push({ name: "ALICEBLUE", label: "SQLITE TOKEN CHECK FAILED (" + String(error?.message || "UNKNOWN").slice(0, 100) + ")", ok: false });
    }

    // Check Fyers using the new scoped session system
    try {
        const fyersToken = await import("./server/fyers/token.js");
        const scope = { userId: "__platform_market_data__", tenantId: "platform", accountKey: "primary" };
        const session = fyersToken.loadSession(scope);
        if (!session?.accessToken) {
            results.push({ name: "FYERS", label: "SESSION MISSING / ACCESS TOKEN MISSING", ok: false });
        } else {
            const appId = fyersToken.getAppId(scope);
            if (!appId) results.push({ name: "FYERS", label: "CANNOT VERIFY (APP ID MISSING)", ok: false });
            else {
                const result = await getApiResult("https://api-t1.fyers.in/api/v3/profile", {
                    Authorization: appId + ":" + session.accessToken
                });
                const ok = result.response?.status >= 200 && result.response?.status < 300 && String(result.response?.data?.s ?? "").toLowerCase() === "ok";
                results.push({ name: "FYERS", label: ok ? "API CONNECTED" : apiFailureLabel("FYERS", result), ok });
            }
        }
    } catch (error) {
        results.push({ name: "FYERS", label: "SQLITE TOKEN CHECK FAILED (" + String(error?.message || "UNKNOWN").slice(0, 100) + ")", ok: false });
    }

    // Check INDStocks using the new scoped session system
    try {
        const indstocksToken = await import("./server/indstocks/token.js");
        const scope = { userId: "__platform_market_data__", tenantId: "platform", accountKey: "primary" };
        const status = indstocksToken.getTokenStatus(scope);
        if (!status.configured) {
            results.push({ name: "INDSTOCKS", label: "PLATFORM CREDENTIALS NOT CONFIGURED", ok: false });
        } else if (!status.hasToken) {
            results.push({ name: "INDSTOCKS", label: "STARTUP-SCOPED PLATFORM SESSION MISSING / EXPIRED (user sessions are checked after sign-in)", ok: false });
        } else {
            let accessToken = await indstocksToken.getAccessToken(scope);
            let result = await getApiResult("https://api.indstocks.com/user/profile", {
                Authorization: accessToken
            });

            // Recover once from a stale or revoked platform token.
            // Never loop token generation: INDstocks permits only one live
            // TOTP-generated token and rate-limits token generation.
            if (result.response?.status === 401 && !indstocks401RefreshAttempted) {
                indstocks401RefreshAttempted = true;
                try {
                    accessToken = await indstocksToken.refreshToken(scope);
                    result = await getApiResult("https://api.indstocks.com/user/profile", {
                        Authorization: accessToken
                    });
                } catch {
                    // Leave the broker unverified if refresh cannot complete.
                }
            }

            const ok = result.response?.status >= 200 && result.response?.status < 300 &&
                String(result.response?.data?.status ?? "").toLowerCase() === "success";
            results.push({
                name: "INDSTOCKS",
                label: ok ? "API CONNECTED" : apiFailureLabel("INDSTOCKS", result),
                ok
            });
        }
    } catch (error) {
        results.push({
            name: "INDSTOCKS",
            label: "SQLITE TOKEN CHECK FAILED (" + String(error?.code || error?.message || "UNKNOWN").slice(0, 100) + ")",
            ok: false
        });
    }
    return results;
}
console.log("");
        // Keep the startup supervisor alive.
        await new Promise(() => {});
    } catch (error) {
        console.error(
            `[STARTUP ERROR] ${error.message}`
        );
        console.error(
            "[STARTUP ERROR] Services were not all started successfully."
        );
        stopAll();
        process.exit(1);
    }
}

main();
