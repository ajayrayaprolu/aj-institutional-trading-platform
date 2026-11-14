param(
  [Parameter(Mandatory=$true)][string]$BackupPath,
  [string]$ProjectRoot = "C:\AI-Institutional"
)
$ErrorActionPreference = "Stop"
$manifestPath = Join-Path $BackupPath "backup_manifest.json"
if (-not (Test-Path $manifestPath)) { throw "Backup manifest not found: $manifestPath" }
$entries = Get-Content $manifestPath -Raw | ConvertFrom-Json
foreach ($entry in $entries) {
  $source = Join-Path $BackupPath $entry.path
  $target = Join-Path $ProjectRoot $entry.path
  if (-not (Test-Path $source -PathType Leaf)) { throw "Backup file missing: $($entry.path)" }
  $hash = (Get-FileHash -Algorithm SHA256 -LiteralPath $source).Hash.ToLowerInvariant()
  if ($hash -ne [string]$entry.sha256) { throw "Backup hash mismatch: $($entry.path)" }
}
foreach ($entry in $entries) {
  $source = Join-Path $BackupPath $entry.path
  $target = Join-Path $ProjectRoot $entry.path
  New-Item -ItemType Directory -Force -Path (Split-Path -Parent $target) | Out-Null
  Copy-Item -LiteralPath $source -Destination $target -Force
}
Write-Host "FIX 8.0 rollback completed. Restored $($entries.Count) files." -ForegroundColor Green
