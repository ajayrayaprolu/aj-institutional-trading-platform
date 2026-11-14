<#
 Add-ChartGapDebug.ps1   (TEMPORARY diagnostic - no DevTools needed)
 Run from the project's \scripts folder:
     powershell -ExecutionPolicy Bypass -File .\scripts\Add-ChartGapDebug.ps1          # add
     powershell -ExecutionPolicy Bypass -File .\scripts\Add-ChartGapDebug.ps1 -Remove  # remove again

 Adds a small black/green read-out in the TOP-LEFT corner of the browser window that shows live
 measurements of the AlgoHome embedded chart (box, host, table, canvases, gear, GAP in px).
 Refresh the page, take a screenshot of the WHOLE window (read-out + chart) and send it.
 It only runs for chartId "aj-algo-home-chart" and removes itself when the chart unmounts.
#>
param([switch]$Remove)
$ErrorActionPreference = 'Stop'
$Begin = '// AJ_DEBUG_GAP_BEGIN'
$End   = '// AJ_DEBUG_GAP_END'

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

if ($Remove) {
    $rx = '(?s)    // AJ_DEBUG_GAP_BEGIN.*?// AJ_DEBUG_GAP_END\r?\n(\r?\n)?'
    if (-not [regex]::IsMatch($text, $rx)) { Write-Host 'Debug block not present. Nothing to remove.' -ForegroundColor Yellow; exit 0 }
    $new = [regex]::Replace($text, $rx, '')
    $backup = "$target.bak_$(Get-Date -Format 'yyyyMMdd_HHmmss')"
    Copy-Item -LiteralPath $target -Destination $backup -Force
    [System.IO.File]::WriteAllText($target, $new, $utf8)
    Write-Host 'Debug read-out removed.' -ForegroundColor Green
    exit 0
}

if ($text.Contains($Begin)) { Write-Host 'Debug block already present. Nothing to do.' -ForegroundColor Yellow; exit 0 }

$effect = @'
    // AJ_DEBUG_GAP_BEGIN
    useEffect(() => {

        if (chartId !== "aj-algo-home-chart") {
            return;
        }

        const panel = document.createElement("pre");
        panel.style.cssText =
            "position:fixed;top:6px;left:6px;z-index:2147483647;margin:0;" +
            "padding:6px 8px;background:#000;color:#0f0;border:1px solid #0f0;" +
            "font:11px/1.35 Consolas,monospace;pointer-events:none;white-space:pre;";
        document.body.appendChild(panel);

        const f = (n: number) => Math.round(n * 10) / 10;

        const R = (e: Element | null | undefined) => {
            if (!e) {
                return "n/a";
            }
            const b = e.getBoundingClientRect();
            return "L" + f(b.left) + " R" + f(b.right) + " W" + f(b.width);
        };

        const tick = () => {

            const el = chartRef.current;

            if (!el) {
                panel.textContent = "AJ GAP DEBUG: no chart box yet";
                return;
            }

            const host = el.parentElement;
            const cs = getComputedStyle(el);
            const canv = Array.from(el.querySelectorAll("canvas"));
            const rights = Array.from(
                new Set(canv.map(c => Math.round(c.getBoundingClientRect().right)))
            ).sort((a, b) => a - b);
            const maxR = rights.length > 0 ? rights[rights.length - 1] : 0;
            const hostR = host ? host.getBoundingClientRect().right : 0;
            const tds = Array.from(el.querySelectorAll("td")).map(td => {
                const b = td.getBoundingClientRect();
                return Math.round(b.left) + "-" + Math.round(b.right);
            });

            panel.textContent = [
                "AJ GAP DEBUG  dpr=" + window.devicePixelRatio + "  viewport=" + window.innerWidth + "x" + window.innerHeight,
                "chart box : " + R(el) + "  client=" + el.clientWidth + "x" + el.clientHeight,
                "box style : mL=" + cs.marginLeft + " mR=" + cs.marginRight + " width=" + cs.width + " borderR=" + cs.borderRightWidth,
                "host      : " + R(host),
                "engine    : " + R(host?.parentElement),
                "tv div    : " + R(el.querySelector(".tv-lightweight-charts")),
                "table     : " + R(el.querySelector("table")),
                "gear btn  : " + R(el.querySelector("button[title='Chart settings']")),
                "canvas right edges: " + rights.join(", "),
                "td x-ranges: " + tds.join("  "),
                "GAP (host right - max canvas right) = " + f(hostR - maxR) + " px"
            ].join("\n");

        };

        const timer = window.setInterval(tick, 500);
        tick();

        return () => {
            window.clearInterval(timer);
            panel.remove();
        };

    }, [chartId, chartStyle]);
    // AJ_DEBUG_GAP_END

'@
$effect = ($effect -replace "`r`n", "`n") -replace "`n", $nl

$anchor = [regex]::Matches($text, '(?:\r?\n)(    //-{10,}\r?\n    // RENDER\r?\n    //-{10,}\r?\n)')
if ($anchor.Count -ne 1) { throw "Expected exactly 1 RENDER section anchor, found $($anchor.Count). Aborting without changes." }
$insertAt = $anchor[0].Groups[1].Index
$new = $text.Substring(0, $insertAt) + $effect + $text.Substring($insertAt)

$backup = "$target.bak_$(Get-Date -Format 'yyyyMMdd_HHmmss')"
Copy-Item -LiteralPath $target -Destination $backup -Force
[System.IO.File]::WriteAllText($target, $new, $utf8)

Write-Host "Backup : $backup" -ForegroundColor DarkGray
Write-Host 'Done. Refresh the page: a green read-out appears top-left. Screenshot the whole window and send it.' -ForegroundColor Green
