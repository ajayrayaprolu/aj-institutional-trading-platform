AJ Paper TP Frontend Settings Patch (correct project paths)

This version targets the confirmed paths:
- src/charts/ChartEngine.tsx
- src/components/ChartQuickTradePanel.tsx

It passes the selected Quick Trade lot quantity into ChartEngine. Before a Paper position exists, Chart Settings uses that planned lot count. Defaults are 40% / 30% / remainder rounded to whole lots:
4 -> 2/1/1; 5 -> 2/2/1; 10 -> 4/3/3.
The pre-trade Save action persists a lot-count-specific default in browser localStorage. After a Paper position exists, Save continues to call the existing Paper risk API.
No changes to drag/drop, target confirmation, SL execution or broker adapters.

Apply:
  cd C:\AI-Institutional
  pwsh -ExecutionPolicy Bypass -File .\scripts\AJ-Paper-TP-Frontend-Settings-Patch\Apply-AJ-Paper-TP-Frontend-Settings.ps1

Build:
  npm run build

Visual test before placing any order:
- Set Quick Trade quantity to 4: settings must show TP1 2, TP2 1, TP3 1; Allocated 4/4.
- Set quantity to 5: 2/2/1.
- Set quantity to 10: 4/3/3.
- Edit, Save, refresh and verify the same allocation returns when selecting that lot count.

Rollback:
  pwsh -ExecutionPolicy Bypass -File .\scripts\AJ-Paper-TP-Frontend-Settings-Patch\Rollback-AJ-Paper-TP-Frontend-Settings.ps1

Timestamped backups are created. On anchor or verification failure, both files are automatically restored.
