#!/usr/bin/env node
"use strict";

/*
 * Read-only collector for the Zerodha option lot-size resolution defect.
 * Run from C:\AI-Institutional:
 *   node .\scripts\AJ-Collect-Zerodha-LotSize-Sources.cjs
 * Then:
 *   Compress-Archive -Path .\AJ-Zerodha-LotSize-Source-Collection\* `
 *     -DestinationPath .\AJ-Zerodha-LotSize-Source-Collection.zip -Force
 *
 * It copies source only. It does not read/copy broker tokens, auth DBs,
 * execution DBs, environment files, or modify project source.
 */
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const root = process.cwd();
if (!fs.existsSync(path.join(root, "package.json"))) {
  console.error("ERROR: Run this from C:\\AI-Institutional (package.json not found).");
  process.exit(2);
}
const out = path.join(root, "AJ-Zerodha-LotSize-Source-Collection");
const candidates = [
  ["src/components/ChartQuickTradePanel.tsx", "Frontend option contract lookup and Buy blocking logic"],
  ["src/components/ChartWindow.tsx", "Confirmed chart orchestration path and contract props"],
  ["server/index.js", "API route mounting and Zerodha service imports"],
  ["server/zerodha/optionsRoute.js", "Zerodha option expiries/search API"],
  ["server/zerodha/symbolMaster.js", "Zerodha symbol/option master lookup"],
  ["server/zerodha/instruments/InstrumentDatabase.js", "Zerodha instrument database schema and access"],
  ["server/zerodha/instruments/InstrumentSynchronizer.js", "Instrument master download/synchronization"],
  ["server/zerodha/instruments/instruments.js", "Instrument lookup and normalization"],
  ["server/zerodha/token.js", "Zerodha authenticated API access (source only)"],
  ["server/zerodha/login.js", "Zerodha login status wiring (source only)"]
];
const excluded = new Set(["node_modules", ".git", "dist", "build", ".env", "data"]);
fs.rmSync(out, {recursive:true, force:true});
fs.mkdirSync(out,{recursive:true});
const manifest = [];
for (const [rel, reason] of candidates) {
  const src = path.join(root, rel);
  if (!fs.existsSync(src) || !fs.statSync(src).isFile()) {
    manifest.push({path:rel,status:"MISSING",reason});
    continue;
  }
  const dest = path.join(out,"project",rel);
  fs.mkdirSync(path.dirname(dest),{recursive:true});
  fs.copyFileSync(src,dest);
  const bytes = fs.readFileSync(src);
  manifest.push({
    path:rel,status:"INCLUDED",reason,bytes:bytes.length,
    sha256:crypto.createHash("sha256").update(bytes).digest("hex")
  });
}
const result = {
  projectRoot:root,
  generatedAt:new Date().toISOString(),
  copiedFiles:manifest.filter(x=>x.status==="INCLUDED").length,
  missingFiles:manifest.filter(x=>x.status==="MISSING").length,
  files:manifest,
  safety:"No database files, tokens, cookies, .env files, or credentials were copied."
};
fs.writeFileSync(path.join(out,"MANIFEST.json"),JSON.stringify(result,null,2)+"\n");
console.log(`Copied ${result.copiedFiles} source files; missing ${result.missingFiles}.`);
for (const x of manifest) console.log(`${x.status.padEnd(8)} ${x.path}`);
console.log(`Collection: ${out}`);
console.log(result.safety);
