[CmdletBinding()]
param(
    [string]$ProjectRoot = "C:\AI-Institutional"
)

$ErrorActionPreference = "Stop"
$root = (Resolve-Path -LiteralPath $ProjectRoot).Path
$required = @(
    "src\charts\ChartEngine.tsx",
    "src\components\ChartQuickTradePanel.tsx",
    "server\brokerexecution\routes.js"
)

foreach ($relative in $required) {
    $path = Join-Path $root $relative
    if (-not (Test-Path -LiteralPath $path -PathType Leaf)) {
        throw "Missing patched file: $path"
    }
    $content = [IO.File]::ReadAllText($path)
    if (-not $content.Contains("AJ_PRICE_AXIS_ORDER_MENU_V1")) {
        throw "Patch marker missing: $relative"
    }
}
Write-Host "[PASS] All three patch markers found." -ForegroundColor Green

Push-Location $root
try {
    Write-Host "[CHECK] Node syntax: server\brokerexecution\routes.js"
    node --check .\server\brokerexecution\routes.js
    if ($LASTEXITCODE -ne 0) { throw "Node syntax check failed." }

    Write-Host "[CHECK] TypeScript + JSX + Vite production build"
    npm run build
    if ($LASTEXITCODE -ne 0) { throw "npm run build failed. Review the first TypeScript/JSX diagnostic above." }

    Write-Host ""
    Write-Host "[PASS] Price Axis Order Menu verification completed." -ForegroundColor Green
} finally {
    Pop-Location
}
