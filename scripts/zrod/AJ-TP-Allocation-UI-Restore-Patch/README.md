# AJ TP Allocation UI Restore Patch

Run from `C:\AI-Institutional`.

Preview:
`.\scripts\AJ-TP-Allocation-UI-Restore-Patch\Apply-AJ-TP-Allocation-UI-Restore.ps1 -WhatIf`

Apply:
`.\scripts\AJ-TP-Allocation-UI-Restore-Patch\Apply-AJ-TP-Allocation-UI-Restore.ps1`

Verify:
`.\scripts\AJ-TP-Allocation-UI-Restore-Patch\Verify-AJ-TP-Allocation-UI-Restore.ps1`

Build:
`npm run build`

Rollback:
`.\scripts\AJ-TP-Allocation-UI-Restore-Patch\Rollback-AJ-TP-Allocation-UI-Restore.ps1`

Scope: ChartSettingsPanel.tsx only. Restores the editable preference interface with default 2:1:1 and a Save preferences action. Preferences persist in browser localStorage. It does not change ChartEngine or backend allocation/execution logic; that is the next separate implementation stage. It does not modify Trailing SL.
