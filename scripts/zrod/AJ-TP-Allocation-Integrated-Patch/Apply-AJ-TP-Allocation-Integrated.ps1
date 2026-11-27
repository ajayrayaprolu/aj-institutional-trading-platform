[CmdletBinding(SupportsShouldProcess=$true, ConfirmImpact='High')]
param()
$ErrorActionPreference = 'Stop'
$root = (Get-Location).Path
if (!(Test-Path (Join-Path $root 'package.json'))) {
    throw 'Run this patch from the project root, C:\AI-Institutional. No files changed.'
}
$expected = [ordered]@{
    'src\charts\ChartEngine.tsx' = '008f2fb0cc3695a3b7a01215de0fa0ab2a1ea7baee409c4c25b953598dd032fe'
    'src\components\ChartSettingsPanel.tsx' = '19f4198b78cec3fb2a3746bed30ccaf0873993f77096814069cc1f49a9a91a7b'
    'server\brokerexecution\service.js' = '614db8e90d4932a5012f90d1ae2c3e913d9ae0923955343aa59636b58c5719dc'
}
$payloadRoot = Join-Path $PSScriptRoot 'payload'
$failed = @()
foreach ($rel in $expected.Keys) {
    $target = Join-Path $root $rel
    $source = Join-Path $payloadRoot $rel
    if (!(Test-Path $target -PathType Leaf)) { $failed += "Missing target: $rel"; continue }
    if (!(Test-Path $source -PathType Leaf)) { $failed += "Missing patch payload: $rel"; continue }
    $actual = (Get-FileHash -LiteralPath $target -Algorithm SHA256).Hash.ToLowerInvariant()
    if ($actual -ne $expected[$rel]) { $failed += "Source hash mismatch: $rel (expected current uploaded source)"; }
}
if ($failed.Count) { throw ("Preflight failed; no files changed: " + ($failed -join '; ')) }

$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$backup = Join-Path $root ".patch-backups\AJ-TP-Allocation-Integrated-$stamp"
if ($PSCmdlet.ShouldProcess($root, 'Back up and install coordinated TP allocation frontend and Paper backend patch')) {
    New-Item -ItemType Directory -Path $backup -Force | Out-Null
    try {
        foreach ($rel in $expected.Keys) {
            $target = Join-Path $root $rel
            $backupFile = Join-Path $backup $rel
            New-Item -ItemType Directory -Path (Split-Path $backupFile -Parent) -Force | Out-Null
            Copy-Item -LiteralPath $target -Destination $backupFile -Force
        }
        Set-Content -LiteralPath (Join-Path $backup 'backup-manifest.txt') -Value @(
            "Created=$stamp",
            "ProjectRoot=$root",
            "Patch=AJ-TP-Allocation-Integrated",
            "Files=$($expected.Keys -join ',')"
        )
        foreach ($rel in $expected.Keys) {
            $target = Join-Path $root $rel
            $source = Join-Path $payloadRoot $rel
            Copy-Item -LiteralPath $source -Destination $target -Force
        }
        Write-Host "PATCH APPLIED. Backup: $backup" -ForegroundColor Green
    }
    catch {
        foreach ($rel in $expected.Keys) {
            $backupFile = Join-Path $backup $rel
            if (Test-Path $backupFile) {
                Copy-Item -LiteralPath $backupFile -Destination (Join-Path $root $rel) -Force
            }
        }
        throw "Patch failed; original files restored from backup. $($_.Exception.Message)"
    }
}
