[CmdletBinding()]
param(
    [string]$Root = (Get-Location).Path
)

$ErrorActionPreference = "Stop"
$files = @(
    (Join-Path $Root "src\charts\ChartEngine.tsx"),
    (Join-Path $Root "src\components\ChartSettingsPanel.tsx")
)
$patchDir = Join-Path $Root "scripts\AJ-Chart-Risk-Drag-Trailing-Patch"
$backupDir = Join-Path $Root ".patch-backups\AJ-Chart-Risk-Drag-Trailing-Patch"
$stateFile = Join-Path $patchDir "last-backup.json"
$marker = "AJ_CHART_RISK_DRAG_TRAILING_V1"

foreach ($file in $files) {
    if (-not (Test-Path -LiteralPath $file)) { throw "Required source file not found: $file" }
}

$enginePath = $files[0]
$settingsPath = $files[1]
$engine = [System.IO.File]::ReadAllText($enginePath)
$settings = [System.IO.File]::ReadAllText($settingsPath)

if ($engine.Contains($marker) -or $settings.Contains($marker)) {
    throw "Patch marker already exists. Run Verify; do not apply twice."
}

# Exact, unique source anchors are required. No broad or fuzzy replacements.
$oldTrailingFunction = @'
    const togglePaperTrailing = () => {
        const entry = Number(executionPosition?.averagePrice);
        const stop = Number(executionPosition?.stopLoss);
        if (!executionPosition || !Number.isFinite(entry) || !Number.isFinite(stop) || entry <= 0 || stop <= 0) return;
        const active = Number(executionPosition.trailingDistance) > 0;
        void savePaperRisk({ trailingDistance: active ? null : Math.abs(entry - stop) });
    };
'@

$newTrailingFunction = @'
// AJ_CHART_RISK_DRAG_TRAILING_V1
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

if ([regex]::Matches($engine, [regex]::Escape($oldTrailingFunction)).Count -ne 1) {
    throw "Expected trailing-toggle function anchor was not found exactly once. No files changed."
}
$engineUpdated = $engine.Replace($oldTrailingFunction, $newTrailingFunction)

$oldPillPosition = 'return <div key={level.key} style={{ position: "absolute", top: paperEntryY, right: 54 + level.lane * 82,'
$newPillPosition = 'return <div key={level.key} style={{ position: "absolute", top: level.y, right: 54 + level.lane * 82,'
if ([regex]::Matches($engineUpdated, [regex]::Escape($oldPillPosition)).Count -ne 1) {
    throw "Expected TP/SL pill positioning anchor was not found exactly once. No files changed."
}
$engineUpdated = $engineUpdated.Replace($oldPillPosition, $newPillPosition)

$oldTrailingButton = @'
                        {Number(executionPosition.stopLoss) > 0 && executionPosition?.mode === "paper" && (
                            <button type="button" onPointerDown={(event) => event.stopPropagation()} onClick={(event) => { event.stopPropagation(); togglePaperTrailing(); }}
                                title="Trail the stop behind favorable price movement using the current entry-to-stop distance"
                                style={{ pointerEvents: "auto", padding: "3px 6px", borderRadius: 4, border: "1px solid var(--border-primary)", background: Number(executionPosition.trailingDistance) > 0 ? "#14532d" : "var(--bg-panel)", color: Number(executionPosition.trailingDistance) > 0 ? "#86efac" : "var(--text-primary)", fontSize: 9, fontWeight: 700, cursor: "pointer" }}>
                                {Number(executionPosition.trailingDistance) > 0 ? "Trailing ON" : "Enable trailing"}
                            </button>
                        )}
'@
if ([regex]::Matches($engineUpdated, [regex]::Escape($oldTrailingButton)).Count -ne 1) {
    throw "Existing chart-overlay trailing button anchor was not found exactly once. No files changed."
}
$engineUpdated = $engineUpdated.Replace($oldTrailingButton, "")

$oldSettingsProps = @'
                        slExecutionMode={slExecutionMode}
                        onSlExecutionModeChange={setSlExecutionMode}
                        onClose={() => setShowChartSettings(false)}
'@
$newSettingsProps = @'
                        slExecutionMode={slExecutionMode}
                        onSlExecutionModeChange={setSlExecutionMode}
                        trailingEnabled={Number(executionPosition?.trailingDistance) > 0}
                        trailingAvailable={executionPosition?.mode === "paper" && Number(executionPosition?.stopLoss) > 0}
                        onTrailingChange={setPaperTrailing}
                        onClose={() => setShowChartSettings(false)}
'@
if ([regex]::Matches($engineUpdated, [regex]::Escape($oldSettingsProps)).Count -ne 1) {
    throw "ChartSettingsPanel prop insertion anchor was not found exactly once. No files changed."
}
$engineUpdated = $engineUpdated.Replace($oldSettingsProps, $newSettingsProps)

# Add settings props and a settings row without changing Target Confirmation or SL mode behavior.
$oldProps = @'
  slExecutionMode?: "positional" | "mental";
  onSlExecutionModeChange?: (mode: "positional" | "mental") => void;
  onClose: () => void;
'@
$newProps = @'
  slExecutionMode?: "positional" | "mental";
  onSlExecutionModeChange?: (mode: "positional" | "mental") => void;
  trailingEnabled?: boolean;
  trailingAvailable?: boolean;
  onTrailingChange?: (enabled: boolean) => void;
  onClose: () => void;
'@
if ([regex]::Matches($settings, [regex]::Escape($oldProps)).Count -ne 1) {
    throw "ChartSettingsPanel Props anchor was not found exactly once. No files changed."
}
$settingsUpdated = $settings.Replace($oldProps, $newProps)

