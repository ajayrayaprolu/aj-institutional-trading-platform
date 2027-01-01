# ============================================================
# AJ ALGOHOMES - CURRENT USER ROOT CA CLEANUP
# Dynamically finds AJ AlgoHomes certificates and asks user which to remove
# ============================================================

$ErrorActionPreference = "Continue"

Write-Host ""
Write-Host "==============================================" -ForegroundColor Cyan
Write-Host " AJ ALGOHOMES ROOT CA CLEANUP" -ForegroundColor Cyan
Write-Host "==============================================" -ForegroundColor Cyan

# Ensure certutil exists
if (-not (Get-Command certutil.exe -ErrorAction SilentlyContinue)) {
    Write-Host "ERROR: certutil.exe not found." -ForegroundColor Red
    return
}

# Find AJ AlgoHomes certificates in CurrentUser\Root
# AJ AlgoHomes certificates typically have subjects like:
# CN=AJ AlgoHomes Local Root CA, CN=ajalgohomes.in, CN=localhost, etc.
$ajCerts = Get-ChildItem Cert:\CurrentUser\Root |
    Where-Object {
        $_.Subject -match "AJ AlgoHomes|ajalgohomes|localhost"
    }

if ($ajCerts.Count -eq 0) {
    Write-Host "`nNo AJ AlgoHomes certificates found in CurrentUser\Root." -ForegroundColor Green
    return
}

Write-Host "`nFound AJ AlgoHomes certificates in CurrentUser\Root:" -ForegroundColor Yellow
Write-Host "----------------------------------------------" -ForegroundColor Cyan

$i = 1
foreach ($cert in $ajCerts) {
    $subject = $cert.Subject
    $thumbprint = $cert.Thumbprint
    $notAfter = $cert.NotAfter
    $notBefore = $cert.NotBefore

    Write-Host "  [$i] Subject:      $subject" -ForegroundColor White
    Write-Host "      Thumbprint:  $thumbprint" -ForegroundColor Gray
    Write-Host "      Valid:       $notBefore to $notAfter" -ForegroundColor Gray
    Write-Host ""
    $i++
}

# Also check LocalMachine\Root if running as admin
$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)

$lmAjCerts = @()
if ($isAdmin) {
    $lmAjCerts = Get-ChildItem Cert:\LocalMachine\Root |
        Where-Object {
            $_.Subject -match "AJ AlgoHomes|ajalgohomes|localhost"
        }

    if ($lmAjCerts.Count -gt 0) {
        Write-Host "`nFound AJ AlgoHomes certificates in LocalMachine\Root (machine-wide):" -ForegroundColor Yellow
        Write-Host "----------------------------------------------" -ForegroundColor Cyan

        foreach ($cert in $lmAjCerts) {
            $subject = $cert.Subject
            $thumbprint = $cert.Thumbprint
            $notAfter = $cert.NotAfter
            $notBefore = $cert.NotBefore

            Write-Host "  [$i] Subject:      $subject [MACHINE-WIDE]" -ForegroundColor White
            Write-Host "      Thumbprint:  $thumbprint" -ForegroundColor Gray
            Write-Host "      Valid:       $notBefore to $notAfter" -ForegroundColor Gray
            Write-Host ""
            $i++
        }
    }
}

# Combine all certificates for selection
$allCerts = @($ajCerts) + @($lmAjCerts)

if ($allCerts.Count -eq 0) {
    Write-Host "`nNo AJ AlgoHomes certificates found." -ForegroundColor Green
    return
}

Write-Host "Options:" -ForegroundColor Cyan
Write-Host "  [A] Remove ALL listed certificates" -ForegroundColor White
Write-Host "  [S] Select specific certificates by number (e.g. 1,3,5)" -ForegroundColor White
Write-Host "  [C] Cancel - do nothing" -ForegroundColor White

$choice = Read-Host "`nEnter choice [A/S/C]"

