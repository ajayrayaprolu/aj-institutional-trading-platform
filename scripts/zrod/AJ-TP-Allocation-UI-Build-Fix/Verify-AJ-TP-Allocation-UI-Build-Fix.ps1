$ErrorActionPreference='Stop'
$f=Join-Path (Get-Location).Path 'src\components\ChartSettingsPanel.tsx'
$s=[IO.File]::ReadAllText($f)
$checks=[ordered]@{
 'Restored 2:1:1 preferences UI retained'=$s.Contains('AJ_TP_ALLOCATION_UI_RESTORE_V1')
 'Editable preference state retained'=$s.Contains('const [targetWeights, setTargetWeights]')
 'Save preferences retained'=$s.Contains('Save preferences')
 'No stale targetLotAllocation reference' = !$s.Contains('targetLotAllocation')
 'No stale targetLotCount reference' = !$s.Contains('targetLotCount')
 'No stale completedTargetNumbers reference' = !$s.Contains('completedTargetNumbers')
 'Trailing SL section retained'=$s.Contains('AJ_CHART_RISK_DRAG_TRAILING_V1')
}
$bad=@()
foreach($c in $checks.GetEnumerator()){if($c.Value){Write-Host "PASS $($c.Key)" -ForegroundColor Green}else{Write-Host "FAIL $($c.Key)" -ForegroundColor Red;$bad+=$c.Key}}
if($bad.Count){throw "Verification failed: $($bad -join ', ')"};Write-Host 'Static verification passed. Run npm run build.' -ForegroundColor Green
