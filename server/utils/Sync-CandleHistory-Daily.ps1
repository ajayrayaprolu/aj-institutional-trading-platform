# File : server/utils/Sync-CandleHistory-Daily.ps1
[CmdletBinding()]
param(
    [string]$Root = '',
    [string]$Date = ''
)

$ErrorActionPreference = 'Stop'

if ([string]::IsNullOrWhiteSpace($Root)) {
    $Root = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
} else {
    $Root = (Resolve-Path -LiteralPath $Root).Path
}

if ([string]::IsNullOrWhiteSpace($Date)) {
    $indiaTime = [TimeZoneInfo]::ConvertTimeBySystemTimeZoneId(
        [DateTimeOffset]::UtcNow,
        'India Standard Time'
    )
    $historyDate = $indiaTime.ToString('yyyy-MM-dd')
} else {
    $parsedDate = [DateTime]::MinValue
    $validDate = [DateTime]::TryParseExact(
        $Date,
        'yyyy-MM-dd',
        [Globalization.CultureInfo]::InvariantCulture,
        [Globalization.DateTimeStyles]::None,
        [ref]$parsedDate
    )
    if (-not $validDate) {
        throw "Invalid date '$Date'. Use YYYY-MM-DD."
    }
    $historyDate = $parsedDate.ToString('yyyy-MM-dd')
}

if (-not (Get-Command npm.cmd -ErrorAction SilentlyContinue)) {
    throw 'npm.cmd was not found in PATH for this scheduled task account.'
}

Write-Host "Starting candle history sync for $historyDate (India time) from $Root"
Push-Location -LiteralPath $Root
try {
    & npm.cmd run history:sync -- "--date=$historyDate"
    $syncExitCode = $LASTEXITCODE
    if ($syncExitCode -eq 2) {
        Write-Warning "Candle history sync completed for $historyDate with warnings: one or more eligible instruments returned no fresh session candles. Review the broker summaries."
    } elseif ($syncExitCode -ne 0) {
        throw "History sync failed with exit code $syncExitCode."
    } else {
        Write-Host "Candle history sync completed for $historyDate."
    }
} finally {
    Pop-Location
}
