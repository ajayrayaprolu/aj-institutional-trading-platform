param([string]$ProjectRoot = "C:\\AI-Institutional")
$ErrorActionPreference = "Stop"
$target = Join-Path $ProjectRoot "src\\charts\\ChartEngine.tsx"
if (-not (Test-Path -LiteralPath $target -PathType Leaf)) { throw "Missing target: $target" }
$actual = (Get-FileHash -LiteralPath $target -Algorithm SHA256).Hash.ToLowerInvariant()
if ($actual -ne "9a23e5f63215e31b15ed8c7c20a00f9434c680aa0cee4579bf26606c5acb7d44") { throw "Patched SHA256 mismatch. Expected 9a23e5f63215e31b15ed8c7c20a00f9434c680aa0cee4579bf26606c5acb7d44; found $actual" }
$content = [System.IO.File]::ReadAllText($target, [System.Text.Encoding]::UTF8)
if ($content -notmatch 'top: paperEntryY, right: 54 \\+ level\\.lane \\* 82') { throw "Risk pill anchor not found" }
if ($content -notmatch 'right: 54 \\+ paperRiskHandles\\.length \\* 82') { throw "BUY pill anchor not found" }
if ($content -notmatch 'const riskLabel = isStop') { throw "TP/SL tooltip label missing" }
Write-Host "PASS: execution-pill UI patch verified." -ForegroundColor Green
