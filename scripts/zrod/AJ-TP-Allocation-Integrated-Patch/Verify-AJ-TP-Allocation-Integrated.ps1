$ErrorActionPreference = 'Stop'
$root = (Get-Location).Path
$checks = @(
    @{ Name='Frontend reads saved allocation weights'; File='src\charts\ChartEngine.tsx'; Marker='aj-paper-tp-allocation-weights' },
    @{ Name='Frontend applies 2:1:1 preference event'; File='src\charts\ChartEngine.tsx'; Marker='aj:tp-allocation-preferences-updated' },
    @{ Name='Chart TP pills have manual lot controls'; File='src\charts\ChartEngine.tsx'; Marker='Increase ${level.key} allocation' },
    @{ Name='Chart pills share one horizontal anchor'; File='src\charts\ChartEngine.tsx'; Marker='top: paperEntryY, right: 54 + level.lane * 132' },
    @{ Name='Frontend persists allocation preferences event'; File='src\components\ChartSettingsPanel.tsx'; Marker='AJ_TP_ALLOCATION_PREFERENCES_EVENT_V1' },
    @{ Name='Backend weighted allocation engine installed'; File='server\brokerexecution\service.js'; Marker='AJ_TP_ALLOCATION_WEIGHTED_BACKEND_V1' },
    @{ Name='Backend persists allocation weights'; File='server\brokerexecution\service.js'; Marker='tpAllocationWeights' },
    @{ Name='Existing indicator trailing SL logic retained'; File='src\charts\ChartEngine.tsx'; Marker='AJ_INDICATOR_TRAILING_SL_TOGGLE_ALWAYS_V1' }
)
$failed = @()
foreach ($check in $checks) {
    $path = Join-Path $root $check.File
    if (!(Test-Path $path)) { Write-Host "FAIL $($check.Name) - missing file" -ForegroundColor Red; $failed += $check.Name; continue }
    $content = [IO.File]::ReadAllText($path)
    if ($content.Contains($check.Marker)) { Write-Host "PASS $($check.Name)" -ForegroundColor Green }
    else { Write-Host "FAIL $($check.Name)" -ForegroundColor Red; $failed += $check.Name }
}
if ($failed.Count) { throw "Verification failed: $($failed -join ', ')" }
Write-Host 'Static verification passed. Run npm run build before placing a Paper test trade.' -ForegroundColor Green
