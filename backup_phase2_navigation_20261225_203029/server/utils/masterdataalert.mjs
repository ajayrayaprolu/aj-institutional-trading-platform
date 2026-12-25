//=====================================================================
// File : server/utils/masterdataalert.mjs
//=====================================================================
// Broker master-contract update alerts.
//
// WHAT IT DOES
//   1. Tails  .logs/backend.log  (the file the backend's console output
//      is captured into by ajalgohomes.js).
//   2. Recognises the "download finished and database updated" line of
//      each broker's master-contract refresh, and identifies WHICH broker
//      it was from the line itself:
//
//        aliceblue : [ALICEBLUE SYMBOLS] SQLite contract database updated: N contracts
//        indstocks : [INDSTOCKS SYMBOLS] Total contracts loaded: N
//        fyers     : [FYERS MASTER] Symbol master updated: N contracts
//                    [FYERS EQUITY MASTER] Ready: N equities
//        zerodha   : "ZERODHA MASTER CONTRACT DOWNLOAD" banner, followed by
//                    [MASTER CONTRACT DATABASE SYNC] SQLite synchronized: N
//
//      Cache-load lines such as "Loaded N contracts from SQLite" are NOT
//      updates and are deliberately ignored.
//   3. Appends every detection to  .logs/mastercontractdataupdate.log
//      (one JSON object per line) so there is a separate, easy-to-read
//      record, and so the alerts survive a backend restart.
//   4. Keeps ONE current alert per broker (the latest) and serves them at
//      GET /api/master-data-alerts for the header bell and broker badges.
//
// The watcher starts reading at the CURRENT end of backend.log, so old log
// history is never replayed as new alerts. It never throws into the
// backend: every failure is swallowed.
//=====================================================================

import fs from "node:fs";
import path from "node:path";
import { StringDecoder } from "node:string_decoder";
import { Router } from "express";

//---------------------------------------------------------------------
// Constants
//---------------------------------------------------------------------

const BROKER_LABELS = Object.freeze({
    fyers: "FYERS",
    indstocks: "IndStocks",
    aliceblue: "AliceBlue",
    zerodha: "Zerodha"
});

const DEFAULT_POLL_MS = 3000;
// Two lines for the same broker this close together are ONE update
// (FYERS logs its options master and its equity master back to back).
const COALESCE_MS = 5 * 60 * 1000;
// Zerodha: a "synchronized" line only counts if a download banner was seen
// shortly before it (otherwise it is just the startup cache sync).
const ZERODHA_PENDING_MS = 10 * 60 * 1000;
const MAX_CHUNK_BYTES = 4 * 1024 * 1024;
const MAX_LINE_CHARS = 2000;
const UPDATE_LOG_MAX_BYTES = 1024 * 1024;
const UPDATE_LOG_KEEP_LINES = 400;

// Cheap pre-filter so ordinary log lines cost almost nothing.
const PREFILTER = /MASTER|SYMBOLS\]|Instrument cache unavailable/;

const RULES = [
    {
        broker: "aliceblue",
        source: "contracts",
        re: /\[ALICEBLUE SYMBOLS\]\s+SQLite contract database updated:\s*([\d,]+)\s+contracts/i
    },
    {
        broker: "indstocks",
        source: "contracts",
        re: /\[INDSTOCKS SYMBOLS\]\s+Total contracts loaded:\s*([\d,]+)/i
    },
    {
        broker: "fyers",
        source: "options",
        re: /\[FYERS MASTER\]\s+Symbol master updated:\s*([\d,]+)\s+contracts/i
    },
    {
        broker: "fyers",
        source: "equity",
        re: /\[FYERS EQUITY MASTER\]\s+Ready:\s*([\d,]+)\s+equities/i
    }
];

const ZERODHA_START = /ZERODHA MASTER CONTRACT DOWNLOAD/;
const ZERODHA_DONE = /\[MASTER CONTRACT DATABASE SYNC\]\s+SQLite synchronized:\s*([\d,]+)/i;
const ZERODHA_FAILED =
    /\[MASTER CONTRACT DATABASE SYNC\]\s+(?:Lot-size repair refresh failed|Refresh failed)|\[ZERODHA\]\s+Instrument cache unavailable/i;

//---------------------------------------------------------------------
// State
//---------------------------------------------------------------------

const alerts = new Map();          // broker -> current alert
let config = null;                 // { backendLog, updateLog, pollMs }
let timer = null;
let polling = false;
let offset = 0;
let partial = "";
let decoder = new StringDecoder("utf8");
let zerodhaPendingAt = 0;

