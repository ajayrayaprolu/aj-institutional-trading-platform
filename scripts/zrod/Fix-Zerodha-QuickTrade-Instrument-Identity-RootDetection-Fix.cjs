#!/usr/bin/env node
"use strict";

/*
 * AJ Zerodha Quick Trade contract-identity audit + guarded one-line fix.
 *
 * Can be stored in the project root or ./scripts and run from either folder:
 *   node .\scripts\Fix-Zerodha-QuickTrade-Instrument-Identity.cjs
 *   node .\scripts\Fix-Zerodha-QuickTrade-Instrument-Identity.cjs --apply
 *
 * Default mode is read-only. --apply creates a timestamped backup and changes
 * only the BUY/SELL request payload's instrumentId field in ChartQuickTradePanel.
 */

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

function findProjectRoot() {
  // Search from the script folder, current working directory, and their parents.
  // This supports the script being stored in either the project root or ./scripts.
  const starts = [__dirname, process.cwd()];
  const candidates = new Set();
  for (const start of starts) {
    let dir = path.resolve(start);
    while (true) {
      candidates.add(dir);
      const parent = path.dirname(dir);
      if (parent === dir) break;
      dir = parent;
    }
  }
  for (const dir of candidates) {
    if (
      fs.existsSync(path.join(dir, "src", "components", "ChartQuickTradePanel.tsx")) &&
      fs.existsSync(path.join(dir, "server", "brokerexecution", "validation.js")) &&
      fs.existsSync(path.join(dir, "server", "brokerexecution", "service.js")) &&
      fs.existsSync(path.join(dir, "server", "brokerexecution", "brokers", "ZerodhaExecutionAdapter.js"))
    ) return dir;
  }
  return null;
}

const ROOT = findProjectRoot();
const APPLY = process.argv.includes("--apply");
if (!ROOT) {
  console.error("FAIL: Could not locate project root. Expected src/components/ChartQuickTradePanel.tsx and server/brokerexecution files in the same project.");
  console.error(`Script folder: ${__dirname}`);
  console.error(`Working folder: ${process.cwd()}`);
  console.error("No files were changed.");
  process.exit(1);
}
const TARGET = path.join(ROOT, "src", "components", "ChartQuickTradePanel.tsx");
const VALIDATION = path.join(ROOT, "server", "brokerexecution", "validation.js");
const SERVICE = path.join(ROOT, "server", "brokerexecution", "service.js");
const ADAPTER = path.join(ROOT, "server", "brokerexecution", "brokers", "ZerodhaExecutionAdapter.js");

function fail(message) {
  console.error(`FAIL: ${message}`);
  process.exitCode = 1;
}
function readRequired(file, label) {
  if (!fs.existsSync(file)) {
    fail(`${label} not found: ${path.relative(ROOT, file)}`);
    return null;
  }
  return fs.readFileSync(file, "utf8");
}
function has(text, regex) {
  return regex.test(text);
}
function sha256(text) {
  return crypto.createHash("sha256").update(text, "utf8").digest("hex");
}

console.log("AJ Zerodha Quick Trade source audit");
console.log(`Project root: ${ROOT}`);
console.log(`Mode: ${APPLY ? "APPLY guarded one-line correction" : "READ ONLY"}`);
console.log("");

let ui = readRequired(TARGET, "ChartQuickTradePanel");
const validation = readRequired(VALIDATION, "Execution validation");
const service = readRequired(SERVICE, "Execution service");
const adapter = readRequired(ADAPTER, "Zerodha adapter");

if ([ui, validation, service, adapter].some((v) => v === null)) {
  console.error("\nAudit incomplete. No files were changed.");
  process.exit(1);
}

