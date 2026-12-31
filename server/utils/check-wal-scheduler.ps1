# File : server/utils/check-wal-scheduler.ps1
param(
    [string]$ProjectRoot = (Split-Path -Parent (Split-Path -Parent $PSScriptRoot)),
    [string]$Pattern = 'wal|compact|checkpoint|vacuum|sqlite|duckdb|maintenance|AI-Institutional|FIX|history'
)

$ProjectRoot = [System.IO.Path]::GetFullPath($ProjectRoot)
$ErrorActionPreference = 'SilentlyContinue'

function Write-Section($t) {
    Write-Host ''
    Write-Host ('=' * 78) -ForegroundColor DarkGray
    Write-Host $t -ForegroundColor Cyan
    Write-Host ('=' * 78) -ForegroundColor DarkGray
}

$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
Write-Host "Running as admin: $isAdmin  (run as Administrator to see tasks owned by other accounts)"
Write-Host "Now: $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss zzz')"

# ---------------------------------------------------------------- 1. Scheduled tasks
Write-Section ('1. WINDOWS SCHEDULED TASKS matching: ' + $Pattern)
$all = Get-ScheduledTask
$matched = $all | Where-Object {
    $_.TaskName -match $Pattern -or
    $_.Description -match $Pattern -or
    ($_.Actions | Where-Object { ($_.Execute + ' ' + $_.Arguments + ' ' + $_.WorkingDirectory) -match $Pattern })
} | Where-Object { $_.TaskPath -notlike '\Microsoft\*' }

if (-not $matched) {
    Write-Host 'No matching task found. Listing ALL non-Microsoft tasks instead:' -ForegroundColor Yellow
    $matched = $all | Where-Object { $_.TaskPath -notlike '\Microsoft\*' }
}

foreach ($task in $matched) {
    $info = Get-ScheduledTaskInfo -TaskName $task.TaskName -TaskPath $task.TaskPath
    Write-Host ''
    Write-Host ("TASK      : {0}{1}" -f $task.TaskPath, $task.TaskName) -ForegroundColor Green
    Write-Host ("State     : {0}" -f $task.State)
    Write-Host ("Run as    : {0}  (RunLevel: {1}, LogonType: {2})" -f $task.Principal.UserId, $task.Principal.RunLevel, $task.Principal.LogonType)
    Write-Host ("NextRun   : {0}" -f $info.NextRunTime)
    Write-Host ("LastRun   : {0}" -f $info.LastRunTime)
    $code = $info.LastTaskResult
    Write-Host ("LastResult: {0} (0x{1:X})  [0 = success]" -f $code, $code)
    Write-Host ("MissedRuns: {0}" -f $info.NumberOfMissedRuns)
    Write-Host ("Settings  : StartWhenAvailable={0}; StopIfOnBatteries={1}; AllowStartOnDemand={2}; TimeLimit={3}" -f $task.Settings.StartWhenAvailable, $task.Settings.StopIfGoingOnBatteries, $task.Settings.AllowDemandStart, $task.Settings.ExecutionTimeLimit)

    foreach ($tr in $task.Triggers) {
        $type = $tr.CimClass.CimClassName -replace '^MSFT_Task', ''
        Write-Host ("TRIGGER   : {0} | Enabled={1} | StartBoundary={2}" -f $type, $tr.Enabled, $tr.StartBoundary)
        if ($tr.DaysInterval)  { Write-Host ("            DaysInterval={0}" -f $tr.DaysInterval) }
        if ($tr.DaysOfWeek)    { Write-Host ("            DaysOfWeek(bitmask)={0}" -f $tr.DaysOfWeek) }
        if ($tr.WeeksInterval) { Write-Host ("            WeeksInterval={0}" -f $tr.WeeksInterval) }
        if ($tr.Repetition.Interval) { Write-Host ("            Repeat every {0} for {1}" -f $tr.Repetition.Interval, $tr.Repetition.Duration) }
        if ($tr.EndBoundary)   { Write-Host ("            EndBoundary={0}" -f $tr.EndBoundary) }
    }

    foreach ($a in $task.Actions) {
        $exe = [Environment]::ExpandEnvironmentVariables(([string]$a.Execute)).Trim('"')
        $exists = if ($exe) { Test-Path -LiteralPath $exe } else { $false }
        Write-Host ("ACTION    : {0}" -f $a.Execute) -ForegroundColor Yellow
        Write-Host ("  Exists  : {0}  (resolved: {1})" -f $exists, $exe)
        Write-Host ("  Args    : {0}" -f $a.Arguments)
        Write-Host ("  StartIn : {0}" -f $a.WorkingDirectory)
        # If the action runs a script, show the script path existence
        $scriptRefs = [regex]::Matches(($a.Arguments + ' ' + $a.Execute), '[A-Za-z]:\\[^"''\s]+\.(ps1|bat|cmd|py|js|ts|exe)')
        foreach ($m in $scriptRefs) {
            Write-Host ("  Script  : {0}  Exists={1}" -f $m.Value, (Test-Path -LiteralPath $m.Value))
        }
    }
}

