# AJ Institutional — FIX 7.0

## Scope

FIX 7.0 corrects the AlgoHome search result model and the Positions & Orders snapshot UI using the exact source files collected in `AJ_FIX7_CURRENT_SOURCE_20261113-200242.zip`.

### Search corrections

- Searches the equity/index catalogue and option catalogue concurrently when the query is an explicit contract or a known index in `ALL` mode.
- A failure in one catalogue no longer discards successful results from the other.
- Uses the broker's underlying symbol/ticker identity for ranking, so `RELIANCE` equity is ranked ahead of similarly named funds and substring matches.
- Deduplicates index aliases by canonical index identity instead of provider token, and option aliases by exchange + underlying + expiry + strike + side.
- Preserves the broker-native instrument/token fields on the retained result.
- Parses typed option expiry such as `17NOV` / `17 NOV 2026` and passes the expiry filter to the option route.
- Limits each catalogue request to 6 seconds; the overall query cancellation remains 12 seconds.

### Positions & Orders corrections

- Uses one persisted `/api/live-portfolio/snapshot` endpoint instead of a sequential second fallback to `/api/execution/snapshot`.
- Waits up to 12 seconds for the single stored snapshot request.
- Keeps the last successfully loaded snapshot visible if a later request fails.
- Removes the `PO-DIAG-1` label and raw endpoint/timing diagnostics from the trading UI.
- Adds backend START/FINISH timing logs for portfolio snapshot/sync and FYERS equity/option searches.

### Explicitly untouched

- LiveCharts and chart rendering
- Broker authentication/session logic
- Live/Paper order execution and trading gates
- Market-session logic and `src/utils/MarketSession.ts`
- Indicators and Pine Script functionality
- `server/index.js` and broker route mounting

## Install

1. Extract this ZIP into the project root `C:\AI-Institutional`. The archive contains `scripts\FIX7.0`.
2. Open PowerShell 7:

```powershell
cd C:\AI-Institutional
Set-ExecutionPolicy -Scope Process -ExecutionPolicy Bypass
& .\scripts\FIX7.0\Apply-FIX7.0.ps1 -ProjectRoot (Get-Location).Path
```

The installer validates all expected source hashes and all payload hashes before making changes. If any target source differs, it stops before changing files. It creates a backup under `_FIX7_BACKUPS\FIX7.0_<timestamp>` and verifies each copied file.

## Verify

```powershell
node --test .\server\brokerexecution\brokerstatuscheck\fix70-search-regression.test.js
npm run build
```

Restart the backend and frontend using the normal application startup process after a successful install. Backend route logging changes require a backend restart.

Expected backend log prefixes:

- `[FYERS SEARCH HTTP] START/FINISH`
- `[LIVE PORTFOLIO HTTP] START/FINISH`

The Node regression tests are source-level checks. They do not replace testing against the connected broker APIs. The full production build must be run in the user's project environment.

## Rollback

```powershell
& .\scripts\FIX7.0\Rollback-FIX7.0.ps1 -ProjectRoot (Get-Location).Path
```

Rollback checks that installed files have not been modified after installation and restores the backed-up source. It stops if it detects later edits. Use `-Force` only after reviewing those edits.

## Release note

The source collection ZIP contained the 10 current files but no historical backup copies. This release is therefore hash-anchored to the exact current source bundle; it does not claim a complete line-by-line comparison against unavailable backup contents.