switch ($choice.ToUpper()) {
    "A" {
        $certsToRemove = $allCerts
    }
    "S" {
        $selection = Read-Host "Enter certificate numbers to remove (comma-separated, e.g. 1,3,5)"
        $indices = $selection -split ',' | ForEach-Object { $_.Trim() } | Where-Object { $_ -match '^\d+$' } | ForEach-Object { [int]$_ }

        $certsToRemove = @()
        foreach ($idx in $indices) {
            if ($idx -ge 1 -and $idx -le $allCerts.Count) {
                $certsToRemove += $allCerts[$idx - 1]
            } else {
                Write-Host "[WARN] Invalid selection: $idx (ignored)" -ForegroundColor Yellow
            }
        }

        if ($certsToRemove.Count -eq 0) {
            Write-Host "No valid certificates selected. Cancelled." -ForegroundColor Yellow
            return
        }
    }
    default {
        Write-Host "Cancelled. Nothing deleted." -ForegroundColor Yellow
        return
    }
}

# Show final confirmation
Write-Host "`nCertificates to remove: $($certsToRemove.Count)" -ForegroundColor Yellow
foreach ($cert in $certsToRemove) {
    $scope = if ($cert.PSPath -like "*LocalMachine*") { "[MACHINE-WIDE]" } else { "[USER]" }
    Write-Host "  $scope $($cert.Subject) - $($cert.Thumbprint)" -ForegroundColor White
}

$confirm = Read-Host "`nType DELETE to confirm removal"

if ($confirm -cne "DELETE") {
    Write-Host "Cancelled. Nothing deleted." -ForegroundColor Yellow
    return
}

# Close browsers that might lock the certificate store
Write-Host "`nClosing browsers to release certificate store locks..." -ForegroundColor Yellow
$browsers = @("chrome", "msedge", "firefox", "brave")
foreach ($browser in $browsers) {
    Get-Process $browser -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
}
Start-Sleep -Seconds 2

# Delete using Windows Certificate Utility
$deleted = 0
$failed = 0

foreach ($cert in $certsToRemove) {
    $thumbprint = $cert.Thumbprint
    $scopeArg = if ($cert.PSPath -like "*LocalMachine*") { "-enterprise" } else { "-user" }
    $scopeLabel = if ($scopeArg -eq "-enterprise") { "LocalMachine" } else { "CurrentUser" }

    Write-Host "`nRemoving from ${scopeLabel}: $thumbprint" -ForegroundColor Cyan

    $result = & certutil.exe $scopeArg -delstore Root $thumbprint 2>&1

    $result | ForEach-Object {
        Write-Host $_
    }

    if ($LASTEXITCODE -eq 0) {
        Write-Host "[CERTUTIL SUCCESS] $thumbprint from $scopeLabel" -ForegroundColor Green
        $deleted++
    }
    else {
        Write-Host "[CERTUTIL FAILED] $thumbprint from $scopeLabel (Exit: $LASTEXITCODE)" -ForegroundColor Red
        $failed++
    }
}

# Verify actual store contents
Write-Host "`n==============================================" -ForegroundColor Cyan
Write-Host " VERIFICATION" -ForegroundColor Cyan
Write-Host "==============================================" -ForegroundColor Cyan

$remaining = @()

foreach ($cert in $certsToRemove) {
    $thumbprint = $cert.Thumbprint
    $scope = if ($cert.PSPath -like "*LocalMachine*") { "LocalMachine" } else { "CurrentUser" }
    $storePath = "Cert:\$scope\Root"

    $stillThere = Get-ChildItem $storePath -ErrorAction SilentlyContinue | Where-Object Thumbprint -EQ $thumbprint

    if ($stillThere) {
        $remaining += $thumbprint
        Write-Host "[STILL PRESENT] $thumbprint in $scope" -ForegroundColor Red
    }
    else {
        Write-Host "[CONFIRMED REMOVED] $thumbprint from $scope" -ForegroundColor Green
    }
}

Write-Host "`n==============================================" -ForegroundColor Cyan
Write-Host " FINAL REPORT" -ForegroundColor Cyan
Write-Host "==============================================" -ForegroundColor Cyan

Write-Host "Selected for removal : $($certsToRemove.Count)"
Write-Host "Certutil success     : $deleted" -ForegroundColor Green
Write-Host "Certutil failures    : $failed" -ForegroundColor Red
Write-Host "Still remaining      : $($remaining.Count)" -ForegroundColor Yellow

if ($remaining.Count -eq 0) {
    Write-Host "`nALL SELECTED CERTIFICATES REMOVED." -ForegroundColor Green
}
else {
    Write-Host "`nSome certificates still require investigation." -ForegroundColor Red
}