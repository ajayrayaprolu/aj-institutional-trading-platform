# File : server/utils/Remove-AJ-HealthCheckTask.ps1
<#
Remove-AJ-HealthCheckTask.ps1

Unregisters the scheduled task  \AJ-Institutional-MorningHealthCheck

  Default = DRY RUN (shows what would be removed, changes nothing)
  -Apply  = exports the task to XML first, then unregisters it

No other task is touched.
#>
param(
    [switch]$Apply,
    [string]$Root = (Split-Path -Parent (Split-Path -Parent $PSScriptRoot))
)

$ErrorActionPreference = 'Stop'
$TaskName  = 'AJ-Institutional-MorningHealthCheck'
$TaskPath  = '\'
$Root = [System.IO.Path]::GetFullPath($Root)
$BackupDir = Join-Path $Root 'backups\scheduler-tasks'

Write-Host ('Mode: ' + $(if ($Apply) { 'APPLY' } else { 'DRY RUN (add -Apply to remove the task)' })) -ForegroundColor Magenta

$task = Get-ScheduledTask -TaskName $TaskName -TaskPath $TaskPath -ErrorAction SilentlyContinue
if (-not $task) {
    Write-Host ('Task not found (already removed?): ' + $TaskPath + $TaskName) -ForegroundColor Yellow
    return
}

$info = Get-ScheduledTaskInfo -TaskName $TaskName -TaskPath $TaskPath
Write-Host ('Task      : ' + $TaskPath + $TaskName) -ForegroundColor Cyan
Write-Host ('State     : ' + $task.State)
Write-Host ('NextRun   : ' + $info.NextRunTime)
Write-Host ('LastRun   : ' + $info.LastRunTime)
Write-Host ('LastResult: {0} (0x{1:X})' -f $info.LastTaskResult, $info.LastTaskResult)
foreach ($a in $task.Actions) {
    Write-Host ('Action    : {0} {1}' -f $a.Execute, $a.Arguments)
}

if (-not $Apply) { Write-Host 'DRY RUN - nothing was changed.'; return }

if ($task.State -eq 'Running') {
    Write-Host 'Task is running right now - stopping it first.' -ForegroundColor Yellow
    Stop-ScheduledTask -TaskName $TaskName -TaskPath $TaskPath
}

New-Item -ItemType Directory -Path $BackupDir -Force | Out-Null
$bk = Join-Path $BackupDir ('{0}-{1}.xml' -f $TaskName, (Get-Date -Format 'yyyyMMdd-HHmmss'))
Export-ScheduledTask -TaskName $TaskName -TaskPath $TaskPath | Out-File -LiteralPath $bk -Encoding unicode
Write-Host ('Backup saved: ' + $bk)

Unregister-ScheduledTask -TaskName $TaskName -TaskPath $TaskPath -Confirm:$false

$still = Get-ScheduledTask -TaskName $TaskName -TaskPath $TaskPath -ErrorAction SilentlyContinue
if ($still) {
    Write-Host 'FAILED: task still exists.' -ForegroundColor Red
} else {
    Write-Host 'DONE: task removed.' -ForegroundColor Green
    Write-Host ('Restore if needed: Register-ScheduledTask -TaskName "{0}" -Xml (Get-Content -Raw "{1}") -Force' -f $TaskName, $bk)
}
