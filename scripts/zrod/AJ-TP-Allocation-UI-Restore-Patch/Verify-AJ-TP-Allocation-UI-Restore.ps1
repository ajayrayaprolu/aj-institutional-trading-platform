$ErrorActionPreference='Stop'
$f=Join-Path (Get-Location).Path 'src\components\ChartSettingsPanel.tsx'
$s=[IO.File]::ReadAllText($f)
$checks=[ordered]@{
 'Restored preferences UI marker'=$s.Contains('AJ_TP_ALLOCATION_UI_RESTORE_V1')
 'Default 2:1:1'=$s.Contains('return { tp1: 2, tp2: 1, tp3: 1 };')
 'Editable TP1/TP2/TP3 inputs'=$s.Contains('value={targetWeights[key]}')
 'Save preferences action'=$s.Contains('Save preferences')
 'Persistent browser preference key'=$s.Contains('aj-paper-tp-allocation-weights')
 'Trailing SL section preserved'=$s.Contains('AJ_CHART_RISK_DRAG_TRAILING_V1')
}
$bad=@()
foreach($c in $checks.GetEnumerator()){if($c.Value){Write-Host "PASS $($c.Key)" -ForegroundColor Green}else{Write-Host "FAIL $($c.Key)" -ForegroundColor Red;$bad+=$c.Key}}
if($bad.Count){throw "Verification failed: $($bad -join ', ')"};Write-Host 'UI static verification passed. Run npm run build.' -ForegroundColor Green
