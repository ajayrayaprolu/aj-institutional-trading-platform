Corrected AJ Paper TP Lot Allocation Patch

This revision uses anchors verified against the exact uploaded store.js and service.js source:
- store.js allocation helper inserted after LEGACY_DB_PATH.
- initial allocation inserted directly after the lotSize property.
- additional-fill logic replaces the unique initialQuantity assignment.
- service.js marks explicit saved allocations as CUSTOM and carries that mode through risk projection.

Scope: only server/brokerexecution/store.js and server/brokerexecution/service.js.
No chart component, drag/confirm behavior, SL behavior, or live broker adapter is changed.

Apply:
  cd C:\AI-Institutional
  pwsh -ExecutionPolicy Bypass -File .\scripts\AJ-Paper-TP-Lot-Allocation-Patch\Apply-AJ-Paper-TP-Lot-Allocation.ps1

Then:
  npm run build

Rollback:
  pwsh -ExecutionPolicy Bypass -File .\scripts\AJ-Paper-TP-Lot-Allocation-Patch\Rollback-AJ-Paper-TP-Lot-Allocation.ps1

The apply script creates timestamped backups and restores both files automatically if an anchor, syntax check, or source verification fails.
