# AJ execution-pill alignment + tooltip formatting patch
# Exact-source patch for the ChartEngine.tsx uploaded as ChartEngine(10).tsx.
# Run from C:\AI-Institutional. Only src/charts/ChartEngine.tsx is changed.
$ErrorActionPreference = "Stop"
$target = Join-Path (Get-Location) "src/charts/ChartEngine.tsx"
if (-not (Test-Path -LiteralPath $target -PathType Leaf)) { throw "Missing $target. Run this script from the project root." }
$expected = "5f10d814405a925beadd3101b4f922c52f10d5d0ba54644d4a90f65c0530e43a"
$actual = (Get-FileHash -LiteralPath $target -Algorithm SHA256).Hash.ToLowerInvariant()
if ($actual -ne $expected) {
    throw "Source SHA256 mismatch. No file changed. Expected $expected ; found $actual. Upload the current ChartEngine.tsx for a refreshed patch."
}
$content = [System.IO.File]::ReadAllText($target, [System.Text.Encoding]::UTF8)
$replacements = @(
    @{
Old = @'
    const paperEntryTooltip = [
        `${paperIsLong ? "BUY" : "SELL"} ENTRY`,
        `Entry premium: ₹${Number.isFinite(paperEntry) ? paperEntry.toFixed(2) : "—"}`,
        `Quantity: ${paperQuantity}`,
        `Entry cost: ₹${Number.isFinite(paperEntryCost) ? paperEntryCost.toFixed(2) : "—"}`,
        `Current premium: ₹${Number.isFinite(paperMark) && paperMark > 0 ? paperMark.toFixed(2) : "—"}`,
        `Price difference: ${Number.isFinite(paperCurrentDifference) ? (paperCurrentDifference >= 0 ? "+" : "") + paperCurrentDifference.toFixed(2) : "—"}`,
        `Unrealized P&L: ${Number.isFinite(paperUnrealizedPnl) ? (paperUnrealizedPnl >= 0 ? "+" : "-") + "₹" + Math.abs(paperUnrealizedPnl).toFixed(2) : "—"}`,
        "P&L is indicative and excludes charges."
    ].join("\\n");
'@
New = @'
    const paperEntryTooltip = [
        `ENTRY: ₹${Number.isFinite(paperEntry) ? paperEntry.toFixed(2) : "—"}`,
        `P&L: ${Number.isFinite(paperUnrealizedPnl) ? (paperUnrealizedPnl >= 0 ? "+" : "−") + "₹" + Math.abs(paperUnrealizedPnl).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : "—"}`
    ].join("\n");
'@
},
    @{
Old = @'
                    const riskTooltip = `₹${Number(level.price).toFixed(2)}\\n${estimatedPnl >= 0 ? "+" : "−"}₹${Math.abs(estimatedPnl).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
                    const armedField = `${level.key}Armed` as "stopLossArmed" | "tp1Armed" | "tp2Armed" | "tp3Armed";
                    const armed = executionPosition?.[armedField] === true;
                    return <div key={level.key} style={{ position: "absolute", top: level.y + (level.key === "stopLoss" ? -20 : 0), right: 54 + level.lane * 82, transform: "translateY(-50%)", zIndex: 1001, display: "flex", alignItems: "center", gap: 2 }}>
'@
New = @'
                    const levelLabel = level.key === "stopLoss"
                        ? "SL"
                        : paperLotCount <= 1 ? "TP" : level.key.toUpperCase();
                    const pnlLabel = estimatedPnl >= 0 ? "Profit" : "Loss";
                    const riskTooltip = `${levelLabel}: ₹${Number(level.price).toFixed(2)}\\n${pnlLabel}: ${estimatedPnl >= 0 ? "+" : "−"}₹${Math.abs(estimatedPnl).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
                    const armedField = `${level.key}Armed` as "stopLossArmed" | "tp1Armed" | "tp2Armed" | "tp3Armed";
                    const armed = executionPosition?.[armedField] === true;
                    return <div key={level.key} style={{ position: "absolute", top: level.y, right: 54, transform: "translateY(-50%)", zIndex: 1001, display: "flex", alignItems: "center", gap: 2 }}>
'@
},
    @{
Old = @'
                            {level.key === "stopLoss" ? "SL" : (paperLotCount <= 1 ? "TP" : level.key.toUpperCase())} {arrow}{armed ? " ✓" : ""}
'@
New = @'
                            {levelLabel} {arrow}{armed ? " ✓" : ""}
'@
}
)
foreach ($item in $replacements) {
    if (-not $content.Contains($item.Old)) { throw "Expected source block missing. No file changed." }
    $content = $content.Replace($item.Old, $item.New)
}
$backupDir = Join-Path (Split-Path $target -Parent) "patch-backups"
New-Item -ItemType Directory -Path $backupDir -Force | Out-Null
$stamp = Get-Date -Format "yyyyMMdd-HHmmss"
$backup = Join-Path $backupDir "ChartEngine.tsx.pre-pill-align-tooltip-$stamp.bak"
Copy-Item -LiteralPath $target -Destination $backup
[System.IO.File]::WriteAllText($target, $content, [System.Text.UTF8Encoding]::new($false))
Write-Host "PASS: execution pill alignment and hover tooltip patch applied." -ForegroundColor Green
Write-Host "All pill anchors now share the same horizontal position; their vertical price coordinates are preserved."
Write-Host "Tooltip labels now show SL/TP price and Loss/Profit on separate lines."
Write-Host "Backup: $backup"
Write-Host "Changed file: $target"
