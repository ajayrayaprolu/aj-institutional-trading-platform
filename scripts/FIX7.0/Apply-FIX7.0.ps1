[CmdletBinding()]
param(
    [string]$ProjectRoot = (Get-Location).Path
)

$ErrorActionPreference = "Stop"
$ProjectRoot = (Resolve-Path -LiteralPath $ProjectRoot).Path
$ReleaseRoot = $PSScriptRoot
$ManifestPath = Join-Path $ReleaseRoot "FIX7.0-manifest.json"
$PayloadRoot = Join-Path $ReleaseRoot "payload"
$StatePath = Join-Path $ProjectRoot "_FIX7_INSTALL_STATE.json"

if (!(Test-Path -LiteralPath $ManifestPath -PathType Leaf)) { throw "FIX 7.0 manifest is missing. No files changed." }
$manifest = Get-Content -LiteralPath $ManifestPath -Raw | ConvertFrom-Json
if ($manifest.release -ne "AJ_INSTITUTIONAL_FIX7.0") { throw "Unexpected release manifest. No files changed." }

function Get-Sha256([string]$Path) {
    return (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToUpperInvariant()
}

# Validate every prerequisite and every payload before making a backup or edit.
$validated = @()
foreach ($entry in $manifest.files) {
    $relative = [string]$entry.path
    if ([IO.Path]::IsPathRooted($relative) -or $relative -match '(^|[\\/])\.\.([\\/]|$)') {
        throw "Unsafe manifest path: $relative. No files changed."
    }
    $target = Join-Path $ProjectRoot ($relative -replace '/', [IO.Path]::DirectorySeparatorChar)
    $payload = Join-Path $PayloadRoot ($relative -replace '/', [IO.Path]::DirectorySeparatorChar)
    if (!(Test-Path -LiteralPath $payload -PathType Leaf)) { throw "Release payload missing: $relative. No files changed." }
    if ((Get-Sha256 $payload) -ne [string]$entry.patchedSha256) { throw "Release payload hash mismatch: $relative. No files changed." }

    $alreadyPresent = $false
    if ($entry.action -eq "update") {
        if (!(Test-Path -LiteralPath $target -PathType Leaf)) { throw "Required source file missing: $relative. No files changed." }
        $actual = Get-Sha256 $target
        if ($actual -ne [string]$entry.expectedSourceSha256) {
            throw "Source version mismatch; no files changed: $relative Expected: $($entry.expectedSourceSha256) Found: $actual"
        }
    } elseif ($entry.action -eq "create") {
        if (Test-Path -LiteralPath $target) {
            $actual = if (Test-Path -LiteralPath $target -PathType Leaf) { Get-Sha256 $target } else { "NOT_A_FILE" }
            if ($actual -ne [string]$entry.patchedSha256) {
                throw "New-file destination already exists with different content: $relative. No files changed."
            }
            $alreadyPresent = $true
        }
    } else {
        throw "Unknown manifest action for $relative. No files changed."
    }
    $validated += [pscustomobject]@{ Entry = $entry; Target = $target; Payload = $payload; AlreadyPresent = $alreadyPresent }
}

$stamp = Get-Date -Format "yyyyMMdd-HHmmss"
$BackupRoot = Join-Path $ProjectRoot "_FIX7_BACKUPS\FIX7.0_$stamp"
$changed = @()
try {
    # Back up all files to be updated before copying any payload.
    foreach ($item in $validated) {
        if ($item.Entry.action -eq "update") {
            $backup = Join-Path $BackupRoot ($item.Entry.path -replace '/', [IO.Path]::DirectorySeparatorChar)
            New-Item -ItemType Directory -Path (Split-Path -Parent $backup) -Force | Out-Null
            Copy-Item -LiteralPath $item.Target -Destination $backup -Force
        }
    }

    foreach ($item in $validated) {
        if ($item.Entry.action -eq "create" -and (Test-Path -LiteralPath $item.Target -PathType Leaf)) {
            continue
        }
        New-Item -ItemType Directory -Path (Split-Path -Parent $item.Target) -Force | Out-Null
        Copy-Item -LiteralPath $item.Payload -Destination $item.Target -Force
        $changed += $item
        if ((Get-Sha256 $item.Target) -ne [string]$item.Entry.patchedSha256) {
            throw "Post-copy verification failed: $($item.Entry.path)"
        }
    }

    $state = [pscustomobject]@{
        release = "AJ_INSTITUTIONAL_FIX7.0"
        installedAt = (Get-Date).ToString("o")
        backupRoot = $BackupRoot
        files = @($validated | ForEach-Object {
            [pscustomobject]@{
                path = [string]$_.Entry.path
                action = if ($_.AlreadyPresent) { "existing" } else { [string]$_.Entry.action }
                patchedSha256 = [string]$_.Entry.patchedSha256
                expectedSourceSha256 = [string]$_.Entry.expectedSourceSha256
            }
        })
    }
    $state | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath $StatePath -Encoding UTF8

    Write-Host ""
    Write-Host "AJ INSTITUTIONAL FIX 7.0 installed and hash-verified." -ForegroundColor Green
    Write-Host "Files applied : $($changed.Count)"
    Write-Host "Backup        : $BackupRoot"
    Write-Host "State         : $StatePath"
    Write-Host ""
    Write-Host "Next: run node --test .\server\brokerexecution\brokerstatuscheck\fix70-search-regression.test.js and npm run build."
}
catch {
    Write-Warning "Installation failed. Attempting automatic restoration."
    foreach ($item in $changed) {
        if ($item.Entry.action -eq "create") {
            Remove-Item -LiteralPath $item.Target -Force -ErrorAction SilentlyContinue
        } elseif ($item.Entry.action -eq "update") {
            $backup = Join-Path $BackupRoot ($item.Entry.path -replace '/', [IO.Path]::DirectorySeparatorChar)
            if (Test-Path -LiteralPath $backup -PathType Leaf) {
                Copy-Item -LiteralPath $backup -Destination $item.Target -Force
            }
        }
    }
    throw
}
