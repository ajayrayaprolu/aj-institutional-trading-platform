
$ErrorActionPreference = "Stop"

$root = (Get-Location).Path
$winRelative = "Deployment_Kit_v1.1\Run-AJ-Production-Win-Deploy.py"
$linRelative = "Deployment_Kit_v1.1\Run-AJ-Production-Linux-Deploy.py"

$winPath = Join-Path $root $winRelative
$linPath = Join-Path $root $linRelative

$stamp = Get-Date -Format "yyyyMMdd-HHmmss"
$utf8 = New-Object System.Text.UTF8Encoding($false)
$backups = @{}

function Find-Unique {
    param(
        [string]$Text,
        [string]$Marker,
        [string]$Description
    )

    $p = $Text.IndexOf($Marker, [StringComparison]::Ordinal)

    if ($p -lt 0) {
        throw "Missing expected marker: $Description"
    }

    if ($Text.IndexOf(
        $Marker,
        $p + $Marker.Length,
        [StringComparison]::Ordinal
    ) -ge 0) {
        throw "Ambiguous marker: $Description"
    }

    return $p
}

function Remove-OldInventory {
    param(
        [string]$Text,
        [string]$Name
    )

    $oldMarker = '    """Read candidate source files once; application source filenames are not part of the contract."""'
    $oldStart = Find-Unique $Text $oldMarker "$Name obsolete inventory block"

    $nextFunctionMarker = "def _discover_source_contract_files("
    $nextFunction = $Text.IndexOf(
        $nextFunctionMarker,
        $oldStart,
        [StringComparison]::Ordinal
    )

    if ($nextFunction -lt 0) {
        throw "${Name}: next inventory function was not found."
    }

    $block = $Text.Substring($oldStart, $nextFunction - $oldStart)

    if ($block -notmatch '(?m)^    return inventory\s*$') {
        throw "${Name}: obsolete inventory block has no expected final return."
    }

    Write-Host "Removing obsolete inventory implementation from $Name."

    return $Text.Substring(0, $oldStart) + $Text.Substring($nextFunction)
}

function Repair-WindowsFunction {
    param([string]$Text)

    $functionMarker = "def local_deploy():"
    $bodyMarker = "    # Authenticate and prepare permissions before touching any existing files."
    $exceptMarker = "    except Exception:"

    $functionStart = Find-Unique $Text $functionMarker "local_deploy()"

    $nextFunction = $Text.IndexOf(
        "`ndef ",
        $functionStart + $functionMarker.Length,
        [StringComparison]::Ordinal
    )

    if ($nextFunction -lt 0) {
        throw "Could not locate the function following local_deploy()."
    }

    $bodyStart = $Text.IndexOf(
        $bodyMarker,
        $functionStart,
        [StringComparison]::Ordinal
    )

    $exceptStart = $Text.IndexOf(
        $exceptMarker,
        $bodyStart,
        [StringComparison]::Ordinal
    )

    if ($bodyStart -lt 0 -or $exceptStart -lt 0 -or $exceptStart -gt $nextFunction) {
        throw "Windows outer exception boundary could not be identified safely."
    }

    if ($Text.IndexOf(
        $exceptMarker,
        $exceptStart + $exceptMarker.Length,
        [StringComparison]::Ordinal
    ) -ge 0 -and
        $Text.IndexOf(
            $exceptMarker,
            $exceptStart + $exceptMarker.Length,
            [StringComparison]::Ordinal
        ) -lt $nextFunction) {
        throw "Unexpected additional four-space exception handler in local_deploy()."
    }

    $body = $Text.Substring($bodyStart, $exceptStart - $bodyStart)

    if ($body -match '(?m)^    try:\s*$') {
        throw "Unexpected existing outer try; refusing to add a duplicate."
    }

    $newline = if ($Text.Contains("`r`n")) { "`r`n" } else { "`n" }

    # Nest the existing deployment workflow under its intended outer try.
    $indentedBody = [regex]::Replace(
        $body,
        '(?m)^(?=.)',
        '    '
    )

    Write-Host "Restoring outer try and safe rollback-state initialization."

    return (
        $Text.Substring(0, $bodyStart) +
        "    shared_proxy_manifest = None" + $newline +
        "    try:" + $newline +
        $indentedBody +
        $Text.Substring($exceptStart)
    )
}

try {
    Write-Host "`n===== VERIFYING LOCAL FILES =====" -ForegroundColor Cyan

    foreach ($path in @($winPath, $linPath)) {
        if (-not (Test-Path -LiteralPath $path -PathType Leaf)) {
            throw "Required file is missing: $path"
        }

        $backup = "$path.bak-$stamp"
        Copy-Item -LiteralPath $path -Destination $backup
        $backups[$path] = $backup

        Write-Host "Backup: $backup"
    }

    $winText = [System.IO.File]::ReadAllText($winPath)
    $linText = [System.IO.File]::ReadAllText($linPath)

    Write-Host "`n===== REPAIRING WINDOWS SCRIPT =====" -ForegroundColor Yellow

    $winText = Repair-WindowsFunction $winText
    $winText = Remove-OldInventory $winText "Windows"

    Write-Host "`n===== CLEANING LINUX SCRIPT =====" -ForegroundColor Yellow

    $linText = Remove-OldInventory $linText "Linux"

    Write-Host "`n===== WRITING BOTH LOCAL FILES =====" -ForegroundColor Yellow

    [System.IO.File]::WriteAllText($winPath, $winText, $utf8)
    [System.IO.File]::WriteAllText($linPath, $linText, $utf8)

    Write-Host "`n===== PYTHON 3.14 VALIDATION =====" -ForegroundColor Cyan

    $py = Get-Command "py.exe" -ErrorAction SilentlyContinue

    if (-not $py) {
        throw "Python launcher py.exe was not found."
    }

    foreach ($path in @($winPath, $linPath)) {
        & $py.Source -3.14 -c `
            'import ast,pathlib,sys; ast.parse(pathlib.Path(sys.argv[1]).read_text(encoding="utf-8-sig")); print("PASS:",sys.argv[1])' `
            $path

        if ($LASTEXITCODE -ne 0) {
            throw "Python 3.14 syntax validation failed: $path"
        }
    }

    Write-Host "`n===== PATCH SUCCESSFUL =====" -ForegroundColor Green
    Write-Host "Both local deployment scripts passed syntax validation."
    Write-Host "Backups retained."

}
catch {
    Write-Host "`nPATCH FAILED: $($_.Exception.Message)" -ForegroundColor Red
    Write-Host "Restoring original files..." -ForegroundColor Yellow

    foreach ($path in $backups.Keys) {
        Copy-Item -LiteralPath $backups[$path] -Destination $path -Force
        Write-Host "RESTORED: $path"
    }

    throw "Patch rolled back. Original deployment scripts restored."
}
