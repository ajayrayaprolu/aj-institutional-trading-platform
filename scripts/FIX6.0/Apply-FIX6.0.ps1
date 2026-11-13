[CmdletBinding()]
param(
    [string]$ProjectRoot = (Get-Location).Path
)

$ErrorActionPreference = "Stop"
$ProjectRoot = (Resolve-Path -LiteralPath $ProjectRoot).Path
$ManifestPath = Join-Path $PSScriptRoot "FIX6.0-manifest.json"
$PayloadRoot = Join-Path $PSScriptRoot "payload"

if (-not (Test-Path -LiteralPath $ManifestPath -PathType Leaf)) {
    throw "FIX 6.0 manifest is missing. Extract the complete release ZIP before running the installer."
}
if (-not (Test-Path -LiteralPath $PayloadRoot -PathType Container)) {
    throw "FIX 6.0 payload folder is missing. Extract the complete release ZIP before running the installer."
}

$manifest = Get-Content -LiteralPath $ManifestPath -Raw | ConvertFrom-Json
if ($manifest.release -ne "AJ_INSTITUTIONAL_FIX6.0" -or -not $manifest.files) {
    throw "Unexpected or invalid FIX 6.0 manifest."
}

$statePath = Join-Path $ProjectRoot "_FIX6_INSTALL_STATE.json"
if (Test-Path -LiteralPath $statePath) {
    throw "A FIX 6.0 install state already exists. Run Rollback-FIX6.0.ps1 before reinstalling."
}

# Validate every prerequisite before creating a backup or changing any file.
$checks = foreach ($entry in $manifest.files) {
    $relative = [string]$entry.path
    if ([IO.Path]::IsPathRooted($relative) -or $relative -match '(^|[\\/])\.\.([\\/]|$)') {
        throw "Unsafe path in manifest: $relative"
    }
    $target = Join-Path $ProjectRoot $relative
    $payload = Join-Path $PayloadRoot $relative
    if (-not (Test-Path -LiteralPath $payload -PathType Leaf)) {
        throw "Required patch payload is missing: $relative"
    }
    $payloadHash = (Get-FileHash -LiteralPath $payload -Algorithm SHA256).Hash
    if ($payloadHash -ne [string]$entry.patchedSha256) {
        throw "Patch payload hash mismatch: $relative"
    }

    if ($entry.action -eq "update") {
        if (-not (Test-Path -LiteralPath $target -PathType Leaf)) {
            throw "Required source file is missing; no files were changed: $relative"
        }
        $sourceHash = (Get-FileHash -LiteralPath $target -Algorithm SHA256).Hash
        if ($sourceHash -ne [string]$entry.expectedSourceSha256) {
            throw "Source version mismatch; no files were changed: $relative`nExpected: $($entry.expectedSourceSha256)`nFound:    $sourceHash"
        }
    } elseif ($entry.action -eq "create") {
        if (Test-Path -LiteralPath $target) {
            throw "New regression-test path already exists; no files were changed: $relative"
        }
    } else {
        throw "Unsupported manifest action '$($entry.action)' for $relative"
    }
    [pscustomobject]@{ Entry = $entry; Target = $target; Payload = $payload }
}

$stamp = Get-Date -Format "yyyyMMdd-HHmmss"
$backupRoot = Join-Path $ProjectRoot "_FIX6_BACKUPS\FIX6.0_$stamp"
New-Item -ItemType Directory -Path $backupRoot -Force | Out-Null
$stateFiles = @()

try {
    foreach ($check in $checks) {
        $entry = $check.Entry
        $relative = [string]$entry.path
        $backupPath = Join-Path $backupRoot $relative
        if ($entry.action -eq "update") {
            $backupParent = Split-Path -Parent $backupPath
            New-Item -ItemType Directory -Path $backupParent -Force | Out-Null
            Copy-Item -LiteralPath $check.Target -Destination $backupPath -Force
            $originalHash = (Get-FileHash -LiteralPath $check.Target -Algorithm SHA256).Hash
        } else {
            $originalHash = $null
        }

        $targetParent = Split-Path -Parent $check.Target
        New-Item -ItemType Directory -Path $targetParent -Force | Out-Null
        Copy-Item -LiteralPath $check.Payload -Destination $check.Target -Force
        $installedHash = (Get-FileHash -LiteralPath $check.Target -Algorithm SHA256).Hash
        if ($installedHash -ne [string]$entry.patchedSha256) {
            throw "Post-copy verification failed: $relative"
        }

        $stateFiles += [pscustomobject]@{
            path = $relative
            action = [string]$entry.action
            backupPath = if ($entry.action -eq "update") { $backupPath } else { $null }
            originalSha256 = $originalHash
            installedSha256 = $installedHash
        }
    }

    $state = [pscustomobject]@{
        release = "AJ_INSTITUTIONAL_FIX6.0"
        installedAt = (Get-Date).ToString("o")
        projectRoot = $ProjectRoot
        backupRoot = $backupRoot
        files = $stateFiles
    }
    $state | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath $statePath -Encoding UTF8

    Write-Host ""
    Write-Host "AJ INSTITUTIONAL FIX 6.0 installed and hash-verified." -ForegroundColor Green
    Write-Host "Files updated : $($stateFiles.Count)"
    Write-Host "Backup        : $backupRoot"
    Write-Host "State         : $statePath"
    Write-Host ""
    Write-Host "Next: run the regression and build commands in FIX6.0-README.md."
}
catch {
    Write-Warning "Installation failed. Restoring files from the backup."
    foreach ($check in $checks) {
        $entry = $check.Entry
        $backupPath = Join-Path $backupRoot ([string]$entry.path)
        if ($entry.action -eq "update" -and (Test-Path -LiteralPath $backupPath -PathType Leaf)) {
            Copy-Item -LiteralPath $backupPath -Destination $check.Target -Force
        } elseif ($entry.action -eq "create" -and (Test-Path -LiteralPath $check.Target -PathType Leaf)) {
            Remove-Item -LiteralPath $check.Target -Force
        }
    }
    throw
}
