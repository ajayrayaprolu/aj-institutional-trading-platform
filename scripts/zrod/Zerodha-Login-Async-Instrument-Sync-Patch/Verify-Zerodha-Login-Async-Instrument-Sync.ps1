[CmdletBinding()]
param(
    [string]$Root = (Split-Path -Parent (Split-Path -Parent $PSScriptRoot))
)

$ErrorActionPreference = "Stop"
$target = Join-Path $Root "server\zerodha\login.js"
$marker = "// AJ_ZERODHA_ASYNC_MASTER_SYNC_V1"

if (-not (Test-Path -LiteralPath $target)) { throw "Target not found: $target" }
$check = [System.IO.File]::ReadAllText($target)

$responseIndex = $check.IndexOf('res.send(`')
$markerIndex = $check.IndexOf($marker)
if ($responseIndex -lt 0) { throw "[FAIL] Login response res.send() not found." }
if ($markerIndex -lt 0) { throw "[FAIL] Async synchronization marker not found." }
if ($markerIndex -le $responseIndex) { throw "[FAIL] Background synchronization is not after res.send()." }

$awaitIndex = $check.IndexOf('await refreshInstrumentCache(callbackScope)', $markerIndex)
$scopeIndex = $check.IndexOf('setInstrumentRefreshScope(callbackScope);', $markerIndex)
$dbSyncIndex = $check.IndexOf('synchronizeInstrumentMaster()', $markerIndex)
if ($awaitIndex -lt $markerIndex) { throw "[FAIL] Authenticated refresh await missing from background task." }
if ($scopeIndex -lt $markerIndex) { throw "[FAIL] Authenticated refresh scope missing from background task." }
if ($dbSyncIndex -lt $markerIndex) { throw "[FAIL] SQLite synchronization missing from background task." }

$secondMarker = $check.IndexOf($marker, $markerIndex + $marker.Length)
if ($secondMarker -ge 0) { throw "[FAIL] Duplicate async synchronization marker found." }

Push-Location $Root
try {
    & node --check $target
    if ($LASTEXITCODE -ne 0) { throw "[FAIL] node --check failed." }
}
finally { Pop-Location }

Write-Host "[PASS] Login response occurs before background synchronization." -ForegroundColor Green
Write-Host "[PASS] Authenticated refresh and SQLite synchronization are retained in background." -ForegroundColor Green
Write-Host "[PASS] No duplicate marker." -ForegroundColor Green
Write-Host "[PASS] node --check passed." -ForegroundColor Green
