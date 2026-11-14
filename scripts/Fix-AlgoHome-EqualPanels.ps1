<#
 Fix-AlgoHome-EqualPanels.ps1
 Run from the project's \scripts folder:
     powershell -ExecutionPolicy Bypass -File .\scripts\Fix-AlgoHome-EqualPanels.ps1

 What it does (AlgoHome.tsx, CSS only - no JSX / logic touched):
   1. Left (chart) panel and right (Option Executions) panel become EQUAL width (1fr / 1fr).
      Previously the last rule gave the right side 1.1fr vs 0.9fr for the chart.
   2. Embedded chart box uses the full panel width (tighter side padding) so the
      right price axis is no longer squeezed/cut.
   3. Chart box height is fitted to the viewport (460px-640px) instead of a fixed
      520px, so the bottom time axis stays visible. Tune --aj-chart-h below if needed.
 A timestamped backup is written next to AlgoHome.tsx. Safe to re-run (idempotent).
#>
$ErrorActionPreference = 'Stop'
$Marker = 'AJ_EQUAL_PANELS_CHART_FIT_V1'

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

        /* AJ_EQUAL_PANELS_CHART_FIT_V1
           Equal-width left chart panel / right Option Executions panel,
           wider embedded chart, full price axis + time axis visible. */
        .aj-home { --aj-chart-h: clamp(460px, calc(100vh - 300px), 640px); }

        @media (min-width: 1101px) {
          .aj-home .aj-grid {
            grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) !important;
            gap: 14px !important;
          }
        }

        .aj-home .aj-market-analysis-card,
        .aj-home .aj-execution-stack,
        .aj-home .aj-execution-stack > .aj-option-execution-card {
          min-width: 0 !important;
          max-width: 100% !important;
          box-sizing: border-box !important;
        }

        /* Chart wrapper: use the whole panel width, minimal side padding */
        .aj-home .aj-market-analysis-card .aj-home-chart {
          padding: 0 3px 6px !important;
          min-width: 0 !important;
          box-sizing: border-box !important;
        }

        /* Chart box: full width, viewport-fitted height so bottom time axis is visible */
        .aj-home .aj-market-analysis-card .aj-home-chart > div {
          width: 100% !important;
          max-width: 100% !important;
          min-width: 0 !important;
          height: var(--aj-chart-h) !important;
          min-height: 460px !important;
          max-height: none !important;
          flex: 0 0 auto !important;
          overflow: hidden !important;
          box-sizing: border-box !important;
        }

        @media (max-width: 1100px) {
          .aj-home { --aj-chart-h: 440px; }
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
Write-Host "Done.   Equal 1fr/1fr panels + wider chart + viewport-fitted height applied." -ForegroundColor Green
Write-Host "Restart/refresh the dev server (Vite/Next) if hot-reload does not pick it up."
