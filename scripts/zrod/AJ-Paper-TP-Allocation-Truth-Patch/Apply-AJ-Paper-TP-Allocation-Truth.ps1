[CmdletBinding(SupportsShouldProcess=$true, ConfirmImpact='High')]
param()
$ErrorActionPreference='Stop'
$root=(Get-Location).Path
$panel=Join-Path $root 'src\components\ChartSettingsPanel.tsx'
$service=Join-Path $root 'server\brokerexecution\service.js'
$store=Join-Path $root 'server\brokerexecution\store.js'
foreach($f in @($panel,$service,$store)){if(!(Test-Path $f)){throw "Required file missing: $f. Run from C:\AI-Institutional."}}

$p0=[IO.File]::ReadAllText($panel); $s0=[IO.File]::ReadAllText($service); $d0=[IO.File]::ReadAllText($store)
$p=$p0 -replace "`r`n","`n"; $s=$s0 -replace "`r`n","`n"; $d=$d0 -replace "`r`n","`n"
if($p.Contains('AJ_PAPER_TP_ALLOCATION_TRUTH_V1') -or $s.Contains('AJ_PAPER_TP_ALLOCATION_TRUTH_V1')){throw 'Allocation truth patch already installed. No files changed.'}

$destructAnchor="  trailingAvailable = false,`n  onTrailingChange,`n  onClose"
if(!$p.Contains($destructAnchor)){throw 'ChartSettingsPanel props destructuring anchor not found. No files changed.'}
if(!$p.Contains('const [targetWeights, setTargetWeights] = useState({ tp1: 2, tp2: 1, tp3: 1 });')){throw 'Local-only targetWeights state not found. No files changed.'}
$blockPattern='(?s)        <div data-aj-patch="AJ_CHART_SETTINGS_WEIGHT_UI_V1".*?</div>\s*(?=<div data-aj-patch="AJ_CHART_RISK_DRAG_TRAILING_V1")'
if([regex]::Matches($p,$blockPattern).Count -ne 1){throw 'Target allocation UI block anchor not found uniquely. No files changed.'}
$hitPattern='risk\.hitTargets=\[\.\.\.hitTargets,reached\.n\];'
if([regex]::Matches($s,$hitPattern).Count -ne 2){throw 'Expected exactly two Paper target-completion update sites. No files changed.'}
if(!$d.Contains('function defaultPaperTargetLots(quantity, lotSize)')){throw 'Paper default lot allocation function not found. No files changed.'}
if(!$s.Contains('const exitQuantity=stopHit?exiting:Math.min(exiting,targetLots*lotSize);')){throw 'Paper partial-exit quantity calculation not found. No files changed.'}

# Add the actual allocation props to ChartSettingsPanel's existing destructuring.
$destructNew=@'
  trailingAvailable = false,
  onTrailingChange,
  targetLotCount = 0,
  targetLotAllocation = { tp1: 0, tp2: 0, tp3: 0 },
  onTargetLotAllocationChange,
  onSaveTargetLotAllocation,
  targetLotAllocationLocked = false,
  completedTargetNumbers = [],
  onClose
'@
$p=$p.Replace($destructAnchor,$destructNew)
$p=$p.Replace('  const [targetWeights, setTargetWeights] = useState({ tp1: 2, tp2: 1, tp3: 1 });' + "`n",'')
$p=$p.Replace('  const currentBackgroundColor = backgroundColor ?? resetBackgroundColor;' + "`n",'  const currentBackgroundColor = backgroundColor ?? resetBackgroundColor;' + "`n" + '  const allocationTotal = targetLotAllocation.tp1 + targetLotAllocation.tp2 + targetLotAllocation.tp3;' + "`n" + '  const completedTargets = new Set(completedTargetNumbers);' + "`n" + '  const allocationValid = targetLotCount > 0 && allocationTotal === targetLotCount && [1,2,3].every((n) => completedTargets.has(n) ? targetLotAllocation[`tp${n}` as "tp1"|"tp2"|"tp3"] === 0 : true);' + "`n")

