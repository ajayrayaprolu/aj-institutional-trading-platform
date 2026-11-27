[CmdletBinding(SupportsShouldProcess=$true, ConfirmImpact='High')]
param()

$ErrorActionPreference = 'Stop'
$root = (Get-Location).Path
if (-not (Test-Path (Join-Path $root 'package.json') -PathType Leaf)) {
    throw 'Run this script from C:\AI-Institutional. No files changed.'
}

$specs = @(
    @{ Rel='src\charts\ChartEngine.tsx'; Expected='b9118cbfad46704efa3e6d040b2a0cdd36cb9f3cc9034c712a4195625e25b87d'; Payload='payload\src\charts\ChartEngine.tsx' },
    @{ Rel='server\brokerexecution\service.js'; Expected='afc15ae7eb4270a0f6673f362cbeaa0da88d829cd542e5116993719e70158920'; Payload='payload\server\brokerexecution\service.js' },
    @{ Rel='server\brokerexecution\store.js'; Expected='7567b7022727e877f4dcaf3f6b9c6fd3f031b8f819d7ecc4b6585f57d52cedd7'; Payload='payload\server\brokerexecution\store.js' },
    @{ Rel='src\components\ChartWindow.tsx'; Expected='6d972514abc87a34115139e5924489e03fc1a848379adb1870800b5f4083094b'; Payload='payload\src\components\ChartWindow.tsx' }
)

# Validate every source and payload before creating a backup or changing any file.
$failed = @()
foreach ($item in $specs) {
    $target = Join-Path $root $item.Rel
    $payload = Join-Path $PSScriptRoot $item.Payload
    if (-not (Test-Path $target -PathType Leaf)) { $failed += "$($item.Rel): source missing"; continue }
    if (-not (Test-Path $payload -PathType Leaf)) { $failed += "$($item.Rel): patch payload missing"; continue }
    $actual = (Get-FileHash -LiteralPath $target -Algorithm SHA256).Hash.ToLowerInvariant()
    if ($actual -ne $item.Expected) { $failed += "$($item.Rel): source hash mismatch ($actual)" }
}
if ($failed.Count) { throw ("Preflight failed. No files changed:`n" + ($failed -join "`n")) }

$enginePayload = [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'payload\src\charts\ChartEngine.tsx'))
$servicePayload = [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'payload\server\brokerexecution\service.js'))
$storePayload = [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'payload\server\brokerexecution\store.js'))
$windowPayload = [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'payload\src\components\ChartWindow.tsx'))
if (-not $enginePayload.Contains('AJ_INDEPENDENT_TP_PRICE_ANCHOR_V1') -or
    -not $servicePayload.Contains('AJ_INDEPENDENT_TP_PRICE_ORDER_V1') -or
    -not $storePayload.Contains('AJ_PAPER_WEIGHTED_FILL_RECALC_V1') -or
    -not $windowPayload.Contains('AJ_ALICEBLUE_FRESHNESS_BADGE_REMOVED_V1')) {
    throw 'Patch payload marker validation failed. No files changed.'
}

$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$backup = Join-Path $root ".patch-backups\AJ-Paper-Independent-TP-Drag-Sync-$stamp"
if ($PSCmdlet.ShouldProcess($root, 'Back up four exact source files and install independent TP, drag, weighted-fill and badge fixes')) {
    New-Item -ItemType Directory -Path $backup -Force | Out-Null
    try {
        foreach ($item in $specs) {
            $target = Join-Path $root $item.Rel
            $backupFile = Join-Path $backup $item.Rel
            New-Item -ItemType Directory -Path (Split-Path $backupFile -Parent) -Force | Out-Null
            Copy-Item -LiteralPath $target -Destination $backupFile -Force
        }
        @(
            "Created=$stamp",
            "Patch=AJ-Paper-Independent-TP-Drag-Sync",
            "Files=$($specs.Rel -join ';')"
        ) | Set-Content -LiteralPath (Join-Path $backup 'backup-manifest.txt') -Encoding UTF8

        foreach ($item in $specs) {
            Copy-Item -LiteralPath (Join-Path $PSScriptRoot $item.Payload) -Destination (Join-Path $root $item.Rel) -Force
        }
        Write-Host "PATCH APPLIED. Backup: $backup" -ForegroundColor Green
        Write-Host 'Next: run Verify script and npm run build.' -ForegroundColor Cyan
    }
    catch {
        foreach ($item in $specs) {
            $backupFile = Join-Path $backup $item.Rel
            if (Test-Path $backupFile) {
                Copy-Item -LiteralPath $backupFile -Destination (Join-Path $root $item.Rel) -Force
            }
        }
        throw "Patch failed; original files restored from $backup. $($_.Exception.Message)"
    }
}
