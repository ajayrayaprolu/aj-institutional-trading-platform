// Per-user custom indicators. The folder is always derived from the signed-in
// session, never from the request, so one user cannot read another's files.
import express from "express";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Worker } from "node:worker_threads";
import authRoutes from "../uiauth/authRoutes.js";
import { listBuiltin } from "./catalogue.js";
import { readMeta, MAX_SOURCE } from "./validator.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const INDICATORS_DIR = path.join(ROOT, "src", "indicators");
const CUSTOM_DIR = path.join(INDICATORS_DIR, "CustomIndicators");
const MAX_PER_USER = 50;
const ID_RE = /^[A-Za-z][A-Za-z0-9_]{1,39}$/;

const router = express.Router();
const busy = new Set();

function userDir(req) {
  const id = String(req.ajUser.id);
  const folder = authRoutes.isPrimaryAdmin(id)
    ? "SuperAdmin"
    : `u-${crypto.createHash("sha256").update(id).digest("hex").slice(0, 16)}`;
  return path.join(CUSTOM_DIR, folder);
}

function fail(status, message) {
  return Object.assign(new Error(message), { status });
}

function fileFor(req, id) {
  if (!ID_RE.test(String(id))) throw fail(400, "Invalid indicator id.");
  return path.join(userDir(req), `${id}.ts`);
}

/** Type checking takes a second or more, so it runs off the trading server's event loop. */
async function validate(req, source) {
  const userId = String(req.ajUser.id);
  if (busy.has(userId) || busy.size >= 2) throw fail(429, "A validation is already running. Try again in a moment.");
  busy.add(userId);
  try {
    return await new Promise((resolve, reject) => {
      const worker = new Worker(new URL("./validateWorker.js", import.meta.url), {
        workerData: { source },
        resourceLimits: { maxOldGenerationSizeMb: 384 },
      });
      const timer = setTimeout(() => { worker.terminate(); reject(fail(408, "Validation took too long.")); }, 20_000);
      worker.once("message", result => { clearTimeout(timer); resolve(result); });
      worker.once("error", error => { clearTimeout(timer); reject(error); });
      worker.once("exit", () => { clearTimeout(timer); reject(fail(500, "Validation stopped unexpectedly.")); });
    });
  } finally {
    busy.delete(userId);
  }
}

const route = handler => async (req, res) => {
  try {
    await handler(req, res);
  } catch (error) {
    if (!error.status) console.error("[custom-indicators]", error.message);
    res.status(error.status || 500).json({ error: error.status ? error.message : "Custom indicator request failed." });
  }
};

router.use((req, res, next) => {
  res.set("Cache-Control", "no-store");
  if (req.method !== "GET" && req.get("sec-fetch-site") === "cross-site") {
    return res.status(403).json({ error: "Request origin rejected." });
  }
  next();
});

async function listMine(req) {
  const dir = userDir(req);
  const names = await fs.readdir(dir).catch(error => { if (error.code === "ENOENT") return []; throw error; });
  const items = [];
  for (const name of names.filter(n => n.endsWith(".ts"))) {
    try {
      const full = path.join(dir, name);
      const meta = readMeta(await fs.readFile(full, "utf8"));
      if (meta) items.push({ ...meta, id: name.slice(0, -3), updatedAt: (await fs.stat(full)).mtime });
    } catch { /* a hand-edited broken file is left out of the list */ }
  }
  return items.sort((a, b) => String(a.name).localeCompare(String(b.name)));
}

router.get("/", route(async (req, res) => {
  res.json({ builtin: await listBuiltin(INDICATORS_DIR), custom: await listMine(req) });
}));

router.get("/:id", route(async (req, res) => {
  const source = await fs.readFile(fileFor(req, req.params.id), "utf8")
    .catch(() => { throw fail(404, "Indicator not found."); });
  res.json({ source });
}));

router.post("/validate", route(async (req, res) => {
  res.json(await validate(req, req.body?.source));
}));

router.post("/", route(async (req, res) => {
  const source = req.body?.source;
  if (typeof source !== "string" || source.length > MAX_SOURCE) throw fail(400, "Source is missing or too large.");
  const result = await validate(req, source);
  if (!result.ok) return res.status(422).json(result);

  const target = fileFor(req, result.meta.id);
  const mine = await listMine(req);
  const exists = mine.find(item => item.id.toLowerCase() === result.meta.id.toLowerCase());
  if (exists && !req.body?.overwrite) throw fail(409, `You already have an indicator with id ${exists.id}.`);
  if (exists && exists.id !== result.meta.id) throw fail(409, `That id differs only in letter case from ${exists.id}.`);
  if (!exists && mine.length >= MAX_PER_USER) throw fail(400, `Limit of ${MAX_PER_USER} indicators reached.`);

  await fs.mkdir(path.dirname(target), { recursive: true });
  await fs.writeFile(`${target}.tmp`, source, "utf8");
  await fs.rename(`${target}.tmp`, target);
  res.json({ ok: true, id: result.meta.id });
}));

router.delete("/:id", route(async (req, res) => {
  await fs.unlink(fileFor(req, req.params.id)).catch(() => { throw fail(404, "Indicator not found."); });
  res.json({ ok: true });
}));

export default router;
