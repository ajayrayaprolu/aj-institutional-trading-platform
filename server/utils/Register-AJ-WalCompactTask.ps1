# File : server/utils/Register-AJ-WalCompactTask.ps1
# Creates a Windows scheduled task that runs Compact-AJ-SQLite-WAL-Online.ps1 four times a day
# (08:50 right after the 08:30 contract-master refresh, then 12:30, 16:15 and 20:00, local time).
# The backend keeps running; each run only truncates write-ahead logs of 16 MB or more.
# The task runs as YOU while you are logged on. If Task Scheduler says "Access is denied", open PowerShell as
# Administrator and run this script again.
#
#   pwsh -NoProfile -ExecutionPolicy Bypass -File .\server\utils\Register-AJ-WalCompactTask.ps1
#   pwsh -NoProfile -ExecutionPolicy Bypass -File .\server\utils\Register-AJ-WalCompactTask.ps1 -Unregister
#   Start-ScheduledTask -TaskName AJ-SQLite-WAL-Compact      # run it once right now
#   Get-ScheduledTaskInfo -TaskName AJ-SQLite-WAL-Compact    # last run time and result

param([string]$Root = (Split-Path -Parent (Split-Path -Parent $PSScriptRoot)), [switch]$Unregister)
$ErrorActionPreference = 'Stop'
$taskName = 'AJ-SQLite-WAL-Compact'

if ($Unregister) {
  Unregister-ScheduledTask -TaskName $taskName -Confirm:$false -ErrorAction SilentlyContinue
  Write-Host "Removed scheduled task $taskName (if it existed)." -ForegroundColor Green
  return
}

$Root = [System.IO.Path]::GetFullPath($Root)
$script = Join-Path $Root 'server\utils\Compact-AJ-SQLite-WAL-Online.ps1'
if (-not (Test-Path $script)) { throw "Not found: $script . Check that the server\utils copy is present." }
$pwsh = (Get-Command pwsh -ErrorAction Stop).Source

$action = New-ScheduledTaskAction -Execute $pwsh -WorkingDirectory $Root `
          -Argument "-NoProfile -ExecutionPolicy Bypass -File `"$script`" -Root `"$Root`""
$t1 = New-ScheduledTaskTrigger -Daily -At '08:50'
$t2 = New-ScheduledTaskTrigger -Daily -At '12:30'
$t3 = New-ScheduledTaskTrigger -Daily -At '16:15'
$t4 = New-ScheduledTaskTrigger -Daily -At '20:00'
$triggers = @($t1, $t2, $t3, $t4)
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -MultipleInstances IgnoreNew `
            -ExecutionTimeLimit (New-TimeSpan -Minutes 30) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
$principal = New-ScheduledTaskPrincipal -UserId ([Security.Principal.WindowsIdentity]::GetCurrent().Name) -LogonType Interactive -RunLevel Limited

Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $triggers -Settings $settings -Principal $principal `
  -Description "Truncates SQLite write-ahead logs of AI-Institutional databases (backend may keep running)." -Force | Out-Null
Write-Host "Registered scheduled task $taskName (08:50, 12:30, 16:15, 20:00)." -ForegroundColor Green
Write-Host "Log file: $(Join-Path $Root '.logs\wal-compact.log')"
