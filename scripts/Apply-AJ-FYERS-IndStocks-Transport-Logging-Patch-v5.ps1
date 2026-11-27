$ErrorActionPreference = "Stop"
$root = "C:\AI-Institutional"
$targets = @{
    FyersFeed = Join-Path $root "server\fyers\FyersFeed.js"
    IndstocksFeed = Join-Path $root "server\indstocks\INDstocksFeed.js"
    IndstocksWebSocket = Join-Path $root "server\indstocks\websocket.js"
}
foreach ($path in $targets.Values) {
    if (-not (Test-Path -LiteralPath $path)) { throw "Required live file missing: $path. No files changed." }
}
$src = @{}
foreach ($key in $targets.Keys) { $src[$key] = [IO.File]::ReadAllText($targets[$key]) }

function Replace-RegexOnce([string]$text, [string]$pattern, [string]$replacement, [string]$label) {
    $matches = [regex]::Matches($text, $pattern)
    if ($matches.Count -ne 1) {
        throw "Preflight failed: '$label' expected exactly 1 match; found $($matches.Count). No files changed."
    }
    $evaluator = [System.Text.RegularExpressions.MatchEvaluator]{
        param($m)
        if ($m.Groups.Count -gt 1) { return $replacement.Replace('$1', $m.Groups[1].Value) }
        return $replacement
    }
    return [regex]::Replace($text, $pattern, $evaluator)
}

# FYERS: attach status callback supported by the existing scoped transport.
$src.FyersFeed = Replace-RegexOnce $src.FyersFeed '(?s)state\.client\s*=\s*createScopedFyersWebSocket\(scope,\s*tick\s*=>\s*\{\s*logMarketDataTick\("FYERS",\s*tick,\s*scope\s*\|\|\s*\{\}\);\s*if\s*\(typeof state\.tickCallback === "function"\)\s*state\.tickCallback\(tick\);\s*\}\s*\);' @'
state.client = createScopedFyersWebSocket(scope, tick => {
            logMarketDataTick("FYERS", tick, scope || {});
            if (typeof state.tickCallback === "function") state.tickCallback(tick);
        }, {
            onStatus: ({ status, detail }) => {
                const eventName = ({
                    connected: "connected",
                    disconnected: "disconnected",
                    "socket-error": "socket_error",
                    error: "worker_start_error",
                    "worker-error": "worker_error",
                    "worker-exit": "worker_exit",
                    "restart-failed": "restart_failed"
                })[status] || "transport_status";
                logMarketDataEvent("FYERS", eventName, {
                    transport: "worker",
                    status,
                    detail: String(detail || "").slice(0, 240)
                }, scope || {});
            }
        });
'@ "FYERS scoped transport callback"

$src.FyersFeed = Replace-RegexOnce $src.FyersFeed 'logMarketDataEvent\("FYERS",\s*"connected",\s*\{\s*transport:\s*"worker"\s*\},\s*scope\s*\|\|\s*\{\}\s*\);' 'logMarketDataEvent("FYERS", "connection_started", { transport: "worker" }, scope || {});' "FYERS connection-start event"

# IndStocks adapter event is a start request, not confirmation of WebSocket open.
$src.IndstocksFeed = Replace-RegexOnce $src.IndstocksFeed 'logMarketDataEvent\("INDSTOCKS",\s*"connected",\s*\{\s*transport:\s*"websocket"\s*\},\s*context\?\.scope\s*\|\|\s*context\s*\|\|\s*\{\}\s*\);' 'logMarketDataEvent("INDSTOCKS", "connection_started", { transport: "websocket" }, context?.scope || context || {});' "IndStocks connection-start event"

# Import shared logger once.
$src.IndstocksWebSocket = Replace-RegexOnce $src.IndstocksWebSocket '(?m)^import \{ getAccessToken, getSessionPath, tokenEvents \} from "\./token\.js";\s*$' 'import { getAccessToken, getSessionPath, tokenEvents } from "./token.js";' + "`r`n" + 'import { logMarketDataEvent } from "../utils/AJMarketDataLogger.js";' "IndStocks logger import"

# Actual transport lifecycle events.
$src.IndstocksWebSocket = Replace-RegexOnce $src.IndstocksWebSocket '(?m)^(\s*)console\.log\("\[INDSTOCKS WS\] Connected\."\);' '$1logMarketDataEvent("INDSTOCKS", "connected", { transport: "websocket" }, normalizedScope);' + "`r`n" + '$1console.log("[INDSTOCKS WS] Connected.");' "IndStocks socket open"
$src.IndstocksWebSocket = Replace-RegexOnce $src.IndstocksWebSocket '(?m)^(\s*)console\.log\("\[INDSTOCKS WS\] Disconnected\."\);' '$1logMarketDataEvent("INDSTOCKS", "disconnected", { transport: "websocket", intentional: Boolean(intentionalClose) }, normalizedScope);' + "`r`n" + '$1console.log("[INDSTOCKS WS] Disconnected.");' "IndStocks socket close"

