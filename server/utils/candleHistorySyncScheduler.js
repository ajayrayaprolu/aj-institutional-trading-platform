// File : server/utils/candleHistorySyncScheduler.js
import { spawn } from "node:child_process";
import { appendFileSync, createWriteStream, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const IST_OFFSET_MS = 330 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const RUN_HOUR = 15;
const RUN_MINUTE = 46;
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const LOG_DIR = path.join(ROOT, ".logs");
const STATE_FILE = path.join(LOG_DIR, "candle-history-sync-state.json");
const SYNC_LOG = path.join(LOG_DIR, "candle-history-sync.log");
const SYNC_SCRIPT = path.join(ROOT, "server", "utils", "Sync-CandleHistory.mjs");

let schedulerStarted = false;
let activeChild = null;

function istDateParts(date = new Date()) {
  const shifted = new Date(date.getTime() + IST_OFFSET_MS);
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
    hour: shifted.getUTCHours(),
    minute: shifted.getUTCMinutes(),
  };
}

function dateKey({ year, month, day }) {
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function isWeekday({ year, month, day }) {
  const dayOfWeek = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  return dayOfWeek >= 1 && dayOfWeek <= 5;
}

function targetTimeFor({ year, month, day }) {
  return Date.UTC(year, month - 1, day, RUN_HOUR, RUN_MINUTE) - IST_OFFSET_MS;
}

function readState() {
  try {
    if (!existsSync(STATE_FILE)) return {};
    return JSON.parse(readFileSync(STATE_FILE, "utf8"));
  } catch (error) {
    console.error("[HISTORY SYNC SCHEDULER] Could not read state:", error?.message ?? error);
    return {};
  }
}

function writeState(state) {
  mkdirSync(LOG_DIR, { recursive: true });
  const temporaryFile = `${STATE_FILE}.tmp`;
  writeFileSync(temporaryFile, `${JSON.stringify(state)}\n`, "utf8");
  renameSync(temporaryFile, STATE_FILE);
}

function appendSyncLog(message) {
  mkdirSync(LOG_DIR, { recursive: true });
  appendFileSync(SYNC_LOG, `${new Date().toISOString()} ${message}\n`, "utf8");
}

function runSync(date) {
  const currentState = readState();
  if (currentState.startedDate === date || activeChild) return false;

  writeState({ startedDate: date, startedAt: new Date().toISOString(), status: "running" });
  appendSyncLog(`[HISTORY SYNC SCHEDULER] Starting all cached broker history for ${date} (after 15:45 IST).`);

  const child = spawn(process.execPath, [
    "--experimental-strip-types",
    SYNC_SCRIPT,
    `--date=${date}`,
  ], {
    cwd: ROOT,
    env: process.env,
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });
  activeChild = child;

  const output = (stream) => stream.pipe(createWriteStream(SYNC_LOG, { flags: "a" }));
  output(child.stdout);
  output(child.stderr);

  child.once("error", (error) => {
    const message = String(error?.message ?? error).replace(/[\r\n]+/g, " ");
    appendSyncLog(`[HISTORY SYNC SCHEDULER] Could not start sync: ${message}`);
    writeState({ startedDate: date, startedAt: readState().startedAt, finishedAt: new Date().toISOString(), status: "start-failed", error: message.slice(0, 300) });
    activeChild = null;
  });

  let startError = null;
  child.once("error", (error) => {
    startError = String(error?.message ?? error).replace(/[\r\n]+/g, " ");
  });

  child.once("close", (code, signal) => {
    if (startError) return;
    const status = code === 0 ? "completed" : code === 2 ? "completed-with-warnings" : "failed";
    appendSyncLog(`[HISTORY SYNC SCHEDULER] Sync ${status}; exitCode=${code ?? "null"}, signal=${signal ?? "none"}.`);
    writeState({ startedDate: date, startedAt: readState().startedAt, finishedAt: new Date().toISOString(), status, exitCode: code ?? null, signal: signal ?? null });
    activeChild = null;
  });

  return true;
}

export function startCandleHistorySyncScheduler() {
  if (schedulerStarted) return;
  schedulerStarted = true;

  function scheduleNext() {
    const now = Date.now();
    const today = istDateParts(new Date(now));
    const todayKey = dateKey(today);
    const todayRunAt = targetTimeFor(today);

    if (isWeekday(today) && now >= todayRunAt && readState().startedDate !== todayKey) {
      runSync(todayKey);
      setTimeout(scheduleNext, 1000).unref?.();
      return;
    }

    for (let offset = 0; offset <= 7; offset += 1) {
      const candidate = istDateParts(new Date(now + offset * DAY_MS));
      const candidateAt = targetTimeFor(candidate);
      if (!isWeekday(candidate) || candidateAt <= now) continue;

      const timer = setTimeout(() => {
        const dueNow = istDateParts();
        const dueMinute = dueNow.hour * 60 + dueNow.minute;
        if (isWeekday(dueNow) && dueMinute >= RUN_HOUR * 60 + RUN_MINUTE) {
          runSync(dateKey(dueNow));
        }
        scheduleNext();
      }, candidateAt - now);
      timer.unref?.();
      return;
    }
  }

  mkdirSync(LOG_DIR, { recursive: true });
  const now = istDateParts();
  const todayKey = dateKey(now);
  if (isWeekday(now) && (now.hour > RUN_HOUR || (now.hour === RUN_HOUR && now.minute >= RUN_MINUTE)) && readState().startedDate !== todayKey) {
    runSync(todayKey);
  }
  scheduleNext();
  console.info("[HISTORY SYNC SCHEDULER] Daily weekday candle refresh scheduled for 15:46 IST.");
}
