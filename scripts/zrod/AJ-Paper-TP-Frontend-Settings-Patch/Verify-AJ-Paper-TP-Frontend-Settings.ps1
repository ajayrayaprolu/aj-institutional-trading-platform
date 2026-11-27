[CmdletBinding()]
param([string]$ProjectRoot="C:\AI-Institutional")
$ErrorActionPreference="Stop"
$e=[IO.File]::ReadAllText((Join-Path $ProjectRoot "src\charts\ChartEngine.tsx"))
$q=[IO.File]::ReadAllText((Join-Path $ProjectRoot "src\components\ChartQuickTradePanel.tsx"))
$checks=@(
 @{Name="Pre-trade lot count state";Pass=$e.Contains("plannedTargetLotCount")},
 @{Name="Allocation settings follow planned lots";Pass=$e.Contains("allocationLotCount = executionPosition?.mode === `"paper`" ? paperLotCount : plannedTargetLotCount")},
 @{Name="TP1 40 percent default";Pass=$e.Contains("Math.round(allocationLotCount * 0.4)")},
 @{Name="TP2 30 percent default";Pass=$e.Contains("Math.round(allocationLotCount * 0.3)")},
 @{Name="TP3 remainder";Pass=$e.Contains("allocationLotCount - defaultTp1Lots - defaultTp2Lots")},
 @{Name="Pre-trade defaults saved to browser storage";Pass=$e.Contains("aj.paper.defaultTargetLotAllocation")},
 @{Name="Quick Trade quantity callback connected";Pass=$e.Contains("onQuantityLotsChange={setPlannedTargetLotCount}") -and $q.Contains("onQuantityLotsChange?.(quantityCount)")}
)
$failed=@()
foreach($c in $checks){if($c.Pass){Write-Host "[PASS] $($c.Name)" -ForegroundColor Green}else{Write-Host "[FAIL] $($c.Name)" -ForegroundColor Red;$failed+=$c.Name}}
if($failed.Count){throw "Verification failed: $($failed -join '; ')"} 
Write-Host "FRONTEND SOURCE CHECKS PASSED. Run npm run build." -ForegroundColor Green
