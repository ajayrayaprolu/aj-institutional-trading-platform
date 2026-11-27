$ErrorActionPreference='Stop'
$root=(Get-Location).Path
$b=Get-ChildItem (Join-Path $root '.patch-backups') -Directory -Filter 'AJ-TP-Allocation-Refresh-Drag-Gap-*'|Sort-Object LastWriteTime -Descending|Select-Object -First 1
if(!$b){throw 'No matching patch backup found.'}
$src=Join-Path $b.FullName 'ChartEngine.tsx'
if(!(Test-Path $src)){throw 'Backup ChartEngine.tsx missing; nothing restored.'}
Copy-Item -LiteralPath $src -Destination (Join-Path $root 'src\charts\ChartEngine.tsx') -Force
Write-Host "ROLLBACK COMPLETE. Restored from $($b.FullName)" -ForegroundColor Yellow
