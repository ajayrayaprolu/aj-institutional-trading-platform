AJ Execution Pill UI Fix

Target: src/charts/ChartEngine.tsx
Expected source SHA256: 5f10d814405a925beadd3101b4f922c52f10d5d0ba54644d4a90f65c0530e43a
Patched source SHA256: 43623d493991ee89825b33a74b1c6e1c1e43f826850af1a11c9258a185cc8015

Changes:
- BUY, SL, TP1, TP2 and TP3 share the entry-price horizontal row.
- BUY is offset after the risk pills to avoid overlapping SL.
- Entry hover is concise: entry price and P&L only.
- TP/SL hover contains a real newline and explicit Profit/Loss label.
- One-lot mode already hides TP2/TP3 and labels the remaining target TP; this is preserved.

Scope limitation:
This patch does NOT implement user-configurable target lot allocation. The inspected Paper execution service currently computes exit lots dynamically from remaining quantity and target-hit order. Fixed per-target lot counts require persisted allocation fields and corresponding Paper monitor changes. No guessed lot counts are displayed.

Apply:
  node .\\scripts\\Apply-AJ-Execution-Pill-UI-Fix.cjs --root C:\\AI-Institutional

Verify:
  pwsh -ExecutionPolicy Bypass -File .\\scripts\\Verify-AJ-Execution-Pill-UI-Fix.ps1 -ProjectRoot C:\\AI-Institutional

Rollback:
  node .\\scripts\\Apply-AJ-Execution-Pill-UI-Fix.cjs --rollback "C:\\AI-Institutional\\.backups\\execution-pill-ui\\ChartEngine.tsx.pre-execution-pill-ui-TIMESTAMP.bak" --root C:\\AI-Institutional
