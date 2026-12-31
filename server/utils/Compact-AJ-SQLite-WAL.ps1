# File : server/utils/Compact-AJ-SQLite-WAL.ps1
# One-time offline compaction of the huge SQLite write-ahead logs (server\*\data\*.db-wal).
# Merges each WAL into its .db file with PRAGMA wal_checkpoint(TRUNCATE). No data is deleted.
#
#  1. STOP the backend first (close the nodemon / npm run server window; nothing may listen on port 3001).
#  2. pwsh -NoProfile -ExecutionPolicy Bypass -File .\server\utils\Compact-AJ-SQLite-WAL.ps1
#  3. Start the backend again.
#
# NEVER delete a *-wal file by hand: it can hold committed data that is not yet in the .db file.
# Opening a database that has a 10+ GB WAL can take a few minutes per file; let it finish.

param([string]$Root = (Split-Path -Parent (Split-Path -Parent $PSScriptRoot)), [int]$Port = 3001, [switch]$Force)
$Root = [System.IO.Path]::GetFullPath($Root)
$ErrorActionPreference = 'Stop'
if (-not (Test-Path (Join-Path $Root 'server\index.js'))) { throw "Project root not recognised: $Root" }

$listener = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue
if ($listener -and -not $Force) { throw "Something is still listening on port $Port (PID $($listener.OwningProcess -join ',')). Stop the backend first, or use -Force." }

$dbs = Get-ChildItem -Path (Join-Path $Root 'server') -Recurse -File -ErrorAction SilentlyContinue |
       Where-Object { $_.Name -match '\.(db|sqlite)$' -and $_.FullName -notmatch 'node_modules' -and (Test-Path ($_.FullName + '-wal')) }
if (-not $dbs) { Write-Host "No databases with a -wal file found." -ForegroundColor Green; return }

# The temp script must live inside the project so require('better-sqlite3') resolves from its node_modules.
$tmp = Join-Path $Root 'scripts\_wal_compact_tmp.cjs'
$js = @'
const Database = require("better-sqlite3");
const fs = require("fs");
const file = process.argv[2];
const size = f => { try { return fs.statSync(f).size; } catch { return 0; } };
const mb = n => (n / 1048576).toFixed(1) + " MB";
const before = size(file + "-wal");
const db = new Database(file, { fileMustExist: true, timeout: 600000 });
try {
  db.pragma("busy_timeout = 600000");
  const r = db.pragma("wal_checkpoint(TRUNCATE)")[0] || {};
  console.log(`  checkpoint busy=${r.busy} walFrames=${r.log} checkpointed=${r.checkpointed}`);
} finally { db.close(); }
console.log(`  WAL ${mb(before)} -> ${mb(size(file + "-wal"))}   db ${mb(size(file))}`);
'@
Set-Content -Path $tmp -Value $js -Encoding UTF8
try {
  Push-Location $Root
  foreach ($d in $dbs) {
    Write-Host "== $($d.FullName)" -ForegroundColor Cyan
    & node $tmp $d.FullName
    if ($LASTEXITCODE -ne 0) { Write-Host "  FAILED (exit $LASTEXITCODE). Leave the files as they are and tell Claude." -ForegroundColor Red }
  }
} finally { Pop-Location; Remove-Item $tmp -ErrorAction SilentlyContinue }
Write-Host "`nDone. Start the backend again." -ForegroundColor Green
