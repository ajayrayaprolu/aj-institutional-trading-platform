//==============================================
// server/utils/ajSpotSniperLog.js
//===============================================
// File sink for the AJ-SPOT+SNIPER logging gate (browser -> POST /api/aj-spot-sniper/log -> logs/aj-spot-sniper.log).
// Read it from PowerShell:   Get-Content .\logs\aj-spot-sniper.log -Wait -Tail 60
// Only text lines are appended; size capped and rotated (5 MB -> .1).
import fs from "fs";
import path from "path";
import express from "express";

const LOG_DIR = path.resolve(process.cwd(), "logs");
const LOG_FILE = path.join(LOG_DIR, "aj-spot-sniper.log");
const MAX_BYTES = 5 * 1024 * 1024;
const MAX_LINES = 500;
const MAX_LINE_LEN = 4000;

const CAPTURE_FILE = path.join(LOG_DIR, "aj-sniper-capture.txt");

export function registerAJSpotSniperLog(app) {

    // raw candles of every chart that has the AJ-SPOT+SNIPER logging on: logs/aj-sniper-capture.txt (JSON text, one entry per chart; not .json on purpose - nodemon restarts the backend when a .json file changes)
    app.post("/api/aj-spot-sniper/capture", express.text({ type: "*/*", limit: "12mb" }), (req, res) => {
        try {
            const body = JSON.parse(typeof req.body === "string" ? req.body : "{}");
            if (!body || typeof body.chartKey !== "string" || typeof body.data !== "object") {
                return res.status(400).json({ ok: false, error: "bad payload" });
            }
            fs.mkdirSync(LOG_DIR, { recursive: true });
            let all = {};
            try { all = JSON.parse(fs.readFileSync(CAPTURE_FILE, "utf8")); } catch { /* new file */ }
            all[body.chartKey] = body.data;
            fs.writeFileSync(CAPTURE_FILE, JSON.stringify(all), "utf8");
            return res.json({ ok: true });
        } catch (error) {
            return res.status(500).json({ ok: false, error: error?.message ?? "capture failed" });
        }
    });

    app.post("/api/aj-spot-sniper/log", (req, res) => {
        try {
            const lines = Array.isArray(req.body?.lines) ? req.body.lines.slice(-MAX_LINES) : [];
            if (lines.length === 0) return res.json({ ok: true, written: 0 });

            fs.mkdirSync(LOG_DIR, { recursive: true });
            try {
                if (fs.statSync(LOG_FILE).size > MAX_BYTES) fs.renameSync(LOG_FILE, LOG_FILE + ".1");
            } catch { /* no file yet */ }

            const text = lines
                .map(l => String(l).replace(/[\r\n]+/g, " ").slice(0, MAX_LINE_LEN))
                .join("\n") + "\n";
            fs.appendFileSync(LOG_FILE, text, "utf8");
            return res.json({ ok: true, written: lines.length });
        } catch (error) {
            return res.status(500).json({ ok: false, error: error?.message ?? "log write failed" });
        }
    });
}
