$ErrorActionPreference = "Stop"
$target = "C:\AI-Institutional\src\components\ChartSettingsPanel.tsx"
if (!(Test-Path -LiteralPath $target)) { throw "Missing $target" }
$s = [IO.File]::ReadAllText($target)
$checks = [ordered]@{
  "Panel width is 320px" = $s.Contains("width: 320,")
  "Three-column weight inputs exist" = $s.Contains('gridTemplateColumns: "repeat(3, minmax(0, 1fr))"')
  "Independent weight UI marker exists" = $s.Contains("AJ_CHART_SETTINGS_WEIGHT_UI_V1")
  "Old Allocated display removed" = !$s.Contains("Allocated: {targetLotAllocation")
  "Old max based on current lots removed" = !$s.Contains("max={targetLotCount}")
}
$failed = @()
foreach ($entry in $checks.GetEnumerator()) {
  if ($entry.Value) { Write-Host "PASS: $($entry.Key)" -ForegroundColor Green }
  else { Write-Host "FAIL: $($entry.Key)" -ForegroundColor Red; $failed += $entry.Key }
}
if ($failed.Count) { exit 1 }
Write-Host "UI checks passed. Run npm run build. This does not verify backend persistence or Paper lot calculation."
