# AJ TP Allocation Refresh + Drag + Spacing Fix

Run from `C:\AI-Institutional`.

This patch updates only `src/charts/ChartEngine.tsx`. It expects the exact ChartEngine version installed by `AJ-TP-Allocation-Integrated-Patch` and refuses to edit a different version.

Fixes:
1. Removes the stale integer-allocation early return. Saved 2:1:1 weights are sent to the existing Paper risk endpoint for each open non-CUSTOM position, even when old tp1Lots/tp2Lots/tp3Lots fields already exist.
2. Preserves manual allocations marked `targetAllocationMode: "CUSTOM"`.
3. Uses pointer capture and pointer-cancel cleanup for SL/TP drag. The dragged pill follows the pointer while dragging and a temporary price guide/tag shows the selected price until confirmation. When idle, all pills return to the same horizontal anchor.
4. Reduces horizontal lane spacing from 132px to 120px.
5. Leaves the weighted Paper backend, manual lot controls, and Trailing SL logic untouched.

Preview:
`.\scripts\AJ-TP-Allocation-Refresh-Drag-Gap-Fix\Apply-AJ-TP-Allocation-Refresh-Drag-Gap.ps1 -WhatIf`

Apply:
`.\scripts\AJ-TP-Allocation-Refresh-Drag-Gap-Fix\Apply-AJ-TP-Allocation-Refresh-Drag-Gap.ps1`

Verify:
`.\scripts\AJ-TP-Allocation-Refresh-Drag-Gap-Fix\Verify-AJ-TP-Allocation-Refresh-Drag-Gap.ps1`

Then run:
`npm run build`

After build, reload the chart and inspect the existing Paper position. For a five-lot non-custom position with saved 2:1:1 weights, expected allocation is TP1 3L, TP2 1L, TP3 1L. A CUSTOM position is intentionally preserved.

Rollback:
`.\scripts\AJ-TP-Allocation-Refresh-Drag-Gap-Fix\Rollback-AJ-TP-Allocation-Refresh-Drag-Gap.ps1`
