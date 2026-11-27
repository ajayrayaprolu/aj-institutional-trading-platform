# AJ Price Axis Order Menu — Surgical Patch

## What this patch changes

1. `src/charts/ChartEngine.tsx`
   - Reuses the existing right-price-axis hover affordance.
   - Changes the add-alert affordance to `+ Actions @ price`.
   - Adds a compact menu: Sell Limit, Buy Stop, Buy Stop Limit, Draw horizontal line, Create Alert.
   - Preserves existing alert creation, alert deletion, double-click alert deletion and clear-all alerts.
   - Manual horizontal lines are chart-session lines and disappear when the chart instance is destroyed.

2. `src/components/ChartQuickTradePanel.tsx`
   - Adds a price-order confirmation dialog.
   - Reuses the existing exact broker contract identity, lot-size resolution, execution-mode gate, session gate, idempotency key, and `/api/execution/orders` endpoint.
   - Uses the selected chart price as the initial limit/trigger price; the user can edit prices before submitting.
   - Keeps the existing Buy/Sell market buttons unchanged.

3. `server/brokerexecution/routes.js`
   - Rejects SL / SL-M submissions in Paper mode because the current Paper matcher only simulates MARKET and LIMIT fills. This prevents a stop order from appearing accepted while never triggering in the simulator.

## Order mapping

- Sell Limit -> `LIMIT` with `limitPrice`.
- Buy Stop -> `SL-M` with `triggerPrice`.
- Buy Stop Limit -> `SL` with `triggerPrice` and editable `limitPrice`.

## Capability restrictions

- Zerodha, FYERS and AliceBlue adapters currently map `SL` and `SL-M`.
- INDstocks adapter currently maps only MARKET and LIMIT in `placeOrder`; stop actions are disabled for INDstocks Quick Trade.
- Paper mode stop actions are disabled and also rejected by the server route until trigger-state simulation is implemented.
- Sell Limit remains available in both Quick Trade and Paper mode, subject to the existing account gates, contract checks and exchange-session gate.

For Buy Stop / Buy Stop Limit, the trigger must be above the current chart price. For Buy Stop Limit, the limit price must be at or above the trigger. The dialog requires a separate explicit browser confirmation for live Quick Trade submission.

## Apply

Extract this package, then run from PowerShell:

```powershell
Set-Location C:\AI-Institutional
powershell -NoProfile -ExecutionPolicy Bypass -File "<EXTRACTED-PACKAGE>\Apply-AJ-PriceAxisOrderMenu-Patch.ps1" -ProjectRoot "C:\AI-Institutional"
```

The patcher:
- checks normalized SHA256 hashes for all three reviewed source files before changing anything;
- stops without modifying files if your current source differs;
- creates timestamped backups under `Backups\AJ-PriceAxisOrderMenu-*`;
- copies the reviewed patch files;
- verifies patch markers after copying;
- is safe to rerun (it reports already applied).

## Verify

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File "<EXTRACTED-PACKAGE>\Verify-AJ-PriceAxisOrderMenu-Patch.ps1" -ProjectRoot "C:\AI-Institutional"
```

The verifier runs `node --check` on the route and `npm run build` (TypeScript + JSX + Vite).

## Scope deliberately not changed

No changes to `ChartWindow.tsx`, `validation.js`, `service.js`, broker adapters, broker authentication, instrument masters, trailing SL, TP lot allocation, indicator calculations or chart execution pills.
