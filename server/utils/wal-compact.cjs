// File : server/utils/wal-compact.cjs
const Database = require("better-sqlite3");
const fs = require("fs");
const file = process.argv[2];
const triggerBytes = Number(process.argv[3] || 16) * 1048576;
const size = f => { try { return fs.statSync(f).size; } catch { return 0; } };
const mb = n => (n / 1048576).toFixed(1);
const before = size(file + "-wal");
if (before < triggerBytes) {
  console.log(JSON.stringify({ file, action: "skip", walMB: mb(before) }));
  process.exit(0);
}
let db;
try {
  db = new Database(file, { fileMustExist: true, timeout: 5000 });
  db.pragma("busy_timeout = 5000");
  const r = db.pragma("wal_checkpoint(TRUNCATE)")[0] || {};
  console.log(JSON.stringify({
    file, action: r.busy ? "blocked" : "truncated",
    walBeforeMB: mb(before), walAfterMB: mb(size(file + "-wal")), dbMB: mb(size(file)),
    busy: r.busy, frames: r.log, checkpointed: r.checkpointed
  }));
} catch (error) {
  console.log(JSON.stringify({ file, action: "error", error: String(error?.message ?? error) }));
} finally {
  try { db?.close(); } catch { /* ignore */ }
}
