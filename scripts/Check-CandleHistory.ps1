<#
 Check-CandleHistory.ps1  (READ-ONLY diagnostic - changes nothing)
 Run from the project root or the \scripts folder (PowerShell 7 / pwsh recommended):
     pwsh -ExecutionPolicy Bypass -File .\scripts\Check-CandleHistory.ps1
 Optional:
     -Date 2026-11-13      trading day to check (IST)
     -Timeframe 5m         timeframe sent to the history APIs
     -Base https://localhost:3001

 Finds out WHY candles stop at ~12:15 on the last trading day by checking, per broker:
   A) server code : which history routes exist and how each one builds its date range / cache
   B) logs        : what the backend was doing around 11:30-13:30 IST, and when the log for that
                    day ends (server stop/restart, token expiry, 401/429, disconnects)
   C) live probe  : calls each broker history endpoint of your running backend (using the exact
                    URLs your app called, taken from the log when available) and prints candle
                    count + first/last candle time and the last candle of the chosen day
 Output is also saved to  scripts\candle-history-report.txt  - send me that file.
#>
param(
    [string]$Date      = '2026-11-13',
    [string]$Timeframe = '5m',
    [string]$Base      = 'https://localhost:3001',
    [string]$Root      = ''
)
$ErrorActionPreference = 'Continue'
$scriptDir = if ($PSScriptRoot) { $PSScriptRoot } else { (Get-Location).Path }
if (-not $Root) {
    $Root = if (Test-Path (Join-Path $scriptDir 'server')) { $scriptDir } else { Split-Path -Parent $scriptDir }
    if (-not (Test-Path (Join-Path $Root 'server')) -and (Test-Path 'C:\AI-Institutional\server')) { $Root = 'C:\AI-Institutional' }
}
$report = New-Object System.Collections.Generic.List[string]
function Out-Line([string]$s, [string]$color = '') {
    $report.Add($s)
    if ($color) { Write-Host $s -ForegroundColor $color } else { Write-Host $s }
}
Out-Line "=== CANDLE HISTORY CHECK  $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')  day=$Date tf=$Timeframe ===" Cyan
Out-Line "Project root: $Root"

