[CmdletBinding()]
param([string]$ProjectRoot = (Get-Location).Path)

$ErrorActionPreference = "Stop"
$ProjectRoot = (Resolve-Path -LiteralPath $ProjectRoot).Path
$testPath = Join-Path $ProjectRoot "server\brokerexecution\brokerstatuscheck\fix701-algohome-build.test.js"

if (!(Test-Path -LiteralPath $testPath -PathType Leaf)) {
    throw "FIX 7.0.1 test file not found: $testPath. No files changed."
}

$backupDir = Join-Path $ProjectRoot ("_FIX7_BACKUPS\FIX7.0.1-TEST-ESM_" + (Get-Date -Format "yyyyMMdd-HHmmss"))
New-Item -ItemType Directory -Path $backupDir -Force | Out-Null
Copy-Item -LiteralPath $testPath -Destination (Join-Path $backupDir "fix701-algohome-build.test.js") -Force

$content = @'
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { fileURLToPath } from "node:url";

const projectRoot = fileURLToPath(new URL("../../../", import.meta.url));
const algoHomePath = fileURLToPath(new URL("../../../src/pages/AlgoHome.tsx", import.meta.url));

test("AlgoHome declares filtered results before explicit contract filtering", () => {
  const source = fs.readFileSync(algoHomePath, "utf8");
  const declaration = source.indexOf("let results = [...unique.values()]");
  const exactFilter = source.indexOf("const exactContracts = results.filter");
  assert.notEqual(declaration, -1, "filtered results declaration must exist");
  assert.notEqual(exactFilter, -1, "exact contract filter must exist");
  assert.ok(declaration < exactFilter, "results must be initialized before it is read");
  assert.equal(
    (source.match(/let results = \[\.\.\.unique\.values\(\)\]/g) || []).length,
    1,
    "there must be exactly one results declaration in this search block"
  );
});

test("AlgoHome does not expose diagnostic build labels or raw snapshot timeout text", () => {
  const source = fs.readFileSync(algoHomePath, "utf8");
  assert.equal(source.includes("PO-DIAG-1"), false);
  assert.equal(source.includes("Stored snapshot reads failed after"), false);
});
'@

[System.IO.File]::WriteAllText($testPath, $content, [System.Text.UTF8Encoding]::new($false))

Write-Host "FIX 7.0.1 regression test converted to ES module format." -ForegroundColor Green
Write-Host "Backup: $backupDir"
Write-Host ""
Write-Host "Running corrected regression test..."
Push-Location $ProjectRoot
try {
    & node --test ".\server\brokerexecution\brokerstatuscheck\fix701-algohome-build.test.js"
    if ($LASTEXITCODE -ne 0) { throw "Corrected FIX 7.0.1 test failed with exit code $LASTEXITCODE" }
} finally {
    Pop-Location
}
