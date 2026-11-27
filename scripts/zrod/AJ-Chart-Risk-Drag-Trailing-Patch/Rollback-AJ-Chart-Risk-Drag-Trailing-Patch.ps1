[CmdletBinding()]
param([string]$Root = (Get-Location).Path)

$ErrorActionPreference = "Stop"
$enginePath = Join-Path $Root "src\charts\ChartEngine.tsx"
$settingsPath = Join-Path $Root "src\components\ChartSettingsPanel.tsx"
$stateFile = Join-Path $Root "scripts\AJ-Chart-Risk-Drag-Trailing-Patch\last-backup.json"

if (-not (Test-Path -LiteralPath $stateFile)) { throw "Patch backup state not found." }
$state = Get-Content -LiteralPath $stateFile -Raw | ConvertFrom-Json
if (-not (Test-Path -LiteralPath $state.engine) -or -not (Test-Path -LiteralPath $state.settings)) {
    throw "One or more recorded backups are missing. Refusing partial rollback."
}

$engine = [System.IO.File]::ReadAllText($enginePath)
$settings = [System.IO.File]::ReadAllText($settingsPath)
if (-not $engine.Contains("// AJ_CHART_RISK_DRAG_TRAILING_V1") -or
    -not $settings.Contains('data-aj-patch="AJ_CHART_RISK_DRAG_TRAILING_V1"')) {
    throw "Patch markers not found in both files. Refusing to overwrite possibly newer edits."
}

$preRollback = Join-Path $Root ".patch-backups\AJ-Chart-Risk-Drag-Trailing-Patch\pre-rollback"
New-Item -ItemType Directory -Path $preRollback -Force | Out-Null
$stamp = Get-Date -Format "yyyyMMdd-HHmmss-fff"
[System.IO.File]::Copy($enginePath, (Join-Path $preRollback "ChartEngine.tsx.$stamp.patched.bak"), $false)
[System.IO.File]::Copy($settingsPath, (Join-Path $preRollback "ChartSettingsPanel.tsx.$stamp.patched.bak"), $false)

[System.IO.File]::Copy($state.engine, $enginePath, $true)
[System.IO.File]::Copy($state.settings, $settingsPath, $true)

Write-Host "[PASS] Restored ChartEngine.tsx and ChartSettingsPanel.tsx from recorded backups." -ForegroundColor Green
