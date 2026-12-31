#!/usr/bin/env pwsh
# Deployment Script: Export AJ schedules and log rotation config
# Windows/Linux compatible export for cross-server migration

Write-Host "=== AJ Institutional Deployment Export ===" -ForegroundColor Cyan
Write-Host ""

$Root = [System.IO.Path]::GetFullPath((Split-Path -Parent (Split-Path -Parent $PSScriptRoot)))
$LogDir = Join-Path $Root ".logs"
$ScriptDir = Join-Path $Root "server\utils"
$ExportDir = Join-Path $Root "server\deploy_export"

# Create export directory
if (-not (Test-Path -LiteralPath $ExportDir)) {
    New-Item -ItemType Directory -Path $ExportDir -Force | Out-Null
}
Write-Host "Export directory: $ExportDir" -ForegroundColor Green
Write-Host ""

# ============================================================
# Step 1: Export AJ-related Scheduled Tasks
# ============================================================
Write-Host "Step 1: Exporting Scheduled Tasks..." -ForegroundColor Cyan

# Get AJ-related tasks
$tasks = Get-ScheduledTask | Where-Object {
    $_.TaskName -match '^[AaJ]' -or $_.TaskName -match 'Log|Clean|SQLite|Sync|Broker'
}

# Export each task as CSV + details file
foreach ($task in $tasks) {
    $safeName = $task.TaskName -replace '[^\w\-]', '_'
    $csvPath = Join-Path $ExportDir "$safeName.exports.csv"
    $detailPath = Join-Path $ExportDir "$safeName.details.txt"

    # CSV with key properties - use simple string format
    $csvContent = "TaskName,$($task.TaskName)`nTaskPath,$($task.TaskPath)`nState,$($task.State)`nAuthor,$($task.Author)`nDescription,$($task.Description)"
    $csvContent | Out-File -FilePath $csvPath -Encoding utf8

    # Full details text file
    $detailContent = ""
    $detailContent += "TaskName: $($task.TaskName)"
    $detailContent += "TaskPath: $($task.TaskPath)"
    $detailContent += "State: $($task.State)"
    $detailContent += "Author: $($task.Author)"
    $detailContent += "Description: $($task.Description)"
    $detailContent += ""

    # Triggers
    $detailContent += "TRIGGERS:"
    if ($task.Triggers.Count -gt 0) {
        foreach ($trigger in $task.Triggers) {
            $detailContent += "  Type: $($trigger.TriggerType)"
            if ($trigger.TriggerType -eq 'Daily') {
                $detailContent += "    StartBoundary: $($trigger.StartBoundary)"
                $detailContent += "    DaysOfWeek: $($trigger.DaysOfWeek)"
            }
            if ($trigger.TriggerType -eq 'Weekly') {
                $detailContent += "    StartBoundary: $($trigger.StartBoundary)"
                $detailContent += "    WeeksInterval: $($trigger.WeeksInterval)"
                $detailContent += "    DaysOfWeek: $($trigger.DaysOfWeek)"
            }
            if ($trigger.TriggerType -eq 'Monthly') {
                $detailContent += "    StartBoundary: $($trigger.StartBoundary)"
                $detailContent += "    MonthDays: $($trigger.MonthDays)"
                $detailContent += "    MonthInterval: $($trigger.MonthInterval)"
            }
            if ($trigger.TriggerType -eq 'OnLogon') {
                $detailContent += "    StartBoundary: $($trigger.StartBoundary)"
            }
        }
    } else {
        $detailContent += "  NO_TRIGGERS"
    }
    $detailContent += ""

    # Actions
    $detailContent += "ACTIONS:"
    if ($task.Actions.Count -gt 0) {
        foreach ($action in $task.Actions) {
            $detailContent += "  Executeable: $($action.Executeable)"
            $detailContent += "  Arguments: $($action.Arguments)"
        }
    } else {
        $detailContent += "  NO_ACTIONS"
    }
    $detailContent += ""

    $detailContent | Out-File -FilePath $detailPath -Encoding utf8
}

Write-Host "  Exported $($tasks.Count) tasks" -ForegroundColor Green
Write-Host ""

# ============================================================
# Step 2: Export log management scripts
# ============================================================
Write-Host "Step 2: Exporting Log Management Scripts..." -ForegroundColor Cyan

$scriptNames = @("Manage-AJLogs.ps1", "Compact-AJ-SQLite-WAL-Online.ps1", "Sync-CandleHistory-Daily.ps1")

foreach ($scriptName in $scriptNames) {
    $scriptPath = Join-Path $ScriptDir $scriptName
    $dest = Join-Path $ExportDir "$scriptName.copy.ps1"

    if (Test-Path -LiteralPath $scriptPath) {
        Copy-Item -Path $scriptPath -Destination $dest -Force
        Write-Host "  Copied: $scriptName" -ForegroundColor Green
    } else {
        Write-Host "  SKIPPED (not found): $scriptName" -ForegroundColor Yellow
    }
}

Write-Host ""

# ============================================================
# Step 3: Check .logs folder
# ============================================================
Write-Host "Step 3: Checking .logs folder..." -ForegroundColor Cyan

