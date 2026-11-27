[CmdletBinding()]
param([string]$ProjectRoot = "C:\AI-Institutional")
$ErrorActionPreference = "Stop"
$root=(Resolve-Path -LiteralPath $ProjectRoot).Path
$store=Join-Path $root "server\brokerexecution\store.js"
$service=Join-Path $root "server\brokerexecution\service.js"
foreach($p in @($store,$service)){if(!(Test-Path -LiteralPath $p -PathType Leaf)){throw "Required file missing: $p"}}
$stamp=Get-Date -Format "yyyyMMdd-HHmmss"
$backupDir=Join-Path $root ".patch-backups\AJ-Paper-TP-Lot-Allocation-$stamp"
New-Item -ItemType Directory -Path $backupDir -Force|Out-Null
Copy-Item $store (Join-Path $backupDir "store.js")
Copy-Item $service (Join-Path $backupDir "service.js")
function Replace-One([string]$Text,[string]$Old,[string]$New,[string]$Name){
  $n=([regex]::Matches($Text,[regex]::Escape($Old))).Count
  if($n -ne 1){throw "$Name anchor mismatch: expected 1 exact match; found $n"}
  return $Text.Replace($Old,$New)
}
try{
  $s=[IO.File]::ReadAllText($store)
  $v=[IO.File]::ReadAllText($service)

  $s=Replace-One $s 'const LEGACY_DB_PATH = path.resolve(MODULE_DIR, "..", "data", "execution.sqlite");' @'
const LEGACY_DB_PATH = path.resolve(MODULE_DIR, "..", "data", "execution.sqlite");

// Persist the same deterministic target split used by the chart.
function defaultPaperTargetLots(quantity, lotSize) {
  const lots = Math.max(1, Math.ceil(Math.abs(Number(quantity) || 0) / Math.max(1, Math.trunc(Number(lotSize) || 1))));
  const tp1Lots = Math.ceil(lots / 3);
  const tp2Lots = lots > 1 ? Math.ceil((lots - tp1Lots) / 2) : 0;
  const tp3Lots = Math.max(0, lots - tp1Lots - tp2Lots);
  return { tp1Lots, tp2Lots, tp3Lots };
}
'@ "insert default allocation helper"

  $s=Replace-One $s '          lotSize: Math.max(1, Math.trunc(Number(row.lot_size) || 1)),' @'
          lotSize: Math.max(1, Math.trunc(Number(row.lot_size) || 1)),
          ...defaultPaperTargetLots(Math.abs(newQty), row.lot_size),
          targetAllocationMode: "AUTO",
'@ "persist initial automatic allocation"

  $s=Replace-One $s '        riskState.initialQuantity = Math.abs(newQty);' @'
        const previousInitialQuantity = Math.max(0, Math.trunc(Number(riskState.initialQuantity) || Math.abs(oldQty)));
        riskState.initialQuantity = Math.abs(newQty);
        const effectiveLotSize = Math.max(1, Math.trunc(Number(riskState.lotSize) || Number(row.lot_size) || 1));
        const addedLots = Math.max(0, Math.ceil(Math.abs(newQty) / effectiveLotSize) - Math.ceil(previousInitialQuantity / effectiveLotSize));
        if (riskState.targetAllocationMode === "CUSTOM") {
          riskState.tp1Lots = Math.max(0, Math.trunc(Number(riskState.tp1Lots) || 0)) + addedLots;
        } else {
          Object.assign(riskState, defaultPaperTargetLots(Math.abs(newQty), effectiveLotSize));
          riskState.targetAllocationMode = "AUTO";
        }
'@ "update allocation on additional same-direction fill"

  $v=Replace-One $v '  "initialQuantity", "hitTargets", "targetEvents", "stopEvents", "exitEvents",' '  "initialQuantity", "targetAllocationMode", "hitTargets", "targetEvents", "stopEvents", "exitEvents",' "preserve allocation mode in risk projection"

  $v=Replace-One $v '      const allocation=[clean.tp1Lots,clean.tp2Lots,clean.tp3Lots];' @'
      const allocation=[clean.tp1Lots,clean.tp2Lots,clean.tp3Lots];
      clean.targetAllocationMode = "CUSTOM";
'@ "mark user-saved allocation custom"

  [IO.File]::WriteAllText($store,$s,[Text.UTF8Encoding]::new($false))
  [IO.File]::WriteAllText($service,$v,[Text.UTF8Encoding]::new($false))
  & node --check $store
  if($LASTEXITCODE -ne 0){throw "node --check failed: store.js"}
  & node --check $service
  if($LASTEXITCODE -ne 0){throw "node --check failed: service.js"}
  & (Join-Path $PSScriptRoot "Verify-AJ-Paper-TP-Lot-Allocation.ps1") -ProjectRoot $root
  if($LASTEXITCODE -ne 0){throw "Source verification failed"}
  Write-Host "PATCH APPLIED. Backup: $backupDir" -ForegroundColor Green
  Write-Host "Next run: npm run build"
}catch{
  Write-Warning "Patch failed; restoring original files from $backupDir"
  Copy-Item (Join-Path $backupDir "store.js") $store -Force
  Copy-Item (Join-Path $backupDir "service.js") $service -Force
  throw
}
