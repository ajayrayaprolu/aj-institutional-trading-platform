$ErrorActionPreference='Stop'
$root=(Get-Location).Path
$b=Get-ChildItem (Join-Path $root '.patch-backups') -Directory -Filter 'AJ-Paper-TP-Allocation-Truth-*'|Sort-Object LastWriteTime -Descending|Select-Object -First 1
if(!$b){throw 'No TP allocation backup found.'}
foreach($f in @('ChartSettingsPanel.tsx','service.js')){if(!(Test-Path (Join-Path $b.FullName $f))){throw "Backup incomplete: $f"}}
Copy-Item (Join-Path $b.FullName 'ChartSettingsPanel.tsx') (Join-Path $root 'src\components\ChartSettingsPanel.tsx') -Force
Copy-Item (Join-Path $b.FullName 'service.js') (Join-Path $root 'server\brokerexecution\service.js') -Force
Write-Host "Restored TP allocation files from $($b.FullName). Trailing SL files were not touched." -ForegroundColor Yellow
