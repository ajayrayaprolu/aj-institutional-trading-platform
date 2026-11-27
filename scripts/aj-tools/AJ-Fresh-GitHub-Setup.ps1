# File : scripts/AJ-Fresh-GitHub-Setup.ps1
[CmdletBinding()]
param(
    [string]$ProjectRoot = 'C:\AI-Institutional',
    [string]$RepositoryUrl = 'https://github.com/ajayrayaprolu/aj-institutional-trading-platform.git'
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

function Invoke-Git {
    param([string[]]$GitArgs)
    & git @GitArgs
    if ($LASTEXITCODE -ne 0) {
        throw "Git command failed (exit $LASTEXITCODE): git $($GitArgs -join ' ')"
    }
}

function Get-GitText {
    param([string[]]$GitArgs)
    $result = & git @GitArgs 2>$null
    if ($LASTEXITCODE -ne 0) { return $null }
    return (($result | Out-String).Trim())
}

function Remove-SafeGeneratedContent {
    param([string]$Root)

    # Remove contents only from known generated-log directories; keep directories themselves.
    $logDirs = @(
        (Join-Path $Root 'git-logs'),
        (Join-Path $Root 'logs'),
        (Join-Path $Root 'server\logs'),
        (Join-Path $Root 'server\git-logs')
    )
    foreach ($dir in $logDirs) {
        if (Test-Path -LiteralPath $dir -PathType Container) {
            Get-ChildItem -LiteralPath $dir -Force -File -ErrorAction SilentlyContinue |
                Where-Object { $_.Extension -in @('.log', '.old', '.tmp') -or $_.Name -match '^(gitupdate|reset|sync|diagnostic).*' } |
                Remove-Item -Force -ErrorAction Stop
        }
    }

    # Remove well-known generated build/cache folders only. Never remove node_modules,
    # application data folders, SQLite databases, user files, or source directories.
    $relativeGenerated = @(
        'dist', 'coverage', '.vite', '.cache', '.turbo',
        'server\dist', 'server\coverage', 'server\.cache',
        'client\dist', 'client\coverage', 'client\.cache'
    )
    foreach ($rel in $relativeGenerated) {
        $target = Join-Path $Root $rel
        if (Test-Path -LiteralPath $target -PathType Container) {
            Remove-Item -LiteralPath $target -Recurse -Force -ErrorAction Stop
        }
    }

    # Remove only the obsolete helper scripts generated during the previous Git attempts.
    $utils = Join-Path $Root 'server\utils'
    if (Test-Path -LiteralPath $utils -PathType Container) {
        $obsoletePatterns = @(
            'AJ-Local-Authoritative-GitHub-Reset-v*.ps1',
            'AJ-Institutional-gitupdate-LOCAL-ONLY-v*.ps1',
            'AJ-GitHub-History-Cleanup*.ps1',
            'AJ-GitHub-Comprehensive-Cleanup*.ps1',
            'AJ-Fresh-Cleanup-And-Sync*.ps1'
        )
        foreach ($pattern in $obsoletePatterns) {
            Get-ChildItem -LiteralPath $utils -Filter $pattern -File -ErrorAction SilentlyContinue |
                Remove-Item -Force -ErrorAction Stop
        }
    }

    # Remove obsolete temporary reset checkpoints after the new remote is confirmed.
    $checkpointRoots = @(
        (Join-Path $env:LOCALAPPDATA 'AJ-LocalAuthoritativePush-v2'),
        (Join-Path $env:LOCALAPPDATA 'AJ-LocalAuthoritativePush-v3')
    )
    foreach ($checkpoint in $checkpointRoots) {
        if (Test-Path -LiteralPath $checkpoint -PathType Container) {
            Remove-Item -LiteralPath $checkpoint -Recurse -Force -ErrorAction Stop
        }
    }
}

try {
    Write-Host ''
    Write-Host '============================================================' -ForegroundColor Cyan
    Write-Host ' AJ INSTITUTIONAL - FRESH GITHUB REPOSITORY SETUP' -ForegroundColor Cyan
    Write-Host '============================================================' -ForegroundColor Cyan

    if (-not (Test-Path -LiteralPath $ProjectRoot -PathType Container)) {
        throw "Project folder not found: $ProjectRoot"
    }
    if (-not (Get-Command git -ErrorAction SilentlyContinue)) {
        throw 'Git is not installed or not available in PATH.'
    }
    if (-not (Test-Path -LiteralPath (Join-Path $ProjectRoot '.gitignore') -PathType Leaf)) {
        throw 'The existing .gitignore was not found. No cleanup or Git changes were made.'
    }
    if (-not $RepositoryUrl.StartsWith('https://github.com/ajayrayaprolu/aj-institutional-trading-platform.git')) {
        throw 'RepositoryUrl does not match the approved new repository. Stopped.'
    }

    $oldRemote = $null
    $oldBranch = $null
    $gitDir = Join-Path $ProjectRoot '.git'
    if (Test-Path -LiteralPath $gitDir) {
        $oldRemote = Get-GitText -GitArgs @('-C', $ProjectRoot, 'remote', 'get-url', 'origin')
        $oldBranch = Get-GitText -GitArgs @('-C', $ProjectRoot, 'branch', '--show-current')
    }

    Write-Host "Project: $ProjectRoot"
    Write-Host "New remote: $RepositoryUrl"
    Write-Host "Existing .gitignore: PRESERVED"
    if ($oldRemote) { Write-Host "Previous origin: $oldRemote" }
    if ($oldBranch) { Write-Host "Previous branch: $oldBranch" }
    Write-Host ''
    Write-Host 'This setup will:'
    Write-Host '  - preserve all application source and your existing .gitignore'
    Write-Host '  - remove selected generated logs/caches and obsolete Git helper scripts'
    Write-Host '  - archive the current .git folder locally until the first push verifies'
    Write-Host '  - create a fresh main branch and push one new initial commit'
    Write-Host '  - install server\utils\gitupdate.ps1 for local-only incremental pushes'
    Write-Host ''
    Write-Host 'It will NOT delete application databases, credentials/config files, node_modules, or source files.' -ForegroundColor Yellow
    $confirmation = Read-Host 'Type FRESH PUSH TO NEW PRIVATE REPOSITORY to continue'
    if ($confirmation -cne 'FRESH PUSH TO NEW PRIVATE REPOSITORY') {
        Write-Host 'Cancelled. No changes made.' -ForegroundColor Yellow
        exit 0
    }

    # The repository must be empty. No fetch, pull, merge, or rebase is performed.
    $remoteHeads = & git ls-remote --heads $RepositoryUrl 2>$null
    if ($LASTEXITCODE -ne 0) { throw 'Cannot access the new GitHub repository. Check GitHub sign-in/credential manager and repository URL.' }
    if ($remoteHeads) { throw 'The new GitHub repository is not empty. Remove its starter files on GitHub or use a truly empty repository before continuing.' }

    Write-Host '[1/6] Cleaning selected generated logs and caches...'
    Remove-SafeGeneratedContent -Root $ProjectRoot

    Write-Host '[2/6] Retaining old local Git metadata as a temporary rollback copy...'
    if (Test-Path -LiteralPath $gitDir) {
        $stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
        $gitBackup = Join-Path $env:LOCALAPPDATA "AJ-Institutional-Git-Rollback\$stamp\.git-old"
        $backupParent = Split-Path -Parent $gitBackup
        New-Item -ItemType Directory -Path $backupParent -Force | Out-Null
        Move-Item -LiteralPath $gitDir -Destination $gitBackup -ErrorAction Stop
        Write-Host "Old .git metadata held temporarily at: $gitBackup"
    } else {
        $gitBackup = $null
    }

    Write-Host '[3/6] Initializing a completely fresh local Git repository...'
    Invoke-Git -GitArgs @('-C', $ProjectRoot, 'init', '-b', 'main')
    Invoke-Git -GitArgs @('-C', $ProjectRoot, 'config', 'user.name', 'Ajay Rayaprolu')
    Invoke-Git -GitArgs @('-C', $ProjectRoot, 'config', 'user.email', 'ajay.rayaprolu@gmail.com')
    Invoke-Git -GitArgs @('-C', $ProjectRoot, 'config', 'push.default', 'current')
    Invoke-Git -GitArgs @('-C', $ProjectRoot, 'remote', 'add', 'origin', $RepositoryUrl)

    # Local-only exclusions protect runtime artifacts without changing the user's .gitignore.
    $excludeFile = Join-Path $ProjectRoot '.git\info\exclude'
    @(
        '',
        '# AJ Institutional local runtime protection',
        '*.sqlite', '*.sqlite3', '*.db', '*.db-wal', '*.db-shm',
        '*.sqlite-wal', '*.sqlite-shm', '*.log',
        '.env', '.env.*', '!sample.env', '!*.example', '!*.sample',
        'git-logs/', 'logs/', 'coverage/', 'dist/', 'node_modules/'
    ) | Add-Content -LiteralPath $excludeFile -Encoding UTF8

    Write-Host '[4/6] Staging current project files using the existing .gitignore...'
    Invoke-Git -GitArgs @('-C', $ProjectRoot, 'add', '-A')

    # Enforce protection on already tracked runtime/credential files, but leave local files untouched.
    $staged = & git -C $ProjectRoot diff --cached --name-only
    if ($LASTEXITCODE -ne 0) { throw 'Could not enumerate staged files.' }
    $protected = @($staged | Where-Object {
        $_ -match '(^|/)(\.env($|\.)|node_modules/|dist/|coverage/|git-logs/|logs/)' -or
        $_ -match '\.(sqlite|sqlite3|db|log)(-wal|-shm)?$' -or
        $_ -match '(^|/)id_(rsa|ed25519)$|\.(pem|key|p12|pfx)$'
    })
    foreach ($path in $protected) {
        & git -C $ProjectRoot rm --cached --ignore-unmatch -- "$path" | Out-Null
        if ($LASTEXITCODE -ne 0) { throw "Could not exclude protected path from Git index: $path" }
    }

    # High-confidence credential scan of staged text; report paths only, never values.
    $secretPatterns = @(
        '-----BEGIN (RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----',
        '\bAKIA[0-9A-Z]{16}\b',
        '\bAIza[0-9A-Za-z_\-]{30,}\b',
        '\bgh[pousr]_[A-Za-z0-9]{30,}\b',
        '\bsk-(?:proj-)?[A-Za-z0-9_\-]{30,}\b',
        '\bxox[baprs]-[A-Za-z0-9-]{20,}\b'
    )
    $staged = & git -C $ProjectRoot diff --cached --name-only
    $scanExtensions = @('.js','.jsx','.ts','.tsx','.mjs','.cjs','.json','.txt','.md','.html','.htm','.css','.scss','.yaml','.yml','.xml','.csv','.ps1','.py','.sh','.bat','.cmd','.sql','.toml','.ini','.conf','.config','.properties','.env')
    $hits = New-Object System.Collections.Generic.List[string]
    foreach ($path in $staged) {
        $extension = [IO.Path]::GetExtension($path).ToLowerInvariant()
        if ($extension -and $extension -notin $scanExtensions) { continue }
        $blob = & git -C $ProjectRoot show ":$path" 2>$null
        if ($LASTEXITCODE -ne 0) { throw "Could not read staged content for safety scan: $path" }
        $content = ($blob -join "`n")
        foreach ($pattern in $secretPatterns) {
            if ([regex]::IsMatch($content, $pattern)) {
                $hits.Add($path)
                break
            }
        }
    }
    if ($hits.Count -gt 0) {
        $uniqueHits = @($hits | Sort-Object -Unique)
        throw ("Possible credential material found in staged files: " + ($uniqueHits -join ', ') + '. No commit or push was made. Inspect and redact these files; do not bypass the scan.')
    }

    $count = Get-GitText -GitArgs @('-C', $ProjectRoot, 'diff', '--cached', '--name-only')
    if (-not $count) { throw 'No files are staged. Check the existing .gitignore and local project contents.' }

    Write-Host '[5/6] Creating the fresh initial commit...'
    Invoke-Git -GitArgs @('-C', $ProjectRoot, 'commit', '-m', 'Initial fresh AJ Institutional project commit')

    Write-Host '[6/6] Pushing the new main branch...'
    Invoke-Git -GitArgs @('-C', $ProjectRoot, 'push', '-u', 'origin', 'main')

    $localSha = Get-GitText -GitArgs @('-C', $ProjectRoot, 'rev-parse', 'HEAD')
    $remoteLine = & git ls-remote $RepositoryUrl refs/heads/main
    if ($LASTEXITCODE -ne 0 -or -not $remoteLine) { throw 'Push command completed but remote main could not be verified. Keep the rollback copy.' }
    $remoteSha = (($remoteLine -split '\s+')[0]).Trim()
    if ($localSha -ne $remoteSha) { throw "Remote verification mismatch. Local=$localSha Remote=$remoteSha. Keep rollback copy." }

    # Only after remote SHA matches do we remove old metadata/checkpoints and install the updater.
    if ($gitBackup -and (Test-Path -LiteralPath $gitBackup)) {
        Remove-Item -LiteralPath $gitBackup -Recurse -Force -ErrorAction Stop
    }
    $rollbackRoot = Join-Path $env:LOCALAPPDATA 'AJ-Institutional-Git-Rollback'
    if (Test-Path -LiteralPath $rollbackRoot) {
        Get-ChildItem -LiteralPath $rollbackRoot -Directory -ErrorAction SilentlyContinue |
            Where-Object { $_.FullName -ne (Split-Path -Parent $gitBackup) } |
            Remove-Item -Recurse -Force -ErrorAction SilentlyContinue
    }
    foreach ($checkpoint in @(
        (Join-Path $env:LOCALAPPDATA 'AJ-LocalAuthoritativePush-v2'),
        (Join-Path $env:LOCALAPPDATA 'AJ-LocalAuthoritativePush-v3')
    )) {
        if (Test-Path -LiteralPath $checkpoint) { Remove-Item -LiteralPath $checkpoint -Recurse -Force }
    }

    $updaterPath = Join-Path $ProjectRoot 'server\utils\gitupdate.ps1'
    $updaterDir = Split-Path -Parent $updaterPath
    New-Item -ItemType Directory -Path $updaterDir -Force | Out-Null
    $updater = @'
[CmdletBinding()]
param([string]$ProjectRoot = 'C:\AI-Institutional')
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
function Git([string[]]$A) { & git @A; if ($LASTEXITCODE -ne 0) { throw "Git failed: git $($A -join ' ')" } }
function GitText([string[]]$A) { $x = & git @A 2>$null; if ($LASTEXITCODE -ne 0) { return $null }; return (($x | Out-String).Trim()) }
try {
    if (-not (Test-Path -LiteralPath (Join-Path $ProjectRoot '.git'))) { throw 'Fresh Git repository is not initialized.' }
    $branch = GitText @('-C',$ProjectRoot,'branch','--show-current')
    if ($branch -ne 'main') { throw "Expected branch main; found '$branch'. No sync attempted." }
    $origin = GitText @('-C',$ProjectRoot,'remote','get-url','origin')
    if ($origin -ne 'https://github.com/ajayrayaprolu/aj-institutional-trading-platform.git') { throw "Unexpected origin '$origin'. No sync attempted." }
    $localBefore = GitText @('-C',$ProjectRoot,'rev-parse','HEAD')
    $remote = & git ls-remote $origin refs/heads/main
    if ($LASTEXITCODE -ne 0 -or -not $remote) { throw 'Cannot read remote main. No pull/rebase/stash was attempted.' }
    $remoteBefore = (($remote -split '\s+')[0]).Trim()
    if ($localBefore -ne $remoteBefore) { throw "Local HEAD ($localBefore) differs from GitHub main ($remoteBefore). Stopped safely; no pull, rebase, reset, stash, or checkout." }

    & npm run build
    if ($LASTEXITCODE -ne 0) { throw 'Build failed. Nothing was committed or pushed.' }

    Git @('-C',$ProjectRoot,'add','-A')
    $staged = & git -C $ProjectRoot diff --cached --name-only
    if ($LASTEXITCODE -ne 0) { throw 'Could not inspect staged files.' }
    $protected = @($staged | Where-Object {
        $_ -match '(^|/)(\.env($|\.)|node_modules/|dist/|coverage/|git-logs/|logs/)' -or
        $_ -match '\.(sqlite|sqlite3|db|log)(-wal|-shm)?$' -or
        $_ -match '(^|/)id_(rsa|ed25519)$|\.(pem|key|p12|pfx)$'
    })
    foreach ($p in $protected) { & git -C $ProjectRoot rm --cached --ignore-unmatch -- "$p" | Out-Null; if ($LASTEXITCODE -ne 0) { throw "Could not exclude $p" } }

    $staged = & git -C $ProjectRoot diff --cached --name-only
    $patterns = @('-----BEGIN (RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----','\bAKIA[0-9A-Z]{16}\b','\bAIza[0-9A-Za-z_\-]{30,}\b','\bgh[pousr]_[A-Za-z0-9]{30,}\b','\bsk-(?:proj-)?[A-Za-z0-9_\-]{30,}\b','\bxox[baprs]-[A-Za-z0-9-]{20,}\b')
    $exts = @('.js','.jsx','.ts','.tsx','.mjs','.cjs','.json','.txt','.md','.html','.htm','.css','.scss','.yaml','.yml','.xml','.csv','.ps1','.py','.sh','.bat','.cmd','.sql','.toml','.ini','.conf','.config','.properties','.env')
    $hits = @()
    foreach ($p in $staged) {
        $e = [IO.Path]::GetExtension($p).ToLowerInvariant(); if ($e -and $e -notin $exts) { continue }
        $b = & git -C $ProjectRoot show ":$p" 2>$null; if ($LASTEXITCODE -ne 0) { throw "Could not scan $p" }
        $c = $b -join "`n"
        foreach ($pattern in $patterns) { if ([regex]::IsMatch($c,$pattern)) { $hits += $p; break } }
    }
    if ($hits.Count) { throw ('Possible credential found in: ' + (($hits | Sort-Object -Unique) -join ', ') + '. No push performed.') }

    if (-not $staged -or $staged.Count -eq 0) { Write-Host 'No local changes to push.' -ForegroundColor Green; exit 0 }
    Git @('-C',$ProjectRoot,'commit','-m',('AJ Institutional update ' + (Get-Date -Format 'yyyy-MM-dd HH:mm:ss')))
    Git @('-C',$ProjectRoot,'push','origin','main')
    $localAfter = GitText @('-C',$ProjectRoot,'rev-parse','HEAD')
    $remoteAfter = & git ls-remote $origin refs/heads/main
    if ($LASTEXITCODE -ne 0 -or -not $remoteAfter) { throw 'Could not verify GitHub main after push.' }
    $remoteAfterSha = (($remoteAfter -split '\s+')[0]).Trim()
    if ($localAfter -ne $remoteAfterSha) { throw 'Push verification failed: local and remote SHA differ.' }
    Write-Host "SUCCESS: GitHub main updated to $localAfter" -ForegroundColor Green
}
catch { Write-Host "GIT UPDATE STOPPED: $($_.Exception.Message)" -ForegroundColor Red; exit 1 }
'@
    Set-Content -LiteralPath $updaterPath -Value $updater -Encoding UTF8

    Write-Host ''
    Write-Host '============================================================' -ForegroundColor Green
    Write-Host ' FRESH REPOSITORY PUSH VERIFIED' -ForegroundColor Green
    Write-Host '============================================================' -ForegroundColor Green
    Write-Host "Repository: $RepositoryUrl"
    Write-Host "Branch: main"
    Write-Host "Verified commit: $localSha"
    Write-Host "Daily updater installed: $updaterPath"
    Write-Host 'Old Git metadata and v2/v3 checkpoints removed after successful push.'
    Write-Host 'Application source and existing .gitignore were preserved.'
}
catch {
    Write-Host ''
    Write-Host 'FRESH SETUP STOPPED' -ForegroundColor Red
    Write-Host $_.Exception.Message -ForegroundColor Red
    Write-Host 'No destructive cleanup of application files/databases was performed.' -ForegroundColor Yellow
    Write-Host 'If the old .git folder was already moved, its temporary rollback copy is retained.' -ForegroundColor Yellow
    exit 1
}
