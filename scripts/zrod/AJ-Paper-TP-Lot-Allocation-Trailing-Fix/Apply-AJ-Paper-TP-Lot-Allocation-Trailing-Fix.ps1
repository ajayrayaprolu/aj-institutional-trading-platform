[CmdletBinding()]
param([string]$Root = (Get-Location).Path)
$ErrorActionPreference = "Stop"

$enginePath = Join-Path $Root "src\charts\ChartEngine.tsx"
$settingsPath = Join-Path $Root "src\components\ChartSettingsPanel.tsx"
$servicePath = Join-Path $Root "server\brokerexecution\service.js"
$backupDir = Join-Path $Root ".patch-backups\AJ-Paper-TP-Lot-Allocation-Trailing-Fix"
$scriptDir = Join-Path $Root "scripts\AJ-Paper-TP-Lot-Allocation-Trailing-Fix"
$stateFile = Join-Path $scriptDir "last-backup.json"
$marker = "AJ_PAPER_TP_ALLOCATION_TRAILING_FIX_V1"

foreach ($p in @($enginePath,$settingsPath,$servicePath)) {
    if (-not (Test-Path -LiteralPath $p)) { throw "Required source file not found: $p" }
}
$e = [IO.File]::ReadAllText($enginePath)
$s = [IO.File]::ReadAllText($settingsPath)
$b = [IO.File]::ReadAllText($servicePath)

if ($e.Contains($marker) -or $s.Contains($marker) -or $b.Contains($marker)) {
    throw "Patch marker already exists. Run Verify; do not apply twice."
}
if (-not $s.Contains("AJ_CHART_RISK_DRAG_TRAILING_V1")) {
    throw "Expected the previous Chart Settings trailing-toggle patch. No files changed."
}
if (-not $e.Contains("onTrailingChange={setPaperTrailing}")) {
    throw "Expected the previous Chart Settings trailing callback. No files changed."
}

function Replace-Once([string]$Text,[string]$Old,[string]$New,[string]$Label) {
    $count = ([regex]::Matches($Text,[regex]::Escape($Old))).Count
    if ($count -ne 1) { throw "$Label anchor expected once; found $count. No files changed." }
    return $Text.Replace($Old,$New)
}

# ChartEngine: include persisted lot allocations in the active position shape.
$oldType = 'trailingDistance?: number | null } | null>(null);'
$newType = 'trailingDistance?: number | null; tp1Lots?: number; tp2Lots?: number; tp3Lots?: number } | null>(null);'
$e = Replace-Once $e $oldType $newType "Execution position type"

# Default allocation: preserve the current 2/1/1 behavior for four lots.
$oldLotCount = @'
    const paperLotCount = Math.max(1, Math.ceil(Math.abs(Number(executionPosition?.initialQuantity ?? executionPosition?.netQuantity) || 0) / (quickTrade?.isOptionChart ? paperLotSize : 1)));
'@
$newLotCount = @'
    const paperLotCount = Math.max(1, Math.ceil(Math.abs(Number(executionPosition?.initialQuantity ?? executionPosition?.netQuantity) || 0) / (quickTrade?.isOptionChart ? paperLotSize : 1)));
    const defaultTp1Lots = Math.ceil(paperLotCount / 3);
    const defaultTp2Lots = paperLotCount > 1 ? Math.ceil((paperLotCount - defaultTp1Lots) / 2) : 0;
    const defaultTp3Lots = Math.max(0, paperLotCount - defaultTp1Lots - defaultTp2Lots);
    const [targetLotAllocation, setTargetLotAllocation] = useState({ tp1: defaultTp1Lots, tp2: defaultTp2Lots, tp3: defaultTp3Lots });
    useEffect(() => {
        const total = paperLotCount;
        const first = Math.ceil(total / 3);
        const second = total > 1 ? Math.ceil((total - first) / 2) : 0;
        const third = Math.max(0, total - first - second);
        setTargetLotAllocation({
            tp1: Number.isInteger(executionPosition?.tp1Lots) ? Number(executionPosition?.tp1Lots) : first,
            tp2: Number.isInteger(executionPosition?.tp2Lots) ? Number(executionPosition?.tp2Lots) : second,
            tp3: Number.isInteger(executionPosition?.tp3Lots) ? Number(executionPosition?.tp3Lots) : third,
        });
    }, [executionPosition?.positionKey, executionPosition?.initialQuantity, executionPosition?.netQuantity, executionPosition?.tp1Lots, executionPosition?.tp2Lots, executionPosition?.tp3Lots, paperLotSize]);
