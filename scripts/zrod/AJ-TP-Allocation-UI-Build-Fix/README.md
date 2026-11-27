# AJ TP Allocation UI Build Fix

Run from `C:\AI-Institutional`.

Preview:
`.\scripts\AJ-TP-Allocation-UI-Build-Fix\Apply-AJ-TP-Allocation-UI-Build-Fix.ps1 -WhatIf`

Apply:
`.\scripts\AJ-TP-Allocation-UI-Build-Fix\Apply-AJ-TP-Allocation-UI-Build-Fix.ps1`

Verify:
`.\scripts\AJ-TP-Allocation-UI-Build-Fix\Verify-AJ-TP-Allocation-UI-Build-Fix.ps1`

Build:
`npm run build`

Rollback:
`.\scripts\AJ-TP-Allocation-UI-Build-Fix\Rollback-AJ-TP-Allocation-UI-Build-Fix.ps1`

Only removes the three obsolete declarations causing TypeScript errors in ChartSettingsPanel.tsx. Keeps the restored editable 2:1:1 preference UI and Trailing SL section. Does not modify backend or execution logic.
