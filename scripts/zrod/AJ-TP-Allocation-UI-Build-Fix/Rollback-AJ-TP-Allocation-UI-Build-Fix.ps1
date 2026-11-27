$ErrorActionPreference='Stop'
$root=(Get-Location).Path
$b=Get-ChildItem (Join-Path $root '.patch-backups') -Directory -Filter 'AJ-TP-Allocation-UI-Build-Fix-*'|Sort-Object LastWriteTime -Descending|Select-Object -First 1
if(!$b){throw 'No build-fix backup found.'}
$f=Join-Path $b.FullName 'ChartSettingsPanel.tsx'
if(!(Test-Path $f)){throw 'Backup source missing.'}
Copy-Item $f (Join-Path $root 'src\components\ChartSettingsPanel.tsx') -Force
Write-Host "Restored ChartSettingsPanel.tsx from $($b.FullName)" -ForegroundColor Yellow
