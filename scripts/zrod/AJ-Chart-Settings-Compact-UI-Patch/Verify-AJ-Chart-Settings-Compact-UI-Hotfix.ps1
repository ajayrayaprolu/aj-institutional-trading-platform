$ErrorActionPreference = "Stop"
$p = "C:\AI-Institutional\src\components\ChartSettingsPanel.tsx"
$s = [IO.File]::ReadAllText($p)
$checks = @(
  @("320px width", $s.Contains("width: 320,")),
  @("weight UI marker", $s.Contains("AJ_CHART_SETTINGS_WEIGHT_UI_V1")),
  @("no unused targetLotCount destructure", !$s.Contains("  targetLotCount = 1,")),
  @("no unused targetLotAllocation destructure", !$s.Contains("  targetLotAllocation = { tp1: 1, tp2: 0, tp3: 0 },")),
  @("no unused onTargetLotAllocationChange destructure", !$s.Contains("  onTargetLotAllocationChange,")),
  @("no unused onSaveTargetLotAllocation destructure", !$s.Contains("  onSaveTargetLotAllocation,")),
  @("no unused completedTargetNumbers destructure", !$s.Contains("  completedTargetNumbers = [],"))
)
$failed = 0
foreach ($c in $checks) {
  if ($c[1]) { Write-Host "PASS: $($c[0])" -ForegroundColor Green }
  else { Write-Host "FAIL: $($c[0])" -ForegroundColor Red; $failed++ }
}
if ($failed) { exit 1 }
Write-Host "Static hotfix checks passed. Run npm run build."
