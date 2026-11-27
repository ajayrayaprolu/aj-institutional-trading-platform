[CmdletBinding(SupportsShouldProcess=$true, ConfirmImpact='High')]
param()
$ErrorActionPreference='Stop'
$root=(Get-Location).Path
$engine=Join-Path $root 'src\charts\ChartEngine.tsx'
$panel=Join-Path $root 'src\components\ChartSettingsPanel.tsx'
if(!(Test-Path $engine) -or !(Test-Path $panel)){throw 'Run from C:\AI-Institutional; required source files missing.'}
$e0=[IO.File]::ReadAllText($engine)
$p0=[IO.File]::ReadAllText($panel)
$e=$e0 -replace "`r`n","`n"
$p=$p0 -replace "`r`n","`n"
if(!$e.Contains('AJ_INDICATOR_TRAILING_SL_PAPER_V3')){throw 'Expected V3 Paper trailing patch not found. No files changed.'}
if($e.Contains('AJ_INDICATOR_TRAILING_SL_TOGGLE_ALWAYS_V1')){throw 'Always-toggle patch already installed. No files changed.'}
$prop='trailingAvailable={executionPosition?.mode === "paper" && executionPosition?.stopLossArmed === true && Number(executionPosition?.stopLoss) > 0}'
if(!$e.Contains($prop)){throw 'Expected trailingAvailable position gate not found. No files changed.'}
$pattern='(?s)    // AJ_INDICATOR_TRAILING_SL_PAPER_V3.*?    const saveTargetLotAllocation = \(\) => \{'
if([regex]::Matches($e,$pattern).Count -ne 1){throw 'Expected V3 trailing handler boundary not found. No files changed.'}
$replacement=@'
    // AJ_INDICATOR_TRAILING_SL_PAPER_V3
    // AJ_INDICATOR_TRAILING_SL_TOGGLE_ALWAYS_V1
    const [indicatorTrailingEnabled, setIndicatorTrailingEnabled] = useState(false);
    const lastIndicatorTrailKey = useRef("");
    const setPaperTrailing = (enabled: boolean) => {
        // The setting is always user-controllable, even without an active position.
        setIndicatorTrailingEnabled(enabled);
        setExecutionRiskError("");
        if (!enabled) {
            lastIndicatorTrailKey.current = "";
            if (executionPosition?.mode === "paper") {
                void savePaperRisk({ trailingDistance: null });
            }
            return;
        }
        // If a Paper position exists, disable the legacy distance-based trail.
        // The indicator-driven effect will wait until an SL is armed.
        if (executionPosition?.mode === "paper") {
            void savePaperRisk({ trailingDistance: null });
        }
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
    const saveTargetLotAllocation = () => {
'@
$en=[regex]::Replace($e,$pattern,[System.Text.RegularExpressions.MatchEvaluator]{param($m)$replacement},1)
$en=$en.Replace($prop,'trailingAvailable={true}')
if($en -eq $e){throw 'Engine transformation made no changes. No files changed.'}
# Keep the panel's disabled logic wired to trailingAvailable, but make the text accurately describe availability.
$pn=$p.Replace('Arm the SL pill on an open Paper position first','Toggle is available at all times; trailing activates when an armed Paper SL exists')
$pn=$pn.Replace('Enable or disable indicator-driven trailing SL for this Paper position','Enable or disable indicator-driven trailing SL')
if($pn -eq $p){throw 'Panel text anchor mismatch. No files changed.'}
$stamp=Get-Date -Format 'yyyyMMdd-HHmmss'
$backup=Join-Path $root ".patch-backups\AJ-Indicator-TrailingSL-Toggle-Always-$stamp"
if($PSCmdlet.ShouldProcess($backup,'Back up ChartEngine and ChartSettingsPanel, then enable always-actionable toggle')){
 New-Item -ItemType Directory -Path $backup -Force|Out-Null
 Copy-Item $engine $backup
 Copy-Item $panel $backup
 Set-Content (Join-Path $backup 'backup-manifest.txt') @("Created=$stamp","Engine=$engine","Panel=$panel")
 [IO.File]::WriteAllText($engine,($en -replace "`n","`r`n"),[Text.UTF8Encoding]::new($false))
 [IO.File]::WriteAllText($panel,($pn -replace "`n","`r`n"),[Text.UTF8Encoding]::new($false))
 Write-Host "PATCH APPLIED. Backup: $backup" -ForegroundColor Green
}
