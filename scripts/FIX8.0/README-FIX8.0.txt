# AJ Institutional FIX 8.0

## Included
- Shared AlgoHome four-broker option identity normalisation, strict exact option filtering and canonical labels.
- Strict datasource resolver validation before returning broker-native contract IDs/tokens.
- Per-scoped-account live portfolio sync cooldown (2 minutes, including forced refresh).
- Broker account verification success cache increased to 10 minutes; existing scoped SQLite persistence, stale fallback and reconnect/logout invalidation retained.
- Paper ledger display separated from the Paper quote/fill worker; worker cooldown defaults to 60 seconds.
- Paper/proposal UI polling reduced from 10 to 60 seconds.
- WebSocket user-count diagnostic logs only when total connections change.
- Removed repetitive Alice Blue scope diagnostic output.

## Install
Run from PowerShell:
```powershell
Set-ExecutionPolicy -Scope Process Bypass -Force
.\Apply-FIX8.0.ps1 -ProjectRoot C:\AI-Institutional
cd C:\AI-Institutional
npm run build
node --test .\tests\FIX8.0.source.test.mjs
```

The installer performs SHA-256 preflight on every existing target before changing anything. If any target differs from the uploaded source version, it stops without applying the patch. Upload the latest changed file(s) for a rebuilt package.

## Rollback
Use the backup path printed by the installer:
```powershell
.\Rollback-FIX8.ps1 -ProjectRoot C:\AI-Institutional -BackupPath "C:\AI-Institutional\_FIX8_BACKUPS\FIX8.0_YYYYMMDD-HHMMSS"
```

## Notes
- The November 3 AlgoHome file was used only as a behavioural reference. It is not restored or copied into the project.
- No live broker/API verification is claimed. The included tests are source-level regression checks; run the app and verify broker-connected behaviour in your environment.
- The Paper display path reads the local ledger. The separately throttled worker retains quote-based simulated fill/mark processing.
- Default intervals: account verification cache 10 minutes; portfolio forced-sync cooldown 2 minutes; Paper worker cooldown 60 seconds; UI Paper/proposal refresh 60 seconds.
- Market-data WebSocket subscriptions, ticks, chart rendering, execution gates and tenant/user/account session scoping are not modified.
