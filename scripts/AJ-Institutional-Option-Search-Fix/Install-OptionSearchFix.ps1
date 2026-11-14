$ErrorActionPreference = "Stop"

$ProjectRoot = "C:\AI-Institutional"
$PackageRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$PatchRoot = Join-Path $PackageRoot "source"
$ExpectedCurrentAlgoHome = "67225AF3409C47A78F11A2C26B3DF652AD3A6DC7C08FD79B370ECF3CDCB34FC5"
$ExpectedAlgoHome = "851B7353AF7026523761D579FF5437F938F0D1548D8E5F9CB6A1BFF5DC24F2D7"
$ExpectedOptionSearch = "F925BE04AEFFA4EC1D85A9315D7A5FA622245490BABC24BF836D90A44AE5E346"
$ExpectedBehaviorTests = "A77D61EC20C2B9321CD91A043ED0D66DECC2CBCB7A271BB084BF6E9C9F1E29F9"

function Get-Sha256([string]$Path) {
    (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToUpperInvariant()
}

$sourceAlgoHome = Join-Path $PatchRoot "src\pages\AlgoHome.tsx"
$sourceOptionSearch = Join-Path $PatchRoot "src\utils\optionSearch.ts"
$sourceTests = Join-Path $PatchRoot "tests\OPTION_SEARCH.behavior.test.mjs"
$targetAlgoHome = Join-Path $ProjectRoot "src\pages\AlgoHome.tsx"
$targetOptionSearch = Join-Path $ProjectRoot "src\utils\optionSearch.ts"
$targetTests = Join-Path $ProjectRoot "tests\OPTION_SEARCH.behavior.test.mjs"

foreach ($check in @(
    [pscustomobject]@{ Path = $sourceAlgoHome; Hash = $ExpectedAlgoHome },
    [pscustomobject]@{ Path = $sourceOptionSearch; Hash = $ExpectedOptionSearch },
    [pscustomobject]@{ Path = $sourceTests; Hash = $ExpectedBehaviorTests }
)) {
    if (-not (Test-Path -LiteralPath $check.Path -PathType Leaf) -or (Get-Sha256 $check.Path) -ne $check.Hash) {
        throw "Patch package file failed hash verification: $($check.Path)"
    }
}

if (-not (Test-Path -LiteralPath $targetAlgoHome -PathType Leaf)) { throw "Current AlgoHome.tsx was not found." }
if ((Get-Sha256 $targetAlgoHome) -ne $ExpectedCurrentAlgoHome) {
    throw "AlgoHome.tsx changed after this patch was prepared. No files were modified. Supply the changed file before creating a refreshed patch."
}
foreach ($path in @($targetOptionSearch, $targetTests)) {
    if (Test-Path -LiteralPath $path) { throw "Target already exists: $path. No files were modified." }
}

$backupName = "OPTION_SEARCH_$(Get-Date -Format 'yyyyMMdd-HHmmss')"
$backupRoot = Join-Path $ProjectRoot "_FIX_BACKUPS\$backupName"
New-Item -ItemType Directory -Path $backupRoot -Force | Out-Null
Copy-Item -LiteralPath $targetAlgoHome -Destination (Join-Path $backupRoot "AlgoHome.tsx")

try {
    Copy-Item -LiteralPath $sourceAlgoHome -Destination $targetAlgoHome
    Copy-Item -LiteralPath $sourceOptionSearch -Destination $targetOptionSearch
    Copy-Item -LiteralPath $sourceTests -Destination $targetTests

    if ((Get-Sha256 $targetAlgoHome) -ne $ExpectedAlgoHome -or
        (Get-Sha256 $targetOptionSearch) -ne $ExpectedOptionSearch -or
        (Get-Sha256 $targetTests) -ne $ExpectedBehaviorTests) {
        throw "Installed file hash verification failed."
    }

    $state = [ordered]@{
        patch = "AJ option search fix"
        installedAt = (Get-Date).ToString("o")
        backupRoot = $backupRoot
        files = @(
            @{ path = "src\pages\AlgoHome.tsx"; sha256 = $ExpectedAlgoHome; backedUp = $true },
            @{ path = "src\utils\optionSearch.ts"; sha256 = $ExpectedOptionSearch; backedUp = $false },
            @{ path = "tests\OPTION_SEARCH.behavior.test.mjs"; sha256 = $ExpectedBehaviorTests; backedUp = $false }
        )
    }
    $statePath = Join-Path $ProjectRoot "_OPTION_SEARCH_FIX_INSTALL_STATE.json"
    $state | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath $statePath -Encoding utf8
    Write-Host "AJ option search fix installed and hash-verified."
    Write-Host "Backup: $backupRoot"
} catch {
    if (Test-Path -LiteralPath (Join-Path $backupRoot "AlgoHome.tsx")) {
        Copy-Item -LiteralPath (Join-Path $backupRoot "AlgoHome.tsx") -Destination $targetAlgoHome -Force
    }
    foreach ($path in @($targetOptionSearch, $targetTests)) {
        if (Test-Path -LiteralPath $path) { Remove-Item -LiteralPath $path -Force }
    }
    throw
}
