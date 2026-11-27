$ErrorActionPreference = "Stop"
$Root = (Get-Location).Path
if ([IO.Path]::GetFullPath($Root) -ne [IO.Path]::GetFullPath("C:\AI-Institutional")) { throw "Run from C:\AI-Institutional." }

$checks = @(
  @{File="server\brokerexecution\store.js"; Pattern="const weightedOrder = targetCount === 1 ? [0] : targetCount === 2 ? [0, 0, 1] : [0, 0, 1, 2];"},
  @{File="server\brokerexecution\store.js"; Pattern="const completedTargets = new Set((Array.isArray(riskState.hitTargets) ? riskState.hitTargets : []).map(Number));"},
  @{File="server\brokerexecution\service.js"; Pattern="const remainingLots=Math.max(1,Math.ceil(Math.abs(signedQty)/lotSize));"},
  @{File="server\brokerexecution\service.js"; Pattern="completedTargets.has(index+1)"},
  @{File="server\brokerexecution\service.js"; Pattern="level.lots>0"},
  @{File="src\charts\ChartEngine.tsx"; Pattern="const completedPaperTargets = new Set((executionPosition?.hitTargets ?? []).map(Number));"},
  @{File="src\charts\ChartEngine.tsx"; Pattern="const paperLotCount = Math.max(1, Math.ceil(Math.abs(Number(executionPosition?.netQuantity) || 0)"},
  @{File="src\components\ChartSettingsPanel.tsx"; Pattern="completedTargetNumbers = [],"}
)
$failed = @()
foreach ($check in $checks) {
  $path = Join-Path $Root $check.File
  if (!(Test-Path -LiteralPath $path) -or !(Select-String -LiteralPath $path -SimpleMatch $check.Pattern -Quiet)) {
    $failed += "$($check.File): $($check.Pattern)"
  } else {
    Write-Host "PASS $($check.File) :: $($check.Pattern)" -ForegroundColor Green
  }
}
$componentText = [IO.File]::ReadAllText((Join-Path $Root "src\components\ChartSettingsPanel.tsx"))
if ($componentText -match 'targetLotAllocationLocked\s*=\s*false') {
  $failed += "ChartSettingsPanel.tsx still destructures unused targetLotAllocationLocked"
} else {
  Write-Host "PASS ChartSettingsPanel.tsx :: unused targetLotAllocationLocked binding removed" -ForegroundColor Green
}
if ($failed.Count) { $failed | ForEach-Object { Write-Host "FAIL $_" -ForegroundColor Red }; exit 1 }
Write-Host "Static source checks passed. Run npm run build and Paper lifecycle tests before Paper use." -ForegroundColor Green