[CmdletBinding()]
param(
    [Parameter(ValueFromPipeline=$false)]
    [ValidateSet('Menu','Dependencies','Build','RestartProxy','RollbackProxy','InstallPython','Deploy','Promote')]
    [string]$Action = 'Menu',
    [string]$Source,
    [string]$LogFile,
    [string]$NetworkConfigPath,
    [string]$ProxyRoot = "C:\AI-Institutional",
    [int]$BackendPort = 3001,
    [int]$TimeoutSeconds = 330,
    [string]$PythonPath,
    [string]$PythonArgs = '',
    [string]$KitDir,
    [ValidateNotNullOrEmpty()]
    [ValidateSet('1','2','3')]
    [string]$Mode = '1',
    [string]$Config
)

$ErrorActionPreference = 'Stop'
$script:AJKitRoot = Split-Path -Parent $PSCommandPath
$script:AJExitCode = 1

function Register-AJPostExitCleanup {
    $root = $env:AJ_SELECTED_DEPLOYMENT_DIR

    if ([string]::IsNullOrWhiteSpace($root)) {
        $root = $env:AJALGOHOMES_ROOT
    }

    if ([string]::IsNullOrWhiteSpace($root)) {
        throw 'No deployment directory was selected by the controller. Cleanup was not attempted.'
    }

    $root = [IO.Path]::GetFullPath($root)

    if (-not (Test-Path -LiteralPath $root -PathType Container)) {
        throw "Selected deployment directory does not exist: $root"
    }

    $stateMarker = Join-Path $root '.ajalgohomes-install-state.json'
    $ownerMarker = Join-Path $root '.ajalgohomes-deployment-owner.json'

    if (-not (Test-Path -LiteralPath $stateMarker) -and
        -not (Test-Path -LiteralPath $ownerMarker)) {
        throw "AjAlgoHomes installation markers were not found in the selected directory: $root"
    }

    Write-Host ''
    Write-Host "[INFO] Cleaning temporary deployment files in: $root"

    $names = @(
        '.ajalgohomes-cli',
        '.ajalgohomes-cli-package',
        '.ajalgohomes-runtime',
        '.ajalgohomes-tools',
        'deployment-kit'
    )

    $failures = [System.Collections.Generic.List[string]]::new()

    foreach ($name in $names) {
        $path = Join-Path $root $name

        # Ensure each deletion target is a direct child of the selected root.
        $fullPath = [IO.Path]::GetFullPath($path)
        $parentPath = [IO.Path]::GetFullPath((Split-Path -Parent $fullPath))

        if (-not [string]::Equals(
            $parentPath.TrimEnd('\'),
            $root.TrimEnd('\'),
            [StringComparison]::OrdinalIgnoreCase
        )) {
            $failures.Add("Rejected unsafe cleanup path: $fullPath")
            Write-Host "[ERROR] Rejected unsafe path: $fullPath" -ForegroundColor Red
            continue
        }

        if (-not (Test-Path -LiteralPath $fullPath)) {
            Write-Host "[SKIP] Not present: $name"
            continue
        }

        try {
            Remove-Item -LiteralPath $fullPath -Recurse -Force -ErrorAction Stop
            Write-Host "[REMOVED] $name" -ForegroundColor Green
        }
        catch {
            $message = "$name : $($_.Exception.Message)"
            $failures.Add($message)
            Write-Host "[FAILED] $message" -ForegroundColor Red
        }
    }

    if ($failures.Count -gt 0) {
        throw ("Some deployment files could not be removed: " + ($failures -join '; '))
    }

    Write-Host '[PASS] Temporary deployment-file cleanup completed.' -ForegroundColor Green
}
function Invoke-AJMenu {
    $env:AJ_KIT_DIR = $script:AJKitRoot
    function global:Read-Host {
    [CmdletBinding()]
    param(
        [Parameter(Position=0)][string]$Prompt,
        [switch]$AsSecureString
    )
    if ($Prompt -match '(?i)Deployment directory' -and -not $AsSecureString -and -not [Console]::IsInputRedirected) {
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
                return $buffer.Trim().Trim('"').Trim("'")
            }
            if ($key.Key -eq [ConsoleKey]::Backspace) {
                if ($buffer.Length -gt 0) { $buffer = $buffer.Substring(0, $buffer.Length - 1) }
                $completionMatches = @(); $cycleIndex = -1; $lastCompletion = $null
            }
            elseif ($key.Key -eq [ConsoleKey]::Escape) {
                $buffer = ''; $completionMatches = @(); $cycleIndex = -1; $lastCompletion = $null
            }
            elseif ($key.Key -eq [ConsoleKey]::Tab) {
                if ($matches.Count -eq 0 -or $buffer -ne $lastCompletion) {
                    $candidate = $buffer.Trim().Trim('"').Trim("'")
                    $trimmedCandidate = $candidate.TrimEnd([char[]]@([char]92, [char]47))
                    $completionMatches = @()
                    $cycleIndex = -1

                    # If the user has already entered an existing directory with
                    # a trailing slash, keep that directory. Do not complete one
                    # of its child folders and silently change the install path.
                    if (($candidate.EndsWith('\') -or $candidate.EndsWith('/')) -and
                        (Test-Path -LiteralPath $trimmedCandidate -PathType Container)) {
                        $matches = @($trimmedCandidate.TrimEnd([char]92) + '\')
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
                if ($matches.Count -gt 0) {
                    $cycleIndex = ($cycleIndex + 1) % $matches.Count
                    $buffer = [string]$matches[$cycleIndex]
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

    function global:Invoke-RestMethod {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory=$true)][uri]$Uri,
        [hashtable]$Headers,
        [string]$Method = 'Get'
    )
    if ($Uri.AbsoluteUri.TrimEnd('/') -eq 'https://api.github.com/repos/astral-sh/uv/releases/latest') {
        $handler = [System.Net.Http.HttpClientHandler]::new()
        $handler.AllowAutoRedirect = $true
        $client = [System.Net.Http.HttpClient]::new($handler)
        try {
            $response = $client.GetAsync('https://github.com/astral-sh/uv/releases/latest').GetAwaiter().GetResult()
            $response.EnsureSuccessStatusCode()
            $finalUri = $response.RequestMessage.RequestUri.AbsoluteUri
            $tagMatch = [regex]::Match($finalUri, '/releases/tag/([^/?#]+)')
            if (-not $tagMatch.Success) { throw "Could not resolve the official uv release tag from $finalUri" }
            $tag = $tagMatch.Groups[1].Value
            return [pscustomobject]@{
                tag_name = $tag
                assets = @([pscustomobject]@{
                    name = 'uv-x86_64-pc-windows-msvc.zip'
                    digest = ''
                })
            }
        }
        finally {
            $client.Dispose()
            $handler.Dispose()
        }
    }
    return Microsoft.PowerShell.Utility\Invoke-RestMethod @PSBoundParameters
}

    $ErrorActionPreference='Stop'; $kit=$env:AJ_KIT_DIR; function Set-AJRuntimeEnvironment($root){$legacyPairs=@(@{Old='.aj-runtime';New='.ajalgohomes-runtime'},@{Old='.aj-tools';New='.ajalgohomes-tools'},@{Old='.aj-bootstrap';New='.ajalgohomes-bootstrap'},@{Old='.aj-backups';New='.ajalgohomes-backups'},@{Old='.aj-deployment-owner.json';New='.ajalgohomes-deployment-owner.json'},@{Old='.aj-install-state.json';New='.ajalgohomes-install-state.json'},@{Old='.aj-shared-proxy-install.json';New='.ajalgohomes-shared-proxy-install.json'});foreach($pair in $legacyPairs){$oldPath=Join-Path $root $pair.Old;$newPath=Join-Path $root $pair.New;if((Test-Path -LiteralPath $oldPath) -and -not (Test-Path -LiteralPath $newPath)){Move-Item -LiteralPath $oldPath -Destination $newPath -ErrorAction Stop}};$boot=Join-Path $root '.ajalgohomes-bootstrap';$tools=Join-Path $root '.ajalgohomes-tools';$runtime=Join-Path $root '.ajalgohomes-runtime';$env:AJ_SELECTED_DEPLOYMENT_DIR=$root;$env:AJ_BOOTSTRAP_DIR=$boot;$env:AJ_DEPLOY_TOOLS_DIR=$tools;$env:AJ_RUNTIME_DIR=$runtime;$env:UV_INSTALL_DIR=Join-Path $tools 'uv-bin';$env:UV_CACHE_DIR=Join-Path $boot 'uv-cache';$env:UV_PYTHON_INSTALL_DIR=Join-Path $runtime 'python-managed';$env:UV_PYTHON_BIN_DIR=Join-Path $runtime 'python-bin';$env:UV_PYTHON_INSTALL_BIN='0';$env:UV_PYTHON_NO_REGISTRY='1';$env:UV_PYTHON_PREFERENCE='only-managed';$env:UV_TOOL_DIR=Join-Path $runtime 'uv-tools';$env:UV_TOOL_BIN_DIR=Join-Path $runtime 'uv-tool-bin';$env:PIP_CACHE_DIR=Join-Path $boot 'pip-cache';$env:npm_config_cache=Join-Path $boot 'npm-cache';$env:npm_config_update_notifier='false';$paths=@((Join-Path $tools 'uv-bin'),(Join-Path $runtime 'python-env\Scripts'));$node=Get-ChildItem -LiteralPath (Join-Path $runtime 'nodejs') -Directory -ErrorAction SilentlyContinue | Where-Object {$_.Name -like 'node-v24.*-win-x64'} | Sort-Object Name -Descending | ForEach-Object { Join-Path $_.FullName 'node.exe' } | Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1;if($node){$env:NODE_HOME=Split-Path $node -Parent;$env:AJ_NODE_HOME=$env:NODE_HOME;$paths=@($env:NODE_HOME)+$paths};$env:PATH=($paths -join ';')+';'+$env:PATH}; ; function Get-AJUV($root) {
    $uvDir = Join-Path $root '.ajalgohomes-tools\uv-bin'
    New-Item -ItemType Directory -Force -Path $uvDir | Out-Null
    $uv = Join-Path $uvDir 'uv.exe'

    # Resolve the official latest stable release on every deployment run.
    # The verified deployment-local copy is pinned for both PowerShell and Python.
    $headers = @{
        'User-Agent' = 'AJ-Institutional-Deployment-Kit'
        'Accept' = 'application/vnd.github+json'
    }
    $rel = Invoke-RestMethod -Headers $headers -Uri 'https://api.github.com/repos/astral-sh/uv/releases/latest'
    $tag = ([string]$rel.tag_name).TrimStart('v')
    if ([string]::IsNullOrWhiteSpace($tag)) {
        throw 'The official uv release tag could not be resolved.'
    }    if (Test-Path -LiteralPath $uv -PathType Leaf) {
        $localUvVersion = (& $uv --version 2>$null | Out-String).Trim()
        if ($LASTEXITCODE -eq 0 -and $localUvVersion -match '^uv\s+(.+)$') {
            $localTag = $Matches[1].Trim()
            if ($localTag -eq $tag) {
                Write-Host ("[OK] UV {0} is current and verified: {1}" -f $tag,$uv) -ForegroundColor Green
                return $uv
            }
            Write-Host ("[UPDATE] UV {0} -> {1}" -f $localTag,$tag) -ForegroundColor Cyan
        }
        else {
            Write-Host '[REPAIR] Existing deployment UV failed verification; replacing it.' -ForegroundColor Yellow
        }
    }
    else {
        Write-Host ("[INSTALL] Installing UV {0}..." -f $tag) -ForegroundColor Cyan
    }
    Write-Host ("Downloading and verifying uv {0}..." -f $tag) -ForegroundColor Cyan
    $name = 'uv-x86_64-pc-windows-msvc.zip'
    $assetInfo = $rel.assets | Where-Object { $_.name -eq $name } | Select-Object -First 1
    if (-not $assetInfo) {
        throw "The official uv Windows x64 release asset '$name' was not found."
    }

    $url = "https://releases.astral.sh/github/uv/releases/download/$tag/$name"
    $expected = ([string]$assetInfo.digest).Trim().ToLowerInvariant()
    if ($expected.StartsWith('sha256:')) {
        $expected = $expected.Substring(7)
    }

    # GitHub's release API may be rate-limited. The menu launcher can resolve
    # the latest tag without the API, in which case the digest is obtained
    # directly from Astral's published checksum sidecar.
    $httpErrors = [System.Collections.Generic.List[string]]::new()
    $httpHandler = [System.Net.Http.HttpClientHandler]::new()
    $httpHandler.AllowAutoRedirect = $true
    $httpClient = [System.Net.Http.HttpClient]::new($httpHandler)
    $httpClient.Timeout = [TimeSpan]::FromSeconds(60)
    $httpClient.DefaultRequestHeaders.UserAgent.ParseAdd('AJ-Institutional-Deployment-Kit')

    try {
        if ($expected -notmatch '^[0-9a-f]{64}$') {
            $checksumUrls = @(
                "$url.sha256",
                "https://github.com/astral-sh/uv/releases/download/$tag/$name.sha256"
            )

            foreach ($checksumUrl in $checksumUrls) {
                try {
                    $response = $httpClient.GetAsync($checksumUrl).GetAwaiter().GetResult()
                    if (-not $response.IsSuccessStatusCode) {
                        throw "HTTP $([int]$response.StatusCode) $($response.ReasonPhrase)"
                    }
                    $body = $response.Content.ReadAsStringAsync().GetAwaiter().GetResult()
                    $response.Dispose()

                    $hashMatch = [regex]::Match(
                        [string]$body,
                        '(?i)(?<![0-9a-f])[0-9a-f]{64}(?![0-9a-f])'
                    )
                    if ($hashMatch.Success) {
                        $expected = $hashMatch.Value.ToLowerInvariant()
                        break
                    }
                    throw 'The checksum sidecar response did not contain a 64-character SHA-256 value.'
                }
                catch {
                    $httpErrors.Add("$checksumUrl : $($_.Exception.Message)")
                }
            }
        }

        if ($expected -notmatch '^[0-9a-f]{64}$') {
            $manifestUrls = @(
                "https://releases.astral.sh/github/uv/releases/download/$tag/sha256.sum",
                "https://github.com/astral-sh/uv/releases/download/$tag/sha256.sum"
            )

            foreach ($manifestUrl in $manifestUrls) {
                try {
                    $response = $httpClient.GetAsync($manifestUrl).GetAwaiter().GetResult()
                    if (-not $response.IsSuccessStatusCode) {
                        throw "HTTP $([int]$response.StatusCode) $($response.ReasonPhrase)"
                    }
                    $manifest = $response.Content.ReadAsStringAsync().GetAwaiter().GetResult()
                    $response.Dispose()

                    foreach ($line in ($manifest -split '\r?\n')) {
                        if ($line -match [regex]::Escape($name)) {
                            $hashMatch = [regex]::Match(
                                $line,
                                '(?i)(?<![0-9a-f])[0-9a-f]{64}(?![0-9a-f])'
                            )
                            if ($hashMatch.Success) {
                                $expected = $hashMatch.Value.ToLowerInvariant()
                                break
                            }
                        }
                    }
                    if ($expected -match '^[0-9a-f]{64}$') {
                        break
                    }
                    throw "The checksum manifest did not contain an entry for $name."
                }
                catch {
                    $httpErrors.Add("$manifestUrl : $($_.Exception.Message)")
                }
            }
        }
    }
    finally {
        $httpClient.Dispose()
        $httpHandler.Dispose()
    }

    if ($expected -notmatch '^[0-9a-f]{64}$') {
        $details = if ($httpErrors.Count -gt 0) {
            ($httpErrors -join ' | ')
        } else {
            'No checksum was returned by the release metadata.'
        }
        throw "uv SHA-256 unavailable. Official checksum requests failed: $details"
    }

    $archive = Join-Path $env:AJ_BOOTSTRAP_DIR $name
    $extract = Join-Path $env:AJ_BOOTSTRAP_DIR 'uv-extract'
    $downloadUrls = @(
        $url,
        "https://github.com/astral-sh/uv/releases/download/$tag/$name"
    )
    $downloaded = $false

    foreach ($downloadUrl in $downloadUrls) {
        try {
            Invoke-WebRequest -UseBasicParsing -Uri $downloadUrl -OutFile $archive -TimeoutSec 240 -UserAgent 'AJ-Institutional-Deployment-Kit'
            if ((Get-Item -LiteralPath $archive).Length -gt 1024) {
                $downloaded = $true
                break
            }
            throw 'The downloaded uv ZIP is unexpectedly small.'
        }
        catch {
            Remove-Item -LiteralPath $archive -Force -ErrorAction SilentlyContinue
        }
    }

    if (-not $downloaded) {
        throw 'The uv ZIP could not be downloaded from the official Astral or GitHub release host.'
    }

    $actual = (Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash.ToLowerInvariant()
    if ($actual -ne $expected) {
        Remove-Item -LiteralPath $archive -Force -ErrorAction SilentlyContinue
        throw 'The downloaded uv ZIP failed official SHA-256 verification. The archive was discarded.'
    }

    if (Test-Path -LiteralPath $extract) {
        Remove-Item -LiteralPath $extract -Recurse -Force
    }
    Expand-Archive -LiteralPath $archive -DestinationPath $extract -Force
    $found = Get-ChildItem -LiteralPath $extract -Filter uv.exe -File -Recurse | Select-Object -First 1
    if (-not $found) {
        throw 'uv.exe was not present inside the verified official ZIP.'
    }

    Copy-Item -LiteralPath $found.FullName -Destination $uv -Force
    Remove-Item $archive, $extract -Recurse -Force -ErrorAction SilentlyContinue
    $uvCheck = & $uv --version 2>&1
    if ($LASTEXITCODE -ne 0) {
        throw "uv.exe verification failed: $($uvCheck -join ' ')"
    }
    Write-Host ("Downloading and verifying and Installed uv {0}.." -f $tag)
    return $uv
}; function Install-AJPython($root) {
    Set-AJRuntimeEnvironment $root
    $uv = Get-AJUV $root
    $uvCheck = & $uv --version 2>&1
    if ($LASTEXITCODE -ne 0 -or $uvCheck -notmatch '^uv\s+\d') {
        throw "The selected UV executable failed verification: $uv"
    }
    $uv = (Resolve-Path -LiteralPath $uv).Path
    $env:AJ_UV_PATH = $uv

    $store = $env:UV_PYTHON_INSTALL_DIR
    $venv = Join-Path $root '.ajalgohomes-runtime\python-env'
    $python = Join-Path $venv 'Scripts\python.exe'
    New-Item -ItemType Directory -Force -Path $store | Out-Null

    $candidates = [System.Collections.Generic.List[string]]::new()
    $seen = [System.Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
    $addCandidate = {
        param([string]$Candidate)
        if (-not [string]::IsNullOrWhiteSpace($Candidate)) {
            $value = $Candidate.Trim().Trim('"')
            if ((Test-Path -LiteralPath $value -PathType Leaf) -and $seen.Add($value)) {
                $candidates.Add($value)
            }
        }
    }

    # Existing deployment-local environment first, then UV-managed Python.
    & $addCandidate $python
    $managedStore = Join-Path $root '.ajalgohomes-runtime\python-managed'
    if (Test-Path -LiteralPath $managedStore -PathType Container) {
        Get-ChildItem -LiteralPath $managedStore -Filter python.exe -File -Recurse -ErrorAction SilentlyContinue |
            ForEach-Object { & $addCandidate $_.FullName }
    }

    # Python Launcher is the authoritative inventory of normal Windows Python
    # installations, including versions not currently first on PATH.
    $pyLauncher = Get-Command py.exe,py -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($pyLauncher -and $pyLauncher.Source) {
        $launcherOutput = & $pyLauncher.Source -0p 2>$null
        foreach ($line in $launcherOutput) {
            $match = [regex]::Match([string]$line, '(?i)([A-Z]:\\.*?python(?:w)?\.exe)\s*$')
            if ($match.Success) { & $addCandidate $match.Groups[1].Value }
        }
    }

    # Finally inspect PATH, without trusting the Windows Store execution alias.
    foreach ($commandName in @('python.exe','python')) {
        $commands = Get-Command $commandName -All -ErrorAction SilentlyContinue
        foreach ($command in $commands) {
            if ($command.Source -and $command.Source -notmatch '\\WindowsApps\\') {
                & $addCandidate $command.Source
            }
        }
    }

    $compatible = [System.Collections.Generic.List[object]]::new()
    foreach ($candidate in $candidates) {
        try {
            $probe = & $candidate -c 'import sys,struct;print("%d.%d.%d|%d|%s" % (*sys.version_info[:3],struct.calcsize("P")*8,sys.executable))' 2>$null
            if ($LASTEXITCODE -ne 0 -or -not $probe) { continue }
            $parts = ([string]($probe | Select-Object -Last 1)).Trim().Split('|')
            if ($parts.Count -ne 3) { continue }
            $version = [version]$parts[0]
            if ($version.Major -eq 3 -and $version -ge [version]'3.10.0' -and $parts[1] -eq '64') {
                $compatible.Add([pscustomobject]@{ Version=$version; Path=$parts[2] })
            }
        }
        catch { continue }
    }

    $selected = $compatible | Sort-Object Version -Descending | Select-Object -First 1
    $base = $null
    $baseVersion = $null
    if ($selected) {
        Write-Host ("[CHECK] Detected compatible Python {0}: {1}" -f $selected.Version,$selected.Path) -ForegroundColor Cyan
    }

    # UV resolves and installs the latest stable Python 3.x into the AJ-managed store.
    # The environment variables configured by Set-AJRuntimeEnvironment keep discovery deterministic.
    Write-Host '[CHECK] Checking and provisioning the latest stable Python 3.x...' -ForegroundColor Cyan
    $oldNoRegistry = $env:UV_PYTHON_NO_REGISTRY
    $oldPreference = $env:UV_PYTHON_PREFERENCE
    try {
        $env:UV_PYTHON_NO_REGISTRY = '1'
        $env:UV_PYTHON_PREFERENCE = 'only-managed'
        $installOutput = & $uv python install 3 --install-dir $store --no-bin 2>&1
        if ($LASTEXITCODE -ne 0) {
            throw ('UV Python installation/update failed: ' + ($installOutput -join ' '))
        }

        $found = & $uv python find 3 2>&1
        if ($LASTEXITCODE -ne 0 -or -not $found) {
            throw ('UV could not locate the managed Python 3.x interpreter: ' + ($found -join ' '))
        }
        $candidate = ([string]($found | Select-Object -Last 1)).Trim().Trim('"')
        if (-not (Test-Path -LiteralPath $candidate -PathType Leaf)) {
            throw "UV returned a Python path that does not exist: $candidate"
        }
        $storeFull = [IO.Path]::GetFullPath($store).TrimEnd('\') + '\'
        $candidateFull = [IO.Path]::GetFullPath($candidate)
        if (-not $candidateFull.StartsWith($storeFull,[StringComparison]::OrdinalIgnoreCase)) {
            throw "UV did not select Python from the AJ-managed store. Selected: $candidateFull"
        }
        $probe = & $candidate -c 'import sys,struct;print("%d.%d.%d|%d|%s" % (*sys.version_info[:3],struct.calcsize("P")*8,sys.executable))' 2>&1
        if ($LASTEXITCODE -ne 0 -or -not $probe) {
            throw ('Managed Python failed its execution test: ' + ($probe -join ' '))
        }
        $parts = ([string]($probe | Select-Object -Last 1)).Trim().Split('|')
        if ($parts.Count -ne 3) { throw "Unexpected Python verification response: $($parts -join '|')" }
        $version = [version]$parts[0]
        if ($version.Major -ne 3 -or $version -lt [version]'3.10.0' -or $parts[1] -ne '64') {
            throw "UV selected an unsupported Python interpreter: $($parts -join '|')"
        }
        $base = $candidateFull
        $baseVersion = [string]$version
        if ($selected -and $version -gt $selected.Version) {
            Write-Host ("[UPDATE] Python {0} -> {1}" -f $selected.Version,$baseVersion) -ForegroundColor Cyan
        }
        elseif ($selected -and $version -eq $selected.Version) {
            Write-Host ("[OK] Python {0} is current and verified." -f $baseVersion) -ForegroundColor Green
        }
        else {
            Write-Host ("[PASS] Python {0} installed and verified." -f $baseVersion) -ForegroundColor Green
        }
        Write-Host ("[PASS] Python executable: {0}" -f $base) -ForegroundColor Green
    }
    catch {
        if ($selected) {
            # Fall back only to an interpreter already probed as compatible above.
            $base = [string]$selected.Path
            $baseVersion = [string]$selected.Version
            Write-Host ("[WARNING] Managed Python update failed; using verified compatible Python {0}: {1}. Detail: {2}" -f $baseVersion,$base,$_.Exception.Message) -ForegroundColor Yellow
        }
        else {
            throw
        }
    }
    finally {
        if ($null -ne $oldNoRegistry) { $env:UV_PYTHON_NO_REGISTRY = $oldNoRegistry }
        else { Remove-Item Env:UV_PYTHON_NO_REGISTRY -ErrorAction SilentlyContinue }
        if ($null -ne $oldPreference) { $env:UV_PYTHON_PREFERENCE = $oldPreference }
        else { Remove-Item Env:UV_PYTHON_PREFERENCE -ErrorAction SilentlyContinue }
    }
    if (-not (Test-Path -LiteralPath $base -PathType Leaf)) { throw "Selected Python interpreter does not exist: $base" }
    $currentVersion = $null
    if (Test-Path -LiteralPath $python -PathType Leaf) {
        $currentVersion = & $python -c 'import sys;print(chr(46).join(map(str,sys.version_info[:3])))' 2>$null
        if ($LASTEXITCODE -ne 0) { $currentVersion = $null }
    }
    if ($currentVersion -ne $baseVersion) {
        if (Test-Path -LiteralPath $venv) { Remove-Item $venv -Recurse -Force }
        Write-Host ("Creating the deployment-local Python {0} environment with pip..." -f $baseVersion) -ForegroundColor Cyan
        $null = & $uv venv --seed --python $base $venv 2>&1
        if ($LASTEXITCODE -ne 0 -or !(Test-Path -LiteralPath $python)) { throw 'Could not create the deployment-local pip-enabled Python environment.' }
    }

    $pipVersion = & $python -m pip --version 2>&1
    if ($LASTEXITCODE -ne 0) {
        Write-Host 'Pip is missing from the selected environment. Repairing pip only...' -ForegroundColor Yellow
        $null = & $uv pip install --python $python pip 2>&1
        if ($LASTEXITCODE -ne 0) { throw 'pip repair failed in the deployment-local Python environment.' }
        $pipVersion = & $python -m pip --version 2>&1
    }
    if ($LASTEXITCODE -ne 0) { throw 'pip verification failed in the deployment-local Python environment.' }
    Write-Host ('[PASS] Reusing verified pip: ' + ($pipVersion -join ' ')) -ForegroundColor Green
    $actualVersion = & $python -c 'import sys;print(chr(46).join(map(str,sys.version_info[:3])))'
    if ($LASTEXITCODE -ne 0) { throw 'Python verification failed in the deployment-local Python environment.' }
    Write-Host ("[PASS] Deployment Python {0} verified: {1}" -f $actualVersion,$python) -ForegroundColor Green

    Set-AJRuntimeEnvironment $root
    $env:AJ_UV_PATH = $uv
    return $python
}
    function Read-AJPathInput([string]$Prompt) {
        # Minimal single-line path editor: Tab completes directories and repeated
        # Tab cycles matches. This is used only for path prompts in the controller.
        $buffer = ''
        $completionMatches = @()
        $matchIndex = -1
        $lastBuffer = $null
        [Console]::Write($Prompt)
        while ($true) {
            $key = [Console]::ReadKey($true)
            if ($key.Key -eq [ConsoleKey]::Enter) { [Console]::WriteLine(); return $buffer.Trim() }
            if ($key.Key -eq [ConsoleKey]::Backspace) {
                if ($buffer.Length -gt 0) { $buffer = $buffer.Substring(0, $buffer.Length - 1) }
                $completionMatches = @(); $lastBuffer = $null
            }
            elseif ($key.Key -eq [ConsoleKey]::Tab) {
                if (!$completionMatches.Count -or $buffer -ne $lastBuffer) {
                    $raw = $buffer.Trim().Trim('"').Trim("'")
                    $expanded = [Environment]::ExpandEnvironmentVariables($raw)
                    $parent = [IO.Path]::GetDirectoryName($expanded)
                    $prefix = [IO.Path]::GetFileName($expanded)
                    if ([string]::IsNullOrWhiteSpace($parent)) { $parent = (Get-Location).Path }
                    elseif ($expanded -match '^[A-Za-z]:\\?$') { $parent = $expanded; $prefix = '' }
                    try { $completionMatches = @(Get-ChildItem -LiteralPath $parent -Directory -Force -ErrorAction Stop | Where-Object { $_.Name.StartsWith($prefix, [StringComparison]::OrdinalIgnoreCase) } | Sort-Object Name | ForEach-Object { $_.FullName + '\' }) }
                    catch { $completionMatches = @() }
                    $matchIndex = -1
                }
                if ($completionMatches.Count) { $matchIndex = ($matchIndex + 1) % $completionMatches.Count; $buffer = $completionMatches[$matchIndex]; $lastBuffer = $buffer }
            }
            elseif (-not [char]::IsControl($key.KeyChar)) {
                $buffer += $key.KeyChar
                $completionMatches = @(); $lastBuffer = $null
            }
            [Console]::Write("`r" + $Prompt + $buffer + ' ' * 8)
            [Console]::Write("`r" + $Prompt + $buffer)
        }
    }

    while ($true) {
        Write-Host ''
        Write-Host '====================================================' -ForegroundColor Cyan
        Write-Host '  1. Audit AjAlgoHomes'
        Write-Host '  2. Deploy AjAlgoHomes (Locally)'
        Write-Host '  3. Deploy AjAlgoHomes (Hosted Server)'
        Write-Host '  4. Diagnostics of Server'
        Write-Host '  5. Exit'
        Write-Host '===================================================='
        $choice = (Read-Host 'Select an option [1/2/3/4/5]').Trim()
        if ($choice -eq '5') {
            Write-Host 'Exit selected.'
            try {
                Register-AJPostExitCleanup
            } catch {
                Write-Host ('[WARNING] Cleanup could not be scheduled: ' + $_.Exception.Message) -ForegroundColor Yellow
            }
            exit 0
        }
        if ($choice -notin @('1','2','3','4')) {
            Write-Host 'Invalid selection. Enter one number from 1 to 5.' -ForegroundColor Yellow
            continue
        }

        if ($choice -eq '1') {
            $root = Read-AJPathInput 'Existing AjAlgoHomes project directory [Enter or DEFAULT = C:\AjAlgoHomes]: '
            if ([string]::IsNullOrWhiteSpace($root) -or $root -eq 'DEFAULT') { $root = 'C:\AjAlgoHomes' }
            $auditProject = [IO.Path]::GetFullPath($root.Trim().Trim('"'))
            $env:AJ_AUDIT_PROJECT_DIR = $auditProject
            # Audit is read-only against the project. Keep the Python/UV bootstrap
            # and generated reports in the kit's own audit workspace, never inside
            # the project being inspected.
            $root = Join-Path $kit '.ajalgohomes-audit-runtime'
        }
        elseif ($choice -eq '4') {
            $root = Read-AJPathInput 'Existing AjAlgoHomes installation directory [Enter or DEFAULT = C:\AjAlgoHomes]: '
            if ([string]::IsNullOrWhiteSpace($root) -or $root -eq 'DEFAULT') { $root = 'C:\AjAlgoHomes' }
            $root = [IO.Path]::GetFullPath($root.Trim().Trim('"'))
            if (-not (Test-Path -LiteralPath (Join-Path $root 'ajalgohomes.js') -PathType Leaf)) {
                Write-Host "No AjAlgoHomes installation was found at $root. Diagnostics were not started." -ForegroundColor Yellow
                continue
            }
        }
        else {
            $prompt = if ($choice -eq '2') {
                'Deployment directory [Enter or DEFAULT = C:\AjAlgoHomes]'
            } else {
                'Local staging directory for hosted deployment [Enter or DEFAULT = C:\AjAlgoHomes]'
            }
            $root = Read-AJPathInput ($prompt + ": ")
            if ([string]::IsNullOrWhiteSpace($root) -or $root -eq 'DEFAULT') { $root = 'C:\AjAlgoHomes' }
            $root = [IO.Path]::GetFullPath($root.Trim().Trim('"'))
        }

        $env:AJ_SELECTED_DEPLOYMENT_DIR = $root
        $env:AJALGOHOMES_ROOT = $root
        $env:AJ_BOOTSTRAP_DIR = Join-Path $root '.ajalgohomes-bootstrap'
        $env:AJ_DEPLOY_TOOLS_DIR = Join-Path $root '.ajalgohomes-tools'
        $env:AJ_RUNTIME_DIR = Join-Path $root '.ajalgohomes-runtime'

        if ($choice -eq '4') {
            # Diagnostics is strictly detect/inspect/repair. Never install or
            # recreate Python, pip, uv, Node, or application dependencies here.
            $pythonCandidates = @(
                (Join-Path $root '.ajalgohomes-runtime\python-env\Scripts\python.exe'),
                (Join-Path $root '.venv\Scripts\python.exe'),
                (Join-Path $root '.ajalgohomes-runtime\python-managed\cpython-3.14.10-windows-x86_64-none\python.exe')
            )
            $managedStore = Join-Path $root '.ajalgohomes-runtime\python-managed'
            if (Test-Path -LiteralPath $managedStore) {
                $pythonCandidates += @(Get-ChildItem -LiteralPath $managedStore -Filter python.exe -File -Recurse -ErrorAction SilentlyContinue | ForEach-Object { $_.FullName })
            }
            $pythonCandidates += @((Get-Command python.exe -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Source -ErrorAction SilentlyContinue))
            $pythonCandidates += @((Get-Command python -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Source -ErrorAction SilentlyContinue))
            $python = $null
            foreach ($candidate in ($pythonCandidates | Where-Object { $_ } | Select-Object -Unique)) {
                if (Test-Path -LiteralPath $candidate -PathType Leaf) {
                    $versionText = & $candidate -c 'import sys;print("%d.%d" % sys.version_info[:2])' 2>$null
                    if ($LASTEXITCODE -eq 0 -and $versionText -match '^(\d+)\.(\d+)$' -and ([int]$Matches[1] -gt 3 -or ([int]$Matches[1] -eq 3 -and [int]$Matches[2] -ge 10))) { $python = $candidate; break }
                }
            }
            if (-not $python) {
                $pyLauncher = Get-Command py.exe -ErrorAction SilentlyContinue | Select-Object -First 1
                if ($pyLauncher) {
                    $probe = & $pyLauncher.Source -3 -c 'import sys;print(sys.executable);print("%d.%d" % sys.version_info[:2])' 2>$null
                    if ($LASTEXITCODE -eq 0 -and $probe.Count -ge 2 -and $probe[-1] -match '^(\d+)\.(\d+)$' -and ([int]$Matches[1] -gt 3 -or ([int]$Matches[1] -eq 3 -and [int]$Matches[2] -ge 10))) { $python = [string]$probe[0] }
                }
            }
            if (-not $python) {
                Write-Host '[FAIL] No existing Python 3.10+ interpreter was found. Diagnostics did not install or modify prerequisites.' -ForegroundColor Red
                continue
            }
            $uv = Join-Path $root '.ajalgohomes-tools\uv-bin\uv.exe'
            $uvVersionRaw = if (Test-Path -LiteralPath $uv) { & $uv --version 2>$null } else { "unknown" }
            # Extract just version number from "uv 0.14.0 (5fa93ac02 2026-12-17 x86_64-pc-windows-msvc)"
            $uvVersion = if ($uvVersionRaw -match 'uv\s+(\S+)') { $matches[1] } else { $uvVersionRaw }
            $pipCheck = & $python -c 'import pip;print(pip.__version__)' 2>$null
            Write-Host ""
            Write-Host "+-----------------------------------------------------+"
            Write-Host ("| PowerShell:  {0,-15} 				| OK |" -f $PSVersionTable.PSVersion.ToString())
            Write-Host ("| UV:          {0,-15} | OK |" -f $uvVersion)
            Write-Host ("| Python:      {0,-15} 				| OK |" -f ((& $python --version) -replace '^Python\s+',''))
            Write-Host ("| Pip:         {0,-15} 				| OK |" -f $pipCheck)
            Write-Host "+-----------------------------------------------------+"
            Write-Host ""
            # Expose already-installed runtime binaries to read-only diagnostic
            # probes without migrating directories or creating runtime folders.
            $diagPaths = @()
            foreach ($existingPath in @((Join-Path $root '.ajalgohomes-tools\uv-bin'), (Join-Path $root '.ajalgohomes-runtime\python-env\Scripts'))) {
                if (Test-Path -LiteralPath $existingPath -PathType Container) { $diagPaths += $existingPath }
            }
            $nodeRoot = Join-Path $root '.ajalgohomes-runtime\nodejs'
            if (Test-Path -LiteralPath $nodeRoot) {
                $nodeExe = Get-ChildItem -LiteralPath $nodeRoot -Filter node.exe -File -Recurse -ErrorAction SilentlyContinue | Select-Object -First 1
                if ($nodeExe) { $diagPaths += $nodeExe.DirectoryName }
            }
            if ($diagPaths.Count) { $env:PATH = (($diagPaths -join ';') + ';' + $env:PATH) }
        }
        else {
            New-Item -ItemType Directory -Force -Path $root,$env:AJ_BOOTSTRAP_DIR,$env:AJ_DEPLOY_TOOLS_DIR,$env:AJ_RUNTIME_DIR | Out-Null
            Set-AJRuntimeEnvironment $root
            try {
                $python = Install-AJPython $root
                Set-AJRuntimeEnvironment $root
            }
            catch {
                Write-Host ('Python/UV bootstrap failed: ' + $_.Exception.Message) -ForegroundColor Red
                try { $_.Exception.ToString() | Set-Content -LiteralPath (Join-Path $env:AJ_BOOTSTRAP_DIR 'python-bootstrap-error.log') -Encoding UTF8 } catch {}
                continue
            }
            $env:PATH = (Split-Path $python -Parent) + ';' + (Join-Path $env:AJ_DEPLOY_TOOLS_DIR 'uv-bin') + ';' + $env:PATH
            if (-not $env:AJ_UV_PATH) { throw 'The selected UV executable was not pinned by the Python bootstrap.' }
            # Get UV version
            $uvExe = Join-Path $env:AJ_DEPLOY_TOOLS_DIR 'uv-bin\uv.exe'
            $uvVersionRaw = if (Test-Path -LiteralPath $uvExe) { & $uvExe --version 2>$null } else { "unknown" }
            # Extract just version number from "uv 0.14.0 (5fa93ac02 2026-12-17 x86_64-pc-windows-msvc)"
            $uvVersion = if ($uvVersionRaw -match 'uv\s+(\S+)') { $matches[1] } else { $uvVersionRaw }
            # Get pip version
            $pipCheck = & $python -c 'import pip;print(pip.__version__)' 2>$null
            Write-Host ""
            Write-Host "+----------------------------------------------+"
            Write-Host ("| PowerShell:  {0,-15} | OK |" -f $PSVersionTable.PSVersion.ToString())
            Write-Host ("| UV:          {0,-15} | OK |" -f $uvVersion)
            Write-Host ("| Python:      {0,-15} | OK |" -f ((& $python --version) -replace '^Python\s+',''))
            Write-Host ("| Pip:         {0,-15} | OK |" -f $pipCheck)
            Write-Host "+----------------------------------------------+"
            Write-Host ""
        }

        $engine = Join-Path $kit 'Run-AJ-Production-Win-Deploy.py'
        if (-not (Test-Path -LiteralPath $engine -PathType Leaf)) {
            throw "Deployment engine is missing: $engine"
        }
        if ($choice -eq '4') {
            $env:AJ_SELECTED_DEPLOYMENT_DIR = $root
            $env:AJALGOHOMES_ROOT = $root
        }
        & $python $engine --mode $choice
        $actionExit = $LASTEXITCODE
        if ($actionExit -ne 0) {
            Write-Host ("Deployment menu action ended with exit code " + $actionExit) -ForegroundColor Yellow
        }
    }
}

function Invoke-AJWindowsDependencies {
    param(
        [Parameter(Mandatory=$true)][string]$Source,
        [Parameter(Mandatory=$true)][string]$LogFile
    )
$ErrorActionPreference = 'Stop'
$WorkRoot = Split-Path -Parent $LogFile
$ToolsDir = Join-Path $WorkRoot 'tools'
$NpmCacheDir = Join-Path $ToolsDir 'npm-cache'
New-Item -ItemType Directory -Force -Path $NpmCacheDir | Out-Null
$env:npm_config_cache = $NpmCacheDir
$exitCode = 1

function Invoke-Npm {
    param([string[]]$Arguments)
    $maxAttempts = 3
    for ($attempt = 1; $attempt -le $maxAttempts; $attempt++) {
        Write-Host ("> npm " + ($Arguments -join ' ')) -ForegroundColor Cyan
        Write-Host "Automatic npm attempt $attempt of $maxAttempts..." -ForegroundColor DarkGray
        & $script:NpmPath @Arguments
        $npmExit = $LASTEXITCODE
        if ($npmExit -eq 0) { return }
        Write-Host "npm exited with code $npmExit." -ForegroundColor Yellow
        if ($attempt -lt $maxAttempts) {
            Write-Host 'Retrying automatically after a short pause. Check network/proxy access if this repeats.' -ForegroundColor Yellow
            Start-Sleep -Seconds (3 * $attempt)
        }
    }
    throw "npm $($Arguments -join ' ') failed after $maxAttempts automatic attempts. Exit code: $npmExit"
}

function Clear-NodeModulesWithRetry {
    $modules = Join-Path $Source 'node_modules'
    if (-not (Test-Path -LiteralPath $modules)) { return }
    for ($attempt = 1; $attempt -le 4; $attempt++) {
        try {
            Remove-Item -LiteralPath $modules -Recurse -Force -ErrorAction Stop
            if (-not (Test-Path -LiteralPath $modules)) { return }
        } catch {
            Write-Host "Could not remove partial dependency directory (attempt $attempt/4): $modules" -ForegroundColor Yellow
            Write-Host $_.Exception.Message -ForegroundColor Yellow
            $holders = Get-Process -Name node,npm -ErrorAction SilentlyContinue
            if ($holders) {
                Write-Host 'Potential Node/npm processes holding files:'
                $holders | Select-Object Id,ProcessName,Path | Format-Table -AutoSize | Out-Host
            }
            if ($attempt -lt 4) {
                Start-Sleep -Seconds (2 * $attempt)
            } else {
                Write-Host 'Close only the application/editor/terminal processes using this deployment source, then retry.'
                $answer = Read-Host 'Press Enter to retry cleanup, or Q to stop and retain the checkout'
                if ($answer -match '^[Qq]$') { throw "node_modules is locked: $modules" }
                $attempt = 0
            }
        }
    }
    if (Test-Path -LiteralPath $modules) {
        throw "node_modules cleanup did not complete; locked path remains: $modules"
    }
}

function Get-BetterSqliteVersion {
    $lockPath = Join-Path $Source 'package-lock.json'
    if (Test-Path -LiteralPath $lockPath) {
        # Some valid npm lockfiles contain an empty-string property name.
        # PowerShell 7.6 ConvertFrom-Json rejects that with its default PSCustomObject
        # mode; -AsHashtable preserves the JSON keys without that conversion error.
        $lock = Get-Content -LiteralPath $lockPath -Raw | ConvertFrom-Json -AsHashtable
        if ($lock -and ($lock.Keys -contains 'packages')) {
            $packages = $lock['packages']
            if ($packages -and ($packages.Keys -contains 'node_modules/better-sqlite3')) {
                $entry = $packages['node_modules/better-sqlite3']
                if ($entry -and ($entry.Keys -contains 'version') -and $entry['version']) {
                    return [string]$entry['version']
                }
            }
        }
    }
    $pkgPath = Join-Path $Source 'package.json'
    if (-not (Test-Path -LiteralPath $pkgPath)) {
        throw "Neither a usable package-lock.json entry nor package.json was found in $Source"
    }
    $pkg = Get-Content -LiteralPath $pkgPath -Raw | ConvertFrom-Json -AsHashtable
    foreach ($section in @('dependencies','devDependencies','optionalDependencies')) {
        if ($pkg -and ($pkg.Keys -contains $section)) {
            $sectionData = $pkg[$section]
            if ($sectionData -and ($sectionData.Keys -contains 'better-sqlite3')) {
                return [string]$sectionData['better-sqlite3']
            }
        }
    }
    return $null
}

function Install-BetterSqlitePrebuilt {
    param([string]$Version, [string]$NodeAbi)
    New-Item -ItemType Directory -Force -Path $ToolsDir | Out-Null
    $moduleRoot = Join-Path $Source 'node_modules\better-sqlite3'
    $prebuild = Join-Path $moduleRoot 'prebuilds\win32-x64.node'
    $packageUrl = "https://registry.npmjs.org/better-sqlite3/-/better-sqlite3-$Version.tgz"
    Write-Host ''
    Write-Host 'Native dependency recovery: using the prebuilt binary bundled inside the official npm package.' -ForegroundColor Yellow
    Write-Host "Required package: better-sqlite3 $Version"
    Write-Host "Node.js: $($script:NodeVersion) | Node ABI: $NodeAbi | Platform: win32-x64"
    Write-Host "Official package URL (fallback): $packageUrl" -ForegroundColor Cyan
    Write-Host "Temporary tools directory: $ToolsDir"

    # better-sqlite3 13.x ships its platform binary in prebuilds/win32-x64.node.
    # Prefer the binary already fetched as part of npm ci --ignore-scripts.
    if (-not (Test-Path -LiteralPath $prebuild)) {
        $archive = Join-Path $ToolsDir "better-sqlite3-$Version.tgz"
        $extract = Join-Path $ToolsDir "better-sqlite3-package"
        while (-not (Test-Path -LiteralPath $archive)) {
            $downloaded = $false
            for ($downloadAttempt = 1; $downloadAttempt -le 3; $downloadAttempt++) {
                try {
                    Write-Host "Downloading official better-sqlite3 package automatically (attempt $downloadAttempt/3)..."
                    Invoke-WebRequest -Uri $packageUrl -OutFile $archive
                    if ((Get-Item -LiteralPath $archive).Length -lt 1024) { throw 'Downloaded npm package archive is unexpectedly small.' }
                    $downloaded = $true
                    break
                } catch {
                    Remove-Item -LiteralPath $archive -Force -ErrorAction SilentlyContinue
                    Write-Host ("Automatic download attempt $downloadAttempt failed: " + $_.Exception.Message) -ForegroundColor Yellow
                    if ($downloadAttempt -lt 3) { Start-Sleep -Seconds (3 * $downloadAttempt) }
                }
            }
            if (-not $downloaded) {
                Write-Host 'AUTOMATIC DOWNLOAD FAILED AFTER 3 ATTEMPTS.' -ForegroundColor Red
                Write-Host 'The script will not silently skip this required native dependency.' -ForegroundColor Red
                Write-Host "Manual recovery: download the official package from $packageUrl" -ForegroundColor Cyan
                Write-Host "Save it exactly as: $archive" -ForegroundColor Cyan
                $answer = Read-Host 'Press Enter after saving the file, R to retry automatic download, or Q to stop'
                if ($answer -match '^[Qq]$') { throw 'Official better-sqlite3 package download was not completed. No compiler toolchain will be installed.' }
                if ($answer -match '^[Rr]$') { continue }
                if (-not (Test-Path -LiteralPath $archive)) { Write-Host 'File not found at the required tools path; automatic download will be retried.' }
            }
        }
        if (Test-Path -LiteralPath $extract) { Remove-Item -LiteralPath $extract -Recurse -Force }
        New-Item -ItemType Directory -Force -Path $extract | Out-Null
        & tar.exe -xzf $archive -C $extract
        if ($LASTEXITCODE -ne 0) { throw "Could not extract official npm package: $archive" }
        $fallbackPrebuild = Join-Path $extract 'package\prebuilds\win32-x64.node'
        if (-not (Test-Path -LiteralPath $fallbackPrebuild)) {
            throw "Official better-sqlite3 package $Version does not contain the Windows x64 prebuild. Package URL: $packageUrl"
        }
        New-Item -ItemType Directory -Force -Path (Split-Path -Parent $prebuild) | Out-Null
        Copy-Item -LiteralPath $fallbackPrebuild -Destination $prebuild -Force
        Remove-Item -LiteralPath $extract -Recurse -Force -ErrorAction SilentlyContinue
    }

    # Add a package-local install verifier to the temporary node_modules copy.
    # It validates the vendor prebuild before the dependency lifecycle completes.
    $modulePackage = Join-Path $moduleRoot 'package.json'
    $module = Get-Content -LiteralPath $modulePackage -Raw | ConvertFrom-Json -AsHashtable
    if (($module.Keys -notcontains 'scripts') -or $null -eq $module['scripts']) { $module['scripts'] = [ordered]@{} }
    $module['scripts']['install'] = 'node -e "const p=require(''./lib/binding'').getPrebuildPath(); if(!p) { console.error(''No matching bundled better-sqlite3 prebuild''); process.exit(1); } console.log(''better-sqlite3 prebuild verified:'',p)"'
    $module | ConvertTo-Json -Depth 100 | Set-Content -LiteralPath $modulePackage -Encoding UTF8
    Write-Host 'Bundled better-sqlite3 prebuild verified for Windows x64.' -ForegroundColor Green
}

try {
    Start-Transcript -Path $LogFile -Append | Out-Null
    Write-Host 'AJ Institutional — Windows application prerequisite installation' -ForegroundColor Cyan
    Write-Host "Source: $Source"
    Write-Host "PowerShell: $($PSVersionTable.PSVersion)"
    $node = Get-Command node.exe -ErrorAction Stop
    $npm = Get-Command npm.cmd -ErrorAction Stop
    $nodePath = $node.Source
    $script:NpmPath = $npm.Source
    $script:NodeVersion = (& $nodePath --version).Trim()
    if ($script:NodeVersion -notmatch '^v24\.') { throw "Node.js 24 required; found $script:NodeVersion" }
    $nodeAbi = (& $nodePath -p 'process.versions.modules').Trim()
    Write-Host "Node.js $script:NodeVersion (ABI $nodeAbi)"
    Push-Location $Source
    try {
        $sqliteVersion = Get-BetterSqliteVersion
        if ($sqliteVersion) {
            $sqlitePackageUrl = "https://registry.npmjs.org/better-sqlite3/-/better-sqlite3-$sqliteVersion.tgz"
            Write-Host ""
            Write-Host "REQUIRED APPLICATION DEPENDENCY: better-sqlite3 $sqliteVersion" -ForegroundColor Yellow
            Write-Host 'Normal source: bundled Windows x64 prebuilt inside the npm package.'
            Write-Host "Official download URL (only used if the bundled prebuild is missing): $sqlitePackageUrl" -ForegroundColor Cyan
            Write-Host "Fallback download location: $ToolsDir"
            Write-Host "Detected better-sqlite3 ${sqliteVersion}: installing JS dependencies without invoking native compilation."
            # Install locked JavaScript packages first; verify the bundled native binary separately.
            Clear-NodeModulesWithRetry
            Invoke-Npm @('ci','--legacy-peer-deps','--ignore-scripts')
            Install-BetterSqlitePrebuilt -Version $sqliteVersion -NodeAbi $nodeAbi
            Write-Host 'Running remaining dependency lifecycle scripts (better-sqlite3 compiler fallback disabled)...'
            Invoke-Npm @('rebuild','--legacy-peer-deps','--foreground-scripts')
            Write-Host 'Verifying better-sqlite3 native module load...'
            & $nodePath -e "const DB=require('better-sqlite3'); const db=new DB(':memory:'); db.prepare('select 1 as ok').get(); db.close(); console.log('better-sqlite3 native module: PASS')"
            if ($LASTEXITCODE -ne 0) { throw 'better-sqlite3 prebuilt binary failed its runtime smoke test.' }
        } else {
            Write-Host 'No better-sqlite3 dependency detected; installing locked dependencies normally.'
            Invoke-Npm @('ci','--legacy-peer-deps')
        }
        } finally {
        Pop-Location
    }
    $exitCode = 0
    Write-Host 'ALL APPLICATION DEPENDENCIES INSTALLED AND VERIFIED IN THE MAIN DEPLOYMENT WINDOW.' -ForegroundColor Green
} catch {
    Write-Host ("APPLICATION DEPENDENCY INSTALL ERROR: " + $_.Exception.Message) -ForegroundColor Red
    Write-Host ''
    Write-Host 'AUTOMATIC INSTALLATION DID NOT COMPLETE.' -ForegroundColor Red
    Write-Host 'No application build will start until npm dependencies and the better-sqlite3 smoke test pass.' -ForegroundColor Yellow
    Write-Host "Source directory: $Source"
    Write-Host 'If the automatic retries fail, check internet/proxy access and then run this from the source directory:' -ForegroundColor Yellow
    Write-Host '  npm ci --legacy-peer-deps --ignore-scripts' -ForegroundColor Cyan
    Write-Host 'Then rerun this dependency installer; it will verify the better-sqlite3 prebuilt binary and runtime load.' -ForegroundColor Yellow
    $exitCode = 1
} finally {
    try { Stop-Transcript | Out-Null } catch {}
    $script:AJExitCode = $exitCode

}
}

function Invoke-AJWindowsBuild {
    param(
        [Parameter(Mandatory=$true)][string]$Source,
        [Parameter(Mandatory=$true)][string]$LogFile,
        [Parameter(Mandatory=$true)][string]$NetworkConfigPath
    )
$ErrorActionPreference = 'Stop'
$WorkRoot = Split-Path -Parent $NetworkConfigPath
$ToolsDir = Join-Path $WorkRoot 'tools'
$NpmCacheDir = Join-Path $ToolsDir 'npm-cache'
New-Item -ItemType Directory -Force -Path $NpmCacheDir | Out-Null
New-Item -ItemType Directory -Force -Path $ToolsDir | Out-Null
$env:npm_config_cache = $NpmCacheDir
$StatusFile = Join-Path $WorkRoot 'windows-build.exit'
Remove-Item -LiteralPath $StatusFile -Force -ErrorAction SilentlyContinue
$exitCode = 1
$script:SupportTempRoot = $null

function Resolve-TS1261CaseCollision {
    param([string]$SourceRoot, [string]$DiagnosticText)

    # TS1261 gives both spellings. On Windows, inspect the actual extracted
    # source-tree entry and normalize import specifiers to that exact spelling.
    # Never delete or rename application source files as a build workaround.
    $srcRoot = Join-Path $SourceRoot 'src'
    if (-not (Test-Path -LiteralPath $srcRoot -PathType Container)) {
        Write-Host 'TS1261 remediation skipped: src directory is missing.' -ForegroundColor Yellow
        return $false
    }

    $pathMatches = [regex]::Matches($DiagnosticText, '(?i)(?<path>[A-Z]:[/\\][^''"]+[/\\]src[/\\][^''"]+\.(?:ts|tsx|js|jsx|mts|cts))')
    $candidateRelatives = @()
    $normalizedSourceRoot = $SourceRoot.Replace('\','/').TrimEnd('/')
    foreach ($m in $pathMatches) {
        $p = $m.Groups['path'].Value.Trim().Replace('\','/')
        if ($p.StartsWith(($normalizedSourceRoot + '/'), [StringComparison]::OrdinalIgnoreCase)) {
            $candidateRelatives += $p.Substring($normalizedSourceRoot.Length).TrimStart('/')
        }
    }
    # Keep both case variants; Select-Object -Unique can collapse them on Windows.
    if ($candidateRelatives.Count -lt 2) {
        Write-Host 'TS1261 remediation could not extract both conflicting paths; no source changed.' -ForegroundColor Yellow
        return $false
    }

    $diskFiles = @(Get-ChildItem -LiteralPath $srcRoot -Recurse -File -ErrorAction Stop)
    $canonical = $null
    foreach ($relative in $candidateRelatives) {
        $found = @($diskFiles | Where-Object {
            [string]::Equals($_.FullName, (Join-Path $SourceRoot $relative), [StringComparison]::OrdinalIgnoreCase)
        })
        if ($found.Count -eq 1) { $canonical = $found[0]; break }
    }
    if ($null -eq $canonical) {
        Write-Host 'TS1261 canonical on-disk file could not be identified uniquely; no source changed.' -ForegroundColor Yellow
        return $false
    }

    $extensions = @('.ts','.tsx','.js','.jsx','.mts','.cts')
    $sourceFiles = @($diskFiles | Where-Object { $extensions -contains $_.Extension.ToLowerInvariant() })
    $patterns = @(
        '\bfrom\s*(?<q>[''\"])(?<spec>\.{1,2}/[^''\"]+)\k<q>',
        '\bimport\s*\(\s*(?<q>[''\"])(?<spec>\.{1,2}/[^''\"]+)\k<q>',
        '\brequire\s*\(\s*(?<q>[''\"])(?<spec>\.{1,2}/[^''\"]+)\k<q>',
        '\bimport\s+(?<q>[''\"])(?<spec>\.{1,2}/[^''\"]+)\k<q>'
    )
    $backupRoot = Join-Path $ToolsDir 'ts1261-import-backups'
    $changedFiles = 0
    foreach ($importer in $sourceFiles) {
        $raw = Get-Content -LiteralPath $importer.FullName -Raw -ErrorAction Stop
        $updated = $raw
        foreach ($pattern in $patterns) {
            $updated = [regex]::Replace($updated, $pattern, [System.Text.RegularExpressions.MatchEvaluator]{
                param($match)
                $spec = $match.Groups['spec'].Value
                $nativeSpec = $spec.Replace('/', [IO.Path]::DirectorySeparatorChar)
                $targetBase = [IO.Path]::GetFullPath((Join-Path $importer.DirectoryName $nativeSpec))
                $targetsCanonical = $false
                if ([IO.Path]::GetExtension($targetBase)) {
                    $targetsCanonical = [string]::Equals($targetBase, $canonical.FullName, [StringComparison]::OrdinalIgnoreCase)
                } else {
                    foreach ($ext in $extensions) {
                        if ([string]::Equals(($targetBase + $ext), $canonical.FullName, [StringComparison]::OrdinalIgnoreCase)) { $targetsCanonical = $true; break }
                    }
                    if (-not $targetsCanonical) {
                        foreach ($ext in $extensions) {
                            if ([string]::Equals((Join-Path $targetBase ('index' + $ext)), $canonical.FullName, [StringComparison]::OrdinalIgnoreCase)) { $targetsCanonical = $true; break }
                        }
                    }
                }
                if (-not $targetsCanonical) { return $match.Value }

                $relative = [IO.Path]::GetRelativePath($importer.DirectoryName, $canonical.FullName).Replace('\','/')
                if ([string]::IsNullOrEmpty([IO.Path]::GetExtension($spec))) {
                    $relative = [regex]::Replace($relative, '\.(?:ts|tsx|js|jsx|mts|cts)$', '')
                }
                if (-not $relative.StartsWith('../') -and -not $relative.StartsWith('./')) { $relative = './' + $relative }
                return $match.Value.Replace($spec, $relative)
            })
        }
        if (-not [string]::Equals($raw, $updated, [StringComparison]::Ordinal)) {
            $relativeFile = $importer.FullName.Substring($SourceRoot.Length).TrimStart([char[]]@([char]92,[char]47))
            $backup = Join-Path $backupRoot $relativeFile
            New-Item -ItemType Directory -Force -Path (Split-Path -Parent $backup) | Out-Null
            if (Test-Path -LiteralPath $backup) { $backup += '.' + [guid]::NewGuid().ToString('N') + '.backup' }
            Copy-Item -LiteralPath $importer.FullName -Destination $backup -Force
            Set-Content -LiteralPath $importer.FullName -Value $updated -NoNewline -Encoding utf8
            $changedFiles++
            Write-Host ("Normalized import casing in {0}; backup: {1}" -f $relativeFile, $backup) -ForegroundColor Green
        }
    }

    if ($changedFiles -gt 0) {
        Write-Host ("TS1261 remediation: imports now match actual tracked/extracted filename '{0}'. No source files were deleted." -f $canonical.Name) -ForegroundColor Green
        return $true
    }
    Write-Host 'TS1261 paths were identified, but no matching import specifier could be safely normalized. No source changed.' -ForegroundColor Yellow
    return $false
}
try {
    Start-Transcript -Path $LogFile -Append | Out-Null
    Write-Host 'AJ Institutional — Windows production build with bounded TypeScript remediation' -ForegroundColor Cyan
    Write-Host "Source: $Source"
    Write-Host "PowerShell: $($PSVersionTable.PSVersion)"
    $node = Get-Command node.exe -ErrorAction Stop
    $npm = Get-Command npm.cmd -ErrorAction Stop
    $nodeVersion = (& $node.Source --version).Trim()
    if ($nodeVersion -notmatch '^v24\.') { throw "Node.js 24 required; found $nodeVersion" }
    $script:NpmPath = $npm.Source
    if (-not (Test-Path -LiteralPath (Join-Path $Source 'node_modules'))) {
        throw "node_modules is missing. Dependency installation did not complete in the main deployment window."
    }

    # Network origin and ports were collected immediately after installation-path
    # selection in the main deployment window, before GitHub repository selection.
    if (-not (Test-Path -LiteralPath $NetworkConfigPath -PathType Leaf)) {
        throw "Deployment network configuration is missing: $NetworkConfigPath"
    }
    $networkConfig = Get-Content -LiteralPath $NetworkConfigPath -Raw | ConvertFrom-Json
    $originDisplay = [string]$networkConfig.origin
    $proxyHost = [string]$networkConfig.hostname
    if ([string]::IsNullOrWhiteSpace($originDisplay) -or [string]::IsNullOrWhiteSpace($proxyHost)) {
        throw 'Deployment network configuration must contain origin and hostname.'
    }
    $env:PORT = [string]$networkConfig.backend_port
    $env:BACKEND_PORT = [string]$networkConfig.backend_port
    $env:HTTPS_PORT = [string]$networkConfig.https_port
    $env:PROXY_PORT = [string]$networkConfig.https_port
    $env:VITE_PORT = [string]$networkConfig.frontend_port
    $env:FRONTEND_PORT = [string]$networkConfig.frontend_port

    $kitRoot = $script:AJKitRoot
    $tlsGenerator = Join-Path $kitRoot 'Generate-TLS.py'
    if (-not (Test-Path -LiteralPath $tlsGenerator -PathType Leaf)) {
        # The customer-facing kit is intentionally compact: support scripts live
        # inside AJ-Deployment-Support.zip. Extract only to this build window's
        # private TEMP directory; never require helper files beside the kit root.
        $supportBundle = Join-Path $kitRoot 'AJ-Deployment-Support.zip'
        if (-not (Test-Path -LiteralPath $supportBundle -PathType Leaf)) {
            throw "TLS generator is missing and the support archive was not found: $supportBundle"
        }
        $script:SupportTempRoot = Join-Path ([IO.Path]::GetTempPath()) ('aj-algohomes-tls-support-' + [guid]::NewGuid().ToString('N'))
        New-Item -ItemType Directory -Force -Path $script:SupportTempRoot | Out-Null
        Expand-Archive -LiteralPath $supportBundle -DestinationPath $script:SupportTempRoot -Force
        $tlsGenerator = Join-Path $script:SupportTempRoot 'Generate-TLS.py'
        if (-not (Test-Path -LiteralPath $tlsGenerator -PathType Leaf)) {
            throw "AJ-Deployment-Support.zip does not contain Generate-TLS.py: $supportBundle"
        }
        Write-Host 'TLS certificate generator loaded from the deployment support archive.' -ForegroundColor Green
    }
    $python = Get-Command python.exe -ErrorAction SilentlyContinue
    if (-not $python) { $python = Get-Command python -ErrorAction SilentlyContinue }
    if (-not $python) { throw 'Python 3 was verified during prerequisite detection but could not be resolved in the build window.' }
    $runtimeTlsDir = Join-Path $Source 'server\.runtime-cert\tls'
    New-Item -ItemType Directory -Force -Path $runtimeTlsDir | Out-Null
    $hostSlug = [regex]::Replace($proxyHost.Trim().ToLowerInvariant().TrimEnd('.'), '[^a-z0-9.-]', '-').Trim('.')
    if ([string]::IsNullOrWhiteSpace($hostSlug)) { $hostSlug = 'aj-host' }
    $tlsKey = Join-Path $runtimeTlsDir ($hostSlug + '-tls-key.pem')
    $tlsCert = Join-Path $runtimeTlsDir ($hostSlug + '-tls-cert.pem')
    $localCa = Join-Path $runtimeTlsDir 'aj-local-root-ca.pem'
    $localCaKey = Join-Path $runtimeTlsDir 'aj-local-root-ca-key.pem'

    # The deployment kit owns all certificate provisioning. Never create,
    # download, or preserve deployment certificates in the repository's
    # top-level certs/ directory.
    $legacyCertDir = Join-Path $Source 'certs'
    if (Test-Path -LiteralPath $legacyCertDir -PathType Container) {
        $legacyNames = @('ajtrade-key.pem','ajtrade.pem','ajtrade-chain.pem','ajtrade.csr',
            'ajtrade-cert-ext.cnf','ajtrade.srl','aj-local-root-ca.pem',
            'aj-local-root-ca-key.pem','aj-local-root-ca-windows.cer')
        foreach ($name in $legacyNames) {
            $legacyFile = Join-Path $legacyCertDir $name
            if (Test-Path -LiteralPath $legacyFile -PathType Leaf) {
                Remove-Item -LiteralPath $legacyFile -Force
                Write-Host "Removed obsolete deployment-generated certificate artifact: certs\$name" -ForegroundColor Yellow
            }
        }
        if (-not (Get-ChildItem -LiteralPath $legacyCertDir -Force | Select-Object -First 1)) {
            Remove-Item -LiteralPath $legacyCertDir -Force
            Write-Host 'Removed empty legacy certs directory.' -ForegroundColor Green
        }
    }

    if (-not (Test-Path -LiteralPath $tlsKey -PathType Leaf) -or -not (Test-Path -LiteralPath $tlsCert -PathType Leaf)) {
        $tlsMode = 'local'
        Write-Host "Provisioning the selected hostname certificate under server\.runtime-cert\tls for '$proxyHost'..." -ForegroundColor Cyan
        Write-Host 'No certificate files will be created in the repository certs directory.' -ForegroundColor Green
        & $python.Source $tlsGenerator --host $proxyHost --root $Source --email ([string]$networkConfig.primary_admin_email) --mode $tlsMode
        if ($LASTEXITCODE -ne 0) { throw "TLS certificate generation failed with exit code $LASTEXITCODE. OpenSSL path: $env:AJ_OPENSSL_PATH" }
    } else {
        Write-Host 'Hostname-specific runtime TLS key and certificate already exist; preserving this installation pair.' -ForegroundColor Green
        if (-not (Test-Path -LiteralPath $localCa -PathType Leaf)) {
            throw "Existing runtime TLS pair has no matching AJ local root CA ($localCa). Refusing to claim browser trust."
        }
        Write-Host 'Requesting explicit approval to install/verify the existing AJ SSL root certificate...' -ForegroundColor Cyan
        & $python.Source $tlsGenerator --host $proxyHost --root $Source --mode local --trust-existing-ca
        if ($LASTEXITCODE -ne 0) { throw "SSL root certificate installation/verification failed with exit code $LASTEXITCODE." }
    }
    if (-not (Test-Path -LiteralPath $tlsKey -PathType Leaf) -or -not (Test-Path -LiteralPath $tlsCert -PathType Leaf) -or -not (Test-Path -LiteralPath $localCa -PathType Leaf)) {
        throw "Hostname-specific TLS provisioning did not produce the expected runtime files: $tlsKey ; $tlsCert ; $localCa"
    }

    Write-Host "Selected browser origin: $originDisplay" -ForegroundColor Green
    Write-Host "Allocated ports: HTTPS=$($networkConfig.https_port), frontend=$($networkConfig.frontend_port), backend=$($networkConfig.backend_port)" -ForegroundColor Green
    Write-Host 'HTTPS certificate provisioning completed. Local/private hostnames use a locally trusted CA; public hostnames require successful ACME validation.' -ForegroundColor Green

    # Generate the app's hostname-specific internal TLS pair exactly once per
    # deployment, after the deployment certificate/trust step and before build.
    # package.json must not retain this command as an npm prebuild lifecycle hook.
    $packagePath = Join-Path $Source 'package.json'
    $packageJson = Get-Content -LiteralPath $packagePath -Raw | ConvertFrom-Json
    $prebuildCommand = [string]$packageJson.scripts.prebuild
    if ($prebuildCommand -match 'generate-local-tls\.mjs') {
        throw "package.json still defines prebuild as generate-local-tls.mjs. Remove the prebuild lifecycle entry from production source; the deployment runs this generator once explicitly."
    }
    $localTlsGenerator = Join-Path $Source 'server\utils\generate-local-tls.mjs'
    if (-not (Test-Path -LiteralPath $localTlsGenerator -PathType Leaf)) {
        throw "Application local TLS generator is missing: $localTlsGenerator"
    }
    $env:AJ_LOCAL_TLS_HOSTNAME = $proxyHost.Trim().ToLowerInvariant().TrimEnd('.')
    Write-Host ''
    Write-Host "[LOCAL TLS] Generating the hostname-specific application certificate once for this deployment: $env:AJ_LOCAL_TLS_HOSTNAME" -ForegroundColor Cyan
    & $node.Source $localTlsGenerator
    if ($LASTEXITCODE -ne 0) {
        throw "Application local TLS generation failed with exit code $LASTEXITCODE."
    }
    # The application generator's backend TLS contract is:
    # server/.runtime-cert/tls/<hostname>-tls-key.pem and <hostname>-tls-cert.pem.
    # Generate-TLS.py provisions the CA-signed pair before this application check.
    $localTlsSlug = $env:AJ_LOCAL_TLS_HOSTNAME -replace '[^a-z0-9.-]', '-'
    $localTlsSlug = $localTlsSlug.Trim('.')
    if ([string]::IsNullOrWhiteSpace($localTlsSlug)) {
        throw 'Selected hostname produced an invalid application TLS filename.'
    }
    $runtimeKey = Join-Path $runtimeTlsDir ("$localTlsSlug-tls-key.pem")
    $runtimeCert = Join-Path $runtimeTlsDir ("$localTlsSlug-tls-cert.pem")
    if (-not (Test-Path -LiteralPath $runtimeKey -PathType Leaf) -or -not (Test-Path -LiteralPath $runtimeCert -PathType Leaf)) {
        throw "Application TLS generator returned success but the backend hostname-specific key/certificate pair is missing: $runtimeKey ; $runtimeCert"
    }
    if ((Get-Item -LiteralPath $runtimeKey).Length -le 0 -or (Get-Item -LiteralPath $runtimeCert).Length -le 0) {
        throw 'Application local TLS generator produced an empty key/certificate file.'
    }
    Write-Host "[PASS] Backend hostname-specific TLS private key verified: $runtimeKey" -ForegroundColor Green
    Write-Host "[PASS] Backend hostname-specific TLS certificate verified: $runtimeCert" -ForegroundColor Green

    Push-Location $Source
    try {
        $buildPassed = $false
        for ($attempt = 1; $attempt -le 3; $attempt++) {
            Write-Host ''
            Write-Host ("PRODUCTION BUILD ATTEMPT {0}/3" -f $attempt) -ForegroundColor Cyan
            Write-Host 'Running npm run build; npm ci will NOT run in this window...'
            $output = @(& $script:NpmPath run build 2>&1)
            $buildCode = $LASTEXITCODE
            foreach ($line in $output) { Write-Host $line }
            if ($buildCode -eq 0) {
                $buildPassed = $true
                break
            }

            $diagnosticText = ($output | Out-String)
            if ($diagnosticText -match 'TS1261|differs from file name .* only in casing') {
                Write-Host 'Detected TypeScript TS1261 case-collision diagnostic. Attempting a tracked-path-aware import-casing repair...' -ForegroundColor Yellow
                $repaired = Resolve-TS1261CaseCollision -SourceRoot $Source -DiagnosticText $diagnosticText
                if ($repaired -and $attempt -lt 3) {
                    Write-Host 'Import casing normalized to the actual source filename. Re-running npm run build automatically...' -ForegroundColor Green
                    continue
                }
                if (-not $repaired) {
                    throw 'TS1261 remains and no import could be safely normalized to the actual source filename. No source file was deleted; inspect the TS1261 paths in this log.'
                }
            }

            # Do not invent code changes for unrelated compiler or application errors.
            throw ("npm run build failed with exit code {0}. No safe automatic remediation rule matched this diagnostic. Review the build output above." -f $buildCode)
        }

        if (-not $buildPassed) { throw 'Production build did not pass after the bounded remediation attempts.' }
        if (-not (Test-Path -LiteralPath (Join-Path $Source 'dist\index.html'))) {
            throw 'Production build validation failed: dist\index.html is missing.'
        }
    } finally {
        Pop-Location
    }
    $exitCode = 0
    Write-Host 'PRODUCTION BUILD PASSED. dist/index.html verified.' -ForegroundColor Green
} catch {
    Write-Host ("PRODUCTION BUILD ERROR: " + $_.Exception.Message) -ForegroundColor Red
    $exitCode = 1
} finally {
    try { Stop-Transcript | Out-Null } catch {}
    if ($script:SupportTempRoot -and (Test-Path -LiteralPath $script:SupportTempRoot)) {
        try { Remove-Item -LiteralPath $script:SupportTempRoot -Recurse -Force -ErrorAction Stop } catch {
            Write-Host ("Could not remove temporary TLS support directory: {0}" -f $_.Exception.Message) -ForegroundColor Yellow
        }
    }
    try { Set-Content -LiteralPath $StatusFile -Value "$exitCode" -Encoding ASCII } catch {
        Write-Host ("Could not write build result marker: " + $_.Exception.Message) -ForegroundColor Red
        $exitCode = 1
    }
    Write-Host "Build result: $exitCode"
    if ($exitCode -eq 0) {
        Write-Host 'Build succeeded. Returning control to the deployment menu in 5 seconds...' -ForegroundColor Green
        Start-Sleep -Seconds 5
    } else {
        Write-Host 'Build failed. This window will remain open so the error can be reviewed.' -ForegroundColor Red
        Read-Host 'Press Enter to close this failed build window'
    }
    $script:AJExitCode = $exitCode

}
}

function Invoke-AJRestartProxy {
    param(
        [Parameter(Mandatory=$true)][string]$ProxyRoot,
        [int]$BackendPort = 3001,
        [int]$TimeoutSeconds = 330
    )
$ErrorActionPreference = 'Stop'
$ProxyRoot = (Resolve-Path -LiteralPath $ProxyRoot).Path
$proxyFile = Join-Path $ProxyRoot 'proxy-server.js'
$startFile = Join-Path $ProxyRoot 'start-production.js'
$routesFile = Join-Path $ProxyRoot 'proxy-routes.json'
$logDir = Join-Path $ProxyRoot '.logs'
if (-not (Test-Path -LiteralPath $proxyFile -PathType Leaf)) { throw "proxy-server.js not found in $ProxyRoot" }
if (-not (Test-Path -LiteralPath $startFile -PathType Leaf)) { throw "start-production.js not found in $ProxyRoot" }
if (-not (Test-Path -LiteralPath $routesFile -PathType Leaf)) { throw 'proxy-routes.json is missing; refusing restart.' }
if (-not (Test-Path -LiteralPath $logDir)) { New-Item -ItemType Directory -Path $logDir -Force | Out-Null }

function Test-Tcp([int]$Port, [int]$WaitMs = 500) {
    $client = [System.Net.Sockets.TcpClient]::new()
    try {
        $async = $client.BeginConnect('127.0.0.1', $Port, $null, $null)
        if (-not $async.AsyncWaitHandle.WaitOne($WaitMs)) { return $false }
        $client.EndConnect($async)
        return $true
    } catch { return $false } finally { $client.Dispose() }
}
function Test-BackendHealth([int]$Port) {
    try {
        $response = Invoke-WebRequest -Uri "https://127.0.0.1:$Port/health" -SkipCertificateCheck -TimeoutSec 5 -UseBasicParsing
        return ([int]$response.StatusCode -eq 200)
    } catch { return $false }
}
function Get-ListenerOwner([int]$Port) {
    $connection = Get-NetTCPConnection -State Listen -LocalPort $Port -ErrorAction SilentlyContinue | Select-Object -First 1
    if (-not $connection) { return $null }
    $process = Get-CimInstance Win32_Process -Filter ("ProcessId=" + $connection.OwningProcess) -ErrorAction Stop
    if (-not $process) { throw "Could not resolve owner PID $($connection.OwningProcess) for TCP $Port." }
    [pscustomobject]@{ PID=[int]$process.ProcessId; Name=[string]$process.Name; CommandLine=[string]$process.CommandLine }
}

$listener = Get-ListenerOwner 443
if (-not $listener) { throw 'TCP 443 has no listener. Refusing to start a duplicate shared proxy without an identified existing owner.' }
if ($listener.Name -notmatch '^node(\.exe)?$' -or $listener.CommandLine -notmatch 'proxy-server\.js') {
    throw "TCP 443 owner changed or is not the expected Node proxy (PID $($listener.PID)); no process was stopped."
}
$routes = Get-Content -LiteralPath $routesFile -Raw | ConvertFrom-Json
if (-not $routes.routes -or $routes.routes.PSObject.Properties.Count -lt 1) {
    throw 'proxy-routes.json has no valid routes object; refusing to restart.'
}
$node = (Get-Command node.exe -ErrorAction Stop).Source
Write-Host "[PREFLIGHT] Checking shared proxy JavaScript syntax..."
& $node --check $proxyFile
if ($LASTEXITCODE -ne 0) { throw "node --check failed for $proxyFile. Existing proxy PID $($listener.PID) was not stopped." }

$backendTcp = Test-Tcp $BackendPort 750
$backendReady = if ($backendTcp) { Test-BackendHealth $BackendPort } else { $false }
if ($backendTcp -and -not $backendReady) {
    throw "TCP $BackendPort is occupied but its HTTPS /health endpoint is not ready. Refusing to start a duplicate backend or terminate its owner."
}
$entry = if ($backendReady) { 'proxy-server.js' } else { 'start-production.js' }
Write-Host "[PLAN] Existing backend TCP ${BackendPort}: $(if ($backendReady) {'HTTPS health check PASS; restart proxy only'} else {'not listening; restart existing AJ production supervisor (backend + proxy)'})"
Write-Host "[ACTION] Stopping ONLY identified shared proxy PID $($listener.PID). The parent CMD process, existing backend, and unrelated Node processes are not stopped." -ForegroundColor Yellow
Stop-Process -Id $listener.PID -Force

$freeDeadline = (Get-Date).AddSeconds(15)
while ((Get-Date) -lt $freeDeadline -and (Test-Tcp 443 150)) { Start-Sleep -Milliseconds 250 }
if (Test-Tcp 443 250) {
    $owner = Get-ListenerOwner 443
    if ($owner -and $owner.Name -match '^node(\.exe)?$' -and $owner.CommandLine -match 'proxy-server\.js') {
        Write-Host "[PASS] The existing process supervisor restarted the proxy (PID $($owner.PID)); no duplicate was launched." -ForegroundColor Green
        $script:AJExitCode = 0
        return
    }
    throw "TCP 443 became occupied by a different process after stopping the approved proxy. No second listener was started."
}

$proxyOut = Join-Path $logDir 'aj-shared-proxy.stdout.log'
$proxyErr = Join-Path $logDir 'aj-shared-proxy.stderr.log'
$supervisorOut = Join-Path $logDir 'aj-shared-runtime.stdout.log'
$supervisorErr = Join-Path $logDir 'aj-shared-runtime.stderr.log'
if ($entry -eq 'start-production.js') {
    Write-Host "[ACTION] Existing AJ backend TCP $BackendPort is not listening." -ForegroundColor Yellow
    Write-Host "[ACTION] Starting the existing AJ production supervisor: npm run start:production"
    Write-Host "[INFO] Its own backend HTTPS readiness check may take several minutes."
    $npmCmd = (Get-Command npm.cmd -ErrorAction Stop).Source
    $npmRoot = Split-Path -Parent $npmCmd
    $npmCli = Join-Path $npmRoot 'node_modules\npm\bin\npm-cli.js'
    if (-not (Test-Path -LiteralPath $npmCli -PathType Leaf)) { throw "npm-cli.js not found beside npm.cmd: $npmCli" }
    $env:NODE_ENV = 'production'
    $env:PORT = [string]$BackendPort
    $env:BACKEND_PORT = [string]$BackendPort
    $env:BACKEND_HOST = '127.0.0.1'
    $env:HTTPS_PORT = '443'
    $env:PROXY_PORT = '443'
    $env:AJ_PROXY_EXTERNAL = '0'
    $started = Start-Process -FilePath $node -ArgumentList @("`"$npmCli`"", 'run', 'start:production') -WorkingDirectory $ProxyRoot -WindowStyle Hidden -RedirectStandardOutput $supervisorOut -RedirectStandardError $supervisorErr -PassThru
    $startedRole = 'production-supervisor'
} else {
    Write-Host "[ACTION] Existing AJ backend TCP $BackendPort passed HTTPS health." -ForegroundColor Green
    Write-Host "[ACTION] Starting only the shared HTTPS proxy: node proxy-server.js"
    $started = Start-Process -FilePath $node -ArgumentList @('proxy-server.js') -WorkingDirectory $ProxyRoot -WindowStyle Hidden -RedirectStandardOutput $proxyOut -RedirectStandardError $proxyErr -PassThru
    $startedRole = 'shared-proxy'
}
$timeout = [Math]::Max(60, [Math]::Min($TimeoutSeconds, 360))
$deadline = (Get-Date).AddSeconds($timeout)
$ready = $false
while ((Get-Date) -lt $deadline) {
    if ($started.HasExited) { break }
    $backendNow = Test-BackendHealth $BackendPort
    if ((Test-Tcp 443 300) -and $backendNow) { $ready = $true; break }
    Start-Sleep -Seconds 1
}
if (-not $ready) {
    $tailOut = if ($startedRole -eq 'production-supervisor') { $supervisorOut } else { $proxyOut }
    $tailErr = if ($startedRole -eq 'production-supervisor') { $supervisorErr } else { $proxyErr }
    throw "Existing AJ runtime did not restore HTTPS TCP 443 and backend HTTPS health TCP $BackendPort within $timeout seconds. Started PID $($started.Id) ($startedRole). The process is hidden and logs are at $tailOut and $tailErr. No unrelated Node process was stopped."
}
$owner = Get-ListenerOwner 443
if (-not $owner -or $owner.Name -notmatch '^node(\.exe)?$' -or $owner.CommandLine -notmatch 'proxy-server\.js') {
    throw 'TCP 443 readiness was detected, but its owner is not the expected Node proxy. No further process was stopped.'
}
$manifest = [ordered]@{
    updated_at = (Get-Date).ToString('o')
    proxy_root = $ProxyRoot
    https_port = 443
    backend_port = $BackendPort
    proxy_pid = $owner.PID
    proxy_command_line = $owner.CommandLine
    started_pid = $started.Id
    started_role = $startedRole
    stdout_log = if ($startedRole -eq 'production-supervisor') { $supervisorOut } else { $proxyOut }
    stderr_log = if ($startedRole -eq 'production-supervisor') { $supervisorErr } else { $proxyErr }
}
$manifestPath = Join-Path $logDir 'aj-shared-proxy-runtime.json'
$manifest | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath $manifestPath -Encoding UTF8
Write-Host "[PASS] Shared HTTPS proxy is running on TCP 443 (listener PID $($owner.PID))." -ForegroundColor Green
Write-Host "[PASS] Existing AJ backend HTTPS health is ready on TCP $BackendPort." -ForegroundColor Green
Write-Host "[INFO] Proxy output : $proxyOut"
Write-Host "[INFO] Runtime log  : $supervisorOut"
Write-Host "[INFO] Ownership receipt: $manifestPath"
Write-Host "[PASS] Shared proxy restart phase completed." -ForegroundColor Green
$script:AJExitCode = 0
}

function Invoke-AJRollbackProxy {
    param([string]$ProxyRoot = "C:\AI-Institutional")
$ErrorActionPreference = "Stop"
$manifestPath = Join-Path $ProxyRoot ".ajalgohomes-shared-proxy-install.json"
if (-not (Test-Path -LiteralPath $manifestPath -PathType Leaf)) {
    throw "Shared proxy install manifest not found: $manifestPath"
}
$manifest = Get-Content -LiteralPath $manifestPath -Raw | ConvertFrom-Json

if (-not (Test-Path -LiteralPath $manifest.proxyBackup -PathType Leaf)) {
    throw "Proxy backup is missing: $($manifest.proxyBackup)"
}
Copy-Item -LiteralPath $manifest.proxyBackup -Destination $manifest.proxyFile -Force

if ([bool]$manifest.routesExistedBefore) {
    if (-not $manifest.routesBackup -or -not (Test-Path -LiteralPath $manifest.routesBackup -PathType Leaf)) {
        throw "Previous route configuration backup is missing."
    }
    Copy-Item -LiteralPath $manifest.routesBackup -Destination $manifest.routesFile -Force
} else {
    if (Test-Path -LiteralPath $manifest.routesFile -PathType Leaf) {
        Remove-Item -LiteralPath $manifest.routesFile -Force
    }
}

Write-Host "Shared proxy files restored." -ForegroundColor Green
Write-Host "Existing AJ runtime must be restarted to reload the restored proxy-server.js." -ForegroundColor Yellow
Write-Host "No process was stopped or killed by this rollback script."
$script:AJExitCode = 0
}

function Invoke-AJInstallPython {
    param()
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$log = Join-Path $env:TEMP 'AJ-Institutional-Python-Bootstrap.log'
$base = 'https://www.python.org/ftp/python/'

try {
    Add-Content -LiteralPath $log -Value ("START {0}" -f (Get-Date))
    $index = Invoke-WebRequest -Uri $base -UseBasicParsing -TimeoutSec 60
    $versions = [regex]::Matches($index.Content, 'href="(3\.12\.\d+)/"') |
        ForEach-Object { $_.Groups[1].Value } |
        Sort-Object { [version]$_ } -Descending

    $version = $null
    foreach ($candidate in $versions) {
        $releaseUrl = $base + $candidate + '/'
        try {
            $release = Invoke-WebRequest -Uri $releaseUrl -UseBasicParsing -TimeoutSec 45
            $installerName = "python-$candidate-amd64.exe"
            if ($release.Content.Contains($installerName)) {
                $version = $candidate
                break
            }
        }
        catch {
            Add-Content -LiteralPath $log -Value ("SKIP {0}: {1}" -f $candidate, $_.Exception.Message)
        }
    }
    if (-not $version) {
        throw 'No Python 3.12 release with an official Windows x64 installer was found.'
    }

    $root = Join-Path $env:LOCALAPPDATA 'Programs\Python\Python312'
    New-Item -ItemType Directory -Force -Path $root | Out-Null
    $installer = Join-Path $env:TEMP "python-$version-amd64.exe"
    $url = "$base$version/python-$version-amd64.exe"
    Add-Content -LiteralPath $log -Value ("DOWNLOAD {0}" -f $url)
    Invoke-WebRequest -Uri $url -OutFile $installer -UseBasicParsing -TimeoutSec 300

    if (-not (Test-Path -LiteralPath $installer)) { throw 'Python installer download did not create a file.' }
    if ((Get-Item -LiteralPath $installer).Length -lt 20000000) { throw 'Python installer download is incomplete.' }
    $signature = Get-AuthenticodeSignature -FilePath $installer
    if ($signature.Status -ne 'Valid' -or $signature.SignerCertificate.Subject -notmatch 'Python Software Foundation') {
        throw ("Python installer signature validation failed: {0}; {1}" -f $signature.Status, $signature.SignerCertificate.Subject)
    }

    Add-Content -LiteralPath $log -Value ("INSTALL {0} to {1}" -f $version, $root)
    $arguments = @('/quiet', 'InstallAllUsers=0', "TargetDir=$root", 'Include_pip=1',
                   'Include_launcher=0', 'PrependPath=0', 'Shortcuts=0', 'Include_test=0')
    $process = Start-Process -FilePath $installer -ArgumentList $arguments -Wait -PassThru
    Add-Content -LiteralPath $log -Value ("INSTALLER_EXIT {0}" -f $process.ExitCode)
    if ($process.ExitCode -notin @(0, 3010)) {
        throw ("Python installer returned exit code {0}." -f $process.ExitCode)
    }

    $python = Join-Path $root 'python.exe'
    if (-not (Test-Path -LiteralPath $python)) { throw "Installed python.exe not found: $python" }
    & $python -c 'import sys; print(sys.version); assert sys.version_info >= (3,10)'
    if ($LASTEXITCODE -ne 0) { throw 'Installed Python failed version verification.' }

    & $python -m pip --version *> $null
    if ($LASTEXITCODE -ne 0) {
        Add-Content -LiteralPath $log -Value 'PIP_RECOVERY ensurepip'
        & $python -m ensurepip --upgrade
        & $python -m pip --version *> $null
    }
    if ($LASTEXITCODE -ne 0) {
        Add-Content -LiteralPath $log -Value 'PIP_RECOVERY official get-pip.py'
        $getPip = Join-Path $env:TEMP 'AJ-get-pip.py'
        Invoke-WebRequest -Uri 'https://bootstrap.pypa.io/get-pip.py' -OutFile $getPip -UseBasicParsing -TimeoutSec 180
        & $python $getPip --disable-pip-version-check
        if ($LASTEXITCODE -ne 0) { throw 'Official get-pip.py recovery failed.' }
        & $python -m pip --version
        if ($LASTEXITCODE -ne 0) { throw 'pip verification failed after recovery.' }
    }

    $scripts = Join-Path $root 'Scripts'
    $oldPath = [Environment]::GetEnvironmentVariable('Path', 'User')
    $parts = @($oldPath -split ';' | Where-Object { $_ })
    foreach ($entry in @($root, $scripts)) {
        if (-not ($parts | Where-Object { $_.TrimEnd('\') -ieq $entry.TrimEnd('\') })) { $parts += $entry }
    }
    [Environment]::SetEnvironmentVariable('Path', ($parts -join ';'), 'User')
    Add-Content -LiteralPath $log -Value ("SUCCESS {0}; Python={1}" -f (Get-Date), $python)
    Write-Output "AJ_PYTHON=$python"
    $script:AJExitCode = 0
    return
}
catch {
    Add-Content -LiteralPath $log -Value ("ERROR {0}; {1}" -f (Get-Date), ($_ | Out-String))
    Write-Host ("Python bootstrap error: " + $_.Exception.Message) -ForegroundColor Red
    $script:AJExitCode = 1
    return
}
}

function Invoke-AJDeploy {
    param(
        [Parameter(Mandatory=$true)][string]$PythonPath,
        [string]$PythonArgs = "",
        [Parameter(Mandatory=$true)][string]$KitDir,
        [Parameter(Mandatory=$true)][ValidateSet("1","2","3")][string]$Mode
    )
$ErrorActionPreference = "Stop"
Set-Location -LiteralPath $KitDir
$engine = Join-Path $KitDir "Run-AJ-Production-Win-Deploy.py"
if (-not (Test-Path -LiteralPath $engine -PathType Leaf)) {
    throw "Deployment engine is missing: $engine"
}
if ($PythonPath -match '(?i)py\.exe$') {
    & $PythonPath -3 $engine --mode $Mode
} else {
    & $PythonPath $engine --mode $Mode
}
$script:AJExitCode = $LASTEXITCODE
return
}

function Invoke-AJPromote {
    param([Parameter(Mandatory=$true)][string]$Config)
$ErrorActionPreference = 'Stop'
$c = Get-Content -LiteralPath $Config -Raw | ConvertFrom-Json
$stage = [IO.Path]::GetFullPath($c.stage)
$dest = [IO.Path]::GetFullPath($c.destination)
$backup = [string]$c.backup
if (-not (Test-Path -LiteralPath (Join-Path $stage 'dist\index.html'))) { throw "Staged production build missing: $stage" }
$parent = Split-Path -Parent $dest
New-Item -ItemType Directory -Force -Path $parent | Out-Null
if (Test-Path -LiteralPath $dest) {
  if (-not $backup) { throw "Destination exists but no backup path was approved: $dest" }
  if (Test-Path -LiteralPath $backup) { throw "Backup path already exists: $backup" }
  Move-Item -LiteralPath $dest -Destination $backup
}
try { Move-Item -LiteralPath $stage -Destination $dest }
catch {
  if ($backup -and (Test-Path -LiteralPath $backup) -and -not (Test-Path -LiteralPath $dest)) { Move-Item -LiteralPath $backup -Destination $dest }
  throw
}
Write-Host "Installed production build: $dest" -ForegroundColor Green
if ($backup) { Write-Host "Previous installation backup: $backup" }
$script:AJExitCode = 0
}


try {
    switch ($Action) {
        'Menu' {
            Invoke-AJMenu
            exit 0
        }
        'Dependencies' {
            Invoke-AJWindowsDependencies -Source $Source -LogFile $LogFile
            exit $script:AJExitCode
        }
        'Build' {
            Invoke-AJWindowsBuild -Source $Source -LogFile $LogFile -NetworkConfigPath $NetworkConfigPath
            exit $script:AJExitCode
        }
        'RestartProxy' {
            Invoke-AJRestartProxy -ProxyRoot $ProxyRoot -BackendPort $BackendPort -TimeoutSeconds $TimeoutSeconds
            exit $script:AJExitCode
        }
        'RollbackProxy' {
            Invoke-AJRollbackProxy -ProxyRoot $ProxyRoot
            exit $script:AJExitCode
        }
        'InstallPython' {
            Invoke-AJInstallPython
            exit $script:AJExitCode
        }
        'Deploy' {
            Invoke-AJDeploy -PythonPath $PythonPath -PythonArgs $PythonArgs -KitDir $KitDir -Mode $Mode
            exit $script:AJExitCode
        }
        'Promote' {
            Invoke-AJPromote -Config $Config
            exit $script:AJExitCode
        }
    }
} catch {
    Write-Host ("AJ deployment action '$Action' failed: " + $_.Exception.Message) -ForegroundColor Red
    exit 1
}
