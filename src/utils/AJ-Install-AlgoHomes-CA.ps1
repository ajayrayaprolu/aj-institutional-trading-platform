[CmdletBinding()]
param(
    [string]$CertPath = "$env:USERPROFILE\Downloads\ajalgohomes-local-root-ca.crt",
    [switch]$ElevatedRetry
)

$ErrorActionPreference = "Stop"

function Test-IsAdministrator {
    $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
    $principal = [Security.Principal.WindowsPrincipal]::new($identity)
    return $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
}

function Restart-AsAdministrator {
    param([string]$CertificatePath)

    $pwshPath = (Get-Process -Id $PID).Path
    $quotedScript = '"' + $PSCommandPath + '"'
    $quotedCert = '"' + $CertificatePath + '"'
    $argumentLine = "-NoProfile -ExecutionPolicy Bypass -File $quotedScript -CertPath $quotedCert -ElevatedRetry"

    Write-Host "`n[UAC] Administrator permission is required for the remaining policy change." -ForegroundColor Yellow
    try {
        $child = Start-Process -FilePath $pwshPath -Verb RunAs -ArgumentList $argumentLine -Wait -PassThru
        if ($child.ExitCode -ne 0) {
            throw "Elevated installer exited with code $($child.ExitCode)."
        }
        exit 0
    }
    catch {
        throw "Could not complete the elevated retry. Approve the UAC prompt and try again. $($_.Exception.Message)"
    }
}

if (-not (Test-Path -LiteralPath $CertPath -PathType Leaf)) {
    throw "Certificate file not found: $CertPath"
}

$CertPath = (Resolve-Path -LiteralPath $CertPath).Path
$cert = [System.Security.Cryptography.X509Certificates.X509Certificate2]::new($CertPath)

if ($cert.Subject -ne $cert.Issuer) {
    throw "The supplied certificate is not a self-signed root CA. Subject: $($cert.Subject); Issuer: $($cert.Issuer)"
}

$thumbprint = $cert.Thumbprint
Write-Host "`nAJ AlgoHomes Root CA installer" -ForegroundColor Cyan
Write-Host "Subject:    $($cert.Subject)"
Write-Host "Thumbprint: $thumbprint"
Write-Host "Certificate: $CertPath"

# Install the certificate for the signed-in Windows user.
try {
    $userRootHasCert = Get-ChildItem Cert:\CurrentUser\Root |
        Where-Object Thumbprint -EQ $thumbprint

    if (-not $userRootHasCert) {
        Import-Certificate -FilePath $CertPath -CertStoreLocation Cert:\CurrentUser\Root | Out-Null
    }
    Write-Host "[PASS] Certificate is trusted by the current Windows user." -ForegroundColor Green
}
catch {
    if (-not (Test-IsAdministrator) -and -not $ElevatedRetry) {
        Restart-AsAdministrator -CertificatePath $CertPath
    }

    $machineRootHasCert = Get-ChildItem Cert:\LocalMachine\Root |
        Where-Object Thumbprint -EQ $thumbprint

    if (-not $machineRootHasCert) {
        Import-Certificate -FilePath $CertPath -CertStoreLocation Cert:\LocalMachine\Root | Out-Null
    }
    Write-Host "[PASS] Certificate is trusted machine-wide." -ForegroundColor Green
}

# Firefox policy: prefer HKCU. If denied, request UAC and retry; then use HKLM if needed.
$userPolicy = "HKCU:\Software\Policies\Mozilla\Firefox\Certificates"
$machinePolicy = "HKLM:\Software\Policies\Mozilla\Firefox\Certificates"
$firefoxPolicyLocation = $null

try {
    New-Item -Path $userPolicy -Force | Out-Null
    New-ItemProperty -Path $userPolicy -Name ImportEnterpriseRoots `
        -PropertyType DWord -Value 1 -Force | Out-Null
    $firefoxPolicyLocation = "HKCU"
}
catch {
    Write-Host "[INFO] Could not write Firefox per-user policy: $($_.Exception.Message)" -ForegroundColor Yellow

    if (-not (Test-IsAdministrator) -and -not $ElevatedRetry) {
        Restart-AsAdministrator -CertificatePath $CertPath
    }

    # Elevated retry: try the signed-in user's policy again before machine-wide policy.
    try {
        New-Item -Path $userPolicy -Force | Out-Null
        New-ItemProperty -Path $userPolicy -Name ImportEnterpriseRoots `
            -PropertyType DWord -Value 1 -Force | Out-Null
        $firefoxPolicyLocation = "HKCU"
    }
    catch {
        New-Item -Path $machinePolicy -Force | Out-Null
        New-ItemProperty -Path $machinePolicy -Name ImportEnterpriseRoots `
            -PropertyType DWord -Value 1 -Force | Out-Null
        $firefoxPolicyLocation = "HKLM"
    }
}

# Verify certificate trust and Firefox policy values.
$trustedCert = @(
    Get-ChildItem Cert:\CurrentUser\Root, Cert:\LocalMachine\Root -ErrorAction SilentlyContinue |
        Where-Object Thumbprint -EQ $thumbprint
)

if ($trustedCert.Count -eq 0) {
    throw "Verification failed: certificate is not present in CurrentUser\Root or LocalMachine\Root."
}

$userFirefoxValue = (Get-ItemProperty -Path $userPolicy -Name ImportEnterpriseRoots -ErrorAction SilentlyContinue).ImportEnterpriseRoots
$machineFirefoxValue = (Get-ItemProperty -Path $machinePolicy -Name ImportEnterpriseRoots -ErrorAction SilentlyContinue).ImportEnterpriseRoots

if (($userFirefoxValue -ne 1) -and ($machineFirefoxValue -ne 1)) {
    throw "Verification failed: Firefox ImportEnterpriseRoots policy is not enabled."
}

Write-Host "`n[PASS] AJ AlgoHomes root CA is installed and verified." -ForegroundColor Green
Write-Host "[PASS] Firefox ImportEnterpriseRoots = 1 ($firefoxPolicyLocation)." -ForegroundColor Green
Write-Host "[PASS] Chrome and Edge can use the Windows trusted-root store." -ForegroundColor Green
Write-Host "`nClose all browser windows and reopen Chrome, Edge, and Firefox."

Write-Host "`nReminder: this private CA is only needed for certificates issued by AJ AlgoHomes Root CA."
Write-Host "A valid Let's Encrypt certificate for https://ajalgohomes.in does not require this private CA."
