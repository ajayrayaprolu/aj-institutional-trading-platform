[CmdletBinding()]
param([string]$ProjectRoot="C:\AI-Institutional")
$ErrorActionPreference="Stop"
$root=(Resolve-Path -LiteralPath $ProjectRoot).Path
$paths=@{
 "ChartEngine.tsx"=(Join-Path $root "src\charts\ChartEngine.tsx")
 "ChartQuickTradePanel.tsx"=(Join-Path $root "src\components\ChartQuickTradePanel.tsx")
}
foreach($p in $paths.Values){if(!(Test-Path -LiteralPath $p -PathType Leaf)){throw "Required source file missing: $p"}}
$stamp=Get-Date -Format "yyyyMMdd-HHmmss"
$backup=Join-Path $root ".patch-backups\AJ-Paper-TP-Frontend-Settings-$stamp"
New-Item -ItemType Directory -Path $backup -Force|Out-Null
foreach($n in $paths.Keys){Copy-Item $paths[$n] (Join-Path $backup $n)}
function Replace-One([string]$Text,[string]$Old,[string]$New,[string]$Label){
 $count=([regex]::Matches($Text,[regex]::Escape($Old))).Count
 if($count -ne 1){throw "$Label anchor mismatch: expected exactly 1, found $count"}
 return $Text.Replace($Old,$New)
}
try{
 $e=[IO.File]::ReadAllText($paths["ChartEngine.tsx"])
 $q=[IO.File]::ReadAllText($paths["ChartQuickTradePanel.tsx"])

 $e=Replace-One $e '    const [executionPosition, setExecutionPosition] = useState<{ positionKey: string;' @'
    const [plannedTargetLotCount, setPlannedTargetLotCount] = useState(1);
    const [executionPosition, setExecutionPosition] = useState<{ positionKey: string;
'@ "planned quantity state"

 $oldCalc=@'
    const paperLotSize = Math.max(1, Math.trunc(Number(quickTrade?.lotSize) || 1));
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
 $newCalc=@'
    const paperLotSize = Math.max(1, Math.trunc(Number(quickTrade?.lotSize) || 1));
    const paperLotCount = Math.max(1, Math.ceil(Math.abs(Number(executionPosition?.initialQuantity ?? executionPosition?.netQuantity) || 0) / (quickTrade?.isOptionChart ? paperLotSize : 1)));
    // Before the first fill, allocation settings follow the Quick Trade quantity selector.
    const allocationLotCount = executionPosition?.mode === "paper" ? paperLotCount : plannedTargetLotCount;
    const defaultTp1Lots = allocationLotCount <= 1 ? 1 : Math.max(1, Math.round(allocationLotCount * 0.4));
    const defaultTp2Lots = allocationLotCount > 1 ? Math.max(1, Math.round(allocationLotCount * 0.3)) : 0;
    const defaultTp3Lots = Math.max(0, allocationLotCount - defaultTp1Lots - defaultTp2Lots);
    const [targetLotAllocation, setTargetLotAllocation] = useState({ tp1: defaultTp1Lots, tp2: defaultTp2Lots, tp3: defaultTp3Lots });
    useEffect(() => {
        const total = allocationLotCount;
        const first = total <= 1 ? 1 : Math.max(1, Math.round(total * 0.4));
        const second = total > 1 ? Math.max(1, Math.round(total * 0.3)) : 0;
        const third = Math.max(0, total - first - second);
        let saved: any = null;
        try {
            const raw = window.localStorage.getItem("aj.paper.defaultTargetLotAllocation");
            saved = raw ? JSON.parse(raw) : null;
        } catch { saved = null; }
        const savedMatches = saved && Number(saved.lotCount) === total &&
            [saved.tp1Lots, saved.tp2Lots, saved.tp3Lots].every((value: unknown) => Number.isInteger(value) && Number(value) >= 0) &&
            Number(saved.tp1Lots) + Number(saved.tp2Lots) + Number(saved.tp3Lots) === total;
        setTargetLotAllocation({
            tp1: Number.isInteger(executionPosition?.tp1Lots) ? Number(executionPosition?.tp1Lots) : savedMatches && executionPosition?.mode !== "paper" ? Number(saved.tp1Lots) : first,
            tp2: Number.isInteger(executionPosition?.tp2Lots) ? Number(executionPosition?.tp2Lots) : savedMatches && executionPosition?.mode !== "paper" ? Number(saved.tp2Lots) : second,
            tp3: Number.isInteger(executionPosition?.tp3Lots) ? Number(executionPosition?.tp3Lots) : savedMatches && executionPosition?.mode !== "paper" ? Number(saved.tp3Lots) : third,
        });
    }, [allocationLotCount, executionPosition?.positionKey, executionPosition?.initialQuantity, executionPosition?.netQuantity, executionPosition?.tp1Lots, executionPosition?.tp2Lots, executionPosition?.tp3Lots, paperLotSize]);
'@
 $e=Replace-One $e $oldCalc $newCalc "allocation calculation and defaults"

 $oldSave=@'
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
 $newSave=@'
    const saveTargetLotAllocation = () => {
        const values = [targetLotAllocation.tp1, targetLotAllocation.tp2, targetLotAllocation.tp3];
        if (values.some((value) => !Number.isInteger(value) || value < 0) || values.reduce((a,b) => a+b,0) !== allocationLotCount) {
            setExecutionRiskError(`Allocate exactly ${allocationLotCount} lot(s) across the visible targets.`);
            return;
        }
        if (executionPosition?.mode === "paper") {
            if ((executionPosition.hitTargets ?? []).length > 0) {
                setExecutionRiskError("Target allocation is locked after a target has executed.");
                return;
            }
            void savePaperRisk({ tp1Lots: values[0], tp2Lots: values[1], tp3Lots: values[2] });
            return;
        }
        try {
            window.localStorage.setItem("aj.paper.defaultTargetLotAllocation", JSON.stringify({
                lotCount: allocationLotCount, tp1Lots: values[0], tp2Lots: values[1], tp3Lots: values[2]
            }));
            setExecutionRiskError("Default target allocation saved.");
        } catch {
            setExecutionRiskError("Could not save the default target allocation.");
        }
    };
'@
 $e=Replace-One $e $oldSave $newSave "pre-trade save behavior"
 $e=Replace-One $e '                        targetLotCount={paperLotCount}' '                        targetLotCount={allocationLotCount}' "settings allocation lot count"
 $e=Replace-One $e '                    onPositionChange={setExecutionPosition}' '                    onPositionChange={setExecutionPosition}
                    onQuantityLotsChange={setPlannedTargetLotCount}' "quantity callback passed to Quick Trade"

 $q=Replace-One $q '  onPositionChange?: (position: ChartPosition | null) => void;' '  onPositionChange?: (position: ChartPosition | null) => void;
  onQuantityLotsChange?: (lots: number) => void;' "quantity callback prop"
 $q=Replace-One $q '  onPositionChange,
}: Props) {' '  onPositionChange,
  onQuantityLotsChange,
}: Props) {' "quantity callback destructuring"
 $q=Replace-One $q '  const validCount = Number.isInteger(quantityCount) && quantityCount > 0 && quantityCount <= 1000;' @'
  const validCount = Number.isInteger(quantityCount) && quantityCount > 0 && quantityCount <= 1000;
  useEffect(() => {
    if (validCount) onQuantityLotsChange?.(quantityCount);
  }, [quantityCount, validCount, onQuantityLotsChange]);
'@ "publish selected lot count"

 [IO.File]::WriteAllText($paths["ChartEngine.tsx"],$e,[Text.UTF8Encoding]::new($false))
 [IO.File]::WriteAllText($paths["ChartQuickTradePanel.tsx"],$q,[Text.UTF8Encoding]::new($false))
 & (Join-Path $PSScriptRoot "Verify-AJ-Paper-TP-Frontend-Settings.ps1") -ProjectRoot $root
 if($LASTEXITCODE -ne 0){throw "Frontend source verification failed"}
 Write-Host "FRONTEND PATCH APPLIED. Backup: $backup" -ForegroundColor Green
 Write-Host "Run npm run build, then inspect the Chart Settings panel before placing any order."
}catch{
 Write-Warning "Patch failed; restoring both frontend files from $backup"
 foreach($n in $paths.Keys){Copy-Item (Join-Path $backup $n) $paths[$n] -Force}
 throw
}
