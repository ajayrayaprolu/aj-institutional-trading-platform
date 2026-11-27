$ErrorActionPreference='Stop'
$p=Join-Path (Get-Location).Path 'src\components\ChartWindow.tsx'
$s=[IO.File]::ReadAllText($p)
$checks=[ordered]@{
 'Unused freshness formatter removed' = !$s.Contains('function formatFreshnessAge(ageMs: number | null)')
 'Unused freshness value binding removed' = -not [regex]::IsMatch($s,'(?m)^\s*aliceBlueFreshness\s*,\s*$')
 'Freshness cache setter retained' = $s.Contains('setAliceBlueFreshness')
 'AliceBlue freshness badge remains removed' = $s.Contains('AJ_ALICEBLUE_FRESHNESS_BADGE_REMOVED_V1')
}
$bad=@()
foreach($c in $checks.GetEnumerator()){if($c.Value){Write-Host "PASS $($c.Key)" -ForegroundColor Green}else{Write-Host "FAIL $($c.Key)" -ForegroundColor Red;$bad+=$c.Key}}
if($bad.Count){throw "Verification failed: $($bad -join ', ')"}
Write-Host 'Static verification passed. Run npm run build.' -ForegroundColor Green
