AJ Institutional FIX 7.0.2 — Search and Positions & Orders

Changes:
- Removes client-side 6s/12s search abort timers that were surfacing aborted catalogue requests.
- Ignores intentional cancellation from typing, broker changes, and component cleanup.
- Restores the prior broad option-catalogue query; exact expiry/strike/side refinement remains local.
- Silently preserves last-good broker and Paper Trade snapshots on transient failures.
- Retries initial broker snapshot reads until a successful snapshot is available.
- Reorders tabs: Positions, Orders, Trade Book, Order History, P&L & Performance.

Install:
  Expand-Archive .\AJ_FIX7.0.2_SearchReports.zip .\scripts\FIX7.0.2_SearchReports -Force
  .\scripts\FIX7.0.2_SearchReports\Apply-FIX7.0.2_SearchReports.ps1 -ProjectRoot (Get-Location).Path

Verify:
  npm run build
  node --test .\server\brokerexecution\brokerstatuscheck\fix70-search-regression.test.js .\server\brokerexecution\brokerstatuscheck\fix701-algohome-build.test.js .\server\brokerexecution\brokerstatuscheck\fix702-search-reports.test.js

The installer checks exact source hashes before changing either file and creates a timestamped backup.
If it reports a hash mismatch, stop; do not force-copy.
