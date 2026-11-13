# AJ Institutional - Safe Git Update (after history rewrite / fresh clone)
$ErrorActionPreference = "Stop"

$Repo = "C:\AI-Institutional"
$Branch = "main"
$Remote = "origin"
$ExpectedRemote = "https://github.com/ajayrayaprolu/ajindicator.git"

function Stop-Safe([string]$Message) {
    throw $Message
}
function Run-Git([string[]]$Args) {
    & git @Args
    if ($LASTEXITCODE -ne 0) { Stop-Safe "Git failed: git $($Args -join ' ')" }
}

try {
    if (-not (Get-Command git -ErrorAction SilentlyContinue)) { Stop-Safe "Git is not installed." }
    if (-not (Get-Command gitleaks -ErrorAction SilentlyContinue)) {
        Stop-Safe "Gitleaks is required. Install it before using this updater."
    }
    if (-not (Test-Path (Join-Path $Repo ".git"))) { Stop-Safe "Repository not found: $Repo" }

    Set-Location $Repo
    $root = (git rev-parse --show-toplevel).Trim().Replace("\","/")
    if ($root -ne "C:/AI-Institutional") { Stop-Safe "Wrong Git root: $root" }

    $branchNow = (git branch --show-current).Trim()
    if ($branchNow -ne $Branch) { Stop-Safe "Expected branch '$Branch', found '$branchNow'." }

    $url = (git remote get-url $Remote).Trim()
    if ($url -ne $ExpectedRemote) { Stop-Safe "Unexpected origin URL: $url" }

    # A post-cleanup fresh clone should no longer show these tracked paths in history.
    $badHistory = @(git log --all --format= --name-only | Where-Object {
        $_ -match '(^|/)(apikyes\.txt|apikey\.txt|broker-config\.json)$'
    } | Sort-Object -Unique)
    if ($badHistory.Count) {
        Stop-Safe "This clone still contains old sensitive-file history. Do not push from it; create a fresh clone from cleaned GitHub."
    }

    git diff --cached --quiet
    if ($LASTEXITCODE -ne 0) { Stop-Safe "Index has pre-staged changes. Review/unstage them deliberately first." }

    Run-Git @("fetch",$Remote,$Branch)
    $counts = (git rev-list --left-right --count "$Remote/$Branch...HEAD").Trim() -split '\s+'
    if ([int]$counts[0] -gt 0 -or [int]$counts[1] -gt 0) {
        Stop-Safe "Local and remote histories differ. Reconcile manually; updater will not merge or rebase automatically."
    }

    # Full working directory scan; no credential values are printed.
    Write-Host "Scanning working directory with Gitleaks..." -ForegroundColor Cyan
    & gitleaks dir --redact=100 --no-banner $Repo
    if ($LASTEXITCODE -ne 0) { Stop-Safe "Working directory secret scan failed. No files staged." }

    Write-Host "Scanning Git history with Gitleaks..." -ForegroundColor Cyan
    & gitleaks git --log-opts="--branches --tags" --redact=100 --no-banner $Repo
    if ($LASTEXITCODE -ne 0) { Stop-Safe "Git history secret scan failed. No files staged." }

    Write-Host "Building application..." -ForegroundColor Cyan
    npm run build
    if ($LASTEXITCODE -ne 0) { Stop-Safe "Build failed. No files staged." }

    Run-Git @("add","-A")
    $staged = @(git diff --cached --name-only)
    if (-not $staged.Count) {
        Write-Host "No changes to commit." -ForegroundColor Green
        exit 0
    }

    # Path-based policy protects data/backups/docs from accidentally being committed.
    $blocked = @($staged | Where-Object {
        $_ -match '(^|/)(backups?|snapshots?|logs?|diagnostics?|cache|caches|tmp|temp|sessions|secrets)/' -or
        $_ -match '(^|/)data/' -or
        $_ -match '(^|/)(apikyes|apikey)\.txt$' -or
        $_ -match '(^|/)broker-config\.json$' -or
        $_ -match '(^|/)\.env($|\.)' -or
        $_ -match '\.(sqlite(-.*)?|db(-.*)?|mdb|realm)$' -or
        $_ -match '\.(pem|key|p12|pfx|zip|7z|rar|tar|tgz|gz|dump|bak|backup|old|orig|swp|swo)$' -or
        $_ -match '(^|/).*?(session|token|secret|credential).*\.json$' -or
        $_ -match '(^|/)gitupdate\.ps1$'
    })

    if ($blocked.Count) {
        git reset --quiet
        Write-Host "Blocked staged paths (only unstaged; local files preserved):" -ForegroundColor Red
        $blocked | ForEach-Object { Write-Host "  $_" }
        Stop-Safe "Repository hygiene policy blocked this commit."
    }

    # Gitleaks checks staged work tree content again before commit.
    & gitleaks dir --redact=100 --no-banner $Repo
    if ($LASTEXITCODE -ne 0) {
        git reset --quiet
        Stop-Safe "Second Gitleaks scan failed. Staged files unstaged; working files preserved."
    }

    Write-Host "Files proposed for commit:" -ForegroundColor Yellow
    $staged | ForEach-Object { Write-Host "  $_" }
    $confirm = Read-Host "Type COMMIT AJ UPDATE to create and push this commit"
    if ($confirm -cne "COMMIT AJ UPDATE") {
        git reset --quiet
        Write-Host "Cancelled. Staged files were unstaged; working files remain." -ForegroundColor Yellow
        exit 0
    }

    Run-Git @("commit","-m","chore: update AJ Institutional")
    Run-Git @("push","-u",$Remote,$Branch)
    Write-Host "Safe update pushed successfully." -ForegroundColor Green
}
catch {
    Write-Host "STOPPED: $($_.Exception.Message)" -ForegroundColor Red
    exit 1
}
