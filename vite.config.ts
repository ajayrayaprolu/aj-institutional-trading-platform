
//====================================
// .\vite.config.ts
//====================================

import { defineConfig, createLogger } from "vite";
import react from "@vitejs/plugin-react";
import path from "path";
import fs from "fs";

const ROOT = import.meta.dirname;

// Redirect only Vite proxy errors to backend.log.
// All unrelated Vite errors and warnings remain visible in the console.
const viteLogger = createLogger();
const originalLoggerError = viteLogger.error.bind(viteLogger);

viteLogger.error = (message, options) => {
    const plainMessage = String(message).replace(/\u001b\[[0-9;]*m/g, "");

    if (/^(http proxy error:|ws proxy error:|ws proxy socket error:)/i.test(plainMessage.trim())) {
        try {
            const logDirectory = path.join(ROOT, ".logs");
            fs.mkdirSync(logDirectory, { recursive: true });
            fs.appendFileSync(
                path.join(logDirectory, "backend.log"),
                `${new Date().toISOString()} ${plainMessage}\n`,
                "utf8"
            );
        } catch {}

        return;
    }

    originalLoggerError(message, options);
};

const TLS_KEY =
    path.resolve(ROOT, "certs", "ajtrade-key.pem");

const TLS_CERT =
    path.resolve(ROOT, "certs", "ajtrade.pem");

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
        host: process.env.VITE_HOST || "0.0.0.0",
        port: 5173,
        strictPort: true,

        https: {
            key: fs.readFileSync(TLS_KEY),
            cert: fs.readFileSync(TLS_CERT),
        },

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
            host: "ajtrade.in",
            port: 5173,
            clientPort: 443,
        },

        allowedHosts: [
            "ajtrade.in",
            "www.ajtrade.in",
            "localhost",
            "127.0.0.1",
        ],
    },

    build: {
        chunkSizeWarningLimit: 1600,
    },
});
