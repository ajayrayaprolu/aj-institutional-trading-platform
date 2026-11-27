#!/usr/bin/env node
"use strict";

/*
 * AJ Mental-SL + TP lot-allocation source collector
 * Read-only with respect to project source. Copies selected files into a
 * separate collection folder and writes a manifest for review.
 *
 * Run from project root:
 *   node .\scripts\AJ-Collect-MentalSL-TP-Lot-Sources.cjs
 *
 * Then:
 *   Compress-Archive -Path .\AJ-MentalSL-TP-Lot-Source-Collection\* `
 *     -DestinationPath .\AJ-MentalSL-TP-Lot-Source-Collection.zip -Force
 */

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const root = path.resolve(process.argv[2] || process.cwd());
const outDir = path.join(root, "AJ-MentalSL-TP-Lot-Source-Collection");
const manifest = [];
const selected = new Set();

const EXCLUDED_DIRS = new Set([
  ".git", "node_modules", "dist", "build", "coverage", ".next", ".vite",
  ".turbo", "vendor", "logs", "backups", "patch-backups", "archive",
  "archives", "patches", "AJ-Chart-Execution-Pills-Surgical-Patch",
  "AJ-Priority-Patch", "AJ-MentalSL-TP-Lot-Source-Collection"
]);

const SOURCE_EXT = new Set([".js", ".cjs", ".mjs", ".ts", ".tsx", ".jsx", ".json"]);

function existsFile(rel) {
  const abs = path.join(root, rel);
  return fs.existsSync(abs) && fs.statSync(abs).isFile();
}
function add(rel, reason) {
  const normalized = rel.split(path.sep).join("/");
  if (!existsFile(normalized)) {
    manifest.push({ path: normalized, status: "MISSING", reason });
    return;
  }
  if (!selected.has(normalized)) {
    selected.add(normalized);
    manifest.push({ path: normalized, status: "INCLUDED", reason });
  }
}
function walk(dir, visitor) {
  if (!fs.existsSync(dir)) return;
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    if (ent.isDirectory()) {
      if (!EXCLUDED_DIRS.has(ent.name)) walk(path.join(dir, ent.name), visitor);
    } else if (ent.isFile()) {
      visitor(path.join(dir, ent.name));
    }
  }
}
function readText(abs) {
  try { return fs.readFileSync(abs, "utf8"); } catch { return ""; }
}
function addTreeTests(relDir, terms) {
  const absDir = path.join(root, relDir);
  if (!fs.existsSync(absDir)) return;
  walk(absDir, abs => {
    const base = path.basename(abs);
    const ext = path.extname(base).toLowerCase();
    if (!SOURCE_EXT.has(ext)) return;
    if (!/(^|\.)(test|spec)\.[^.]+$/i.test(base) && !/test|spec/i.test(base)) return;
    const text = readText(abs);
    if (terms.some(term => term.test(text))) {
      add(path.relative(root, abs), "Relevant lifecycle test");
    }
  });
}

if (!fs.existsSync(path.join(root, "package.json"))) {
  console.error("ERROR: Run from the project root (package.json was not found).");
  process.exit(2);
}

// Core execution lifecycle.
[
  ["server/brokerexecution/service.js", "Paper and live execution service"],
  ["server/brokerexecution/routes.js", "Execution routes and confirmed position-exit path"],
  ["server/brokerexecution/store.js", "Execution persistence and Paper risk storage"],
  ["server/brokerexecution/order-state.js", "Order state transitions, if present"],
  ["server/feeds/FeedManager.js", "Normalized tick delivery"],
  ["server/feeds/FeedRegistry.js", "Registered feed providers"],
  ["server/utils/candleAggregation.ts", "Candle aggregation helper"],
  ["src/charts/ChartWindow.tsx", "Chart orchestration and candle updates"],
  ["src/charts/ChartEngine.tsx", "TP/SL controls and Mental/Positional setting"]
].forEach(([p, why]) => add(p, why));

