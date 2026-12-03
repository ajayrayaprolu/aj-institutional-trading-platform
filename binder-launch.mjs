#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.AJ_BINDER_PORT || process.env.PORT || 3001);
const PREFIX = String(process.env.JUPYTERHUB_SERVICE_PREFIX || "/").replace(/\/+$/, "/");
const DIST_INDEX = path.join(ROOT, "dist", "index.html");

if (!Number.isInteger(PORT) || PORT < 1 || PORT > 65535) {
  throw new Error(`Invalid Binder application port: ${PORT}`);
}
if (!fs.existsSync(DIST_INDEX)) {
  console.error("[AJ BINDER] Production assets are missing. Run: npm run build:binder");
  process.exit(1);
}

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

const publicPath = `${PREFIX}proxy/${PORT}/`;
console.log("==================================================");
console.log(" AJ INSTITUTIONAL — BINDER RUNTIME");
console.log("==================================================");
console.log(`[BINDER] Conda active: ${process.env.CONDA_PREFIX ? "yes" : "not reported (using current Node runtime)"}`);
console.log(`[BINDER] Backend: HTTP 0.0.0.0:${PORT}`);
console.log(`[BINDER] Public path: ${publicPath}`);
console.log("[BINDER] HTTPS is terminated by Binder/JupyterHub; not binding local TCP 443.");
console.log("[BINDER] Existing Windows/Linux shared-proxy deployment code is not invoked.");
console.log("==================================================");

const child = spawn(process.execPath, [path.join(ROOT, "server", "index.js")], {
  cwd: ROOT,
  env,
  stdio: "inherit",
  windowsHide: true,
});

const stop = (signal) => {
  if (!child.killed) child.kill(signal);
};
process.on("SIGINT", () => stop("SIGINT"));
process.on("SIGTERM", () => stop("SIGTERM"));
child.on("error", (error) => {
  console.error(`[AJ BINDER] Could not start backend: ${error.message}`);
  process.exitCode = 1;
});
child.on("exit", (code, signal) => {
  if (signal) console.log(`[AJ BINDER] Backend stopped by ${signal}.`);
  process.exitCode = Number.isInteger(code) ? code : 1;
});
