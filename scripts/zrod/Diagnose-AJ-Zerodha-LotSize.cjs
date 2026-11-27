#!/usr/bin/env node
"use strict";

/*
 * Read-only diagnostic for the unresolved Zerodha option lot-size issue.
 * Does not call broker APIs, modify SQLite, or change source files.
 *
 * Run from C:\AI-Institutional:
 *   node .\scripts\Diagnose-AJ-Zerodha-LotSize.cjs
 */
const path = require("node:path");
const fs = require("node:fs");
const { createRequire } = require("node:module");

const root = process.cwd();
if (!fs.existsSync(path.join(root, "package.json"))) {
  console.error("ERROR: Run from C:\\AI-Institutional.");
  process.exit(2);
}
const req = createRequire(path.join(root, "package.json"));
let Database;
try { Database = req("better-sqlite3"); }
catch (e) {
  console.error("ERROR: better-sqlite3 unavailable:", e.message);
  process.exit(2);
}
const dbPath = path.join(root, "server", "zerodha", "data", "zerodha-contract-master.db");
if (!fs.existsSync(dbPath)) {
  console.error("ERROR: Zerodha instrument DB not found:", dbPath);
  process.exit(2);
}
const db = new Database(dbPath, { readonly: true, fileMustExist: true });
try {
  const schema = db.prepare("PRAGMA table_info(instruments)").all();
  const cols = new Set(schema.map(x => x.name));
  const required = ["exchange","segment","symbol","trading_symbol","display_name","instrument_type","expiry","strike","underlying","token_identifier","lot_size","feed_source","active_status","last_updated"];
  const missing = required.filter(x => !cols.has(x));
  if (missing.length) {
    console.log("SCHEMA MISSING COLUMNS:", missing.join(", "));
    process.exit(1);
  }

  const stats = db.prepare(`
    SELECT
      COUNT(*) AS total_options,
      SUM(CASE WHEN lot_size IS NULL OR CAST(lot_size AS INTEGER) <= 0 THEN 1 ELSE 0 END) AS invalid_lot_size,
      SUM(CASE WHEN active_status = 1 THEN 1 ELSE 0 END) AS active_options,
      SUM(CASE WHEN active_status = 1 AND (lot_size IS NULL OR CAST(lot_size AS INTEGER) <= 0) THEN 1 ELSE 0 END) AS active_invalid_lot_size
    FROM instruments
    WHERE feed_source='zerodha'
      AND UPPER(COALESCE(instrument_type,'')) IN ('CE','PE')
  `).get();

  console.log("ZERODHA LOT-SIZE DATABASE DIAGNOSTIC (READ ONLY)");
  console.log("DB:", dbPath);
  console.log("SUMMARY:", JSON.stringify(stats));
  console.log("");

  const rows = db.prepare(`
    SELECT exchange, segment, symbol, trading_symbol, display_name,
           instrument_type, expiry, strike, underlying, token_identifier,
           lot_size, active_status, last_updated
    FROM instruments
    WHERE feed_source='zerodha'
      AND UPPER(COALESCE(instrument_type,'')) IN ('CE','PE')
      AND (
        UPPER(COALESCE(symbol,'')) LIKE '%SENSEX%'
        OR UPPER(COALESCE(trading_symbol,'')) LIKE '%SENSEX%'
        OR UPPER(COALESCE(display_name,'')) LIKE '%SENSEX%'
        OR UPPER(COALESCE(underlying,'')) LIKE '%SENSEX%'
      )
    ORDER BY expiry DESC, strike, instrument_type
    LIMIT 30
  `).all();

  console.log("SENSEX OPTION CONTRACTS (up to 30):");
  for (const r of rows) console.log(JSON.stringify(r));

  const invalidExamples = db.prepare(`
    SELECT exchange, trading_symbol, instrument_type, expiry, strike,
           lot_size, active_status, last_updated
    FROM instruments
    WHERE feed_source='zerodha'
      AND UPPER(COALESCE(instrument_type,'')) IN ('CE','PE')
      AND active_status=1
      AND (lot_size IS NULL OR CAST(lot_size AS INTEGER) <= 0)
    ORDER BY expiry DESC, trading_symbol
    LIMIT 20
  `).all();

  console.log("");
  console.log("ACTIVE OPTION ROWS WITH INVALID LOT SIZE (up to 20):");
  for (const r of invalidExamples) console.log(JSON.stringify(r));

  const sourceChecks = [
    ["Synchronizer refresh hook", path.join(root,"server/zerodha/instruments/InstrumentSynchronizer.js"), "Active option contracts have missing lot sizes"],
    ["Safe lot-size upsert", path.join(root,"server/zerodha/instruments/InstrumentSynchronizer.js"), "WHEN excluded.lot_size > 0"],
    ["Option route lot-size mapping", path.join(root,"server/zerodha/optionsRoute.js"), "lotSize: Number(row.lot_size) || undefined"],
  ];
  console.log("");
  console.log("SOURCE PATCH CHECKS:");
  for (const [label, file, needle] of sourceChecks) {
    const content = fs.existsSync(file) ? fs.readFileSync(file,"utf8") : "";
    console.log(`${label}: ${content.includes(needle) ? "PRESENT" : "NOT FOUND"}`);
  }
  console.log("");
  console.log("No database writes or broker API requests were made.");
} finally {
  db.close();
}
