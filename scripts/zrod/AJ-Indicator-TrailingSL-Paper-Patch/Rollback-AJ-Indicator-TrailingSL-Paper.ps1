$ErrorActionPreference='Stop'
$root=(Get-Location).Path
$backup=Get-ChildItem (Join-Path $root '.patch-backups') -Directory -Filter 'AJ-Indicator-TrailingSL-Paper-*' -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending | Select-Object -First 1
if(!$backup){throw 'No AJ Indicator Trailing SL backup found.'}
foreach($file in @('ChartEngine.tsx','ChartSettingsPanel.tsx')){
 $src=Join-Path $backup.FullName $file
 if(!(Test-Path $src)){throw "Backup incomplete: $src"}
}
Copy-Item (Join-Path $backup.FullName 'ChartEngine.tsx') (Join-Path $root 'src\charts\ChartEngine.tsx') -Force
Copy-Item (Join-Path $backup.FullName 'ChartSettingsPanel.tsx') (Join-Path $root 'src\components\ChartSettingsPanel.tsx') -Force
Write-Host "RESTORED from $($backup.FullName)" -ForegroundColor Yellow
