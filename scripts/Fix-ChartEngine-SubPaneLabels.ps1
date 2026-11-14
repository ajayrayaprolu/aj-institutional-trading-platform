<#
 Fix-ChartEngine-SubPaneLabels.ps1
 Run from the project's \scripts folder:
     powershell -ExecutionPolicy Bypass -File .\scripts\Fix-ChartEngine-SubPaneLabels.ps1
 (add  -KeepDebug  only if you want to keep the green debug read-out)

 PROBLEM
   RSI / ADX sub-panes share the price axis with the main pane (axis ~70px, sized by labels
   like 25146.77), but their own labels are short (75.00, 31.66, 100.00, 25.00...). The
   coloured label boxes are only as wide as their text, so they stop short of the axis and
   leave a gap at the right.

 FIX (ChartEngine.tsx)
   * Adds a tiny helper that pads RSI / ADX price labels with digit-width spaces (U+2007) up to
     the character count of the main pane's price label (e.g. 25101.35 -> 8 chars), so every
     label box has the same width as the main pane. The count follows the live symbol price.
   * Applies it through priceFormat (custom formatter) on the RSI series and the ADX series
     only (axis tick labels and the 75/25/20/100 line labels use it automatically).
   * Unless -KeepDebug is given, ALSO removes the green AJ GAP DEBUG read-out block.
 Backup is created. Safe to re-run.
#>
param([switch]$KeepDebug)
$ErrorActionPreference = 'Stop'
$Marker = 'AJ_ALGOHOME_SUBPANE_LABEL_ALIGN_V6'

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
$orig   = $text
$changed = $false

# ---------- 1) label-align helper + sub-pane formatters ----------
if ($text.Contains($Marker)) {
    Write-Host "Label alignment already applied ($Marker)." -ForegroundColor Yellow
} else {
    $pAnchor = 'const latestClose =\s*candles\.length > 0\s*\?\s*Number\(candles\[candles\.length - 1\]\.close\)\s*:\s*null;'
    $pRsi    = 'color:\s*"#f59e0b",\s*lineWidth:\s*2,\s*lastValueVisible:\s*true,'
    $pAdx    = 'color:\s*"#a78bfa",\s*lineWidth:\s*2,\s*lastValueVisible:\s*true,'

    foreach ($p in @($pAnchor, $pRsi, $pAdx)) {
        $c = [regex]::Matches($text, $p).Count
        if ($c -ne 1) { throw "Expected exactly 1 match for pattern [$p] but found $c. Aborting without changes." }
    }

    $helper = @'

    // AJ_ALGOHOME_SUBPANE_LABEL_ALIGN_V6
    // RSI / ADX share the price axis with the main pane. Pad their price labels to the
    // same character count as the main price label so all label boxes have equal width.
    const mainLabelCharsRef = useRef<number>(8);
    mainLabelCharsRef.current =
        latestClose != null && Number.isFinite(latestClose)
            ? Math.abs(latestClose).toFixed(2).length
            : 8;

    const alignSubPaneLabel = (value: number): string => {
        const text = Number(value).toFixed(2);
        return text.padStart(mainLabelCharsRef.current, "\u2007");
    };
'@
    $helper = ($helper -replace "`r`n", "`n") -replace "`n", $nl

    $fmt = @'

                    priceFormat: {
                        type: "custom",
                        minMove: 0.01,
                        formatter: (value: number) => alignSubPaneLabel(value),
                    },
'@
    $fmt = ($fmt -replace "`r`n", "`n") -replace "`n", $nl
    # drop the leading blank line of the here-string, keep a single line break
    $fmt = $fmt.Substring($nl.Length - 0)
    $fmt = $nl + $fmt.TrimStart("`r","`n")

    # apply from the bottom of the file upwards so earlier indexes stay valid
    $edits = @()
    foreach ($pair in @(@($pAnchor, $helper), @($pRsi, $fmt), @($pAdx, $fmt))) {
        $m = [regex]::Matches($text, $pair[0])[0]
        $edits += [pscustomobject]@{ Pos = $m.Index + $m.Length; Add = $pair[1] }
    }
    foreach ($e in ($edits | Sort-Object Pos -Descending)) {
        $text = $text.Insert($e.Pos, $e.Add)
    }
    if (-not $text.Contains($Marker)) { throw 'Patch verification failed; file not modified.' }
    $changed = $true
    Write-Host 'Added sub-pane label alignment (RSI + ADX).' -ForegroundColor Green
}

# ---------- 2) remove debug read-out (unless -KeepDebug) ----------
if (-not $KeepDebug) {
    $rx = '(?s)    // AJ_DEBUG_GAP_BEGIN.*?// AJ_DEBUG_GAP_END\r?\n(\r?\n)?'
    if ([regex]::IsMatch($text, $rx)) {
        $text = [regex]::Replace($text, $rx, '')
        $changed = $true
        Write-Host 'Removed the green AJ GAP DEBUG read-out.' -ForegroundColor Green
    } else {
        Write-Host 'Debug read-out not present (already removed).' -ForegroundColor DarkGray
    }
}

if (-not $changed) { Write-Host 'Nothing to change.' -ForegroundColor Yellow; exit 0 }

$backup = "$target.bak_$(Get-Date -Format 'yyyyMMdd_HHmmss')"
Copy-Item -LiteralPath $target -Destination $backup -Force
[System.IO.File]::WriteAllText($target, $text, $utf8)
Write-Host "Backup : $backup" -ForegroundColor DarkGray
Write-Host 'Done. Refresh the page. RSI / ADX label boxes now match the main pane width.' -ForegroundColor Green
