$ErrorActionPreference = 'Stop'
$root = (Get-Location).Path
$backupRoot = Join-Path $root '.patch-backups'
$backup = Get-ChildItem -LiteralPath $backupRoot -Directory -Filter 'AJ-TP-Allocation-Integrated-*' |
    Sort-Object LastWriteTime -Descending | Select-Object -First 1
if (!$backup) { throw 'No AJ-TP-Allocation-Integrated backup found.' }
$files = @(
    'src\charts\ChartEngine.tsx',
    'src\components\ChartSettingsPanel.tsx',
    'server\brokerexecution\service.js'
)
foreach ($rel in $files) {
    $source = Join-Path $backup.FullName $rel
    if (!(Test-Path $source -PathType Leaf)) { throw "Backup is incomplete: $rel. No files restored." }
}
foreach ($rel in $files) {
    Copy-Item -LiteralPath (Join-Path $backup.FullName $rel) -Destination (Join-Path $root $rel) -Force
}
Write-Host "ROLLBACK COMPLETE. Restored from $($backup.FullName)" -ForegroundColor Yellow
