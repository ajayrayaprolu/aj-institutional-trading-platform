@echo off
setlocal EnableExtensions DisableDelayedExpansion
cd /d "%~dp0"
set "AJ_KIT_DIR=%~dp0"
set "AJ_PWSH="
set "AJ_PWSH_MIN=7.6.6"

echo AJ INSTITUTIONAL DEPLOYMENT - KIT 1.0
echo.
echo Checking for PowerShell 7.6.6 LTS before starting the deployment menu...
call :find_pwsh
if defined AJ_PWSH goto :launch_menu

echo PowerShell 7.6.6 LTS is not installed or is older than the required version.
echo Installing the official Microsoft PowerShell 7.6.6 x64 package...
call :install_pwsh
if not defined AJ_PWSH (
  echo.
  echo ERROR: PowerShell 7.6.6 could not be installed and verified.
  pause
  exit /b 1
)

:launch_menu
echo PowerShell verified: "%AJ_PWSH%"
if not exist "%AJ_KIT_DIR%Invoke-AJ-Deployment.ps1" (
  echo ERROR: Missing consolidated deployment controller: "%AJ_KIT_DIR%Invoke-AJ-Deployment.ps1"
  pause
  exit /b 1
)
start "AJ Institutional Deployment - PowerShell 7" "%AJ_PWSH%" -NoLogo -NoProfile -ExecutionPolicy Bypass -NoExit -File "%AJ_KIT_DIR%Invoke-AJ-Deployment.ps1" -Action Menu
if errorlevel 1 (
  echo ERROR: Could not open the PowerShell 7 deployment window.
  pause
  exit /b 1
)
echo Deployment menu launched in the new PowerShell 7 window.
exit /b 0

:find_pwsh
set "AJ_PWSH="
for /f "delims=" %%P in ('where pwsh.exe 2^>nul') do if not defined AJ_PWSH (
  "%%P" -NoLogo -NoProfile -Command "$v=[version]$PSVersionTable.PSVersion.ToString();if($v.Major -gt 7 -or ($v.Major -eq 7 -and ($v.Minor -gt 6 -or ($v.Minor -eq 6 -and $v.Build -ge 6)))){exit 0}else{exit 1}" >nul 2>nul
  if not errorlevel 1 set "AJ_PWSH=%%P"
)
for %%P in ("%ProgramFiles%\PowerShell\7\pwsh.exe" "%ProgramW6432%\PowerShell\7\pwsh.exe" "%LocalAppData%\Programs\PowerShell\7\pwsh.exe") do if not defined AJ_PWSH if exist "%%~P" (
  "%%~P" -NoLogo -NoProfile -Command "$v=[version]$PSVersionTable.PSVersion.ToString();if($v.Major -gt 7 -or ($v.Major -eq 7 -and ($v.Minor -gt 6 -or ($v.Minor -eq 6 -and $v.Build -ge 6)))){exit 0}else{exit 1}" >nul 2>nul
  if not errorlevel 1 set "AJ_PWSH=%%~P"
)
exit /b 0

:install_pwsh
where powershell.exe >nul 2>nul
if errorlevel 1 (
  echo ERROR: Windows PowerShell 5.1 is not available to bootstrap PowerShell 7.
  exit /b 1
)
set "AJ_PWSH_STAGE=%AJ_KIT_DIR%.ajalgohomes-pwsh-bootstrap"
if not exist "%AJ_PWSH_STAGE%" mkdir "%AJ_PWSH_STAGE%" 2>nul
powershell.exe -NoLogo -NoProfile -NonInteractive -ExecutionPolicy Bypass -Command "$ErrorActionPreference='Stop';$ProgressPreference='SilentlyContinue';$stage=$env:AJ_KIT_DIR+'.ajalgohomes-pwsh-bootstrap';$msi=Join-Path $stage 'PowerShell-7.6.6-win-x64.msi';$url='https://github.com/PowerShell/PowerShell/releases/download/v7.6.6/PowerShell-7.6.6-win-x64.msi';try{[Net.ServicePointManager]::SecurityProtocol=[Net.SecurityProtocolType]::Tls12;Invoke-WebRequest -UseBasicParsing -Uri $url -OutFile $msi -TimeoutSec 300;if((Get-Item $msi).Length -lt 20000000){throw 'PowerShell MSI download is incomplete'};$sig=Get-AuthenticodeSignature -LiteralPath $msi;if($sig.Status -ne 'Valid' -or $sig.SignerCertificate.Subject -notmatch 'Microsoft'){throw 'Microsoft PowerShell MSI signature verification failed'};$msiArgs='/i '+[char]34+$msi+[char]34+' /qn /norestart ADD_PATH=1';$p=Start-Process -FilePath (Join-Path $env:SystemRoot 'System32\msiexec.exe') -Verb RunAs -Wait -PassThru -ArgumentList $msiArgs;if($p.ExitCode -notin @(0,3010)){throw ('PowerShell MSI installer returned '+$p.ExitCode)};exit 0}catch{Write-Host ('PowerShell installation failed: '+$_.Exception.Message);exit 1}"
if errorlevel 1 (
  echo ERROR: PowerShell bootstrap failed. The temporary MSI staging folder is:
  echo "%AJ_PWSH_STAGE%"
  exit /b 1
)
call :find_pwsh
if not defined AJ_PWSH (
  echo ERROR: Installation finished but PowerShell 7.6.6+ could not be verified.
  exit /b 1
)
rmdir /s /q "%AJ_PWSH_STAGE%" >nul 2>nul
exit /b 0
