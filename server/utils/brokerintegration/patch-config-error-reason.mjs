#!/usr/bin/env node
// File : server/utils/brokerintegration/patch-config-error-reason.mjs
// Run  : node server\utils\brokerintegration\patch-config-error-reason.mjs          (apply)
//        node server\utils\brokerintegration\patch-config-error-reason.mjs undo     (restore the backup)
//
// ONE-LINE change in server/brokerexecution/brokerConfigRoutes.js: when "Save configuration" fails, the UI now says WHY
// (missing encryption key / cannot decrypt / database locked / read-only / constraint) instead of the generic
// "SQLite transaction failed". The reason is a fixed phrase - never the raw error text, never a secret.
// Backup: .broker-integration-backups\config-error-reason\brokerConfigRoutes.js
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const target = path.join(ROOT, "server", "brokerexecution", "brokerConfigRoutes.js");
const backupDir = path.join(ROOT, ".broker-integration-backups", "config-error-reason");
const backup = path.join(backupDir, "brokerConfigRoutes.js");

if (process.argv[2] === "undo") {
  if (!fs.existsSync(backup)) { console.error("No backup found."); process.exit(1); }
  fs.copyFileSync(backup, target); console.log("Restored brokerConfigRoutes.js from backup. Restart the server."); process.exit(0);
}
const raw = fs.readFileSync(target, "utf8");
const eol = raw.includes("\r\n") ? "\r\n" : "\n";
const text = raw.replace(/\r\n/g, "\n");
if (text.includes("AJ_CONFIG_REASON")) { console.log("Already patched."); process.exit(0); }
const oldLine = `    return res.status(500).json({ success: false, error: "Configuration save failed. The SQLite transaction failed; previous values were retained where the transaction rolled back." });`;
if (!text.includes(oldLine)) { console.error("The expected line was not found (file differs from the version this patch was written for). Nothing changed."); process.exit(1); }
const newCode = `    // AJ_CONFIG_REASON: say WHY the save failed using a fixed phrase (never the raw error text).
    const failure = String(error?.message || error);
    const reason = /AJ_CONFIG_ENCRYPTION_KEY/.test(failure) ? "the server process has no valid AJ_CONFIG_ENCRYPTION_KEY"
      : /unable to authenticate data|unsupported state|unknown encrypted settings format/i.test(failure) ? "stored values cannot be decrypted with the server's AJ_CONFIG_ENCRYPTION_KEY"
      : /SQLITE_BUSY|database is locked/i.test(failure) ? "the database is locked by another process"
      : /readonly|read-only/i.test(failure) ? "the database is read-only for the server process"
      : /constraint/i.test(failure) ? "a database constraint rejected the value"
      : /cannot verify broker assignments/i.test(failure) ? "the server could not read your broker assignments"
      : "see the server console line starting [CONFIG] Save failed";
    return res.status(500).json({ success: false, reason, error: \`Configuration save failed: \${reason}. Previous values were retained.\` });`;
fs.mkdirSync(backupDir, { recursive: true }); fs.copyFileSync(target, backup);
fs.writeFileSync(target, text.replace(oldLine, newCode).replace(/\n/g, eol));
console.log("Patched. Backup saved to .broker-integration-backups\\config-error-reason\\. Restart the server, press Save again and read the message.");
