# AJ Remove Unused useState Import Fix

Run from `C:\AI-Institutional`.

Preview:
`.\scripts\AJ-Remove-Unused-UseState-Fix\Apply-AJ-Remove-Unused-UseState-Fix.ps1 -WhatIf`

Apply:
`.\scripts\AJ-Remove-Unused-UseState-Fix\Apply-AJ-Remove-Unused-UseState-Fix.ps1`

Verify:
`.\scripts\AJ-Remove-Unused-UseState-Fix\Verify-AJ-Remove-Unused-UseState-Fix.ps1`

Then run:
`npm run build`

Rollback:
`.\scripts\AJ-Remove-Unused-UseState-Fix\Rollback-AJ-Remove-Unused-UseState-Fix.ps1`

This changes only the unused `import { useState } from "react";` line in `src/components/ChartSettingsPanel.tsx`. It does not touch TP allocation logic, backend execution, or trailing SL.
