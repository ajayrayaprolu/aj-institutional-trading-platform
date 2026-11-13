[CmdletBinding()]
param(
    [string]$ProjectRoot = (Get-Location).Path,
    [string]$OutputDirectory = "",
    [switch]$IncludeAllBrokerAdapters
)

$ErrorActionPreference = "Stop"
$ProjectRoot = (Resolve-Path -LiteralPath $ProjectRoot).Path

if (-not $OutputDirectory) {
    $OutputDirectory = Join-Path $ProjectRoot "_FIX6_AUDIT"
}
New-Item -ItemType Directory -Path $OutputDirectory -Force | Out-Null

$stamp = Get-Date -Format "yyyyMMdd-HHmmss"
$stage = Join-Path $OutputDirectory "FIX6_AUDIT_$stamp"
New-Item -ItemType Directory -Path $stage -Force | Out-Null

$excludedDirs = @(
    ".git", "node_modules", "dist", "build", "coverage",
    ".vite", ".next", "vendor", "logs", "backups",
    "migration-backups", "data", "uploads", "secrets"
)
$excludedFiles = @(
    ".env", ".env.local", ".env.production", ".env.development",
    "id_rsa", "id_ed25519", "credentials.json", "secrets.json"
)
$extensions = @(".js", ".jsx", ".ts", ".tsx", ".mjs", ".cjs", ".json")

$patterns = @(
    "createLivePortfolioRouter",
    "live-portfolio/sync",
    "live-portfolio/snapshot",
    "PositionsOrdersPage",
    "BrokerGrouped",
    "options/search",
    "options/expiries",
    "searchAliceBlueOptions",
    "searchIndstocksOptions",
    "searchFyersOptions",
    "searchInstrument",
    "OptionContractResolver",
    "getPaperSnapshot",
    "getAccountView",
    "syncSnapshot",
    "readWithDeadline",
    "resolveBrokerSessionScope",
    "tokenIdentifier",
    "instrumentId",
    "canonicalIndexIdentity",
    "SymbolSelector"
)

$allFiles = Get-ChildItem -LiteralPath $ProjectRoot -Recurse -File -Force |
    Where-Object {
        $relative = [IO.Path]::GetRelativePath($ProjectRoot, $_.FullName)
        $parts = $relative -split '[\\/]'
        ($parts | Where-Object { $excludedDirs -contains $_ }).Count -eq 0 -and
        $excludedFiles -notcontains $_.Name -and
        ($extensions -contains $_.Extension.ToLowerInvariant()) -and
        $_.FullName -notmatch '[\\/](\.env|secrets?)[\\/]' -and
        $_.Name -notmatch '\.(sqlite|db|pem|key|p12|pfx)$'
    }

$matched = [System.Collections.Generic.HashSet[string]]::new(
    [StringComparer]::OrdinalIgnoreCase
)
$matchReport = [System.Collections.Generic.List[string]]::new()

# Search source text for route wiring, active page imports, search endpoints,
# broker identity mapping, snapshot and ledger paths. Report line numbers only;
# source lines are deliberately not copied into the diagnostic report.
foreach ($file in $allFiles) {
    try {
        $hits = Select-String -LiteralPath $file.FullName -Pattern $patterns -AllMatches -ErrorAction Stop
        if ($hits) {
            [void]$matched.Add($file.FullName)
            foreach ($hit in $hits) {
                $relative = [IO.Path]::GetRelativePath($ProjectRoot, $file.FullName)
                $matchReport.Add(("{0}:{1}: [{2}]" -f $relative, $hit.LineNumber, $hit.Matches[0].Value))
            }
        }
    } catch {
        # Ignore unreadable/binary files; continue collecting source candidates.
    }
}

# Add important files by filename even if they contain none of the search terms.
$nameHints = @(
    "package.json", "package-lock.json", "pnpm-lock.yaml", "yarn.lock",
    "server.index.js", "index.js", "App.tsx", "App.jsx", "main.tsx",
    "PositionsOrdersPage.tsx", "PositionsOrdersPage_BrokerGrouped.tsx",
    "AlgoHome.tsx", "SymbolSelector.tsx", "service.js", "store.js",
    "livePortfolioRoutes.js", "readonlyBrokerRoutes.js", "routes.js",
    "OptionContractResolver.ts", "optionContractResolver.js",
    "equityContractResolver.js", "SymbolMapper.ts"
)

foreach ($file in $allFiles) {
    if ($nameHints -contains $file.Name) {
        [void]$matched.Add($file.FullName)
    }
    if ($IncludeAllBrokerAdapters -and
        $file.FullName -match '[\\/]brokerexecution[\\/]brokers[\\/].*ExecutionAdapter\.js$') {
        [void]$matched.Add($file.FullName)
    }
}

# Also include broker execution adapters when they are directly relevant.
foreach ($file in $allFiles) {
    if ($file.FullName -match '[\\/]brokerexecution[\\/]brokers[\\/].*ExecutionAdapter\.js$') {
        [void]$matched.Add($file.FullName)
    }
}

$copied = [System.Collections.Generic.List[string]]::new()
foreach ($source in ($matched | Sort-Object)) {
    $relative = [IO.Path]::GetRelativePath($ProjectRoot, $source)
    $destination = Join-Path $stage $relative
    $parent = Split-Path -Parent $destination
    New-Item -ItemType Directory -Path $parent -Force | Out-Null
    Copy-Item -LiteralPath $source -Destination $destination -Force
    $copied.Add($relative)
}

$reportPath = Join-Path $stage "FIX6_FILE_DISCOVERY_REPORT.txt"
@(
    "AJ INSTITUTIONAL — FIX 6.0 SOURCE DISCOVERY"
    "Project root: $ProjectRoot"
    "Generated: $(Get-Date -Format o)"
    ""
    "FILES COPIED ($($copied.Count))"
    ($copied | Sort-Object)
    ""
    "RELEVANT MATCH LOCATIONS (line numbers only)"
    ($matchReport | Sort-Object -Unique)
    ""
    "SECURITY NOTE"
    "Environment files, credentials, database files, keys, node_modules, build output and data folders were excluded."
) | Set-Content -LiteralPath $reportPath -Encoding UTF8

$zipPath = Join-Path $OutputDirectory "AJ_FIX6_SOURCE_AUDIT_$stamp.zip"
Compress-Archive -Path (Join-Path $stage "*") -DestinationPath $zipPath -CompressionLevel Optimal

Write-Host ""
Write-Host "FIX 6.0 source discovery complete." -ForegroundColor Green
Write-Host "Files collected : $($copied.Count)"
Write-Host "Report          : $reportPath"
Write-Host "ZIP             : $zipPath" -ForegroundColor Cyan
Write-Host ""
Write-Host "Upload the ZIP here. Do not upload your .env files or database files."
