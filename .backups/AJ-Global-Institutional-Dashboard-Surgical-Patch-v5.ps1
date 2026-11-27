#requires -Version 5.1
[CmdletBinding()]
param(
    [string]$ProjectRoot = "C:\AI-Institutional",
    [switch]$SkipBuild
)
$ErrorActionPreference = "Stop"
function Read-Text($rel) { [IO.File]::ReadAllText((Join-Path $ProjectRoot $rel)) }
function Write-Text($rel,$value) { [IO.File]::WriteAllText((Join-Path $ProjectRoot $rel),$value,(New-Object Text.UTF8Encoding($false))) }
function Require-Match($text,$pattern,$name) {
    $m=[regex]::Matches($text,$pattern)
    if($m.Count -ne 1){ throw "Preflight anchor [$name] expected once; found $($m.Count)." }
    return $m[0]
}
function Replace-One($text,$pattern,$replacement,$name) {
    $m=Require-Match $text $pattern $name
    return $text.Substring(0,$m.Index)+$replacement+$text.Substring($m.Index+$m.Length)
}
$ProjectRoot=[IO.Path]::GetFullPath($ProjectRoot)
if(!(Test-Path (Join-Path $ProjectRoot "package.json"))){throw "Invalid project root: package.json missing."}
$rels=@(
"src\types\ChartConfig.ts",
"src\components\ChartSettingsPanel.tsx",
"src\charts\ChartEngine.tsx",
"src\components\ChartWindow.tsx",
"src\layouts\Workspace8.tsx"
)
foreach($r in $rels){if(!(Test-Path (Join-Path $ProjectRoot $r))){throw "Missing required file: $r"}}
$stamp=Get-Date -Format "yyyyMMdd_HHmmss"
$backup=Join-Path $ProjectRoot "_AJ_DASHBOARD_GLOBAL_V5_BACKUP_$stamp"
foreach($r in $rels){
  $dest=Join-Path $backup $r
  New-Item -ItemType Directory -Force -Path (Split-Path $dest) | Out-Null
  Copy-Item (Join-Path $ProjectRoot $r) $dest -Force
}
Write-Host "BACKUP: $backup" -ForegroundColor Cyan

