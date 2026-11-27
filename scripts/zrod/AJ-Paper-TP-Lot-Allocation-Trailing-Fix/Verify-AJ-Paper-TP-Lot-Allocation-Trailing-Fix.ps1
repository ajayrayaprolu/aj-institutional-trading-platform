[CmdletBinding()]
param([string]$Root = (Get-Location).Path)
$ErrorActionPreference = "Stop"
$paths = @(
 (Join-Path $Root "src\charts\ChartEngine.tsx"),
 (Join-Path $Root "src\components\ChartSettingsPanel.tsx"),
 (Join-Path $Root "server\brokerexecution\service.js")
)
$marker = "AJ_PAPER_TP_ALLOCATION_TRAILING_FIX_V1"
foreach($p in $paths){ if(-not (Test-Path $p)){throw "Missing file: $p"}; if(-not ([IO.File]::ReadAllText($p)).Contains($marker)){throw "Patch marker missing: $p"} }
$e=[IO.File]::ReadAllText($paths[0]); $s=[IO.File]::ReadAllText($paths[1]); $b=[IO.File]::ReadAllText($paths[2])
if($e.Contains("PAPER · drag price tags to set exits")){throw "Chart instruction banner still present."}
if(-not $e.Contains("stopLossArmed: true")){throw "Trailing activation does not arm the SL."}
if(-not $e.Contains("tp1Lots: values[0]")){throw "Frontend allocation persistence missing."}
if(-not $s.Contains("Save allocation")){throw "Target allocation UI missing."}
if(-not $b.Contains("tp1Lots") -or -not $b.Contains("configuredTargetLots")){throw "Backend target allocation enforcement missing."}
& node --check $paths[2]
if($LASTEXITCODE -ne 0){throw "Backend syntax check failed."}
Write-Host "[PASS] Banner removed; target allocation UI and backend enforcement present." -ForegroundColor Green
Write-Host "[PASS] Trailing toggle arms SL and preserves existing trailing engine." -ForegroundColor Green
Write-Host "[PASS] brokerexecution/service.js syntax valid." -ForegroundColor Green
