[CmdletBinding()]
param([string]$ProjectRoot = "C:\AI-Institutional")
$ErrorActionPreference="Stop"
$root=(Resolve-Path -LiteralPath $ProjectRoot).Path
$s=[IO.File]::ReadAllText((Join-Path $root "server\brokerexecution\store.js"))
$v=[IO.File]::ReadAllText((Join-Path $root "server\brokerexecution\service.js"))
$checks=@(
 @{Name="Default allocation helper";Pass=$s.Contains("function defaultPaperTargetLots")},
 @{Name="New position stores AUTO allocation";Pass=$s.Contains('targetAllocationMode: "AUTO"') -and $s.Contains("...defaultPaperTargetLots(Math.abs(newQty), row.lot_size)")},
 @{Name="Additional AUTO fills recalculate allocation";Pass=$s.Contains("Object.assign(riskState, defaultPaperTargetLots(Math.abs(newQty), effectiveLotSize))")},
 @{Name="CUSTOM allocation survives additional fills";Pass=$s.Contains('riskState.targetAllocationMode === "CUSTOM"') -and $s.Contains("riskState.tp1Lots =")},
 @{Name="Service carries allocation mode";Pass=$v.Contains('"initialQuantity", "targetAllocationMode", "hitTargets"')},
 @{Name="Saved allocation becomes CUSTOM";Pass=$v.Contains("clean.targetAllocationMode = `"CUSTOM`"")}
)
$failed=@()
foreach($c in $checks){if($c.Pass){Write-Host "[PASS] $($c.Name)" -ForegroundColor Green}else{Write-Host "[FAIL] $($c.Name)" -ForegroundColor Red;$failed+=$c.Name}}
if($failed.Count){throw "Verification failed: $($failed -join '; ')"} 
Write-Host "SOURCE CHECKS PASSED. Run npm run build and a four-lot Paper test next." -ForegroundColor Green
