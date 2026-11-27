#requires -Version 5.1
<#
AJ Institutional Dashboard - Global Chart Setting Surgical Patch
Target project: C:\AI-Institutional (prompted at runtime)
Behavior:
  - Adds per-chart dashboard visibility, default ON.
  - Persists setting in existing ChartConfig/workspace chart objects.
  - Adds ON/OFF control to existing Chart Settings panel.
  - Removes AJ-indicator-flag gating from dashboard runtimePanel selection.
  - Keeps dashboard hidden when no compatible runtimePanel is supplied.
  - Runs verification and npm run build.
  - Automatically rolls back all changed files if any step fails.
#>

[CmdletBinding()]
param(
    [string]$ProjectRoot = "C:\AI-Institutional",
    [switch]$SkipBuild
)

$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"

function Write-Step([string]$Message) {
    Write-Host "`n=== $Message ===" -ForegroundColor Cyan
}
function Assert-Contains([string]$Content, [string]$Needle, [string]$Label) {
    if (-not $Content.Contains($Needle)) {
        throw "Precondition failed: could not find expected source anchor [$Label]. No patch applied."
    }
}
function Replace-ExactlyOnce([string]$Content, [string]$Old, [string]$New, [string]$Label) {
    $count = ([regex]::Matches($Content, [regex]::Escape($Old))).Count
    if ($count -ne 1) {
        throw "Expected exactly one occurrence for [$Label], found $count. No patch applied."
    }
    return $Content.Replace($Old, $New)
}
function Read-Source([string]$RelativePath) {
    $path = Join-Path $ProjectRoot $RelativePath
    if (-not (Test-Path -LiteralPath $path -PathType Leaf)) {
        throw "Required file missing: $path"
    }
    return [System.IO.File]::ReadAllText($path)
}
function Write-Source([string]$RelativePath, [string]$Content) {
    $path = Join-Path $ProjectRoot $RelativePath
    $encoding = New-Object System.Text.UTF8Encoding($false)
    [System.IO.File]::WriteAllText($path, $Content, $encoding)
}
function Rollback-Patch {
    Write-Step "ROLLBACK"
    foreach ($relative in $script:ChangedFiles) {
        $backup = Join-Path $script:BackupRoot $relative
        $target = Join-Path $ProjectRoot $relative
        if (Test-Path -LiteralPath $backup -PathType Leaf) {
            Copy-Item -LiteralPath $backup -Destination $target -Force
            Write-Host "RESTORED $relative" -ForegroundColor Yellow
        }
    }
    Write-Host "Rollback completed. Original source files restored." -ForegroundColor Yellow
}

$ProjectRoot = [System.IO.Path]::GetFullPath($ProjectRoot)
if (-not (Test-Path -LiteralPath (Join-Path $ProjectRoot "package.json"))) {
    throw "Project root is invalid: package.json not found at $ProjectRoot"
}
if (-not (Test-Path -LiteralPath (Join-Path $ProjectRoot "src"))) {
    throw "Project root is invalid: src directory not found at $ProjectRoot"
}

$script:ChangedFiles = @(
    "src\types\ChartConfig.ts",
    "src\components\ChartSettingsPanel.tsx",
    "src\charts\ChartEngine.tsx",
    "src\components\ChartWindow.tsx",
    "src\layouts\Workspace8.tsx"
)
$stamp = Get-Date -Format "yyyyMMdd_HHmmss"
$script:BackupRoot = Join-Path $ProjectRoot ("_AJ_DASHBOARD_GLOBAL_BACKUP_" + $stamp)
New-Item -ItemType Directory -Path $script:BackupRoot -Force | Out-Null

Write-Step "PRE-FLIGHT"
Write-Host "Project: $ProjectRoot"
Write-Host "Backup : $script:BackupRoot"
foreach ($relative in $script:ChangedFiles) {
    $source = Join-Path $ProjectRoot $relative
    if (-not (Test-Path -LiteralPath $source -PathType Leaf)) {
        throw "Required file missing: $source"
    }
    $destination = Join-Path $script:BackupRoot $relative
    New-Item -ItemType Directory -Path (Split-Path -Parent $destination) -Force | Out-Null
    Copy-Item -LiteralPath $source -Destination $destination -Force
}
Write-Host "PASS: all five target files backed up."