//---------------------------------------------------------------------
// Helpers
//---------------------------------------------------------------------

function toCount(text) {
    const value = Number(String(text).replace(/,/g, ""));
    return Number.isFinite(value) ? value : null;
}

function sumSources(sources) {
    const values = Object.values(sources).filter((v) => Number.isFinite(v));
    return values.length ? values.reduce((a, b) => a + b, 0) : null;
}

function publicAlert(alert) {
    return {
        id: alert.id,
        broker: alert.broker,
        label: alert.label,
        message: alert.message,
        count: alert.count,
        sources: { ...alert.sources },
        firstAt: alert.firstAt,
        updatedAt: alert.updatedAt
    };
}

// Pure state transition shared by live detection and history replay.
function applyEvent({ broker, source, count, at }) {
    const label = BROKER_LABELS[broker];
    if (!label) return null;

    const atMs = at.getTime();
    if (!Number.isFinite(atMs)) return null;

    const previous = alerts.get(broker);
    const delta = previous ? atMs - Date.parse(previous.updatedAt) : -1;

    if (previous && delta >= 0 && delta < COALESCE_MS) {
        previous.updatedAt = at.toISOString();
        if (count !== null) previous.sources[source] = count;
        previous.count = sumSources(previous.sources);
        return previous;
    }

    const sources = {};
    if (count !== null) sources[source] = count;

    const alert = {
        id: `${broker}-${atMs}`,
        broker,
        label,
        message: `${label} master contract data downloaded and updated`,
        count: sumSources(sources),
        sources,
        firstAt: at.toISOString(),
        updatedAt: at.toISOString()
    };
    alerts.set(broker, alert);
    return alert;
}

function appendUpdateLog(entry) {
    if (!config) return;
    try {
        fs.mkdirSync(path.dirname(config.updateLog), { recursive: true });
        fs.appendFileSync(config.updateLog, JSON.stringify(entry) + "\n", "utf8");
    } catch {
        /* the alert log must never affect the backend */
    }
}

//---------------------------------------------------------------------
// Public: record an update
//---------------------------------------------------------------------

export function recordMasterDataUpdate(broker, details = {}) {
    const key = String(broker ?? "").toLowerCase();
    const count = Number.isFinite(details.count) ? details.count : null;
    const at = details.at instanceof Date ? details.at : new Date();

    const alert = applyEvent({
        broker: key,
        source: String(details.source || "contracts"),
        count,
        at
    });
    if (!alert) return null;

    appendUpdateLog({
        ts: at.toISOString(),
        broker: key,
        source: String(details.source || "contracts"),
        count,
        line: String(details.line ?? "").slice(0, 300)
    });

    console.log(
        `[MASTER DATA ALERT] ${alert.message}` +
        (count !== null ? ` (${count} ${details.source === "equity" ? "equities" : "contracts"})` : "")
    );

    return publicAlert(alert);
}

export function getMasterDataAlerts() {
    return [...alerts.values()]
        .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
        .map(publicAlert);
}

//---------------------------------------------------------------------
// Log line classification
//---------------------------------------------------------------------

function handleLine(rawLine) {
    if (!rawLine) return;
    const line = rawLine.length > MAX_LINE_CHARS ? rawLine.slice(0, MAX_LINE_CHARS) : rawLine;
    if (!PREFILTER.test(line)) return;

    if (ZERODHA_FAILED.test(line)) {
        zerodhaPendingAt = 0;
        return;
    }

    if (ZERODHA_START.test(line)) {
        zerodhaPendingAt = Date.now();
        return;
    }

    const zerodhaDone = ZERODHA_DONE.exec(line);
    if (zerodhaDone) {
        const pending = zerodhaPendingAt && Date.now() - zerodhaPendingAt <= ZERODHA_PENDING_MS;
        zerodhaPendingAt = 0;
        if (pending) {
            recordMasterDataUpdate("zerodha", {
                source: "contracts",
                count: toCount(zerodhaDone[1]),
                line
            });
        }
        return;
    }

    for (const rule of RULES) {
        const match = rule.re.exec(line);
        if (!match) continue;
        recordMasterDataUpdate(rule.broker, {
            source: rule.source,
            count: toCount(match[1]),
            line
        });
        return;
    }
}

//---------------------------------------------------------------------
// Tail backend.log
//---------------------------------------------------------------------

