//=====================================================================
// File : server/utils/notificationCleanup.js
//=====================================================================
// Notification retention cleanup for aj_notifications table.
// Runs daily at 08:30 IST and deletes notifications older than 2 days.
//=====================================================================

import { scheduleDailyAt0830IST } from "./dailyIstScheduler.js";
import Database from "better-sqlite3";
import path from "path";
import fs from "fs";

// Configuration
const RETENTION_DAYS = 2;
const RETENTION_MS = RETENTION_DAYS * 24 * 60 * 60 * 1000;

// Database path - use the same database as authRoutes.js
const DB_PATH = path.join(process.cwd(), "server", "uiauth", "data", "aj-auth.sqlite");

let stopCleanup = null;

/**
 * Deletes notifications older than RETENTION_DAYS from aj_notifications table.
 * @param {Database} db - better-sqlite3 database instance
 * @returns {number} Number of deleted rows
 */
function cleanupOldNotifications(db) {
  const cutoff = Date.now() - RETENTION_MS;
  const result = db.prepare(`
    DELETE FROM aj_notifications WHERE created_at < ?
  `).run(cutoff);
  return result.changes;
}

/**
 * Starts the daily notification cleanup scheduler.
 * Runs at 08:30 IST every day.
 * @returns {Function} Stop function to cancel the scheduler
 */
export function startNotificationCleanup() {
  if (stopCleanup) return stopCleanup; // Already running

  if (!fs.existsSync(DB_PATH)) {
    console.warn("[NOTIFICATION CLEANUP] Database not found at:", DB_PATH);
    return () => {}; // No-op stop function
  }

  const db = new Database(DB_PATH, { readonly: false });

  stopCleanup = scheduleDailyAt0830IST(async () => {
    try {
      const deleted = cleanupOldNotifications(db);
      if (deleted > 0) {
        console.log(`[NOTIFICATION CLEANUP] Deleted ${deleted} notifications older than ${RETENTION_DAYS} days`);
      }
    } catch (error) {
      console.error("[NOTIFICATION CLEANUP] Failed:", error?.message ?? error);
    }
  });

  console.log("[NOTIFICATION CLEANUP] Scheduled daily at 08:30 IST");
  return stopCleanup;
}

/**
 * Stops the notification cleanup scheduler.
 */
export function stopNotificationCleanup() {
  if (stopCleanup) {
    stopCleanup();
    stopCleanup = null;
    console.log("[NOTIFICATION CLEANUP] Stopped");
  }
}

/**
 * Manual cleanup trigger for testing or immediate execution.
 * @returns {number} Number of deleted rows
 */
export function runNotificationCleanupOnce() {
  if (!fs.existsSync(DB_PATH)) {
    console.warn("[NOTIFICATION CLEANUP] Database not found at:", DB_PATH);
    return 0;
  }

  const db = new Database(DB_PATH, { readonly: false });
  try {
    const deleted = cleanupOldNotifications(db);
    console.log(`[NOTIFICATION CLEANUP] Manual run deleted ${deleted} notifications`);
    return deleted;
  } catch (error) {
    console.error("[NOTIFICATION CLEANUP] Manual run failed:", error?.message ?? error);
    return 0;
  } finally {
    db.close();
  }
}

export default { startNotificationCleanup, stopNotificationCleanup, runNotificationCleanupOnce };