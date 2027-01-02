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

    function Write-AJLine([string]$Text) { Write-Host $Text }
    function Write-AJOk([string]$Text) { Write-Host "  [OK] $Text" }
    function Write-AJNote([string]$Text) { Write-Host "  [NOTE] $Text" }
    function Write-AJStep([string]$Text) { Write-Host ''; Write-Host "[$Text]" }

    function Show-AJMenu {
        Write-Host ''
        Write-Host '===================================================='
        Write-Host '  AJ INSTITUTIONAL TRADING PLATFORM - DEPLOYMENT'
        Write-Host '===================================================='
        Write-Host '  1. Audit AjAlgoHomes'
        Write-Host '  2. Deploy AjAlgoHomes (Locally)'
        Write-Host '  3. Deploy AjAlgoHomes (Hosted Server)'
        Write-Host '  4. Diagnostics of Server'
        Write-Host '  5. Exit'
        Write-Host '===================================================='
        Write-Host ''
        $choice = Read-Host 'Select an option [1/2/3/4/5]'
        return $choice.Trim()
    }

    function Invoke-AJDeployPython {
        param([string]$Mode)
        $deployDir = if ($env:AJ_DEPLOY_DIR) { $env:AJ_DEPLOY_DIR } else { (Get-Location).Path }
        $pythonScript = "$deployDir\Deployment_Kit_v1.1\Run-AJ-Production-Win-Deploy.py"

        if (-not (Test-Path $pythonScript)) {
            Write-Host "Downloading deployment kit..."
            $tempDir = "$deployDir\aj-temp"
            if (Test-Path $tempDir) { Remove-Item -Recurse -Force $tempDir }
            git clone $RepoUrl $tempDir 2>$null
            Move-Item -Force "$tempDir\Deployment_Kit_v1.1" "$deployDir\Deployment_Kit_v1.1"
            Remove-Item -Recurse -Force $tempDir 2>$null
        }

        Write-AJStep "Starting Python deployment engine (Mode: $Mode)..."
        & python $pythonScript --mode $Mode
        if ($LASTEXITCODE -ne 0) {
            Write-Host "[ERROR] Python deployment failed with exit code $LASTEXITCODE" -ForegroundColor Red
            return $false
        }
        return $true
    }

    function Invoke-AJDiagnostics {
        $deployDir = if ($env:AJ_DEPLOY_DIR) { $env:AJ_DEPLOY_DIR } else { (Get-Location).Path }
        $pythonScript = "$deployDir\Deployment_Kit_v1.1\Run-AJ-Production-Win-Deploy.py"

        if (-not (Test-Path $pythonScript)) {
            Write-Host "Downloading deployment kit..."
            $tempDir = "$deployDir\aj-temp"
            if (Test-Path $tempDir) { Remove-Item -Recurse -Force $tempDir }
            git clone $RepoUrl $tempDir 2>$null
            Move-Item -Force "$tempDir\Deployment_Kit_v1.1" "$deployDir\Deployment_Kit_v1.1"
            Remove-Item -Recurse -Force $tempDir 2>$null
        }

        Write-AJStep "Running diagnostics..."
        & python $pythonScript --mode 4
    }

    while ($true) {
        $choice = Show-AJMenu
        switch ($choice) {
            '1' { Invoke-AJDeployPython '1' }
            '2' { Invoke-AJDeployPython '2' }
            '3' { Invoke-AJDeployPython '3' }
            '4' { Invoke-AJDiagnostics }
            '5' { Write-Host 'Exit selected.'; break }
            default { Write-Host "[ERROR] Invalid option: $choice. Please select 1-5." -ForegroundColor Red }
        }
        if ($choice -eq '5') { break }
    }

    Write-Host ''
    Write-Host '[SUCCESS] AJ Institutional deployment completed!' -ForegroundColor Green
    Write-Host ''
    Write-Host 'Next steps:'
    Write-Host '  - Access the platform at https://localhost or your configured domain'
    Write-Host '  - Run the same command again to update: irm ... | iex'
}  # End of script block