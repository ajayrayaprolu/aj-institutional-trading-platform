[CmdletBinding()]
param([string]$Root = (Get-Location).Path)
$ErrorActionPreference="Stop"
$stateFile=Join-Path $Root "scripts\AJ-Paper-TP-Lot-Allocation-Trailing-Fix\last-backup.json"
if(-not(Test-Path $stateFile)){throw "Recorded backup state not found."}
$st=Get-Content $stateFile -Raw|ConvertFrom-Json
$targets=@(
 @{path=(Join-Path $Root "src\charts\ChartEngine.tsx");backup=$st.engine},
 @{path=(Join-Path $Root "src\components\ChartSettingsPanel.tsx");backup=$st.settings},
 @{path=(Join-Path $Root "server\brokerexecution\service.js");backup=$st.service}
)
foreach($x in $targets){if(-not(Test-Path $x.path)-or-not(Test-Path $x.backup)){throw "Source or backup missing; refusing partial rollback."}}
$stamp=Get-Date -Format "yyyyMMdd-HHmmss-fff"
$pre=Join-Path $Root ".patch-backups\AJ-Paper-TP-Lot-Allocation-Trailing-Fix\pre-rollback"
New-Item -ItemType Directory -Path $pre -Force|Out-Null
foreach($x in $targets){
 [IO.File]::Copy($x.path,(Join-Path $pre ((Split-Path $x.path -Leaf)+".$stamp.patched.bak")),$false)
}
foreach($x in $targets){[IO.File]::Copy($x.backup,$x.path,$true)}
Write-Host "[PASS] Restored ChartEngine, ChartSettingsPanel and paper execution service from timestamped backups." -ForegroundColor Green
