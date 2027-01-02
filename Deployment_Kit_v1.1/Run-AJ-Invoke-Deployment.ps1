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

param(
    [string]$Action = 'Menu',
    [string]$Source,
    [string]$LogFile,
    [string]$NetworkConfigPath,
    [string]$ProxyRoot = 'C:\AI-Institutional',
    [int]$BackendPort = 3001,
    [int]$TimeoutSeconds = 330
)

$ErrorActionPreference = 'Continue'

# ===== WORKER ACTIONS (called by the Python engine; they never show the menu) =====
if ($Action -ne 'Menu') {
    $ErrorActionPreference = 'Stop'
    $script:AJKitRoot = Split-Path -Parent $PSCommandPath
    $script:AJExitCode = 1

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


    try {
        switch ($Action) {
            'Dependencies'  { Invoke-AJWindowsDependencies -Source $Source -LogFile $LogFile }
            'Build'         { Invoke-AJWindowsBuild -Source $Source -LogFile $LogFile -NetworkConfigPath $NetworkConfigPath }
            'RestartProxy'  { Invoke-AJRestartProxy -ProxyRoot $ProxyRoot -BackendPort $BackendPort -TimeoutSeconds $TimeoutSeconds }
            'RollbackProxy' { Invoke-AJRollbackProxy -ProxyRoot $ProxyRoot }
            default         { throw "Unknown deployment action: $Action" }
        }
        exit $script:AJExitCode
    } catch {
        Write-Host ("AJ deployment action '$Action' failed: " + $_.Exception.Message) -ForegroundColor Red
        exit 1
    }
}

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

        $prompt = "Existing AjAlgoHomes installation directory [Enter or DEFAULT = $defaultDir]"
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

    function Update-DeploymentKit {
        param([string]$DeployDir)
        $kitDir = Join-Path $DeployDir 'Deployment_Kit_v1.1'
        $tempDir = Join-Path $DeployDir 'aj-temp'
        Write-Host "Downloading latest deployment kit..."
        New-Item -ItemType Directory -Force -Path $DeployDir | Out-Null
        if (Test-Path -LiteralPath $tempDir) { Remove-Item -LiteralPath $tempDir -Recurse -Force }
        git clone --depth 1 $RepoUrl $tempDir 2>$null
        $fresh = Join-Path $tempDir 'Deployment_Kit_v1.1'
        if (Test-Path -LiteralPath $fresh) {
            New-Item -ItemType Directory -Force -Path $kitDir | Out-Null
            Copy-Item -Path (Join-Path $fresh '*') -Destination $kitDir -Recurse -Force
        } elseif (Test-Path -LiteralPath (Join-Path $kitDir 'Run-AJ-Production-Win-Deploy.py')) {
            Write-AJNote "Kit download failed; using the existing copy in $kitDir"
        } else {
            throw 'The deployment kit could not be downloaded.'
        }
        Remove-Item -LiteralPath $tempDir -Recurse -Force -ErrorAction SilentlyContinue
    }

    function Invoke-PythonDeployment {
        param([string]$Mode, [string]$DeployDir)
        $pythonScript = "$DeployDir\Deployment_Kit_v1.1\Run-AJ-Production-Win-Deploy.py"
        Update-DeploymentKit $DeployDir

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
        $process = Start-Process -FilePath $python -ArgumentList "`"$pythonScript`" --mode $Mode" -NoNewWindow -Wait -PassThru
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

        Update-DeploymentKit $DeployDir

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