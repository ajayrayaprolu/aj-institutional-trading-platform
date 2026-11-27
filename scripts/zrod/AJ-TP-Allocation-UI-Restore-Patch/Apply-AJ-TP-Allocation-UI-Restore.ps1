[CmdletBinding(SupportsShouldProcess=$true, ConfirmImpact='High')]
param()
$ErrorActionPreference='Stop'
$root=(Get-Location).Path
$file=Join-Path $root 'src\components\ChartSettingsPanel.tsx'
if(!(Test-Path $file)){throw 'ChartSettingsPanel.tsx not found. Run from C:\AI-Institutional.'}
$original=[IO.File]::ReadAllText($file)
$src=$original -replace "`r`n","`n"
if($src.Contains('AJ_TP_ALLOCATION_UI_RESTORE_V1')){throw 'UI restore patch already installed. No files changed.'}
$uiPattern='(?s)<div data-aj-patch="AJ_PAPER_TP_ALLOCATION_TRUTH_V1".*?(?=<div data-aj-patch="AJ_CHART_RISK_DRAG_TRAILING_V1")'
if([regex]::Matches($src,$uiPattern).Count -ne 1){throw 'Current actual-allocation UI block not found uniquely. No files changed.'}
$destructPattern='(?s)  trailingAvailable = false,\s*  onTrailingChange,\s*  targetLotCount = 0,.*?  completedTargetNumbers = \[\],\s*  onClose'
if([regex]::Matches($src,$destructPattern).Count -ne 1){throw 'Current allocation props destructuring not found uniquely. No files changed.'}
$import='import type { CandleColors } from "../types/ChartConfig";'
if(!$src.Contains($import)){throw 'CandleColors import anchor not found. No files changed.'}
$stateAnchor='  const currentBackgroundColor = backgroundColor ?? resetBackgroundColor;'
if(!$src.Contains($stateAnchor)){throw 'Chart settings state insertion anchor not found. No files changed.'}

$src=$src.Replace($import,'import { useState } from "react";' + "`n" + $import)
$src=[regex]::Replace($src,$destructPattern,@'
  trailingAvailable = false,
  onTrailingChange,
  onClose
'@.TrimEnd(),1)

$state=@'
  // AJ_TP_ALLOCATION_UI_RESTORE_V1
  const [targetWeights, setTargetWeights] = useState(() => {
    try {
      const raw = window.localStorage.getItem("aj-paper-tp-allocation-weights");
      const parsed = raw ? JSON.parse(raw) : null;
      return {
        tp1: Number.isInteger(parsed?.tp1) && parsed.tp1 >= 0 ? parsed.tp1 : 2,
        tp2: Number.isInteger(parsed?.tp2) && parsed.tp2 >= 0 ? parsed.tp2 : 1,
        tp3: Number.isInteger(parsed?.tp3) && parsed.tp3 >= 0 ? parsed.tp3 : 1
      };
    } catch {
      return { tp1: 2, tp2: 1, tp3: 1 };
    }
  });
  const [weightsSaved, setWeightsSaved] = useState(false);
  const saveTargetWeights = () => {
    try {
      window.localStorage.setItem("aj-paper-tp-allocation-weights", JSON.stringify(targetWeights));
      setWeightsSaved(true);
    } catch {
      setWeightsSaved(false);
    }
  };
'@
$src=$src.Replace($stateAnchor,$stateAnchor + "`n" + $state)
$newUi=@'
<div data-aj-patch="AJ_TP_ALLOCATION_UI_RESTORE_V1" style={{ padding: "8px 0", borderBottom: "1px solid var(--border-secondary)" }}>
          <div style={{ fontSize: 12, fontWeight: 600, color: "var(--text-primary)", marginBottom: 3 }}>Target allocation preferences</div>
          <div style={{ fontSize: 10, color: "var(--text-muted)", marginBottom: 7 }}>Default 2:1:1. Adjust the relative lot weights; actual integer lot quantities are calculated for each position.</div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: 8 }}>
            {(["tp1", "tp2", "tp3"] as const).map((key) => (
              <label key={key} htmlFor={`aj-${key}-weight`} style={{ display: "flex", flexDirection: "column", gap: 4, minWidth: 0, fontSize: 11, color: "var(--text-primary)", fontWeight: 600 }}>
                {key.toUpperCase()}
                <input id={`aj-${key}-weight`} type="number" min={0} step={1} value={targetWeights[key]} onChange={(event) => { setTargetWeights((current) => ({ ...current, [key]: Math.max(0, Math.trunc(Number(event.target.value) || 0)) })); setWeightsSaved(false); }} style={{ boxSizing: "border-box", width: "100%", minWidth: 0, padding: "7px 9px", border: "1px solid var(--border-primary)", borderRadius: 18, background: "var(--bg-panel)", color: "var(--text-primary)", fontSize: 12 }} />
              </label>
            ))}
          </div>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, marginTop: 8 }}>
            <span style={{ fontSize: 11, color: "var(--text-primary)", fontWeight: 600 }}>Allocation ratio</span>
            <span style={{ fontSize: 16, color: "#008037", fontWeight: 700, fontVariantNumeric: "tabular-nums" }}>{targetWeights.tp1} : {targetWeights.tp2} : {targetWeights.tp3}</span>
          </div>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "flex-end", gap: 8, marginTop: 8 }}>
            {weightsSaved && <span style={{ fontSize: 10, color: "#16a34a", fontWeight: 600 }}>Saved</span>}
            <button type="button" onClick={saveTargetWeights} disabled={targetWeights.tp1 + targetWeights.tp2 + targetWeights.tp3 <= 0} style={{ border: "1px solid var(--border-primary)", borderRadius: 5, padding: "6px 12px", background: "#14532d", color: "#bbf7d0", cursor: "pointer", fontSize: 11, fontWeight: 700 }}>Save preferences</button>
          </div>
        </div>

'@
$src=[regex]::Replace($src,$uiPattern,[System.Text.RegularExpressions.MatchEvaluator]{param($m)$newUi},1)
if(!$src.Contains('AJ_TP_ALLOCATION_UI_RESTORE_V1') -or !$src.Contains('aj-paper-tp-allocation-weights')){throw 'UI replacement validation failed. No files changed.'}
$stamp=Get-Date -Format 'yyyyMMdd-HHmmss'
$backup=Join-Path $root ".patch-backups\AJ-TP-Allocation-UI-Restore-$stamp"
if($PSCmdlet.ShouldProcess($file,'Back up and restore editable 2:1:1 allocation preferences UI')){
 New-Item -ItemType Directory -Path $backup -Force|Out-Null
 Copy-Item $file (Join-Path $backup 'ChartSettingsPanel.tsx')
 Set-Content (Join-Path $backup 'backup-manifest.txt') @("Created=$stamp","File=$file","Scope=ChartSettingsPanel.tsx only")
 [IO.File]::WriteAllText($file,($src -replace "`n","`r`n"),[Text.UTF8Encoding]::new($false))
 Write-Host "UI PATCH APPLIED. Backup: $backup" -ForegroundColor Green
}
