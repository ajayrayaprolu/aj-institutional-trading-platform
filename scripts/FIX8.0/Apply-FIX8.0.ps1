param(
  [string]$ProjectRoot = "C:\AI-Institutional"
)
$ErrorActionPreference = "Stop"
$PackageRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$Manifest = Get-Content (Join-Path $PackageRoot "manifest.json") -Raw | ConvertFrom-Json
$PayloadRoot = Join-Path $PackageRoot "payload"
if (-not (Test-Path $ProjectRoot -PathType Container)) { throw "Project root not found: $ProjectRoot" }

Write-Host "AJ Institutional FIX 8.0 - source preflight" -ForegroundColor Cyan
$failures = @()
foreach ($entry in $Manifest.files.PSObject.Properties) {
  $relative = $entry.Name
  $target = Join-Path $ProjectRoot $relative
  if (-not (Test-Path $target -PathType Leaf)) { $failures += "$relative : missing"; continue }
  $actual = (Get-FileHash -Algorithm SHA256 -LiteralPath $target).Hash.ToLowerInvariant()
  $expected = [string]$Manifest.expected_source_sha256.$relative
  if ($actual -ne $expected) { $failures += "$relative : hash mismatch (expected $expected, got $actual)" }
}
if ($failures.Count) {
  Write-Host "SAFE STOP: no files were changed. Your current source differs from the uploaded reference set." -ForegroundColor Red
  $failures | ForEach-Object { Write-Host " - $_" }
  throw "FIX 8.0 preflight failed. Upload the latest mismatched files for a rebuilt patch."
}

$stamp = Get-Date -Format "yyyyMMdd-HHmmss"
$backup = Join-Path $ProjectRoot "_FIX8_BACKUPS\FIX8.0_$stamp"
New-Item -ItemType Directory -Force -Path $backup | Out-Null
$backupMap = @()
foreach ($entry in $Manifest.files.PSObject.Properties) {
  $relative = $entry.Name
  $target = Join-Path $ProjectRoot $relative
  $backupFile = Join-Path $backup $relative
  New-Item -ItemType Directory -Force -Path (Split-Path -Parent $backupFile) | Out-Null
  Copy-Item -LiteralPath $target -Destination $backupFile
  $payload = Join-Path $PayloadRoot $relative
  if (-not (Test-Path $payload -PathType Leaf)) { throw "Package payload missing: $relative" }
  Copy-Item -LiteralPath $payload -Destination $target -Force
  $installedHash = (Get-FileHash -Algorithm SHA256 -LiteralPath $target).Hash.ToLowerInvariant()
  $payloadHash = (Get-FileHash -Algorithm SHA256 -LiteralPath $payload).Hash.ToLowerInvariant()
  if ($installedHash -ne $payloadHash) { throw "Post-copy hash verification failed: $relative" }
  $backupMap += [pscustomobject]@{ path = $relative; sha256 = (Get-FileHash -Algorithm SHA256 -LiteralPath $backupFile).Hash.ToLowerInvariant() }
}
$testTarget = Join-Path $ProjectRoot "tests\FIX8.0.source.test.mjs"
New-Item -ItemType Directory -Force -Path (Split-Path -Parent $testTarget) | Out-Null
Copy-Item (Join-Path $PayloadRoot "tests\FIX8.0.source.test.mjs") $testTarget -Force
$backupMap | ConvertTo-Json -Depth 5 | Set-Content -Encoding UTF8 (Join-Path $backup "backup_manifest.json")
Copy-Item (Join-Path $PackageRoot "Rollback-FIX8.ps1") (Join-Path $backup "Rollback-FIX8.ps1") -Force
Write-Host ""
Write-Host "AJ INSTITUTIONAL FIX 8.0 installed and hash-verified." -ForegroundColor Green
Write-Host "Files applied: $($Manifest.files.PSObject.Properties.Count)"
Write-Host "Backup: $backup"
Write-Host "Next: run npm run build, then node --test .\tests\FIX8.0.source.test.mjs"
