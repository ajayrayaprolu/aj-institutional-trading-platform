# File : server/utils/Compact-AJ-SQLite-WAL-Online.ps1
# Safe, schedulable WAL compaction. The backend can KEEP RUNNING.
#
# For each server\*\data\*.db / *.sqlite whose -wal file is at least $ThresholdMB, it opens a SECOND connection and runs
# PRAGMA wal_checkpoint(TRUNCATE) with a 5-second busy timeout. If a reader is holding an old snapshot the checkpoint
# reports "blocked", changes nothing and tries again next run. Nothing is deleted; no data is lost.
# Every run appends one line per database to .logs\wal-compact.log (rotated at 5 MB).
#
# Manual run:   pwsh -NoProfile -ExecutionPolicy Bypass -File .\server\utils\Compact-AJ-SQLite-WAL-Online.ps1
# Schedule it:  .\server\utils\Register-AJ-WalCompactTask.ps1
# Use Compact-AJ-SQLite-WAL.ps1 (backend stopped) only for a WAL that has already grown to gigabytes.

param([string]$Root = (Split-Path -Parent (Split-Path -Parent $PSScriptRoot)), [int]$ThresholdMB = 16)
$Root = [System.IO.Path]::GetFullPath($Root)
$ErrorActionPreference = 'Stop'
if (-not (Test-Path (Join-Path $Root 'server\index.js'))) { throw "Project root not recognised: $Root" }

$logDir = Join-Path $Root '.logs'
New-Item -ItemType Directory -Force -Path $logDir | Out-Null
$logFile = Join-Path $logDir 'wal-compact.log'
if ((Test-Path $logFile) -and ((Get-Item $logFile).Length -gt 5MB)) { Move-Item -Force $logFile ($logFile + '.old') }

# Helper lives inside the project so require('better-sqlite3') resolves from its node_modules.
$toolDir = Join-Path $Root 'scripts\aj-tools'
New-Item -ItemType Directory -Force -Path $toolDir | Out-Null
$helper = Join-Path $toolDir 'wal-compact.cjs'
$js = @'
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
'@
Set-Content -Path $helper -Value $js -Encoding UTF8

$dbs = Get-ChildItem -Path (Join-Path $Root 'server') -Recurse -File -ErrorAction SilentlyContinue |
       Where-Object { $_.Name -match '\.(db|sqlite)$' -and $_.FullName -notmatch 'node_modules' -and (Test-Path ($_.FullName + '-wal')) }
$stamp = Get-Date -Format 'yyyy-MM-dd HH:mm:ss'
try {
  Push-Location $Root
  foreach ($d in $dbs) {
    $out = & node $helper $d.FullName $ThresholdMB 2>&1 | Out-String
    $line = "$stamp $($out.Trim())"
    Add-Content -Path $logFile -Value $line
    if ($out -match '"action":"(truncated|blocked|error)"') { Write-Host $line }
  }
} finally { Pop-Location }
Write-Host "Done. Log: $logFile"
