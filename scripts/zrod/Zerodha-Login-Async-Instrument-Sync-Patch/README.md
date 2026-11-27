# Zerodha Login Async Instrument Sync Patch (v2)

## Purpose
The Zerodha callback currently waits for the authenticated instrument download and SQLite synchronization before sending the login-success HTML. This patch moves that existing work into a `setImmediate` background task scheduled after `res.send()`.

## Scope
- Changes only `server/zerodha/login.js`.
- Does not change `server/index.js`, broker adapters, order execution, or paper/live lifecycle.
- Keeps `setInstrumentRefreshScope(callbackScope)`, `refreshInstrumentCache(callbackScope)`, `synchronizeInstrumentMaster()`, and existing failure logging semantics.

## Apply
From `C:\AI-Institutional`:

```powershell
pwsh -ExecutionPolicy Bypass -File .\scripts\Zerodha-Login-Async-Instrument-Sync-Patch\Apply-Zerodha-Login-Async-Instrument-Sync.ps1
```

## Verify

```powershell
pwsh -ExecutionPolicy Bypass -File .\scripts\Zerodha-Login-Async-Instrument-Sync-Patch\Verify-Zerodha-Login-Async-Instrument-Sync.ps1
```

## Rollback

```powershell
pwsh -ExecutionPolicy Bypass -File .\scripts\Zerodha-Login-Async-Instrument-Sync-Patch\Rollback-Zerodha-Login-Async-Instrument-Sync.ps1
```

Apply creates a timestamped backup before writing and automatically restores it if post-write validation or `node --check` fails. The verification checks that `res.send()` occurs before the async marker and that the authenticated refresh and SQLite sync remain after that marker.
