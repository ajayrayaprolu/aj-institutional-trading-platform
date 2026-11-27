[CmdletBinding(SupportsShouldProcess=$true, ConfirmImpact='High')]
param()
$ErrorActionPreference = 'Stop'
$root = (Get-Location).Path
$engine = Join-Path $root 'src\charts\ChartEngine.tsx'
$panel = Join-Path $root 'src\components\ChartSettingsPanel.tsx'
if (!(Test-Path $engine) -or !(Test-Path $panel)) { throw 'Run from C:\AI-Institutional; required src files missing.' }

$engineOriginal = [IO.File]::ReadAllText($engine)
$panelOriginal = [IO.File]::ReadAllText($panel)
# Normalize line endings for deterministic matching; write back in the source's original CRLF style.
$engineText = $engineOriginal -replace "`r`n", "`n"
$panelText = $panelOriginal -replace "`r`n", "`n"

if ($engineText.Contains('AJ_INDICATOR_TRAILING_SL_PAPER_V3')) { throw 'V3 patch marker already exists; no changes made.' }
if (!$engineText.Contains('const savePaperRisk = async (risk: Record<string, number | boolean | null>) => {')) { throw 'Preflight failed: savePaperRisk function not found. No files changed.' }
if (!$engineText.Contains('trailingEnabled={Number(executionPosition?.trailingDistance) > 0}')) { throw 'Preflight failed: trailingEnabled prop not found. No files changed.' }
if (!$engineText.Contains('trailingAvailable={executionPosition?.mode === "paper" && Number(executionPosition?.stopLoss) > 0}')) { throw 'Preflight failed: trailingAvailable prop not found. No files changed.' }
if (!$panelText.Contains('data-aj-patch="AJ_CHART_RISK_DRAG_TRAILING_V1"')) { throw 'Preflight failed: trailing toggle row not found. No files changed.' }

$pattern = '(?s)    const setPaperTrailing = \(enabled: boolean\) => \{.*?    \};(?=\n    const saveTargetLotAllocation = \(\) => \{)'
if ([regex]::Matches($engineText, $pattern).Count -ne 1) { throw 'Preflight failed: expected exactly one Paper trailing handler. No files changed.' }

$newHandler = @'
    // AJ_INDICATOR_TRAILING_SL_PAPER_V3
    const [indicatorTrailingEnabled, setIndicatorTrailingEnabled] = useState(false);
    const lastIndicatorTrailKey = useRef("");
    const setPaperTrailing = (enabled: boolean) => {
        if (!executionPosition || executionPosition.mode !== "paper") return;
        if (!enabled) {
            setIndicatorTrailingEnabled(false);
            lastIndicatorTrailKey.current = "";
            void savePaperRisk({ trailingDistance: null });
            return;
        }
        if (executionPosition.stopLossArmed !== true || !(Number(executionPosition.stopLoss) > 0)) {
            setExecutionRiskError("Arm a valid SL pill before enabling indicator trailing SL.");
            return;
        }
        setExecutionRiskError("");
        void savePaperRisk({ trailingDistance: null });
        setIndicatorTrailingEnabled(true);
    };

    useEffect(() => {
        if (!indicatorTrailingEnabled || !executionPosition || executionPosition.mode !== "paper") return;
        if (executionPosition.stopLossArmed !== true) return;
        const suggested = Number((hostResult?.runtimePanel as any)?.trailingStop);
        const currentStop = Number(executionPosition.stopLoss);
        const quantity = Number(executionPosition.netQuantity);
        if (![suggested, currentStop, quantity].every(Number.isFinite) ||
            suggested <= 0 || currentStop <= 0 || quantity === 0) return;

        const isLong = quantity > 0;
        const improves = isLong ? suggested > currentStop : suggested < currentStop;
        if (!improves) return;

        const positionKey = String(executionPosition.positionKey);
        const applyKey = `${positionKey}:${suggested}`;
        if (lastIndicatorTrailKey.current === applyKey) return;
        lastIndicatorTrailKey.current = applyKey;

        // The indicator is the sole trailing-price source. Keep the existing Paper SL armed.
        void savePaperRisk({
            stopLoss: suggested,
            stopLossArmed: true,
            trailingDistance: null
        }).then((ok) => {
            if (!ok && lastIndicatorTrailKey.current === applyKey) lastIndicatorTrailKey.current = "";
        });
    }, [
        indicatorTrailingEnabled,
        executionPosition?.positionKey,
        executionPosition?.mode,
        executionPosition?.netQuantity,
        executionPosition?.stopLoss,
        executionPosition?.stopLossArmed,
        (hostResult?.runtimePanel as any)?.trailingStop
    ]);
'@
$engineNew = [regex]::Replace($engineText, $pattern, [System.Text.RegularExpressions.MatchEvaluator]{ param($m) $newHandler }, 1)
$engineNew = $engineNew.Replace('trailingEnabled={Number(executionPosition?.trailingDistance) > 0}', 'trailingEnabled={indicatorTrailingEnabled}')
$engineNew = $engineNew.Replace('trailingAvailable={executionPosition?.mode === "paper" && Number(executionPosition?.stopLoss) > 0}', 'trailingAvailable={executionPosition?.mode === "paper" && executionPosition?.stopLossArmed === true && Number(executionPosition?.stopLoss) > 0}')
if ($engineNew -eq $engineText) { throw 'Preflight failed: Engine transformation produced no changes. No files changed.' }

$panelNew = $panelText.Replace('Trail the armed stop using the current entry-to-stop distance', 'Automatically move the armed SL pill to the indicator suggested trailing price')
$panelNew = $panelNew.Replace('Enable or disable trailing stop for this paper position', 'Enable or disable indicator-driven trailing SL for this Paper position')
$panelNew = $panelNew.Replace('Available for an open paper position with a stop-loss price', 'Arm the SL pill on an open Paper position first')
$panelNew = $panelNew.Replace('background: trailingEnabled ? "#14532d" : "var(--bg-panel)"', 'background: trailingEnabled ? "#14532d" : "#7f1d1d"')
$panelNew = $panelNew.Replace('color: trailingEnabled ? "#bbf7d0" : "var(--text-primary)"', 'color: trailingEnabled ? "#bbf7d0" : "#fecaca"')
if ($panelNew -eq $panelText) { throw 'Preflight failed: Chart Settings transformation produced no changes. No files changed.' }

$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$backupDir = Join-Path $root ".patch-backups\AJ-Indicator-TrailingSL-Paper-$stamp"
if ($PSCmdlet.ShouldProcess($backupDir, 'Create timestamped source backups')) {
    New-Item -ItemType Directory -Path $backupDir -Force | Out-Null
    Copy-Item $engine $backupDir
    Copy-Item $panel $backupDir
    Set-Content -Path (Join-Path $backupDir 'backup-manifest.txt') -Value @("Created=$stamp","Engine=$engine","Panel=$panel")
    [IO.File]::WriteAllText($engine, ($engineNew -replace "`n", "`r`n"), [Text.UTF8Encoding]::new($false))
    [IO.File]::WriteAllText($panel, ($panelNew -replace "`n", "`r`n"), [Text.UTF8Encoding]::new($false))
    Write-Host "PATCH APPLIED. Backups: $backupDir" -ForegroundColor Green
}
