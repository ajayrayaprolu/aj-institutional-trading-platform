# <PROJECT_ROOT>\server\utils\Manage-AJLogs.ps1
# - Cleans .logs: removes .log files older than 5 days.
# - Enforces a 5 MB combined cap on eligible .log files.
# - Protects known active logs and non-log files.
# - Registers a daily scheduled task that expires after 7 days.
# - Audits existing market-data logging for FYERS, Zerodha, AliceBlue and IndStocks.
#
# Run from PowerShell:
# powershell -NoProfile -ExecutionPolicy Bypass -File "<PROJECT_ROOT>\server\utils\Manage-AJLogs.ps1"

[CmdletBinding()]
param(
    [switch]$RunCleanupOnly,
    [string]$Root = (Split-Path -Parent (Split-Path -Parent $PSScriptRoot))
)

$ErrorActionPreference = "Stop"

$Root       = [System.IO.Path]::GetFullPath($Root)
$LogDir     = Join-Path $Root ".logs"
$ScriptDir  = Join-Path $Root "server\utils"
$TaskName   = "AJ-Institutional-Log-Retention"
$MaxBytes  = 5MB
$RetentionDays = 5
$ScheduleDays = 7

# Protect logs that may be actively written by running processes.
# These are excluded from the size-cap deletion pass.
$ProtectedLogNames = @(
    "backend.log",
    "vite.log",
    "proxy.log",
    "tunnel-client-scheduled.log",
    "aj-server.pid"
)

if (-not (Test-Path -LiteralPath $Root)) {
    throw "Project root not found: $Root"
}

New-Item -ItemType Directory -Path $LogDir -Force | Out-Null
New-Item -ItemType Directory -Path $ScriptDir -Force | Out-Null

function Invoke-AJLogCleanup {
    $cutoff = (Get-Date).AddDays(-$RetentionDays)

    # Retention applies only to .log files. PID, JSON state and other files remain untouched.
    $logFiles = @(Get-ChildItem -LiteralPath $LogDir -File -Filter "*.log" -ErrorAction Stop)

    foreach ($file in $logFiles) {
        if ($file.LastWriteTime -lt $cutoff) {
            if ($ProtectedLogNames -contains $file.Name) {
                Write-Host "RETAIN (protected): $($file.Name)"
                continue
            }

            try {
                Remove-Item -LiteralPath $file.FullName -Force
                Write-Host "REMOVED (older than $RetentionDays days): $($file.Name)"
            }
            catch {
                Write-Warning "Could not remove $($file.Name): $($_.Exception.Message)"
            }
        }
    }

    # Recalculate size after retention cleanup.
    $remaining = @(Get-ChildItem -LiteralPath $LogDir -File -Filter "*.log")
    $totalBytes = ($remaining | Measure-Object -Property Length -Sum).Sum
    if ($null -eq $totalBytes) { $totalBytes = 0 }

    Write-Host ("Current .log size: {0:N2} MB" -f ($totalBytes / 1MB))

    # If still over 5 MB, remove oldest unprotected logs first.
    # Protected logs are not deleted or truncated.
    if ($totalBytes -gt $MaxBytes) {
        $deletionCandidates = @(
            $remaining |
                Where-Object { $ProtectedLogNames -notcontains $_.Name } |
                Sort-Object LastWriteTime
        )

        foreach ($file in $deletionCandidates) {
            if ($totalBytes -le $MaxBytes) { break }

            try {
                $fileSize = $file.Length
                Remove-Item -LiteralPath $file.FullName -Force
                $totalBytes -= $fileSize
                Write-Host "REMOVED (5 MB cap): $($file.Name)"
            }
            catch {
                Write-Warning "Could not remove $($file.Name): $($_.Exception.Message)"
            }
        }
    }

    $finalFiles = @(Get-ChildItem -LiteralPath $LogDir -File -Filter "*.log")
    $finalBytes = ($finalFiles | Measure-Object -Property Length -Sum).Sum
    if ($null -eq $finalBytes) { $finalBytes = 0 }

    Write-Host ("Final .log size: {0:N2} MB" -f ($finalBytes / 1MB))

    if ($finalBytes -gt $MaxBytes) {
        Write-Warning "The 5 MB cap could not be reached because protected logs or undeletable files exceed the remaining allowance."
    }
}

