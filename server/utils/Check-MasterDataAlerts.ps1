#requires -Version 7.0
<#
  Check-MasterDataAlerts.ps1  -  command-line check for the master-contract alerts
  (use this instead of the browser console; no developer tools needed)

  Show status:        pwsh -NoProfile -File .\server\utils\Check-MasterDataAlerts.ps1
  Fake one update:    pwsh -NoProfile -File .\server\utils\Check-MasterDataAlerts.ps1 -Simulate indstocks
                      (indstocks | aliceblue | fyers | zerodha)

  What it checks:
    1. the backend loaded the watcher (startup line in backend.log)
    2. the route /api/master-data-alerts exists and is login-protected
       (HTTP 401 without a login = good; 404 = backend still on old code)
    3. the alert each broker currently has (rebuilt from .logs\mastercontractdataupdate.log,
       which is exactly what the bell shows)
#>
param(
  [string]$Root = (Split-Path -Parent (Split-Path -Parent $PSScriptRoot)),
  [ValidateSet('', 'indstocks', 'aliceblue', 'fyers', 'zerodha')]
  [string]$Simulate = ''
)
$Root = [System.IO.Path]::GetFullPath($Root)
$ErrorActionPreference = 'Stop'
$backendLog = Join-Path $Root '.logs\backend.log'
$updateLog  = Join-Path $Root '.logs\mastercontractdataupdate.log'

if ($Simulate) {
  $lines = switch ($Simulate) {
    'indstocks' { @('[INDSTOCKS SYMBOLS] Total contracts loaded: 125604') }
    'aliceblue' { @('[ALICEBLUE SYMBOLS] SQLite contract database updated: 129363 contracts') }
    'fyers'     { @('[FYERS MASTER] Symbol master updated: 95475 contracts', '[FYERS EQUITY MASTER] Ready: 10265 equities') }
    'zerodha'   { @('ZERODHA MASTER CONTRACT DOWNLOAD', '[MASTER CONTRACT DATABASE SYNC] SQLite synchronized: 204400') }
  }
  foreach ($l in $lines) { Add-Content -LiteralPath $backendLog -Value $l }
  Write-Host "Appended simulated $Simulate lines to backend.log. Waiting 5 s for the watcher..." -ForegroundColor Cyan
  Start-Sleep -Seconds 5
}

Write-Host ""
Write-Host "1) Watcher startup line" -ForegroundColor Cyan
$w = Select-String -Path $backendLog -Pattern '\[MASTER DATA ALERT\] Watching' | Select-Object -Last 1
if ($w) { Write-Host ("   OK  " + $w.Line) -ForegroundColor Green }
else { Write-Host "   MISSING - the backend has not been restarted since update 1." -ForegroundColor Red }

Write-Host ""
Write-Host "2) Route /api/master-data-alerts" -ForegroundColor Cyan
try {
  $r = Invoke-WebRequest -Uri 'https://localhost:3001/api/master-data-alerts' -SkipCertificateCheck -SkipHttpErrorCheck -TimeoutSec 10
  switch ([int]$r.StatusCode) {
    401     { Write-Host "   OK  HTTP 401 - route exists and requires login (expected)." -ForegroundColor Green }
    200     { Write-Host "   OK  HTTP 200" -ForegroundColor Green }
    404     { Write-Host "   HTTP 404 - backend is on old code. Restart it." -ForegroundColor Red }
    default { Write-Host ("   HTTP " + [int]$r.StatusCode) -ForegroundColor Yellow }
  }
} catch {
  Write-Host ("   Could not reach https://localhost:3001 : " + $_.Exception.Message) -ForegroundColor Red
}

Write-Host ""
Write-Host "3) Current alert per broker (from mastercontractdataupdate.log)" -ForegroundColor Cyan
if (-not (Test-Path -LiteralPath $updateLog)) {
  Write-Host "   No file yet = no master-contract update has been detected since it was created/cleared."
  return
}

$labels = @{ fyers = 'FYERS'; indstocks = 'IndStocks'; aliceblue = 'AliceBlue'; zerodha = 'Zerodha' }
$state = @{}
foreach ($line in Get-Content -LiteralPath $updateLog) {
  if ($line -match '"ts":"([^"]+)"') { $tsText = $Matches[1] } else { continue }
  $ts = [DateTimeOffset]::Parse($tsText, [System.Globalization.CultureInfo]::InvariantCulture, [System.Globalization.DateTimeStyles]::AssumeUniversal).UtcDateTime
  if ($line -match '"broker":"([^"]+)"') { $broker = $Matches[1] } else { continue }
  $source = 'contracts'
  if ($line -match '"source":"([^"]+)"') { $source = $Matches[1] }
  $count = $null
  if ($line -match '"count":(\d+)') { $count = [int64]$Matches[1] }

  $prev = $state[$broker]
  if ($prev -and ($ts - $prev.Updated).TotalMinutes -ge 0 -and ($ts - $prev.Updated).TotalMinutes -lt 5) {
    $prev.Updated = $ts
    if ($null -ne $count) { $prev.Sources[$source] = $count }
  } else {
    $s = @{}
    if ($null -ne $count) { $s[$source] = $count }
    $state[$broker] = [pscustomobject]@{ Updated = $ts; Sources = $s }
  }
}

$rows = foreach ($b in ($state.Keys | Sort-Object)) {
  $st = $state[$b]
  $sum = 0; foreach ($v in $st.Sources.Values) { $sum += $v }
  [pscustomobject]@{
    Broker      = $labels[$b]
    'Updated (IST)' = $st.Updated.AddHours(5.5).ToString('dd MMM yyyy HH:mm')
    Contracts   = '{0:N0}' -f $sum
    Parts       = (($st.Sources.GetEnumerator() | ForEach-Object { $_.Key + '=' + $_.Value }) -join ', ')
  }
}
if ($rows) { $rows | Format-Table -AutoSize } else { Write-Host "   File exists but holds no readable entries." }
Write-Host "Brokers not listed have no alert (the bell shows nothing for them)."
