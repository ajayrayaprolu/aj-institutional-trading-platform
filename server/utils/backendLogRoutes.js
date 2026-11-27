// File : server/utils/backendLogRoutes.js
import express from "express";
import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";

const router = express.Router();
const ROOT = process.cwd();
const LOG_DIRS = [path.join(ROOT, ".logs"), path.join(ROOT, "logs")];
const SERVER_STARTED_AT = Date.now();
const SERVER_INSTANCE_ID = `${process.pid}-${randomUUID()}`;
const MAX_FILE_BYTES = 512 * 1024;
const SAFE_SECRET = /(\b(?:authorization|bearer|access[_ -]?token|refresh[_ -]?token|api[_ -]?key|client[_ -]?secret|password|session[_ -]?id|userSession)\b\s*["']?\s*[:=]\s*["']?)([^\s,;"'}]+)/gi;

function safeMessage(value) {
  return String(value ?? "")
    .replace(/[\r\n\t]+/g, " ")
    .replace(/[ ]{2,}/g, " ")
    .replace(/\bBearer\s+[^\s,;}'"]+/gi, "Bearer [REDACTED]")
    .replace(SAFE_SECRET, "$1[REDACTED]")
    .replace(/\beyJ[A-Za-z0-9_-]{12,}\.[A-Za-z0-9_-]{12,}\.[A-Za-z0-9_-]{8,}\b/g, "[REDACTED_TOKEN]")
    .trim();
}

function lineTime(line) {
  try {
    const parsedJson = JSON.parse(String(line));
    const fromJson = Date.parse(String(parsedJson?.at ?? parsedJson?.timestamp ?? parsedJson?.time ?? ""));
    if (Number.isFinite(fromJson)) return fromJson;
  } catch { /* Most log entries are plain text. */ }
  const match = String(line).match(/(?:^|\s)(\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?)/);
  if (!match) return null;
  const parsed = Date.parse(match[1]);
  return Number.isFinite(parsed) ? parsed : null;
}

function levelOf(message) {
  if (/\b(error|failed|failure|exception|fatal|rejected|timeout)\b/i.test(message)) return "ERROR";
  if (/\b(warn|warning|partial|stale|unavailable)\b/i.test(message)) return "WARN";
  return "INFO";
}

function readTail(file, maxLines) {
  const stat = fs.statSync(file);
  const fd = fs.openSync(file, "r");
  try {
    const length = Math.min(stat.size, MAX_FILE_BYTES);
    const buffer = Buffer.alloc(length);
    fs.readSync(fd, buffer, 0, length, stat.size - length);
    const lines = buffer.toString("utf8").split(/\r?\n/).filter((line) => line.trim());
    if (stat.size > length && lines.length) lines.shift();

    const groups = [];
    for (const raw of lines) {
      const text = raw.trim();
      const isContinuation = /^\s/.test(raw) || /^\s*\}/.test(raw) || /^\s*at\s/.test(raw);
      if (isContinuation && groups.length) {
        groups[groups.length - 1].message += ` ${text}`;
      } else {
        groups.push({ message: text, timestamp: lineTime(text) });
      }
    }
    return groups.slice(-maxLines).map((entry, index) => ({
      timestamp: entry.timestamp ? new Date(entry.timestamp).toISOString() : null,
      message: safeMessage(entry.message),
      level: levelOf(entry.message),
      source: path.basename(file),
      index,
      mtime: stat.mtimeMs,
    }));
  } finally {
    fs.closeSync(fd);
  }
}

router.get("/logs", (req, res) => {
  const limit = Math.max(20, Math.min(500, Number(req.query.limit) || 250));
  const records = [];
  for (const directory of LOG_DIRS) {
    if (!fs.existsSync(directory)) continue;
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      if (!entry.isFile() || !/^[\w.-]+\.log$/i.test(entry.name)) continue;
      const fullPath = path.resolve(directory, entry.name);
      if (!fullPath.startsWith(`${path.resolve(directory)}${path.sep}`)) continue;
      try {
        for (const item of readTail(fullPath, limit)) {
          // backend.log is truncated on server startup; timestamped side logs
          // are filtered to the current process run to avoid stale entries.
          if (item.timestamp && Date.parse(item.timestamp) < SERVER_STARTED_AT) continue;
          records.push(item);
        }
      } catch {
        // A file can be rotated or locked while the monitoring request runs.
      }
    }
  }
  records.sort((a, b) => (Date.parse(a.timestamp || "") || a.mtime) - (Date.parse(b.timestamp || "") || b.mtime) || a.source.localeCompare(b.source) || a.index - b.index);
  const lines = records.slice(-limit).map(({ mtime, index, ...line }) => line);
  res.set("Cache-Control", "no-store").json({
    success: true,
    serverInstanceId: SERVER_INSTANCE_ID,
    serverStartedAt: new Date(SERVER_STARTED_AT).toISOString(),
    asOf: new Date().toISOString(),
    lines,
  });
});

export default router;