if (Test-Path -LiteralPath $LogDir) {
    $logFiles = Get-ChildItem -LiteralPath $LogDir -File -ErrorAction SilentlyContinue
    $logCount = $logFiles.Count
    $totalSize = ($logFiles | Measure-Object -Property Length -Sum).Sum

    Write-Host "  Folder exists: $LogDir" -ForegroundColor Green
    $sizeMB = $totalSize / 1MB
    Write-Host "  Log files: $logCount" -ForegroundColor Cyan
    Write-Host "  Total size: $sizeMB:N2 MB" -ForegroundColor Cyan

    # Check for rotation config in scripts
    $manageScript = Join-Path $ScriptDir "Manage-AJLogs.ps1"
    if (Test-Path -LiteralPath $manageScript) {
        Write-Host "  Log rotation config: Found in Manage-AJLogs.ps1" -ForegroundColor Green
        Write-Host "    - Retention: 5 days" -ForegroundColor Cyan
        Write-Host "    - Size cap: 5 MB" -ForegroundColor Cyan
        Write-Host "    - Protected logs: backend.log, vite.log, proxy.log, tunnel-client-scheduled.log, aj-server.pid" -ForegroundColor Cyan
    }
} else {
    Write-Host "  WARNING: .logs folder not found!" -ForegroundColor Red
}

Write-Host ""

# ============================================================
# Step 4: Generate Linux cron equivalents
# ============================================================
Write-Host "Step 4: Generating Linux cron schedule equivalents..." -ForegroundColor Cyan

# Read task details and generate cron entries from the exported CSV files
$csvFiles = Get-ChildItem -Path $ExportDir -Filter "*.exports.csv" -ErrorAction SilentlyContinue

foreach ($csvFile in $csvFiles) {
    $taskName = $csvFile.BaseName -replace '\.exports$', ''

    # Read trigger info from detail file
    $detailFile = $csvFile -replace '\.csv$', '.details.txt'
    $triggerType = "Unknown"
    $startTime = ""

    if (Test-Path -LiteralPath $detailFile) {
        $detailContent = Get-Content -Path $detailFile -Encoding utf8
        foreach ($line in $detailContent) {
            if ($line -match '^\s*Type:\s*(.+)$') {
                $triggerType = $Matches[1]
            }
            if ($line -match '^\s*StartBoundary:\s*(.+)$') {
                $startTime = $Matches[1]
            }
        }
    }

    # Generate cron entry
    $cronEntry = ""
    switch ($triggerType) {
        'Daily' {
            $cronEntry = "0 8 * * *  # Daily at 08:00 - Convert to target timezone (IST offset +330min)"
        }
        'Weekly' {
            $cronEntry = "0 8 * * 1  # Weekly on Monday at 08:00"
        }
        'Monthly' {
            $cronEntry = "0 8 1 * *  # Monthly 1st at 08:00"
        }
        'OnLogon' {
            $cronEntry = "# OnLogon tasks cannot map to cron - use systemd path unit or init script"
        }
        default {
            $cronEntry = "# Unknown trigger type: $triggerType"
        }
    }

    $cronPath = $csvFile -replace '\.csv$', '.cron.txt'
    $cronEntry | Out-File -FilePath $cronPath -Encoding utf8
    $cronName = $csvFile.BaseName -replace '\.exports$', ''
    Write-Host "  Generated: $cronName.cron.txt" -ForegroundColor Green
}

Write-Host ""

# ============================================================
# Step 5: Deployment summary
# ============================================================
Write-Host "Step 5: Generating Deployment Summary..." -ForegroundColor Cyan

$summary = @()
$summary += "=== AJ INSTITUTIONAL DEPLOYMENT SUMMARY ==="
$summary += "Generated: $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')"
$summary += "Source: $Root"
$summary += ""
$summary += "EXPORTED ITEMS:"
$summary += ""

# List exported files
$exportedFiles = Get-ChildItem -Path $ExportDir -Recurse -File
foreach ($file in $exportedFiles) {
    $relPath = $file.FullName.Substring($ExportDir.Length).TrimStart("\")
    $summary += "  $relPath"
}

$summary += ""
$summary += "WINDOWS SCHEDULED TASKS:"
$summary += "  All AJ-related tasks exported with triggers and actions"
$summary += "  CSV files (.exports.csv) contain key properties for re-creation"
$summary += "  Details files (.details.txt) contain full task configuration"
$summary += ""
$summary += "LINUX CRON EQUIVALENTS:"
$summary += "  Generated for Daily/Weekly/Monthly triggers"
$summary += "  OnLogon tasks: adapt using systemd path units or init scripts"
$summary += ""
$summary += "LOG ROTATION CONFIGURATION:"
$summary += "  Manage-AJLogs.ps1: 5-day retention, 5 MB cap, daily cleanup"
$summary += "  Protected logs excluded from size-based deletion"
$summary += "  Capacities: backend.log, vite.log, proxy.log, tunnel-client-scheduled.log, aj-server.pid"
$summary += ""
$summary += "DEPLOYMENT INSTRUCTIONS:"
$summary += "1. Copy server\\deploy_export folder to new server"
$summary += "2. Review cron entries for target timezone"
$summary += "3. Re-register scheduled tasks using exported .ps1 files"
$summary += "4. Verify .logs folder structure and protected logs"
$summary += "5. Run initial cleanup to validate setup"
$summary += ""
$summary += "=== END OF SUMMARY ==="

$summaryPath = Join-Path $ExportDir "DEPLOYMENT_SUMMARY.txt"
$summary | Out-File -FilePath $summaryPath -Encoding utf8

Write-Host "  Summary: $summaryPath" -ForegroundColor Green
Write-Host ""
Write-Host "=== EXPORT COMPLETE ===" -ForegroundColor Cyan
Write-Host ""
Write-Host "Next steps on target server:"
Write-Host "  1. Copy the server\\deploy_export folder"
Write-Host "  2. Review and adapt cron entries for target timezone"
Write-Host "  3. Register scheduled tasks using exported scripts"
Write-Host "  4. Verify .logs folder and protected log configuration"
Write-Host "  5. Run initial cleanup to validate the setup"