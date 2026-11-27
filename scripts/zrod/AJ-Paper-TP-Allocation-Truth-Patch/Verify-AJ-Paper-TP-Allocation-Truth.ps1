$ErrorActionPreference='Stop'
$root=(Get-Location).Path
$p=[IO.File]::ReadAllText((Join-Path $root 'src\components\ChartSettingsPanel.tsx'))
$s=[IO.File]::ReadAllText((Join-Path $root 'server\brokerexecution\service.js'))
$d=[IO.File]::ReadAllText((Join-Path $root 'server\brokerexecution\store.js'))
$checks=[ordered]@{
 'Controlled actual allocation UI'=$p.Contains('AJ_PAPER_TP_ALLOCATION_TRUTH_V1')
 'Uses ChartEngine allocation props'=$p.Contains('value={targetLotAllocation[key]}')
 'Save callback connected'=$p.Contains('onSaveTargetLotAllocation?.()')
 'Validates sum equals remaining lots'=$p.Contains('allocationTotal === targetLotCount')
 'Backend persists custom lot allocation'=$s.Contains('clean.targetAllocationMode = "CUSTOM"')
 'Paper exits use configured target lots'=$s.Contains('targetLots*lotSize')
 'Completed TP1/TP2/TP3 allocation is zeroed'=([regex]::Matches($s,'risk\.hitTargets=\[\.\.\.hitTargets,reached\.n\];risk\[`tp\$\{reached\.n\}Lots`\]=0;').Count -eq 2)
 'Four-lot default allocation is 2:1:1'=$d.Contains('const weightedOrder = targetCount === 1 ? [0] : targetCount === 2 ? [0, 0, 1] : [0, 0, 1, 2];')
}
$bad=@()
foreach($c in $checks.GetEnumerator()){if($c.Value){Write-Host "PASS $($c.Key)" -ForegroundColor Green}else{Write-Host "FAIL $($c.Key)" -ForegroundColor Red;$bad+=$c.Key}}
if($bad.Count){throw "Verification failed: $($bad -join ', ')"};Write-Host 'Static verification passed. Run npm run build and Paper tests.' -ForegroundColor Green
