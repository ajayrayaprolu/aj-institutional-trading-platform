<#
 Fix-AlgoHome-ChartAxisVisible.ps1
 Run from the project's \scripts folder:
     powershell -ExecutionPolicy Bypass -File .\scripts\Fix-AlgoHome-ChartAxisVisible.ps1

 ROOT CAUSE (AlgoHome.tsx, CSS only):
   The rule  ".aj-home-chart table / th / td { padding:4px 3px !important; table-layout:fixed ... }"
   was written for the AJ Institutional Dashboard table, but it ALSO hits the internal <table>
   that lightweight-charts uses to lay out the chart (price axis cell, time axis row).
   Its padding overrides the chart's inline "padding:0", so the price-axis cell and the time-axis
   row get clipped -> 8-char prices like 32628.55 show as 32628, and the date/time row is cut.

 FIX: scoped override for ".tv-lightweight-charts" tables/cells only (padding:0, auto layout).
 The dashboard table below the chart keeps its compact styling. Backup is created; idempotent.
#>
$ErrorActionPreference = 'Stop'
$Marker = 'AJ_CHART_INTERNAL_TABLE_FIX_V2'

# ---------- locate AlgoHome.tsx ----------
$scriptDir   = if ($PSScriptRoot) { $PSScriptRoot } else { (Get-Location).Path }
$projectRoot = Split-Path -Parent $scriptDir
$searchRoots = @($projectRoot, 'C:\AI-Institutional') | Where-Object { $_ -and (Test-Path $_) } | Select-Object -Unique

$target = $null
foreach ($root in $searchRoots) {
    $hits = Get-ChildItem -Path $root -Recurse -Filter 'AlgoHome.tsx' -File -ErrorAction SilentlyContinue |
            Where-Object { $_.FullName -notmatch '\\(node_modules|dist|build|\.next|\.git|backups?)\\' }
    if ($hits) {
        $target = ($hits | Sort-Object { if ($_.FullName -match '\\src\\') { 0 } else { 1 } }, { $_.FullName.Length } | Select-Object -First 1).FullName
        break
    }
}
if (-not $target) { throw "AlgoHome.tsx not found under: $($searchRoots -join ', ')" }
Write-Host "Target : $target"

# ---------- read (preserve BOM + line endings) ----------
$bytes  = [System.IO.File]::ReadAllBytes($target)
$hasBom = ($bytes.Length -ge 3 -and $bytes[0] -eq 0xEF -and $bytes[1] -eq 0xBB -and $bytes[2] -eq 0xBF)
$utf8   = New-Object System.Text.UTF8Encoding($hasBom)
$text   = $utf8.GetString($bytes)
if ($hasBom) { $text = $text.TrimStart([char]0xFEFF) }
$nl     = if ($text.Contains("`r`n")) { "`r`n" } else { "`n" }

if ($text.Contains($Marker)) {
    Write-Host "Already applied ($Marker). Nothing to do." -ForegroundColor Yellow
    exit 0
}

# ---------- CSS override block (appended LAST so it wins) ----------
$css = @'

        /* AJ_CHART_INTERNAL_TABLE_FIX_V2
           Undo the dashboard-table compaction for lightweight-charts' own layout table,
           so the right price axis (full 8-char labels) and bottom time axis are not clipped. */
        .aj-home .aj-market-analysis-card .aj-home-chart .tv-lightweight-charts table {
          width: 100% !important;
          max-width: none !important;
          table-layout: auto !important;
          border-collapse: separate !important;
          border-spacing: 0 !important;
        }
        .aj-home .aj-market-analysis-card .aj-home-chart .tv-lightweight-charts th,
        .aj-home .aj-market-analysis-card .aj-home-chart .tv-lightweight-charts td {
          padding: 0 !important;
          box-sizing: content-box !important;
          white-space: nowrap !important;
          overflow-wrap: normal !important;
          word-break: normal !important;
        }
        .aj-home .aj-market-analysis-card .aj-home-chart .tv-lightweight-charts {
          max-width: none !important;
        }
'@
$css = ($css -replace "`r`n", "`n") -replace "`n", $nl

# ---------- insert just before the closing backtick of the template literal ----------
$styleEnd = $text.IndexOf('</style>', [StringComparison]::Ordinal)
if ($styleEnd -lt 0) { throw "</style> not found - file layout differs from expected." }
$tick = $text.LastIndexOf('`}', $styleEnd, [StringComparison]::Ordinal)
if ($tick -lt 0) { throw "Closing template-literal not found before </style>." }
$between = $text.Substring($tick + 2, $styleEnd - ($tick + 2))
if ($between.Trim().Length -ne 0) { throw "Unexpected content between style template end and </style>; aborting." }

$new = $text.Substring(0, $tick) + $css + $nl + '  ' + $text.Substring($tick)

if (-not $new.Contains($Marker) -or $new.Length -le $text.Length) { throw 'Patch verification failed; file not modified.' }

# ---------- backup + write ----------
$backup = "$target.bak_$(Get-Date -Format 'yyyyMMdd_HHmmss')"
Copy-Item -LiteralPath $target -Destination $backup -Force
[System.IO.File]::WriteAllText($target, $new, $utf8)

Write-Host "Backup : $backup" -ForegroundColor DarkGray
Write-Host "Done.   Chart price axis + time axis clipping fix applied." -ForegroundColor Green
Write-Host "Restart/refresh the dev server (Vite/Next) if hot-reload does not pick it up."
