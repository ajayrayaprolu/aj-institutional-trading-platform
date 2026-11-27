[CmdletBinding()]
param(
    [string]$ProjectRoot = "C:\AI-Institutional"
)

$ErrorActionPreference = "Stop"
$packageRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$targets = @(
    @{
        Relative = "src\charts\ChartEngine.tsx"
        Package  = "src\charts\ChartEngine.tsx"
        Expected = "fe9260aad1abb7977fdac2fd51b4b36e6bc20d7107a780557fc17fdae469cb6f"
        Marker   = "AJ_PRICE_AXIS_ORDER_MENU_V1"
    },
    @{
        Relative = "src\components\ChartQuickTradePanel.tsx"
        Package  = "src\components\ChartQuickTradePanel.tsx"
        Expected = "e5925e6c02f9d7c6254c332a01860b84840db5aeb4ed932cea0611627f475bf6"
        Marker   = "AJ_PRICE_AXIS_ORDER_MENU_V1"
    },
    @{
        Relative = "server\brokerexecution\routes.js"
        Package  = "server\brokerexecution\routes.js"
        Expected = "9d30f1bf4311d4cee933d5088ff22e56e0f0070c48b86a5cc89a8188d124086b"
        Marker   = "AJ_PRICE_AXIS_ORDER_MENU_V1"
    }
)

if (-not (Test-Path -LiteralPath $ProjectRoot -PathType Container)) {
    throw "Project root not found: $ProjectRoot"
}

$resolvedRoot = (Resolve-Path -LiteralPath $ProjectRoot).Path
$alreadyApplied = $true
foreach ($item in $targets) {
    $targetPath = Join-Path $resolvedRoot $item.Relative
    if (-not (Test-Path -LiteralPath $targetPath -PathType Leaf)) {
        throw "Required project file is missing: $targetPath"
    }
    $current = [IO.File]::ReadAllText($targetPath)
    if (-not $current.Contains($item.Marker)) { $alreadyApplied = $false }
}
if ($alreadyApplied) {
    Write-Host "AJ Price Axis Order Menu patch is already applied. No files changed." -ForegroundColor Yellow
    exit 0
}

# Validate every source file before making any backup or changing the project.
foreach ($item in $targets) {
    $targetPath = Join-Path $resolvedRoot $item.Relative
    $packagePath = Join-Path $packageRoot $item.Package
    if (-not (Test-Path -LiteralPath $packagePath -PathType Leaf)) {
        throw "Patch payload missing: $packagePath"
    }

    $current = [IO.File]::ReadAllText($targetPath)
    $normalized = $current.Replace("`r`n", "`n").Replace("`r", "`n")
    $bytes = [Text.Encoding]::UTF8.GetBytes($normalized)
    $sha = [Security.Cryptography.SHA256]::Create()
    try {
        $actual = [BitConverter]::ToString($sha.ComputeHash($bytes)).Replace("-", "").ToLowerInvariant()
    } finally {
        $sha.Dispose()
    }

    if ($actual -ne $item.Expected) {
        throw @"
Source mismatch: $($item.Relative)
Expected SHA256 (normalized): $($item.Expected)
Actual SHA256 (normalized):   $actual
No files have been changed. Your project source differs from the reviewed upload.
Upload the current file before applying a revised patch; do not force this patch.
"@
    }
}

$stamp = Get-Date -Format "yyyyMMdd-HHmmss"
$backupRoot = Join-Path $resolvedRoot "Backups\AJ-PriceAxisOrderMenu-$stamp"
New-Item -ItemType Directory -Path $backupRoot -Force | Out-Null

foreach ($item in $targets) {
    $targetPath = Join-Path $resolvedRoot $item.Relative
    $backupPath = Join-Path $backupRoot $item.Relative
    $backupDir = Split-Path -Parent $backupPath
    New-Item -ItemType Directory -Path $backupDir -Force | Out-Null
    Copy-Item -LiteralPath $targetPath -Destination $backupPath -Force
}

try {
    foreach ($item in $targets) {
        $targetPath = Join-Path $resolvedRoot $item.Relative
        $packagePath = Join-Path $packageRoot $item.Package
        Copy-Item -LiteralPath $packagePath -Destination $targetPath -Force
    }

    foreach ($item in $targets) {
        $targetPath = Join-Path $resolvedRoot $item.Relative
        $content = [IO.File]::ReadAllText($targetPath)
        if (-not $content.Contains($item.Marker)) {
            throw "Post-copy marker check failed: $($item.Relative)"
        }
    }
} catch {
    Write-Warning "Patch copy/verification failed. Restoring all original files."
    foreach ($item in $targets) {
        $backupPath = Join-Path $backupRoot $item.Relative
        $targetPath = Join-Path $resolvedRoot $item.Relative
        if (Test-Path -LiteralPath $backupPath) {
            Copy-Item -LiteralPath $backupPath -Destination $targetPath -Force
        }
    }
    throw
}

Write-Host ""
Write-Host "AJ Price Axis Order Menu patch applied." -ForegroundColor Green
Write-Host "Backups: $backupRoot"
Write-Host "Changed files:"
$targets | ForEach-Object { Write-Host "  $($_.Relative)" }
Write-Host ""
Write-Host "Next: run .\Verify-AJ-PriceAxisOrderMenu-Patch.ps1 -ProjectRoot `"$resolvedRoot`""
