# File : server/utils/aj-tools/aj-e2e/apply-aj-e2e.ps1
<#
 apply-aj-e2e.ps1
 Adds a capture hook to useAJSpotSniper.ts (one extra effect, nothing else changes) so the app can export exactly what the
 indicator received: option candles, spot candles and the settings the chart really uses.
 Then run:  ajSniperDump()  in the browser console (F12) -> downloads aj-sniper-data.json
 Trace it:  npx tsx scripts\aj-e2e\tools\sniper-trace.ts --file aj-sniper-data.json --expect "14:51 248"

 powershell -ExecutionPolicy Bypass -File .\scripts\aj-e2e\apply-aj-e2e.ps1 [-DryRun] [-Rollback]
#>
param([string]$Root = (Get-Location).Path, [switch]$DryRun, [switch]$Rollback, [switch]$SkipTsc)
$ErrorActionPreference = 'Stop'
$Root = (Resolve-Path $Root).Path.TrimEnd('\')
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$ts   = Get-Date -Format 'yyyyMMdd-HHmmss'
$target = Join-Path $Root 'src\indicators\AJSpotSniper\useAJSpotSniper.ts'
$tag = '.bak-aje2e-'
$expected = '02fb528aa1be3a08347cfb26aa4d9179ab169dd0dff3b295a810d46135be2938'
function Say([string]$m, [string]$c = 'Gray') { Write-Host $m -ForegroundColor $c }
function Get-NormHash([string]$p) {
  $t = [System.IO.File]::ReadAllText($p).Replace("`r`n", "`n")
  $sha = [System.Security.Cryptography.SHA256]::Create()
  ([BitConverter]::ToString($sha.ComputeHash([System.Text.Encoding]::UTF8.GetBytes($t)))).Replace('-', '').ToLower()
}
if ($Rollback) {
  $b = Get-ChildItem -Path (Split-Path $target) -File -Filter ("useAJSpotSniper.ts" + $tag + "*") | Sort-Object Name | Select-Object -First 1
  if ($b) { Copy-Item $b.FullName $target -Force; Say ("restored from " + $b.Name) Green } else { Say "no backup found" Yellow }
  return
}
$new = Join-Path $here 'AJSpotSniper\useAJSpotSniper.ts'
if (-not (Test-Path $target)) { Say "useAJSpotSniper.ts not found under src\indicators\AJSpotSniper" Red; exit 1 }
$have = Get-NormHash $target
if ($have -eq (Get-NormHash $new)) { Say "already up to date" DarkGray; return }
if ($have -ne $expected) { Say "HOLD: useAJSpotSniper.ts differs from the version in your audit - not overwritten. Send it to me." Red; exit 1 }
if ($DryRun) { Say "DRY RUN: useAJSpotSniper.ts would be updated (one effect added)." Yellow; return }
Copy-Item $target ($target + $tag + $ts)
Copy-Item $new $target -Force
Say "useAJSpotSniper.ts updated." Green
if (-not $SkipTsc) {
  Push-Location $Root
  try {
    $prev = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
    $o = (cmd /c "npx --no-install tsc -p tsconfig.app.json --noEmit 2>&1" | Out-String)
    $n = ([regex]::Matches($o, 'error TS')).Count
    if ($n -eq 0) { Say "TypeScript: 0 errors." Green } else { Say ("TypeScript: " + $n + " error(s) - run with -Rollback and send me this:") Red; (($o -split "`r?`n") | Where-Object { $_ -match 'error TS' } | Select-Object -First 20) | ForEach-Object { Say ("  " + $_) Red } }
    $ErrorActionPreference = $prev
  } finally { Pop-Location }
}
Say "`nNext: rebuild/refresh the app with the 3 charts open (CE, PE, spot chart is optional), then F12 -> ajSniperDump()" Cyan
