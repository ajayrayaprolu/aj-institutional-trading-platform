# AJ execution-pill UI patch
# Applies only to src/charts/ChartEngine.tsx. Creates a timestamped backup first.
$ErrorActionPreference = "Stop"
$target = Join-Path (Get-Location) "src/charts/ChartEngine.tsx"
if (-not (Test-Path -LiteralPath $target -PathType Leaf)) { throw "Missing target: $target. Run from the project root." }
$actual = (Get-FileHash -LiteralPath $target -Algorithm SHA256).Hash.ToLowerInvariant()
$expected = "042337767dfeffa34c1e7052cb1f56c9c90a4f9926994562880c1a84cfaf66e7"
if ($actual -ne $expected) {
    throw "Source mismatch. Expected SHA256 $expected but found $actual. No file was changed. Provide the current ChartEngine.tsx for a refreshed patch."
}
$content = [System.IO.File]::ReadAllText($target)
$replacements = @(
    @{
        Old = @'
    const paperLotCount = Math.max(1, Math.ceil(Math.abs(Number(executionPosition?.initialQuantity ?? executionPosition?.netQuantity) || 0) / (quickTrade?.isOptionChart ? paperLotSize : 1)));
'@
        New = @'
    const paperLotCount = Math.max(1, Math.ceil(Math.abs(Number(executionPosition?.initialQuantity ?? executionPosition?.netQuantity) || 0) / (quickTrade?.isOptionChart ? paperLotSize : 1)));
    // Target captions stay compact. Lot allocation is not inferred in this UI-only patch:
    // the execution service can allocate a different quantity when targets are reached out of sequence.
'@
    },
    @{
        Old = @'
                        {Number(executionPosition.netQuantity) >= 0 ? "BUY" : "SELL"} ₹{Number(executionPosition.averagePrice).toFixed(2)}
'@
        New = @'
                        {Number(executionPosition.netQuantity) >= 0 ? "BUY" : "SELL"}
'@
    },
    @{
        Old = @'
                    const riskTooltip = `${estimatedPnl >= 0 ? "+" : "−"}₹${Math.abs(estimatedPnl).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
'@
        New = @'
                    const riskTooltip = `₹${Number(level.price).toFixed(2)}\\n${estimatedPnl >= 0 ? "+" : "−"}₹${Math.abs(estimatedPnl).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
'@
    },
    @{
        Old = @'
                            {level.key === "stopLoss" ? "SL" : level.key.toUpperCase()} {arrow} ₹{Number(level.price).toFixed(2)}{armed ? " ✓" : ""}
'@
        New = @'
                            {level.key === "stopLoss" ? "SL" : (paperLotCount <= 1 ? "TP" : level.key.toUpperCase())} {arrow}{armed ? " ✓" : ""}
'@
    }
)
foreach ($item in $replacements) {
    if (-not $content.Contains($item.Old)) { throw "Expected source block not found. No file was changed." }
    $content = $content.Replace($item.Old, $item.New)
}
$backupDir = Join-Path (Split-Path $target -Parent) "patch-backups"
New-Item -ItemType Directory -Path $backupDir -Force | Out-Null
$stamp = Get-Date -Format "yyyyMMdd-HHmmss"
$backup = Join-Path $backupDir "ChartEngine.tsx.pre-pill-ui-$stamp.bak"
Copy-Item -LiteralPath $target -Destination $backup
[System.IO.File]::WriteAllText($target, $content, [System.Text.UTF8Encoding]::new($false))
Write-Host "PASS: execution-pill UI patch applied." -ForegroundColor Green
Write-Host "Backup: $backup"
Write-Host "Changed file: $target"
