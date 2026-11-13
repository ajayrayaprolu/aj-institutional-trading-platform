[CmdletBinding()]
param([string]$ProjectRoot = (Get-Location).Path)

$ErrorActionPreference = "Stop"
$ProjectRoot = (Resolve-Path -LiteralPath $ProjectRoot).Path
$StatePath = Join-Path $ProjectRoot "_FIX6011_INSTALL_STATE.json"
if (-not (Test-Path -LiteralPath $StatePath -PathType Leaf)) { throw "No FIX 6.0.1 install state found." }

$state = Get-Content -LiteralPath $StatePath -Raw | ConvertFrom-Json
if ($state.release -ne "AJ_INSTITUTIONAL_FIX6.0.1.1" -or -not $state.files) { throw "Install state is not a valid FIX 6.0.1 state file." }

# Validate every backup/current created file before restoring anything.
foreach ($item in $state.files) {
    $target = Join-Path $ProjectRoot ([string]$item.path)
    if ($item.action -in @("update","delete")) {
        if (-not (Test-Path -LiteralPath $item.backupPath -PathType Leaf)) { throw "Required backup is missing: $($item.path)" }
        $backupHash = (Get-FileHash -LiteralPath $item.backupPath -Algorithm SHA256).Hash
        if ($backupHash -ne [string]$item.originalSha256) { throw "Backup hash mismatch: $($item.path)" }
    } elseif ($item.action -eq "create" -and (Test-Path -LiteralPath $target -PathType Leaf)) {
        $currentHash = (Get-FileHash -LiteralPath $target -Algorithm SHA256).Hash
        if ($currentHash -ne [string]$item.installedSha256) { throw "Created file has changed; rollback stopped: $($item.path)" }
    }
}

foreach ($item in $state.files) {
    $target = Join-Path $ProjectRoot ([string]$item.path)
    if ($item.action -in @("update","delete")) {
        New-Item -ItemType Directory -Path (Split-Path -Parent $target) -Force | Out-Null
        Copy-Item -LiteralPath $item.backupPath -Destination $target -Force
        $restoredHash = (Get-FileHash -LiteralPath $target -Algorithm SHA256).Hash
        if ($restoredHash -ne [string]$item.originalSha256) { throw "Restore verification failed: $($item.path)" }
    } elseif ($item.action -eq "create" -and (Test-Path -LiteralPath $target -PathType Leaf)) {
        Remove-Item -LiteralPath $target -Force
    }
}

Remove-Item -LiteralPath $StatePath -Force
Write-Host ""
Write-Host "FIX 6.0.1 rollback completed." -ForegroundColor Green
Write-Host "Backup retained at: $($state.backupRoot)"
