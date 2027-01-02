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

        # Tab completion for directory paths - only when not piped
        if (-not [Console]::IsInputRedirected) {
            function global:Read-Host {
                [CmdletBinding()]
                param(
                    [Parameter(Position=0)][string]$Prompt,
                    [switch]$AsSecureString
                )
                if ($Prompt -match '(?i)installation directory' -and -not $AsSecureString) {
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
        }

        $prompt = "Existing AjAlgoHomes installation directory [Enter or DEFAULT = $defaultDir]: "
        # When running via irm | iex, stdin is redirected and Read-Host returns null/empty
        # Use default directory in non-interactive mode
        if ([Console]::IsInputRedirected) {
            Write-Host "Non-interactive mode detected, using default directory: $defaultDir"
            return $defaultDir
        }
        $choice = Read-Host $prompt
        if ($null -eq $choice -or $choice -eq '') {
            return $defaultDir
        }
        return $choice.Trim()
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
        $prompt = 'Select an option [1/2/3/4/5]'
        $choice = $null

        # Check for pre-selected mode via environment variable (for automation)
        if ($env:AJ_DEPLOY_MODE) {
            Write-Host "Pre-selected mode: $($env:AJ_DEPLOY_MODE)"
            return $env:AJ_DEPLOY_MODE.Trim()
        }

        if ([Console]::IsInputRedirected) {
            # When piped, use Read-Host
            $choice = Read-Host $prompt
        } else {
            Write-Host -NoNewline ($prompt + ': ')
            $choice = [Console]::ReadLine()
        }
        if ($null -eq $choice -or $choice -eq '') {
            # Default to local deployment (option 2) in non-interactive mode
            if ([Console]::IsInputRedirected) {
                Write-Host "Non-interactive mode, defaulting to option 2 (Local Deployment)"
                return '2'
            }
            $choice = ''
        }
        return $choice.Trim()
    }

    function Get-UV {
        param([string]$Root)
        $uvDir = Join-Path $Root '.ajalgohomes-tools\uv-bin'
        New-Item -ItemType Directory -Force -Path $uvDir | Out-Null
        $uv = Join-Path $uvDir 'uv.exe'

        # Check if existing deployment-local uv is verified
        if (Test-Path -LiteralPath $uv -PathType Leaf) {
            $localUvVersion = (& $uv --version 2>$null | Out-String).Trim()
            if ($LASTEXITCODE -eq 0 -and $localUvVersion -match '^uv\s+(.+)$') {
                $localTag = $Matches[1].Trim()
                # Check official latest
                $headers = @{
                    'User-Agent' = 'AJ-Institutional-Deployment-Kit'
                    'Accept' = 'application/vnd.github+json'
                }
                try {
                    $rel = Invoke-RestMethod -Headers $headers -Uri 'https://api.github.com/repos/astral-sh/uv/releases/latest' -TimeoutSec 30
                    $tag = ([string]$rel.tag_name).TrimStart('v')
                    if ($localTag -eq $tag) {
                        Write-AJOk "UV $localTag is current and verified: $uv"
                        return $uv
                    }
                    Write-AJNote "UV update available: $localTag -> $tag"
                } catch {
                    Write-AJNote "Could not check UV updates, using existing: $localTag"
                    return $uv
                }
            }
        }

        # Install/Update UV
        Write-AJStep "Installing/updating uv..."
        $headers = @{
            'User-Agent' = 'AJ-Institutional-Deployment-Kit'
            'Accept' = 'application/vnd.github+json'
        }
        $rel = Invoke-RestMethod -Headers $headers -Uri 'https://api.github.com/repos/astral-sh/uv/releases/latest'
        $tag = ([string]$rel.tag_name).TrimStart('v')
        $name = 'uv-x86_64-pc-windows-msvc.zip'
        $assetInfo = $rel.assets | Where-Object { $_.name -eq $name } | Select-Object -First 1
        if (-not $assetInfo) {
            throw "The official uv Windows x64 release asset '$name' was not found."
        }
        $url = "https://releases.astral.sh/github/uv/releases/download/$tag/$name"
        $expected = ([string]$assetInfo.digest).Trim().ToLowerInvariant()
        if ($expected.StartsWith('sha256:')) { $expected = $expected.Substring(7) }

        # Download checksum from official sources (GitHub API digest is often unavailable)
        $checksumUrls = @(
            "$url.sha256",
            "https://github.com/astral-sh/uv/releases/download/$tag/$name.sha256",
            "https://github.com/astral-sh/uv/releases/download/$tag/SHA256SUMS"
        )
        foreach ($checksumUrl in $checksumUrls) {
            try {
                $response = Invoke-WebRequest -Uri $checksumUrl -UseBasicParsing -TimeoutSec 30 -UserAgent 'AJ-Institutional-Deployment-Kit'
                if ($response.StatusCode -eq 200) {
                    $body = $response.Content.Trim()
                    # Try to extract 64-char hex SHA256
                    if ($body -match '([0-9a-f]{64})') {
                        $expected = $Matches[1].ToLowerInvariant()
                        break
                    }
                }
            } catch {}
        }
        if ($expected -notmatch '^[0-9a-f]{64}$') { throw "uv SHA-256 unavailable from all sources." }

        $archive = Join-Path $uvDir 'uv.zip'
        $extract = Join-Path $uvDir 'uv-extract'
        $downloadUrls = @($url, "https://github.com/astral-sh/uv/releases/download/$tag/$name")
        $downloaded = $false

        foreach ($downloadUrl in $downloadUrls) {
            try {
                Invoke-WebRequest -UseBasicParsing -Uri $downloadUrl -OutFile $archive -TimeoutSec 240 -UserAgent 'AJ-Institutional-Deployment-Kit'
                if ((Get-Item -LiteralPath $archive).Length -gt 1024) {
                    $downloaded = $true
                    break
                }
                throw 'The downloaded uv ZIP is unexpectedly small.'
            } catch {
                Remove-Item -LiteralPath $archive -Force -ErrorAction SilentlyContinue
            }
        }
        if (-not $downloaded) { throw 'The uv ZIP could not be downloaded.' }

        $actual = (Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash.ToLowerInvariant()
        if ($actual -ne $expected) {
            Remove-Item -LiteralPath $archive -Force -ErrorAction SilentlyContinue
            throw 'The downloaded uv ZIP failed official SHA-256 verification.'
        }

        if (Test-Path -LiteralPath $extract) { Remove-Item -LiteralPath $extract -Recurse -Force }
        Expand-Archive -LiteralPath $archive -DestinationPath $extract -Force
        $found = Get-ChildItem -LiteralPath $extract -Filter uv.exe -File -Recurse | Select-Object -First 1
        if (-not $found) { throw 'uv.exe was not present inside the verified official ZIP.' }

        Copy-Item -LiteralPath $found.FullName -Destination $uv -Force
        Remove-Item $archive, $extract -Recurse -Force -ErrorAction SilentlyContinue
        $uvCheck = & $uv --version 2>&1
        if ($LASTEXITCODE -ne 0) { throw "uv.exe verification failed: $($uvCheck -join ' ')" }
        Write-AJOk "Installed uv $tag"
        return $uv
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

        # Setup uv before running Python
        $uv = Get-UV $DeployDir
        $env:AJ_UV_PATH = $uv
        $env:UV_INSTALL_DIR = Join-Path $DeployDir '.ajalgohomes-tools\uv-bin'
        $env:UV_CACHE_DIR = Join-Path $DeployDir '.ajalgohomes-bootstrap\uv-cache'
        $env:UV_PYTHON_INSTALL_DIR = Join-Path $DeployDir '.ajalgohomes-runtime\python-managed'
        $env:UV_PYTHON_BIN_DIR = Join-Path $DeployDir '.ajalgohomes-runtime\python-bin'
        $env:UV_PYTHON_INSTALL_BIN = '0'
        $env:UV_PYTHON_NO_REGISTRY = '1'
        $env:UV_PYTHON_PREFERENCE = 'only-managed'
        $env:UV_TOOL_DIR = Join-Path $DeployDir '.ajalgohomes-runtime\uv-tools'
        $env:UV_TOOL_BIN_DIR = Join-Path $DeployDir '.ajalgohomes-runtime\uv-tool-bin'
        $env:PIP_CACHE_DIR = Join-Path $DeployDir '.ajalgohomes-bootstrap\pip-cache'

        # Set deployment directory so Python doesn't ask again
        $env:AJ_SELECTED_DEPLOYMENT_DIR = $DeployDir
        $env:AJ_DEPLOY_TOOLS_DIR = Join-Path $DeployDir '.ajalgohomes-tools'
        $env:AJ_BOOTSTRAP_DIR = Join-Path $DeployDir '.ajalgohomes-bootstrap'
        $env:AJ_RUNTIME_DIR = Join-Path $DeployDir '.ajalgohomes-runtime'

        # Find python
        $python = 'python'
        $pythonCheck = & $python --version 2>&1
        if ($LASTEXITCODE -ne 0) {
            $python = 'python3'
            $pythonCheck = & $python --version 2>&1
            if ($LASTEXITCODE -ne 0) { throw 'Python not found in PATH' }
        }

        Write-AJStep "Starting Python deployment engine (Mode: $Mode)..."
        $process = Start-Process -FilePath $python -ArgumentList "$pythonScript --mode $Mode" -NoNewWindow -Wait -PassThru
        $exitCode = $process.ExitCode
        if ($exitCode -ne 0) {
            Write-Host "[ERROR] Python deployment failed with exit code $exitCode" -ForegroundColor Red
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
        $installPrompt = 'Download and install PowerShell 7.6 LTS now? [Y/n]: '
        if ([Console]::IsInputRedirected) {
            $install = Read-Host $installPrompt
        } else {
            Write-Host -NoNewline $installPrompt
            $install = [Console]::ReadLine()
        }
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

    # Step 3: Main menu
    $choice = Show-MainMenu
    $deploymentSucceeded = $false
    switch ($choice) {
        '1' {
            if (Invoke-PythonDeployment '1' $deployDir) {
                Write-Host ''; Write-Host '[SUCCESS] Audit completed!' -ForegroundColor Green
                $deploymentSucceeded = $true
            }
        }
        '2' {
            if (Invoke-PythonDeployment '2' $deployDir) {
                Write-Host ''; Write-Host '[SUCCESS] Local deployment completed!' -ForegroundColor Green
                $deploymentSucceeded = $true
            }
        }
        '3' {
            if (Invoke-PythonDeployment '3' $deployDir) {
                Write-Host ''; Write-Host '[SUCCESS] Hosted deployment completed!' -ForegroundColor Green
                $deploymentSucceeded = $true
            }
        }
        '4' { Invoke-Diagnostics $deployDir }
        '5' { Write-Host 'Exit selected.' }
        default { Write-Host "[ERROR] Invalid option: $choice. Please select 1-5." -ForegroundColor Red }
    }

    if ($deploymentSucceeded) {
        Write-Host ''
        Write-Host '[SUCCESS] AJ Institutional deployment completed!' -ForegroundColor Green
        Write-Host ''
        Write-Host 'Next steps:'
        Write-Host '  - Access the platform at https://localhost or your configured domain'
        Write-Host '  - Run the same command again to update: irm ... | iex'
    }
}  # End of script block