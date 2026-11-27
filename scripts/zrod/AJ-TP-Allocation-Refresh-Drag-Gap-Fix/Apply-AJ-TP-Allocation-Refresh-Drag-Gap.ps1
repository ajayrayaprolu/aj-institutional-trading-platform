[CmdletBinding(SupportsShouldProcess=$true, ConfirmImpact='High')]
param()
$ErrorActionPreference='Stop'
$root=(Get-Location).Path
if(!(Test-Path (Join-Path $root 'package.json'))){throw 'Run from C:\AI-Institutional. No files changed.'}
$rel='src\charts\ChartEngine.tsx'
$target=Join-Path $root $rel
$payload=Join-Path $PSScriptRoot 'payload\src\charts\ChartEngine.tsx'
if(!(Test-Path $target -PathType Leaf) -or !(Test-Path $payload -PathType Leaf)){throw 'Required source or patch payload missing. No files changed.'}
$expected='da707f9ab11a702167b3af710a8294f95bdd731282b003354991326a22bc774f'
$actual=(Get-FileHash -LiteralPath $target -Algorithm SHA256).Hash.ToLowerInvariant()
if($actual -ne $expected){throw "ChartEngine source hash mismatch (expected integrated-patch baseline). Actual: $actual. No files changed."}
$src=[IO.File]::ReadAllText($payload)
$required=@('AJ_TP_ALLOCATION_WEIGHTED_REFRESH_V2','setPointerCapture(pointerId)','pointercancel','level.lane * 120','— release to set')
foreach($marker in $required){if(!$src.Contains($marker)){throw "Patch payload missing marker: $marker. No files changed."}}
if($src.Contains('const hasAllocation = [executionPosition.tp1Lots')){throw 'Stale allocation early-return remains in payload. No files changed.'}
$service=Join-Path $root 'server\brokerexecution\service.js'
if(!(Test-Path $service -PathType Leaf)){throw 'Paper execution service missing. No files changed.'}
$serviceText=[IO.File]::ReadAllText($service)
if(!$serviceText.Contains('AJ_TP_ALLOCATION_WEIGHTED_BACKEND_V1') -or !$serviceText.Contains('targetAllocationMode = "CUSTOM"')){throw 'Expected integrated weighted Paper backend is not installed. No files changed.'}
$stamp=Get-Date -Format 'yyyyMMdd-HHmmss'
$backup=Join-Path $root ".patch-backups\AJ-TP-Allocation-Refresh-Drag-Gap-$stamp"
if($PSCmdlet.ShouldProcess($target,'Back up ChartEngine and fix weighted allocation refresh, pointer drag feedback, and pill spacing')){
 New-Item -ItemType Directory -Path $backup -Force|Out-Null
 Copy-Item -LiteralPath $target -Destination (Join-Path $backup 'ChartEngine.tsx') -Force
 Set-Content (Join-Path $backup 'backup-manifest.txt') @("Created=$stamp","File=$rel","OriginalSHA256=$expected","Patch=AJ-TP-Allocation-Refresh-Drag-Gap")
 Copy-Item -LiteralPath $payload -Destination $target -Force
 Write-Host "PATCH APPLIED. Backup: $backup" -ForegroundColor Green
}
