@echo off
setlocal EnableExtensions DisableDelayedExpansion
cd /d "%~dp0"
set "AJ_KIT_DIR=%~dp0"
set "AJ_PWSH="
set "AJ_PWSH_STAGE=%~dp0.ajalgohomes-pwsh-bootstrap"
set "AJ_PWSH_RESULT=%~dp0.ajalgohomes-pwsh-bootstrap\pwsh-path.txt"
set "AJ_PWSH_LOG=%~dp0.ajalgohomes-pwsh-bootstrap\powershell-bootstrap.log"

echo AJ INSTITUTIONAL DEPLOYMENT - KIT 1.1
echo.
echo Detecting Windows version, architecture, and installed PowerShell 7 runtime...

if not exist "%AJ_PWSH_STAGE%" mkdir "%AJ_PWSH_STAGE%" 2>nul
if not exist "%AJ_PWSH_STAGE%" (
  echo ERROR: Could not create the kit-local PowerShell bootstrap folder:
  echo "%AJ_PWSH_STAGE%"
  pause
  exit /b 1
)

if exist "%AJ_PWSH_RESULT%" del /q "%AJ_PWSH_RESULT%" >nul 2>nul

rem Use inbox Windows PowerShell only as a bootstrapper. Detect installed pwsh.exe
rem from PATH, both registry views, and every standard PowerShell installation folder.
powershell.exe -NoLogo -NoProfile -NonInteractive -ExecutionPolicy Bypass -Command "$ErrorActionPreference='Stop';$result=$env:AJ_PWSH_RESULT;$log=$env:AJ_PWSH_LOG;try{$os=Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion';Write-Output ('WINDOWS OS: '+$os.ProductName+' | build '+$os.CurrentBuildNumber+'.'+$os.UBR+' | architecture '+$env:PROCESSOR_ARCHITECTURE)}catch{Write-Output ('WINDOWS OS: '+[Environment]::OSVersion.VersionString+' | architecture '+$env:PROCESSOR_ARCHITECTURE)};$minimum=[version]'7.6.6';$c=New-Object 'System.Collections.Generic.List[string]';function Add-Candidate([string]$p){if($p -and (Test-Path -LiteralPath $p -PathType Leaf)){[void]$c.Add($p)}};try{foreach($x in (Get-Command pwsh.exe -All -ErrorAction SilentlyContinue)){Add-Candidate ([string]$x.Path);Add-Candidate ([string]$x.Source)}}catch{};try{foreach($line in (& where.exe pwsh.exe 2>$null)){Add-Candidate ([string]$line)}}catch{};foreach($p in @((Join-Path $env:ProgramW6432 'PowerShell\7\pwsh.exe'),(Join-Path $env:ProgramFiles 'PowerShell\7\pwsh.exe'),(Join-Path ${env:ProgramFiles(x86)} 'PowerShell\7\pwsh.exe'),(Join-Path $env:LOCALAPPDATA 'Programs\PowerShell\7\pwsh.exe'),(Join-Path $env:LOCALAPPDATA 'Programs\PowerShell\pwsh.exe'))){Add-Candidate $p};foreach($view in @([Microsoft.Win32.RegistryView]::Registry64,[Microsoft.Win32.RegistryView]::Registry32)){try{$base=[Microsoft.Win32.RegistryKey]::OpenBaseKey([Microsoft.Win32.RegistryHive]::LocalMachine,$view);foreach($keyPath in @('SOFTWARE\Microsoft\PowerShellCore\InstalledVersions','SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall')){$key=$base.OpenSubKey($keyPath);if($key){foreach($n in $key.GetSubKeyNames()){try{$sub=$key.OpenSubKey($n);if($sub){$loc=[string]$sub.GetValue('InstallLocation');$icon=[string]$sub.GetValue('DisplayIcon');if($loc){Add-Candidate (Join-Path $loc 'pwsh.exe');Add-Candidate (Join-Path $loc '7\pwsh.exe')};if($icon -match '^(.+?pwsh\.exe)'){Add-Candidate $Matches[1]};$sub.Dispose()}}catch{}};$key.Dispose()}};$base.Dispose()}catch{}};$best=$null;$bestV=[version]'0.0';foreach($p in ($c|Select-Object -Unique)){try{$v=(& $p -NoLogo -NoProfile -NonInteractive -Command '[Console]::Write($PSVersionTable.PSVersion.ToString())' 2>$null);if($LASTEXITCODE -eq 0 -and $v){$ver=[version]$v.Trim();if($ver -ge $minimum -and $ver -gt $bestV){$best=$p;$bestV=$ver}}}catch{}};if($best){[IO.File]::WriteAllText($result,$best,[Text.Encoding]::ASCII);Write-Output ('FOUND '+$best+' VERSION '+$bestV);exit 0};Add-Content -LiteralPath $log -Value ('NO_COMPATIBLE_PWSH candidates='+($c -join ';'));Write-Output 'No compatible PowerShell 7.6.6+ installation found.';exit 0"
if exist "%AJ_PWSH_RESULT%" set /p "AJ_PWSH="<"%AJ_PWSH_RESULT%"

