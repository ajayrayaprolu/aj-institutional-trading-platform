[CmdletBinding()]
param(
    [string]$Root = (Split-Path -Parent (Split-Path -Parent $PSScriptRoot))
)

$ErrorActionPreference = "Stop"
$target = Join-Path $Root "server\zerodha\login.js"
$patchDir = Join-Path $Root "scripts\Zerodha-Login-Async-Instrument-Sync-Patch"
$backupDir = Join-Path $Root ".patch-backups\Zerodha-Login-Async-Instrument-Sync"
$stateFile = Join-Path $patchDir "last-backup.txt"
$marker = "// AJ_ZERODHA_ASYNC_MASTER_SYNC_V1"

if (-not (Test-Path -LiteralPath $target)) {
    throw "Target not found: $target"
}

$source = [System.IO.File]::ReadAllText($target)
if ($source.Contains($marker)) {
    throw "Async synchronization patch marker already exists. Run Verify; do not apply twice."
}

# Find the existing synchronous master-sync block by its unique log message
# and its matching catch block, stopping before the LOGIN RESPONSE section.
$loginResponseToken = "// LOGIN RESPONSE"
$responseHeading = $source.IndexOf($loginResponseToken)
if ($responseHeading -lt 0) {
    throw "LOGIN RESPONSE anchor not found; source was not changed."
}

$syncLogToken = '"[ZERODHA] Synchronizing master contract..."'
$syncLogIndex = $source.IndexOf($syncLogToken)
if ($syncLogIndex -lt 0 -or $syncLogIndex -gt $responseHeading) {
    throw "Expected synchronous master-sync block was not found before LOGIN RESPONSE."
}

$syncTryStart = $source.LastIndexOf("                try {", $syncLogIndex)
if ($syncTryStart -lt 0 -or $syncTryStart -gt $syncLogIndex) {
    throw "Could not locate the master-sync try block safely."
}

# The block ends at the closing brace of its catch, immediately before
# the LOGIN RESPONSE heading. Keep the heading and all response code intact.
$syncBlockEnd = $responseHeading
$syncBlock = $source.Substring($syncTryStart, $syncBlockEnd - $syncTryStart)

if ($syncBlock -notmatch 'setInstrumentRefreshScope\(callbackScope\)' -or
    $syncBlock -notmatch 'await\s+refreshInstrumentCache\(callbackScope\)' -or
    $syncBlock -notmatch 'synchronizeInstrumentMaster\(\)' -or
    $syncBlock -notmatch 'catch\s*\(syncError\)') {
    throw "The located block does not match the expected authenticated sync implementation. No changes made."
}

# Remove only the sync block. Keep a clean separator before LOGIN RESPONSE.
$updated = $source.Remove($syncTryStart, $syncBlock.Length)
$updated = $updated.Insert($syncTryStart, "                ")

# Schedule the same authenticated refresh + SQLite sync after res.send().
# The callback response is therefore sent before the network and DB work starts.
$background = @'
                // AJ_ZERODHA_ASYNC_MASTER_SYNC_V1
                setImmediate(() => {
                    void (async () => {
                        try {
                            console.log("[ZERODHA] Background master contract synchronization started.");
                            setInstrumentRefreshScope(callbackScope);
                            await refreshInstrumentCache(callbackScope);
                            const count = synchronizeInstrumentMaster();
                            console.log("[ZERODHA] Background master contract synchronized:", count);
                        } catch (syncError) {
                            writeZerodhaBackendLog(
                                "error",
                                "[ZERODHA] Background master contract synchronization failed: " +
                                    (syncError?.message || String(syncError))
                            );
                            writeZerodhaBackendLog(
                                "warn",
                                "[ZERODHA] Login succeeded; background master synchronization did not complete."
                            );
                        }
                    })();
                });
'@

# Insert after the exact HTML response and before the outer callback try closes.
$responsePattern = '(?s)(                res\.send\(`.*?                `\);)(\r?\n)(            \})(\r?\n\r?\n            catch \(err\) \{)'
$matches = [regex]::Matches($updated, $responsePattern)
if ($matches.Count -ne 1) {
    throw "Expected exactly one callback res.send()/outer catch boundary; found $($matches.Count). No changes made."
}
$updated = [regex]::Replace(
    $updated,
    $responsePattern,
    [System.Text.RegularExpressions.MatchEvaluator]{
        param($m)
        $m.Groups[1].Value + $m.Groups[2].Value +
        $background + $m.Groups[2].Value +
        $m.Groups[3].Value + $m.Groups[4].Value
    },
    1
)

# Validate in-memory output before writing anything.
$responseIndex = $updated.IndexOf('res.send(`')
$markerIndex = $updated.IndexOf($marker)
$awaitIndex = $updated.IndexOf('await refreshInstrumentCache(callbackScope)', $markerIndex)
$syncLogBeforeResponse = $updated.IndexOf($syncLogToken)
if ($responseIndex -lt 0 -or $markerIndex -le $responseIndex -or $awaitIndex -lt $markerIndex) {
    throw "Pre-write ordering validation failed. No changes made."
}
if ($syncLogBeforeResponse -ge 0 -and $syncLogBeforeResponse -lt $responseIndex) {
    throw "Synchronous master-sync log remains before the response. No changes made."
}

New-Item -ItemType Directory -Path $backupDir -Force | Out-Null
New-Item -ItemType Directory -Path $patchDir -Force | Out-Null
$stamp = Get-Date -Format "yyyyMMdd-HHmmss-fff"
$backup = Join-Path $backupDir "login.js.$stamp.bak"
[System.IO.File]::Copy($target, $backup, $false)

try {
    [System.IO.File]::WriteAllText($target, $updated, [System.Text.UTF8Encoding]::new($false))
    $check = [System.IO.File]::ReadAllText($target)

    $responseIndex = $check.IndexOf('res.send(`')
    $markerIndex = $check.IndexOf($marker)
    $awaitIndex = $check.IndexOf('await refreshInstrumentCache(callbackScope)', $markerIndex)
    if ($responseIndex -lt 0 -or $markerIndex -le $responseIndex -or $awaitIndex -lt $markerIndex) {
        throw "Post-write response/background ordering verification failed."
    }
    if (-not $check.Contains('setInstrumentRefreshScope(callbackScope);')) {
        throw "Authenticated refresh scope call missing after patch."
    }
    if (-not $check.Contains('synchronizeInstrumentMaster()')) {
        throw "SQLite synchronization call missing after patch."
    }

    Push-Location $Root
    try {
        & node --check $target
        if ($LASTEXITCODE -ne 0) { throw "node --check failed with exit code $LASTEXITCODE." }
    }
    finally {
        Pop-Location
    }

    [System.IO.File]::WriteAllText($stateFile, $backup, [System.Text.UTF8Encoding]::new($false))
    Write-Host "[PASS] Login response is sent before background master synchronization." -ForegroundColor Green
    Write-Host "[PASS] Authenticated refresh and SQLite synchronization remain in the background task." -ForegroundColor Green
    Write-Host "[PASS] node --check passed." -ForegroundColor Green
    Write-Host "[BACKUP] $backup" -ForegroundColor Cyan
}
catch {
    [System.IO.File]::Copy($backup, $target, $true)
    Write-Host "[ROLLBACK] Restored original login.js after verification failure." -ForegroundColor Yellow
    throw
}
