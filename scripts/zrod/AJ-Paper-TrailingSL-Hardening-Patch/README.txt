AJ PAPER TRAILING SL HARDENING — INCREMENTAL PATCH

Scope
-----
This patch hardens the existing Paper trailing-stop implementation in:
  server\brokerexecution\service.js

Issue addressed
---------------
setPaperPositionRisk() previously reset highWatermark to the latest market price
on every risk update whenever trailingDistance was enabled. That includes unrelated
updates such as editing a target allocation. This could discard the previously
recorded favorable watermark and delay subsequent trailing-stop tightening.

Patch behavior
--------------
- Preserve an existing valid highWatermark while trailing remains enabled.
- Initialize the watermark only when trailing is newly enabled or the stored
  watermark is invalid.
- Clear the watermark when trailing is disabled.
- Leave existing Paper quote monitoring, stop calculations, target handling,
  exit handling, and persistence APIs unchanged.

Apply
-----
Open PowerShell in C:\AI-Institutional and run:
  powershell -ExecutionPolicy Bypass -File .\Apply-AJ-Paper-TrailingSL-Hardening.ps1 -WhatIf
  powershell -ExecutionPolicy Bypass -File .\Apply-AJ-Paper-TrailingSL-Hardening.ps1
  powershell -ExecutionPolicy Bypass -File .\Verify-AJ-Paper-TrailingSL-Hardening.ps1

Rollback
--------
  powershell -ExecutionPolicy Bypass -File .\Rollback-AJ-Paper-TrailingSL-Hardening.ps1 -WhatIf
  powershell -ExecutionPolicy Bypass -File .\Rollback-AJ-Paper-TrailingSL-Hardening.ps1

Copy the three .ps1 files into C:\AI-Institutional before running them.
The apply script creates a timestamped backup under:
  backups\AJ-Paper-TrailingSL-Hardening\

Important scope boundary
------------------------
This is the first incremental Paper-side patch. It does NOT enable Quick Trade/Live
trailing and does not alter live broker orders. The uploaded source shows that live
position risk persistence and a live trailing manager are separate missing pieces;
those will be addressed in the next incremental patch after this Paper change is
verified in your environment.