'@
$e = Replace-Once $e $oldLotCount $newLotCount "Paper lot count"

# Make savePaperRisk's type include numeric allocation fields (already accepted as numbers).
# Arm the current SL when enabling trailing, because the backend trailing engine requires it.
$oldTrailing = @'
    const setPaperTrailing = (enabled: boolean) => {
        const entry = Number(executionPosition?.averagePrice);
        const stop = Number(executionPosition?.stopLoss);
        if (!executionPosition || executionPosition.mode !== "paper") return;
        if (!enabled) {
            void savePaperRisk({ trailingDistance: null });
            return;
        }
        if (!Number.isFinite(entry) || !Number.isFinite(stop) || entry <= 0 || stop <= 0) {
            setExecutionRiskError("Set a valid stop-loss price before enabling trailing SL.");
            return;
        }
        void savePaperRisk({ trailingDistance: Math.abs(entry - stop) });
    };
'@
$newTrailing = @'
// AJ_PAPER_TP_ALLOCATION_TRAILING_FIX_V1
    const setPaperTrailing = (enabled: boolean) => {
        const entry = Number(executionPosition?.averagePrice);
        const stop = Number(executionPosition?.stopLoss);
        if (!executionPosition || executionPosition.mode !== "paper") return;
        if (!enabled) {
            void savePaperRisk({ trailingDistance: null });
            return;
        }
        if (!Number.isFinite(entry) || !Number.isFinite(stop) || entry <= 0 || stop <= 0) {
            setExecutionRiskError("Set a valid stop-loss price before enabling trailing SL.");
            return;
        }
        // The paper trailing engine advances SL only when stopLossArmed is true.
        void savePaperRisk({ trailingDistance: Math.abs(entry - stop), stopLossArmed: true });
    };
    const saveTargetLotAllocation = () => {
        if (!executionPosition || executionPosition.mode !== "paper") return;
        const values = [targetLotAllocation.tp1, targetLotAllocation.tp2, targetLotAllocation.tp3];
        if (values.some((value) => !Number.isInteger(value) || value < 0) || values.reduce((a,b) => a+b,0) !== paperLotCount) {
            setExecutionRiskError(`Allocate exactly ${paperLotCount} lot(s) across the visible targets.`);
            return;
        }
        if ((executionPosition.hitTargets ?? []).length > 0) {
            setExecutionRiskError("Target allocation is locked after a target has executed.");
            return;
        }
        void savePaperRisk({ tp1Lots: values[0], tp2Lots: values[1], tp3Lots: values[2] });
    };
'@
$e = Replace-Once $e $oldTrailing $newTrailing "Trailing toggle function"

# Add allocation text to each TP pill label; SL label is unchanged.
$oldRiskLabel = 'const riskLabel = isStop ? "SL" : (paperLotCount <= 1 ? "TP" : level.key.toUpperCase());'
$newRiskLabel = 'const riskLabel = isStop ? "SL" : `${level.key.toUpperCase()} +${Number(targetLotAllocation[level.key as "tp1" | "tp2" | "tp3"] ?? 0)}L`;'
$e = Replace-Once $e $oldRiskLabel $newRiskLabel "Target pill label"

# Remove the explanatory banner; do not touch the entry/TP/SL pills.
$bannerPattern = '(?s)\s*\{executionPosition\?\.mode === "paper" && \(\s*<div style=\{\{ position: "absolute", top: 6, left: 6, zIndex: 1001.*?</div>\s*\)\}\s*'
$e2 = [regex]::Replace($e,$bannerPattern,"`r`n",1)
if ($e2 -eq $e) { throw "Paper chart instruction banner was not found. No files changed." }
$e = $e2

