[CmdletBinding()]
param([string]$ProjectRoot="C:\AI-Institutional",[string]$BackupDirectory="")
$ErrorActionPreference="Stop"
$root=(Resolve-Path -LiteralPath $ProjectRoot).Path
if(!$BackupDirectory){
 $item=Get-ChildItem (Join-Path $root ".patch-backups") -Directory -Filter "AJ-Paper-TP-Frontend-Settings-*" -ErrorAction SilentlyContinue|Sort-Object Name -Descending|Select-Object -First 1
 if(!$item){throw "No frontend patch backup found."};$BackupDirectory=$item.FullName
}
$b=(Resolve-Path -LiteralPath $BackupDirectory).Path
foreach($n in @("ChartEngine.tsx","ChartQuickTradePanel.tsx")){if(!(Test-Path (Join-Path $b $n))){throw "Missing backup $n"}}
Copy-Item (Join-Path $b "ChartEngine.tsx") (Join-Path $root "src\charts\ChartEngine.tsx") -Force
Copy-Item (Join-Path $b "ChartQuickTradePanel.tsx") (Join-Path $root "src\components\ChartQuickTradePanel.tsx") -Force
Write-Host "ROLLBACK COMPLETE. Restored only ChartEngine.tsx and ChartQuickTradePanel.tsx." -ForegroundColor Green
