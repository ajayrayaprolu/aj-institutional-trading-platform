# AJ Institutional - Comprehensive GitHub History Cleanup
# Removes entire runtime/backups/cache/log folders and known secret filenames
# from all reachable branches/tags in a separate mirror. Does NOT touch local repo.
$ErrorActionPreference = "Stop"
$RepoUrl = "https://github.com/ajayrayaprolu/ajindicator.git"
$RepoName = "ajayrayaprolu/ajindicator"
$OpsRoot = "C:\AI-Institutional-Ops\GitHubComprehensiveCleanup"

function Need([string]$Name) {
    if (-not (Get-Command $Name -ErrorAction SilentlyContinue)) {
        throw "Required command not found: $Name"
    }
}
function G([string]$Dir,[string[]]$Args) {
    & git -C $Dir @Args
    if ($LASTEXITCODE -ne 0) { throw "git command failed: $($Args -join ' ')" }
}
function Scan([string]$Dir) {
    & gitleaks git --log-opts="--branches --tags" --redact=100 --no-banner $Dir
    if ($LASTEXITCODE -ne 0) { throw "Gitleaks found one or more secrets. Push blocked." }
}

try {
    Need "git"; Need "gitleaks"
    $filterHelp = (& git filter-repo -h 2>&1 | Out-String)
    if ($filterHelp -notmatch '--sensitive-data-removal') {
        throw "Install git-filter-repo 2.47+: py -m pip install --upgrade --user git-filter-repo"
    }

    $stamp = Get-Date -Format "yyyyMMdd-HHmmss"
    $work = Join-Path $OpsRoot "Run-$stamp"
    $mirror = Join-Path $work "ajindicator.git"
    $verify = Join-Path $work "verify.git"
    New-Item -ItemType Directory -Force $work | Out-Null

    Write-Host "Remote refs before cleanup:" -ForegroundColor Cyan
    & git ls-remote --heads --tags $RepoUrl
    if ($LASTEXITCODE -ne 0) { throw "Cannot inspect GitHub remote." }

    & git clone --mirror $RepoUrl $mirror
    if ($LASTEXITCODE -ne 0) { throw "Mirror clone failed." }

    $bundle = Join-Path $work "PRIVATE-PRE-CLEANUP-HISTORY.bundle"
    G $mirror @("bundle","create",$bundle,"--all")
    Write-Host "Private sensitive-history backup: $bundle" -ForegroundColor Red

    $args = @(
        "filter-repo","--sensitive-data-removal","--force","--invert-paths",
        # User-reported secret files
        "--path","apikyes.txt",
        "--path","apikey.txt",
        "--path-glob","**/apikyes.txt",
        "--path-glob","**/apikey.txt",
        "--path-glob","**/broker-config.json",
        # All persistent application runtime data (includes SQLite and WAL/SHM)
        "--path-glob","**/data/**",
        "--path-glob","**/Data/**",
        # Backups and snapshots
        "--path","backups/",
        "--path-glob","**/backups/**",
        "--path-glob","**/backup/**",
        "--path-glob","**/backup-*/**",
        "--path-glob","**/snapshots/**",
        # Local logs and diagnostics
        "--path","git-logs/",
        "--path",".logs/",
        "--path-glob","**/logs/**",
        "--path-glob","**/diagnostics/**",
        "--path-glob","**/diagnostic/**",
        # Machine-local secrets/configs
        "--path-glob","**/.env",
        "--path-glob","**/.env.*",
        "--path-glob","**/session.json",
        "--path-glob","**/*token*.json",
        "--path-glob","**/*secret*.json",
        "--path-glob","**/*credential*.json",
        "--path-glob","**/*credentials*.json"
    )

    $filterLog = Join-Path $work "filter-repo.log"
    $filterOut = & git -C $mirror @args 2>&1
    $filterExit = $LASTEXITCODE
    $filterOut | Tee-Object -FilePath $filterLog
    if ($filterExit -ne 0) { throw "git-filter-repo failed; no push attempted. See $filterLog" }

    $changedRefs = (& git -C $mirror rev-parse --git-path filter-repo/changed-refs).Trim()
    if (-not [IO.Path]::IsPathRooted($changedRefs)) { $changedRefs = Join-Path $mirror $changedRefs }
    $pullRefs = @()
    if (Test-Path $changedRefs) {
        $pullRefs = @(Get-Content $changedRefs | Where-Object { $_ -match '^refs/pull/.*/head$' })
    }
    $support = Join-Path $work "GITHUB-SUPPORT-DETAILS.txt"
    @(
        "Repository: $RepoName",
        "Affected pull request head refs: $($pullRefs.Count)",
        $pullRefs,
        "",
        "Full filter output: $filterLog"
    ) | Set-Content -Encoding UTF8 $support

    # Restore origin stripped by filter-repo.
    $remoteNames = @(& git -C $mirror remote)
    if ($remoteNames -contains "origin") { G $mirror @("remote","remove","origin") }
    G $mirror @("remote","add","origin",$RepoUrl)

    # Validate all reachable tree paths have been removed.
    $objects = @(& git -C $mirror rev-list --objects --all)
    if ($LASTEXITCODE -ne 0) { throw "Could not read rewritten objects." }

    $remaining = @($objects | Where-Object {
        $_ -match ' (?:.*/)?(apikyes\.txt|apikey\.txt|broker-config\.json|[^/]+\.(sqlite(-.*)?|db(-.*)?))$' -or
        $_ -match ' (?:.*/)?(backups?|snapshots?|diagnostics?|logs?|data)/'
    })
    if ($remaining.Count) {
        $remaining | ForEach-Object { Write-Host $_ }
        throw "Sensitive/runtime paths remain in rewritten history. Push blocked."
    }

    Scan $mirror

    $branchList = @(& git -C $mirror for-each-ref --format="%(refname:short)" refs/heads)
    $tagList = @(& git -C $mirror for-each-ref --format="%(refname:short)" refs/tags)
    Write-Host ""
    Write-Host "CLEANUP PREVIEW PASSED." -ForegroundColor Green
    Write-Host "Branches: $($branchList.Count); tags: $($tagList.Count)"
    Write-Host "Affected GitHub PR refs: $($pullRefs.Count)"
    Write-Host "Support details: $support"
    Write-Host "Private rollback bundle: $bundle"
    Write-Host ""
    Write-Host "This will remove ALL tracked runtime data directories and backups from Git history."
    Write-Host "No local application files have been removed."
    $confirmation = Read-Host "Type PURGE RUNTIME DATA AND BACKUPS FROM $RepoName to force-update GitHub"
    if ($confirmation -cne "PURGE RUNTIME DATA AND BACKUPS FROM $RepoName") {
        Write-Host "Cancelled. GitHub was not changed." -ForegroundColor Yellow
        exit 0
    }

    $pushOut = & git -C $mirror push --force --mirror origin 2>&1
    $pushExit = $LASTEXITCODE
    $pushOut | ForEach-Object { Write-Host $_ }
    if ($pushExit -ne 0) {
        $txt = $pushOut | Out-String
        $hardFail = @($pushOut | Where-Object {
            $_ -match '\[(remote rejected|rejected|remote failure)\]' -and $_ -notmatch 'refs/pull/'
        })
        if (($txt -notmatch 'refs/pull/') -or $hardFail.Count) {
            throw "Mirror push did not complete cleanly. Check branch protection and remote refs. Do not assume success."
        }
        Write-Host "Only read-only GitHub PR refs appear rejected; see GitHub Support details." -ForegroundColor Yellow
    }

    & git clone --mirror $RepoUrl $verify
    if ($LASTEXITCODE -ne 0) { throw "Fresh remote verification clone failed." }
    $remoteObjects = @(& git -C $verify rev-list --objects --all)
    if ($LASTEXITCODE -ne 0) { throw "Could not inspect remote after push." }

    $remoteRemaining = @($remoteObjects | Where-Object {
        $_ -match ' (?:.*/)?(apikyes\.txt|apikey\.txt|broker-config\.json|[^/]+\.(sqlite(-.*)?|db(-.*)?))$' -or
        $_ -match ' (?:.*/)?(backups?|snapshots?|diagnostics?|logs?|data)/'
    })
    if ($remoteRemaining.Count) { throw "Remote still contains targeted paths. Review remote branches/tags." }
    Scan $verify

    Write-Host ""
    Write-Host "REMOTE BRANCH/TAG HISTORY CLEANUP VERIFIED." -ForegroundColor Green
    Write-Host "GitHub Support follow-up file: $support"
    Write-Host "Remember: old clones/forks and GitHub PR refs may still retain copies."
}
catch {
    Write-Host "STOPPED: $($_.Exception.Message)" -ForegroundColor Red
    exit 1
}