# Remove the question/help cursor on the BUY/SELL entry tag, but keep its hover text.
$e = Replace-Once $e 'cursor: "help", boxShadow: "var(--shadow)"' 'cursor: "default", boxShadow: "var(--shadow)"' "Entry hover cursor"
$e = Replace-Once $e 'style={{ cursor: "ns-resize", touchAction: "none",' 'style={{ cursor: executionRiskDrag?.key === level.key ? "grabbing" : "grab", touchAction: "none",' "Risk pill drag cursor"

# Wire target allocation controls to ChartSettingsPanel.
$oldPanelProps = @'
                        onTrailingChange={setPaperTrailing}
                        onClose={() => setShowChartSettings(false)}
'@
$newPanelProps = @'
                        onTrailingChange={setPaperTrailing}
                        targetLotCount={paperLotCount}
                        targetLotAllocation={targetLotAllocation}
                        onTargetLotAllocationChange={(key, value) => setTargetLotAllocation((current) => ({ ...current, [key]: value }))}
                        onSaveTargetLotAllocation={saveTargetLotAllocation}
                        targetLotAllocationLocked={(executionPosition?.hitTargets ?? []).length > 0}
                        onClose={() => setShowChartSettings(false)}
'@
$e = Replace-Once $e $oldPanelProps $newPanelProps "Chart settings allocation props"

# ChartSettingsPanel: add typed props and controls.
$oldSettingsProps = @'
  trailingEnabled?: boolean;
  trailingAvailable?: boolean;
  onTrailingChange?: (enabled: boolean) => void;
  onClose: () => void;
'@
$newSettingsProps = @'
  trailingEnabled?: boolean;
  trailingAvailable?: boolean;
  onTrailingChange?: (enabled: boolean) => void;
  targetLotCount?: number;
  targetLotAllocation?: { tp1: number; tp2: number; tp3: number };
  onTargetLotAllocationChange?: (key: "tp1" | "tp2" | "tp3", value: number) => void;
  onSaveTargetLotAllocation?: () => void;
  targetLotAllocationLocked?: boolean;
  onClose: () => void;
'@
$s = Replace-Once $s $oldSettingsProps $newSettingsProps "Chart Settings props"

$oldDestructure = @'
  trailingEnabled = false,
  trailingAvailable = false,
  onTrailingChange,
  onClose
'@
$newDestructure = @'
  trailingEnabled = false,
  trailingAvailable = false,
  onTrailingChange,
  targetLotCount = 1,
  targetLotAllocation = { tp1: 1, tp2: 0, tp3: 0 },
  onTargetLotAllocationChange,
  onSaveTargetLotAllocation,
  targetLotAllocationLocked = false,
  onClose
'@
$s = Replace-Once $s $oldDestructure $newDestructure "Chart Settings destructuring"

$allocationUI = @'
        <div data-aj-patch="AJ_PAPER_TP_ALLOCATION_TRAILING_FIX_V1" style={{ padding: "8px 0", borderBottom: "1px solid var(--border-secondary)" }}>
          <div style={{ fontSize: 12, fontWeight: 600, color: "var(--text-primary)", marginBottom: 3 }}>Target lot allocation</div>
          <div style={{ fontSize: 10, color: "var(--text-muted)", marginBottom: 7 }}>Choose how many lots each target exits. Total must equal {targetLotCount} lot(s).</div>
          {(["tp1", "tp2", "tp3"] as const).filter((key) => key === "tp1" || (key === "tp2" && targetLotCount >= 2) || (key === "tp3" && targetLotCount >= 3)).map((key) => (
            <div key={key} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, padding: "3px 0" }}>
              <label htmlFor={`aj-${key}-lots`} style={{ fontSize: 11, color: "var(--text-primary)", fontWeight: 600 }}>{key.toUpperCase()} lots</label>
              <input id={`aj-${key}-lots`} type="number" min={1} max={targetLotCount} step={1} value={targetLotAllocation[key]} disabled={targetLotAllocationLocked} onChange={(event) => onTargetLotAllocationChange?.(key, Math.max(1, Math.min(targetLotCount, Math.trunc(Number(event.target.value) || 1))))} style={{ width: 58, padding: "4px 5px", border: "1px solid var(--border-primary)", borderRadius: 4, background: "var(--bg-panel)", color: "var(--text-primary)", fontSize: 11 }} />
            </div>
          ))}
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginTop: 6, gap: 8 }}>
            <span style={{ fontSize: 10, color: targetLotAllocation.tp1 + targetLotAllocation.tp2 + targetLotAllocation.tp3 === targetLotCount ? "#86efac" : "#fca5a5" }}>Allocated: {targetLotAllocation.tp1 + targetLotAllocation.tp2 + targetLotAllocation.tp3}/{targetLotCount}</span>
            <button type="button" disabled={targetLotAllocationLocked || targetLotAllocation.tp1 + targetLotAllocation.tp2 + targetLotAllocation.tp3 !== targetLotCount} onClick={() => onSaveTargetLotAllocation?.()} style={{ border: "1px solid var(--border-primary)", borderRadius: 4, padding: "4px 8px", background: "#14532d", color: "#bbf7d0", opacity: targetLotAllocationLocked || targetLotAllocation.tp1 + targetLotAllocation.tp2 + targetLotAllocation.tp3 !== targetLotCount ? 0.5 : 1, cursor: targetLotAllocationLocked ? "not-allowed" : "pointer", fontSize: 10, fontWeight: 700 }}>{targetLotAllocationLocked ? "Locked" : "Save allocation"}</button>
          </div>
        </div>
