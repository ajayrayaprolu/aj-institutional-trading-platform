[CmdletBinding()]
param([string]$BackupPath)

$ErrorActionPreference = 'Stop'
$root = (Get-Location).Path
$backupRoot = Join-Path $root '.patch-backups'
if ([string]::IsNullOrWhiteSpace($BackupPath)) {
    $latest = Get-ChildItem $backupRoot -Directory -Filter 'AJ-Paper-Independent-TP-Drag-Sync-*' |
        Sort-Object LastWriteTime -Descending | Select-Object -First 1
    if (-not $latest) { throw 'No AJ-Paper-Independent-TP-Drag-Sync backup found.' }
    $BackupPath = $latest.FullName
}
if (-not (Test-Path (Join-Path $BackupPath 'backup-manifest.txt'))) { throw "Backup manifest missing: $BackupPath" }

$files = @(
    'src\charts\ChartEngine.tsx',
    'server\brokerexecution\service.js',
    'server\brokerexecution\store.js',
    'src\components\ChartWindow.tsx'
)
foreach ($rel in $files) {
    $source = Join-Path $BackupPath $rel
    if (-not (Test-Path $source -PathType Leaf)) { throw "Backup file missing: $source. No files restored." }
}
foreach ($rel in $files) {
    Copy-Item -LiteralPath (Join-Path $BackupPath $rel) -Destination (Join-Path $root $rel) -Force
}
Write-Host "ROLLBACK COMPLETE. Restored four files from: $BackupPath" -ForegroundColor Yellow
