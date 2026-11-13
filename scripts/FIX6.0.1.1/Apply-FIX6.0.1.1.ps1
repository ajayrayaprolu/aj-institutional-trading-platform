[CmdletBinding()]
param([string]$ProjectRoot = (Get-Location).Path)

$ErrorActionPreference = "Stop"
$ProjectRoot = (Resolve-Path -LiteralPath $ProjectRoot).Path
$ManifestPath = Join-Path $PSScriptRoot "FIX6.0.1.1-manifest.json"
$PayloadRoot = Join-Path $PSScriptRoot "payload"
$StatePath = Join-Path $ProjectRoot "_FIX6011_INSTALL_STATE.json"

if (-not (Test-Path -LiteralPath $ManifestPath -PathType Leaf)) { throw "FIX 6.0.1 manifest is missing." }
if (-not (Test-Path -LiteralPath $PayloadRoot -PathType Container)) { throw "FIX 6.0.1 payload folder is missing." }
if (Test-Path -LiteralPath $StatePath) { throw "FIX 6.0.1 is already installed. Roll it back before reinstalling." }

$manifest = Get-Content -LiteralPath $ManifestPath -Raw | ConvertFrom-Json
if ($manifest.release -ne "AJ_INSTITUTIONAL_FIX6.0.1.1" -or -not $manifest.files) { throw "Unexpected or invalid FIX 6.0.1 manifest." }

# Validate every source and payload before backing up or changing anything.
$checks = foreach ($entry in $manifest.files) {
    $relative = [string]$entry.path
    if ([IO.Path]::IsPathRooted($relative) -or $relative -match '(^|[\\/])\.\.([\\/]|$)') {
        throw "Unsafe path in manifest: $relative"
    }
    $target = Join-Path $ProjectRoot $relative
    $payload = Join-Path $PayloadRoot $relative

    if ($entry.action -in @("update","create")) {
        if (-not (Test-Path -LiteralPath $payload -PathType Leaf)) { throw "Required payload is missing: $relative" }
        $payloadHash = (Get-FileHash -LiteralPath $payload -Algorithm SHA256).Hash
        if ($payloadHash -ne [string]$entry.patchedSha256) { throw "Payload hash mismatch: $relative" }
    }

    if ($entry.action -in @("update","delete")) {
        if (-not (Test-Path -LiteralPath $target -PathType Leaf)) { throw "Required source file is missing; no files changed: $relative" }
        $sourceHash = (Get-FileHash -LiteralPath $target -Algorithm SHA256).Hash
        if ($sourceHash -ne [string]$entry.expectedSourceSha256) {
            throw "Source version mismatch; no files changed: $relative`nExpected: $($entry.expectedSourceSha256)`nFound:    $sourceHash"
        }
    } elseif ($entry.action -eq "create") {
        if (Test-Path -LiteralPath $target) { throw "New file already exists; no files changed: $relative" }
    } else {
        if ($entry.action -ne "delete") { throw "Unsupported action '$($entry.action)' for $relative" }
    }

    [pscustomobject]@{ Entry=$entry; Target=$target; Payload=$payload }
}

$stamp = Get-Date -Format "yyyyMMdd-HHmmss"
$BackupRoot = Join-Path $ProjectRoot "_FIX6_BACKUPS\FIX6.0.1.1_$stamp"
New-Item -ItemType Directory -Path $BackupRoot -Force | Out-Null
$stateFiles = @()

try {
    foreach ($check in $checks) {
        $entry = $check.Entry
        $relative = [string]$entry.path
        $backupPath = Join-Path $BackupRoot $relative
        $originalHash = $null

        if ($entry.action -in @("update","delete")) {
            New-Item -ItemType Directory -Path (Split-Path -Parent $backupPath) -Force | Out-Null
            Copy-Item -LiteralPath $check.Target -Destination $backupPath -Force
            $originalHash = (Get-FileHash -LiteralPath $check.Target -Algorithm SHA256).Hash
        }

        if ($entry.action -eq "delete") {
            Remove-Item -LiteralPath $check.Target -Force
            $installedHash = $null
        } else {
            New-Item -ItemType Directory -Path (Split-Path -Parent $check.Target) -Force | Out-Null
            Copy-Item -LiteralPath $check.Payload -Destination $check.Target -Force
            $installedHash = (Get-FileHash -LiteralPath $check.Target -Algorithm SHA256).Hash
            if ($installedHash -ne [string]$entry.patchedSha256) { throw "Post-copy verification failed: $relative" }
        }

        $stateFiles += [pscustomobject]@{
            path=$relative
            action=[string]$entry.action
            backupPath=if ($entry.action -in @("update","delete")) { $backupPath } else { $null }
            originalSha256=$originalHash
            installedSha256=$installedHash
        }
    }

    [pscustomobject]@{
        release="AJ_INSTITUTIONAL_FIX6.0.1.1"
        installedAt=(Get-Date).ToString("o")
        projectRoot=$ProjectRoot
        backupRoot=$BackupRoot
        files=$stateFiles
    } | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath $StatePath -Encoding UTF8

    Write-Host ""
    Write-Host "AJ INSTITUTIONAL FIX 6.0.1 installed and hash-verified." -ForegroundColor Green
    Write-Host "Entries applied : $($stateFiles.Count)"
    Write-Host "Backup          : $BackupRoot"
    Write-Host "State           : $StatePath"
    Write-Host ""
    Write-Host "Run: node --test .\server\brokerexecution\brokerstatuscheck\fix601-regression.test.js"
    Write-Host "Then: npm run build, and restart the backend."
}
catch {
    Write-Warning "Installation failed. Restoring all changed files."
    foreach ($check in $checks) {
        $entry = $check.Entry
        $backupPath = Join-Path $BackupRoot ([string]$entry.path)
        if ($entry.action -in @("update","delete") -and (Test-Path -LiteralPath $backupPath -PathType Leaf)) {
            New-Item -ItemType Directory -Path (Split-Path -Parent $check.Target) -Force | Out-Null
            Copy-Item -LiteralPath $backupPath -Destination $check.Target -Force
        } elseif ($entry.action -eq "create" -and (Test-Path -LiteralPath $check.Target -PathType Leaf)) {
            Remove-Item -LiteralPath $check.Target -Force
        }
    }
    throw
}
