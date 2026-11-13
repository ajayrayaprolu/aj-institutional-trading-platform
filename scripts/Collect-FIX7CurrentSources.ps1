[CmdletBinding()]
param(
    [string]$ProjectRoot = (Get-Location).Path,
    [string]$OutputDirectory = ""
)

$ErrorActionPreference = "Stop"
$ProjectRoot = (Resolve-Path -LiteralPath $ProjectRoot).Path
if (-not $OutputDirectory) {
    $OutputDirectory = Join-Path $ProjectRoot "_FIX7_AUDIT"
}
New-Item -ItemType Directory -Path $OutputDirectory -Force | Out-Null
$stamp = Get-Date -Format "yyyyMMdd-HHmmss"
$stage = Join-Path $OutputDirectory "FIX7_CURRENT_SOURCE_$stamp"
New-Item -ItemType Directory -Path $stage -Force | Out-Null

# Only source files needed to make a safe, focused FIX 7.0 merge.
$relativeFiles = @(
    "src\pages\AlgoHome.tsx",
    "src\pages\PositionsOrdersPage.tsx",
    "src\pages\PositionsOrdersPage_BrokerGrouped.tsx",
    "src\components\SymbolSelector.tsx",
    "server\fyers\equityMaster.js",
    "server\fyers\equitySearchRoute.js",
    "server\fyers\optionsRoute.js",
    "server\index.js",
    "server\brokerexecution\livePortfolioRoutes.js",
    "server\brokerexecution\service.js"
)

$manifest = [System.Collections.Generic.List[object]]::new()
foreach ($relative in $relativeFiles) {
    $source = Join-Path $ProjectRoot $relative
    if (!(Test-Path -LiteralPath $source -PathType Leaf)) {
        $manifest.Add([pscustomobject]@{
            path = $relative.Replace("\","/")
            status = "NOT_FOUND"
            sha256 = $null
        })
        continue
    }

    $destination = Join-Path $stage ("current\" + $relative)
    New-Item -ItemType Directory -Path (Split-Path -Parent $destination) -Force | Out-Null
    Copy-Item -LiteralPath $source -Destination $destination -Force
    $hash = (Get-FileHash -LiteralPath $source -Algorithm SHA256).Hash
    $manifest.Add([pscustomobject]@{
        path = $relative.Replace("\","/")
        status = "COPIED"
        sha256 = $hash
    })
}

# Collect prior versions of these same files from FIX backup folders.
# This allows comparison without touching or restoring any backup.
$backupRoot = Join-Path $ProjectRoot "_FIX6_BACKUPS"
if (Test-Path -LiteralPath $backupRoot -PathType Container) {
    $backupDirs = Get-ChildItem -LiteralPath $backupRoot -Directory | Sort-Object LastWriteTime -Descending
    foreach ($backupDir in $backupDirs) {
        foreach ($relative in $relativeFiles) {
            $candidate = Join-Path $backupDir.FullName $relative
            if (!(Test-Path -LiteralPath $candidate -PathType Leaf)) {
                # Some backup tools store a nested project root; search only for the exact relative suffix.
                $leaf = Split-Path $relative -Leaf
                $matches = Get-ChildItem -LiteralPath $backupDir.FullName -Recurse -File -Filter $leaf -ErrorAction SilentlyContinue |
                    Where-Object { $_.FullName.Replace($backupDir.FullName + "\", "").EndsWith($relative, [StringComparison]::OrdinalIgnoreCase) } |
                    Select-Object -First 1
                if ($matches) { $candidate = $matches.FullName } else { continue }
            }
            $destination = Join-Path $stage ("backups\" + $backupDir.Name + "\" + $relative)
            New-Item -ItemType Directory -Path (Split-Path -Parent $destination) -Force | Out-Null
            Copy-Item -LiteralPath $candidate -Destination $destination -Force
        }
    }
}

$manifest | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath (Join-Path $stage "FIX7_SOURCE_HASHES.json") -Encoding UTF8

@"
AJ INSTITUTIONAL FIX 7.0 — CURRENT SOURCE BUNDLE
Project root: $ProjectRoot
Created: $(Get-Date -Format o)

Current source files are under current\
Available FIX6 backup versions are under backups\

No project files were changed.
No .env, credentials, database, broker tokens, node_modules or build output were copied.
"@ | Set-Content -LiteralPath (Join-Path $stage "README.txt") -Encoding UTF8

$zip = Join-Path $OutputDirectory "AJ_FIX7_CURRENT_SOURCE_$stamp.zip"
Compress-Archive -Path (Join-Path $stage "*") -DestinationPath $zip -CompressionLevel Optimal

Write-Host ""
Write-Host "FIX 7 source bundle created." -ForegroundColor Green
Write-Host "ZIP: $zip" -ForegroundColor Cyan
Write-Host "Current files copied: $(($manifest | Where-Object status -eq 'COPIED').Count) / $($relativeFiles.Count)"
Write-Host "This is read-only collection; your project was not modified."
