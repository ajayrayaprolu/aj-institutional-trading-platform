[CmdletBinding()]
param([string]$BackupPath)
$ErrorActionPreference='Stop'
$root=(Get-Location).Path
if([string]::IsNullOrWhiteSpace($BackupPath)){
 $b=Get-ChildItem (Join-Path $root '.patch-backups') -Directory -Filter 'AJ-AliceBlue-Badge-TS6133-*' | Sort-Object LastWriteTime -Descending | Select-Object -First 1
 if(-not $b){throw 'No matching backup found.'};$BackupPath=$b.FullName
}
$rel='src\components\ChartWindow.tsx';$src=Join-Path $BackupPath $rel
if(-not (Test-Path $src -PathType Leaf)){throw "Backup file missing: $src"}
Copy-Item -LiteralPath $src -Destination (Join-Path $root $rel) -Force
Write-Host "ROLLBACK COMPLETE: $BackupPath" -ForegroundColor Yellow