// Collect test files that exercise the relevant lifecycle.
const testTerms = [
  /paper.*lifecycle|lifecycle.*paper/i,
  /target|take.?profit|tp[123]/i,
  /stop.?loss|mental.?sl|positional.?sl/i,
  /position.*exit|exit.*position/i,
  /reconcil|idempot|duplicate.*exit/i,
  /candle.*(close|final|confirm)|isFinal|isClosed/i,
  /lotSize|initialQuantity|remainingLots|targetLots/i
];
addTreeTests("server/brokerexecution", testTerms);
addTreeTests("server/feeds", testTerms);
addTreeTests("server", testTerms);

// Discover active candle aggregation/finality modules and call sites.
// Excluded archive/patch folders are never traversed.
const candleTerms = [
  /aggregateCandles\s*\(/,
  /CandleEngine/,
  /candleAggregation/,
  /isFinal|isClosed|confirmed|finalized|candleClose|candle_closed/i,
  /timeframe.*(bucket|aggregate)|aggregate.*timeframe/i
];
walk(path.join(root, "server"), abs => {
  if (!SOURCE_EXT.has(path.extname(abs).toLowerCase())) return;
  const txt = readText(abs);
  if (candleTerms.some(rx => rx.test(txt))) {
    add(path.relative(root, abs), "Candle aggregation/finality implementation or call site");
  }
});
walk(path.join(root, "src", "charts"), abs => {
  if (!SOURCE_EXT.has(path.extname(abs).toLowerCase())) return;
  const txt = readText(abs);
  if (candleTerms.some(rx => rx.test(txt))) {
    add(path.relative(root, abs), "Chart candle aggregation/finality implementation or call site");
  }
});

// Discover registered feed implementation imports/requires from FeedRegistry.
const registryPath = path.join(root, "server/feeds/FeedRegistry.js");
const registryText = readText(registryPath);
const importPatterns = [
  /from\s+["']([^"']*(?:Feed|feed)[^"']*)["']/g,
  /require\s*\(\s*["']([^"']*(?:Feed|feed)[^"']*)["']\s*\)/g
];
for (const rx of importPatterns) {
  let m;
  while ((m = rx.exec(registryText))) {
    let rel = m[1];
    if (!rel.startsWith(".")) continue;
    let abs = path.resolve(path.dirname(registryPath), rel);
    const candidates = [abs, ...[".js", ".ts", ".mjs", ".cjs", "/index.js", "/index.ts"].map(s => abs + s)];
    const hit = candidates.find(p => fs.existsSync(p) && fs.statSync(p).isFile());
    if (hit) add(path.relative(root, hit), "Feed provider referenced by FeedRegistry");
  }
}

// Copy files preserving project-relative paths.
fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(outDir, { recursive: true });

let copied = 0;
for (const rel of selected) {
  const src = path.join(root, rel);
  const dest = path.join(outDir, "project", rel);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(src, dest);
  const buf = fs.readFileSync(src);
  const entry = manifest.find(x => x.path === rel && x.status === "INCLUDED");
  if (entry) {
    entry.bytes = buf.length;
    entry.sha256 = crypto.createHash("sha256").update(buf).digest("hex");
  }
  copied++;
}

const summary = {
  generatedAt: new Date().toISOString(),
  projectRoot: root,
  copiedFiles: copied,
  missingExpectedFiles: manifest.filter(x => x.status === "MISSING").length,
  excludedDirectories: [...EXCLUDED_DIRS],
  files: manifest
};
fs.writeFileSync(path.join(outDir, "MANIFEST.json"), JSON.stringify(summary, null, 2) + "\n");
console.log(`Collected ${copied} source files.`);
console.log(`Missing expected paths: ${summary.missingExpectedFiles}`);
console.log(`Collection folder: ${outDir}`);
console.log("Original project files were not modified.");
