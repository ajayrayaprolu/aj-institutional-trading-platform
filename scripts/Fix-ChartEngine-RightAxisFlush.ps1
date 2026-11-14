<#
 Fix-ChartEngine-RightAxisFlush.ps1
 Run from the project's \scripts folder:
     powershell -ExecutionPolicy Bypass -File .\scripts\Fix-ChartEngine-RightAxisFlush.ps1

 Removes the empty gap between the right price axis and the chart window border
 (embedded AlgoHome chart only, chartId "aj-algo-home-chart").

 In ChartEngine.tsx the AlgoHome chart is shifted with
     width: "calc(100% + 52px)", marginLeft: -60
 which leaves the chart's right edge short of the window border. This changes ONLY the width to
 "auto" so the chart stretches from its left shift (-60, unchanged) to exactly the right border.
 Other charts are untouched. A timestamped backup is created; safe to re-run.
#>
$ErrorActionPreference = 'Stop'
$Marker = 'AJ_ALGOHOME_RIGHT_AXIS_FLUSH_V2'

$scriptDir   = if ($PSScriptRoot) { $PSScriptRoot } else { (Get-Location).Path }
$projectRoot = Split-Path -Parent $scriptDir
$searchRoots = @($projectRoot, 'C:\AI-Institutional') | Where-Object { $_ -and (Test-Path $_) } | Select-Object -Unique

$target = $null
foreach ($root in $searchRoots) {
    $hits = Get-ChildItem -Path $root -Recurse -Filter 'ChartEngine.tsx' -File -ErrorAction SilentlyContinue |
            Where-Object { $_.FullName -notmatch '\\(node_modules|dist|build|\.next|\.git|backups?)\\' }
    if ($hits) {
        $target = ($hits | Sort-Object { if ($_.FullName -match '\\src\\') { 0 } else { 1 } }, { $_.FullName.Length } | Select-Object -First 1).FullName
        break
    }
}
if (-not $target) { throw "ChartEngine.tsx not found under: $($searchRoots -join ', ')" }
Write-Host "Target : $target"

$bytes  = [System.IO.File]::ReadAllBytes($target)
$hasBom = ($bytes.Length -ge 3 -and $bytes[0] -eq 0xEF -and $bytes[1] -eq 0xBB -and $bytes[2] -eq 0xBF)
$utf8   = New-Object System.Text.UTF8Encoding($hasBom)
$text   = $utf8.GetString($bytes)
if ($hasBom) { $text = $text.TrimStart([char]0xFEFF) }

if ($text.Contains($Marker)) { Write-Host "Already applied ($Marker). Nothing to do." -ForegroundColor Yellow; exit 0 }

# width: "calc(100% + 52px)", <ws> marginLeft: -60   ->   width: "auto" (marginLeft unchanged)
$pattern = 'width:\s*"calc\(100%\s*\+\s*52px\)"(,\s*marginLeft:\s*-60)'
$matches = [regex]::Matches($text, $pattern)
if ($matches.Count -ne 1) { throw "Expected exactly 1 match of the AlgoHome gutter style, found $($matches.Count). Aborting without changes." }

$replacement = '/* ' + $Marker + ' */ width: "auto"$1'
$new = [regex]::Replace($text, $pattern, $replacement)
if (-not $new.Contains($Marker)) { throw 'Patch verification failed; file not modified.' }

$backup = "$target.bak_$(Get-Date -Format 'yyyyMMdd_HHmmss')"
Copy-Item -LiteralPath $target -Destination $backup -Force
[System.IO.File]::WriteAllText($target, $new, $utf8)

Write-Host "Backup : $backup" -ForegroundColor DarkGray
Write-Host "Done.   Right price axis now sits flush against the chart window border." -ForegroundColor Green
Write-Host "Refresh the page (restart the dev server if hot-reload does not pick it up)."