$newBlock=@'
        <div data-aj-patch="AJ_PAPER_TP_ALLOCATION_TRUTH_V1" style={{ padding: "8px 0", borderBottom: "1px solid var(--border-secondary)" }}>
          <div style={{ fontSize: 12, fontWeight: 600, color: "var(--text-primary)", marginBottom: 3 }}>Actual TP lot allocation</div>
          <div style={{ fontSize: 10, color: "var(--text-muted)", marginBottom: 7 }}>
            {targetLotCount > 0 ? `Allocate all ${targetLotCount} remaining lot(s). These quantities control Paper partial exits.` : "Open a Paper position to configure actual target lot quantities."}
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: 8 }}>
            {(["tp1", "tp2", "tp3"] as const).map((key, index) => {
              const completed = completedTargets.has(index + 1);
              return (
                <label key={key} htmlFor={`aj-${key}-weight`} style={{ display: "flex", flexDirection: "column", gap: 4, minWidth: 0, fontSize: 11, color: "var(--text-primary)", fontWeight: 600 }}>
                  {key.toUpperCase()}
                  <input id={`aj-${key}-weight`} type="number" min={0} step={1} disabled={targetLotCount <= 0 || targetLotAllocationLocked || completed} value={targetLotAllocation[key]} onChange={(event) => onTargetLotAllocationChange?.(key, Math.max(0, Math.trunc(Number(event.target.value) || 0)))} style={{ boxSizing: "border-box", width: "100%", minWidth: 0, padding: "7px 9px", border: "1px solid var(--border-primary)", borderRadius: 18, background: "var(--bg-panel)", color: "var(--text-primary)", fontSize: 12, opacity: targetLotCount <= 0 || targetLotAllocationLocked || completed ? 0.55 : 1 }} />
                </label>
              );
            })}
          </div>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, marginTop: 8 }}>
            <span style={{ fontSize: 11, color: "var(--text-primary)", fontWeight: 600 }}>Allocated / remaining</span>
            <span style={{ fontSize: 15, color: allocationValid ? "#16a34a" : "#f59e0b", fontWeight: 700, fontVariantNumeric: "tabular-nums" }}>{targetLotAllocation.tp1} : {targetLotAllocation.tp2} : {targetLotAllocation.tp3} <span style={{ fontSize: 10, color: "var(--text-muted)" }}>({allocationTotal}/{targetLotCount})</span></span>
          </div>
          <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 8 }}>
            <button type="button" disabled={!allocationValid || targetLotAllocationLocked || !onSaveTargetLotAllocation} onClick={() => onSaveTargetLotAllocation?.()} style={{ border: "1px solid var(--border-primary)", borderRadius: 5, padding: "6px 12px", background: allocationValid ? "#14532d" : "var(--bg-panel)", color: allocationValid ? "#bbf7d0" : "var(--text-muted)", opacity: allocationValid && !targetLotAllocationLocked ? 1 : 0.55, cursor: allocationValid && !targetLotAllocationLocked ? "pointer" : "not-allowed", fontSize: 11, fontWeight: 700 }}>Save TP allocation</button>
          </div>
        </div>
'@
$p=[regex]::Replace($p,$blockPattern,[System.Text.RegularExpressions.MatchEvaluator]{param($m)$newBlock},1)
if(!$p.Contains('AJ_PAPER_TP_ALLOCATION_TRUTH_V1')){throw 'Panel allocation UI replacement did not install. No files changed.'}
if(!$p.Contains('onSaveTargetLotAllocation?.()')){throw 'Panel Save callback not wired. No files changed.'}

# A completed target must release its assigned lots from the remaining allocation.
$s=[regex]::Replace($s,$hitPattern,[System.Text.RegularExpressions.MatchEvaluator]{ param($m) 'risk.hitTargets=[...hitTargets,reached.n];risk[`tp${reached.n}Lots`]=0;' },2)
if(([regex]::Matches($s,'risk\.hitTargets=\[\.\.\.hitTargets,reached\.n\];risk\[`tp\$\{reached\.n\}Lots`\]=0;')).Count -ne 2){throw 'Completed-target lot reset did not install at both code paths. No files changed.'}

$stamp=Get-Date -Format 'yyyyMMdd-HHmmss'
$backup=Join-Path $root ".patch-backups\AJ-Paper-TP-Allocation-Truth-$stamp"
if($PSCmdlet.ShouldProcess($backup,'Back up and patch TP allocation UI and Paper completion bookkeeping')){
 New-Item -ItemType Directory -Path $backup -Force|Out-Null
 Copy-Item $panel $backup; Copy-Item $service $backup
 Set-Content (Join-Path $backup 'backup-manifest.txt') @("Created=$stamp","Panel=$panel","Service=$service","Store=$store (inspected; unchanged)")
 [IO.File]::WriteAllText($panel,($p -replace "`n","`r`n"),[Text.UTF8Encoding]::new($false))
 [IO.File]::WriteAllText($service,($s -replace "`n","`r`n"),[Text.UTF8Encoding]::new($false))
 Write-Host "PATCH APPLIED. Backup: $backup" -ForegroundColor Green
}
