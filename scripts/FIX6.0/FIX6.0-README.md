# AJ Institutional — FIX 6.0

Release: `AJ_INSTITUTIONAL_FIX6.0`  
Source baseline: `AJ_FIX6_SOURCE_AUDIT_20261113-144512.zip`

## What this release changes

### 1. Positions & Orders refresh / snapshot reliability

- `POST /api/live-portfolio/sync` now starts a per-tenant, per-user, per-broker, per-account background reconciliation and returns the last stored snapshot immediately with HTTP 202.
- `GET /api/live-portfolio/snapshot` continues to read persisted data only and now reports the matching refresh-job state.
- The active `src/pages/PositionsOrdersPage.tsx` polls the stored snapshot while the refresh runs. It no longer waits 45 seconds on the broker sync request.
- A failed or partially failed broker read does not replace good stored data with an empty list. Per-resource failures remain visible in refresh status.
- The refresh job map is scope-keyed; a user's refresh status is not shared with another user, tenant, broker or account.

### 2. Duplicate-symbol correction

- Search normalization now carries a canonical `instrumentId` in addition to the broker token identifier.
- FYERS option and equity search responses expose FYERS-native identity fields.
- Alice Blue and INDstocks option responses expose their token/security ID as `instrumentId` and `tokenIdentifier`.
- AlgoHome and SymbolSelector deduplicate by broker + exchange + native instrument identity when available. The fallback key retains symbol, expiry, strike and option side so separate contracts are not collapsed.
- Index aliases are matched as exact known identities rather than broad substring matches (for example, a company containing the word `NIFTY` is not automatically treated as NIFTY 50).

Zerodha's existing option route already returns `token` / `instrumentToken`; the updated frontend normalization uses those fields as the native identity. Its route does not need to be rewritten.

### 3. Search performance

- AlgoHome's next-expiry display now uses each broker's dedicated `/options/expiries` endpoint rather than downloading and normalizing up to 200 option contracts twice.
- Ordinary equity/index symbol search continues to use the equity-symbol endpoint only. Option-contract search remains reserved for F&O mode or an explicit strike / CE / PE query.
- No chart search, chart rendering or option-chain execution logic is rewritten.

### 4. Live and Paper ledger separation

- Paper snapshot reporting now returns the stored Paper ledger immediately.
- Quote marking and Paper fill simulation are queued in the background once per scoped account; the report request does not wait for quote refresh.
- Paper quote requests use bounded batches and service-level deadlines instead of a serial loop of up to 50 individual requests.
- `getAccountView()` returns the stored Paper ledger without waiting for quote refresh.
- Existing separate `paper:` account namespace and SQLite ledger tables are retained.

### 5. Diagnostic command correction

`po_user_check.mjs` now accepts `node .\server\utils\diag\po_user_check.mjs --list` from the project root. The earlier command failed because the script interpreted `--list` as its required project-root argument.

## Files changed

- `server/brokerexecution/livePortfolioRoutes.js`
- `server/brokerexecution/routes.js`
- `server/brokerexecution/service.js`
- `server/fyers/equitySearchRoute.js`
- `server/fyers/optionsRoute.js`
- `server/aliceblue/optionsRoute.js`
- `server/indstocks/optionsRoute.js`
- `src/pages/PositionsOrdersPage.tsx`
- `src/pages/AlgoHome.tsx`
- `src/components/SymbolSelector.tsx`
- `server/utils/diag/po_user_check.mjs`
- New: `server/utils/tests/fix60-source-regression.test.js`

No changes are made to broker authentication, broker execution adapters, live order submission, cancellation/modification, trading gates, market-session validation, chart rendering, LiveCharts, or indicator logic. No package or lock file is changed.

## Installation

1. Extract the release ZIP to a separate folder, for example:

   ```powershell
   Expand-Archive .\AJ_INSTITUTIONAL_FIX6.0.zip -DestinationPath .\_FIX6_RELEASE
   ```

2. From `C:\AI-Institutional`, run:

   ```powershell
   Set-ExecutionPolicy -Scope Process -ExecutionPolicy Bypass
   & .\_FIX6_RELEASE\Apply-FIX6.0.ps1 -ProjectRoot (Get-Location).Path
   ```

3. The installer verifies every source file's SHA-256 against the audited baseline before changing anything. It stops without modifying files if a source file is missing, changed or from a different version.
4. It backs up all existing files to `_FIX6_BACKUPS\FIX6.0_<timestamp>` and verifies each installed file against the release manifest.

## Regression and build verification

Run from `C:\AI-Institutional`:

```powershell
node --test .\server\utils\tests\fix60-source-regression.test.js
npm run build
```

Expected regression result: **6 tests passed**.

Then restart the application using your normal startup method and verify:

1. Open `?page=positions&feed=indstocks`.
2. Existing stored rows appear before a broker refresh completes.
3. Click **Refresh broker data**. The request should return quickly; the page should display a background-refresh status rather than wait 45 seconds.
4. Wait for the status to become completed or partial-error. Check Orders, Order History, Trade Book and Positions.
5. Confirm Paper orders/positions continue to appear and the Paper ledger refresh does not delay the Live report.
6. Search `NIFTY`, `NIFTY 50`, `BANKNIFTY`, `SENSEX`, a stock name and an explicit option contract. Confirm separate expiries/strikes remain separate and duplicate native instruments are collapsed.
7. Switch among FYERS, INDstocks, Alice Blue and Zerodha and verify broker-native identities remain populated.

A broker that has never returned records will still show zero records until a successful read occurs. FIX 6.0 makes the refresh asynchronous and exposes resource status; it cannot manufacture broker orders, trades or positions that the broker has not returned.

## Rollback

From the project root:

```powershell
& .\_FIX6_RELEASE\Rollback-FIX6.0.ps1 -ProjectRoot (Get-Location).Path
```

Rollback verifies all backups before restoring any source file. The backup directory is retained. The installer state file `_FIX6_INSTALL_STATE.json` is removed only after successful rollback.

## Verification performed while preparing this release

- Node syntax checks passed for all changed backend JavaScript / MJS files.
- `node --test server/utils/tests/fix60-source-regression.test.js`: **6/6 passed**.
- A full frontend production build was not run in the preparation environment because the audit ZIP intentionally excludes `node_modules`. Run `npm run build` on the project machine after installation.
