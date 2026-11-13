# READ-ONLY. Audits how broker login / callback / status routes and credentials are wired, to find why a user
# whose Zerodha is "Not configured" can still click refresh, complete a login and end up "Connected".
# Changes no project file; it only creates one zip in scripts\ and prints an audit.
#
#   pwsh -NoProfile -ExecutionPolicy Bypass -File .\scripts\Collect-AJ-BrokerLoginFlow-Evidence.ps1
# Paste the printed audit and upload the zip it names at the end.

param([string]$Root = "C:\AI-Institutional")
$ErrorActionPreference = 'Stop'
if (-not (Test-Path (Join-Path $Root 'server\index.js'))) { throw "Project root not recognised: $Root" }

$stamp = Get-Date -Format 'yyyyMMdd_HHmmss'
$stage = Join-Path $env:TEMP "AJ_BrokerLoginFlow_$stamp"
$zip   = Join-Path $Root "scripts\AJ_BrokerLoginFlow_Evidence_$stamp.zip"
New-Item -ItemType Directory -Force -Path $stage | Out-Null
$skip = 'node_modules|\\backups\\|\\dist\\|\\\.git\\|\\\.logs\\'

function Add-File([string]$path) {
  if (-not (Test-Path -LiteralPath $path)) { return }
  if ((Get-Item -LiteralPath $path).Length -gt 3MB) { return }
  $rel = $path.Substring($Root.Length).TrimStart('\')
  $dest = Join-Path $stage $rel
  New-Item -ItemType Directory -Force -Path (Split-Path $dest) | Out-Null
  Copy-Item -LiteralPath $path -Destination $dest -Force
}
$code = Get-ChildItem -Path (Join-Path $Root 'server'),(Join-Path $Root 'src') -Recurse -File -Include *.js,*.ts,*.tsx -ErrorAction SilentlyContinue |
        Where-Object { $_.FullName -notmatch $skip }
$report = New-Object System.Collections.Generic.List[string]
function Show([string]$title, $hits) {
  $report.Add("== $title")
  foreach ($h in $hits) { $t = $h.Line.Trim(); if ($t.Length -gt 170) { $t = $t.Substring(0,170) }; $report.Add("  $($h.Path.Substring($Root.Length).TrimStart('\')):$($h.LineNumber): $t") }
}

# 1. Every route that handles login / callback / status / refresh / logout for the four brokers
Show "Broker login/callback/status/refresh/logout routes (duplicates or shadowed registrations show up here)" `
  ($code | Where-Object { $_.FullName -match '\\server\\' } |
   Select-String -Pattern '(app|router)\.(get|post|put|delete|use)\(\s*["''`]/api/(zerodha|fyers|aliceblue|indstocks)(/[a-z\-]*)?' )

# 2. Route-registration helpers that add routes behind your back
Show "registerLoginRoutes / registerTokenRoutes call sites" ($code | Select-String -Pattern 'registerLoginRoutes|registerTokenRoutes')

# 3. Credential fallbacks to environment variables or global files
Show "process.env broker credentials" ($code | Where-Object { $_.FullName -match '\\server\\' } |
   Select-String -Pattern 'process\.env\.(ZERODHA|FYERS|ALICEBLUE|INDSTOCKS|KITE)_[A-Z_]+')
Show "session.json / legacy session file references" ($code | Where-Object { $_.FullName -match '\\server\\' } |
   Select-String -Pattern 'session\.json|sessions[\\/]|\.session')

# 4. Frontend: where the header refresh button decides to open a login popup
Show "Frontend broker login/status URL usage" ($code | Where-Object { $_.FullName -match '\\src\\' } |
   Select-String -Pattern '/api/(zerodha|fyers|aliceblue|indstocks)/(login|status|refresh)')

# 5. Any JSON session-like files already on disk (names only)
$report.Add("== *session*.json files under server (names/dates only)")
Get-ChildItem (Join-Path $Root 'server') -Recurse -File -Filter *session*.json -ErrorAction SilentlyContinue |
  Where-Object { $_.FullName -notmatch 'node_modules' } |
  ForEach-Object { $report.Add(("  {0}  {1:yyyy-MM-dd HH:mm}  {2} bytes" -f $_.FullName, $_.LastWriteTime, $_.Length)) }

# 6. Files to upload
foreach ($f in 'server\index.js','server\zerodha\login.js','src\App.tsx','src\components\AJInstitutionalMasterHeader.tsx','server\brokerexecution\readonlyBrokerRoutes.js','server\brokerexecution\scopedBrokerSessions.js','server\brokerexecution\brokerConfigRoutes.js','server\aliceblue\login.js') {
  Add-File (Join-Path $Root $f)
}
Get-ChildItem (Join-Path $Root 'server\zerodha') -File -Include *.js -ErrorAction SilentlyContinue | ForEach-Object { Add-File $_.FullName }

Set-Content -Path (Join-Path $stage '00-AUDIT.txt') -Value $report -Encoding UTF8
if (Test-Path $zip) { Remove-Item $zip }
Compress-Archive -Path (Join-Path $stage '*') -DestinationPath $zip
Write-Host ($report -join "`n")
Write-Host "`nUPLOAD THIS ZIP: $zip" -ForegroundColor Green
