[CmdletBinding()]
param([string]$ProjectRoot="C:\AI-Institutional",[string]$BackupDirectory="")
$ErrorActionPreference="Stop"
$root=(Resolve-Path -LiteralPath $ProjectRoot).Path
if(!$BackupDirectory){
 $parent=Join-Path $root ".patch-backups"
 $item=Get-ChildItem $parent -Directory -Filter "AJ-Paper-TP-Lot-Allocation-*" -ErrorAction SilentlyContinue|Sort-Object Name -Descending|Select-Object -First 1
 if(!$item){throw "No patch backup found."};$BackupDirectory=$item.FullName
}
$b=(Resolve-Path -LiteralPath $BackupDirectory).Path
foreach($n in @("store.js","service.js")){if(!(Test-Path (Join-Path $b $n))){throw "Missing backup: $n"}}
Copy-Item (Join-Path $b "store.js") (Join-Path $root "server\brokerexecution\store.js") -Force
Copy-Item (Join-Path $b "service.js") (Join-Path $root "server\brokerexecution\service.js") -Force
Write-Host "ROLLBACK COMPLETE. Restored only store.js and service.js." -ForegroundColor Green
