# Remove the now-unused paperEntryCost declaration after the v2 pill patch.
# Run from C:\AI-Institutional. Only ChartEngine.tsx is modified.
$ErrorActionPreference = "Stop"
$target = Join-Path (Get-Location) "src/charts/ChartEngine.tsx"
if (-not (Test-Path -LiteralPath $target -PathType Leaf)) { throw "Missing $target. Run from project root." }
$expected = "6fea0d3b00dcc100b8a4ebcf5e369d277ac05ed77a0d05f45c796453cddc2316"
$actual = (Get-FileHash -LiteralPath $target -Algorithm SHA256).Hash.ToLowerInvariant()
if ($actual -ne $expected) {
    throw "Source SHA256 mismatch. No file changed. Expected $expected ; found $actual. Upload the current ChartEngine.tsx for a refreshed surgical patch."
}
$content = [System.IO.File]::ReadAllText($target, [System.Text.Encoding]::UTF8)
$line = "    const paperEntryCost = paperEntry * paperQuantity;`r`n"
if (-not $content.Contains($line)) {
    $line = "    const paperEntryCost = paperEntry * paperQuantity;`n"
}
if (-not $content.Contains($line)) { throw "Expected unused declaration not found. No file changed." }
$content = $content.Replace($line, "")
$backupDir = Join-Path (Split-Path $target -Parent) "patch-backups"
New-Item -ItemType Directory -Path $backupDir -Force | Out-Null
$stamp = Get-Date -Format "yyyyMMdd-HHmmss"
$backup = Join-Path $backupDir "ChartEngine.tsx.pre-unused-entry-cost-$stamp.bak"
Copy-Item -LiteralPath $target -Destination $backup
[System.IO.File]::WriteAllText($target, $content, [System.Text.UTF8Encoding]::new($false))
Write-Host "PASS: removed unused paperEntryCost declaration." -ForegroundColor Green
Write-Host "Backup: $backup"
Write-Host "Changed file: $target"
