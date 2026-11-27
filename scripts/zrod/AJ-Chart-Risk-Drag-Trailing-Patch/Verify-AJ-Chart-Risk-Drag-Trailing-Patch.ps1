[CmdletBinding()]
param([string]$Root = (Get-Location).Path)

$ErrorActionPreference = "Stop"
$enginePath = Join-Path $Root "src\charts\ChartEngine.tsx"
$settingsPath = Join-Path $Root "src\components\ChartSettingsPanel.tsx"
$engine = [System.IO.File]::ReadAllText($enginePath)
$settings = [System.IO.File]::ReadAllText($settingsPath)

if (-not $engine.Contains("// AJ_CHART_RISK_DRAG_TRAILING_V1")) { throw "[FAIL] ChartEngine patch marker missing." }
if (-not $engine.Contains('top: level.y, right: 54 + level.lane * 82')) { throw "[FAIL] TP/SL pills are not positioned at their own price coordinate." }
if (-not $engine.Contains('onTrailingChange={setPaperTrailing}')) { throw "[FAIL] Trailing SL settings callback is not wired." }
if ($engine.Contains("togglePaperTrailing()")) { throw "[FAIL] Old chart overlay trailing toggle remains." }
if (-not $settings.Contains('data-aj-patch="AJ_CHART_RISK_DRAG_TRAILING_V1"')) { throw "[FAIL] Trailing SL settings row missing." }
if (-not $settings.Contains("targetConfirmationEnabled")) { throw "[FAIL] Target Confirmation setting missing." }
if (-not $settings.Contains('slExecutionMode === "positional"')) { throw "[FAIL] Existing SL mode selector missing." }

Write-Host "[PASS] TP/SL pills use level.y." -ForegroundColor Green
Write-Host "[PASS] Trailing SL is wired through Chart Settings." -ForegroundColor Green
Write-Host "[PASS] Target Confirmation control remains present." -ForegroundColor Green
Write-Host "[PASS] Existing SL mode selector remains present." -ForegroundColor Green
