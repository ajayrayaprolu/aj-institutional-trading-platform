# Server architecture

`index.js` is the application server entry point. It loads runtime configuration,
registers market-data providers, mounts API routes, initializes instrument data,
and starts HTTPS and WebSocket services.

## Main modules

- `uiauth/` — authentication, account access, tenant membership, and session
  authorization.
- `brokerexecution/` — broker-scoped account reads, order operations, execution
  lifecycle, and paper-trading persistence.
- Broker directories (`fyers/`, `zerodha/`, `aliceblue/`, `indstocks/`, `dhan/`,
  and others) — broker-specific authentication, symbols, history, and feeds.
- `feeds/` — shared market-data feed registration and selection.
- `strategyBots/` and `strategystore/` — strategy persistence and automated
  strategy execution services.
- `utils/` — shared origin handling, diagnostics, synchronization, and support
  services.

Authentication and broker/tenant authorization are enforced by server-side
middleware and services. Frontend navigation state is only a presentation
preference and never grants access to an API or trading operation.
