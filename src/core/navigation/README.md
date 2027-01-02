# AJ navigation architecture

This directory owns client-side workspace navigation. It deliberately contains
no production hostname, protocol, TLS certificate, or reverse-proxy setting.

## Canonical routes

- `/` — AlgoHomes workspace
- `/livecharts/` — Live Charts & Signals
- `/backtest/` — Backtest Lab
- `/strategies/` — Strategies Builder
- `/positions/` — Positions & Orders
- `/monitor/` — Algo Monitor
- `/brokers/` — Broker integrations
- `/watchlist/` — Messaging & Notifications
- `/indicators/` — Indicators
- `/terminals` — existing administrator-only terminal
- `/admin/manage-users` — account administration
- `/openalgo-test/` — administrator-only OpenAlgo evaluation

## State and security

The selected broker and watchlist sub-section are non-sensitive UI preferences.
They are stored in `sessionStorage`, scoped by authenticated user ID, so separate
tabs do not share navigation state. The selected broker is also recorded in
`history.state` to preserve Back/Forward behavior without exposing it in the URL.

This state is not an authorization mechanism. App-level feature checks and
backend authentication/tenant/broker authorization remain authoritative.

Workspace routing keys (`page`, `feed`, `terminal`, `terminals`, `approvals`,
and `section`) are removed from the address bar when the authenticated
application session is checked. Unrelated query parameters are preserved.

## Domain portability

Routes are root-relative and contain no hostname. Do not add hostnames to this
directory. A deployment on another domain must configure its own DNS, TLS,
reverse proxy, and any required API-origin or CORS settings; route-code changes
are not required for the hostname alone.
The existing Express SPA fallback in `server/index.js` serves the application
for direct requests to these routes.
