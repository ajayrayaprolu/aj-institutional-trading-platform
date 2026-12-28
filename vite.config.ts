
//====================================
// .\vite.config.ts
//====================================

import { defineConfig, createLogger } from "vite";
import react from "@vitejs/plugin-react";
import path from "path";
import fs from "fs";

const ROOT = import.meta.dirname;

// Keep Vite proxy connection errors in vite.log (the backend process is not
// the source of these messages). Collapse any Vite stack detail to one line.
// All unrelated Vite errors and warnings remain visible in the console.
const viteLogger = createLogger();
const originalLoggerError = viteLogger.error.bind(viteLogger);
const ANSI_ESCAPE_SEQUENCE = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, "g");

viteLogger.error = (message, options) => {
    const plainMessage = String(message)
        .replace(ANSI_ESCAPE_SEQUENCE, "")
        .replace(/[\r\n]+/g, " ")
        .replace(/\s{2,}/g, " ")
        .trim();

    if (/^(http proxy error:|ws proxy error:|ws proxy socket error:)/i.test(plainMessage.trim())) {
        try {
            const logDirectory = path.join(ROOT, ".logs");
            fs.mkdirSync(logDirectory, { recursive: true });
            const proxyError = options?.error as (Error & { code?: string; errors?: Array<{ code?: string }> }) | null | undefined;
            const nestedCodes = Array.isArray(proxyError?.errors)
                ? [...new Set(proxyError.errors.map((error) => error?.code).filter(Boolean))]
                : [];
            fs.appendFileSync(
                path.join(logDirectory, "vite.log"),
                `${new Date().toISOString()} ${plainMessage}${proxyError?.name ? ` cause=${proxyError.name}` : ""}${proxyError?.code ? ` code=${proxyError.code}` : ""}${nestedCodes.length ? ` causes=${nestedCodes.join(",")}` : ""}\n`,
                "utf8"
            );
        } catch {
            // Logging is best-effort; proxy handling must continue if disk writes fail.
        }

        return;
    }

    originalLoggerError(message, options);
};

const configuredTlsHost = String(
    process.env.AJ_LOCAL_TLS_HOSTNAME || process.env.AJ_PUBLIC_HOST || process.env.AJ_PUBLIC_ORIGIN || "localhost"
).trim();
let viteTlsHostname = "localhost";
for (const candidate of configuredTlsHost.split(/[;,\s]+/).filter(Boolean)) {
    try {
        const host = /^https?:\/\//i.test(candidate) ? new URL(candidate).hostname : candidate.replace(/:\d+$/, "");
        if (host && !/[\s/\\,;]/.test(host)) { viteTlsHostname = host.toLowerCase(); break; }
    } catch {
        // Ignore malformed host candidates and continue checking the remaining values.
    }
}
const FRONTEND_TLS_DIR = path.resolve(ROOT, "server", ".runtime-cert");
const TLS_KEY = path.join(FRONTEND_TLS_DIR, `${viteTlsHostname}-key.pem`);
const TLS_CERT = path.join(FRONTEND_TLS_DIR, `${viteTlsHostname}.pem`);

// Use local HTTPS only when both certificate files are available.
// Binder and other clean Git clones can build without private TLS material.
const HAS_TLS_CERTS =
    fs.existsSync(TLS_KEY) && fs.existsSync(TLS_CERT);

export default defineConfig({
    // Register custom logger to filter only proxy errors.
    customLogger: viteLogger,

    plugins: [react()],

    resolve: {
        alias: {
            "~": path.resolve(ROOT, "node_modules"),
            "@": path.resolve(ROOT, "src"),
        },
    },

    server: {
        watch: { ignored: ["**/src/indicators/CustomIndicators/**"] },
        host: process.env.VITE_HOST || "0.0.0.0",
        port: 5174,
        strictPort: true,

        https: HAS_TLS_CERTS
            ? {
                key: fs.readFileSync(TLS_KEY),
                cert: fs.readFileSync(TLS_CERT),
            }
            : undefined,

        proxy: {
            // HTTP API proxy
            "/api": {
                target: "https://localhost:3001",
                changeOrigin: true,
                secure: false,
                configure: (proxy) => {
                    proxy.on("error", (_err, _req, res) => {
                        const httpResponse = res as {
                            writeHead: (
                                statusCode: number,
                                headers: Record<string, string>
                            ) => void;
                            end: (body?: string) => void;
                        };

                        if (
                            httpResponse &&
                            typeof httpResponse.writeHead === "function"
                        ) {
                            httpResponse.writeHead(502, {
                                "Content-Type": "application/json",
                            });

                            httpResponse.end(
                                JSON.stringify({
                                    success: false,
                                    error: "Proxy error: backend unavailable.",
                                    code: "PROXY_ERROR",
                                })
                            );
                        }
                    });
                },
            },

            // WebSocket market proxy
            // Vite's built-in WebSocket error handler uses customLogger.
            "/ws/market": {
                target: "https://localhost:3001",
                changeOrigin: true,
                secure: false,
                ws: true,
            },
        },

        hmr: {
            protocol: "wss",
            host: viteTlsHostname,
            port: 5174,
            clientPort: 443,
        },

        allowedHosts: [
            viteTlsHostname,
            viteTlsHostname === "ajtrade.in" ? "www.ajtrade.in" : viteTlsHostname,
            "localhost",
            "127.0.0.1",
        ],
    },

    build: {
        chunkSizeWarningLimit: 1600,
    },
});
