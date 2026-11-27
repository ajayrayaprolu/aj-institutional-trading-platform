[CmdletBinding(SupportsShouldProcess=$true, ConfirmImpact='High')]
param()
$ErrorActionPreference='Stop'
$root=(Get-Location).Path
if(-not (Test-Path (Join-Path $root 'package.json') -PathType Leaf)){throw 'Run from C:\AI-Institutional. No files changed.'}
$rel='src\components\ChartWindow.tsx'
$target=Join-Path $root $rel
$payload=Join-Path $PSScriptRoot 'payload\src\components\ChartWindow.tsx'
$expected='448aa3e20e903e47e9467bb1c6353ae20c5e2139689802ce60ebd0ef14e7fade'
if(-not (Test-Path $target -PathType Leaf) -or -not (Test-Path $payload -PathType Leaf)){throw 'Target or payload missing. No files changed.'}
$actual=(Get-FileHash -LiteralPath $target -Algorithm SHA256).Hash.ToLowerInvariant()
if($actual -ne $expected){throw "Preflight hash mismatch. Expected $expected; found $actual. No files changed."}
$patched=[IO.File]::ReadAllText($payload)
if($patched.Contains('function formatFreshnessAge(ageMs: number | null)') -or $patched.Contains("`t`taliceBlueFreshness,") -or -not $patched.Contains('setAliceBlueFreshness')){throw 'Patch payload validation failed. No files changed.'}
$stamp=Get-Date -Format 'yyyyMMdd-HHmmss'
$backup=Join-Path $root ".patch-backups\AJ-AliceBlue-Badge-TS6133-$stamp"
if($PSCmdlet.ShouldProcess($target,'Back up ChartWindow and remove only the two unused badge-related declarations')){
  New-Item -ItemType Directory -Path (Split-Path (Join-Path $backup $rel) -Parent) -Force | Out-Null
  Copy-Item -LiteralPath $target -Destination (Join-Path $backup $rel) -Force
  try{
    Copy-Item -LiteralPath $payload -Destination $target -Force
    "Created=$stamp`nFile=$rel" | Set-Content -LiteralPath (Join-Path $backup 'backup-manifest.txt') -Encoding UTF8
    Write-Host "BUILD FIX APPLIED. Backup: $backup" -ForegroundColor Green
  }catch{
    Copy-Item -LiteralPath (Join-Path $backup $rel) -Destination $target -Force
    throw "Patch failed; original restored. $($_.Exception.Message)"
  }
}