function resetReader() {
    offset = 0;
    partial = "";
    decoder = new StringDecoder("utf8");
}

function pollOnce() {
    if (polling || !config) return;
    polling = true;

    try {
        let stat;
        try {
            stat = fs.statSync(config.backendLog);
        } catch {
            resetReader();          // file not created yet: start from 0 when it appears
            return;
        }

        if (stat.size < offset) resetReader();   // truncated or rotated
        if (stat.size === offset) return;

        let start = offset;
        if (stat.size - start > MAX_CHUNK_BYTES) {
            start = stat.size - MAX_CHUNK_BYTES;  // huge burst: keep only the newest part
            partial = "";
            decoder = new StringDecoder("utf8");
        }

        const length = stat.size - start;
        const buffer = Buffer.allocUnsafe(length);
        let filled = 0;
        const fd = fs.openSync(config.backendLog, "r");
        try {
            while (filled < length) {
                const n = fs.readSync(fd, buffer, filled, length - filled, start + filled);
                if (n <= 0) break;
                filled += n;
            }
        } finally {
            fs.closeSync(fd);
        }
        offset = start + filled;

        const lines = (partial + decoder.write(buffer.subarray(0, filled))).split(/\r?\n/);
        partial = lines.pop() ?? "";
        if (partial.length > 65536) partial = "";

        for (const line of lines) {
            try {
                handleLine(line);
            } catch {
                /* one bad line must not stop the tail */
            }
        }
    } catch {
        /* never throw into the backend */
    } finally {
        polling = false;
    }
}

//---------------------------------------------------------------------
// Persisted history (.logs/mastercontractdataupdate.log)
//---------------------------------------------------------------------

function loadHistory() {
    if (!config) return;
    try {
        if (!fs.existsSync(config.updateLog)) return;

        const text = fs.readFileSync(config.updateLog, "utf8");
        const lines = text.split(/\r?\n/).filter(Boolean);

        for (const line of lines) {
            try {
                const entry = JSON.parse(line);
                applyEvent({
                    broker: String(entry.broker ?? ""),
                    source: String(entry.source ?? "contracts"),
                    count: Number.isFinite(entry.count) ? entry.count : null,
                    at: new Date(entry.ts)
                });
            } catch {
                /* skip a damaged line */
            }
        }

        // Keep the file small: rewrite with the newest lines only.
        if (Buffer.byteLength(text, "utf8") > UPDATE_LOG_MAX_BYTES) {
            fs.writeFileSync(config.updateLog, lines.slice(-UPDATE_LOG_KEEP_LINES).join("\n") + "\n", "utf8");
        }
    } catch {
        /* history is best-effort */
    }
}

//---------------------------------------------------------------------
// Start / stop
//---------------------------------------------------------------------

export function startMasterDataAlertWatcher(options = {}) {
    if (timer) return stopMasterDataAlertWatcher;

    const logDir = path.join(process.cwd(), ".logs");
    config = {
        backendLog: options.backendLogFile || path.join(logDir, "backend.log"),
        updateLog: options.updateLogFile || path.join(logDir, "mastercontractdataupdate.log"),
        pollMs: Math.max(100, Number(options.pollMs) || DEFAULT_POLL_MS)
    };

    alerts.clear();
    loadHistory();

    // Begin at the current end of the file: only NEW lines are inspected.
    resetReader();
    try {
        offset = fs.statSync(config.backendLog).size;
    } catch {
        offset = 0;
    }

    timer = setInterval(pollOnce, config.pollMs);
    timer.unref?.();

    console.log(
        `[MASTER DATA ALERT] Watching ${path.relative(process.cwd(), config.backendLog) || config.backendLog} ` +
        `-> ${path.relative(process.cwd(), config.updateLog) || config.updateLog}`
    );

    return stopMasterDataAlertWatcher;
}

export function stopMasterDataAlertWatcher() {
    if (timer) clearInterval(timer);
    timer = null;
}

//---------------------------------------------------------------------
// Express router  (mounted at /api/master-data-alerts behind requireAuth)
//---------------------------------------------------------------------

export function createMasterDataAlertRouter() {
    const router = Router();

    router.get("/", (_req, res) => {
        res.set("Cache-Control", "no-store").json({
            success: true,
            generatedAt: new Date().toISOString(),
            watching: Boolean(timer),
            alerts: getMasterDataAlerts()
        });
    });

    return router;
}

export default createMasterDataAlertRouter;
