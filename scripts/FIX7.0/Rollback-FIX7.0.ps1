[CmdletBinding()]
param(
    [string]$ProjectRoot = (Get-Location).Path,
    [switch]$Force
)

$ErrorActionPreference = "Stop"
$ProjectRoot = (Resolve-Path -LiteralPath $ProjectRoot).Path
$StatePath = Join-Path $ProjectRoot "_FIX7_INSTALL_STATE.json"
if (!(Test-Path -LiteralPath $StatePath -PathType Leaf)) {
    throw "FIX 7.0 install state not found. Nothing was rolled back."
}
$state = Get-Content -LiteralPath $StatePath -Raw | ConvertFrom-Json
if ($state.release -ne "AJ_INSTITUTIONAL_FIX7.0") {
    throw "Install state is not for FIX 7.0. Nothing was rolled back."
}

function Get-Sha256([string]$Path) {
    return (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToUpperInvariant()
}

# Validate every destination before changing any file.
foreach ($file in $state.files) {
    $target = Join-Path $ProjectRoot ([string]$file.path -replace '/', [IO.Path]::DirectorySeparatorChar)
    if (!(Test-Path -LiteralPath $target -PathType Leaf)) { continue }
    $actual = Get-Sha256 $target
    if ($actual -ne [string]$file.patchedSha256 -and !$Force) {
        throw "File changed after FIX 7.0 installation: $($file.path). Rollback stopped. Use -Force only after reviewing the change."
    }
    if ($file.action -eq "update") {
        $backup = Join-Path ([string]$state.backupRoot) ([string]$file.path -replace '/', [IO.Path]::DirectorySeparatorChar)
        if (!(Test-Path -LiteralPath $backup -PathType Leaf)) {
            throw "Backup file missing: $backup. Rollback stopped before changing any files."
        }
    }
}

foreach ($file in $state.files) {
    $target = Join-Path $ProjectRoot ([string]$file.path -replace '/', [IO.Path]::DirectorySeparatorChar)
    if ($file.action -eq "create") {
        if (Test-Path -LiteralPath $target -PathType Leaf) {
            Remove-Item -LiteralPath $target -Force
        }
    } elseif ($file.action -eq "update") {
        $backup = Join-Path ([string]$state.backupRoot) ([string]$file.path -replace '/', [IO.Path]::DirectorySeparatorChar)
        if (!(Test-Path -LiteralPath $backup -PathType Leaf)) {
            throw "Backup file missing: $backup. Rollback stopped."
        }
        Copy-Item -LiteralPath $backup -Destination $target -Force
    }
}

Remove-Item -LiteralPath $StatePath -Force
Write-Host "AJ INSTITUTIONAL FIX 7.0 rolled back." -ForegroundColor Green
Write-Host "Original source files restored from: $($state.backupRoot)"
