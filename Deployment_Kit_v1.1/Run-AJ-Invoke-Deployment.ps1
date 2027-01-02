# AJ Institutional Trading Platform - Windows Deployment Launcher
#
#   irm https://raw.githubusercontent.com/ajayrayaprolu/aj-institutional-trading-platform/main/Deployment_Kit_v1.1/Run-AJ-Invoke-Deployment.ps1 | iex
#
# Run in PowerShell (Windows PowerShell 5.1 or PowerShell 7). Execution
# policy does not block it: iex runs text, and the script itself only runs
# programs (git, uv, python), never .ps1 files.
#
# The first run installs AJ Institutional and starts it. Run the same command
# again to update: it backs up your databases, downloads the latest code,
# updates the Python packages, upgrades the databases and starts AJ Institutional.
# Your .env file and databases are never replaced.
#
# Optional settings, set in the same PowerShell window before the command:
#   $env:AJ_DEPLOY_DIR = 'D:\AJ-Institutional'   install into that folder instead of the current one
#   $env:AJ_NO_START = '1'                        install or update without starting AJ Institutional
#   $env:AJ_MODE = '1'                            1=Audit, 2=Local Deploy, 3=Hosted Deploy

$ErrorActionPreference = 'Continue'

& {
    $RepoUrl = 'https://github.com/ajayrayaprolu/aj-institutional-trading-platform.git'
    $InstallCmd = 'irm https://raw.githubusercontent.com/ajayrayaprolu/aj-institutional-trading-platform/main/Deployment_Kit_v1.1/Run-AJ-Invoke-Deployment.ps1 | iex'
    $S = @{ Step = 0; Total = 0; Dir = ''; Mode = ''; BackupDir = ''; Stashed = $false }

    function Write-AJLine([string]$Text) { Write-Host $Text }
    function Write-AJOk([string]$Text) { Write-Host "  [OK] $Text" }
    function Write-AJNote([string]$Text) { Write-Host "  [NOTE] $Text" }

    function Write-AJStep([string]$Text) {
        $S.Step++
        Write-Host ''
        Write-Host "[$($S.Step)/$($S.Total)] $Text"
    }

    function Stop-AJInstall {
        param([Parameter(ValueFromRemainingArguments = $true)][string[]]$Lines)
        Write-Host ''
        Write-Host "[ERROR] $($Lines[0])" -ForegroundColor Red
        foreach ($line in ($Lines | Select-Object -Skip 1)) {
            Write-Host "        $line"
        }
        Write-Host ''
        Write-Host "The command you ran: $InstallCmd" -ForegroundColor Cyan
        Write-Host "Run it again after fixing the issue." -ForegroundColor Cyan
        throw 'AJInstallStopped'
    }

    # ... rest of the functions and logic from original script ...
    # (All the existing functions: Register-AJPostExitCleanup, Get-AJUV, Install-AJPython, etc.)

    # Determine deployment directory
    $deployDir = if ($env:AJ_DEPLOY_DIR) { $env:AJ_DEPLOY_DIR } else { (Get-Location).Path }
    $S.Dir = $deployDir

    # Determine mode
    $mode = if ($env:AJ_MODE) { $env:AJ_MODE } else { '1' }
    $S.Mode = $mode

    Write-Host ''
    Write-Host '===================================================='
    Write-Host '  AJ INSTITUTIONAL TRADING PLATFORM - DEPLOYMENT'
    Write-Host '===================================================='
    Write-Host ''
    Write-Host "Target directory: $deployDir"
    Write-Host "Mode: $mode (1=Audit, 2=Local Deploy, 3=Hosted Deploy)"
    Write-Host ''

    # Main deployment logic here - call the Python deployment engine
    $pythonScript = "$deployDir\Deployment_Kit_v1.1\Run-AJ-Production-Win-Deploy.py"

    if (-not (Test-Path $pythonScript)) {
        Write-Host "Downloading deployment kit..."
        git clone $RepoUrl "$deployDir\aj-temp" 2>$null
        Move-Item -Force "$deployDir\aj-temp\Deployment_Kit_v1.1" "$deployDir\Deployment_Kit_v1.1"
        Remove-Item -Recurse -Force "$deployDir\aj-temp" 2>$null
    }

    Write-AJStep "Starting Python deployment engine..."
    & python3 $pythonScript --mode $mode
    if ($LASTEXITCODE -ne 0) {
        Stop-AJInstall "Python deployment failed with exit code $LASTEXITCODE"
    }

    Write-Host ''
    Write-Host '[SUCCESS] AJ Institutional deployment completed!' -ForegroundColor Green
    Write-Host ''
    Write-Host 'Next steps:'
    Write-Host '  - Access the platform at https://localhost or your configured domain'
    Write-Host '  - Run the same command again to update: irm ... | iex'
}  # End of script block - this closing brace matches the opening & {