function Invoke-BrokerLoggingAudit {
    $serverDir = Join-Path $Root "server"
    if (-not (Test-Path -LiteralPath $serverDir)) {
        Write-Warning "Server source directory not found; broker audit skipped."
        return
    }

    $patterns = @(
        "market.?data",
        "websocket",
        "ws\.",
        "subscribe",
        "tick",
        "quote",
        "logger",
        "logFile",
        "appendFile",
        "createWriteStream",
        "console\.log",
        "console\.error"
    )

    $brokerPaths = [ordered]@{
        FYERS     = @("*fyers*")
        Zerodha   = @("*zerodha*", "*kite*")
        AliceBlue = @("*aliceblue*", "*alice*")
        IndStocks = @("*indstocks*", "*ind.?stocks*")
    }

    $report = Join-Path $LogDir ("Broker_MarketData_Logging_Audit_{0}.txt" -f (Get-Date -Format "yyyy-MM-dd_HHmmss"))
    $lines = [System.Collections.Generic.List[string]]::new()

    $lines.Add("AJ INSTITUTIONAL - BROKER MARKET-DATA LOGGING AUDIT")
    $lines.Add("Generated: $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')")
    $lines.Add("Project: $Root")
    $lines.Add("")
    $lines.Add("This is a read-only source scan. Matches do not by themselves prove that a logger is active at runtime.")
    $lines.Add("")

    foreach ($broker in $brokerPaths.Keys) {
        $lines.Add("==================================================")
        $lines.Add("$broker")
        $lines.Add("==================================================")

        $files = @(
            Get-ChildItem -LiteralPath $serverDir -Recurse -File -ErrorAction SilentlyContinue |
                Where-Object {
                    $name = $_.FullName.ToLowerInvariant()
                    switch ($broker) {
                        "FYERS"     { $name -match "fyers" }
                        "Zerodha"   { $name -match "zerodha|kite" }
                        "AliceBlue" { $name -match "aliceblue|alice" }
                        "IndStocks" { $name -match "indstocks|ind.?stocks" }
                    }
                } |
                Where-Object { $_.Extension -in @(".js", ".mjs", ".cjs", ".ts", ".tsx") }
        )

        if ($files.Count -eq 0) {
            $lines.Add("No broker-specific source files found under server.")
            $lines.Add("")
            continue
        }

        $matches = @(
            Select-String -Path $files.FullName -Pattern $patterns -AllMatches -ErrorAction SilentlyContinue
        )

        if ($matches.Count -eq 0) {
            $lines.Add("No matching logging or market-data references found.")
        }
        else {
            foreach ($match in ($matches | Select-Object -First 100)) {
                $relative = $match.Path.Substring($Root.Length).TrimStart("\")
                $lines.Add(("{0}:{1}: {2}" -f $relative, $match.LineNumber, $match.Line.Trim()))
            }
            if ($matches.Count -gt 100) {
                $lines.Add("... output limited to first 100 matches for this broker.")
            }
        }

        $lines.Add("")
    }

    # Show existing broker-related log filenames as additional evidence.
    $lines.Add("==================================================")
    $lines.Add("EXISTING LOG FILES")
    $lines.Add("==================================================")
    Get-ChildItem -LiteralPath $LogDir -File -Filter "*.log" |
        Sort-Object Name |
        ForEach-Object { $lines.Add(("{0} ({1:N1} KB)" -f $_.Name, ($_.Length / 1KB))) }

    [System.IO.File]::WriteAllLines($report, $lines, [System.Text.UTF8Encoding]::new($false))
    Write-Host "Broker audit report: $report" -ForegroundColor Cyan
}

# Scheduled invocation: perform cleanup only and exit.
if ($RunCleanupOnly) {
    Invoke-AJLogCleanup
    exit 0
}

Write-Host "`n--- 1. Broker market-data logging audit ---" -ForegroundColor Cyan
Invoke-BrokerLoggingAudit

Write-Host "`n--- 2. Initial log cleanup ---" -ForegroundColor Cyan
Invoke-AJLogCleanup

Write-Host "`n--- 3. Register one-week scheduled cleanup ---" -ForegroundColor Cyan

$scriptPath = $MyInvocation.MyCommand.Path
if ([string]::IsNullOrWhiteSpace($scriptPath) -or -not (Test-Path -LiteralPath $scriptPath)) {
    throw "Save this script to $Root\server\utils\Manage-AJLogs.ps1 and run it from that saved file."
}

$powerShellExe = Join-Path $PSHOME "powershell.exe"
$arguments = "-NoProfile -NonInteractive -ExecutionPolicy Bypass -File `"$scriptPath`" -RunCleanupOnly"

$action = New-ScheduledTaskAction `
    -Execute $powerShellExe `
    -Argument $arguments `
    -WorkingDirectory $Root

$startTime = (Get-Date).Date.AddDays(1).AddHours(2)
$endTime = $startTime.AddDays($ScheduleDays)

$trigger = New-ScheduledTaskTrigger -Daily -At $startTime
$trigger.EndBoundary = $endTime.ToString("yyyy-MM-dd'T'HH:mm:ss")

$settings = New-ScheduledTaskSettingsSet `
    -StartWhenAvailable `
    -ExecutionTimeLimit (New-TimeSpan -Minutes 10) `
    -MultipleInstances IgnoreNew

$principal = New-ScheduledTaskPrincipal `
    -UserId ([System.Security.Principal.WindowsIdentity]::GetCurrent().Name) `
    -LogonType Interactive `
    -RunLevel Limited

$task = New-ScheduledTask `
    -Action $action `
    -Trigger $trigger `
    -Settings $settings `
    -Principal $principal `
    -Description "AJ Institutional .logs cleanup: 5-day retention and 5 MB log-file cap. Daily for 7 days."

Register-ScheduledTask -TaskName $TaskName -InputObject $task -Force | Out-Null

Write-Host "`nPASS: Scheduled task registered: $TaskName" -ForegroundColor Green
Write-Host "First scheduled run: $startTime"
Write-Host "Schedule expires:    $endTime"
Write-Host "Retention:           $RetentionDays days"
Write-Host "Combined .log cap:   5 MB"
Write-Host "Folder:              $LogDir"

Write-Host "`nTo inspect the task:"
Write-Host "Get-ScheduledTask -TaskName '$TaskName' | Get-ScheduledTaskInfo"

Write-Host "`nTo remove the task:"
Write-Host "Unregister-ScheduledTask -TaskName '$TaskName' -Confirm:`$false"
