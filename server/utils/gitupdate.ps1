# AJ Institutional - safe commit and GitHub push
# Run: cd C:\AI-Institutional; .\server\utils\gitupdate.ps1
$ErrorActionPreference = 'Stop'
$Repo = 'C:\AI-Institutional'
$Branch = 'main'
$Remote = 'origin'
$ExpectedRemote = 'https://github.com/ajayrayaprolu/aj-institutional-trading-platform.git'
$LogDirectory = Join-Path $Repo 'git-logs'

function Invoke-Git([string[]]$GitArgs) {
    & git @GitArgs
    if ($LASTEXITCODE -ne 0) { throw "Git command failed: git $($GitArgs -join ' ')" }
}
function Get-GitText([string[]]$GitArgs) {
    $value = & git @GitArgs
    if ($LASTEXITCODE -ne 0) { throw "Git command failed: git $($GitArgs -join ' ')" }
    return (($value | Out-String).Trim())
}

$transcriptStarted = $false
$logFile = $null
try {
    if (-not (Test-Path -LiteralPath $Repo -PathType Container)) { throw "Repository folder not found: $Repo" }
    New-Item -ItemType Directory -Force -Path $LogDirectory | Out-Null
    $logFile = Join-Path $LogDirectory ("gitupdate_{0}.log" -f (Get-Date -Format 'yyyy-MM-dd_HH-mm-ss'))
    Start-Transcript -Path $logFile -Append | Out-Null
    $transcriptStarted = $true
    Set-Location $Repo

    Write-Host "`n=== AJ INSTITUTIONAL: COMMIT AND GITHUB UPDATE ===" -ForegroundColor Cyan
    $actualRoot = (Get-GitText @('rev-parse','--show-toplevel')) -replace '/', '\'
    $expectedRoot = [System.IO.Path]::GetFullPath($Repo).TrimEnd('\')
    if ($actualRoot.TrimEnd('\') -ine $expectedRoot) { throw "Wrong repository: $actualRoot" }
    $currentBranch = Get-GitText @('branch','--show-current')
    if ($currentBranch -ne $Branch) { throw "Current branch is '$currentBranch'; expected '$Branch'. No branch switch made." }
    $remoteUrl = Get-GitText @('remote','get-url',$Remote)
    if ($remoteUrl.TrimEnd('/') -ne $ExpectedRemote.TrimEnd('/')) { throw "Unexpected origin URL: $remoteUrl" }
    Write-Host "[1/7] Repository, branch and remote verified." -ForegroundColor Green

    Write-Host "`n[2/7] Fetching GitHub and checking history..." -ForegroundColor Yellow
    Invoke-Git @('fetch',$Remote,$Branch)
    $counts = Get-GitText @('rev-list','--left-right','--count',"$Remote/$Branch...HEAD")
    $parts = $counts -split '\s+'
    if ($parts.Count -lt 2) { throw 'Could not calculate local/remote commit difference.' }
    $behind = [int]$parts[0]; $ahead = [int]$parts[1]
    Write-Host "Behind GitHub: $behind | Ahead of GitHub: $ahead"
    if ($behind -gt 0 -and $ahead -gt 0) { throw 'Local and GitHub main have diverged. Stopped safely; no merge/rebase performed.' }
    if ($behind -gt 0) { Invoke-Git @('merge','--ff-only',"$Remote/$Branch") }

    Write-Host "`n[3/7] Production build check..." -ForegroundColor Yellow
    if (Test-Path -LiteralPath (Join-Path $Repo 'package.json')) {
        & npm run build --if-present
        if ($LASTEXITCODE -ne 0) { throw 'Production build failed. No commit or push attempted.' }
        Write-Host 'Build check passed.' -ForegroundColor Green
    } else { Write-Host 'No root package.json; build step skipped.' -ForegroundColor Gray }

    Write-Host "`n[4/7] Staging additions, modifications and deletions..." -ForegroundColor Yellow
    Invoke-Git @('add','-A')
    $stagedText = Get-GitText @('diff','--cached','--name-only')
    $staged = @($stagedText -split "`r?`n" | Where-Object { $_ })

    Write-Host "`n[5/7] Checking staged filenames..." -ForegroundColor Yellow
    $blocked = @($staged | Where-Object {
        (($_ -match '(^|/)\.env($|\.)') -and ($_ -notmatch '\.example$')) -or
        ($_ -match '(^|/)(secrets?|credentials?|private)(/|$)') -or
        ($_ -match '(^|/)[^/]*(token|session|secret|credential|apikey|api[_-]?key)[^/]*\.(json|txt|ya?ml)$') -or
        ($_ -match '\.(sqlite3?|db|mdb|realm)(-|\.|$)') -or
        ($_ -match '\.(pem|key|p12|pfx|jks|keystore)$') -or
        ($_ -match '(^|/)(git-logs|logs|diagnostics|diagnostic|cache|caches|tmp|temp|backups?)/') -or
        ($_ -match '\.(log|trace|wal|shm|journal|bak|backup|old|orig|swp|swo|har)$') -or
        ($_ -match '\.(zip|7z|rar|tgz|gz|dump)$')
    })
    if ($blocked.Count -gt 0) {
        Write-Host 'Blocked paths:' -ForegroundColor Red
        $blocked | ForEach-Object { Write-Host "  $_" -ForegroundColor Red }
        throw 'Sensitive/generated filenames staged. Review .gitignore; no commit or push made.'
    }
    Write-Host "Filename audit passed. Staged paths: $($staged.Count)" -ForegroundColor Green

    if ($staged.Count -eq 0) {
        Write-Host "`n[6/7] No file changes. Verifying latest commit is already on GitHub..." -ForegroundColor Yellow
        $localHash = Get-GitText @('rev-parse','HEAD')
        $remoteHash = Get-GitText @('rev-parse',"$Remote/$Branch")
        if ($localHash -ne $remoteHash) { throw 'Local HEAD differs from origin/main; manual review required.' }
        Invoke-Git @('log','-1','--oneline')
        Write-Host "`n[7/7] Checking final working-tree status..." -ForegroundColor Yellow
        $statusText = Get-GitText @('status','--porcelain')
        if ($statusText) { throw "Working tree is not clean: $statusText" }
        Write-Host "`nALREADY UP TO DATE: all local changes are committed and the same commit is verified on GitHub." -ForegroundColor Green
        Write-Host "Commit: $($localHash.Substring(0,12)) | Push: verified | Working tree: clean" -ForegroundColor Green
    } else {
        Write-Host "`n[6/7] Committing $($staged.Count) changed path(s)..." -ForegroundColor Yellow
        Invoke-Git @('diff','--cached','--stat')
        $message = "chore: update AJ Institutional $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')"
        Invoke-Git @('commit','-m',$message)
        Write-Host "`n[7/7] Pushing and verifying GitHub..." -ForegroundColor Yellow
        Invoke-Git @('push',$Remote,$Branch)
        Invoke-Git @('fetch',$Remote,$Branch)
        $localHash = Get-GitText @('rev-parse','HEAD')
        $remoteHash = Get-GitText @('rev-parse',"$Remote/$Branch")
        if ($localHash -ne $remoteHash) { throw 'origin/main does not match local HEAD after push.' }
        $statusText = Get-GitText @('status','--porcelain')
        if ($statusText) { throw "Push verified, but working tree is not clean: $statusText" }
        Write-Host "`nCOMMIT CREATED AND PUSH VERIFIED." -ForegroundColor Green
        Write-Host "Commit: $($localHash.Substring(0,12)) | Push: verified on origin/main | Working tree: clean" -ForegroundColor Green
    }
    Write-Host "Log: $logFile" -ForegroundColor Gray
}
catch {
    Write-Host "`nGIT UPDATE STOPPED: $($_.Exception.Message)" -ForegroundColor Red
    if ($logFile) { Write-Host "Log: $logFile" -ForegroundColor Yellow }
    exit 1
}
finally {
    if ($transcriptStarted) { try { Stop-Transcript | Out-Null } catch {} }
}
