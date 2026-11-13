# AJ Institutional - one-time local-authoritative GitHub reset (v3)
# Builds an isolated temporary Git repository from the LOCAL working tree.
# It never pulls, checks out, rebases, stashes, or restores from GitHub.
# Replaces main with a new root commit, then deletes other user-managed branch/tag refs after confirmation.

[CmdletBinding()]
param(
    [string]$Repo = 'C:\AI-Institutional',
    [string]$RemoteUrl = 'https://github.com/ajayrayaprolu/ajindicator.git',
    [string]$Branch = 'main'
)
$ErrorActionPreference = 'Stop'
$checkpoint = $null
$snapshot = $null

function Stop-Reset([string]$Message) { throw $Message }
function Invoke-Git {
    param([string]$At, [string[]]$GitArguments, [switch]$AllowFailure)
    $out = & git -C $At @GitArguments 2>&1
    $code = $LASTEXITCODE
    if ($out) { $out | ForEach-Object { Write-Host $_ } }
    if ($code -ne 0 -and -not $AllowFailure) {
        Stop-Reset "Git failed (exit $code): git -C `"$At`" $($GitArguments -join ' ')"
    }
    return $out
}
function Get-RemoteMain {
    $out = & git ls-remote $RemoteUrl "refs/heads/$Branch" 2>&1
    if ($LASTEXITCODE -ne 0) { Stop-Reset 'Cannot read GitHub main. No remote changes made.' }
    $line = @($out | Where-Object { $_ -match "\srefs/heads/$([regex]::Escape($Branch))$" } | Select-Object -First 1)
    if ($line.Count -eq 0) { return '' }
    return (($line[0].ToString() -split '\s+')[0])
}
function Get-RemoteExtraRefs {
    $out = & git ls-remote --heads --tags $RemoteUrl 2>&1
    if ($LASTEXITCODE -ne 0) { Stop-Reset 'Cannot enumerate GitHub branches/tags. No remote changes made.' }
    $items = @()
    foreach ($line in $out) {
        $parts = $line.ToString() -split '\s+'
        if ($parts.Count -lt 2) { continue }
        $ref = $parts[1]
        if ($ref.EndsWith('^{}')) { continue }
        if ($ref -eq "refs/heads/$Branch") { continue }
        if ($ref -match '^refs/(heads|tags)/') {
            $items += [pscustomobject]@{ Ref = $ref; Oid = $parts[0] }
        }
    }
    return @($items | Sort-Object Ref)
}
function Add-LocalIgnoreRules {
    $path = Join-Path $Repo '.gitignore'
    $marker = '# AJ LOCAL-ONLY RUNTIME / SECRET EXCLUSIONS'
    $rules = @'

# AJ LOCAL-ONLY RUNTIME / SECRET EXCLUSIONS
**/.backup/
**/backup/
**/backups/
**/logs/
**/git-logs/
**/.logs/
**/diagnostics/
**/diagnostic/
**/*.har
**/*diagnostic*.txt
**/*diagnostic*.log
**/apikyes.txt
**/apikey.txt
**/apikeys.txt
**/api_keys.txt
**/broker-config.json
**/.env
**/.env.*
**/*session*.json
**/*token*.json
**/*secret*.json
**/*credential*.json
**/*session*.txt
**/*token*.txt
**/*secret*.txt
**/*credential*.txt
**/*.sqlite
**/*.sqlite-*
**/*.sqlite3
**/*.db
**/*.db-*
**/*.mdb
**/*.realm
**/*-wal
**/*-shm
**/*-journal
**/*.pem
**/*.key
**/*.p12
**/*.pfx
**/*.jks
**/*.keystore
**/*.bak
**/*.backup
**/*.old
**/*.orig
**/*.swp
**/*.swo
server/UIauth/data/
server/brokerexecution/data/
server/strategystore/data/
server/fyers/data/
server/utils/gitupdate.ps1
server/utils/AJ-Fresh-Cleanup-And-Sync*.ps1
server/utils/AJ-Local-Authoritative-GitHub-Reset*.ps1
server/utils/AJ-GitHub-History-Cleanup*.ps1
server/utils/AJ-GitHub-Comprehensive-Cleanup*.ps1
'@
    $old = if (Test-Path -LiteralPath $path) { [IO.File]::ReadAllText($path) } else { '' }
    if ($old -notmatch [regex]::Escape($marker)) {
        [IO.File]::AppendAllText($path, $rules, [Text.UTF8Encoding]::new($false))
    }
}
function Test-ProtectedPath([string]$Path) {
    $p = $Path.Replace('\','/')
    return (
        $p -match '(?i)(^|/)(\.backup|backup|backups|logs|git-logs|\.logs|diagnostics|diagnostic)(/|$)' -or
        $p -match '(?i)^server/(UIauth/data|brokerexecution/data|strategystore/data|fyers/data)(/|$)' -or
        $p -match '(?i)(^|/)(apikyes|apikeys?|api_keys)\.txt$' -or
        $p -match '(?i)(^|/)broker-config\.json$' -or
        $p -match '(?i)(^|/)\.env($|\.)' -or
        $p -match '(?i)(session|token|secret|credential).*\.(json|txt)$' -or
        $p -match '(?i)\.(sqlite|sqlite3|db|mdb|realm)(-|$|\.)' -or
        $p -match '(?i)(-wal|-shm|-journal)$' -or
        $p -match '(?i)\.(pem|key|p12|pfx|jks|keystore|bak|backup|old|orig|swp|swo|har)$' -or
        $p -match '(?i)(diagnostic|execution-scope|broker-login-flow).*\.(txt|log)$'
    )
}
function Test-IndexSecrets([string]$At, [string[]]$Paths) {
    # Scan the actual staged blob contents via `git show :path`.
    # This avoids git-grep exit-code/regex parsing differences across Git builds.
    $patterns = @(
        'AIza[0-9A-Za-z_-]{25,}',
        'sk-or-v1-[A-Za-z0-9_-]{20,}',
        'sk-(proj-|live-)?[A-Za-z0-9_-]{24,}',
        'AKIA[0-9A-Z]{16}',
        'gh[pousr]_[A-Za-z0-9]{30,}',
        'github_pat_[A-Za-z0-9_]{30,}',
        'xox[baprs]-[A-Za-z0-9-]{20,}',
        '-----BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY-----',
        '(api[_-]?key|client[_-]?secret|access[_-]?token|refresh[_-]?token|password)\s*[:=]\s*["''][^"'']{20,}["'']'
    )
    $textExtensions = @('.js','.jsx','.ts','.tsx','.mjs','.cjs','.json','.txt','.md','.html','.htm','.css','.scss','.sass','.less','.yaml','.yml','.xml','.csv','.ps1','.py','.sh','.bat','.cmd','.sql','.toml','.ini','.conf','.config','.properties','.sample','.example','.gitignore','.env')
    foreach ($relativePath in $Paths) {
        $ext = [IO.Path]::GetExtension($relativePath).ToLowerInvariant()
        $leaf = [IO.Path]::GetFileName($relativePath).ToLowerInvariant()
        $isText = ($textExtensions -contains $ext) -or ($leaf -in @('.gitignore','dockerfile','makefile','readme','license'))
        if (-not $isText) { continue }
        $blobLines = & git -C $At show ":$relativePath" 2>$null
        $blobCode = $LASTEXITCODE
        if ($blobCode -ne 0) { Stop-Reset "Could not read staged content for secret scan: $relativePath. GitHub unchanged." }
        $content = ($blobLines -join "`n")
        if ($content.IndexOf([char]0) -ge 0) { continue }
        foreach ($pattern in $patterns) {
            if ([regex]::IsMatch($content, $pattern, [Text.RegularExpressions.RegexOptions]::IgnoreCase)) {
                Stop-Reset "Potential secret pattern found in staged file: $relativePath. Values were suppressed. Review this file before retrying; GitHub unchanged."
            }
        }
    }
}