# ------------------------------------------------------------------ A) server code
Out-Line "`n--- A) SERVER HISTORY ROUTES ---" Cyan
$serverDir = Join-Path $Root 'server'
$routeFiles = @()
if (Test-Path $serverDir) {
    $jsFiles = Get-ChildItem -Path $serverDir -Recurse -File -Include *.js,*.cjs,*.mjs -ErrorAction SilentlyContinue |
               Where-Object { $_.FullName -notmatch '\\node_modules\\' }
    $routeHits = $jsFiles | Select-String -Pattern "(get|post|use)\s*\(\s*[`"'`` ][^)]*history" -ErrorAction SilentlyContinue
    foreach ($h in $routeHits) {
        Out-Line ("{0}:{1}  {2}" -f ($h.Path.Replace($Root + '\', '')), $h.LineNumber, $h.Line.Trim())
        $routeFiles += $h.Path
    }
    $routeFiles = $routeFiles | Select-Object -Unique
    if (-not $routeFiles) { Out-Line 'No history routes matched; listing files that mention "history":'
        $jsFiles | Select-String -Pattern 'history' -List | Select-Object -First 15 | ForEach-Object { Out-Line ("  " + $_.Path.Replace($Root + '\', '')) } }
    foreach ($f in $routeFiles) {
        Out-Line ("`n[range / cache logic in {0}]" -f $f.Replace($Root + '\', '')) Yellow
        Select-String -Path $f -Pattern '(range_from|range_to|from\s*[:=]|to\s*[:=]|lookback|days|limit|cache|ttl|MAX_|slice\(|marketClose|closeTime|isMarketOpen|15:30|1530|setHours|Date\.now)' |
            Select-Object -First 40 | ForEach-Object { Out-Line ("  {0}: {1}" -f $_.LineNumber, $_.Line.Trim()) }
    }
} else { Out-Line "server folder not found at $serverDir" Red }

# ------------------------------------------------------------------ B) logs
Out-Line "`n--- B) LOGS AROUND THE CUT-OFF ---" Cyan
$logCandidates = @()
$logCandidates += Get-ChildItem -Path (Join-Path $Root '.logs') -File -ErrorAction SilentlyContinue
$logCandidates += Get-ChildItem -Path (Join-Path $Root 'logs')  -File -ErrorAction SilentlyContinue
$logCandidates += Get-ChildItem -Path (Join-Path $env:USERPROFILE '.pm2\logs') -File -ErrorAction SilentlyContinue
$logCandidates = $logCandidates | Where-Object { $_ } | Sort-Object LastWriteTime -Descending
if (-not $logCandidates) { Out-Line 'No log files found (.logs, logs, ~/.pm2/logs).' Yellow }
$allLogLines = @()
foreach ($lf in ($logCandidates | Select-Object -First 6)) {
    Out-Line ("`n[{0}]  size={1:N0} KB  modified={2}" -f $lf.FullName, ($lf.Length / 1KB), $lf.LastWriteTime) Yellow
    $dayLines = Select-String -Path $lf.FullName -Pattern ([regex]::Escape($Date)) -ErrorAction SilentlyContinue
    if (-not $dayLines) { Out-Line "  no lines containing $Date (log rotated/cleared, or other date format)"; continue }
    Out-Line ("  lines for {0}: {1}" -f $Date, @($dayLines).Count)
    Out-Line ("  FIRST: " + $dayLines[0].Line.Trim().Substring(0, [Math]::Min(220, $dayLines[0].Line.Trim().Length)))
    $last = $dayLines[@($dayLines).Count - 1].Line.Trim()
    Out-Line ("  LAST : " + $last.Substring(0, [Math]::Min(220, $last.Length)))
    $allLogLines += $dayLines
    # window 11:30-13:30 IST  (or 06:00-08:00 UTC) + interesting keywords
    $win = $dayLines | Where-Object { $_.Line -match '\b(11:[3-5]\d|12:\d\d|13:[0-2]\d|06:[0-5]\d|07:[0-5]\d)\b' -and
        $_.Line -match '(?i)(error|err\b|fail|401|403|429|token|expired|unauthor|econn|etimedout|socket|websocket|disconnect|closed|restart|starting|listening|nodemon|crash|exit|history)' }
    Out-Line ("  suspicious lines 11:30-13:30 IST / 06:00-08:00 UTC: {0}" -f @($win).Count)
    $win | Select-Object -First 40 | ForEach-Object { Out-Line ("    " + $_.Line.Trim().Substring(0, [Math]::Min(230, $_.Line.Trim().Length))) }
}

# ------------------------------------------------------------------ C) live probe
Out-Line "`n--- C) LIVE PROBE OF BROKER HISTORY ENDPOINTS ($Base) ---" Cyan
$isPs7 = $PSVersionTable.PSVersion.Major -ge 7
if (-not $isPs7) {
    try { [System.Net.ServicePointManager]::ServerCertificateValidationCallback = { $true } } catch {}
}
# URLs the app itself called (from the log), newest per broker
$urls = @{}
foreach ($l in ($logCandidates | Select-Object -First 3)) {
    Select-String -Path $l.FullName -Pattern '/api/(\w+)/history[^\s"''\]\)]*' -ErrorAction SilentlyContinue | ForEach-Object {
        $m = [regex]::Match($_.Line, '/api/(\w+)/history[^\s"''\]\)]*')
        if ($m.Success) { $urls[$m.Groups[1].Value.ToLower()] = $m.Value }
    }
}
# defaults (used only when the log does not show the exact URL)
$defaults = [ordered]@{
    'indstocks' = "/api/indstocks/history?symbol=NIFTY%2050&timeframe=$Timeframe"
    'fyers'     = "/api/fyers/history?symbol=NSE%3ANIFTY50-INDEX&timeframe=$Timeframe"
    'aliceblue' = "/api/aliceblue/history?symbol=NIFTY%2050&timeframe=$Timeframe"
    'zerodha'   = "/api/zerodha/history/NIFTY%2050?timeframe=$Timeframe"
}
foreach ($k in $defaults.Keys) { if (-not $urls.ContainsKey($k)) { $urls[$k] = $defaults[$k]; $urls["$k#default"] = $true } }

function Convert-Epoch($v) {
    $n = [double]$v
    if ($n -gt 1e12) { $n = $n / 1000 }
    return [DateTimeOffset]::FromUnixTimeSeconds([long]$n)
}
foreach ($broker in ($urls.Keys | Where-Object { $_ -notmatch '#' } | Sort-Object)) {
    $path = $urls[$broker]
    $src  = if ($urls.ContainsKey("$broker#default")) { 'DEFAULT url (symbol may need adjusting)' } else { 'url taken from your log' }
    $full = $Base + $path
    Out-Line ("`n[{0}]  {1}`n  {2}" -f $broker.ToUpper(), $src, $full) Yellow
    try {
        $args2 = @{ Uri = $full; Method = 'GET'; TimeoutSec = 40; UseBasicParsing = $true; Headers = @{ Accept = 'application/json' } }
        if ($isPs7) { $args2['SkipCertificateCheck'] = $true }
        $resp = Invoke-WebRequest @args2
        $data = $resp.Content | ConvertFrom-Json
        $c = if ($data -is [System.Array]) { $data } elseif ($data.candles) { $data.candles } elseif ($data.data) { $data.data } else { @() }
        $c = @($c)
        Out-Line ("  HTTP {0}  candles={1}" -f $resp.StatusCode, $c.Count)
        if ($c.Count -gt 0) {
            $tf = if ($c[0].PSObject.Properties.Name -contains 'time') { 'time' } elseif ($c[0].PSObject.Properties.Name -contains 't') { 't' } else { 'timestamp' }
            $first = Convert-Epoch $c[0].$tf
            $lastC = Convert-Epoch $c[$c.Count - 1].$tf
            $ist = [TimeSpan]::FromHours(5.5)
            Out-Line ("  first candle raw={0}  as-UTC={1:yyyy-MM-dd HH:mm}  as-IST={2:yyyy-MM-dd HH:mm}" -f $c[0].$tf, $first.UtcDateTime, ($first.UtcDateTime + $ist))
            Out-Line ("  last  candle raw={0}  as-UTC={1:yyyy-MM-dd HH:mm}  as-IST={2:yyyy-MM-dd HH:mm}" -f $c[$c.Count-1].$tf, $lastC.UtcDateTime, ($lastC.UtcDateTime + $ist))
            # last candle of the chosen day, trying both interpretations of the time value
            foreach ($mode in @('as-UTC (time already IST-shifted)', 'as-IST (time is real epoch)')) {
                $shift = if ($mode -like 'as-IST*') { $ist } else { [TimeSpan]::Zero }
                $dayC = $c | Where-Object { ((Convert-Epoch $_.$tf).UtcDateTime + $shift).ToString('yyyy-MM-dd') -eq $Date }
                $dayC = @($dayC)
                if ($dayC.Count -gt 0) {
                    $dl = (Convert-Epoch $dayC[$dayC.Count - 1].$tf).UtcDateTime + $shift
                    $df = (Convert-Epoch $dayC[0].$tf).UtcDateTime + $shift
                    Out-Line ("  {0}: {1} candles on {2}, {3:HH:mm} -> {4:HH:mm}   (full day = 09:15 -> 15:25)" -f $mode, $dayC.Count, $Date, $df, $dl)
                }
            }
        } else { Out-Line '  EMPTY response' Red }
    } catch {
        $msg = $_.Exception.Message
        Out-Line ("  FAILED: " + $msg) Red
        if ($_.ErrorDetails.Message) { Out-Line ("  body: " + $_.ErrorDetails.Message.Substring(0, [Math]::Min(300, $_.ErrorDetails.Message.Length))) Red }
    }
}

$out = Join-Path $scriptDir 'candle-history-report.txt'
$report | Set-Content -Path $out -Encoding UTF8
Write-Host "`nReport saved: $out" -ForegroundColor Green
Write-Host 'Send me that file (or paste it) and I will pinpoint the cause.'
