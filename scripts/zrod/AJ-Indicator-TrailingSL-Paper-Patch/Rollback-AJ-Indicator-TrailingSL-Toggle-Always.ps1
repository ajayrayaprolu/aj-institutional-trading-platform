$ErrorActionPreference='Stop'
$root=(Get-Location).Path
$b=Get-ChildItem (Join-Path $root '.patch-backups') -Directory -Filter 'AJ-Indicator-TrailingSL-Toggle-Always-*'|Sort-Object LastWriteTime -Descending|Select-Object -First 1
if(!$b){throw 'No always-toggle backup found.'}
foreach($f in @('ChartEngine.tsx','ChartSettingsPanel.tsx')){if(!(Test-Path (Join-Path $b.FullName $f))){throw "Backup incomplete: $f"}}
Copy-Item (Join-Path $b.FullName 'ChartEngine.tsx') (Join-Path $root 'src\charts\ChartEngine.tsx') -Force
Copy-Item (Join-Path $b.FullName 'ChartSettingsPanel.tsx') (Join-Path $root 'src\components\ChartSettingsPanel.tsx') -Force
Write-Host "Restored from $($b.FullName)" -ForegroundColor Yellow
