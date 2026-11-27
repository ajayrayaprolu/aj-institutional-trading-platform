$ErrorActionPreference='Stop'
$root=(Get-Location).Path
$b=Get-ChildItem (Join-Path $root '.patch-backups') -Directory -Filter 'AJ-Remove-Unused-UseState-*'|Sort-Object LastWriteTime -Descending|Select-Object -First 1
if(!$b){throw 'No unused-useState backup found.'}
$src=Join-Path $b.FullName 'ChartSettingsPanel.tsx'
if(!(Test-Path $src)){throw 'Backup file missing.'}
Copy-Item $src (Join-Path $root 'src\components\ChartSettingsPanel.tsx') -Force
Write-Host "Restored ChartSettingsPanel.tsx from $($b.FullName)" -ForegroundColor Yellow