try {
    $config = Read-Source "src\types\ChartConfig.ts"
    $settings = Read-Source "src\components\ChartSettingsPanel.tsx"
    $engine = Read-Source "src\charts\ChartEngine.tsx"
    $window = Read-Source "src\components\ChartWindow.tsx"
    $workspace = Read-Source "src\layouts\Workspace8.tsx"

    # 1) ChartConfig: optional field preserves compatibility with older saved workspaces.
    $configOld = "  instrumentType?: string;`r`n}"
    if (-not $config.Contains($configOld)) {
        $configOld = "  instrumentType?: string;`n}"
    }
    Assert-Contains $config $configOld "ChartConfig.instrumentType"
    $configNew = "  instrumentType?: string;`r`n  /** Per-chart AJ Institutional Dashboard visibility; omitted legacy values default to ON. */`r`n  institutionalDashboardEnabled?: boolean;`r`n}"
    if ($configOld.Contains("`n") -and -not $configOld.Contains("`r`n")) {
        $configNew = $configNew.Replace("`r`n", "`n")
    }
    $config = Replace-ExactlyOnce $config $configOld $configNew "ChartConfig dashboard property"

    # 2) ChartSettingsPanel: extend Props and destructuring.
    $propsOld = "  completedTargetNumbers?: number[];`r`n  onClose: () => void;"
    if (-not $settings.Contains($propsOld)) {
        $propsOld = "  completedTargetNumbers?: number[];`n  onClose: () => void;"
    }
    Assert-Contains $settings $propsOld "ChartSettingsPanel Props"
    $propsNew = "  completedTargetNumbers?: number[];`r`n  institutionalDashboardEnabled?: boolean;`r`n  onInstitutionalDashboardChange?: (enabled: boolean) => void;`r`n  onClose: () => void;"
    if ($propsOld.Contains("`n") -and -not $propsOld.Contains("`r`n")) { $propsNew = $propsNew.Replace("`r`n", "`n") }
    $settings = Replace-ExactlyOnce $settings $propsOld $propsNew "ChartSettingsPanel Props fields"

    $destructOld = "  trailingEnabled = false,`r`n  trailingAvailable = false,`r`n  onTrailingChange,`r`n  onClose"
    if (-not $settings.Contains($destructOld)) { $destructOld = "  trailingEnabled = false,`n  trailingAvailable = false,`n  onTrailingChange,`n  onClose" }
    Assert-Contains $settings $destructOld "ChartSettingsPanel destructuring"
    $destructNew = "  trailingEnabled = false,`r`n  trailingAvailable = false,`r`n  onTrailingChange,`r`n  institutionalDashboardEnabled = true,`r`n  onInstitutionalDashboardChange,`r`n  onClose"
    if ($destructOld.Contains("`n") -and -not $destructOld.Contains("`r`n")) { $destructNew = $destructNew.Replace("`r`n", "`n") }
    $settings = Replace-ExactlyOnce $settings $destructOld $destructNew "ChartSettingsPanel destructuring fields"

    $settingsAnchor = '        <div style={{ fontSize: 10, fontWeight: 700, color: "var(--text-muted)", textTransform: "uppercase", letterSpacing: "0.05em", padding: "6px 0 2px" }}>Execution Protection</div>'
    Assert-Contains $settings $settingsAnchor "ChartSettingsPanel Execution Protection heading"
    $dashboardControl = @'
        <div data-aj-patch="AJ_GLOBAL_INSTITUTIONAL_DASHBOARD_TOGGLE_V1" style={{ padding: "9px 0", borderBottom: "1px solid var(--border-secondary)" }}>
          <label style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, cursor: "pointer", color: "var(--text-primary)", fontSize: 12, fontWeight: 600 }}>
            <span>
              AJ Institutional Dashboard
              <span style={{ display: "block", color: "var(--text-muted)", fontSize: 10, fontWeight: 400, marginTop: 3 }}>Show signal, entry, SL, targets and re-entry values below this chart</span>
            </span>
            <input
              type="checkbox"
              checked={institutionalDashboardEnabled}
              onChange={(event) => onInstitutionalDashboardChange?.(event.target.checked)}
              aria-label="AJ Institutional Dashboard"
            />
          </label>
        </div>
