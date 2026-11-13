[CmdletBinding()]
param([string]$ProjectRoot=(Get-Location).Path,[switch]$Force)
$ErrorActionPreference='Stop'
$ProjectRoot=(Resolve-Path -LiteralPath $ProjectRoot).Path
$statePath=Join-Path $ProjectRoot '_FIX7.0.1_INSTALL_STATE.json'
if (!(Test-Path $statePath)) { throw 'FIX 7.0.1 install state not found.' }
$s=Get-Content $statePath -Raw | ConvertFrom-Json
if ($s.release -ne 'AJ_INSTITUTIONAL_FIX7.0.1') { throw 'Install state is not FIX 7.0.1.' }
function Hash([string]$p) { (Get-FileHash -LiteralPath $p -Algorithm SHA256).Hash.ToUpperInvariant() }
foreach ($f in $s.files) {
  $target=Join-Path $ProjectRoot ([string]$f.path -replace '/', [IO.Path]::DirectorySeparatorChar)
  if (!(Test-Path $target)) { continue }
  if ((Hash $target) -ne [string]$f.patchedSha256 -and !$Force) { throw "File changed since install: $($f.path). Rollback stopped." }
  if ($f.action -eq 'update') {
    $b=Join-Path $s.backupRoot ([string]$f.path -replace '/', [IO.Path]::DirectorySeparatorChar)
    if (!(Test-Path $b)) { throw "Backup missing: $b. Rollback stopped." }
  }
}
foreach ($f in $s.files) {
  $target=Join-Path $ProjectRoot ([string]$f.path -replace '/', [IO.Path]::DirectorySeparatorChar)
  if ($f.action -eq 'create') { Remove-Item $target -Force -ErrorAction SilentlyContinue }
  elseif ($f.action -eq 'update') { $b=Join-Path $s.backupRoot ([string]$f.path -replace '/', [IO.Path]::DirectorySeparatorChar); Copy-Item $b $target -Force }
}
Remove-Item $statePath -Force
Write-Host "FIX 7.0.1 rolled back from $($s.backupRoot)" -ForegroundColor Green
