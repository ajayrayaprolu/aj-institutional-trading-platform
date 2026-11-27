$ErrorActionPreference = "Stop"
$Root = (Get-Location).Path
if ([IO.Path]::GetFullPath($Root) -ne [IO.Path]::GetFullPath("C:\AI-Institutional")) {
  throw "Run this script from C:\AI-Institutional. No files were changed."
}

$component = Join-Path $Root "src\components\ChartSettingsPanel.tsx"
$verify = Join-Path $Root "scripts\AJ-Paper-TP-Reallocation-Patch\Verify-AJ-Paper-TP-Reallocation.ps1"
if (!(Test-Path -LiteralPath $component)) { throw "Missing $component" }
if (!(Test-Path -LiteralPath $verify)) { throw "Missing $verify" }

$componentOriginal = [IO.File]::ReadAllText($component)
$normalized = $componentOriginal -replace "`r`n", "`n"
$old = "  targetLotAllocationLocked = false,`n"
$count = ([regex]::Matches($normalized, [regex]::Escape($old))).Count
if ($count -ne 1) {
  throw "Expected exactly one unused destructuring line; found $count. No files were changed."
}
$componentUpdated = $normalized.Replace($old, "")
if ($componentOriginal.Contains("`r`n")) { $componentUpdated = $componentUpdated.Replace("`n", "`r`n") }

$verifyOriginal = [IO.File]::ReadAllText($verify)
$verifyUpdated = @'
$ErrorActionPreference = "Stop"
$Root = (Get-Location).Path
if ([IO.Path]::GetFullPath($Root) -ne [IO.Path]::GetFullPath("C:\AI-Institutional")) { throw "Run from C:\AI-Institutional." }

$checks = @(
  @{File="server\brokerexecution\store.js"; Pattern="const weightedOrder = targetCount === 1 ? [0] : targetCount === 2 ? [0, 0, 1] : [0, 0, 1, 2];"},
  @{File="server\brokerexecution\store.js"; Pattern="const completedTargets = new Set((Array.isArray(riskState.hitTargets) ? riskState.hitTargets : []).map(Number));"},
  @{File="server\brokerexecution\service.js"; Pattern="const remainingLots=Math.max(1,Math.ceil(Math.abs(signedQty)/lotSize));"},
  @{File="server\brokerexecution\service.js"; Pattern="completedTargets.has(index+1)"},
  @{File="server\brokerexecution\service.js"; Pattern="level.lots>0"},
  @{File="src\charts\ChartEngine.tsx"; Pattern="const completedPaperTargets = new Set((executionPosition?.hitTargets ?? []).map(Number));"},
  @{File="src\charts\ChartEngine.tsx"; Pattern="const paperLotCount = Math.max(1, Math.ceil(Math.abs(Number(executionPosition?.netQuantity) || 0)"},
  @{File="src\components\ChartSettingsPanel.tsx"; Pattern="completedTargetNumbers = [],"}
)
$failed = @()
foreach ($check in $checks) {
  $path = Join-Path $Root $check.File
  if (!(Test-Path -LiteralPath $path) -or !(Select-String -LiteralPath $path -SimpleMatch $check.Pattern -Quiet)) {
    $failed += "$($check.File): $($check.Pattern)"
  } else {
    Write-Host "PASS $($check.File) :: $($check.Pattern)" -ForegroundColor Green
  }
}
$componentText = [IO.File]::ReadAllText((Join-Path $Root "src\components\ChartSettingsPanel.tsx"))
if ($componentText -match 'targetLotAllocationLocked\s*=\s*false') {
  $failed += "ChartSettingsPanel.tsx still destructures unused targetLotAllocationLocked"
} else {
  Write-Host "PASS ChartSettingsPanel.tsx :: unused targetLotAllocationLocked binding removed" -ForegroundColor Green
}
if ($failed.Count) { $failed | ForEach-Object { Write-Host "FAIL $_" -ForegroundColor Red }; exit 1 }
Write-Host "Static source checks passed. Run npm run build and Paper lifecycle tests before Paper use." -ForegroundColor Green
'@

$stamp = Get-Date -Format "yyyyMMdd-HHmmss"
$backupRoot = Join-Path $Root ".patch-backups\AJ-Paper-TP-Reallocation-Hotfix-$stamp"
New-Item -ItemType Directory -Path (Join-Path $backupRoot "src\components") -Force | Out-Null
New-Item -ItemType Directory -Path (Join-Path $backupRoot "scripts\AJ-Paper-TP-Reallocation-Patch") -Force | Out-Null
[IO.File]::WriteAllText((Join-Path $backupRoot "src\components\ChartSettingsPanel.tsx"), $componentOriginal, [Text.UTF8Encoding]::new($false))
[IO.File]::WriteAllText((Join-Path $backupRoot "scripts\AJ-Paper-TP-Reallocation-Patch\Verify-AJ-Paper-TP-Reallocation.ps1"), $verifyOriginal, [Text.UTF8Encoding]::new($false))
try {
  [IO.File]::WriteAllText($component, $componentUpdated, [Text.UTF8Encoding]::new($false))
  [IO.File]::WriteAllText($verify, $verifyUpdated, [Text.UTF8Encoding]::new($false))
  Write-Host "HOTFIX APPLIED. Removed the unused destructured variable and corrected false-negative verifier checks." -ForegroundColor Green
  Write-Host "Backup: $backupRoot"
} catch {
  [IO.File]::WriteAllText($component, $componentOriginal, [Text.UTF8Encoding]::new($false))
  [IO.File]::WriteAllText($verify, $verifyOriginal, [Text.UTF8Encoding]::new($false))
  throw "Hotfix failed; original files restored. $($_.Exception.Message)"
}
