
# ============================================================
# AJ ALGOHOMES - CURRENT USER ROOT CA CLEANUP V4
# Uses CERTUTIL instead of PowerShell Remove-Item
# ============================================================

$ErrorActionPreference = "Continue"

$thumbprints = @(
    "ED7C658224A1D60CF1C9FF9A3672D1AFD298F565",
    "E1AA32AACFEC1F07FEABB8B3FB60B875FC45B038",
    "D4FF17025CA3DF715F294813136BB9CA80DABCAC",
    "8E07F7A4838AB88CF4CFA125219F7D45E94A98AC",
    "2B31AAE617684223B77CA46FC025CF66FED398C0"
)

Write-Host ""
Write-Host "==============================================" -ForegroundColor Cyan
Write-Host " AJ ALGOHOMES ROOT CA CLEANUP V4" -ForegroundColor Cyan
Write-Host "==============================================" -ForegroundColor Cyan

# Ensure certutil exists
if (-not (Get-Command certutil.exe -ErrorAction SilentlyContinue)) {
    Write-Host "ERROR: certutil.exe not found." -ForegroundColor Red
    return
}

# Close Chrome
Write-Host "`nClosing Chrome..." -ForegroundColor Yellow

Get-Process chrome -ErrorAction SilentlyContinue |
    Stop-Process -Force -ErrorAction SilentlyContinue

Start-Sleep -Seconds 3

if (Get-Process chrome -ErrorAction SilentlyContinue) {
    Write-Host "Chrome is still running. Aborting." -ForegroundColor Red
    return
}

# Verify all five certificates exist before deletion
$existing = @()

foreach ($thumb in $thumbprints) {
    $cert = Get-ChildItem Cert:\CurrentUser\Root |
        Where-Object {
            $_.Thumbprint -eq $thumb
        }

    if ($cert) {
        $existing += $thumb
        Write-Host "[FOUND] $thumb" -ForegroundColor Yellow
    }
    else {
        Write-Host "[ALREADY ABSENT] $thumb" -ForegroundColor Green
    }
}

if ($existing.Count -eq 0) {
    Write-Host "`nNo targeted certificates remain." -ForegroundColor Green
    return
}

Write-Host "`nCertificates to remove: $($existing.Count)" -ForegroundColor Yellow

$confirm = Read-Host "Type DELETE to remove these five identified old root certificates"

if ($confirm -cne "DELETE") {
    Write-Host "Cancelled. Nothing deleted." -ForegroundColor Yellow
    return
}

# Delete using Windows Certificate Utility
$deleted = 0
$failed = 0

foreach ($thumb in $existing) {

    Write-Host "`nRemoving: $thumb" -ForegroundColor Cyan

    $result = & certutil.exe -user -delstore Root $thumb 2>&1

    $result | ForEach-Object {
        Write-Host $_
    }

    if ($LASTEXITCODE -eq 0) {
        Write-Host "[CERTUTIL SUCCESS] $thumb" -ForegroundColor Green
        $deleted++
    }
    else {
        Write-Host "[CERTUTIL FAILED] $thumb (Exit: $LASTEXITCODE)" -ForegroundColor Red
        $failed++
    }
}

# Verify actual store contents
Write-Host "`n==============================================" -ForegroundColor Cyan
Write-Host " VERIFICATION" -ForegroundColor Cyan
Write-Host "==============================================" -ForegroundColor Cyan

$remaining = @()

foreach ($thumb in $thumbprints) {

    $cert = Get-ChildItem Cert:\CurrentUser\Root |
        Where-Object {
            $_.Thumbprint -eq $thumb
        }

    if ($cert) {
        $remaining += $thumb
        Write-Host "[STILL PRESENT] $thumb" -ForegroundColor Red
    }
    else {
        Write-Host "[CONFIRMED REMOVED] $thumb" -ForegroundColor Green
    }
}

Write-Host "`n==============================================" -ForegroundColor Cyan
Write-Host " FINAL REPORT" -ForegroundColor Cyan
Write-Host "==============================================" -ForegroundColor Cyan

Write-Host "Initially present : $($existing.Count)"
Write-Host "Certutil success  : $deleted" -ForegroundColor Green
Write-Host "Certutil failures : $failed" -ForegroundColor Red
Write-Host "Still remaining   : $($remaining.Count)" -ForegroundColor Yellow

if ($remaining.Count -eq 0) {
    Write-Host "`nALL FIVE TARGETED CERTIFICATES REMOVED." -ForegroundColor Green
}
else {
    Write-Host "`nSome certificates still require investigation." -ForegroundColor Red
}
