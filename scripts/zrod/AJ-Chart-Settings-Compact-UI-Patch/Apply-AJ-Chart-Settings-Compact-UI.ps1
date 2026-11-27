param([switch]$WhatIf)
$ErrorActionPreference = "Stop"
$root = "C:\AI-Institutional"
if ([IO.Path]::GetFullPath((Get-Location).Path) -ne [IO.Path]::GetFullPath($root)) {
  throw "Run this script from C:\AI-Institutional. No files were changed."
}
$target = Join-Path $root "src\components\ChartSettingsPanel.tsx"
if (!(Test-Path -LiteralPath $target)) { throw "Missing $target" }

$original = [IO.File]::ReadAllText($target)
$nl = if ($original.Contains("`r`n")) { "`r`n" } else { "`n" }
$working = $original -replace "`r`n", "`n"

$importOld = 'import type { CandleColors } from "../types/ChartConfig";'
if (([regex]::Matches($working,[regex]::Escape($importOld))).Count -ne 1) {
  throw "Expected exactly one ChartConfig import. No files changed."
}
if ($working -notmatch 'import\s+\{\s*useState\s*\}\s+from\s+"react";') {
  $working = $working.Replace($importOld, 'import { useState } from "react";' + "`n" + $importOld)
}

$widthOld = "        width: 260,"
if (([regex]::Matches($working,[regex]::Escape($widthOld))).Count -ne 1) {
  throw "Expected exactly one 260px panel width anchor. No files changed."
}
$working = $working.Replace($widthOld, "        width: 320,")

$stateAnchor = "  const current: CandleColors = colors ?? DEFAULT_CANDLE_COLORS;"
if (([regex]::Matches($working,[regex]::Escape($stateAnchor))).Count -ne 1) {
  throw "Expected exactly one component state insertion anchor. No files changed."
}
$stateLine = "  const [targetWeights, setTargetWeights] = useState({ tp1: 2, tp2: 1, tp3: 1 });"
if (!$working.Contains($stateLine)) {
  $working = $working.Replace($stateAnchor, $stateLine + "`n" + $stateAnchor)
}

$startMarker = 'data-aj-patch="AJ_PAPER_TP_ALLOCATION_TRAILING_FIX_V1"'
$endMarker = 'data-aj-patch="AJ_CHART_RISK_DRAG_TRAILING_V1"'
$startAt = $working.IndexOf($startMarker,[StringComparison]::Ordinal)
$endAt = $working.IndexOf($endMarker,[StringComparison]::Ordinal)
if ($startAt -lt 0 -or $endAt -lt 0 -or $endAt -le $startAt) {
  throw "Could not locate the allocation section boundaries. No files changed."
}
if (($working.IndexOf($startMarker,$startAt+1)) -ge 0 -or ($working.IndexOf($endMarker,$endAt+1)) -ge 0) {
  throw "Allocation section boundary markers are not unique. No files changed."
}
$blockStart = $working.LastIndexOf("`n        <div", $startAt)
if ($blockStart -lt 0) { throw "Could not locate allocation block start. No files changed." }
$blockStart += 1
$blockEnd = $working.LastIndexOf("`n        <div", $endAt)
if ($blockEnd -le $blockStart) { throw "Could not locate allocation block end. No files changed." }
$replacement = @'
        <div data-aj-patch="AJ_CHART_SETTINGS_WEIGHT_UI_V1" style={{ padding: "8px 0", borderBottom: "1px solid var(--border-secondary)" }}>
          <div style={{ fontSize: 12, fontWeight: 600, color: "var(--text-primary)", marginBottom: 3 }}>Target allocation preferences</div>
          <div style={{ fontSize: 10, color: "var(--text-muted)", marginBottom: 7 }}>Independent weights - not actual lot quantities.</div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: 8 }}>
            {(["tp1", "tp2", "tp3"] as const).map((key) => (
              <label key={key} htmlFor={`aj-${key}-weight`} style={{ display: "flex", flexDirection: "column", gap: 4, minWidth: 0, fontSize: 11, color: "var(--text-primary)", fontWeight: 600 }}>
                {key.toUpperCase()}
                <input id={`aj-${key}-weight`} type="number" min={0} step={1} value={targetWeights[key]} onChange={(event) => setTargetWeights((current) => ({ ...current, [key]: Math.max(0, Math.trunc(Number(event.target.value) || 0)) }))} style={{ boxSizing: "border-box", width: "100%", minWidth: 0, padding: "7px 9px", border: "1px solid var(--border-primary)", borderRadius: 18, background: "var(--bg-panel)", color: "var(--text-primary)", fontSize: 12 }} />
              </label>
            ))}
          </div>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, marginTop: 8 }}>
            <span style={{ fontSize: 11, color: "var(--text-primary)", fontWeight: 600 }}>Allocation ratio</span>
            <span style={{ fontSize: 16, color: "#008037", fontWeight: 700, fontVariantNumeric: "tabular-nums" }}>{targetWeights.tp1} : {targetWeights.tp2} : {targetWeights.tp3}</span>
          </div>
        </div>
'@
$working = $working.Substring(0,$blockStart) + $replacement + $working.Substring($blockEnd)
$updated = if ($nl -eq "`r`n") { $working.Replace("`n","`r`n") } else { $working }

if ($WhatIf) {
  Write-Host "WHATIF PASS: import, width, state and allocation-section boundaries matched."
  Write-Host "Planned: ChartSettingsPanel.tsx only; panel width 320px; editable 2:1:1 weight controls."
  Write-Host "No files changed."
  exit 0
}

$stamp = Get-Date -Format "yyyyMMdd-HHmmss"
$backupDir = Join-Path $root ".patch-backups\AJ-Chart-Settings-Compact-UI-$stamp"
New-Item -ItemType Directory -Path $backupDir -Force | Out-Null
$backup = Join-Path $backupDir "ChartSettingsPanel.tsx"
[IO.File]::WriteAllText($backup,$original,[Text.UTF8Encoding]::new($false))
try {
  [IO.File]::WriteAllText($target,$updated,[Text.UTF8Encoding]::new($false))
  $check = [IO.File]::ReadAllText($target)
  if (!$check.Contains("AJ_CHART_SETTINGS_WEIGHT_UI_V1") -or !$check.Contains("width: 320,") -or !$check.Contains("repeat(3, minmax(0, 1fr))")) {
    throw "Post-write verification failed."
  }
  Write-Host "PATCH APPLIED: $target"
  Write-Host "BACKUP: $backup"
  Write-Host "NOTE: this is UI-only; weights are component-local and not yet persisted or connected to Paper backend."
} catch {
  [IO.File]::WriteAllText($target,$original,[Text.UTF8Encoding]::new($false))
  throw "Patch failed; original file restored. $($_.Exception.Message)"
}
