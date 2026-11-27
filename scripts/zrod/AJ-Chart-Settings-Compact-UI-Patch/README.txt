AJ Chart Settings Compact UI Hotfix

Fixes TS6133 by removing only five now-unused destructured properties from the ChartSettingsPanel function parameter list. The properties remain in the Props interface, so the parent component API remains compatible.

Does not alter the UI, weight defaults, 320px width, backend, Paper execution, Live execution, broker adapters, or chart interactions.

Run from C:\AI-Institutional:
  powershell -ExecutionPolicy Bypass -File .\scripts\AJ-Chart-Settings-Compact-UI-Patch\Apply-AJ-Chart-Settings-Compact-UI-Hotfix.ps1
  powershell -ExecutionPolicy Bypass -File .\scripts\AJ-Chart-Settings-Compact-UI-Patch\Verify-AJ-Chart-Settings-Compact-UI-Hotfix.ps1
  npm run build

Rollback script restores the timestamped backup.
