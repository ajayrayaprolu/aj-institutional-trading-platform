#!/usr/bin/env node
"use strict";

/*
 * Zerodha instrument-master scope repair.
 * Run from C:\AI-Institutional after copying this file to the project root.
 *
 * Default: read-only preflight.
 * --apply: exact, guarded edits with timestamped backups and automatic rollback.
 * --rollback: restore the latest backups created by this script.
 */

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const ROOT = __dirname;
const TARGETS = {
  instruments: path.join(ROOT, "server/zerodha/instruments/instruments.js"),
  synchronizer: path.join(ROOT, "server/zerodha/instruments/InstrumentSynchronizer.js"),
  login: path.join(ROOT, "server/zerodha/login.js"),
};
const BACKUP_DIR = path.join(ROOT, ".patch-backups");
const STAMP = new Date().toISOString().replace(/[:.]/g, "-");

function sha(s) {
  return crypto.createHash("sha256").update(s, "utf8").digest("hex");
}
function read(p) {
  if (!fs.existsSync(p)) throw new Error(`Required source file not found: ${path.relative(ROOT, p)}`);
  return fs.readFileSync(p, "utf8");
}
function replaceExactly(source, oldText, newText, label) {
  const count = source.split(oldText).length - 1;
  if (count !== 1) throw new Error(`${label}: expected exactly 1 match, found ${count}. No patch applied.`);
  return source.replace(oldText, newText);
}
function buildChanges() {
  let instruments = read(TARGETS.instruments);
  let synchronizer = read(TARGETS.synchronizer);
  let login = read(TARGETS.login);

  instruments = replaceExactly(
    instruments,
    "export async function downloadInstruments() {",
    "export async function downloadInstruments(scope) {",
    "downloadInstruments signature"
  );
  instruments = replaceExactly(
    instruments,
    "getAuthorizationHeader(),",
    "getAuthorizationHeader(scope),",
    "scoped Kite authorization header"
  );
  instruments = replaceExactly(
    instruments,
    "export async function refreshInstrumentCache() {",
    "export async function refreshInstrumentCache(scope) {",
    "refreshInstrumentCache signature"
  );
  instruments = replaceExactly(
    instruments,
    "return await downloadInstruments();",
    "return await downloadInstruments(scope);",
    "refreshInstrumentCache scope forwarding"
  );
  instruments = replaceExactly(
    instruments,
    "export async function initializeInstrumentCache() {",
    "export async function initializeInstrumentCache(scope = null) {",
    "initializeInstrumentCache signature"
  );
  instruments = replaceExactly(
    instruments,
    `    console.log(
        "[ZERODHA] No local SQLite DB cache found."
    );

    //--------------------------------------------------
    // Try download
    //--------------------------------------------------

    try {`,
    `    console.log(
        "[ZERODHA] No local SQLite DB cache found."
    );

    // Startup has no authenticated account scope. Do not attempt an
    // unscoped Kite request; the first successful login performs the download.
    if (!scope) {
        console.info("[ZERODHA] Instrument download deferred until an account logs in.");
        return 0;
    }

    //--------------------------------------------------
    // Try download
    //--------------------------------------------------

    try {`,
    "no-scope startup download guard"
  );
  instruments = replaceExactly(
    instruments,
    "        await downloadInstruments();",
    "        await downloadInstruments(scope);",
    "initialize cache scope forwarding"
  );

  synchronizer = replaceExactly(
    synchronizer,
    "let refreshTimer = null;\nlet syncRunning = false;",
    `let refreshTimer = null;
let syncRunning = false;
let authenticatedRefreshScope = null;

// The instrument master is shared data, but Kite authorization is account-scoped.
// Only a scope established by a successful authenticated login may refresh it.
export function setInstrumentRefreshScope(scope) {
    const tenantId = String(scope?.tenantId ?? "").trim();
    const userId = String(scope?.userId ?? "").trim();
    const accountKey = String(scope?.accountKey ?? "primary").trim();

    if (!tenantId || !userId || !accountKey) {
        throw new Error("[ZERODHA MASTER] Complete authenticated account scope is required.");
    }

    authenticatedRefreshScope = {
        ...scope,
        tenantId,
        userId,
        accountKey
    };
}`,
    "authenticated refresh scope state"
  );
  synchronizer = replaceExactly(
    synchronizer,
    `        if (hasMissingOptionLotSize) {
            console.warn(
                "[MASTER CONTRACT DATABASE SYNC]",
                "Active option contracts have missing lot sizes; refreshing the Zerodha master."
            );
            try {
                const refreshed = await refreshInstrumentCache();`,
    `        if (hasMissingOptionLotSize && authenticatedRefreshScope) {
            console.warn(
                "[MASTER CONTRACT DATABASE SYNC]",
                "Active option contracts have missing lot sizes; refreshing the Zerodha master."
            );
            try {
                const refreshed = await refreshInstrumentCache(authenticatedRefreshScope);`,
    "startup lot-size repair scope"
  );
  synchronizer = replaceExactly(
    synchronizer,
    `        }

        synchronizeInstrumentMaster();

    }

    catch (error) {`,
    `        } else if (hasMissingOptionLotSize) {
            console.warn(
                "[MASTER CONTRACT DATABASE SYNC]",
                "Lot-size repair deferred until an authenticated Zerodha account logs in."
            );
        }

        synchronizeInstrumentMaster();

    }

    catch (error) {`,
    "startup deferred repair log"
  );
  synchronizer = replaceExactly(
    synchronizer,
    `export async function refreshInstrumentMaster() {

    if (syncRunning) {
        return;
    }

    syncRunning = true;`,
    `export async function refreshInstrumentMaster() {

    if (syncRunning) {
        return;
    }

    const scope = authenticatedRefreshScope;
    if (!scope) {
        console.info("[MASTER CONTRACT DATABASE SYNC] Daily refresh skipped: no authenticated Zerodha account scope is available.");
        return;
    }

    syncRunning = true;`,
    "scheduled refresh scope guard"
  );
  synchronizer = replaceExactly(
    synchronizer,
    "        await refreshInstrumentCache();\n\n        synchronizeInstrumentMaster();",
    "        await refreshInstrumentCache(scope);\n\n        synchronizeInstrumentMaster();",
    "scheduled refresh scope forwarding"
  );

  login = replaceExactly(
    login,
    `import {
    synchronizeInstrumentMaster
}
from "./instruments/InstrumentSynchronizer.js";`,
    `import {
    synchronizeInstrumentMaster,
    setInstrumentRefreshScope
}
from "./instruments/InstrumentSynchronizer.js";`,
    "login synchronizer import"
  );
  login = replaceExactly(
    login,
    `                    console.log(
                        "[ZERODHA] Synchronizing master contract..."
                    );
                    await refreshInstrumentCache();`,
    `                    console.log(
                        "[ZERODHA] Synchronizing master contract..."
                    );
                    setInstrumentRefreshScope(callbackScope);
                    await refreshInstrumentCache(callbackScope);`,
    "login scope registration and forwarding"
  );

  return {
    [TARGETS.instruments]: instruments,
    [TARGETS.synchronizer]: synchronizer,
    [TARGETS.login]: login,
  };
}