if not defined AJ_PWSH (
  echo PowerShell 7.6 LTS is missing or below the supported minimum.
  echo Downloading the latest stable PowerShell 7.6 LTS x64 MSI from Microsoft...
  powershell.exe -NoLogo -NoProfile -NonInteractive -ExecutionPolicy Bypass -Command "$ErrorActionPreference='Stop';$ProgressPreference='SilentlyContinue';$stage=$env:AJ_PWSH_STAGE;$log=$env:AJ_PWSH_LOG;$minimum=[version]'7.6.6';$tag='v7.6.6';try{try{$releases=Invoke-RestMethod -Uri 'https://api.github.com/repos/PowerShell/PowerShell/releases?per_page=100' -Headers @{'User-Agent'='AJ-Institutional-Deployment-Kit'} -TimeoutSec 45;$stable=@($releases|Where-Object{-not $_.prerelease -and $_.tag_name -match '^v7\.6\.\d+$'}|Sort-Object{[version]($_.tag_name.TrimStart('v'))}-Descending);if($stable.Count -gt 0){$tag=[string]$stable[0].tag_name}}catch{Add-Content -LiteralPath $log -Value ('RELEASE_METADATA_FALLBACK '+$_.Exception.Message)};$version=$tag.TrimStart('v');if([version]$version -lt $minimum){throw ('Resolved release '+$version+' is below minimum '+$minimum)};$name='PowerShell-'+$version+'-win-x64.msi';$url='https://github.com/PowerShell/PowerShell/releases/download/'+$tag+'/'+$name;$msi=Join-Path $stage $name;$msiLog=Join-Path $stage 'powershell-msiexec-verbose.log';Add-Content -LiteralPath $log -Value ('DOWNLOAD '+$url);[Net.ServicePointManager]::SecurityProtocol=[Net.SecurityProtocolType]::Tls12;Invoke-WebRequest -UseBasicParsing -Uri $url -OutFile $msi -TimeoutSec 300;if(!(Test-Path -LiteralPath $msi) -or (Get-Item -LiteralPath $msi).Length -lt 20000000){throw 'PowerShell MSI download is incomplete'};$sig=Get-AuthenticodeSignature -LiteralPath $msi;if($sig.Status -ne 'Valid' -or $sig.SignerCertificate.Subject -notmatch 'Microsoft'){throw ('Microsoft Authenticode signature verification failed: '+$sig.Status)};$msiArguments='/i "'+$msi+'" /qn /norestart ADD_PATH=1 /l*v "'+$msiLog+'"';$proc=Start-Process -FilePath (Join-Path $env:SystemRoot 'System32\msiexec.exe') -Verb RunAs -Wait -PassThru -ArgumentList $msiArguments;Add-Content -LiteralPath $log -Value ('MSI_EXIT_CODE '+$proc.ExitCode);if($proc.ExitCode -notin @(0,3010)){throw ('Windows Installer returned exit code '+$proc.ExitCode)};if($proc.ExitCode -eq 3010){Add-Content -LiteralPath $log -Value 'REBOOT_REQUIRED MSI returned 3010'};Add-Content -LiteralPath $log -Value ('INSTALL_COMPLETE '+$version);exit 0}catch{Add-Content -LiteralPath $log -Value ('INSTALL_ERROR '+$_.Exception.ToString());[Console]::Error.WriteLine('PowerShell installation failed: '+$_.Exception.Message);exit 1}"
  if errorlevel 1 (
    echo.
    echo ERROR: PowerShell could not be downloaded, signature-verified, or installed.
    echo Bootstrap log: "%AJ_PWSH_LOG%"
    echo Windows Installer log: "%AJ_PWSH_STAGE%\powershell-msiexec-verbose.log"
    pause
    exit /b 1
  )

  rem Re-run the full executable, registry, and version scan after MSI installation.
  if exist "%AJ_PWSH_RESULT%" del /q "%AJ_PWSH_RESULT%" >nul 2>nul
  powershell.exe -NoLogo -NoProfile -NonInteractive -ExecutionPolicy Bypass -Command "$ErrorActionPreference='SilentlyContinue';$result=$env:AJ_PWSH_RESULT;$minimum=[version]'7.6.6';function Find-AJPwsh{$c=New-Object 'System.Collections.Generic.List[string]';foreach($x in (Get-Command pwsh.exe -All -ErrorAction SilentlyContinue)){if($x.Source){[void]$c.Add($x.Source)}};foreach($view in @([Microsoft.Win32.RegistryView]::Registry64,[Microsoft.Win32.RegistryView]::Registry32)){try{$base=[Microsoft.Win32.RegistryKey]::OpenBaseKey([Microsoft.Win32.RegistryHive]::LocalMachine,$view);$key=$base.OpenSubKey('SOFTWARE\Microsoft\PowerShellCore\InstalledVersions');if($key){foreach($n in $key.GetSubKeyNames()){try{$sub=$key.OpenSubKey($n);$loc=$sub.GetValue('InstallLocation');if($loc){[void]$c.Add((Join-Path $loc 'pwsh.exe'))};if($sub){$sub.Dispose()}}catch{}};$key.Dispose()};$base.Dispose()}catch{}};foreach($root in @($env:ProgramW6432,$env:ProgramFiles,${env:ProgramFiles(x86)},$env:LOCALAPPDATA)){if(!$root){continue};$parent=if($root -eq $env:LOCALAPPDATA){Join-Path $root 'Programs\PowerShell'}else{Join-Path $root 'PowerShell'};if(Test-Path -LiteralPath $parent){foreach($f in (Get-ChildItem -LiteralPath $parent -Filter pwsh.exe -File -Recurse -ErrorAction SilentlyContinue)){[void]$c.Add($f.FullName)}}};$best=$null;$bestV=[version]'0.0';foreach($p in ($c|Select-Object -Unique)){if(Test-Path -LiteralPath $p -PathType Leaf){try{$v=(& $p -NoLogo -NoProfile -NonInteractive -Command '[Console]::Write($PSVersionTable.PSVersion.ToString())' 2>$null);if($v){$ver=[version]$v.Trim();if($ver -ge $minimum -and $ver -gt $bestV){$best=$p;$bestV=$ver}}}catch{}}};return $best};try{$found=Find-AJPwsh;if($found){[IO.File]::WriteAllText($result,$found);Write-Output ('VERIFIED '+$found+' VERSION '+((& $found -NoLogo -NoProfile -NonInteractive -Command '$PSVersionTable.PSVersion.ToString()') -join ''))}else{throw 'No PowerShell 7.6.6+ executable was found after installation.'}}catch{Add-Content -LiteralPath $env:AJ_PWSH_LOG -Value ('POST_INSTALL_VERIFICATION_ERROR '+$_.Exception.ToString());[Console]::Error.WriteLine($_.Exception.Message);exit 1}"
  if errorlevel 1 (
    echo.
    echo ERROR: MSI returned success, but no usable PowerShell 7.6.6+ executable was found.
    echo This is a verification failure, not proof that MSI installation failed.
    echo Review:
    echo   "%AJ_PWSH_LOG%"
    echo   "%AJ_PWSH_STAGE%\powershell-msiexec-verbose.log"
    echo The installer and logs are retained under the kit folder for diagnosis.
    pause
    exit /b 1
  )
  if exist "%AJ_PWSH_RESULT%" set /p "AJ_PWSH="<"%AJ_PWSH_RESULT%"
)

if not defined AJ_PWSH (
  echo.
  echo ERROR: PowerShell 7.6.6+ could not be resolved to a verified executable.
  echo Bootstrap diagnostics: "%AJ_PWSH_STAGE%"
  pause
  exit /b 1
)

echo.
echo PowerShell verified: "%AJ_PWSH%"
if not exist "%AJ_KIT_DIR%Run-AJ-Invoke-Deployment.ps1" (
  echo ERROR: Missing deployment controller:
  echo "%AJ_KIT_DIR%Run-AJ-Invoke-Deployment.ps1"
  pause
  exit /b 1
)

echo Opening the AJ deployment menu in a new PowerShell 7 window...
start "AJ Institutional Deployment - PowerShell 7" "%AJ_PWSH%" -NoLogo -NoProfile -ExecutionPolicy Bypass -NoExit -File "%AJ_KIT_DIR%Run-AJ-Invoke-Deployment.ps1" -Action Menu
if errorlevel 1 (
  echo ERROR: Could not open the PowerShell 7 deployment window.
  pause
  exit /b 1
)
echo Deployment menu launched. You may close this launcher window.
exit /b 0
