$ErrorActionPreference = "Stop"
$root = "C:\AI-Institutional"
$backupRoot = Join-Path $root ".patch-backups"
$latest = Get-ChildItem -LiteralPath $backupRoot -Directory -Filter "AJ-Chart-Settings-Compact-UI-Hotfix-*" -ErrorAction SilentlyContinue | Sort-Object Name -Descending | Select-Object -First 1
if (!$latest) { throw "No compact UI hotfix backup found." }
$backup = Join-Path $latest.FullName "ChartSettingsPanel.tsx"
if (!(Test-Path -LiteralPath $backup)) { throw "Backup missing: $backup" }
$confirm = Read-Host "Restore ChartSettingsPanel.tsx from $backup ? Type RESTORE"
if ($confirm -cne "RESTORE") { Write-Host "Cancelled."; exit 0 }
Copy-Item -LiteralPath $backup -Destination (Join-Path $root "src\components\ChartSettingsPanel.tsx") -Force
Write-Host "RESTORED ChartSettingsPanel.tsx"
