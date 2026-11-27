[CmdletBinding(SupportsShouldProcess=$true, ConfirmImpact='High')]
param()
$ErrorActionPreference='Stop'
$root=(Get-Location).Path
$file=Join-Path $root 'src\components\ChartSettingsPanel.tsx'
if(!(Test-Path $file)){throw 'ChartSettingsPanel.tsx not found. Run from C:\AI-Institutional.'}
$original=[IO.File]::ReadAllText($file)
$src=$original -replace "`r`n","`n"
$stale=@'
  const allocationTotal = targetLotAllocation.tp1 + targetLotAllocation.tp2 + targetLotAllocation.tp3;
  const completedTargets = new Set(completedTargetNumbers);
  const allocationValid = targetLotCount > 0 && allocationTotal === targetLotCount && [1,2,3].every((n) => completedTargets.has(n) ? targetLotAllocation[`tp${n}` as "tp1"|"tp2"|"tp3"] === 0 : true);
'@
if(!$src.Contains($stale)){throw 'Expected three stale allocation-derived declarations were not found exactly. No files changed.'}
if(!$src.Contains('AJ_TP_ALLOCATION_UI_RESTORE_V1')){throw 'Restored 2:1:1 UI marker missing. No files changed.'}
$updated=$src.Replace($stale,'')
if($updated -eq $src){throw 'No source change generated. No files changed.'}
if($updated.Contains('const allocationTotal = targetLotAllocation.') -or $updated.Contains('const completedTargets = new Set(completedTargetNumbers)') -or $updated.Contains('const allocationValid = targetLotCount')){throw 'Stale declarations remain. No files changed.'}
$stamp=Get-Date -Format 'yyyyMMdd-HHmmss'
$backup=Join-Path $root ".patch-backups\AJ-TP-Allocation-UI-Build-Fix-$stamp"
if($PSCmdlet.ShouldProcess($file,'Back up ChartSettingsPanel and remove three obsolete allocation declarations')){
 New-Item -ItemType Directory -Path $backup -Force|Out-Null
 Copy-Item $file (Join-Path $backup 'ChartSettingsPanel.tsx')
 Set-Content (Join-Path $backup 'backup-manifest.txt') @("Created=$stamp","File=$file","Change=Removed obsolete declarations left by previous allocation UI")
 [IO.File]::WriteAllText($file,($updated -replace "`n","`r`n"),[Text.UTF8Encoding]::new($false))
 Write-Host "BUILD FIX APPLIED. Backup: $backup" -ForegroundColor Green
}
