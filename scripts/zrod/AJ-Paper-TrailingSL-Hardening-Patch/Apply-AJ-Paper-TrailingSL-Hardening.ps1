[CmdletBinding(SupportsShouldProcess=$true)]
param([string]$Root = 'C:\AI-Institutional')
$ErrorActionPreference = 'Stop'
$target = Join-Path $Root 'server\brokerexecution\service.js'
if (-not (Test-Path -LiteralPath $target -PathType Leaf)) { throw "Required file not found: $target" }
$source = [IO.File]::ReadAllText($target)
$old = '    if(clean.trailingDistance>0) clean.highWatermark=Number(position.lastPrice)||entry;'
$new = @'
    // Preserve the best favorable price watermark while trailing remains enabled.
    // Re-saving an unrelated TP/SL field must never reset the trailing reference.
    if (clean.trailingDistance > 0) {
      const wasTrailingEnabled = Number(position.trailingDistance) > 0;
      const existingWatermark = Number(clean.highWatermark);
      if (!wasTrailingEnabled || !Number.isFinite(existingWatermark) || existingWatermark <= 0) {
        clean.highWatermark = Number(position.lastPrice) > 0 ? Number(position.lastPrice) : entry;
      }
    } else {
      delete clean.highWatermark;
    }
'@.TrimEnd()
$count = ([regex]::Matches($source, [regex]::Escape($old))).Count
if ($count -ne 1) { throw "Preflight failed: expected exactly one trailing watermark initializer; found $count. No changes made." }
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$backupDir = Join-Path $Root 'backups\AJ-Paper-TrailingSL-Hardening'
New-Item -ItemType Directory -Path $backupDir -Force | Out-Null
$backup = Join-Path $backupDir "service.js.$stamp.bak"
$manifest = Join-Path $backupDir "last-apply.json"
if ($PSCmdlet.ShouldProcess($target, 'Apply Paper trailing watermark preservation patch')) {
  Copy-Item -LiteralPath $target -Destination $backup
  $updated = $source.Replace($old, $new)
  $temp = "$target.ajtmp"
  [IO.File]::WriteAllText($temp, $updated, [Text.UTF8Encoding]::new($false))
  Move-Item -LiteralPath $temp -Destination $target -Force
  @{ target=$target; backup=$backup; appliedAt=(Get-Date).ToString('o'); patch='AJ_PAPER_TRAILING_WATERMARK_PRESERVE_V1' } |
    ConvertTo-Json | Set-Content -LiteralPath $manifest -Encoding UTF8
  Write-Host "PATCH APPLIED: $target" -ForegroundColor Green
  Write-Host "BACKUP: $backup"
  Write-Host 'Next: run Verify-AJ-Paper-TrailingSL-Hardening.ps1'
}
