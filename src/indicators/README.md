# Indicator modules

This directory contains the platform's technical indicators and the adapters that
connect them to the AJ Institutional runtime.

## Main areas

- `AJIndicator/` — the institutional analysis pipeline. It coordinates context,
  market state, confidence, signals, authority, execution planning, lifecycle
  state, and diagnostic output. `AJIndicator.ts` is the public facade;
  `AJDecisionEngine.ts` coordinates the decision pipeline.
- `AJSpotSniper/` — Spot+Sniper calculations, chart overlays, settings, mentor
  views, and trade-level rendering.
- `Openalgo/` — indicator implementations compatible with the OpenAlgo interface.
- Top-level indicator modules — focused calculations such as ATR, VWAP, CVD,
  FVG, BOS, and other market-structure or volume studies.
- `_catalog/` and provider modules — indicator metadata and registration.

## Separation of responsibilities

Indicator modules calculate or normalize market information. The runtime and
AJIndicator engines coordinate context, signal qualification, authority, and
lifecycle decisions. Rendering adapters expose results to charts and dashboards.
Order submission and broker authorization remain in the server-side execution
services; indicator code is not an authorization boundary.
