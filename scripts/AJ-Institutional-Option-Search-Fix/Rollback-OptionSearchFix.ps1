$ErrorActionPreference = "Stop"
$ProjectRoot = "C:\AI-Institutional"
$StatePath = Join-Path $ProjectRoot "_OPTION_SEARCH_FIX_INSTALL_STATE.json"
if (-not (Test-Path -LiteralPath $StatePath -PathType Leaf)) { throw "No option-search install state found." }
$state = Get-Content -LiteralPath $StatePath -Raw | ConvertFrom-Json
$backupAlgoHome = Join-Path $state.backupRoot "AlgoHome.tsx"
if (-not (Test-Path -LiteralPath $backupAlgoHome -PathType Leaf)) { throw "The timestamped AlgoHome backup is missing." }

foreach ($file in $state.files) {
    $path = Join-Path $ProjectRoot $file.path
    if (-not (Test-Path -LiteralPath $path -PathType Leaf)) { throw "Installed file is missing; refusing partial rollback: $path" }
    if ((Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash.ToUpperInvariant() -ne $file.sha256) {
        throw "Installed file changed after the patch. Refusing to overwrite it: $path"
    }
}

Copy-Item -LiteralPath $backupAlgoHome -Destination (Join-Path $ProjectRoot "src\pages\AlgoHome.tsx") -Force
Remove-Item -LiteralPath (Join-Path $ProjectRoot "src\utils\optionSearch.ts") -Force
Remove-Item -LiteralPath (Join-Path $ProjectRoot "tests\OPTION_SEARCH.behavior.test.mjs") -Force
Remove-Item -LiteralPath $StatePath -Force
Write-Host "AJ option search fix rolled back. Backup retained at $($state.backupRoot)"
