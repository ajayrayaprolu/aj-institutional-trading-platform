# AJ TP Allocation Integrated Patch

Run all commands from `C:\AI-Institutional`.

## Preview
```powershell
.\scripts\AJ-TP-Allocation-Integrated-Patch\Apply-AJ-TP-Allocation-Integrated.ps1 -WhatIf
```

## Apply
```powershell
.\scripts\AJ-TP-Allocation-Integrated-Patch\Apply-AJ-TP-Allocation-Integrated.ps1
```

## Verify and build
```powershell
.\scripts\AJ-TP-Allocation-Integrated-Patch\Verify-AJ-TP-Allocation-Integrated.ps1
npm run build
```

## Rollback
```powershell
.\scripts\AJ-TP-Allocation-Integrated-Patch\Rollback-AJ-TP-Allocation-Integrated.ps1
```

## Scope
- `src/charts/ChartEngine.tsx`
- `src/components/ChartSettingsPanel.tsx`
- `server/brokerexecution/service.js`

The apply script checks SHA256 hashes against the exact source bundle inspected for this patch. If any target has changed since collection, it stops before modifying files. It creates timestamped backups and restores originals automatically if copying fails.

## Behavior
- Uses saved target weights, default 2:1:1.
- Backend calculates integer Paper allocations from actual remaining lots.
- Five lots at 2:1:1 produce TP1=3L, TP2=1L, TP3=1L.
- TP pill lot labels have inline up/down controls; adjustments transfer one lot between uncompleted targets and persist through the Paper risk endpoint.
- BUY, TP1, TP2, TP3 and SL pills share the same horizontal anchor.
- Existing indicator trailing SL logic is retained.
- Quick Trade/live execution is not modified in this patch.
