# AJ Institutional FIX 7.0.1 — AlgoHome build correction

This is a narrow corrective release for the FIX 7.0 TypeScript build failure.

## Root cause
`AlgoHome.tsx` read and assigned `results` in the explicit option-contract refinement block before the `let results = ...` declaration. TypeScript correctly reports TS2448 and TS2454.

## Change
Moves the single filtered `results` declaration to immediately before the explicit-contract refinement. The filtering, ranking, deduplication, expiry and catalogue logic are otherwise unchanged.

## Install
Extract the ZIP into `C:\AI-Institutional`, then run:

```powershell
cd C:\AI-Institutional
Set-ExecutionPolicy -Scope Process -ExecutionPolicy Bypass
& .\scripts\FIX7.0.1\Apply-FIX7.0.1.ps1 -ProjectRoot (Get-Location).Path
```

Installer validates both source and payload SHA-256 hashes before any edit and backs up the original file.

## Verify

```powershell
node --test .\server\brokerexecution\brokerstatuscheck\fix701-algohome-build.test.js
node --test .\server\brokerexecution\brokerstatuscheck\fix70-search-regression.test.js
npm run build
```

The first test guards the declaration order and diagnostic-label absence. The second runs the FIX 7 search regression tests. `npm run build` is the definitive TypeScript/Vite verification.

For a source-level UI diagnostic check:

```powershell
Select-String -Path .\src\pages\PositionsOrdersPage.tsx -Pattern 'PO-DIAG-1|Stored snapshot reads failed after|/api/execution/snapshot'
```

Expected: no matches. This checks source text, not a live browser render.

## Rollback

```powershell
& .\scripts\FIX7.0.1\Rollback-FIX7.0.1.ps1 -ProjectRoot (Get-Location).Path
```

This release changes only `src/pages/AlgoHome.tsx` and adds one regression test. It does not change broker logic, routes, authentication, execution, chart rendering, LiveCharts, indicators or market-session logic.
