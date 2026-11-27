AJ Indicator Trailing SL — Always Actionable Toggle

Run from C:\AI-Institutional.
Preview: .\scripts\AJ-Indicator-TrailingSL-Toggle-Always-Patch\Apply-AJ-Indicator-TrailingSL-Toggle-Always.ps1 -WhatIf
Apply: .\scripts\AJ-Indicator-TrailingSL-Toggle-Always-Patch\Apply-AJ-Indicator-TrailingSL-Toggle-Always.ps1
Verify: .\scripts\AJ-Indicator-TrailingSL-Toggle-Always-Patch\Verify-AJ-Indicator-TrailingSL-Toggle-Always.ps1
Build: npm run build
Rollback: .\scripts\AJ-Indicator-TrailingSL-Toggle-Always-Patch\Rollback-AJ-Indicator-TrailingSL-Toggle-Always.ps1

Toggle is always clickable and defaults OFF/red. ON/green is a preference. Indicator-driven Paper movement only runs when an open Paper position has an armed SL. Quick Trade execution is not implemented by this Paper-only patch.
