#requires -Version 5.1
<#
.SYNOPSIS
    Rolls back the temporary Zerodha lot-size diagnostic patch.
.DESCRIPTION
    Restores the newest timestamped backup created by
    Apply-Zerodha-LotSize-Diagnostic.ps1.
    Does not touch SQLite or any other project file.
#>

[CmdletBinding()]
param(
    [string]$ProjectRoot = "C:\AI-Institutional",
    [string]$BackupPath = ""
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

$target = Join-Path $ProjectRoot "server\zerodha\instruments\instruments.js"
$backupDir = Join-Path $ProjectRoot "patch-backups\Zerodha-LotSize-Diagnostic"

if (-not (Test-Path -LiteralPath $target -PathType Leaf)) {
    throw "Target source file not found: $target"
}

if ([string]::IsNullOrWhiteSpace($BackupPath)) {
    if (-not (Test-Path -LiteralPath $backupDir -PathType Container)) {
        throw "Backup directory not found: $backupDir"
    }

    $candidate = Get-ChildItem -LiteralPath $backupDir -Filter "instruments.js.*.bak" -File |
        Sort-Object LastWriteTime -Descending |
        Select-Object -First 1

    if (-not $candidate) {
        throw "No timestamped instruments.js backup found in $backupDir"
    }

    $BackupPath = $candidate.FullName
}

if (-not (Test-Path -LiteralPath $BackupPath -PathType Leaf)) {
    throw "Specified backup does not exist: $BackupPath"
}

# Preserve the currently patched file before restoring, for recovery/audit.
$rollbackTimestamp = Get-Date -Format "yyyyMMdd-HHmmss-fff"
$preRestore = Join-Path $backupDir "instruments.js.pre-rollback.$rollbackTimestamp.bak"
New-Item -ItemType Directory -Path $backupDir -Force | Out-Null
Copy-Item -LiteralPath $target -Destination $preRestore -Force

try {
    Copy-Item -LiteralPath $BackupPath -Destination $target -Force

    $restored = [System.IO.File]::ReadAllText($target)
    if ($restored.Contains("[ZERODHA LOT DIAGNOSTIC]")) {
        throw "Rollback verification failed: diagnostic marker remains in restored source."
    }

    Write-Host "[PASS] Original instruments.js restored." -ForegroundColor Green
    Write-Host "[RESTORED FROM] $BackupPath" -ForegroundColor Cyan
    Write-Host "[PRE-RESTORE COPY] $preRestore" -ForegroundColor DarkCyan
}
catch {
    Write-Host "[FAIL] Rollback failed: $($_.Exception.Message)" -ForegroundColor Red
    Write-Host "Recovery backup of pre-restore file: $preRestore" -ForegroundColor Yellow
    throw
}
