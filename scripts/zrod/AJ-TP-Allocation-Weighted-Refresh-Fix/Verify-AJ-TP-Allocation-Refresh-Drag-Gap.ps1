$ErrorActionPreference='Stop'
$root=(Get-Location).Path
$front=[IO.File]::ReadAllText((Join-Path $root 'src\charts\ChartEngine.tsx'))
$back=[IO.File]::ReadAllText((Join-Path $root 'server\brokerexecution\service.js'))
$checks=[ordered]@{
 'Weighted refresh V2 installed'=$front.Contains('AJ_TP_ALLOCATION_WEIGHTED_REFRESH_V2')
 'Legacy integer-allocation early return removed' = !$front.Contains('const hasAllocation = [executionPosition.tp1Lots')
 'Saved 2:1:1 weights are sent to Paper risk endpoint'=$front.Contains('savePaperRisk({ tpAllocationWeights: targetAllocationWeights })')
 'Manual CUSTOM allocations are preserved'=$front.Contains('executionPosition.targetAllocationMode === "CUSTOM"')
 'Backend weighted allocation engine remains installed'=$back.Contains('AJ_TP_ALLOCATION_WEIGHTED_BACKEND_V1')
 'Backend marks manual allocation CUSTOM'=$back.Contains('targetAllocationMode = "CUSTOM"')
 'Pointer capture enabled for pill drag'=$front.Contains('setPointerCapture(pointerId)')
 'Pointer cancellation cleans up drag'=$front.Contains('window.removeEventListener("pointercancel", onCancel)')
 'Dragged pill follows pointer vertically'=$front.Contains('candleSeries.current?.priceToCoordinate(executionRiskDrag.price)')
 'Drag preview price guide displayed'=$front.Contains('— release to set')
 'Pill lane spacing reduced'=$front.Contains('level.lane * 120') -and !$front.Contains('level.lane * 132')
 'Trailing SL toggle and indicator trail retained'=$front.Contains('AJ_INDICATOR_TRAILING_SL_TOGGLE_ALWAYS_V1') -and $front.Contains('?.trailingStop')
}
$failed=@()
foreach($c in $checks.GetEnumerator()){if($c.Value){Write-Host "PASS $($c.Key)" -ForegroundColor Green}else{Write-Host "FAIL $($c.Key)" -ForegroundColor Red;$failed+=$c.Key}}
if($failed.Count){throw "Verification failed: $($failed -join ', ')"}
Write-Host 'Static verification passed. Run npm run build and inspect the existing Paper position before another trade.' -ForegroundColor Green
