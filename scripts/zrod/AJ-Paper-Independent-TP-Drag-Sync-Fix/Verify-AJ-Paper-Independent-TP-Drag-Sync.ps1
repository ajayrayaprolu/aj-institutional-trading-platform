$ErrorActionPreference = 'Stop'
$root = (Get-Location).Path
$engine = [IO.File]::ReadAllText((Join-Path $root 'src\charts\ChartEngine.tsx'))
$service = [IO.File]::ReadAllText((Join-Path $root 'server\brokerexecution\service.js'))
$store = [IO.File]::ReadAllText((Join-Path $root 'server\brokerexecution\store.js'))
$window = [IO.File]::ReadAllText((Join-Path $root 'src\components\ChartWindow.tsx'))

$checks = [ordered]@{
    'Independent TP price anchor marker' = $engine.Contains('AJ_INDEPENDENT_TP_PRICE_ANCHOR_V1')
    'Pill idle position uses its own target coordinate' = $engine.Contains('Number.isFinite(pillY) ? pillY : level.y')
    'Pending confirmation keeps pill at pending target coordinate' = $engine.Contains('executionRiskPending?.key === level.key ? executionRiskPending.price')
    'BUY and TP/SL lanes use tighter common spacing' = $engine.Contains('right: 54 + level.lane * 116') -and $engine.Contains('right: 54 + 4 * 116')
    'Pointer drag handler retained' = $engine.Contains('startExecutionRiskDrag(event, level.key)')
    'Independent TP backend marker' = $service.Contains('AJ_INDEPENDENT_TP_PRICE_ORDER_V1')
    'Ordinal TP price-order rejection removed' = !$service.Contains('INVALID_PAPER_TARGET_ORDER') -and !$service.Contains('Armed targets must be ordered from nearest to farthest')
    'Profit-side validation retained' = $service.Contains('Armed profit targets must be beyond average entry')
    'Allocation quantity validation retained' = $service.Contains('INVALID_PAPER_TARGET_ALLOCATION')
    'Weighted fill recalculation marker' = $store.Contains('AJ_PAPER_WEIGHTED_FILL_RECALC_V1')
    'Saved WEIGHTED allocation survives subsequent fills' = $store.Contains('riskState.targetAllocationMode === "WEIGHTED" && riskState.tpAllocationWeights')
    'CUSTOM allocation path retained' = $store.Contains('riskState.targetAllocationMode === "CUSTOM"')
    'AliceBlue freshness badge removed' = $window.Contains('AJ_ALICEBLUE_FRESHNESS_BADGE_REMOVED_V1') -and !$window.Contains('synced {formatFreshnessAge(aliceBlueFreshness.ageMs)}')
}
$failed = @()
foreach ($item in $checks.GetEnumerator()) {
    if ($item.Value) { Write-Host "PASS $($item.Key)" -ForegroundColor Green }
    else { Write-Host "FAIL $($item.Key)" -ForegroundColor Red; $failed += $item.Key }
}
if ($failed.Count) { throw "Verification failed: $($failed -join ', ')" }
Write-Host 'Static verification passed. Run npm run build.' -ForegroundColor Green
