# ============================================================
# AJ Institutional - Automatic Git Update
# Repository: C:\AI-Institutional
#
# Usage:
#   powershell -ExecutionPolicy Bypass -File C:\AI-Institutional\server\utils\gitupdate.org.ps1
#
# Designed for:
#   - Manual daily updates
#   - Windows Task Scheduler every 4 hours
#
# IMPORTANT:
#   This script NEVER stores GitHub passwords or PATs.
#   Git Credential Manager / Windows Git credentials handle auth.
# ============================================================

$ErrorActionPreference = "Stop"

$Repo = "C:\AI-Institutional"
$Branch = "main"
$Remote = "origin"
$LogDirectory = Join-Path $Repo "git-logs"

New-Item -ItemType Directory -Force -Path $LogDirectory | Out-Null

$Timestamp = Get-Date -Format "yyyy-MM-dd_HH-mm-ss"
$LogFile = Join-Path $LogDirectory "gitupdate_$Timestamp.log"

Start-Transcript -Path $LogFile -Append | Out-Null

try {

    Set-Location $Repo

    Write-Host ""
    Write-Host "============================================================" -ForegroundColor Cyan
    Write-Host " AJ INSTITUTIONAL - GIT UPDATE" -ForegroundColor Cyan
    Write-Host "============================================================" -ForegroundColor Cyan
    Write-Host ""

    # --------------------------------------------------------
    # 1. Repository verification
    # --------------------------------------------------------

    Write-Host "[1/9] Repository verification" -ForegroundColor Yellow

    $Root = git rev-parse --show-toplevel

    if ($Root -ne "C:/AI-Institutional" -and $Root -ne "C:\AI-Institutional") {
        throw "Wrong Git repository detected: $Root"
    }

    $CurrentBranch = git branch --show-current

    if ($CurrentBranch -ne $Branch) {
        Write-Host "Current branch is '$CurrentBranch'. Switching to '$Branch'..." -ForegroundColor Yellow
        git checkout $Branch
    }

    Write-Host "Repository : $Repo" -ForegroundColor Green
    Write-Host "Branch     : $Branch" -ForegroundColor Green

    # --------------------------------------------------------
    # 2. Remote verification
    # --------------------------------------------------------

    Write-Host ""
    Write-Host "[2/9] Remote verification" -ForegroundColor Yellow

    $RemoteUrl = git remote get-url $Remote

    if ($RemoteUrl -ne "https://github.com/ajayrayaprolu/aj-institutional-trading-platform.git") {
        throw "Unexpected Git remote: $RemoteUrl"
    }

    Write-Host "Remote : $RemoteUrl" -ForegroundColor Green

    # --------------------------------------------------------
    # 3. Pull latest remote changes
    # --------------------------------------------------------

    Write-Host ""
    Write-Host "[3/9] Synchronizing with GitHub" -ForegroundColor Yellow

    git fetch $Remote $Branch

    # If the remote already contains commits, update safely.
    $RemoteCommit = git rev-parse "$Remote/$Branch" 2>$null

    if ($LASTEXITCODE -eq 0 -and $RemoteCommit) {

        $LocalCommit = git rev-parse HEAD 2>$null

        if ($LASTEXITCODE -eq 0 -and $LocalCommit) {

            $AheadBehind = git rev-list --left-right --count "$Remote/$Branch...HEAD"

            $Parts = $AheadBehind -split "\s+"

            $Behind = [int]$Parts[0]
            $Ahead = [int]$Parts[1]

            Write-Host "Behind : $Behind" -ForegroundColor Gray
            Write-Host "Ahead  : $Ahead" -ForegroundColor Gray

            if ($Behind -gt 0) {
                Write-Host "Pulling remote changes..." -ForegroundColor Yellow
                git pull --rebase $Remote $Branch
            }
        }
    }
    else {
        Write-Host "Remote branch does not exist yet. First push will create it." -ForegroundColor Gray
    }

    # --------------------------------------------------------
    # 4. Production build
    # --------------------------------------------------------

    Write-Host ""
    Write-Host "[4/9] Running production build" -ForegroundColor Yellow

    npm run build

    if ($LASTEXITCODE -ne 0) {
        throw "Production build failed. Nothing will be committed or pushed."
    }

    Write-Host "Production build: PASS" -ForegroundColor Green

    # --------------------------------------------------------
    # 5. Stage repository changes
    # --------------------------------------------------------

    Write-Host ""
    Write-Host "[5/9] Staging changes" -ForegroundColor Yellow

    git add .

    if ($LASTEXITCODE -ne 0) {
        throw "git add failed."
    }

    $Staged = @(git diff --cached --name-only)

    if ($Staged.Count -eq 0) {
        Write-Host "No changes to commit." -ForegroundColor Green
        Write-Host ""
        Write-Host "Repository is already synchronized." -ForegroundColor Green
        exit 0
    }

    Write-Host "Staged files: $($Staged.Count)" -ForegroundColor Green

    # --------------------------------------------------------
    # 6. Final security / artifact audit
    # --------------------------------------------------------

    Write-Host ""
    Write-Host "[6/9] Security and generated-artifact audit" -ForegroundColor Yellow

    $Bad = @(
        $Staged | Where-Object {

            $_ -match '(^|/)(certs/|\.env($|\.)|.*session.*\.json$|.*token.*\.json$|.*secret.*\.json$|.*credential.*\.json$|.*credentials.*\.json$|.*\.pem$|.*\.key$|.*\.p12$|.*\.pfx$|.*\.db($|-shm|-wal)$)' -or

            $_ -match '(^|/)data/candle-cache/' -or

            $_ -match '(^|/)data/contract-master\.json$' -or

            $_ -match '(^|/)server/fyers/data/' -or

            $_ -match '(^|/)gitupdate\.ps1$' -and
            $_ -notmatch '^gitupdate\.ps1$' -or

            $_ -match '\.bak$' -or
            $_ -match '\.zip$' -or
            $_ -match 'phase4-ob-build' -or
            $_ -match 'phase4-ob-build-esm' -or
            $_ -match '(^|/)R[1-5]_.*\.test\.ts$' -or
            $_ -match '(^|/)(desktop\.ini|Thumbs\.db)$'
        }
    )

    if ($Bad.Count -gt 0) {

        Write-Host ""
        Write-Host "SECURITY AUDIT FAILED." -ForegroundColor Red
        Write-Host ""
        Write-Host "The following files must NOT be committed:" -ForegroundColor Red

        $Bad | ForEach-Object {
            Write-Host "  $_" -ForegroundColor Red
        }

        Write-Host ""
        Write-Host "No commit or push will be performed." -ForegroundColor Red

        git reset

        throw "Sensitive/generated files detected."
    }

    Write-Host "Security audit: PASS" -ForegroundColor Green

    # --------------------------------------------------------
    # 7. Show commit summary
    # --------------------------------------------------------

    Write-Host ""
    Write-Host "[7/9] Commit summary" -ForegroundColor Yellow

    git diff --cached --stat

    Write-Host ""
    Write-Host "Changed files:" -ForegroundColor Yellow

    $Staged |
        Select-Object -First 25 |
        ForEach-Object {
            Write-Host "  $_" -ForegroundColor Gray
        }

    if ($Staged.Count -gt 25) {
        Write-Host "  ... and $($Staged.Count - 25) more files" -ForegroundColor Gray
    }

    # --------------------------------------------------------
    # 8. Commit
    # --------------------------------------------------------

    Write-Host ""
    Write-Host "[8/9] Creating Git commit" -ForegroundColor Yellow

    $CommitMessage = "chore: update AJ Institutional"

    git commit -m $CommitMessage

    if ($LASTEXITCODE -ne 0) {
        throw "Git commit failed."
    }

    Write-Host ""
    Write-Host "Commit created successfully." -ForegroundColor Green

    # --------------------------------------------------------
    # 9. Verify commit and push
    # --------------------------------------------------------

    Write-Host ""
    Write-Host "[9/9] Verifying commit and pushing to GitHub" -ForegroundColor Yellow

    Write-Host ""
    Write-Host "--- Latest commit ---" -ForegroundColor Cyan

    git log -1 --oneline

    Write-Host ""
    Write-Host "--- Working tree ---" -ForegroundColor Cyan

    git status --short

    $Remaining = @(git status --short)

    if ($Remaining.Count -gt 0) {
        Write-Host ""
        Write-Host "WARNING: working tree is not completely clean." -ForegroundColor Yellow
        $Remaining | ForEach-Object {
            Write-Host $_ -ForegroundColor Yellow
        }
    }

    Write-Host ""
    Write-Host "--- Pushing to GitHub ---" -ForegroundColor Cyan

    git push -u $Remote $Branch

    if ($LASTEXITCODE -ne 0) {
        throw "Git push failed. The commit exists locally but was NOT confirmed on GitHub."
    }

    Write-Host ""
    Write-Host "============================================================" -ForegroundColor Green
    Write-Host " GIT UPDATE SUCCESSFUL" -ForegroundColor Green
    Write-Host "============================================================" -ForegroundColor Green
    Write-Host ""
    Write-Host "Repository : $Repo" -ForegroundColor Green
    Write-Host "Branch     : $Branch" -ForegroundColor Green
    Write-Host "Remote     : $RemoteUrl" -ForegroundColor Green
    Write-Host "Commit     : $CommitMessage" -ForegroundColor Green
    Write-Host "Time       : $(Get-Date)" -ForegroundColor Green
    Write-Host ""

}
catch {

    Write-Host ""
    Write-Host "============================================================" -ForegroundColor Red
    Write-Host " GIT UPDATE FAILED" -ForegroundColor Red
    Write-Host "============================================================" -ForegroundColor Red
    Write-Host ""
    Write-Host $_.Exception.Message -ForegroundColor Red
    Write-Host ""
    Write-Host "NO FURTHER ACTION WAS TAKEN." -ForegroundColor Red
    Write-Host "Review the log:" -ForegroundColor Yellow
    Write-Host $LogFile -ForegroundColor Yellow
    Write-Host ""

    exit 1
}
finally {

    try {
        Stop-Transcript | Out-Null
    }
    catch {
        # Ignore transcript shutdown errors.
    }
}
