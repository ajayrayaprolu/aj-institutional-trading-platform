$ErrorActionPreference = 'Stop'
$root = (Get-Location).Path
$engine = [IO.File]::ReadAllText((Join-Path $root 'src\charts\ChartEngine.tsx'))
$panel = [IO.File]::ReadAllText((Join-Path $root 'src\components\ChartSettingsPanel.tsx'))
$checks = [ordered]@{
 'V3 indicator trailing marker' = $engine.Contains('AJ_INDICATOR_TRAILING_SL_PAPER_V3')
 'Reads runtimePanel.trailingStop' = $engine.Contains('runtimePanel as any)?.trailingStop')
 'Long/short monotonic protection' = $engine.Contains('isLong ? suggested > currentStop : suggested < currentStop')
 'SL remains armed' = $engine.Contains('stopLossArmed: true')
 'Legacy distance trail disabled' = $engine.Contains('trailingDistance: null')
 'Toggle defaults OFF' = $engine.Contains('useState(false)')
 'Toggle green ON / red OFF' = $panel.Contains('background: trailingEnabled ? "#14532d" : "#7f1d1d"')
 'Paper-only guard retained' = $engine.Contains('executionPosition.mode !== "paper"')
}
$failed=@()
foreach($c in $checks.GetEnumerator()){if($c.Value){Write-Host "PASS $($c.Key)" -ForegroundColor Green}else{Write-Host "FAIL $($c.Key)" -ForegroundColor Red;$failed+=$c.Key}}
if($failed.Count){throw "Verification failed: $($failed -join ', ')"}
Write-Host 'Static verification passed. Run npm run build next.' -ForegroundColor Green
