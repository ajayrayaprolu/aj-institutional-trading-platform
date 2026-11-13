# AJ Institutional — FIX 6.0.1.1 compatibility installer

This corrected installer addresses the path and source-hash mismatch in the first FIX 6.0.1 package. It is intended for a project with FIX 6.0 installed.

## Important corrections

- Uses the repository's existing `server/brokerexecution/brokerstatuscheck` directory.
- Does not create a `brokercheck` directory.
- Does not assume `server/utils/diag` exists. Existing diagnostic scripts are left untouched.
- Does not overwrite `server/index.js`; your current version has a different hash from the audit baseline and may contain later application changes.
- Does not touch `src/utils/MarketSession.ts`.
- Keeps the AlgoHome search, FYERS equity master/search, and Positions & Orders UI corrections from FIX 6.0.1.

## Files updated

- `src/pages/AlgoHome.tsx`
- `src/pages/PositionsOrdersPage.tsx`
- `server/fyers/equitySearchRoute.js`
- `server/fyers/equityMaster.js`

## File created

- `server/brokerexecution/brokerstatuscheck/fix601-regression.test.js`

The installer validates every source and payload hash before making changes. It stops without changes if one of the four source files does not match the FIX 6.0 baseline. It creates a backup under `_FIX6_BACKUPS\FIX6.0.1.1_<timestamp>`.

## Install

Extract the ZIP into the project root so that `scripts\FIX6.0.1.1` is created. Then run:

```powershell
cd C:\AI-Institutional
Set-ExecutionPolicy -Scope Process -ExecutionPolicy Bypass
& .\scripts\FIX6.0.1.1\Apply-FIX6.0.1.1.ps1 -ProjectRoot (Get-Location).Path
```

## Verify

```powershell
node --test .\server\brokerexecution\brokerstatuscheck\fix601-regression.test.js
npm run build
```

Restart the backend after installation.

## Rollback

```powershell
& .\scripts\FIX6.0.1.1\Rollback-FIX6.0.1.1.ps1 -ProjectRoot (Get-Location).Path
```

No chart rendering, LiveCharts, indicator, authentication, broker adapter, order execution, trading gate or market-session files are modified.
