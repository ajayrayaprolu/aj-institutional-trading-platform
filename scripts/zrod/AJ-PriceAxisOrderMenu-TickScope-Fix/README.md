# AJ Price Axis Tick Scope Fix

This is a one-file correction for the TypeScript build errors introduced by the Price Axis Order Menu patch.

It:
- Destructures the existing `tickSize` prop.
- Computes one component-scope `tick` from the chart prop, then the resolved option contract tick size, with `0.05` as the fallback.
- Reuses that value for chart-price snapping, validation context, and the dialog input `step` attributes.
- Removes the out-of-scope local tick declaration.

The installer checks the normalized SHA-256 of the current component before changing anything, creates a timestamped backup, and restores the original if post-copy checks fail.

Run from PowerShell:

```powershell
cd C:\AI-Institutional
powershell -NoProfile -ExecutionPolicy Bypass `
  -File "scripts\AJ-PriceAxisOrderMenu-TickScope-Fix\Apply-AJ-PriceAxis-TickScope-Fix.ps1" `
  -ProjectRoot "C:\AI-Institutional"
npm run build
```

If the installer reports a source mismatch, do not force it. Upload the current `src\components\ChartQuickTradePanel.tsx` for rebasing.
