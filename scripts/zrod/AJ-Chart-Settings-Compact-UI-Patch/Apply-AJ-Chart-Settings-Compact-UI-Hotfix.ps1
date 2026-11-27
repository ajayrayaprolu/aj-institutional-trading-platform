$ErrorActionPreference = "Stop"
$root = "C:\AI-Institutional"
if ([IO.Path]::GetFullPath((Get-Location).Path) -ne [IO.Path]::GetFullPath($root)) {
  throw "Run from C:\AI-Institutional. No files changed."
}
$target = Join-Path $root "src\components\ChartSettingsPanel.tsx"
if (!(Test-Path -LiteralPath $target)) { throw "Missing $target" }
$original = [IO.File]::ReadAllText($target)
$normalized = $original -replace "`r`n", "`n"

$removeLines = @(
  '  targetLotCount = 1,',
  '  targetLotAllocation = { tp1: 1, tp2: 0, tp3: 0 },',
  '  onTargetLotAllocationChange,',
  '  onSaveTargetLotAllocation,',
  '  completedTargetNumbers = [],'
)
foreach ($line in $removeLines) {
  $count = ([regex]::Matches($normalized, "(?m)^" + [regex]::Escape($line) + "`$")).Count
  if ($count -ne 1) {
    throw "Expected exactly one unused destructuring line '$line'; found $count. No files changed."
  }
}
$updated = $normalized
foreach ($line in $removeLines) {
  $updated = [regex]::Replace($updated, "(?m)^" + [regex]::Escape($line) + "`n", "", 1)
}
$updated = if ($original.Contains("`r`n")) { $updated.Replace("`n","`r`n") } else { $updated }

$stamp = Get-Date -Format "yyyyMMdd-HHmmss"
$backupDir = Join-Path $root ".patch-backups\AJ-Chart-Settings-Compact-UI-Hotfix-$stamp"
New-Item -ItemType Directory -Path $backupDir -Force | Out-Null
$backup = Join-Path $backupDir "ChartSettingsPanel.tsx"
[IO.File]::WriteAllText($backup,$original,[Text.UTF8Encoding]::new($false))
try {
  [IO.File]::WriteAllText($target,$updated,[Text.UTF8Encoding]::new($false))
  $check = [IO.File]::ReadAllText($target)
  foreach ($line in $removeLines) {
    if ($check.Contains($line)) { throw "Post-write check failed: $line" }
  }
  if (!$check.Contains("AJ_CHART_SETTINGS_WEIGHT_UI_V1") -or !$check.Contains("width: 320,")) {
    throw "Post-write check failed: compact weight UI or 320px width missing."
  }
  Write-Host "HOTFIX APPLIED: removed five unused destructured props only." -ForegroundColor Green
  Write-Host "Props remain declared in the component interface; caller API is unchanged."
  Write-Host "BACKUP: $backup"
} catch {
  [IO.File]::WriteAllText($target,$original,[Text.UTF8Encoding]::new($false))
  throw "Hotfix failed; original file restored. $($_.Exception.Message)"
}
