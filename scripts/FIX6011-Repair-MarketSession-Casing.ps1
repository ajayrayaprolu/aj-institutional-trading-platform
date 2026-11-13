[CmdletBinding()]
param(
    [string]$ProjectRoot = (Get-Location).Path
)

$ErrorActionPreference = "Stop"
$ProjectRoot = (Resolve-Path -LiteralPath $ProjectRoot).Path
$srcRoot = Join-Path $ProjectRoot "src"
$canonical = Join-Path $srcRoot "utils\MarketSession.ts"

if (!(Test-Path -LiteralPath $canonical -PathType Leaf)) {
    throw "Expected canonical file not found: $canonical. No files changed."
}

$files = @(
    "src\pages\AlgoHome.tsx",
    "src\pages\PositionsOrdersPage.tsx",
    "src\pages\PositionsOrdersPage_BrokerGrouped.tsx"
)

$backupRoot = Join-Path $ProjectRoot ("_FIX6011_CASE_BACKUP\" + (Get-Date -Format "yyyyMMdd-HHmmss"))
$changed = [System.Collections.Generic.List[string]]::new()

foreach ($relative in $files) {
    $path = Join-Path $ProjectRoot $relative
    if (!(Test-Path -LiteralPath $path -PathType Leaf)) { continue }

    $content = [System.IO.File]::ReadAllText($path)
    $updated = $content.Replace('../utils/marketSession', '../utils/MarketSession').Replace('..\utils\marketSession', '..\utils\MarketSession')

    if ($updated -cne $content) {
        $destination = Join-Path $backupRoot $relative
        New-Item -ItemType Directory -Path (Split-Path -Parent $destination) -Force | Out-Null
        Copy-Item -LiteralPath $path -Destination $destination -Force
        [System.IO.File]::WriteAllText($path, $updated, [System.Text.UTF8Encoding]::new($false))
        $changed.Add($relative)
    }
}

Write-Host ""
Write-Host "MarketSession import-case repair complete." -ForegroundColor Green
Write-Host "Files changed: $($changed.Count)"
$changed | ForEach-Object { Write-Host "  $_" }
if ($changed.Count -gt 0) {
    Write-Host "Backups: $backupRoot"
} else {
    Write-Host "No matching lower-case imports were found in the three known page files."
}
Write-Host ""
Write-Host "Next run: npm run build"
