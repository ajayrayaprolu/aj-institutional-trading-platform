// server\utils/orphan-orders.mjs  - find and close old unfinished (orphan) live orders in the local database.
// It never talks to a broker and never deletes a row.
//   node .\server\utils\orphan-orders.mjs list      show unfinished orders (changes nothing)
//   node .\server\utils\orphan-orders.mjs close     mark unfinished orders from BEFORE TODAY as EXPIRED
//   node .\server\utils\orphan-orders.mjs undo      put back the last "close"
//   add  --db "C:\path\to\file.db"             if the database is not found automatically
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const command = (args[0] ?? "list").toLowerCase();
const dbArg = args.includes("--db") ? args[args.indexOf("--db") + 1] : null;
const FINISHED = new Set(["FILLED", "COMPLETE", "COMPLETED", "CANCELLED", "CANCELED", "REJECTED", "EXPIRED", "CLOSED"]);
const NOTE = "Closed by you: old day order that never finished. Check the broker order book for what really happened.";

function openDb(file, readOnly = false) {
  let Better = null;
  try { Better = require("better-sqlite3"); } catch { Better = null; }
  if (Better) return new Better(file, readOnly ? { readonly: true, fileMustExist: true } : { fileMustExist: true });
  const { DatabaseSync } = require("node:sqlite");
  return new DatabaseSync(file, readOnly ? { readOnly: true } : {});
}

function hasOrders(file) {
  let db;
  try {
    db = openDb(file, true);
    return Boolean(db.prepare("SELECT 1 AS ok FROM sqlite_master WHERE type='table' AND name='execution_orders'").get());
  } catch { return false; } finally { try { db?.close(); } catch { /* ignore */ } }
}

function findFiles(dir, out = [], depth = 0) {
  if (depth > 6) return out;
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const entry of entries) {
    if (["node_modules", ".git", "backups", ".broker-integration-backups", "dist"].includes(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) findFiles(full, out, depth + 1);
    else if (/\.(db|sqlite|sqlite3)$/i.test(entry.name)) out.push(full);
  }
  return out;
}

function findDatabase() {
  if (dbArg) {
    if (!fs.existsSync(dbArg) || !hasOrders(dbArg)) throw new Error(`No execution_orders table in: ${dbArg}`);
    return dbArg;
  }
  const found = findFiles(root).filter(hasOrders);
  if (found.length === 1) return found[0];
  if (!found.length) throw new Error('Database not found in the project. Run again with:  --db "full path to the .db file"');
  throw new Error(`More than one database has execution_orders. Pick one with --db:\n  ${found.join("\n  ")}`);
}

const istDay = (value) => {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(date);
};
const today = istDay(Date.now());
const createdOf = (row) => row.created_at ?? row.updated_at ?? "";
const contractOf = (row) => row.symbol ?? row.trading_symbol ?? row.broker_symbol ?? "?";

function unfinished(db) {
  return db.prepare("SELECT * FROM execution_orders").all()
    .filter((row) => !FINISHED.has(String(row.status ?? "").toUpperCase()))
    .sort((a, b) => String(createdOf(a)).localeCompare(String(createdOf(b))));
}

function print(title, rows) {
  console.log(`\n${title}: ${rows.length}`);
  for (const row of rows) {
    console.log(`  ${istDay(createdOf(row)) || "no date"}  ${String(row.broker).padEnd(10)} ${String(contractOf(row)).padEnd(26)} ${String(row.status).padEnd(18)} broker id: ${row.broker_order_id ? "yes" : "NO"}`);
  }
}

function transaction(db, work) {
  db.exec("BEGIN IMMEDIATE");
  try { work(); db.exec("COMMIT"); } catch (error) { db.exec("ROLLBACK"); throw error; }
}

try {
  const file = findDatabase();
  console.log(`Database: ${file}`);
  const backups = path.join(root, "backups");

  if (command === "list") {
    const db = openDb(file, true);
    const rows = unfinished(db);
    const old = rows.filter((row) => istDay(createdOf(row)) && istDay(createdOf(row)) < today);
    print("Old unfinished orders (close will mark these EXPIRED)", old);
    print("Today or unknown date (close will NOT touch these)", rows.filter((row) => !old.includes(row)));
    db.close();
    console.log("\nNothing was changed.");
  } else if (command === "close") {
    const db = openDb(file);
    db.exec("PRAGMA busy_timeout = 5000");
    const old = unfinished(db).filter((row) => istDay(createdOf(row)) && istDay(createdOf(row)) < today);
    if (!old.length) { console.log("No old unfinished orders. Nothing to do."); db.close(); process.exit(0); }
    const folder = path.join(backups, `orphan-orders-${new Date().toISOString().replace(/[:.]/g, "-")}`);
    fs.mkdirSync(folder, { recursive: true });
    db.exec(`VACUUM INTO '${path.join(folder, "database-copy.db").replace(/'/g, "''")}'`);
    fs.writeFileSync(path.join(folder, "changed-rows.json"), JSON.stringify(old, null, 2));
    const update = db.prepare("UPDATE execution_orders SET status='EXPIRED', status_message=?, updated_at=? WHERE broker=? AND account_key=? AND record_key=?");
    transaction(db, () => { for (const row of old) update.run(NOTE, new Date().toISOString(), row.broker, row.account_key, row.record_key); });
    db.close();
    print("Marked EXPIRED", old);
    console.log(`\nBackup folder: ${folder}`);
  } else if (command === "undo") {
    const last = fs.existsSync(backups) ? fs.readdirSync(backups).filter((name) => name.startsWith("orphan-orders-")).sort().pop() : null;
    if (!last) throw new Error("No earlier close found.");
    const rows = JSON.parse(fs.readFileSync(path.join(backups, last, "changed-rows.json"), "utf8"));
    const db = openDb(file);
    db.exec("PRAGMA busy_timeout = 5000");
    const restore = db.prepare("UPDATE execution_orders SET status=?, status_message=?, updated_at=? WHERE broker=? AND account_key=? AND record_key=?");
    transaction(db, () => { for (const row of rows) restore.run(row.status, row.status_message, row.updated_at, row.broker, row.account_key, row.record_key); });
    db.close();
    console.log(`Put back ${rows.length} orders from ${last}.`);
  } else {
    throw new Error("Use: list, close or undo");
  }
} catch (error) {
  console.error(`STOPPED: ${error.message}`);
  process.exit(1);
}
