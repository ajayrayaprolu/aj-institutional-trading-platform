[CmdletBinding()]
param(
  [string]$ProjectRoot = (Get-Location).Path
)
$ErrorActionPreference = 'Stop'
$target = Join-Path $ProjectRoot 'src\components\ChartQuickTradePanel.tsx'
$source = Join-Path $PSScriptRoot 'src\components\ChartQuickTradePanel.tsx'
if (-not (Test-Path -LiteralPath $target -PathType Leaf)) { throw "Target file not found: $target" }
if (-not (Test-Path -LiteralPath $source -PathType Leaf)) { throw "Patch payload not found: $source" }
function Get-NormalizedSha256([string]$Path) {
  $content = [System.IO.File]::ReadAllText($Path)
  $content = $content -replace "`r`n", "`n"
  $bytes = [System.Text.Encoding]::UTF8.GetBytes($content)
  $sha = [System.Security.Cryptography.SHA256]::Create()
  try { return ([BitConverter]::ToString($sha.ComputeHash($bytes))).Replace('-', '').ToLowerInvariant() }
  finally { $sha.Dispose() }
}
$expected = '855228f3341e963e430a9b2bf449e5cda6a77fcfc3b5cf27b2e0c5e5317ded8b'
$actual = Get-NormalizedSha256 $target
if ($actual -ne $expected) {
  throw "Source mismatch. Expected current patched component hash $expected but found $actual. No files changed. Upload the current file for a safe rebase."
}
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$backupDir = Join-Path $ProjectRoot "Backups\AJ-PriceAxis-TickScope-Fix-$stamp"
New-Item -ItemType Directory -Path $backupDir -Force | Out-Null
Copy-Item -LiteralPath $target -Destination (Join-Path $backupDir 'ChartQuickTradePanel.tsx') -Force
Copy-Item -LiteralPath $source -Destination $target -Force
$updated = Get-Content -LiteralPath $target -Raw
if ($updated -notmatch 'const configuredTickSize = Number\(tickSize \|\| resolvedOption\?\.tickSize\);' -or
    $updated -notmatch 'const tick = Number\.isFinite\(configuredTickSize\) && configuredTickSize > 0 \? configuredTickSize : 0\.05;' -or
    $updated -match 'Number\(tickSize \|\| resolvedOption\?\.tickSize\) > 0') {
  Copy-Item -LiteralPath (Join-Path $backupDir 'ChartQuickTradePanel.tsx') -Destination $target -Force
  throw 'Post-copy verification failed. Original component restored.'
}
Write-Host 'AJ Price Axis tick-scope fix applied.' -ForegroundColor Green
Write-Host "Backup: $backupDir"
Write-Host 'Changed file: src\components\ChartQuickTradePanel.tsx'
Write-Host 'Next: run npm run build from the project root.'
