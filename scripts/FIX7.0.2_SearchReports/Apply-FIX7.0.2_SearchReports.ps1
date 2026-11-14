param(
  [string]$ProjectRoot = (Get-Location).Path
)
$ErrorActionPreference = "Stop"
$root = (Resolve-Path $ProjectRoot).Path
$files = @(
  @{ Relative = "src\pages\AlgoHome.tsx"; Expected = "f9159a4bd5947ddc5df24256d3e36d2f01624b977787d080ad17ae020d3d29a0"; Package = "AlgoHome.tsx" },
  @{ Relative = "src\pages\PositionsOrdersPage.tsx"; Expected = "5a4a47d1427800c7f518e7c4c474f3eac490646ff25bfc76dbd88cb580953e6a"; Package = "PositionsOrdersPage.tsx" }
)
$packageRoot = Join-Path $PSScriptRoot "payload"
$stamp = Get-Date -Format "yyyyMMdd-HHmmss"
$backup = Join-Path $root "_FIX7_BACKUPS\FIX7.0.2_SearchReports_$stamp"
New-Item -ItemType Directory -Force -Path $backup | Out-Null

foreach ($file in $files) {
  $target = Join-Path $root $file.Relative
  if (!(Test-Path $target)) { throw "Missing target file: $($file.Relative)" }
  $actual = (Get-FileHash -Algorithm SHA256 $target).Hash.ToLowerInvariant()
  if ($actual -ne $file.Expected) {
    throw "SAFE STOP: $($file.Relative) does not match the uploaded source used to prepare this patch. Expected $($file.Expected), got $actual. No source files have been changed."
  }
}
foreach ($file in $files) {
  $target = Join-Path $root $file.Relative
  $source = Join-Path $packageRoot $file.Package
  if (!(Test-Path $source)) { throw "Missing package payload: $source" }
  $destBackup = Join-Path $backup $file.Relative
  New-Item -ItemType Directory -Force -Path (Split-Path $destBackup) | Out-Null
  Copy-Item -LiteralPath $target -Destination $destBackup -Force
  Copy-Item -LiteralPath $source -Destination $target -Force
  $installed = (Get-FileHash -Algorithm SHA256 $target).Hash.ToLowerInvariant()
  $expectedInstalled = if ($file.Package -eq "AlgoHome.tsx") { "316393986023256514db36d3bb8ade1c1e88cdef6c9388ec2ca27b6fc2a6108d" } else { "f162b424fa7410465e5acecb2e13f58118f279b14dace5014ea55012e7472086" }
  if ($installed -ne $expectedInstalled) { throw "Hash verification failed after writing $($file.Relative)." }
}
Write-Host "`nFIX 7.0.2 search/report patch applied and hash-verified." -ForegroundColor Green
Write-Host "Backup: $backup"
Write-Host "`nNext run: npm run build"