'@
    $settings = Replace-ExactlyOnce $settings $settingsAnchor ($dashboardControl + $settingsAnchor) "Insert dashboard toggle"

    # 3) ChartEngine: prop, default, runtime source and conditional render.
    $enginePropAnchor = "    chartTimezone?: string;`r`n"
    if (-not $engine.Contains($enginePropAnchor)) { $enginePropAnchor = "    chartTimezone?: string;`n" }
    Assert-Contains $engine $enginePropAnchor "ChartEngine chartTimezone prop"
    $enginePropNew = $enginePropAnchor + "    institutionalDashboardEnabled?: boolean;`r`n"
    if ($enginePropAnchor.Contains("`n") -and -not $enginePropAnchor.Contains("`r`n")) { $enginePropNew = $enginePropNew.Replace("`r`n", "`n") }
    $engine = Replace-ExactlyOnce $engine $enginePropAnchor $enginePropNew "ChartEngine dashboard prop"

    $engineDestructAnchor = "    chartTimezone,`r`n    onChartTimezoneChange,"
    if (-not $engine.Contains($engineDestructAnchor)) { $engineDestructAnchor = "    chartTimezone,`n    onChartTimezoneChange," }
    Assert-Contains $engine $engineDestructAnchor "ChartEngine prop destructuring"
    $engineDestructNew = $engineDestructAnchor.Replace("    onChartTimezoneChange,", "    onChartTimezoneChange,`r`n    institutionalDashboardEnabled = true,")
    if ($engineDestructAnchor.Contains("`n") -and -not $engineDestructAnchor.Contains("`r`n")) { $engineDestructNew = $engineDestructNew.Replace("`r`n", "`n") }
    $engine = Replace-ExactlyOnce $engine $engineDestructAnchor $engineDestructNew "ChartEngine dashboard prop destructuring"

    $runtimeOld = "    const runtimePanel =`r`n        (indicators.ajindicator || indicators.ajspotsniper)`r`n            ? hostResult?.runtimePanel`r`n            : null;"
    if (-not $engine.Contains($runtimeOld)) {
        $runtimeOld = "    const runtimePanel =`n        (indicators.ajindicator || indicators.ajspotsniper)`n            ? hostResult?.runtimePanel`n            : null;"
    }
    Assert-Contains $engine $runtimeOld "AJ indicator-gated runtimePanel"
    $runtimeNew = "    // Global dashboard data source: any compatible chart signal provider may publish runtimePanel.`r`n    // Visibility is controlled independently by the per-chart Chart Settings toggle.`r`n    const runtimePanel = hostResult?.runtimePanel ?? null;"
    if ($runtimeOld.Contains("`n") -and -not $runtimeOld.Contains("`r`n")) { $runtimeNew = $runtimeNew.Replace("`r`n", "`n") }
    $engine = Replace-ExactlyOnce $engine $runtimeOld $runtimeNew "Decouple runtimePanel from AJ indicator flags"

    $renderOld = "                runtimePanel && ("
    Assert-Contains $engine $renderOld "dashboard render condition"
    $renderNew = "                institutionalDashboardEnabled && runtimePanel && ("
    $engine = Replace-ExactlyOnce $engine $renderOld $renderNew "Apply dashboard visibility toggle"

    # Add toggle props to existing ChartSettingsPanel invocation.
    $panelAnchor = "                        trailingAvailable={executionPosition?.mode === `"paper`" && Number(executionPosition?.stopLoss) > 0}`r`n"
    if (-not $engine.Contains($panelAnchor)) { $panelAnchor = "                        trailingAvailable={executionPosition?.mode === `"paper`" && Number(executionPosition?.stopLoss) > 0}`n" }
    Assert-Contains $engine $panelAnchor "ChartSettingsPanel trailingAvailable prop"
    $panelNew = $panelAnchor + "                        institutionalDashboardEnabled={institutionalDashboardEnabled}`r`n                        onInstitutionalDashboardChange={onInstitutionalDashboardChange}`r`n"
    # callback prop is introduced below as an optional ChartEngine prop.
    if ($panelAnchor.Contains("`n") -and -not $panelAnchor.Contains("`r`n")) { $panelNew = $panelNew.Replace("`r`n", "`n") }

    # ChartEngine needs callback prop as well.
    $engineCallbackAnchor = "    institutionalDashboardEnabled?: boolean;`r`n"
    if (-not $engine.Contains($engineCallbackAnchor)) { $engineCallbackAnchor = "    institutionalDashboardEnabled?: boolean;`n" }
    Assert-Contains $engine $engineCallbackAnchor "ChartEngine dashboard prop"
    $engineCallbackNew = $engineCallbackAnchor + "    onInstitutionalDashboardChange?: (enabled: boolean) => void;`r`n"
    if ($engineCallbackAnchor.Contains("`n") -and -not $engineCallbackAnchor.Contains("`r`n")) { $engineCallbackNew = $engineCallbackNew.Replace("`r`n", "`n") }
    $engine = Replace-ExactlyOnce $engine $engineCallbackAnchor $engineCallbackNew "ChartEngine callback prop"

    $engineDestructAnchor2 = "    institutionalDashboardEnabled = true,`r`n"
    if (-not $engine.Contains($engineDestructAnchor2)) { $engineDestructAnchor2 = "    institutionalDashboardEnabled = true,`n" }
    Assert-Contains $engine $engineDestructAnchor2 "ChartEngine dashboard default destructuring"
    $engineDestructNew2 = $engineDestructAnchor2 + "    onInstitutionalDashboardChange,`r`n"
    if ($engineDestructAnchor2.Contains("`n") -and -not $engineDestructAnchor2.Contains("`r`n")) { $engineDestructNew2 = $engineDestructNew2.Replace("`r`n", "`n") }
    $engine = Replace-ExactlyOnce $engine $engineDestructAnchor2 $engineDestructNew2 "ChartEngine callback destructuring"

    $engine = Replace-ExactlyOnce $engine $panelAnchor $panelNew "Pass dashboard toggle into ChartSettingsPanel"

    # 4) ChartWindow: Props, destructuring, ChartEngine forwarding.
    $windowAnchor = "    onChartTimezoneChange?: (timezone: string) => void;`r`n"
    if (-not $window.Contains($windowAnchor)) { $windowAnchor = "    onChartTimezoneChange?: (timezone: string) => void;`n" }
    Assert-Contains $window $windowAnchor "ChartWindow timezone callback prop"
    $windowNew = $windowAnchor + "    institutionalDashboardEnabled?: boolean;`r`n    onInstitutionalDashboardChange?: (enabled: boolean) => void;`r`n"
    if ($windowAnchor.Contains("`n") -and -not $windowAnchor.Contains("`r`n")) { $windowNew = $windowNew.Replace("`r`n", "`n") }
    $window = Replace-ExactlyOnce $window $windowAnchor $windowNew "ChartWindow dashboard Props"

    $windowDestructAnchor = "    onChartTimezoneChange,`r`n    onIndicatorSnapshot,"
    if (-not $window.Contains($windowDestructAnchor)) { $windowDestructAnchor = "    onChartTimezoneChange,`n    onIndicatorSnapshot," }
    Assert-Contains $window $windowDestructAnchor "ChartWindow destructuring"
    $windowDestructNew = $windowDestructAnchor.Replace("    onIndicatorSnapshot,", "    institutionalDashboardEnabled = true,`r`n    onInstitutionalDashboardChange,`r`n    onIndicatorSnapshot,")
    if ($windowDestructAnchor.Contains("`n") -and -not $windowDestructAnchor.Contains("`r`n")) { $windowDestructNew = $windowDestructNew.Replace("`r`n", "`n") }
    $window = Replace-ExactlyOnce $window $windowDestructAnchor $windowDestructNew "ChartWindow dashboard destructuring"

    $chartEngineCallAnchor = "onChartTimezoneChange={onChartTimezoneChange}"
    Assert-Contains $window $chartEngineCallAnchor "ChartEngine invocation timezone prop"
    $chartEngineCallNew = $chartEngineCallAnchor + "`r`n                                institutionalDashboardEnabled={institutionalDashboardEnabled}`r`n                                onInstitutionalDashboardChange={onInstitutionalDashboardChange}"
    $window = Replace-ExactlyOnce $window $chartEngineCallAnchor $chartEngineCallNew "Forward dashboard props to ChartEngine"

    # 5) Workspace8: chart update handler and pass persisted value/callback.
    $bgAnchor = "  function updateChartBackground(id: number, backgroundColor: string | undefined) {"
    Assert-Contains $workspace $bgAnchor "Workspace8 background updater"
    $dashboardUpdater = @'
  function updateInstitutionalDashboard(id: number, enabled: boolean) {
    setCharts(prev =>
      prev.map(chart =>
        chart.id === id
          ? { ...chart, institutionalDashboardEnabled: enabled }
          : chart
      )
    );
  }

