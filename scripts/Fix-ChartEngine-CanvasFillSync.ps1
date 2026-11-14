<#
 Fix-ChartEngine-CanvasFillSync.ps1
 Run from the project's \scripts folder:
     powershell -ExecutionPolicy Bypass -File .\scripts\Fix-ChartEngine-CanvasFillSync.ps1

 PROBLEM
   On the embedded AlgoHome chart the chart canvas keeps a STALE size after its panel is
   re-laid out (we changed the panel widths), so an empty strip is left between the right
   price axis and the chart window border. The strip does not change when the panel width
   changes, which is the signature of a stale canvas size.

 FIX (ChartEngine.tsx, only chartId "aj-algo-home-chart")
   Adds one small useEffect that measures the exact symptom (gap between the right-most chart
   canvas and the chart box edge) and, when a gap is found, calls chart.resize() with the real
   container size. It re-checks on container resize, window resize and every 700 ms.
   No other chart is affected. Timestamped backup is created; safe to re-run.
#>
$ErrorActionPreference = 'Stop'
$Marker = 'AJ_ALGOHOME_CANVAS_FILL_SYNC_V3'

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
$nl     = if ($text.Contains("`r`n")) { "`r`n" } else { "`n" }

if ($text.Contains($Marker)) { Write-Host "Already applied ($Marker). Nothing to do." -ForegroundColor Yellow; exit 0 }

$effect = @'
    // AJ_ALGOHOME_CANVAS_FILL_SYNC_V3
    // The embedded AlgoHome chart can keep a stale canvas size after its panel is
    // re-laid out, leaving an empty strip between the price axis and the window
    // border. Detect that exact symptom and re-sync the chart to its container.
    useEffect(() => {

        if (chartId !== "aj-algo-home-chart") {
            return;
        }

        let attempts = 0;

        const sync = () => {

            const el = chartRef.current;
            const c = chart.current;

            if (!el || !c) {
                return;
            }

            const w = el.clientWidth;
            const h = el.clientHeight;

            if (w <= 0 || h <= 0) {
                return;
            }

            const canvases = Array.from(el.querySelectorAll("canvas"));

            if (canvases.length === 0) {
                return;
            }

            const innerRight =
                el.getBoundingClientRect().right - el.clientLeft;

            const canvasRight = Math.max(
                ...canvases.map(cv => cv.getBoundingClientRect().right)
            );

            const gap = innerRight - canvasRight;

            if (gap > 2 && gap < 140 && attempts < 10) {
                attempts += 1;
                c.resize(w, h);
            } else if (gap <= 2) {
                attempts = 0;
            }

        };

        const observer = new ResizeObserver(sync);

        if (chartRef.current) {
            observer.observe(chartRef.current);

            if (chartRef.current.parentElement) {
                observer.observe(chartRef.current.parentElement);
            }
        }

        const timer = window.setInterval(sync, 650);
        window.addEventListener("resize", sync);
        sync();

        return () => {
            observer.disconnect();
            window.clearInterval(timer);
            window.removeEventListener("resize", sync);
        };

    }, [chartId, chartStyle]);

'@
$effect = ($effect -replace "`r`n", "`n") -replace "`n", $nl

# insert right before the "// RENDER" section header (exactly one expected)
$anchor = [regex]::Matches($text, '(?:\r?\n)(    //-{10,}\r?\n    // RENDER\r?\n    //-{10,}\r?\n)')
if ($anchor.Count -ne 1) { throw "Expected exactly 1 RENDER section anchor, found $($anchor.Count). Aborting without changes." }
$insertAt = $anchor[0].Groups[1].Index
$new = $text.Substring(0, $insertAt) + $effect + $text.Substring($insertAt)

if (-not $new.Contains($Marker)) { throw 'Patch verification failed; file not modified.' }

$backup = "$target.bak_$(Get-Date -Format 'yyyyMMdd_HHmmss')"
Copy-Item -LiteralPath $target -Destination $backup -Force
[System.IO.File]::WriteAllText($target, $new, $utf8)

Write-Host "Backup : $backup" -ForegroundColor DarkGray
Write-Host "Done.   Chart canvas now re-syncs to its container (gap at right price axis removed)." -ForegroundColor Green
Write-Host "Refresh the page (restart the dev server if hot-reload does not pick it up)."