try {
    Write-Host "`n============================================================" -ForegroundColor Cyan
    Write-Host ' AJ INSTITUTIONAL - LOCAL AUTHORITATIVE GITHUB RESET v3' -ForegroundColor Cyan
    Write-Host '============================================================' -ForegroundColor Cyan
    if (-not (Get-Command git -ErrorAction SilentlyContinue)) { Stop-Reset 'Git is not installed or not on PATH.' }
    if (-not (Test-Path -LiteralPath $Repo -PathType Container)) { Stop-Reset "Local project not found: $Repo" }
    $Repo = (Resolve-Path -LiteralPath $Repo).Path
    $top = ((Invoke-Git $Repo @('rev-parse','--show-toplevel') | Out-String).Trim()).Replace('/','\').TrimEnd('\')
    if ($top -ine $Repo.TrimEnd('\')) { Stop-Reset "Unexpected Git root: $top" }
    $branchNow = (Invoke-Git $Repo @('branch','--show-current') | Out-String).Trim()
    if ($branchNow -ne $Branch) { Stop-Reset "Local branch is '$branchNow'; expected '$Branch'." }
    $origin = (Invoke-Git $Repo @('remote','get-url','origin') | Out-String).Trim()
    if ($origin.TrimEnd('/') -ine $RemoteUrl.TrimEnd('/')) { Stop-Reset "Origin mismatch: $origin" }

    $gitDir = ((Invoke-Git $Repo @('rev-parse','--git-dir') | Out-String).Trim())
    if (-not [IO.Path]::IsPathRooted($gitDir)) { $gitDir = Join-Path $Repo $gitDir }
    foreach ($state in @('rebase-merge','rebase-apply','MERGE_HEAD','CHERRY_PICK_HEAD')) {
        if (Test-Path -LiteralPath (Join-Path $gitDir $state)) { Stop-Reset "Git operation '$state' is in progress. Resolve it separately; no files changed by this script." }
    }

    $checkpoint = Join-Path $env:LOCALAPPDATA ('AJ-LocalAuthoritativePush-v3\' + (Get-Date -Format 'yyyyMMdd-HHmmss'))
    $snapshot = Join-Path $checkpoint 'LOCAL-SNAPSHOT'
    New-Item -ItemType Directory -Path $snapshot -Force | Out-Null

    Write-Host '[1/8] Saving private rollback bundle of existing local Git history...' -ForegroundColor Yellow
    $bundle = Join-Path $checkpoint 'PRIVATE-OLD-GIT-HISTORY.bundle'
    Invoke-Git $Repo @('bundle','create',$bundle,'--all') | Out-Null
    Write-Host "Private bundle: $bundle" -ForegroundColor Yellow
    Write-Host 'Keep this file private/offline; it contains the previous Git history.'

    Write-Host '[2/8] Applying local-only ignore rules (does not delete files)...' -ForegroundColor Yellow
    Add-LocalIgnoreRules

    Write-Host '[3/8] Copying local project into an isolated staging folder...' -ForegroundColor Yellow
    $xd = @('.git','node_modules','dist','coverage','.backup','backup','backups','logs','git-logs','.logs','diagnostics','diagnostic')
    $xd += @(
        (Join-Path $Repo 'server\UIauth\data'),
        (Join-Path $Repo 'server\brokerexecution\data'),
        (Join-Path $Repo 'server\strategystore\data'),
        (Join-Path $Repo 'server\fyers\data')
    )
    $xf = @('*.har','*diagnostic*.txt','*diagnostic*.log','apikyes.txt','apikey.txt','apikeys.txt','api_keys.txt','broker-config.json','.env','.env.*','*session*.json','*token*.json','*secret*.json','*credential*.json','*session*.txt','*token*.txt','*secret*.txt','*credential*.txt','*.sqlite','*.sqlite-*','*.sqlite3','*.db','*.db-*','*.mdb','*.realm','*-wal','*-shm','*-journal','*.pem','*.key','*.p12','*.pfx','*.jks','*.keystore','*.bak','*.backup','*.old','*.orig','*.swp','*.swo','AJ-Fresh-Cleanup-And-Sync*.ps1','AJ-Local-Authoritative-GitHub-Reset*.ps1','AJ-GitHub-History-Cleanup*.ps1','AJ-GitHub-Comprehensive-Cleanup*.ps1')
    & robocopy $Repo $snapshot /E /COPY:DAT /DCOPY:DAT /R:1 /W:1 /NFL /NDL /NJH /NJS /NP /XD $xd /XF $xf
    $robocopyCode = $LASTEXITCODE
    if ($robocopyCode -ge 8) { Stop-Reset "Local snapshot copy failed (Robocopy exit $robocopyCode). GitHub unchanged." }

    # The previous daily updater successfully CREATED an auto-stash, then failed
    # while resetting locked SQLite sidecars. Overlay that saved WIP tree into
    # the isolated snapshot so FIX5.7.2/source edits are not lost. Never pop/drop
    # or modify the original stash. Also overlay its third parent (untracked files).
    Write-Host '[4/8] Preserving the previous updater auto-stash, if present...' -ForegroundColor Yellow
    $stashLines = & git -C $Repo stash list --format='%gd%x09%gs' 2>&1
    if ($LASTEXITCODE -ne 0) { Stop-Reset 'Could not inspect the existing stash list. GitHub unchanged.' }
    $ajStash = $null
    foreach ($line in $stashLines) {
        if ($line.ToString() -match '^(stash@\{\d+\})\t.*AJ updater auto-stash ') { $ajStash = $Matches[1]; break }
    }
    if ($ajStash) {
        Write-Host "Found saved local changes: $ajStash. Overlaying a COPY into the snapshot; original stash is retained." -ForegroundColor Yellow
        $stashOverlay = Join-Path $checkpoint 'STASH-OVERLAY'
        New-Item -ItemType Directory -Path $stashOverlay -Force | Out-Null
        $stashZip = Join-Path $checkpoint 'stash-worktree.zip'
        & git -C $Repo archive --format=zip --output=$stashZip $ajStash
        if ($LASTEXITCODE -ne 0) { Stop-Reset 'Could not export the saved auto-stash. GitHub unchanged; stash retained.' }
        Expand-Archive -LiteralPath $stashZip -DestinationPath $stashOverlay -Force
        $overlayCode = 0
        & robocopy $stashOverlay $snapshot /E /COPY:DAT /DCOPY:DAT /R:1 /W:1 /NFL /NDL /NJH /NJS /NP /XD '.git' 'node_modules' 'dist' 'coverage' '.backup' 'backup' 'backups' 'logs' 'git-logs' '.logs' 'diagnostics' 'diagnostic' (Join-Path $stashOverlay 'server\UIauth\data') (Join-Path $stashOverlay 'server\brokerexecution\data') (Join-Path $stashOverlay 'server\strategystore\data') (Join-Path $stashOverlay 'server\fyers\data') /XF $xf
        $overlayCode = $LASTEXITCODE
        if ($overlayCode -ge 8) { Stop-Reset "Could not overlay saved stash files (Robocopy exit $overlayCode). GitHub unchanged; stash retained." }

        $stashUntrackedOid = & git -C $Repo rev-parse --verify "$ajStash^3" 2>$null
        if ($LASTEXITCODE -eq 0 -and $stashUntrackedOid) {
            $untrackedZip = Join-Path $checkpoint 'stash-untracked.zip'
            & git -C $Repo archive --format=zip --output=$untrackedZip $stashUntrackedOid
            if ($LASTEXITCODE -ne 0) { Stop-Reset 'Could not export untracked files from auto-stash. GitHub unchanged; stash retained.' }
            $untrackedOverlay = Join-Path $checkpoint 'STASH-UNTRACKED'
            Expand-Archive -LiteralPath $untrackedZip -DestinationPath $untrackedOverlay -Force
            & robocopy $untrackedOverlay $snapshot /E /COPY:DAT /DCOPY:DAT /R:1 /W:1 /NFL /NDL /NJH /NJS /NP /XD '.git' 'node_modules' 'dist' 'coverage' '.backup' 'backup' 'backups' 'logs' 'git-logs' '.logs' 'diagnostics' 'diagnostic' (Join-Path $untrackedOverlay 'server\UIauth\data') (Join-Path $untrackedOverlay 'server\brokerexecution\data') (Join-Path $untrackedOverlay 'server\strategystore\data') (Join-Path $untrackedOverlay 'server\fyers\data') /XF $xf
            if ($LASTEXITCODE -ge 8) { Stop-Reset 'Could not overlay untracked auto-stash files. GitHub unchanged; stash retained.' }
        }
        # Re-apply the current required ignore policy after overlaying stash content.
        Add-LocalIgnoreRules
        Copy-Item -LiteralPath (Join-Path $Repo '.gitignore') -Destination (Join-Path $snapshot '.gitignore') -Force
    } else {
        Write-Host 'No AJ updater auto-stash found.' -ForegroundColor Gray
    }

    Write-Host '[5/8] Creating a fresh Git repository from the local snapshot...' -ForegroundColor Yellow
    & git -C $snapshot init -b $Branch 2>&1 | ForEach-Object { Write-Host $_ }
    if ($LASTEXITCODE -ne 0) { Stop-Reset 'Could not initialize temporary local snapshot repository.' }
    $userName = (Invoke-Git $Repo @('config','user.name') -AllowFailure | Out-String).Trim()
    $userEmail = (Invoke-Git $Repo @('config','user.email') -AllowFailure | Out-String).Trim()
    if (-not $userName) { $userName = Read-Host 'Enter Git commit author name' }
    if (-not $userEmail) { $userEmail = Read-Host 'Enter Git commit author email' }
    if (-not $userName -or -not $userEmail) { Stop-Reset 'Git author name/email are required. GitHub unchanged.' }
    Invoke-Git $snapshot @('config','user.name',$userName) | Out-Null
    Invoke-Git $snapshot @('config','user.email',$userEmail) | Out-Null
    Invoke-Git $snapshot @('remote','add','origin',$RemoteUrl) | Out-Null
    Invoke-Git $snapshot @('add','-A') | Out-Null
    $selected = @(Invoke-Git $snapshot @('diff','--cached','--name-only'))
    $bad = @($selected | Where-Object { Test-ProtectedPath $_.ToString() })
    if ($bad.Count -gt 0) { Stop-Reset "Protected paths remain in local snapshot: $($bad -join ', '). GitHub unchanged." }
    if ($selected.Count -eq 0) { Stop-Reset 'No files were selected from the local project. GitHub unchanged.' }
    Test-IndexSecrets $snapshot $selected
    Write-Host "Selected local files: $($selected.Count)" -ForegroundColor Green
    Invoke-Git $snapshot @('diff','--cached','--stat') | Out-Null

    Write-Host '[6/8] Capturing GitHub main version before publishing...' -ForegroundColor Yellow
    $remoteBefore = Get-RemoteMain
    if (-not $remoteBefore) { Stop-Reset "GitHub branch '$Branch' was not found. This script expects the existing repository branch." }
    $extraRemoteRefs = @(Get-RemoteExtraRefs)
    $localHeadBefore = (Invoke-Git $Repo @('rev-parse','HEAD') | Out-String).Trim()
    Write-Host "Current GitHub main: $remoteBefore"
    if ($extraRemoteRefs.Count -gt 0) {
        Write-Host 'Other GitHub branches/tags that will also be deleted to remove old reachable refs:' -ForegroundColor Yellow
        $extraRemoteRefs | ForEach-Object { Write-Host "  $($_.Ref)" -ForegroundColor Yellow }
    } else {
        Write-Host 'No additional user-managed branches or tags found.' -ForegroundColor Gray
    }

    $confirm = Read-Host 'Replace GitHub main with LOCAL and delete the other listed branches/tags? Type exactly REPLACE GITHUB WITH LOCAL'
    if ($confirm -cne 'REPLACE GITHUB WITH LOCAL') { Stop-Reset 'Cancelled. GitHub unchanged; local files remain untouched.' }

    Write-Host '[7/8] Creating the new root commit...' -ForegroundColor Yellow
    Invoke-Git $snapshot @('commit','-m','chore: fresh clean local snapshot') | Out-Null
    $newCommit = (Invoke-Git $snapshot @('rev-parse','HEAD') | Out-String).Trim()
    $treePaths = @(Invoke-Git $snapshot @('ls-tree','-r','--name-only',$newCommit))
    $badTree = @($treePaths | Where-Object { Test-ProtectedPath $_.ToString() })
    if ($badTree.Count -gt 0) { Stop-Reset "Protected paths detected in new commit: $($badTree -join ', '). GitHub unchanged." }

    Write-Host '[8/8] Rechecking GitHub and publishing the fresh local root commit...' -ForegroundColor Yellow
    if ((Get-RemoteMain) -ne $remoteBefore) { Stop-Reset 'GitHub main changed during preparation. No push performed; rerun after review.' }
    $push = & git -C $snapshot push "--force-with-lease=refs/heads/$Branch`:$remoteBefore" origin "$newCommit`:refs/heads/$Branch" 2>&1
    $pushCode = $LASTEXITCODE
    if ($push) { $push | ForEach-Object { Write-Host $_ } }
    if ($pushCode -ne 0) { Stop-Reset "GitHub push failed (exit $pushCode). Local files remain untouched. Checkpoint: $checkpoint" }
    if ((Get-RemoteMain) -ne $newCommit) { Stop-Reset 'Push command returned, but GitHub verification did not match the new commit. Do not run daily updater yet.' }

    if ($extraRemoteRefs.Count -gt 0) {
        Write-Host 'Deleting the old user-managed branch/tag refs...' -ForegroundColor Yellow
        $currentExtras = @(Get-RemoteExtraRefs)
        if ($currentExtras.Count -ne $extraRemoteRefs.Count) { Stop-Reset 'Remote branch/tag list changed during cleanup. Main is fresh, but some old refs may remain. Checkpoint: $checkpoint' }
        foreach ($oldRef in $extraRemoteRefs) {
            $stillSame = @($currentExtras | Where-Object { $_.Ref -eq $oldRef.Ref -and $_.Oid -eq $oldRef.Oid })
            if ($stillSame.Count -ne 1) { Stop-Reset "Remote ref changed during cleanup: $($oldRef.Ref). Main is fresh, but this ref was not deleted. Checkpoint: $checkpoint" }
            $deleteOutput = & git -C $snapshot push "--force-with-lease=$($oldRef.Ref):$($oldRef.Oid)" origin ":$($oldRef.Ref)" 2>&1
            $deleteCode = $LASTEXITCODE
            if ($deleteOutput) { $deleteOutput | ForEach-Object { Write-Host $_ } }
            if ($deleteCode -ne 0) { Stop-Reset "Could not delete old remote ref $($oldRef.Ref). Main is fresh, but old refs may remain. Checkpoint: $checkpoint" }
        }
        $remainingExtras = @(Get-RemoteExtraRefs)
        if ($remainingExtras.Count -gt 0) { Stop-Reset "Old remote branches/tags remain: $((($remainingExtras | ForEach-Object { $_.Ref }) -join ', ')). Main is fresh, but cleanup is incomplete." }
    }

    Write-Host '[9/9] Updating local Git refs and index only; no checkout or working-tree reset...' -ForegroundColor Yellow
    Invoke-Git $Repo @('fetch','origin',$Branch) | Out-Null
    Invoke-Git $Repo @('update-ref',"refs/heads/$Branch",$newCommit,$localHeadBefore) | Out-Null
    Invoke-Git $Repo @('read-tree',$newCommit) | Out-Null

    Write-Host "`n============================================================" -ForegroundColor Green
    Write-Host ' FRESH LOCAL SNAPSHOT PUBLISHED TO GITHUB' -ForegroundColor Green
    Write-Host '============================================================' -ForegroundColor Green
    Write-Host "GitHub main commit : $newCommit"
    Write-Host 'Source             : C:\AI-Institutional local files only'
    Write-Host 'GitHub -> local    : No pull, checkout, rebase, stash, or restore was performed.'
    Write-Host 'Old branches/tags  : Other user-managed branches/tags were deleted after confirmation; GitHub PR refs may be retained by GitHub.'
    Write-Host 'SQLite/runtime     : Excluded from Git; local files were not deleted or opened.'
    Write-Host "Private checkpoint: $checkpoint"
    Write-Host 'Next: install the LOCAL-ONLY daily updater v2.'
}
catch {
    Write-Host "`n============================================================" -ForegroundColor Red
    Write-Host ' RESET STOPPED' -ForegroundColor Red
    Write-Host '============================================================' -ForegroundColor Red
    Write-Host $_.Exception.Message -ForegroundColor Red
    if ($checkpoint) { Write-Host "Checkpoint: $checkpoint" -ForegroundColor Yellow }
    exit 1
}
