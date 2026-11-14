# AJ Institutional option search fix

This patch corrects the shared AlgoHome search behavior for FYERS, INDstocks, Alice Blue, and Zerodha. A plain `NIFTY` query searches symbols and keeps index rows. `NIFTY 25` searches strikes beginning with `25` (for example, 25100 or 25200) and ranks the nearest available expiry first. A full strike such as `NIFTY 25300 CE` requires that exact strike and side. Compact symbols such as `NIFTY26N1717350CE` are parsed into canonical metadata and shown as `NIFTY 17NOV 17350 CE`.

The exact option filter is shared by all four brokers; broker-native symbol and ID fields are retained on the normalized result. Equity and index normalization is left in place.

## Files

- `source/src/pages/AlgoHome.tsx` — shared query flow and dropdown results.
- `source/src/utils/optionSearch.ts` — canonicalization, query parsing, exact filtering, and chart handoff helpers.
- `source/tests/OPTION_SEARCH.behavior.test.mjs` — behavioral regression coverage.
- `Install-OptionSearchFix.ps1` — SHA-256 preflight, timestamped backup, install, and post-copy verification.
- `Rollback-OptionSearchFix.ps1` — guarded rollback that refuses to overwrite files edited after installation.

## Install

Run these commands in PowerShell:

```powershell
$PatchRoot = 'C:\Users\Ajay Rayaprolu\Documents\Codex\2026-11-14\files-pasted-by-the-user-aj\outputs\aj-option-search-fix'
& (Join-Path $PatchRoot 'Install-OptionSearchFix.ps1')
```

The installer applies only when the current `AlgoHome.tsx` matches the SHA-256 value captured while preparing this patch, and when the new helper and test paths do not already exist. If the source hash differs, it stops without changing files; provide the changed file to prepare a matching patch.

## Verify

From the project directory:

```powershell
Set-Location 'C:\AI-Institutional'
node --experimental-strip-types --test .\tests\OPTION_SEARCH.behavior.test.mjs
node --test .\tests\FIX8.0.source.test.mjs
npm run build
```

The new suite uses the supplied screenshot’s `NIFTY26N1717350CE` identity to cover compact-symbol recovery and uses broker-shaped fixtures for selector matching. It does not contain invented broker token/security IDs, and its synthetic selector cases do not claim those contracts are live. Local broker-master databases could not be opened in this session, so this patch has not been tested against live broker responses or verified with a real chart load. The source tests in the suite check the existing selection-to-chart/resolver wiring; they do not substitute for live cross-broker verification.

## Roll back

```powershell
$PatchRoot = 'C:\Users\Ajay Rayaprolu\Documents\Codex\2026-11-14\files-pasted-by-the-user-aj\outputs\aj-option-search-fix'
& (Join-Path $PatchRoot 'Rollback-OptionSearchFix.ps1')
```

The installer retains the timestamped backup under `C:\AI-Institutional\_FIX_BACKUPS` after rollback.
