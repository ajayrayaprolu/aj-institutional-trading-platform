# AJ Paper Independent TP + Drag + AliceBlue Badge Fix

Run all commands from `C:\AI-Institutional`.

## Included
- Removes the TP1/TP2/TP3 numerical price-order restriction. Each armed target must still be on the profitable side of entry, and backend remaining-quantity/allocation checks remain active.
- Positions each TP/SL pill at its own price coordinate, including drag preview and pending confirmation.
- Tightens the shared horizontal pill lane spacing from 120px to 116px.
- Recalculates allocation from saved weighted preferences on subsequent Paper fills, instead of replacing WEIGHTED preferences with the hard-coded default split. CUSTOM manual allocations remain on their existing path.
- Removes the AliceBlue `synced Xm ago` freshness badge. Does not change the 90-second historical candle-cache worker interval; live market ticks remain on the feed/WebSocket path. Do not poll historical candles every five seconds as a substitute for live ticks.

## Preview / apply
```powershell
.\scripts\AJ-Paper-Independent-TP-Drag-Sync-Fix\Apply-AJ-Paper-Independent-TP-Drag-Sync.ps1 -WhatIf
.\scripts\AJ-Paper-Independent-TP-Drag-Sync-Fix\Apply-AJ-Paper-Independent-TP-Drag-Sync.ps1
.\scripts\AJ-Paper-Independent-TP-Drag-Sync-Fix\Verify-AJ-Paper-Independent-TP-Drag-Sync.ps1
npm run build
```

The apply script verifies SHA-256 hashes for all four source files before changing anything. If your local source differs from the supplied snapshot, preflight stops without changing files.

## Expected 2:1:1 split
- 1 lot: 1 / 0 / 0
- 2 lots: 1 / 1 / 0
- 3 lots: 1 / 1 / 1
- 4 lots: 2 / 1 / 1
- 5 lots: 3 / 1 / 1
- 6 lots: 3 / 2 / 1
- 8 lots: 4 / 2 / 2
- 10 lots: 5 / 3 / 2

## Rollback
```powershell
.\scripts\AJ-Paper-Independent-TP-Drag-Sync-Fix\Rollback-AJ-Paper-Independent-TP-Drag-Sync.ps1
```

## Runtime caution
The backend files (`service.js` and `store.js`) require a server restart to take effect. Do not restart the server while a Paper position is open unless you have confirmed your server's Paper tick-monitor subscriptions are restored after restart. Keep the current running server until the open position is safely closed; then restart to activate the backend correction. A frontend-only build does not activate backend changes.