# Destructure new props. Verify exact destructuring anchor from this source version.
$oldDestructure = @'
  slExecutionMode = "positional",
  onSlExecutionModeChange,
  onClose
'@
$newDestructure = @'
  slExecutionMode = "positional",
  onSlExecutionModeChange,
  trailingEnabled = false,
  trailingAvailable = false,
  onTrailingChange,
  onClose
'@
if ([regex]::Matches($settingsUpdated, [regex]::Escape($oldDestructure)).Count -ne 1) {
    throw "ChartSettingsPanel destructuring anchor was not found exactly once. No files changed."
}
$settingsUpdated = $settingsUpdated.Replace($oldDestructure, $newDestructure)

$settingsRow = @'
        <div data-aj-patch="AJ_CHART_RISK_DRAG_TRAILING_V1" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, padding: "8px 0", borderBottom: "1px solid var(--border-secondary)" }}>
          <div><div style={{ fontSize: 12, fontWeight: 600, color: "var(--text-primary)" }}>Trailing SL</div><div style={{ fontSize: 10, color: "var(--text-muted)" }}>Trail the armed stop using the current entry-to-stop distance</div></div>
          <button type="button" disabled={!trailingAvailable} aria-pressed={trailingEnabled} onClick={() => onTrailingChange?.(!trailingEnabled)} title={trailingAvailable ? "Enable or disable trailing stop for this paper position" : "Available for an open paper position with a stop-loss price"} style={{ border: "1px solid var(--border-primary)", borderRadius: 4, padding: "4px 9px", background: trailingEnabled ? "#14532d" : "var(--bg-panel)", color: trailingEnabled ? "#bbf7d0" : "var(--text-primary)", opacity: trailingAvailable ? 1 : 0.5, cursor: trailingAvailable ? "pointer" : "not-allowed", fontSize: 11, fontWeight: 700 }}>{trailingEnabled ? "ON" : "OFF"}</button>
        </div>
'@

$settingsAnchor = '        <div style={{ fontSize: 10, fontWeight: 700, color: "var(--text-muted)", textTransform: "uppercase", letterSpacing: "0.05em", padding: "6px 0 2px" }}>Execution Protection</div>'
if ([regex]::Matches($settingsUpdated, [regex]::Escape($settingsAnchor)).Count -ne 1) {
    throw "Execution Protection section anchor was not found exactly once. No files changed."
}
$settingsUpdated = $settingsUpdated.Replace($settingsAnchor, $settingsAnchor + "`r`n" + $settingsRow.TrimEnd())

# Pre-write assertions.
if (-not $engineUpdated.Contains('top: level.y, right: 54 + level.lane * 82')) {
    throw "Pre-write pill coordinate validation failed."
}
if (-not $engineUpdated.Contains('onTrailingChange={setPaperTrailing}')) {
    throw "Pre-write trailing settings wiring validation failed."
}
if ($engineUpdated.Contains('togglePaperTrailing()')) {
    throw "Old chart-overlay trailing toggle reference remains."
}
if (-not $settingsUpdated.Contains('data-aj-patch="AJ_CHART_RISK_DRAG_TRAILING_V1"')) {
    throw "Pre-write settings row validation failed."
}

New-Item -ItemType Directory -Path $backupDir -Force | Out-Null
New-Item -ItemType Directory -Path $patchDir -Force | Out-Null
$stamp = Get-Date -Format "yyyyMMdd-HHmmss-fff"
$backupEngine = Join-Path $backupDir "ChartEngine.tsx.$stamp.bak"
$backupSettings = Join-Path $backupDir "ChartSettingsPanel.tsx.$stamp.bak"

[System.IO.File]::Copy($enginePath, $backupEngine, $false)
[System.IO.File]::Copy($settingsPath, $backupSettings, $false)

try {
    [System.IO.File]::WriteAllText($enginePath, $engineUpdated, [System.Text.UTF8Encoding]::new($false))
    [System.IO.File]::WriteAllText($settingsPath, $settingsUpdated, [System.Text.UTF8Encoding]::new($false))

    $state = [ordered]@{
        version = 1
        engine = $backupEngine
        settings = $backupSettings
        appliedAt = (Get-Date).ToString("o")
    } | ConvertTo-Json
    [System.IO.File]::WriteAllText($stateFile, $state, [System.Text.UTF8Encoding]::new($false))

    $checkEngine = [System.IO.File]::ReadAllText($enginePath)
    $checkSettings = [System.IO.File]::ReadAllText($settingsPath)
    if (-not $checkEngine.Contains('top: level.y, right: 54 + level.lane * 82')) { throw "Post-write TP/SL position check failed." }
    if (-not $checkEngine.Contains('onTrailingChange={setPaperTrailing}')) { throw "Post-write trailing wiring check failed." }
    if (-not $checkSettings.Contains('data-aj-patch="AJ_CHART_RISK_DRAG_TRAILING_V1"')) { throw "Post-write settings row check failed." }

    Write-Host "[PASS] TP/SL pill container now follows its own price coordinate." -ForegroundColor Green
    Write-Host "[PASS] Trailing SL toggle moved into Chart Settings." -ForegroundColor Green
    Write-Host "[PASS] Existing Target Confirmation and Positional/Mental selector source retained." -ForegroundColor Green
    Write-Host "[BACKUP] $backupEngine" -ForegroundColor Cyan
    Write-Host "[BACKUP] $backupSettings" -ForegroundColor Cyan
    Write-Host "[NEXT] Run Verify, then npm run build." -ForegroundColor Yellow
}
catch {
    [System.IO.File]::Copy($backupEngine, $enginePath, $true)
    [System.IO.File]::Copy($backupSettings, $settingsPath, $true)
    Write-Host "[ROLLBACK] Both source files restored after verification failure." -ForegroundColor Yellow
    throw
}
