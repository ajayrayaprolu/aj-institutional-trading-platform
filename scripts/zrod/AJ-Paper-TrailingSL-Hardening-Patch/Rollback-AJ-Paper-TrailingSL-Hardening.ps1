[CmdletBinding(SupportsShouldProcess=$true)]
param([string]$Root = 'C:\AI-Institutional')
$ErrorActionPreference = 'Stop'
$manifest = Join-Path $Root 'backups\AJ-Paper-TrailingSL-Hardening\last-apply.json'
if (-not (Test-Path -LiteralPath $manifest)) { throw 'Patch manifest not found; nothing to roll back.' }
$record = Get-Content -LiteralPath $manifest -Raw | ConvertFrom-Json
if (-not (Test-Path -LiteralPath $record.backup -PathType Leaf)) { throw "Backup missing: $($record.backup)" }
if ($PSCmdlet.ShouldProcess($record.target, 'Restore pre-patch service.js backup')) {
  Copy-Item -LiteralPath $record.backup -Destination $record.target -Force
  Remove-Item -LiteralPath $manifest -Force
  Write-Host "ROLLBACK COMPLETE: $($record.target)" -ForegroundColor Yellow
  Write-Host "Restored from: $($record.backup)"
}
