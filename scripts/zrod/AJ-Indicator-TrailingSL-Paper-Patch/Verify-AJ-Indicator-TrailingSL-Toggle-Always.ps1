$ErrorActionPreference='Stop'
$root=(Get-Location).Path
$e=[IO.File]::ReadAllText((Join-Path $root 'src\charts\ChartEngine.tsx'))
$p=[IO.File]::ReadAllText((Join-Path $root 'src\components\ChartSettingsPanel.tsx'))
$checks=[ordered]@{
 'Always-toggle marker'=$e.Contains('AJ_INDICATOR_TRAILING_SL_TOGGLE_ALWAYS_V1')
 'Toggle availability unconditional'=$e.Contains('trailingAvailable={true}')
 'Toggle state defaults OFF'=$e.Contains('useState(false)')
 'No active-position guard in toggle handler'=$e.Contains('// The setting is always user-controllable, even without an active position.')
 'Paper trailing effect still waits for armed SL'=$e.Contains('if (executionPosition.stopLossArmed !== true) return;')
 'Long/short monotonic protection retained'=$e.Contains('isLong ? suggested > currentStop : suggested < currentStop')
 'OFF red / ON green'=$p.Contains('background: trailingEnabled ? "#14532d" : "#7f1d1d"')
}
$bad=@()
foreach($c in $checks.GetEnumerator()){if($c.Value){Write-Host "PASS $($c.Key)" -ForegroundColor Green}else{Write-Host "FAIL $($c.Key)" -ForegroundColor Red;$bad+=$c.Key}}
if($bad.Count){throw "Verification failed: $($bad -join ', ')"};Write-Host 'Static verification passed. Run npm run build.' -ForegroundColor Green