# ---------------------------------------------------------------- 2. Legacy schtasks view (backup check)
Write-Section '2. schtasks.exe cross-check (non-Microsoft tasks, next run + command)'
schtasks.exe /Query /FO LIST /V 2>$null |
    Select-String -Pattern '^TaskName:|^Next Run Time:|^Task To Run:|^Start In:|^Run As User:|^Scheduled Task State:|^Schedule Type:|^Start Time:|^Days:|^Repeat: Every:' |
    ForEach-Object { $_.Line } |
    Where-Object { $_ -notmatch '\\Microsoft\\' } |
    Out-String | Write-Host

# ---------------------------------------------------------------- 3. Windows services that might run compaction
Write-Section '3. WINDOWS SERVICES matching pattern (NSSM / pm2 / custom)'
Get-CimInstance Win32_Service |
    Where-Object { $_.Name -match $Pattern -or $_.PathName -match $Pattern -or $_.DisplayName -match $Pattern } |
    Select-Object Name, State, StartMode, StartName, PathName |
    Format-List | Out-String | Write-Host

# ---------------------------------------------------------------- 4. In-app schedulers / compaction code in project
Write-Section "4. COMPACTION / CHECKPOINT CODE inside $ProjectRoot"
if (Test-Path $ProjectRoot) {
    $codePattern = 'wal_checkpoint|wal_autocheckpoint|VACUUM|compact|\.wal\b|-wal\b|cron\.schedule|node-cron|schedule\.every|APScheduler|setInterval'
    Get-ChildItem -Path $ProjectRoot -Recurse -File -Include *.ps1,*.bat,*.cmd,*.py,*.js,*.ts,*.mjs,*.json,*.yml,*.yaml,*.xml,*.config -ErrorAction SilentlyContinue |
        Where-Object { $_.FullName -notmatch '\\(node_modules|\.git|dist|build|\.venv|venv|__pycache__)\\' -and $_.Length -lt 2MB } |
        Select-String -Pattern $codePattern -ErrorAction SilentlyContinue |
        Select-Object -First 80 |
        ForEach-Object { '{0}:{1}  {2}' -f $_.Path, $_.LineNumber, $_.Line.Trim() } |
        Write-Host
} else {
    Write-Host "Project root not found: $ProjectRoot" -ForegroundColor Red
}

# ---------------------------------------------------------------- 5. WAL files: is compaction actually working?
Write-Section '5. WAL / DB FILES (a huge or very old *-wal file means compaction is not running)'
if (Test-Path $ProjectRoot) {
    Get-ChildItem -Path $ProjectRoot -Recurse -File -ErrorAction SilentlyContinue |
        Where-Object { $_.FullName -notmatch '\\(node_modules|\.git)\\' -and $_.Name -match '(\.db|\.sqlite3?|\.duckdb)(-wal|-shm)?$|\.wal$' } |
        Sort-Object Length -Descending |
        Select-Object @{n='SizeMB';e={[math]::Round($_.Length/1MB,2)}}, LastWriteTime, FullName |
        Format-Table -AutoSize -Wrap | Out-String -Width 220 | Write-Host
}

Write-Host ''
Write-Host 'Done. Paste the full output back and I will tell you exactly what is wrong (if anything).' -ForegroundColor Green