try {
  # Load and preflight every target before writing any file.
  $cfg=Read-Text $rels[0]; $set=Read-Text $rels[1]; $eng=Read-Text $rels[2]; $win=Read-Text $rels[3]; $ws=Read-Text $rels[4]

  # ChartConfig insertion at the end of ChartConfig interface.
  Require-Match $cfg '(?s)export interface ChartConfig\s*\{.*?instrumentType\?:\s*string;\s*\}' 'ChartConfig interface ending'
  if($cfg -match 'institutionalDashboardEnabled'){throw "ChartConfig dashboard property already exists; refusing duplicate patch."}

  # ChartSettingsPanel: validate Props and locate destructuring by regex, not exact whitespace.
  Require-Match $set '(?s)interface Props\s*\{.*?trailingEnabled\?:\s*boolean;.*?trailingAvailable\?:\s*boolean;.*?onTrailingChange\?:\s*\(enabled:\s*boolean\)\s*=>\s*void;.*?\}' 'Settings Props contract'
  $sig=Require-Match $set '(?s)export default function ChartSettingsPanel\s*\(\{(?<body>.*?)\}\s*:\s*Props\)' 'Settings component destructuring'
  if($sig.Groups['body'].Value -match 'institutionalDashboardEnabled|onInstitutionalDashboardChange'){throw "Dashboard props already exist in ChartSettingsPanel."}
  Require-Match $set 'Execution Protection</div>' 'Settings insertion point'

  # ChartEngine props + destructuring + runtime panel + settings invocation.
  Require-Match $eng '(?s)interface ChartEngineProps\s*\{.*?chartTimezone\?:\s*string;.*?onChartTimezoneChange\?:\s*\(timezone:\s*string\)\s*=>\s*void;' 'ChartEngine props'
  Require-Match $eng '(?s)export default function ChartEngine\s*\(\{(?<body>.*?)\}\s*:\s*ChartEngineProps\)' 'ChartEngine destructuring'
  Require-Match $eng '(?s)const runtimePanel\s*=\s*\(indicators\.ajindicator\s*\|\|\s*indicators\.ajspotsniper\)\s*\?\s*hostResult\?\.\s*runtimePanel\s*:\s*null;' 'AJ-gated runtimePanel'
  Require-Match $eng '(?s)\{\s*runtimePanel\s*&&\s*\(' 'Dashboard render condition'
  Require-Match $eng 'trailingAvailable\s*=\s*\{[^}]*\}' 'Settings invocation trailingAvailable (any existing expression)'

  # ChartWindow props/destructuring/forwarding.
  Require-Match $win '(?s)onChartTimezoneChange\?:\s*\(timezone:\s*string\)\s*=>\s*void;' 'ChartWindow props'
  Require-Match $win '(?s)export default function ChartWindow\s*\(\{(?<body>.*?)\}\s*:\s*Props\)' 'ChartWindow destructuring'
  Require-Match $win 'onChartTimezoneChange=\{onChartTimezoneChange\}' 'ChartEngine prop forwarding'

  # Workspace chart updater and ChartWindow instance.
  Require-Match $ws '(?s)function updateChartBackground\(id:\s*number,\s*backgroundColor:\s*string\s*\|\s*undefined\)\s*\{' 'Workspace updater insertion point'
  Require-Match $ws 'onBackgroundReset=\{\(\)\s*=>\s*updateChartBackground\(chart\.id,\s*undefined\)\}' 'Workspace ChartWindow instance'

  # Apply in memory only after all preflight anchors pass.
  # Insert the optional chart-level setting without disturbing existing fields.
  $cfg=([regex]::new('(?s)(export interface ChartConfig\s*\{.*?instrumentType\?:\s*string;)(\s*\})')).Replace($cfg, [System.Text.RegularExpressions.MatchEvaluator]{
      param($m) $m.Groups[1].Value + "`r`n  /** Per-chart AJ Institutional Dashboard visibility; legacy workspaces default to ON. */`r`n  institutionalDashboardEnabled?: boolean;" + $m.Groups[2].Value
  },1)

  $set=([regex]::new('(?s)(interface Props\s*\{)')).Replace($set, ('$1'+"`r`n  institutionalDashboardEnabled?: boolean;`r`n  onInstitutionalDashboardChange?: (enabled: boolean) => void;"), 1)
  $set=([regex]::new('(?s)(export default function ChartSettingsPanel\s*\(\{)(.*?)(\}\s*:\s*Props\))')).Replace($set,[System.Text.RegularExpressions.MatchEvaluator]{
      param($m)
      $body=$m.Groups[2].Value
      $body=([regex]::new('(?m)(^\s*onTrailingChange,\s*)')).Replace($body, ('$1'+"`r`n  institutionalDashboardEnabled = true,`r`n  onInstitutionalDashboardChange,"), 1)
      $m.Groups[1].Value+$body+$m.Groups[3].Value
  },1)
  $toggle=@'
        <div data-aj-patch="AJ_GLOBAL_INSTITUTIONAL_DASHBOARD_TOGGLE_V2" style={{ padding: "9px 0", borderBottom: "1px solid var(--border-secondary)" }}>
          <label style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, cursor: "pointer", color: "var(--text-primary)", fontSize: 12, fontWeight: 600 }}>
            <span>
              AJ Institutional Dashboard
              <span style={{ display: "block", color: "var(--text-muted)", fontSize: 10, fontWeight: 400, marginTop: 3 }}>Show compatible indicator signals below this chart</span>
            </span>
            <input type="checkbox" checked={institutionalDashboardEnabled} onChange={(event) => onInstitutionalDashboardChange?.(event.target.checked)} aria-label="AJ Institutional Dashboard" />
          </label>
        </div>
