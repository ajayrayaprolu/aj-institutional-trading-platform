# AJ Chart Risk Drag + Trailing Settings Patch

## Scope
This patch changes only:
- `src/charts/ChartEngine.tsx`
- `src/components/ChartSettingsPanel.tsx`

It corrects the TP/SL pill's visual Y-position by rendering each pill at its own `level.y` coordinate. It moves the existing paper trailing-stop ON/OFF control from the chart overlay into Chart Settings and continues to call the existing `savePaperRisk()` path.

## Preserved
- Existing pointer-move and pointer-up price conversion/snapping logic.
- Existing Target Confirmation ON/OFF behavior and Confirm/Cancel flow.
- Existing trailing-stop distance calculation and backend trailing engine.
- Existing Positional/Mental selector source. Mental SL remains marked as pending backend integration; this patch does not activate Mental SL execution.
- No broker adapter, order lifecycle, Zerodha login/feed, or `server/index.js` changes.

## Not included
User-configurable TP1/TP2/TP3 lot allocation is not changed in this patch. The backend currently calculates partial exits automatically. Changing that requires an explicit allocation policy and a separately verified backend risk-schema/execution change. This patch does not invent a default allocation or alter partial exits.

## Apply
Run from `C:\AI-Institutional` after extracting this folder into `scripts`:

```powershell
pwsh -ExecutionPolicy Bypass -File .\scripts\AJ-Chart-Risk-Drag-Trailing-Patch\Apply-AJ-Chart-Risk-Drag-Trailing-Patch.ps1
```

## Verify

```powershell
pwsh -ExecutionPolicy Bypass -File .\scripts\AJ-Chart-Risk-Drag-Trailing-Patch\Verify-AJ-Chart-Risk-Drag-Trailing-Patch.ps1
npm run build
```

## Rollback

```powershell
pwsh -ExecutionPolicy Bypass -File .\scripts\AJ-Chart-Risk-Drag-Trailing-Patch\Rollback-AJ-Chart-Risk-Drag-Trailing-Patch.ps1
```

Apply creates timestamped backups of both source files before writing and automatically restores both if its post-write checks fail.
