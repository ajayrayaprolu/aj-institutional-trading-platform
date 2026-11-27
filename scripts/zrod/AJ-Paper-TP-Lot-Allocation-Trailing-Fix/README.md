# AJ Paper TP Lot Allocation + Trailing SL Fix

## Scope
Changes only:
- `src/charts/ChartEngine.tsx`
- `src/components/ChartSettingsPanel.tsx`
- `server/brokerexecution/service.js`

## Included
- Adds editable TP1/TP2/TP3 lot allocation controls in Chart Settings.
- Defaults retain the existing sequential allocation policy: 4 lots => 2/1/1; 3 => 1/1/1; 2 => 1/1; 1 => 1/0/0.
- Persists allocation fields in the paper position risk JSON and enforces the selected lot count at the actual paper target exit. A target hit out of sequence exits its own configured allocation, not all remaining lots.
- Locks allocation after any target has executed.
- Enabling trailing SL also arms the existing SL, because the existing paper trailing engine only moves an armed stop.
- Removes the PAPER drag instruction banner and removes the help/question cursor from the BUY/SELL entry tag while retaining hover text.

## Preserved
- Drag-and-drop price coordinate logic and target confirmation.
- Existing paper order creation/fill lifecycle.
- Existing trailing-stop watermark and protective-direction calculation.
- Live execution adapters and live order lifecycle are not changed.
- Mental SL remains pending and is not made executable by this patch.

## Apply
Extract the ZIP into `C:\AI-Institutional`, preserving the `scripts` folder, then run:

```powershell
pwsh -ExecutionPolicy Bypass -File .\scripts\AJ-Paper-TP-Lot-Allocation-Trailing-Fix\Apply-AJ-Paper-TP-Lot-Allocation-Trailing-Fix.ps1
```

Verify and build:

```powershell
pwsh -ExecutionPolicy Bypass -File .\scripts\AJ-Paper-TP-Lot-Allocation-Trailing-Fix\Verify-AJ-Paper-TP-Lot-Allocation-Trailing-Fix.ps1
npm run build
```

Rollback:

```powershell
pwsh -ExecutionPolicy Bypass -File .\scripts\AJ-Paper-TP-Lot-Allocation-Trailing-Fix\Rollback-AJ-Paper-TP-Lot-Allocation-Trailing-Fix.ps1
```

Apply requires the previous Chart Settings trailing-toggle patch to be present. It refuses to edit if the expected source anchors do not match, creates backups for all three files, and automatically restores all three if post-write checks fail.