'@
$settingsAnchor = '        <div style={{ fontSize: 10, fontWeight: 700, color: "var(--text-muted)", textTransform: "uppercase", letterSpacing: "0.05em", padding: "6px 0 2px" }}>Execution Protection</div>'
$s = Replace-Once $s $settingsAnchor ($settingsAnchor + "`r`n" + $allocationUI.TrimEnd()) "Execution Protection section"

# Backend: persist new allocation fields in flattened snapshots.
$oldFields = '"stopLoss", "tp1", "tp2", "tp3", "trailingDistance", "highWatermark", "lotSize",'
$newFields = '"stopLoss", "tp1", "tp2", "tp3", "trailingDistance", "highWatermark", "lotSize", "tp1Lots", "tp2Lots", "tp3Lots",'
$b = Replace-Once $b $oldFields $newFields "Paper risk field list"

# Validate complete allocation as a single atomic update.
$validationAnchor = @'
    clean.initialQuantity=Math.max(1,Math.trunc(Number(clean.initialQuantity)||Math.abs(signedQty)));
'@
$validationInsert = @'
    const allocationFields=["tp1Lots","tp2Lots","tp3Lots"];
    if(allocationFields.some((field)=>risk[field]!==undefined)){
      const allocationInitialQuantity=Math.max(1,Math.trunc(Number(clean.initialQuantity)||Math.abs(signedQty)));
      const initialLots=Math.max(1,Math.ceil(allocationInitialQuantity/Math.max(1,Math.trunc(Number(clean.lotSize)||1))));
      for(const field of allocationFields){
        const value=Number(risk[field]);
        if(!Number.isInteger(value)||value<0) throw new ExecutionServiceError(`${field} must be a non-negative whole number.`,{code:"INVALID_PAPER_TARGET_ALLOCATION",httpStatus:400});
        clean[field]=value;
      }
      const allocation=[clean.tp1Lots,clean.tp2Lots,clean.tp3Lots];
      const expectedTargets=Math.min(3,initialLots);
      if(allocation.reduce((sum,value)=>sum+value,0)!==initialLots ||
         allocation.some((value,index)=>index<expectedTargets?value<1:value!==0)){
        throw new ExecutionServiceError(`Allocate exactly ${initialLots} lot(s), with at least one lot for each available target.`,{code:"INVALID_PAPER_TARGET_ALLOCATION",httpStatus:422});
      }
      if((Array.isArray(clean.hitTargets)?clean.hitTargets:[]).length>0){
        throw new ExecutionServiceError("Target allocation cannot be changed after a target has executed.",{code:"PAPER_TARGET_ALLOCATION_LOCKED",httpStatus:409});
      }
    }
    clean.initialQuantity=Math.max(1,Math.trunc(Number(clean.initialQuantity)||Math.abs(signedQty)));
