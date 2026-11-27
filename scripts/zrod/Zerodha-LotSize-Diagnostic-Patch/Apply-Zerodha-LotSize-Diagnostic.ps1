#requires -Version 5.1
<#
.SYNOPSIS
    Safely applies temporary Zerodha CSV/lot-size diagnostics.
.DESCRIPTION
    - Targets server\zerodha\instruments\instruments.js
    - Requires the exact expected parseCSV call to occur once.
    - Creates a timestamped backup before editing.
    - Inserts read-only diagnostic logging after parseCSV(csv).
    - Verifies the resulting source.
    - Automatically restores the backup if any step fails.
    - Does not modify SQLite, broker adapters, or execution logic.
#>

[CmdletBinding()]
param(
    [string]$ProjectRoot = "C:\AI-Institutional"
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

$relativeFile = "server\zerodha\instruments\instruments.js"
$target = Join-Path $ProjectRoot $relativeFile
$backupDir = Join-Path $ProjectRoot "patch-backups\Zerodha-LotSize-Diagnostic"
$timestamp = Get-Date -Format "yyyyMMdd-HHmmss-fff"
$backup = Join-Path $backupDir "instruments.js.$timestamp.bak"
$marker = "[ZERODHA LOT DIAGNOSTIC]"

function Restore-Original {
    param([string]$BackupPath, [string]$TargetPath)
    if (Test-Path -LiteralPath $BackupPath) {
        Copy-Item -LiteralPath $BackupPath -Destination $TargetPath -Force
        Write-Host "[ROLLBACK] Original file restored from: $BackupPath" -ForegroundColor Yellow
    }
}

if (-not (Test-Path -LiteralPath $target -PathType Leaf)) {
    throw "Target source file not found: $target"
}

$original = [System.IO.File]::ReadAllText($target)
if ($original.Contains($marker)) {
    throw "Diagnostic marker already exists. Refusing to apply a duplicate patch."
}

# Exact source anchor from the reviewed working-tree excerpt.
$anchor = "const parsedInstruments = parseCSV(csv);"
$anchorCount = ([regex]::Matches($original, [regex]::Escape($anchor))).Count
if ($anchorCount -ne 1) {
    throw "Expected exactly one source anchor '$anchor'; found $anchorCount. No changes made."
}

New-Item -ItemType Directory -Path $backupDir -Force | Out-Null
Copy-Item -LiteralPath $target -Destination $backup -Force

$insertion = @'
// [ZERODHA LOT DIAGNOSTIC] BEGIN - temporary read-only diagnostics
    const __ajLotDiagLines = String(csv).trim().split(/\r?\n/);
    const __ajLotDiagHeaders = (__ajLotDiagLines[0] || "").split(",");
    const __ajLotDiagRawBankex = __ajLotDiagLines.find(line =>
        line.includes("BANKEX26NOV55200CE")
    );
    const __ajLotDiagBankex = parsedInstruments.find(
        item => item.tradingsymbol === "BANKEX26NOV55200CE"
    );

    console.log("[ZERODHA LOT DIAGNOSTIC] CSV HEADERS:", __ajLotDiagHeaders);
    console.log(
        "[ZERODHA LOT DIAGNOSTIC] RAW BANKEX CSV ROW:",
        __ajLotDiagRawBankex ?? "NOT FOUND"
    );
    console.log(
        "[ZERODHA LOT DIAGNOSTIC] PARSED BANKEX RECORD:",
        __ajLotDiagBankex
            ? {
                tradingsymbol: __ajLotDiagBankex.tradingsymbol,
                name: __ajLotDiagBankex.name,
                lot_size: __ajLotDiagBankex.lot_size,
                tick_size: __ajLotDiagBankex.tick_size,
                instrument_type: __ajLotDiagBankex.instrument_type,
                segment: __ajLotDiagBankex.segment,
                exchange: __ajLotDiagBankex.exchange
            }
            : "NOT FOUND"
    );
    // [ZERODHA LOT DIAGNOSTIC] END
'@

$patched = $null
try {
    $patched = $original.Replace($anchor, $anchor + "`r`n" + $insertion)
    if ($patched -eq $original) {
        throw "Patch operation produced no source change."
    }

    [System.IO.File]::WriteAllText(
        $target,
        $patched,
        [System.Text.UTF8Encoding]::new($false)
    )

    $verify = [System.IO.File]::ReadAllText($target)
    $markerCount = ([regex]::Matches($verify, [regex]::Escape($marker))).Count
    if ($markerCount -lt 3 -or -not $verify.Contains("__ajLotDiagBankex")) {
        throw "Post-patch verification failed. Diagnostic block is incomplete."
    }

    Write-Host ""
    Write-Host "[PASS] Diagnostic patch applied." -ForegroundColor Green
    Write-Host "[PASS] Source anchor matched exactly once." -ForegroundColor Green
    Write-Host "[PASS] Diagnostic block verified." -ForegroundColor Green
    Write-Host "[BACKUP] $backup" -ForegroundColor Cyan
    Write-Host ""
    Write-Host "Next: perform ONE normal Zerodha login, capture the three diagnostic log entries, then run Rollback-Zerodha-LotSize-Diagnostic.ps1."
}
catch {
    Write-Host "[FAIL] $($_.Exception.Message)" -ForegroundColor Red
    try {
        Restore-Original -BackupPath $backup -TargetPath $target
    }
    catch {
        Write-Host "[CRITICAL] Automatic restore failed: $($_.Exception.Message)" -ForegroundColor Red
        Write-Host "Manually restore backup: $backup" -ForegroundColor Red
    }
    throw
}
