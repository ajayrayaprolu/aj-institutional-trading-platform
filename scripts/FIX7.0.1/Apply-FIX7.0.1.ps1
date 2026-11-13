[CmdletBinding()]
param([string]$ProjectRoot = (Get-Location).Path)
$ErrorActionPreference = 'Stop'
$ProjectRoot = (Resolve-Path -LiteralPath $ProjectRoot).Path
$ReleaseRoot = $PSScriptRoot
$manifestPath = Join-Path $ReleaseRoot 'FIX7.0.1-manifest.json'
$payloadRoot = Join-Path $ReleaseRoot 'payload'
$statePath = Join-Path $ProjectRoot '_FIX7.0.1_INSTALL_STATE.json'
if (!(Test-Path -LiteralPath $manifestPath -PathType Leaf)) { throw 'FIX 7.0.1 manifest missing; no files changed.' }
$m = Get-Content -LiteralPath $manifestPath -Raw | ConvertFrom-Json
if ($m.release -ne 'AJ_INSTITUTIONAL_FIX7.0.1') { throw 'Unexpected manifest; no files changed.' }
function Hash([string]$p) { (Get-FileHash -LiteralPath $p -Algorithm SHA256).Hash.ToUpperInvariant() }
$validated = @()
foreach ($e in $m.files) {
  $rel = [string]$e.path
  if ([IO.Path]::IsPathRooted($rel) -or $rel -match '(^|[\\/])\.\.([\\/]|$)') { throw "Unsafe path $rel; no files changed." }
  $target = Join-Path $ProjectRoot ($rel -replace '/', [IO.Path]::DirectorySeparatorChar)
  $payload = Join-Path $payloadRoot ($rel -replace '/', [IO.Path]::DirectorySeparatorChar)
  if (!(Test-Path -LiteralPath $payload -PathType Leaf) -or (Hash $payload) -ne [string]$e.patchedSha256) { throw "Payload missing/hash mismatch: $rel; no files changed." }
  $already = $false
  if ($e.action -eq 'update') {
    if (!(Test-Path -LiteralPath $target -PathType Leaf)) { throw "Required file missing: $rel; no files changed." }
    $actual = Hash $target
    if ($actual -ne [string]$e.expectedSourceSha256) { throw "Source version mismatch; no files changed: $rel Expected: $($e.expectedSourceSha256) Found: $actual" }
  } elseif ($e.action -eq 'create') {
    if (Test-Path -LiteralPath $target) {
      if (!(Test-Path -LiteralPath $target -PathType Leaf) -or (Hash $target) -ne [string]$e.patchedSha256) { throw "New file already exists with different content: $rel; no files changed." }
      $already = $true
    }
  } else { throw "Unknown action $($e.action); no files changed." }
  $validated += [pscustomobject]@{ Entry=$e; Target=$target; Payload=$payload; Already=$already }
}
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$backupRoot = Join-Path $ProjectRoot "_FIX7_BACKUPS\FIX7.0.1_$stamp"
$changed = @()
try {
  foreach ($v in $validated) {
    if ($v.Entry.action -eq 'update') {
      $b = Join-Path $backupRoot ($v.Entry.path -replace '/', [IO.Path]::DirectorySeparatorChar)
      New-Item -ItemType Directory -Path (Split-Path -Parent $b) -Force | Out-Null
      Copy-Item -LiteralPath $v.Target -Destination $b -Force
    }
  }
  foreach ($v in $validated) {
    if ($v.Already) { continue }
    New-Item -ItemType Directory -Path (Split-Path -Parent $v.Target) -Force | Out-Null
    Copy-Item -LiteralPath $v.Payload -Destination $v.Target -Force
    $changed += $v
    if ((Hash $v.Target) -ne [string]$v.Entry.patchedSha256) { throw "Post-copy hash mismatch: $($v.Entry.path)" }
  }
  $state = [pscustomobject]@{ release='AJ_INSTITUTIONAL_FIX7.0.1'; installedAt=(Get-Date).ToString('o'); backupRoot=$backupRoot; files=@($validated | ForEach-Object { [pscustomobject]@{ path=$_.Entry.path; action=if ($_.Already) {'existing'} else {$_.Entry.action}; patchedSha256=$_.Entry.patchedSha256 } }) }
  $state | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath $statePath -Encoding UTF8
  Write-Host 'AJ INSTITUTIONAL FIX 7.0.1 installed and hash-verified.' -ForegroundColor Green
  Write-Host "Files applied : $($changed.Count)"
  Write-Host "Backup        : $backupRoot"
  Write-Host "State         : $statePath"
} catch {
  Write-Warning 'Installation failed; restoring changed files.'
  foreach ($v in $changed) {
    if ($v.Entry.action -eq 'create') { Remove-Item -LiteralPath $v.Target -Force -ErrorAction SilentlyContinue }
    else { $b=Join-Path $backupRoot ($v.Entry.path -replace '/', [IO.Path]::DirectorySeparatorChar); if (Test-Path $b) { Copy-Item $b $v.Target -Force } }
  }
  throw
}