'@
    $workspace = Replace-ExactlyOnce $workspace $bgAnchor ($dashboardUpdater + $bgAnchor) "Insert per-chart dashboard updater"

    $workspaceCallAnchor = '                    onBackgroundReset={() => updateChartBackground(chart.id, undefined)}'
    Assert-Contains $workspace $workspaceCallAnchor "Workspace8 ChartWindow background reset prop"
    $workspaceCallNew = $workspaceCallAnchor + "`r`n                    institutionalDashboardEnabled={chart.institutionalDashboardEnabled !== false}`r`n                    onInstitutionalDashboardChange={enabled => updateInstitutionalDashboard(chart.id, enabled)}"
    $workspace = Replace-ExactlyOnce $workspace $workspaceCallAnchor $workspaceCallNew "Pass per-chart dashboard setting"

    # Write only after all in-memory preconditions and replacements have succeeded.
    Write-Step "APPLY PATCH"
    Write-Source "src\types\ChartConfig.ts" $config
    Write-Source "src\components\ChartSettingsPanel.tsx" $settings
    Write-Source "src\charts\ChartEngine.tsx" $engine
    Write-Source "src\components\ChartWindow.tsx" $window
    Write-Source "src\layouts\Workspace8.tsx" $workspace
    Write-Host "PASS: five source files updated." -ForegroundColor Green

    Write-Step "PATCH VERIFICATION"
    $checks = @(
        @{ File="src\types\ChartConfig.ts"; Text="institutionalDashboardEnabled?: boolean"; Name="ChartConfig property" },
        @{ File="src\components\ChartSettingsPanel.tsx"; Text="AJ_GLOBAL_INSTITUTIONAL_DASHBOARD_TOGGLE_V1"; Name="Settings toggle UI" },
        @{ File="src\charts\ChartEngine.tsx"; Text="const runtimePanel = hostResult?.runtimePanel ?? null;"; Name="Provider-independent runtime panel" },
        @{ File="src\charts\ChartEngine.tsx"; Text="institutionalDashboardEnabled && runtimePanel && ("; Name="Dashboard visibility gate" },
        @{ File="src\components\ChartWindow.tsx"; Text="onInstitutionalDashboardChange={onInstitutionalDashboardChange}"; Name="ChartWindow forwarding" },
        @{ File="src\layouts\Workspace8.tsx"; Text="updateInstitutionalDashboard"; Name="Per-chart persistence updater" }
    )
    foreach ($check in $checks) {
        $content = Read-Source $check.File
        if (-not $content.Contains($check.Text)) { throw "Verification failed: $($check.Name)" }
        Write-Host "PASS: $($check.Name)" -ForegroundColor Green
    }
    $engineVerify = Read-Source "src\charts\ChartEngine.tsx"
    if ($engineVerify.Contains("(indicators.ajindicator || indicators.ajspotsniper)") -and $engineVerify.Contains("const runtimePanel =")) {
        throw "Verification failed: old AJ-only runtimePanel gate still appears."
    }
    Write-Host "PASS: AJ-only dashboard visibility dependency removed." -ForegroundColor Green

    if (-not $SkipBuild) {
        Write-Step "NPM RUN BUILD"
        Push-Location $ProjectRoot
        try {
            & npm run build
            $buildExit = $LASTEXITCODE
        }
        finally {
            Pop-Location
        }
        if ($buildExit -ne 0) {
            throw "npm run build failed with exit code $buildExit. Automatic rollback will run."
        }
        Write-Host "PASS: npm run build completed successfully." -ForegroundColor Green
    }
    else {
        Write-Host "BUILD SKIPPED by request." -ForegroundColor Yellow
    }

    Write-Step "FINAL STATUS"
    Write-Host "PATCH APPLIED AND VERIFIED." -ForegroundColor Green
    Write-Host "Backup retained at: $script:BackupRoot"
    Write-Host "Dashboard defaults ON for all charts unless explicitly set false."
    Write-Host "Dashboard is rendered only when a compatible runtimePanel exists."
}
catch {
    Write-Host "`nERROR: $($_.Exception.Message)" -ForegroundColor Red
    Rollback-Patch
    Write-Host "PATCH FAILED AND WAS ROLLED BACK." -ForegroundColor Red
    exit 1
}