function rollbackLatest() {
  if (!fs.existsSync(BACKUP_DIR)) throw new Error("No patch backup directory exists.");
  const files = Object.values(TARGETS);
  const backups = files.map((target) => {
    const base = path.basename(target);
    const backup = path.join(BACKUP_DIR, `${base}.${STAMP}.bak`);
    return { target, backup };
  });
  // Select the most recent common timestamp by matching backup names.
  const candidates = fs.readdirSync(BACKUP_DIR);
  const stamps = [...new Set(candidates.map(n => n.match(/\.([0-9T-]+Z)\.bak$/)?.[1]).filter(Boolean))].sort().reverse();
  const stamp = stamps[0];
  if (!stamp) throw new Error("No timestamped patch backups found.");
  for (const target of files) {
    const backup = path.join(BACKUP_DIR, `${path.basename(target)}.${stamp}.bak`);
    if (!fs.existsSync(backup)) throw new Error(`Incomplete backup set; missing ${path.basename(backup)}. Nothing restored.`);
  }
  for (const target of files) {
    const backup = path.join(BACKUP_DIR, `${path.basename(target)}.${stamp}.bak`);
    fs.copyFileSync(backup, target);
    console.log(`RESTORED ${path.relative(ROOT, target)}`);
  }
  console.log(`Rollback completed from backup set ${stamp}`);
}

function main() {
  const mode = process.argv[2] || "--check";
  if (mode === "--rollback") return rollbackLatest();

  const changes = buildChanges();
  console.log("ZERODHA INSTRUMENT-MASTER SCOPE REPAIR");
  for (const [file, next] of Object.entries(changes)) {
    const before = read(file);
    const changed = before !== next;
    console.log(`${changed ? "PATCH READY" : "NO CHANGE"}  ${path.relative(ROOT, file)}`);
    console.log(`  SHA256 before: ${sha(before)}`);
    console.log(`  SHA256 after : ${sha(next)}`);
  }

  if (mode !== "--apply") {
    console.log("\nREAD-ONLY CHECK ONLY. Run with --apply to write the three guarded changes.");
    return;
  }

  fs.mkdirSync(BACKUP_DIR, { recursive: true });
  const written = [];
  try {
    for (const [file, next] of Object.entries(changes)) {
      const before = read(file);
      const backup = path.join(BACKUP_DIR, `${path.basename(file)}.${STAMP}.bak`);
      fs.writeFileSync(backup, before, "utf8");
      fs.writeFileSync(file, next, "utf8");
      written.push({ file, backup, before });
      if (read(file) !== next) throw new Error(`Post-write verification failed: ${path.relative(ROOT, file)}`);
      console.log(`APPLIED + VERIFIED  ${path.relative(ROOT, file)}`);
      console.log(`BACKUP              ${path.relative(ROOT, backup)}`);
    }
    console.log("\nPatch applied. No broker adapter, order execution, lot-size value, or validation rule was modified.");
    console.log("Next: run node --check on the three files, then npm run build.");
  } catch (error) {
    console.error("\nPATCH FAILED; restoring files written during this run.");
    for (const item of written.reverse()) {
      fs.copyFileSync(item.backup, item.file);
      console.error(`RESTORED ${path.relative(ROOT, item.file)}`);
    }
    throw error;
  }
}

try {
  main();
} catch (error) {
  console.error(`ERROR: ${error.message}`);
  process.exitCode = 1;
}