$src.IndstocksWebSocket = Replace-RegexOnce $src.IndstocksWebSocket '(?m)^(\s*)const header = name => response\.headers\?\.\[name\] \?\? null;\s*$' '$1const header = name => response.headers?.[name] ?? null;' + "`r`n" + '$1logMarketDataEvent("INDSTOCKS", "handshake_rejected", {' + "`r`n" + '$1    status: response.statusCode ?? null,' + "`r`n" + '$1    message: response.statusMessage ?? null,' + "`r`n" + '$1    server: header("server"),' + "`r`n" + '$1    retryAfter: header("retry-after"),' + "`r`n" + '$1    cfRay: header("cf-ray")' + "`r`n" + '$1}, normalizedScope);' "IndStocks handshake metadata"
$src.IndstocksWebSocket = Replace-RegexOnce $src.IndstocksWebSocket '(?m)^(\s*)console\.error\("\[INDSTOCKS WS\] Error:",\s*error\?\.(?:message)\s*\?\?\s*error\);' '$1logMarketDataEvent("INDSTOCKS", "socket_error", { message: String(error?.message ?? error).slice(0, 240) }, normalizedScope);' + "`r`n" + '$1console.error("[INDSTOCKS WS] Error:", error?.message ?? error);' "IndStocks socket error"
$src.IndstocksWebSocket = Replace-RegexOnce $src.IndstocksWebSocket '(?m)^(\s*)console\.error\("\[INDSTOCKS WS\] Connection failed:",\s*error\?\.(?:message)\s*\?\?\s*error\);' '$1logMarketDataEvent("INDSTOCKS", "connection_failed", { message: String(error?.message ?? error).slice(0, 240), reason: error?.indstocksReason ?? null }, normalizedScope);' + "`r`n" + '$1console.error("[INDSTOCKS WS] Connection failed:", error?.message ?? error);' "IndStocks connection failure"

$src.IndstocksWebSocket = Replace-RegexOnce $src.IndstocksWebSocket '(?s)(const delay = Math\.max\(backoff,\s*\(retryAfterMs \?\? 0\) \+ 1000\);\s*)' '$1' + "`r`n" + '    logMarketDataEvent("INDSTOCKS", "reconnect_scheduled", { attempt: reconnectAttempts, delayMs: delay }, normalizedScope);' "IndStocks reconnect scheduling"

# Ensure transformed files have the expected logger hooks before any write.
foreach ($check in @(
    @{ Key="FyersFeed"; Pattern='onStatus:\s*\(\{\s*status,\s*detail\s*\}\)\s*=>' },
    @{ Key="IndstocksFeed"; Pattern='"connection_started"' },
    @{ Key="IndstocksWebSocket"; Pattern='logMarketDataEvent\("INDSTOCKS",\s*"connected"' },
    @{ Key="IndstocksWebSocket"; Pattern='logMarketDataEvent\("INDSTOCKS",\s*"disconnected"' },
    @{ Key="IndstocksWebSocket"; Pattern='logMarketDataEvent\("INDSTOCKS",\s*"handshake_rejected"' },
    @{ Key="IndstocksWebSocket"; Pattern='logMarketDataEvent\("INDSTOCKS",\s*"socket_error"' },
    @{ Key="IndstocksWebSocket"; Pattern='logMarketDataEvent\("INDSTOCKS",\s*"connection_failed"' },
    @{ Key="IndstocksWebSocket"; Pattern='logMarketDataEvent\("INDSTOCKS",\s*"reconnect_scheduled"' }
)) {
    if (-not [regex]::IsMatch($src[$check.Key], $check.Pattern)) {
        throw "Transformed-source validation failed for $($check.Key): $($check.Pattern). No files changed."
    }
}

$stamp = Get-Date -Format "yyyyMMdd_HHmmss"
$backup = Join-Path $root "backups\AJ-FYERS-IndStocks-Transport-Logging_$stamp"
New-Item -ItemType Directory -Path $backup -Force | Out-Null
foreach ($key in $targets.Keys) {
    Copy-Item -LiteralPath $targets[$key] -Destination (Join-Path $backup ([IO.Path]::GetFileName($targets[$key]))) -ErrorAction Stop
}
try {
    foreach ($key in $targets.Keys) {
        [IO.File]::WriteAllText($targets[$key], $src[$key], [Text.UTF8Encoding]::new($false))
    }
    Push-Location $root
    try {
        foreach ($path in $targets.Values) {
            & node --check $path
            if ($LASTEXITCODE -ne 0) { throw "Node syntax check failed: $path" }
        }
        & npm run build
        if ($LASTEXITCODE -ne 0) { throw "npm run build failed." }
    } finally { Pop-Location }
    Write-Host "PATCH APPLIED AND VERIFIED. Backup: $backup" -ForegroundColor Green
} catch {
    foreach ($key in $targets.Keys) {
        Copy-Item -LiteralPath (Join-Path $backup ([IO.Path]::GetFileName($targets[$key]))) -Destination $targets[$key] -Force
    }
    Write-Error "Patch failed; original files restored from $backup. $($_.Exception.Message)"
    exit 1
}