'@
$b = Replace-Once $b $validationAnchor $validationInsert "Target allocation validation insertion"

$oldTargetFormula = @'
      const targetLots=stopHit||initialLots<=1||reached.n===3
        ? remainingLots
        : Math.max(1,Math.ceil(remainingLots/(4-reached.n)));
'@
$newTargetFormula = @'
      const configuredTargetLots=Number(risk[`tp${reached?.n}Lots`]);
      const targetLots=stopHit
        ? remainingLots
        : Number.isInteger(configuredTargetLots) && configuredTargetLots>=0
          ? configuredTargetLots
          : (initialLots<=1||reached.n===3 ? remainingLots : Math.max(1,Math.ceil(remainingLots/(4-reached.n))));
      if(!stopHit && targetLots===0){
        risk.hitTargets=[...hitTargets,reached.n];
        store.setPaperPositionRisk(name,scopedAccountKey,position.positionKey,risk);
        continue;
      }
'@
$b = Replace-Once $b $oldTargetFormula $newTargetFormula "Paper target exit allocation formula"

# Marker in backend.
$b = $b.Replace('const PAPER_POSITION_RISK_FIELDS = Object.freeze([','// AJ_PAPER_TP_ALLOCATION_TRAILING_FIX_V1' + "`r`n" + 'const PAPER_POSITION_RISK_FIELDS = Object.freeze([')

# All anchors passed: make timestamped backups, then write and syntax-check.
New-Item -ItemType Directory -Path $backupDir -Force | Out-Null
New-Item -ItemType Directory -Path $scriptDir -Force | Out-Null
$stamp = Get-Date -Format "yyyyMMdd-HHmmss-fff"
$be = Join-Path $backupDir "ChartEngine.tsx.$stamp.bak"
$bs = Join-Path $backupDir "ChartSettingsPanel.tsx.$stamp.bak"
$bb = Join-Path $backupDir "service.js.$stamp.bak"
[IO.File]::Copy($enginePath,$be,$false); [IO.File]::Copy($settingsPath,$bs,$false); [IO.File]::Copy($servicePath,$bb,$false)

try {
    [IO.File]::WriteAllText($enginePath,$e,[Text.UTF8Encoding]::new($false))
    [IO.File]::WriteAllText($settingsPath,$s,[Text.UTF8Encoding]::new($false))
    [IO.File]::WriteAllText($servicePath,$b,[Text.UTF8Encoding]::new($false))
    $state = [ordered]@{ engine=$be; settings=$bs; service=$bb; appliedAt=(Get-Date).ToString("o") } | ConvertTo-Json
    [IO.File]::WriteAllText($stateFile,$state,[Text.UTF8Encoding]::new($false))
    foreach ($pair in @(@($enginePath,$marker),@($settingsPath,$marker),@($servicePath,$marker))) {
        if (-not ([IO.File]::ReadAllText($pair[0])).Contains($pair[1])) { throw "Post-write marker validation failed: $($pair[0])" }
    }
    $node = Get-Command node -ErrorAction SilentlyContinue
    if ($node) { & node --check $servicePath; if ($LASTEXITCODE -ne 0) { throw "node --check failed for brokerexecution/service.js" } }
    Write-Host "[PASS] Target lot allocation UI and paper execution enforcement installed." -ForegroundColor Green
    Write-Host "[PASS] Trailing ON now arms the existing stop-loss trigger required by the trailing engine." -ForegroundColor Green
    Write-Host "[PASS] Chart instruction banner removed; entry hover cursor no longer uses help/question cursor." -ForegroundColor Green
    Write-Host "[BACKUP] $be" -ForegroundColor Cyan
    Write-Host "[BACKUP] $bs" -ForegroundColor Cyan
    Write-Host "[BACKUP] $bb" -ForegroundColor Cyan
}
catch {
    [IO.File]::Copy($be,$enginePath,$true); [IO.File]::Copy($bs,$settingsPath,$true); [IO.File]::Copy($bb,$servicePath,$true)
    Write-Host "[ROLLBACK] Restored all three source files after failed post-write checks." -ForegroundColor Yellow
    throw
}
