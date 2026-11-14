<#
 Fix-ChartEngine-AxisAutoWidth.ps1
 Run from the project's \scripts folder:
     powershell -ExecutionPolicy Bypass -File .\scripts\Fix-ChartEngine-AxisAutoWidth.ps1

 ROOT CAUSE (measured with the on-screen debug read-out):
   GAP (host right - max canvas right) = -0.4 px  -> the chart canvas already reaches the border.
   The right price axis td is 788..874 = 86 px wide because of  rightPriceScale.minimumWidth: 86,
   but the price labels only need ~66 px and are drawn from the axis' left side, so the
   unused ~20 px of the axis is the empty strip you see next to the green border.
   (minimumWidth: 86 was added earlier to fight clipped prices; the real clip cause was the
   td padding rule, already fixed.)

 FIX (ChartEngine.tsx): minimumWidth: 86  ->  minimumWidth: 0   (all places it appears)
   The axis then auto-sizes to the widest price label (e.g. 25160.68), so labels fill the axis
   and nothing is cut. If you ever want a little breathing room, use 64-70 instead of 0.
 Backup is created. Safe to re-run.
#>
$ErrorActionPreference = 'Stop'
$Marker = 'AJ_ALGOHOME_AXIS_AUTOWIDTH_V5'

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

$pattern = 'minimumWidth:\s*86\b'
$count   = [regex]::Matches($text, $pattern).Count
if ($count -eq 0) {
    if ($text.Contains($Marker)) { Write-Host "Already applied ($Marker). Nothing to do." -ForegroundColor Yellow; exit 0 }
    throw "No 'minimumWidth: 86' found in ChartEngine.tsx - nothing to change."
}
Write-Host "Found $count occurrence(s) of minimumWidth: 86"

$new = [regex]::Replace($text, $pattern, ('minimumWidth: 0 /* ' + $Marker + ' */'))
if ([regex]::IsMatch($new, $pattern)) { throw 'Patch verification failed; file not modified.' }

$backup = "$target.bak_$(Get-Date -Format 'yyyyMMdd_HHmmss')"
Copy-Item -LiteralPath $target -Destination $backup -Force
[System.IO.File]::WriteAllText($target, $new, $utf8)

Write-Host "Backup : $backup" -ForegroundColor DarkGray
Write-Host "Done.   Price axis now auto-sizes to the labels; the empty strip should be gone." -ForegroundColor Green
Write-Host "Refresh the page. With the debug read-out on, the last td x-range should now be narrower than 86 px."
