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
    function Write-AJOk([string]$Text) { Write-Host "  [OK] $Text" -ForegroundColor Green }
    function Write-AJNote([string]$Text) { Write-Host "  [NOTE] $Text" -ForegroundColor Cyan }
    function Write-AJStep([string]$Text) { Write-Host ''; Write-Host "[$Text]" }

    function Find-PowerShell7 {
        $minimum = [version]'7.6.6'
        $candidates = [System.Collections.Generic.List[string]]::new()

        function Add-Candidate([string]$p) {
            if ($p -and (Test-Path -LiteralPath $p -PathType Leaf)) {
                [void]$candidates.Add($p)
            }
        }

        # From PATH
        try { foreach ($x in (Get-Command pwsh.exe -All -ErrorAction SilentlyContinue)) { Add-Candidate ([string]$x.Path); Add-Candidate ([string]$x.Source) } } catch {}

        # where.exe
        try { foreach ($line in (& where.exe pwsh.exe 2>$null)) { Add-Candidate ([string]$line) } } catch {}

        # Standard locations
        foreach ($p in @(
            (Join-Path $env:ProgramW6432 'PowerShell\7\pwsh.exe'),
            (Join-Path $env:ProgramFiles 'PowerShell\7\pwsh.exe'),
            (Join-Path ${env:ProgramFiles(x86)} 'PowerShell\7\pwsh.exe'),
            (Join-Path $env:LOCALAPPDATA 'Programs\PowerShell\7\pwsh.exe'),
            (Join-Path $env:LOCALAPPDATA 'Programs\PowerShell\pwsh.exe')
        )) { Add-Candidate $p }

        # Registry
        foreach ($view in @([Microsoft.Win32.RegistryView]::Registry64, [Microsoft.Win32.RegistryView]::Registry32)) {
            try {
                $base = [Microsoft.Win32.RegistryKey]::OpenBaseKey([Microsoft.Win32.RegistryHive]::LocalMachine, $view)
                foreach ($keyPath in @('SOFTWARE\Microsoft\PowerShellCore\InstalledVersions', 'SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall')) {
                    $key = $base.OpenSubKey($keyPath)
                    if ($key) {
                        foreach ($n in $key.GetSubKeyNames()) {
                            try {
                                $sub = $key.OpenSubKey($n)
                                if ($sub) {
                                    $loc = [string]$sub.GetValue('InstallLocation')
                                    $icon = [string]$sub.GetValue('DisplayIcon')
                                    if ($loc) { $loc = $loc.Trim('"'); Add-Candidate (Join-Path $loc 'pwsh.exe'); Add-Candidate (Join-Path $loc '7\pwsh.exe') }
                                    if ($icon -match '^(.+?pwsh\.exe)') { Add-Candidate $Matches[1] }
                                    $sub.Dispose()
                                }
                            } catch {}
                        }
                        $key.Dispose()
                    }
                }
                $base.Dispose()
            } catch {}
        }

        $best = $null
        $bestV = [version]'0.0'
        foreach ($p in ($candidates | Select-Object -Unique)) {
            try {
                $v = (& $p -NoLogo -NoProfile -NonInteractive -Command '[Console]::Write($PSVersionTable.PSVersion.ToString())' 2>$null)
                if ($LASTEXITCODE -eq 0 -and $v) {
                    $ver = [version]$v.Trim()
                    if ($ver -ge $minimum -and $ver -gt $bestV) {
                        $best = $p
                        $bestV = $ver
                    }
                }
            } catch {}
        }
        if ($best) { return @{ Path = $best; Version = $bestV } }
        return $null
    }

    function Install-PowerShell7 {
        Write-AJStep "Downloading and installing PowerShell 7.6 LTS..."
        $stage = Join-Path $env:TEMP 'AJ-PowerShell-Bootstrap'
        if (-not (Test-Path $stage)) { New-Item -ItemType Directory -Force -Path $stage | Out-Null }
        $minimum = [version]'7.6.6'
        $tag = 'v7.6.6'
        try {
            $releases = Invoke-RestMethod -Uri 'https://api.github.com/repos/PowerShell/PowerShell/releases?per_page=100' -Headers @{'User-Agent'='AJ-Institutional-Deployment-Kit'} -TimeoutSec 45
            $stable = @($releases | Where-Object { -not $_.prerelease -and $_.tag_name -match '^v7\.6\.\d+$' } | Sort-Object { [version]($_.tag_name.TrimStart('v')) } -Descending)
            if ($stable.Count -gt 0) { $tag = [string]$stable[0].tag_name }
        } catch { Write-AJNote "Using fallback version v7.6.6" }
        $version = $tag.TrimStart('v')
        if ([version]$version -lt $minimum) { throw "Resolved release $version is below minimum $minimum" }
        $name = 'PowerShell-' + $version + '-win-x64.msi'
        $url = 'https://github.com/PowerShell/PowerShell/releases/download/' + $tag + '/' + $name
        $msi = Join-Path $stage $name
        $msiLog = Join-Path $stage 'powershell-msiexec-verbose.log'
        Write-AJNote "Downloading $url"
        [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
        Invoke-WebRequest -UseBasicParsing -Uri $url -OutFile $msi -TimeoutSec 300
        if (-not (Test-Path -LiteralPath $msi) -or (Get-Item -LiteralPath $msi).Length -lt 20000000) { throw 'PowerShell MSI download is incomplete' }
        $sig = Get-AuthenticodeSignature -LiteralPath $msi
        if ($sig.Status -ne 'Valid' -or $sig.SignerCertificate.Subject -notmatch 'Microsoft') { throw ('Microsoft Authenticode signature verification failed: ' + $sig.Status) }
        $msiArguments = '/i "' + $msi + '" /qn /norestart ADD_PATH=1 /l*v "' + $msiLog + '"'
        $proc = Start-Process -FilePath (Join-Path $env:SystemRoot 'System32\msiexec.exe') -Verb RunAs -Wait -PassThru -ArgumentList $msiArguments
        if ($proc.ExitCode -notin @(0, 3010)) { throw ('Windows Installer returned exit code ' + $proc.ExitCode) }
        if ($proc.ExitCode -eq 3010) { Write-AJNote 'Reboot required (MSI returned 3010)' }
        Write-AJOk "PowerShell $version installed successfully"
        return $true
    }

    function Get-DeploymentDirectory {
        $defaultDir = 'C:\AjAlgoHomes'
        if ($env:AJ_DEPLOY_DIR) { return $env:AJ_DEPLOY_DIR }

        Write-Host ''
        Write-Host '===================================================='
        Write-Host '  AJ INSTITUTIONAL TRADING PLATFORM - DEPLOYMENT'
        Write-Host '===================================================='
        Write-Host ''

        # Tab completion for directory paths
        function global:Read-Host {
            [CmdletBinding()]
            param(
                [Parameter(Position=0)][string]$Prompt,
                [switch]$AsSecureString
            )
            if ($Prompt -match '(?i)installation directory' -and -not $AsSecureString -and -not [Console]::IsInputRedirected) {
                $buffer = ''
                $promptText = $Prompt + ': '
                $renderedLength = $promptText.Length
                $completionMatches = @()
                $cycleIndex = -1
                $lastCompletion = $null
                [Console]::Write($promptText)
                while ($true) {
                    $key = [Console]::ReadKey($true)
                    if ($key.Key -eq [ConsoleKey]::Enter) {
                        [Console]::WriteLine()
                        $result = $buffer.Trim().Trim('"').Trim("'")
                        if ([string]::IsNullOrWhiteSpace($result) -or $result -ieq 'DEFAULT') {
                            return $defaultDir
                        }
                        return $result
                    }
                    if ($key.Key -eq [ConsoleKey]::Backspace) {
                        if ($buffer.Length -gt 0) { $buffer = $buffer.Substring(0, $buffer.Length - 1) }
                        $completionMatches = @(); $cycleIndex = -1; $lastCompletion = $null
                    }
                    elseif ($key.Key -eq [ConsoleKey]::Escape) {
                        $buffer = ''; $completionMatches = @(); $cycleIndex = -1; $lastCompletion = $null
                    }
                    elseif ($key.Key -eq [ConsoleKey]::Tab) {
                        if ($completionMatches.Count -eq 0 -or $buffer -ne $lastCompletion) {
                            $candidate = $buffer.Trim().Trim('"').Trim("'")
                            $trimmedCandidate = $candidate.TrimEnd([char[]]@([char]92, [char]47))
                            $completionMatches = @()
                            $cycleIndex = -1

                            if (($candidate.EndsWith('\') -or $candidate.EndsWith('/')) -and
                                (Test-Path -LiteralPath $trimmedCandidate -PathType Container)) {
                                $completionMatches = @($trimmedCandidate.TrimEnd([char]92) + '\')
                            }
                            else {
                                $parent = [IO.Path]::GetDirectoryName($trimmedCandidate)
                                $prefix = [IO.Path]::GetFileName($trimmedCandidate)
                                if ([string]::IsNullOrWhiteSpace($parent)) { $parent = (Get-Location).Path }
                                if ($parent -match '^[A-Za-z]:$') { $parent += '\' }
                                try {
                                    $completionMatches = @(Get-ChildItem -LiteralPath $parent -Directory -Force -ErrorAction Stop |
                                        Where-Object { $_.Name.StartsWith($prefix, [StringComparison]::OrdinalIgnoreCase) } |
                                        Sort-Object Name |
                                        ForEach-Object { $_.FullName.TrimEnd([char]92) + '\' })
                                }
                                catch { $completionMatches = @() }
                            }
                        }
                        if ($completionMatches.Count -gt 0) {
                            $cycleIndex = ($cycleIndex + 1) % $completionMatches.Count
                            $buffer = [string]$completionMatches[$cycleIndex]
                            $lastCompletion = $buffer
                        }
                        else {
                            try { [Console]::Beep(750, 90) } catch {}
                        }
                    }
                    elseif (-not [char]::IsControl($key.KeyChar)) {
                        $buffer += $key.KeyChar
                        $completionMatches = @(); $cycleIndex = -1; $lastCompletion = $null
                    }
                    $rendered = $promptText + $buffer
                    [Console]::Write("`r" + $rendered + (' ' * [Math]::Max(0, $renderedLength - $rendered.Length)))
                    $renderedLength = $rendered.Length
                }
            }
            return Microsoft.PowerShell.Utility\Read-Host @PSBoundParameters
        }

        $choice = Read-Host "Existing AjAlgoHomes installation directory [Enter or DEFAULT = $defaultDir]"
        return $choice
    }

    function Show-MainMenu {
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

    function Invoke-PythonDeployment {
        param([string]$Mode, [string]$DeployDir)
        $pythonScript = "$DeployDir\Deployment_Kit_v1.1\Run-AJ-Production-Win-Deploy.py"

        if (-not (Test-Path $pythonScript)) {
            Write-Host "Downloading deployment kit..."
            $tempDir = "$DeployDir\aj-temp"
            if (Test-Path $tempDir) { Remove-Item -Recurse -Force $tempDir }
            git clone $RepoUrl $tempDir 2>$null
            Move-Item -Force "$tempDir\Deployment_Kit_v1.1" "$DeployDir\Deployment_Kit_v1.1"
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

    function Invoke-Diagnostics {
        param([string]$DeployDir)
        $pythonScript = "$DeployDir\Deployment_Kit_v1.1\Run-AJ-Production-Win-Deploy.py"

        if (-not (Test-Path $pythonScript)) {
            Write-Host "Downloading deployment kit..."
            $tempDir = "$DeployDir\aj-temp"
            if (Test-Path $tempDir) { Remove-Item -Recurse -Force $tempDir }
            git clone $RepoUrl $tempDir 2>$null
            Move-Item -Force "$tempDir\Deployment_Kit_v1.1" "$DeployDir\Deployment_Kit_v1.1"
            Remove-Item -Recurse -Force $tempDir 2>$null
        }

        Write-AJStep "Running diagnostics..."
        & python $pythonScript --mode 4
    }

    # ===== MAIN FLOW =====
    Write-Host ''
    Write-Host 'AJ INSTITUTIONAL DEPLOYMENT - KIT 1.1'
    Write-Host ''

    # Step 1: Check/Install PowerShell 7
    Write-AJStep "Detecting Windows version, architecture, and installed PowerShell 7 runtime..."
    $pwshInfo = Find-PowerShell7
    if ($pwshInfo) {
        Write-Host "WINDOWS OS: Windows 10/11 | architecture $env:PROCESSOR_ARCHITECTURE"
        Write-AJOk "FOUND $($pwshInfo.Path) VERSION $($pwshInfo.Version)"
    } else {
        Write-Host "PowerShell 7.6 LTS is missing or below the supported minimum."
        $install = Read-Host "Download and install PowerShell 7.6 LTS now? [Y/n]"
        if ($install -eq '' -or $install -like 'y*') {
            if (-not (Install-PowerShell7)) {
                Write-Host "[ERROR] PowerShell installation failed." -ForegroundColor Red
                return
            }
            $pwshInfo = Find-PowerShell7
            if (-not $pwshInfo) {
                Write-Host "[ERROR] PowerShell installed but not found." -ForegroundColor Red
                return
            }
            Write-AJOk "VERIFIED $($pwshInfo.Path) VERSION $($pwshInfo.Version)"
        } else {
            Write-Host "PowerShell 7.6.6+ is required. Exiting."
            return
        }
    }

    # Step 2: Get deployment directory
    $deployDir = Get-DeploymentDirectory
    Write-AJOk "Selected deployment directory: $deployDir"

    # Step 3: Main menu loop
    while ($true) {
        $choice = Show-MainMenu
        switch ($choice) {
            '1' { Invoke-PythonDeployment '1' $deployDir }
            '2' { Invoke-PythonDeployment '2' $deployDir }
            '3' { Invoke-PythonDeployment '3' $deployDir }
            '4' { Invoke-Diagnostics $deployDir }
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