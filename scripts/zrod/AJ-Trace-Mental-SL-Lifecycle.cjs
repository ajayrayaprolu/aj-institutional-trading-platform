#!/usr/bin/env node
"use strict";

/**
 * AJ Mental SL / Execution Lifecycle Read-Only Tracer
 *
 * Run from the project root:
 *   node scripts/AJ-Trace-Mental-SL-Lifecycle.cjs
 *
 * Or:
 *   node scripts/AJ-Trace-Mental-SL-Lifecycle.cjs "C:\AI-Institutional"
 *
 * Optional:
 *   node scripts/AJ-Trace-Mental-SL-Lifecycle.cjs . --json
 *
 * This script DOES NOT modify source files, databases, orders, or settings.
 * It scans source text and reports likely owners of:
 *   - chart candle finality / completed-candle events
 *   - Mental / Positional SL settings and persistence
 *   - Paper tick-driven exits
 *   - Quick Live exit submission / reconciliation
 *   - position stores and lifecycle tests
 */

const fs = require("node:fs");
const path = require("node:path");

const args = process.argv.slice(2);
const jsonMode = args.includes("--json");
const rootArg = args.find((arg) => !arg.startsWith("--")) || process.cwd();
const ROOT = path.resolve(rootArg);

const SKIP_DIRS = new Set([
  ".git", "node_modules", "dist", "build", "coverage",
  ".next", ".vite", ".turbo", "vendor", "logs", "backups"
]);

const EXTENSIONS = new Set([
  ".js", ".cjs", ".mjs", ".ts", ".tsx", ".jsx",
  ".json", ".ps1", ".sql"
]);

const RULES = [
  {
    id: "MENTAL_SL_SETTING",
    weight: 8,
    re: /slExecutionMode|stop.?loss psychology|positional|mental/i,
    description: "Mental/Positional SL setting, state, or persistence"
  },
  {
    id: "CANDLE_FINALITY",
    weight: 10,
    re: /isFinal|isClosed|candleClosed|barClosed|confirmedCandle|completedCandle|k\.x\b|\.closed\b|finalized|finalised/i,
    description: "Candle completion/finality or confirmed-bar handling"
  },
  {
    id: "CANDLE_FEED",
    weight: 5,
    re: /onCandle|onBar|subscribe.*candle|candle.*subscribe|kline|websocket|WebSocket|FeedManager|onTick/i,
    description: "Market-data feed and candle/tick delivery"
  },
  {
    id: "PAPER_EXIT",
    weight: 10,
    re: /PAPER_STOP_EXIT|PAPER_TARGET_EXIT|stopHit|targetLevels|setPaperPositionRisk|recordPaperEvent/i,
    description: "Paper position risk checks and automatic exits"
  },
  {
    id: "LIVE_EXIT",
    weight: 10,
    re: /placeOrder|submitOrder|exitPosition|closePosition|reducePosition|square.?off|EXIT_ORDER|position.*exit|exit.*position/i,
    description: "Quick Live exit submission or position closure"
  },
  {
    id: "POSITION_LIFECYCLE",
    weight: 7,
    re: /netQuantity|averagePrice|positionKey|initialQuantity|hitTargets|stopLossArmed|tp1Armed/i,
    description: "Position state, quantities, and armed risk levels"
  },
  {
    id: "ORDER_RECONCILIATION",
    weight: 6,
    re: /reconcil|filledQuantity|remainingQuantity|SUBMISSION_UNKNOWN|PARTIALLY_FILLED|isTerminalOrderStatus|mergeOrderState/i,
    description: "Broker order status and reconciliation"
  },
  {
    id: "ALERT_SOUND",
    weight: 5,
    re: /AudioContext|HTMLAudioElement|\.play\(\)|new Audio|sound|notification|toast|STOP.?LOSS WARNING|danger/i,
    description: "Warning UI, sound, or danger alert"
  },
  {
    id: "TEST_COVERAGE",
    weight: 4,
    re: /describe\(|it\(|test\(|PAPER_STOP_EXIT|MENTAL_SL|stop.?loss/i,
    description: "Tests covering execution or stop-loss behaviour"
  }
];

function walk(dir, out) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }

  for (const entry of entries) {
    if (entry.name.startsWith(".") && entry.name !== ".github") continue;
    const full = path.join(dir, entry.name);

    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) walk(full, out);
      continue;
    }

    if (entry.isFile() && EXTENSIONS.has(path.extname(entry.name).toLowerCase())) {
      out.push(full);
    }
  }
}

function inspectFile(file) {
  let source;
  try {
    source = fs.readFileSync(file, "utf8");
  } catch {
    return null;
  }

  const lines = source.split(/\r?\n/);
  const hits = [];
  let score = 0;

  for (const rule of RULES) {
    const matches = [];
    for (let i = 0; i < lines.length; i++) {
      if (rule.re.test(lines[i])) {
        matches.push({
          line: i + 1,
          text: lines[i].trim().slice(0, 240)
        });
      }
      rule.re.lastIndex = 0;
    }

    if (matches.length) {
      score += rule.weight * Math.min(matches.length, 5);
      hits.push({
        id: rule.id,
        description: rule.description,
        count: matches.length,
        examples: matches.slice(0, 5)
      });
    }
  }

  if (!hits.length) return null;

  const relative = path.relative(ROOT, file);
  return { file: relative, score, hits };
}

if (!fs.existsSync(ROOT) || !fs.statSync(ROOT).isDirectory()) {
  console.error(`Project directory not found: ${ROOT}`);
  process.exit(2);
}

const files = [];
walk(ROOT, files);

const results = files
  .map(inspectFile)
  .filter(Boolean)
  .sort((a, b) => b.score - a.score || a.file.localeCompare(b.file));

const report = {
  generatedAt: new Date().toISOString(),
  projectRoot: ROOT,
  scannedFileCount: files.length,
  matchedFileCount: results.length,
  purpose: "Read-only source discovery for Mental SL and Paper/Quick Live execution lifecycle",
  results
};

if (jsonMode) {
  process.stdout.write(JSON.stringify(report, null, 2) + "\n");
} else {
  console.log("\nAJ MENTAL SL / EXECUTION LIFECYCLE SOURCE TRACE");
  console.log("================================================");
  console.log(`Project : ${ROOT}`);
  console.log(`Scanned : ${files.length} source files`);
  console.log(`Matched : ${results.length} files`);
  console.log("\nTOP CANDIDATE FILES (ranked by relevant code matches)\n");

  for (const item of results.slice(0, 60)) {
    console.log(`\n[score ${item.score}] ${item.file}`);
    for (const hit of item.hits) {
      console.log(`  ${hit.id}: ${hit.description} (${hit.count} matches)`);
      for (const example of hit.examples.slice(0, 3)) {
        console.log(`    L${example.line}: ${example.text}`);
      }
    }
  }

  console.log("\n");
  console.log("NEXT STEP:");
  console.log("1. Share the complete output with ChatGPT, or run with --json and upload the JSON.");
  console.log("2. Prioritize files containing PAPER_EXIT, LIVE_EXIT, CANDLE_FINALITY, and MENTAL_SL_SETTING.");
  console.log("3. This is source discovery only; it does not execute trades or change project files.");
}
