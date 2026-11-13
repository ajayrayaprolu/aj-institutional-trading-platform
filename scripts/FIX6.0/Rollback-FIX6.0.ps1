[CmdletBinding()]
param(
    [string]$ProjectRoot = (Get-Location).Path
)

$ErrorActionPreference = "Stop"
$ProjectRoot = (Resolve-Path -LiteralPath $ProjectRoot).Path
$statePath = Join-Path $ProjectRoot "_FIX6_INSTALL_STATE.json"
if (-not (Test-Path -LiteralPath $statePath -PathType Leaf)) {
    throw "No FIX 6.0 install state was found at $statePath"
}

$state = Get-Content -LiteralPath $statePath -Raw | ConvertFrom-Json
if ($state.release -ne "AJ_INSTITUTIONAL_FIX6.0" -or -not $state.files) {
    throw "The install state is not a valid FIX 6.0 state file."
}

# Validate all backups before restoring any source.
foreach ($item in $state.files) {
    $target = Join-Path $ProjectRoot ([string]$item.path)
    if ($item.action -eq "update") {
        if (-not (Test-Path -LiteralPath $item.backupPath -PathType Leaf)) {
            throw "Required backup is missing; rollback stopped: $($item.path)"
        }
        $backupHash = (Get-FileHash -LiteralPath $item.backupPath -Algorithm SHA256).Hash
        if ($backupHash -ne [string]$item.originalSha256) {
            throw "Backup hash mismatch; rollback stopped: $($item.path)"
        }
    } elseif ($item.action -eq "create" -and (Test-Path -LiteralPath $target -PathType Leaf)) {
        $currentHash = (Get-FileHash -LiteralPath $target -Algorithm SHA256).Hash
        if ($currentHash -ne [string]$item.installedSha256) {
            throw "Created file has been modified since installation; rollback stopped: $($item.path)"
        }
    }
}

foreach ($item in $state.files) {
    $target = Join-Path $ProjectRoot ([string]$item.path)
    if ($item.action -eq "update") {
        Copy-Item -LiteralPath $item.backupPath -Destination $target -Force
        $restoredHash = (Get-FileHash -LiteralPath $target -Algorithm SHA256).Hash
        if ($restoredHash -ne [string]$item.originalSha256) {
            throw "Restored source verification failed: $($item.path)"
        }
    } elseif ($item.action -eq "create" -and (Test-Path -LiteralPath $target -PathType Leaf)) {
        Remove-Item -LiteralPath $target -Force
    }
}

Remove-Item -LiteralPath $statePath -Force
Write-Host ""
Write-Host "FIX 6.0 rollback completed. Original source files were restored." -ForegroundColor Green
Write-Host "Backup retained at: $($state.backupRoot)"