const checks = [
  ["UI readiness uses resolved instrument ID",
    has(ui, /effectiveInstrumentId\s*&&/)],
  ["UI request currently sends resolved instrument ID",
    has(ui, /instrumentId\s*:\s*effectiveInstrumentId\s*,/)],
  ["UI request contains original shorthand instrumentId field",
    has(ui, /^\s*instrumentId\s*,\s*$/m)],
  ["Backend validator treats instrumentId as optional (no non-empty check)",
    has(validation, /const instrumentId\s*=\s*String\(input\.instrumentId/) &&
    !has(validation, /if\s*\(\s*!instrumentId/)],
  ["Live service validates a fresh market quote before submission",
    has(service, /LIVE_PRICE_UNAVAILABLE/) &&
    has(service, /LIVE_PRICE_STALE/) &&
    has(service, /adapter\.placeOrder\(validated\)/)],
  ["Zerodha adapter builds Kite tradingsymbol from brokerSymbol",
    has(adapter, /tradingsymbol:\s*String\(order\.brokerSymbol\?\?order\.symbol\)/)],
  ["Zerodha adapter does not pass instrumentId in Kite order payload",
    has(adapter, /async placeOrder\(order\)/) &&
    !/instrumentId\s*:/.test(adapter.slice(adapter.indexOf("async placeOrder(order)")))],
  ["Zerodha quote lookup uses exchange plus broker trading symbol",
    has(adapter, /const key=`\$\{String\(exchange/)],
];

for (const [label, ok] of checks) {
  console.log(`${ok ? "PASS" : "INFO"}  ${label}`);
}

const alreadyFixed = has(ui, /instrumentId\s*:\s*effectiveInstrumentId\s*,/);
const shorthandMatches = [...ui.matchAll(/^([ \t]*)instrumentId\s*,[ \t]*$/gm)]
  .filter((m) => {
    const before = ui.slice(Math.max(0, m.index - 1200), m.index);
    const after = ui.slice(m.index, Math.min(ui.length, m.index + 500));
    return before.includes("body: JSON.stringify({") &&
      after.includes("clientRequestId");
  });

if (alreadyFixed) {
  console.log("\nRESULT: The resolved instrumentId payload correction is already present.");
} else if (shorthandMatches.length !== 1) {
  fail(`Expected exactly one instrumentId shorthand in the order request payload; found ${shorthandMatches.length}. No change made.`);
} else {
  console.log("\nFINDING: The UI readiness check uses effectiveInstrumentId, but the order payload sends the original instrumentId prop.");
  console.log("This is a real contract-identity inconsistency. It is not, by itself, proof of the Zerodha Quick BUY rejection because the inspected Zerodha Kite adapter does not submit instrumentId to Kite.");

  if (APPLY) {
    const match = shorthandMatches[0];
    const replacement = `${match[1]}instrumentId: effectiveInstrumentId,`;
    const updated = ui.slice(0, match.index) + replacement + ui.slice(match.index + match[0].length);
    const stamp = new Date().toISOString().replace(/[-:.TZ]/g, "").slice(0, 14);
    const backup = `${TARGET}.backup-${stamp}`;
    fs.copyFileSync(TARGET, backup);
    fs.writeFileSync(TARGET, updated, "utf8");
    const verify = fs.readFileSync(TARGET, "utf8");
    if (!has(verify, /instrumentId\s*:\s*effectiveInstrumentId\s*,/) ||
        has(verify, /^\s*instrumentId\s*,\s*$/m)) {
      fs.copyFileSync(backup, TARGET);
      fail("Post-write verification failed. Original file restored from backup.");
    } else {
      console.log(`APPLIED: ${path.relative(ROOT, TARGET)}`);
      console.log(`BACKUP:  ${path.relative(ROOT, backup)}`);
      console.log(`SHA256 before: ${sha256(ui)}`);
      console.log(`SHA256 after:  ${sha256(verify)}`);
      console.log("VERIFY: resolved instrumentId is now sent in the request payload.");
    }
  } else {
    console.log("\nNo files changed. Re-run with --apply to apply only this guarded one-line correction.");
  }
}

console.log("\nIMPORTANT:");
console.log("- This correction aligns the request payload with the contract identity already used by the UI readiness check.");
console.log("- The inspected Zerodha adapter submits brokerSymbol as Kite tradingsymbol; it does not send instrumentId to Kite.");
console.log("- The live service also blocks MARKET orders without a fresh broker quote. After market close, that path cannot be runtime-verified.");
console.log("- No broker adapter, validation rule, execution gate, lot-size rule, or order lifecycle code is modified.");