'@
  $set=([regex]::new('(?m)^(\s*<div style=\{\{ fontSize: 10, fontWeight: 700, color: "var\(--text-muted\)".*?>Execution Protection</div>)')).Replace($set, ($toggle+'$1'), 1)

  $eng=([regex]::new('(?m)(\s*onChartTimezoneChange\?:\s*\(timezone:\s*string\)\s*=>\s*void;)')).Replace($eng, '$1'+"`r`n    institutionalDashboardEnabled?: boolean;`r`n    onInstitutionalDashboardChange?: (enabled: boolean) => void;", 1)
  $eng=([regex]::new('(?s)(export default function ChartEngine\s*\(\{)(.*?)(\}\s*:\s*ChartEngineProps\))')).Replace($eng,[System.Text.RegularExpressions.MatchEvaluator]{
      param($m)
      $body=$m.Groups[2].Value
      $body=([regex]::new('(?m)(^\s*onChartTimezoneChange,\s*)')).Replace($body, ('$1'+"`r`n    institutionalDashboardEnabled = true,`r`n    onInstitutionalDashboardChange,"), 1)
      $m.Groups[1].Value+$body+$m.Groups[3].Value
  },1)
  $eng=([regex]::new('(?s)const runtimePanel\s*=\s*\(indicators\.ajindicator\s*\|\|\s*indicators\.ajspotsniper\)\s*\?\s*hostResult\?\.\s*runtimePanel\s*:\s*null;')).Replace($eng, '// Global dashboard data source: any compatible indicator/strategy may publish runtimePanel.'+"`r`n    const runtimePanel = hostResult?.runtimePanel ?? null;", 1)
  $eng=([regex]::new('\{\s*runtimePanel\s*&&\s*\(')).Replace($eng, '{institutionalDashboardEnabled && runtimePanel && (', 1)
  $eng=([regex]::new('(?m)(\s*trailingAvailable\s*=\s*\{[^}]*\}\s*)')).Replace($eng, ('$1'+"`r`n                        institutionalDashboardEnabled={institutionalDashboardEnabled}`r`n                        onInstitutionalDashboardChange={onInstitutionalDashboardChange}"), 1)

  $win=([regex]::new('(?m)(onChartTimezoneChange\?:\s*\(timezone:\s*string\)\s*=>\s*void;)')).Replace($win, '$1'+"`r`n    institutionalDashboardEnabled?: boolean;`r`n    onInstitutionalDashboardChange?: (enabled: boolean) => void;", 1)
  $win=([regex]::new('(?s)(export default function ChartWindow\s*\(\{)(.*?)(\}\s*:\s*Props\))')).Replace($win,[System.Text.RegularExpressions.MatchEvaluator]{
      param($m)
      $body=$m.Groups[2].Value
      $body=([regex]::new('(?m)(^\s*onChartTimezoneChange,\s*)')).Replace($body, ('$1'+"`r`n    institutionalDashboardEnabled = true,`r`n    onInstitutionalDashboardChange,"), 1)
      $m.Groups[1].Value+$body+$m.Groups[3].Value
  },1)
  $win=([regex]::new('(?m)(onChartTimezoneChange=\{onChartTimezoneChange\})')).Replace($win, '$1'+"`r`n                                institutionalDashboardEnabled={institutionalDashboardEnabled}`r`n                                onInstitutionalDashboardChange={onInstitutionalDashboardChange}", 1)

  $ws=([regex]::new('(?m)(function updateChartBackground\(id:\s*number,\s*backgroundColor:\s*string\s*\|\s*undefined\)\s*\{)')).Replace($ws,[System.Text.RegularExpressions.MatchEvaluator]{ param($m) return ("function updateInstitutionalDashboard(id: number, enabled: boolean) {`r`n    setCharts(prev => prev.map(chart =>`r`n      chart.id === id ? { ...chart, institutionalDashboardEnabled: enabled } : chart`r`n    ));`r`n  }`r`n`r`n  " + $m.Groups[1].Value) },1)
  $ws=([regex]::new('(?m)(onBackgroundReset=\{\(\)\s*=>\s*updateChartBackground\(chart\.id,\s*undefined\)\})')).Replace($ws, '$1'+"`r`n                    institutionalDashboardEnabled={chart.institutionalDashboardEnabled !== false}`r`n                    onInstitutionalDashboardChange={enabled => updateInstitutionalDashboard(chart.id, enabled)}", 1)

  # Final in-memory checks before any write.
  if($set -notmatch 'AJ_GLOBAL_INSTITUTIONAL_DASHBOARD_TOGGLE_V2' -or $set -notmatch 'institutionalDashboardEnabled = true'){throw "Settings JSX postcondition failed."}
  if($eng -notmatch 'const runtimePanel = hostResult\?\.runtimePanel \?\? null;' -or $eng -notmatch 'institutionalDashboardEnabled && runtimePanel'){throw "ChartEngine postcondition failed."}
  if($ws -notmatch 'updateInstitutionalDashboard' -or $ws -notmatch 'institutionalDashboardEnabled=\{chart\.institutionalDashboardEnabled !== false\}'){throw "Workspace postcondition failed."}

  # Write only after all transformations and in-memory postconditions pass.
  # Record each successful write so a partial disk-write can also be rolled back.
  $writeMap = @(
    @{ Rel=$rels[0]; Content=$cfg; Label="ChartConfig: add per-chart dashboard setting" },
    @{ Rel=$rels[1]; Content=$set; Label="ChartSettingsPanel: add ON/OFF control and props" },
    @{ Rel=$rels[2]; Content=$eng; Label="ChartEngine: detach AJ gate and control dashboard rendering" },
    @{ Rel=$rels[3]; Content=$win; Label="ChartWindow: forward dashboard settings" },
    @{ Rel=$rels[4]; Content=$ws; Label="Workspace8: persist per-chart dashboard setting" }
  )
  $written = @()
  foreach($item in $writeMap) {
    Write-Text $item.Rel $item.Content
    $written += $item.Rel
    Write-Host ("UPDATED: " + $item.Rel + " -- " + $item.Label) -ForegroundColor Green
  }

  Write-Host "PATCH WRITTEN. Running on-disk verification..." -ForegroundColor Cyan
  $checks=@(
    @($rels[0],'institutionalDashboardEnabled\?: boolean','ChartConfig property'),
    @($rels[1],'AJ_GLOBAL_INSTITUTIONAL_DASHBOARD_TOGGLE_V2','Settings toggle'),
    @($rels[2],'const runtimePanel = hostResult\?\.runtimePanel \?\? null;','Provider-independent runtime panel'),
    @($rels[2],'institutionalDashboardEnabled && runtimePanel','Visibility gate'),
    @($rels[3],'onInstitutionalDashboardChange=\{onInstitutionalDashboardChange\}','ChartWindow forwarding'),
    @($rels[4],'updateInstitutionalDashboard','Workspace persistence')
  )
  foreach($c in $checks){ if((Read-Text $c[0]) -notmatch $c[1]){throw "On-disk verification failed: $($c[2])"}; Write-Host "PASS: $($c[2])" -ForegroundColor Green }

  if(!$SkipBuild){
    Push-Location $ProjectRoot
    try { & npm run build; $code=$LASTEXITCODE } finally { Pop-Location }
    if($code -ne 0){throw "npm run build failed (exit $code)."}
    Write-Host "PASS: npm run build" -ForegroundColor Green
  } else { Write-Host "Build skipped." -ForegroundColor Yellow }
  Write-Host "`n========== PATCH CHANGE REPORT ==========" -ForegroundColor Cyan
  foreach($item in $writeMap) {
    Write-Host ("[UPDATED] " + $item.Rel + " | " + $item.Label) -ForegroundColor Green
  }
  Write-Host "[PASS] All on-disk verification checks passed." -ForegroundColor Green
  if(!$SkipBuild) { Write-Host "[PASS] npm run build completed." -ForegroundColor Green }
  Write-Host "[PASS] Backup retained: $backup" -ForegroundColor Green
  Write-Host "FINAL STATUS: PATCH APPLIED AND VERIFIED." -ForegroundColor Green
}
catch {
  Write-Host "PATCH ERROR: $($_.Exception.Message)" -ForegroundColor Red
  if ($_.InvocationInfo) { Write-Host ("SCRIPT LOCATION: line " + $_.InvocationInfo.ScriptLineNumber + " | " + $_.InvocationInfo.Line.Trim()) -ForegroundColor Red }
  Write-Host "Rolling back all five backed-up files..." -ForegroundColor Yellow
  $rollbackFailed = @()
  foreach($r in $rels) {
    try {
      Copy-Item (Join-Path $backup $r) (Join-Path $ProjectRoot $r) -Force
      Write-Host "[RESTORED] $r" -ForegroundColor Yellow
    } catch {
      $rollbackFailed += $r
      Write-Host "[ROLLBACK ERROR] $r : $($_.Exception.Message)" -ForegroundColor Red
    }
  }
  if($rollbackFailed.Count -eq 0) {
    Write-Host "ROLLBACK COMPLETE. All five original files restored." -ForegroundColor Yellow
  } else {
    Write-Host ("ROLLBACK INCOMPLETE. Manually inspect: " + ($rollbackFailed -join ", ")) -ForegroundColor Red
  }
  Write-Host "Backup retained at: $backup" -ForegroundColor Cyan
  exit 1
}
