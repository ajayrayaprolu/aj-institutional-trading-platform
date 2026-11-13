# AJ Institutional - ONE-TIME CLEAN HISTORY + FRESH SYNC
# Run:
# pwsh -ExecutionPolicy Bypass -File "$env:USERPROFILE\Downloads\AJ-Fresh-Cleanup-And-Sync.ps1"
#
# Preserves safe local source changes, removes sensitive/runtime/backup paths
# from all GitHub main history, force-pushes main with a lease, creates a fresh
# clone, reapplies safe changes, builds, then optionally commits/pushes them.
# It deliberately DOES NOT remove every folder named "data": src/data source
# code such as SymbolMaster.ts is retained.
# Stop AlgoHome/backend before running. Keep the generated private backup offline.

[CmdletBinding()]
param(
    [string]$Repo = "C:\AI-Institutional",
    [string]$RemoteUrl = "https://github.com/ajayrayaprolu/ajindicator.git",
    [string]$Branch = "main",
    [string]$FreshRepo = "C:\AI-Institutional-FRESH"
)
$ErrorActionPreference = "Stop"
$script:BackupRoot = $null

function Fail([string]$Message) { throw $Message }

function Run-Git {
    param(
        [Parameter(Mandatory=$true)][string]$Directory,
        [Parameter(Mandatory=$true)][string[]]$GitArguments,
        [switch]$AllowFailure
    )
    # Do not name this parameter $Args: PowerShell reserves $args as an
    # automatic variable, which caused the previous script to invoke only
    # "git -C <directory>" with no Git subcommand.
    $result = & git -C $Directory @GitArguments 2>&1
    $code = $LASTEXITCODE
    if ($result) { $result | ForEach-Object { Write-Host $_ } }
    if ($code -ne 0 -and -not $AllowFailure) {
        Fail "Git failed (exit $code): git -C `"$Directory`" $($GitArguments -join ' ')"
    }
    return $result
}

function Get-RemoteOid {
    $r = & git ls-remote $RemoteUrl "refs/heads/$Branch" 2>&1
    if ($LASTEXITCODE -ne 0 -or -not $r) { Fail "Unable to read remote branch $Branch." }
    return (($r | Select-Object -First 1).ToString() -split '\s+')[0]
}

function Is-ProtectedPath([string]$Path) {
    $p = $Path.Replace("\", "/")
    $patterns = @(
        '(?i)(^|/)(\.backup|backup|backups)(/|$)',
        '(?i)(^|/)(git-logs|logs|\.logs|diagnostics|diagnostic)(/|$)',
        '(?i)(^|/)(server/UIauth/data|server/brokerexecution/data|server/strategystore/data|server/fyers/data)(/|$)',
        '(?i)(^|/)(apikyes|apikey|apikeys|api_keys)\.txt$',
        '(?i)(^|/)broker-config\.json$',
        '(?i)(^|/)\.env($|\.)',
        '(?i)(^|/)[^/]*(session|token|secret|credential)[^/]*\.(json|txt)$',
        '(?i)\.(sqlite|sqlite3|db|mdb|realm)(-|$|\.)',
        '(?i)(-wal|-shm|-journal)$',
        '(?i)\.(pem|key|p12|pfx|jks|keystore)$',
        '(?i)\.(bak|backup|old|orig|swp|swo)$',
        '(?i)(^|/)audit/session-audit-[^/]+\.txt$',
        '(?i)(^|/)[^/]*(diagnostic|execution-scope|broker-login-flow)[^/]*\.(txt|log)$'
    )
    foreach ($pattern in $patterns) { if ($p -match $pattern) { return $true } }
    return $false
}

function Write-GitDiffPatch([string]$Directory, [string[]]$GitArgs, [string]$Destination) {
    $output = & git -C $Directory @GitArgs 2>&1
    $exitCode = $LASTEXITCODE
    # git diff returns 1 when differences exist; that is normal and means
    # the patch contains changes. Only exit codes above 1 are actual errors.
    if ($exitCode -gt 1) { Fail "Could not create safe local preservation patch (git diff exit $exitCode)." }
    [IO.File]::WriteAllText($Destination, (($output | Out-String)), ([System.Text.UTF8Encoding]::new($false)))
}

function Get-Exclusions {
    return @(
        ':(exclude,glob)**/.backup/**',':(exclude,glob).backup/**',
        ':(exclude,glob)**/backup/**',':(exclude,glob)backup/**',
        ':(exclude,glob)**/backups/**',':(exclude,glob)backups/**',
        ':(exclude,glob)**/git-logs/**',':(exclude,glob)**/logs/**',
        ':(exclude,glob)**/.logs/**',':(exclude,glob)**/diagnostics/**',
        ':(exclude,glob)**/diagnostic/**',
        ':(exclude,glob)server/UIauth/data/**',
        ':(exclude,glob)server/brokerexecution/data/**',
        ':(exclude,glob)server/strategystore/data/**',
        ':(exclude,glob)server/fyers/data/**',
        ':(exclude,glob)**/apikyes.txt',':(exclude,glob)**/apikey.txt',
        ':(exclude,glob)**/apikeys.txt',':(exclude,glob)**/api_keys.txt',
        ':(exclude,glob)**/broker-config.json',
        ':(exclude,glob)**/.env',':(exclude,glob)**/.env.*',
        ':(exclude,glob)**/*session*.json',':(exclude,glob)**/*token*.json',
        ':(exclude,glob)**/*secret*.json',':(exclude,glob)**/*credential*.json',
        ':(exclude,glob)**/*session*.txt',':(exclude,glob)**/*token*.txt',
        ':(exclude,glob)**/*secret*.txt',':(exclude,glob)**/*credential*.txt',
        ':(exclude,glob)**/*.sqlite',':(exclude,glob)**/*.sqlite-*',
        ':(exclude,glob)**/*.db',':(exclude,glob)**/*.db-*',
        ':(exclude,glob)**/*.mdb',':(exclude,glob)**/*.realm',
        ':(exclude,glob)**/*-wal',':(exclude,glob)**/*-shm',':(exclude,glob)**/*-journal',
        ':(exclude,glob)**/*.pem',':(exclude,glob)**/*.key',
        ':(exclude,glob)**/*.p12',':(exclude,glob)**/*.pfx',
        ':(exclude,glob)**/*.bak',':(exclude,glob)**/*.backup',
        ':(exclude,glob)**/gitupdate.ps1'
    )
}

function Get-ObjectPaths([string]$Directory) {
    $lines = & git -C $Directory rev-list --objects --all 2>&1
    if ($LASTEXITCODE -ne 0) { Fail "Could not inspect rewritten history." }
    $paths = @()
    foreach ($line in $lines) {
        $s = $line.ToString()
        if ($s -match '^[0-9a-f]{40,64}\s+(.+)$') { $paths += $Matches[1] }
    }
    return $paths
}

try {
    Write-Host "`n============================================================" -ForegroundColor Cyan
    Write-Host " AJ INSTITUTIONAL - FRESH CLEANUP AND SYNC" -ForegroundColor Cyan
    Write-Host "============================================================" -ForegroundColor Cyan

    if (-not (Get-Command git -ErrorAction SilentlyContinue)) { Fail "Git is not installed or not on PATH." }
    if (-not (Test-Path -LiteralPath $Repo -PathType Container)) { Fail "Repository not found: $Repo" }
    $Repo = (Resolve-Path -LiteralPath $Repo).Path
    $root = ((Run-Git $Repo @("rev-parse","--show-toplevel") | Out-String).Trim()).Replace("/","\").TrimEnd("\")
    if ($root -ine $Repo.TrimEnd("\")) { Fail "Unexpected repository root: $root" }
    $branchNow = (Run-Git $Repo @("branch","--show-current") | Out-String).Trim()
    if ($branchNow -ne $Branch) { Fail "Current branch is '$branchNow'; expected '$Branch'." }
    $actualRemote = (Run-Git $Repo @("remote","get-url","origin") | Out-String).Trim()
    if ($actualRemote.TrimEnd("/") -ine $RemoteUrl.TrimEnd("/")) { Fail "Remote URL mismatch: $actualRemote" }
    if ((Test-Path (Join-Path $Repo ".git\rebase-merge")) -or (Test-Path (Join-Path $Repo ".git\rebase-apply"))) {
        Fail "An unfinished rebase exists. This script will not guess how to resolve it. Preserve the repository and resolve/abort it first."
    }
    if (Test-Path (Join-Path $Repo ".git\MERGE_HEAD")) { Fail "An unfinished merge exists. Resolve/abort it first." }
    if (Test-Path -LiteralPath $FreshRepo) { Fail "Fresh destination already exists: $FreshRepo. This script will not overwrite it." }

    $filterHelp = & git filter-repo -h 2>&1
    if (($filterHelp -join "`n") -notmatch 'sensitive-data-removal') { Fail "git-filter-repo with --sensitive-data-removal is required." }

    Write-Host "[1/9] Fetching GitHub and preserving local-only source work..." -ForegroundColor Yellow
    Run-Git $Repo @("fetch","origin",$Branch) | Out-Null
    $remoteOid = Get-RemoteOid
    $localOid = (Run-Git $Repo @("rev-parse","HEAD") | Out-String).Trim()
    $baseOid = (Run-Git $Repo @("merge-base","HEAD","origin/$Branch") | Out-String).Trim()
    if (-not $baseOid) { Fail "Local and remote histories have no merge base; automatic preservation is unsafe." }

    $script:BackupRoot = Join-Path $env:LOCALAPPDATA ("AJ-FreshGitSync\" + (Get-Date -Format "yyyyMMdd-HHmmss"))
    New-Item -ItemType Directory -Path $script:BackupRoot -Force | Out-Null
    $commitPatch = Join-Path $script:BackupRoot "local-commits-safe.patch"
    $workingPatch = Join-Path $script:BackupRoot "working-tree-safe.patch"
    $untrackedRoot = Join-Path $script:BackupRoot "untracked-safe"
    New-Item -ItemType Directory -Path $untrackedRoot -Force | Out-Null
    $exclude = Get-Exclusions
    Write-GitDiffPatch $Repo (@("diff","--binary",$baseOid,$localOid,"--",".") + $exclude) $commitPatch
    Write-GitDiffPatch $Repo (@("diff","--binary","HEAD","--",".") + $exclude) $workingPatch

    $untracked = & git -C $Repo ls-files --others --exclude-standard 2>&1
    if ($LASTEXITCODE -ne 0) { Fail "Could not list untracked files." }
    foreach ($item in $untracked) {
        $rel = $item.ToString().Replace("\","/")
        if (-not $rel -or (Is-ProtectedPath $rel)) { continue }
        $src = Join-Path $Repo ($rel.Replace("/",[IO.Path]::DirectorySeparatorChar))
        if (Test-Path -LiteralPath $src -PathType Leaf) {
            $dst = Join-Path $untrackedRoot ($rel.Replace("/",[IO.Path]::DirectorySeparatorChar))
            New-Item -ItemType Directory -Path (Split-Path -Parent $dst) -Force | Out-Null
            Copy-Item -LiteralPath $src -Destination $dst -Force
        }
    }

    Write-Host "[2/9] Creating private mirror and rollback bundle..." -ForegroundColor Yellow
    $mirror = Join-Path $script:BackupRoot "ajindicator.git"
    & git clone --mirror $RemoteUrl $mirror
    if ($LASTEXITCODE -ne 0) { Fail "Mirror clone failed; GitHub was not changed." }
    $bundle = Join-Path $script:BackupRoot "PRIVATE-ORIGINAL-HISTORY.bundle"
    & git -C $mirror bundle create $bundle --all
    if ($LASTEXITCODE -ne 0) { Fail "Could not create private rollback bundle." }
    Write-Host "Private backup: $bundle" -ForegroundColor Yellow
    Write-Host "Keep this bundle offline/private; it contains the old sensitive history." -ForegroundColor Yellow

    Write-Host "[3/9] Removing sensitive/runtime/backup paths from all main history..." -ForegroundColor Yellow
    $globs = @(
        ".backup/**","**/.backup/**","backup/**","**/backup/**","backups/**","**/backups/**",
        "server/UIauth/data/**","server/brokerexecution/data/**","server/strategystore/data/**","server/fyers/data/**",
        "apikyes.txt","**/apikyes.txt","**/apikey.txt","**/apikeys.txt","**/api_keys.txt",
        "**/broker-config.json","**/.env","**/.env.*",
        "**/*session*.json","**/*token*.json","**/*secret*.json","**/*credential*.json",
        "**/*session*.txt","**/*token*.txt","**/*secret*.txt","**/*credential*.txt",
        "**/*.sqlite","**/*.sqlite-*","**/*.db","**/*.db-*","**/*.mdb","**/*.realm",
        "**/*-wal","**/*-shm","**/*-journal",
        "**/*.pem","**/*.key","**/*.p12","**/*.pfx",
        "**/*.bak","**/*.backup","**/*.old","**/*.orig",
        "git-logs/**","**/git-logs/**","**/logs/**","**/.logs/**",
        "**/diagnostics/**","**/diagnostic/**",
        "audit/session-audit-*.txt","**/audit/session-audit-*.txt",
        "**/*Diagnostic*.txt","**/*diagnostic*.txt"
    )
    $filterArgs = @("filter-repo","--sensitive-data-removal","--force","--invert-paths")
    foreach ($glob in $globs) { $filterArgs += @("--path-glob",$glob) }
    & git -C $mirror @filterArgs
    if ($LASTEXITCODE -ne 0) { Fail "History rewrite failed; no force-push was performed." }

    $remotes = & git -C $mirror remote 2>&1
    if ($LASTEXITCODE -eq 0 -and ($remotes -contains "origin")) { & git -C $mirror remote remove origin }
    & git -C $mirror remote add origin $RemoteUrl
    if ($LASTEXITCODE -ne 0) { Fail "Could not restore origin remote in cleaned mirror." }

    Write-Host "[4/9] Auditing rewritten history..." -ForegroundColor Yellow
    $left = @(Get-ObjectPaths $mirror | Where-Object { Is-ProtectedPath $_ } | Sort-Object -Unique)
    if ($left.Count -gt 0) {
        $left | Select-Object -First 60 | ForEach-Object { Write-Host "  $_" -ForegroundColor Red }
        Fail "Protected paths remain after rewrite. No force-push was performed."
    }
    Write-Host "History path audit: PASS" -ForegroundColor Green

    Write-Host "[5/9] Confirming GitHub main has not changed..." -ForegroundColor Yellow
    if ((Get-RemoteOid) -ne $remoteOid) { Fail "GitHub main changed during cleanup. No force-push was performed." }

    Write-Host "`nTHIS REPLACES THE PUBLIC main BRANCH HISTORY." -ForegroundColor Red
    Write-Host "Remote : $RemoteUrl`nBranch : $Branch`nOld OID: $remoteOid`nBackup : $bundle"
    Write-Host "Safe local changes are preserved under: $script:BackupRoot"
    $answer = Read-Host "Type exactly CLEAN AND REPLACE GITHUB MAIN to continue"
    if ($answer -cne "CLEAN AND REPLACE GITHUB MAIN") { Fail "Confirmation not supplied; GitHub was not changed." }

    Write-Host "[6/9] Force-pushing cleaned history with an exact lease..." -ForegroundColor Yellow
    & git -C $mirror push "--force-with-lease=refs/heads/$Branch`:$remoteOid" origin "refs/heads/$Branch`:refs/heads/$Branch"
    if ($LASTEXITCODE -ne 0) { Fail "Force-push failed. Private backup remains available." }
    Write-Host "Cleaned GitHub main pushed." -ForegroundColor Green

    Write-Host "[7/9] Creating fresh local clone..." -ForegroundColor Yellow
    & git clone --branch $Branch $RemoteUrl $FreshRepo
    if ($LASTEXITCODE -ne 0) { Fail "History cleaned on GitHub, but fresh clone failed. Preservation patches remain backed up." }

    Write-Host "[8/9] Reapplying safe local source changes..." -ForegroundColor Yellow
    foreach ($patch in @($commitPatch,$workingPatch)) {
        if ((Test-Path $patch) -and (Get-Item $patch).Length -gt 0) {
            & git -C $FreshRepo apply --3way --index $patch
            if ($LASTEXITCODE -ne 0) { Fail "Local source patch conflict. Do not discard it; patches remain in $script:BackupRoot." }
        }
    }
    Get-ChildItem -LiteralPath $untrackedRoot -File -Recurse | ForEach-Object {
        $relative = $_.FullName.Substring($untrackedRoot.Length).TrimStart("\")
        $destination = Join-Path $FreshRepo $relative
        New-Item -ItemType Directory -Path (Split-Path -Parent $destination) -Force | Out-Null
        Copy-Item -LiteralPath $_.FullName -Destination $destination -Force
    }

    # Keep the current local updater in the fresh clone if it is not tracked remotely.
    $oldUpdater = Join-Path $Repo "server\utils\gitupdate.ps1"
    $newUpdater = Join-Path $FreshRepo "server\utils\gitupdate.ps1"
    if ((Test-Path $oldUpdater) -and -not (Test-Path $newUpdater)) {
        New-Item -ItemType Directory -Path (Split-Path -Parent $newUpdater) -Force | Out-Null
        Copy-Item $oldUpdater $newUpdater -Force
    }

    $status = & git -C $FreshRepo status --porcelain
    if ($LASTEXITCODE -ne 0) { Fail "Could not inspect fresh clone status." }
    foreach ($line in $status) {
        $s = $line.ToString()
        if ($s.Length -gt 3) {
            $p = $s.Substring(3).Trim('"')
            if (Is-ProtectedPath $p) { Fail "Protected path unexpectedly restored: $p" }
        }
    }

    Write-Host "[9/9] Building and committing safe local source changes..." -ForegroundColor Yellow
    Push-Location $FreshRepo
    try {
        if (Test-Path "package.json") {
            & npm run build
            if ($LASTEXITCODE -ne 0) { Fail "Build failed. Safe source patches remain in $script:BackupRoot." }
        }
        & git add --all
        if ($LASTEXITCODE -ne 0) { Fail "Could not stage safe source changes." }
        $staged = & git diff --cached --name-only
        if ($LASTEXITCODE -ne 0) { Fail "Could not inspect staged changes." }
        $bad = @($staged | Where-Object { Is-ProtectedPath $_.ToString() })
        if ($bad.Count -gt 0) { Fail "Protected files were staged unexpectedly: $($bad -join ', ')" }
        if (@($staged).Count -gt 0) {
            & git diff --cached --stat
            $commitAnswer = Read-Host "Type exactly COMMIT SAFE LOCAL CHANGES to commit and push preserved source changes"
            if ($commitAnswer -cne "COMMIT SAFE LOCAL CHANGES") {
                Fail "GitHub history is clean, but safe local changes were not committed. They remain in $FreshRepo and $script:BackupRoot."
            }
            & git commit -m "chore: restore safe local changes after repository cleanup"
            if ($LASTEXITCODE -ne 0) { Fail "Commit failed in fresh clone." }
            & git push origin $Branch
            if ($LASTEXITCODE -ne 0) { Fail "Commit exists in fresh clone but push failed. Retry from $FreshRepo." }
        } else {
            Write-Host "No additional local source changes to commit." -ForegroundColor Green
        }
    } finally { Pop-Location }

    Write-Host "`n============================================================" -ForegroundColor Green
    Write-Host " CLEANUP AND FRESH SYNC COMPLETED" -ForegroundColor Green
    Write-Host "============================================================" -ForegroundColor Green
    Write-Host "Fresh repository : $FreshRepo"
    Write-Host "Private backups  : $script:BackupRoot"
    Write-Host "Use the fresh repository for daily gitupdate.ps1 runs."
    Write-Host "Do not push from the old repository; its history is obsolete."
    Write-Host "Rotate exposed API keys and invalidate broker sessions/tokens."
}
catch {
    Write-Host "`n============================================================" -ForegroundColor Red
    Write-Host " CLEANUP STOPPED - CHECKPOINT PRESERVED" -ForegroundColor Red
    Write-Host "============================================================" -ForegroundColor Red
    Write-Host $_.Exception.Message -ForegroundColor Red
    if ($script:BackupRoot) { Write-Host "Preservation/backup directory: $script:BackupRoot" -ForegroundColor Yellow }
    exit 1
}
