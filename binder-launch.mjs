#!/usr/bin/env node
/**
 * AJ Institutional Binder demo runtime.
 * Binder/JupyterHub owns public HTTPS. This process serves the application
 * over internal HTTP on the Binder proxy port; it never starts the AJ shared
 * production proxy and never binds TCP 443.
 */
import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.AJ_BINDER_PORT || process.env.PORT || 3001);
const PREFIX = String(process.env.JUPYTERHUB_SERVICE_PREFIX || "/").replace(/\/?$/, "/");
const DIST_INDEX = path.join(ROOT, "dist", "index.html");
const HEALTH_URL = `http://127.0.0.1:${PORT}/health`;

function log(message) {
  console.log(`[AJ BINDER] ${message}`);
}

function probeExistingService(timeoutMs = 1200) {
  return new Promise((resolve) => {
    const request = http.get(HEALTH_URL, { timeout: timeoutMs }, (response) => {
      response.resume();
      resolve(response.statusCode >= 200 && response.statusCode < 300);
    });
    request.on("timeout", () => request.destroy());
    request.on("error", () => resolve(false));
  });
}

if (!Number.isInteger(PORT) || PORT < 1024 || PORT > 65535) {
  throw new Error(`Invalid Binder application port: ${PORT}`);
}
if (!fs.existsSync(DIST_INDEX)) {
  console.error("[AJ BINDER] Built application assets are missing.");
  console.error("[AJ BINDER] Run the Binder build step: npm run build:binder");
  process.exit(1);
}

const publicPath = `${PREFIX}proxy/${PORT}/`;
const env = {
  ...process.env,
  NODE_ENV: "production",
  AJ_BINDER_MODE: "1",
  AJ_BINDER_PORT: String(PORT),
  PORT: String(PORT),
  BACKEND_PORT: String(PORT),
  BACKEND_HOST: "0.0.0.0",
  AJ_BINDER_SERVICE_PREFIX: PREFIX,
};

if (await probeExistingService()) {
  log(`Application is already running on internal port ${PORT}; not starting a duplicate.`);
  log(`Open the application using this path in the current Binder host: ${publicPath}`);
  process.exit(0);
}

log("============================================================");
log("AJ INSTITUTIONAL — TEMPORARY BINDER DEMO");
log("============================================================");
log(`Runtime: ${process.env.CONDA_PREFIX ? "Binder Conda environment" : "current Node environment"}`);
log(`Application listener: HTTP 0.0.0.0:${PORT}`);
log(`Application URL path: ${publicPath}`);
log("Public HTTPS: provided by Binder/JupyterHub ingress.");
log("Production shared proxy: disabled and not invoked.");
log("Production TCP 443: untouched; this process does not bind it.");
log("============================================================");

const child = spawn(process.execPath, [path.join(ROOT, "server", "index.js")], {
  cwd: ROOT,
  env,
  stdio: "inherit",
  windowsHide: true,
});

let stopping = false;
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) {
  process.on(signal, () => {
    if (stopping) return;
    stopping = true;
    if (child.exitCode === null && child.signalCode === null) child.kill(signal === "SIGHUP" ? "SIGTERM" : signal);
  });
}

child.on("error", (error) => {
  console.error(`[AJ BINDER] Backend process could not start: ${error.message}`);
  process.exitCode = 1;
});
child.on("exit", (code, signal) => {
  if (signal) log(`Backend stopped after ${signal}.`);
  else log(`Backend exited with code ${code ?? 1}.`);
  process.exitCode = Number.isInteger(code) ? code : 1;
});
