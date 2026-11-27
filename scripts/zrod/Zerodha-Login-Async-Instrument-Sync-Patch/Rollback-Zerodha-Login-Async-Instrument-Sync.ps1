[CmdletBinding()]
param(
    [string]$Root = (Split-Path -Parent (Split-Path -Parent $PSScriptRoot))
)

$ErrorActionPreference = "Stop"
$target = Join-Path $Root "server\zerodha\login.js"
$stateFile = Join-Path $Root "scripts\Zerodha-Login-Async-Instrument-Sync-Patch\last-backup.txt"

if (-not (Test-Path -LiteralPath $stateFile)) {
    throw "Backup state file not found. No automatic restore source is recorded."
}
$backup = [System.IO.File]::ReadAllText($stateFile).Trim()
if (-not (Test-Path -LiteralPath $backup)) {
    throw "Recorded backup does not exist: $backup"
}

$current = [System.IO.File]::ReadAllText($target)
if (-not $current.Contains("// AJ_ZERODHA_ASYNC_MASTER_SYNC_V1")) {
    throw "Async patch marker is absent; refusing to overwrite the current login.js."
}

$preRollbackDir = Join-Path $Root ".patch-backups\Zerodha-Login-Async-Instrument-Sync\pre-rollback"
New-Item -ItemType Directory -Path $preRollbackDir -Force | Out-Null
$stamp = Get-Date -Format "yyyyMMdd-HHmmss-fff"
[System.IO.File]::Copy($target, (Join-Path $preRollbackDir "login.js.$stamp.patched.bak"), $false)
[System.IO.File]::Copy($backup, $target, $true)

Push-Location $Root
try {
    & node --check $target
    if ($LASTEXITCODE -ne 0) { throw "Restored login.js failed node --check." }
}
finally { Pop-Location }

Write-Host "[PASS] Restored login.js from: $backup" -ForegroundColor Green
