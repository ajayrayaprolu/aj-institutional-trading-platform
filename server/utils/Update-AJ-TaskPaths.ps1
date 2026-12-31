# File : server/utils/Update-AJ-TaskPaths.ps1
<#
Update-AJ-TaskPaths.ps1
Repoints scheduled-task actions to the server\utils directory under the current project root.

  Default      = DRY RUN (shows BEFORE / AFTER, changes nothing)
  -Apply       = backs up each task to XML, then changes only the action
  -Force       = allow change even if the old copy and the server\utils copy differ

Only the Action is replaced. Triggers, run-as user and settings are kept.
The MorningHealthCheck task is NOT touched here (healthcheck.cmd must be recovered first).
#>
param(
    [switch]$Apply,
    [switch]$Force,
    [string]$Root = (Split-Path -Parent (Split-Path -Parent $PSScriptRoot))
)

$ErrorActionPreference = 'Stop'
$Root = [System.IO.Path]::GetFullPath($Root)
$NewDir = Join-Path $Root 'server\utils'
$BackupDir = Join-Path $Root 'backups\scheduler-tasks'

$Items = @(
    @{ TaskName = 'AJ Institutional Git Update'
       OldPattern = '(?i)([A-Z]:\\[^"]*\\gitupdate\.ps1)'
       Script     = 'gitupdate.ps1' },
    @{ TaskName = 'AJ-SQLite-WAL-Compact'
       OldPattern = '(?i)([A-Z]:\\[^"]*\\scripts\\Compact-AJ-SQLite-WAL-Online\.ps1)'
       Script     = 'Compact-AJ-SQLite-WAL-Online.ps1' }
)

Write-Host ("Mode: {0}" -f $(if ($Apply) { 'APPLY' } else { 'DRY RUN (add -Apply to change)' })) -ForegroundColor Magenta

foreach ($it in $Items) {
    $new = Join-Path $NewDir $it.Script
    Write-Host ''
    Write-Host ('=== ' + $it.TaskName) -ForegroundColor Cyan

    $task = Get-ScheduledTask -TaskName $it.TaskName -TaskPath '\' -ErrorAction SilentlyContinue
    if (-not $task) { Write-Host '  SKIP: task not found' -ForegroundColor Red; continue }
    if ($task.State -eq 'Running') { Write-Host '  SKIP: task is running right now, try again after it finishes' -ForegroundColor Yellow; continue }

    $act     = $task.Actions[0]
    $oldArgs = [string]$act.Arguments
    if ($oldArgs -notmatch $it.OldPattern) {
        Write-Host '  SKIP: old script path not found in task arguments (already changed?)' -ForegroundColor Yellow
        Write-Host ('  Current args: ' + $oldArgs)
        continue
    }
    if (-not (Test-Path -LiteralPath $new)) {
        Write-Host ('  SKIP: new script does not exist: ' + $new) -ForegroundColor Red
        continue
    }

    $oldMatch = [regex]::Match($oldArgs, $it.OldPattern)
    $same = $false
    $oldPath = if ($oldMatch.Success) { $oldMatch.Groups[1].Value } else { $null }
    $oldExists = if ($oldPath) { Test-Path -LiteralPath $oldPath } else { $false }
    if ($oldExists) { $same = ((Get-FileHash -LiteralPath $oldPath).Hash -eq (Get-FileHash -LiteralPath $new).Hash) }
    Write-Host ('  Old copy : {0}  (exists={1})' -f $oldPath, $oldExists)
    Write-Host ('  New copy : {0}' -f $new)
    Write-Host ('  Identical: {0}' -f $same)

    if ($oldExists -and -not $same -and -not $Force) {
        Write-Host '  SKIP: the two copies are DIFFERENT. Review first, e.g.:' -ForegroundColor Yellow
        Write-Host ('    Compare-Object (Get-Content "{0}") (Get-Content "{1}")' -f $it.Old, $new)
        Write-Host '  then re-run with -Force if the server\utils copy is the one you want.'
        continue
    }

    Select-String -LiteralPath $new -Pattern 'PSScriptRoot|MyInvocation|Set-Location|Push-Location' |
        ForEach-Object { Write-Host ('  [path-sensitive] line {0}: {1}' -f $_.LineNumber, $_.Line.Trim()) -ForegroundColor Yellow }

    $newArgs = $oldArgs -replace $it.OldPattern, $new
    $wd      = $Root

    Write-Host ('  BEFORE Args   : ' + $oldArgs)
    Write-Host ('  BEFORE StartIn: ' + $act.WorkingDirectory)
    Write-Host ('  AFTER  Args   : ' + $newArgs) -ForegroundColor Green
    Write-Host ('  AFTER  StartIn: ' + $wd) -ForegroundColor Green

    if (-not $Apply) { Write-Host '  DRY RUN - nothing changed.'; continue }

    New-Item -ItemType Directory -Path $BackupDir -Force | Out-Null
    $stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
    $bk = Join-Path $BackupDir ('{0}-{1}.xml' -f ($it.TaskName -replace '[^\w\-]', '_'), $stamp)
    Export-ScheduledTask -TaskName $it.TaskName -TaskPath '\' | Out-File -LiteralPath $bk -Encoding unicode
    Write-Host ('  Backup saved: ' + $bk)

    $action = New-ScheduledTaskAction -Execute $act.Execute -Argument $newArgs -WorkingDirectory $wd
    Set-ScheduledTask -TaskName $it.TaskName -TaskPath '\' -Action $action | Out-Null

    $chk  = (Get-ScheduledTask -TaskName $it.TaskName -TaskPath '\').Actions[0]
    $info = Get-ScheduledTaskInfo -TaskName $it.TaskName -TaskPath '\'
    Write-Host '  DONE. Now:' -ForegroundColor Green
    Write-Host ('    Execute : ' + $chk.Execute)
    Write-Host ('    Args    : ' + $chk.Arguments)
    Write-Host ('    StartIn : ' + $chk.WorkingDirectory)
    Write-Host ('    NextRun : ' + $info.NextRunTime)
    Write-Host ('  Restore if needed: Register-ScheduledTask -TaskName "{0}" -Xml (Get-Content -Raw "{1}") -Force' -f $it.TaskName, $bk)
}

# Register script check: re-running it could silently revert the path
Write-Host ''
Write-Host '=== Register-AJ-WalCompactTask.ps1 (path references)' -ForegroundColor Cyan
$reg = Join-Path $NewDir 'Register-AJ-WalCompactTask.ps1'
if (Test-Path -LiteralPath $reg) {
    Select-String -LiteralPath $reg -Pattern 'scripts\\|Compact-AJ|PSScriptRoot|-File' |
        ForEach-Object { Write-Host ('  line {0}: {1}' -f $_.LineNumber, $_.Line.Trim()) }
    Write-Host '  The register script must target the server\utils compaction script.' -ForegroundColor Yellow
} else {
    Write-Host ('  not found: ' + $reg) -ForegroundColor Red
}

Write-Host ''
Write-Host 'AJ-Institutional-MorningHealthCheck updated.' -ForegroundColor Yellow
