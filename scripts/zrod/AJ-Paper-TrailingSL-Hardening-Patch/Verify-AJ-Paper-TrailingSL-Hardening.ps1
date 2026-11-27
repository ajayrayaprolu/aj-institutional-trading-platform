[CmdletBinding()]
param([string]$Root = 'C:\AI-Institutional')
$ErrorActionPreference = 'Stop'
$target = Join-Path $Root 'server\brokerexecution\service.js'
if (-not (Test-Path -LiteralPath $target -PathType Leaf)) { throw "Required file not found: $target" }
$source = [IO.File]::ReadAllText($target)
$checks = @(
  @{ Name='watermark preservation guard exists'; Pass=($source.Contains('const wasTrailingEnabled = Number(position.trailingDistance) > 0;')) },
  @{ Name='unrelated risk updates do not reset valid watermark'; Pass=($source.Contains('!wasTrailingEnabled || !Number.isFinite(existingWatermark) || existingWatermark <= 0')) },
  @{ Name='disabling trailing clears watermark'; Pass=($source.Contains('delete clean.highWatermark;')) },
  @{ Name='existing Paper trailing monitor remains present'; Pass=($source.Contains('const nextWatermark=isLong?Math.max(') -and $source.Contains('const stopHit=risk.stopLossArmed === true')) }
)
$failed = @($checks | Where-Object { -not $_.Pass })
foreach ($check in $checks) {
  $status = if ($check.Pass) { 'PASS' } else { 'FAIL' }
  $color = if ($check.Pass) { 'Green' } else { 'Red' }
  Write-Host ("{0}: {1}" -f $status, $check.Name) -ForegroundColor $color
}
if ($failed.Count) { throw "$($failed.Count) verification check(s) failed." }
$node = Get-Command node -ErrorAction SilentlyContinue
if (-not $node) { throw 'Node.js not found; static checks passed, but JavaScript syntax check could not run.' }
& node --check $target
if ($LASTEXITCODE -ne 0) { throw 'node --check failed.' }
Write-Host 'PASS: node --check service.js' -ForegroundColor Green
Write-Host 'Paper-only patch verification passed. This does not certify live trailing support.' -ForegroundColor Cyan
