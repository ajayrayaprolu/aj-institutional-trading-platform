# AJ Paper TP Reallocation Patch — Updated

## What changed in this package
- The Apply script now normalizes CRLF/LF line endings for exact-anchor matching and restores each file's original line-ending convention.
- Multiple replacements for the same source file are accumulated before writing. This avoids later edits overwriting earlier edits to that same file.
- All source anchors are checked before any backup or source file is written.
- Backups and automatic restoration on write failure are retained.

## Scope
Paper TP lot allocation only. The patch updates:
- `src/charts/ChartEngine.tsx`
- `src/components/ChartSettingsPanel.tsx`
- `server/brokerexecution/service.js`
- `server/brokerexecution/store.js`

No Live order submission or broker adapters are intentionally modified.

## Apply
1. Back up the project separately.
2. Extract this ZIP into `C:\AI-Institutional\scripts\AJ-Paper-TP-Reallocation-Patch\` (or another folder under the project).
3. Run from the project root:
   `powershell -ExecutionPolicy Bypass -File .\scripts\AJ-Paper-TP-Reallocation-Patch\Apply-AJ-Paper-TP-Reallocation.ps1 -WhatIf`
4. Continue only if the preflight reports all anchors matched:
   `powershell -ExecutionPolicy Bypass -File .\scripts\AJ-Paper-TP-Reallocation-Patch\Apply-AJ-Paper-TP-Reallocation.ps1`
5. Verify:
   `powershell -ExecutionPolicy Bypass -File .\scripts\AJ-Paper-TP-Reallocation-Patch\Verify-AJ-Paper-TP-Reallocation.ps1`
6. Run `npm run build` and Paper execution lifecycle tests before using Paper trading.

## Rollback
Run:
`powershell -ExecutionPolicy Bypass -File .\scripts\AJ-Paper-TP-Reallocation-Patch\Rollback-AJ-Paper-TP-Reallocation.ps1`
Confirm by typing `RESTORE`.

## Important
The patch is based on the previously uploaded source snapshots. It has not been executed against the user's local project. A successful `-WhatIf` is required; do not bypass anchor failures. Static verification is not a substitute for runtime tests.
