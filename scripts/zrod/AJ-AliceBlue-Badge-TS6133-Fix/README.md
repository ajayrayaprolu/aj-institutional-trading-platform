# AliceBlue badge TypeScript build fix

This follow-up removes only the two now-unused declarations caused by removing the `synced Xm ago` badge. It retains the freshness state setter and cache refresh updates.

Run from `C:\\AI-Institutional`:

```powershell
.\\scripts\\AJ-AliceBlue-Badge-TS6133-Fix\\Apply-AJ-AliceBlue-Badge-TS6133-Fix.ps1 -WhatIf
.\\scripts\\AJ-AliceBlue-Badge-TS6133-Fix\\Apply-AJ-AliceBlue-Badge-TS6133-Fix.ps1
.\\scripts\\AJ-AliceBlue-Badge-TS6133-Fix\\Verify-AJ-AliceBlue-Badge-TS6133-Fix.ps1
npm run build
```

Exact SHA-256 preflight; no changes if your file differs. Rollback:

```powershell
.\\scripts\\AJ-AliceBlue-Badge-TS6133-Fix\\Rollback-AJ-AliceBlue-Badge-TS6133-Fix.ps1
```
