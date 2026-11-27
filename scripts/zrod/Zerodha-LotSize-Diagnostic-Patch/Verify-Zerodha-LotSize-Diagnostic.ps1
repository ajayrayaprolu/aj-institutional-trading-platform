#requires -Version 5.1
[CmdletBinding()]
param([string]$ProjectRoot = "C:\AI-Institutional")
$ErrorActionPreference = "Stop"
$target = Join-Path $ProjectRoot "server\zerodha\instruments\instruments.js"
if (-not (Test-Path -LiteralPath $target -PathType Leaf)) { throw "Missing: $target" }
$content = [System.IO.File]::ReadAllText($target)
$markerCount = ([regex]::Matches($content, [regex]::Escape("[ZERODHA LOT DIAGNOSTIC]"))).Count
if ($markerCount -ge 3 -and $content.Contains("__ajLotDiagBankex")) {
    Write-Host "[PASS] Temporary diagnostic patch is present." -ForegroundColor Green
} else {
    Write-Host "[INFO] Temporary diagnostic patch is not present." -ForegroundColor Yellow
}
