# AJ Paper TP Allocation Truth Patch

Run from `C:\AI-Institutional`.

1. Preview:
   `.\scripts\AJ-Paper-TP-Allocation-Truth-Patch\Apply-AJ-Paper-TP-Allocation-Truth.ps1 -WhatIf`
2. Apply:
   `.\scripts\AJ-Paper-TP-Allocation-Truth-Patch\Apply-AJ-Paper-TP-Allocation-Truth.ps1`
3. Verify:
   `.\scripts\AJ-Paper-TP-Allocation-Truth-Patch\Verify-AJ-Paper-TP-Allocation-Truth.ps1`
4. Build:
   `npm run build`
5. Roll back:
   `.\scripts\AJ-Paper-TP-Allocation-Truth-Patch\Rollback-AJ-Paper-TP-Allocation-Truth.ps1`

Changes:
- Replaces the disconnected local-only targetWeights UI with controlled actual Paper lot allocation props already passed by ChartEngine.
- Displays allocated lots / remaining lots and adds an explicit Save TP allocation action.
- Keeps backend target partial-exit quantity calculation based on configured tp1Lots/tp2Lots/tp3Lots.
- Sets a completed TP's allocated lot count to zero after it is hit, preserving the remaining allocation invariant.
- Does not modify ChartEngine trailing SL code, the toggle, or store default allocation logic.

Expected four-lot split at lot size 65: TP1 2 lots / 130 qty, TP2 1 lot / 65 qty, TP3 1 lot / 65 qty.
The package is generated from the supplied source snapshots and has not been executed against the local project. Run WhatIf, Apply, Verify, npm run build, then test Paper execution before relying on it.
