$ErrorActionPreference = "Stop"
$Root = (Get-Location).Path
if ([IO.Path]::GetFullPath($Root) -ne [IO.Path]::GetFullPath("C:\AI-Institutional")) { throw "Run from C:\AI-Institutional." }
$backupRoot = Join-Path $Root ".patch-backups"
$latest = Get-ChildItem -LiteralPath $backupRoot -Directory -Filter "AJ-Paper-TP-Reallocation-*" -ErrorAction SilentlyContinue | Sort-Object Name -Descending | Select-Object -First 1
if (!$latest) { throw "No AJ-Paper-TP-Reallocation backup was found." }
$confirm = Read-Host "Restore the source files from $($latest.FullName)? Type RESTORE"
if ($confirm -cne "RESTORE") { Write-Host "Rollback cancelled."; exit 0 }
Get-ChildItem -LiteralPath $latest.FullName -File -Recurse | ForEach-Object {
  $relative = $_.FullName.Substring($latest.FullName.Length).TrimStart('\')
  $destination = Join-Path $Root $relative
  New-Item -ItemType Directory -Path (Split-Path $destination -Parent) -Force | Out-Null
  Copy-Item -LiteralPath $_.FullName -Destination $destination -Force
}
Write-Host "Rollback restored the backed-up source files." -ForegroundColor Green
