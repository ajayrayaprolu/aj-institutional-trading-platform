# Broker integration orchestrator

Adds a new broker to AlgoHomes end to end (backend + frontend + execution), with backup and automatic rollback.

    node server\utils\brokerintegration\newbrokerintegration.mjs plan Dhan        # dry run, writes nothing
    node server\utils\brokerintegration\newbrokerintegration.mjs apply Dhan       # asks inputs, backs up, wires, verifies (incl. npm run build)
    node server\utils\brokerintegration\newbrokerintegration.mjs rollback Dhan    # restores the latest backup (or add a tag)
    node server\utils\brokerintegration\newbrokerintegration.mjs test Dhan        # live read-only end-to-end test against your RUNNING server
    node server\utils\brokerintegration\newbrokerintegration.mjs list

No options. Root = folder containing /server and /src; configs = server\utils\brokerintegration\brokersconfig\; backups = .broker-integration-backups\.

## What it does
1. **Discover** - reads `server/utils/brokersconfig/<broker>/` (plugin.json, api/auth_api.py, baseurl.py, data.py, order_api.py,
   database/master_contract_db.py, streaming/*) and lists endpoints, auth flow and the inputs the user must enter.
2. **Ask** - confirms display name, header icon text, accent colour and each credential field (add/remove/relabel).
3. **Backup** - every file it will touch is copied to `.broker-integration-backups/<broker>/<tag>/files/` with a manifest.
4. **Scaffold** - `server/<id>/` with the same names as `server/indstocks/`: token.js, websocket.js, history.js, symbolMaster.js,
   <Name>Feed.js, <Name>ContractDatabase.js, <Name>CandleDatabase.js, optionsRoute.js, equitySearchRoute.js, data/;
   plus brokerexecution/brokers/<Name>ExecutionAdapter.js, brokerexecution/<id>OrderMapping.js, oiProfile/<id>Oi.js.
5. **Wire** - mirrors every place INDstocks (the reference broker) is wired: server/index.js (imports, feed registration,
   routes, startup init), brokerexecution (service, routes, resolvers, read-only account, credential whitelist), feeds, oiProfile,
   strategyBots, auth lists, and the frontend (App.tsx, AjAlgoHomes.tsx, SymbolSelector, ChartWindow, master header + CSS,
   Integrations & Settings card, settings utility page).
6. **Verify** - `node --check`, import link check (named imports exist), `tsc -b` compared to the pre-run baseline.
   Any NEW problem restores the exact pre-run state automatically.

## Limits
* Max 5 brokers per instance (enforced). Replacing a broker is a separate swap run.
* A broker needs a curated profile `specs/<id>.json` + API templates (auth/feed/history/orders differ per broker).
  `dhan` is curated. For others `apply` writes `specs/<id>.draft.json` with everything discovered from brokersconfig.
* `server/utils/**` ops scripts (Sync-CandleHistory, po_*, allbrokersstatus...) are NOT edited - wire manually if you use them for the new broker.

## Testing a new broker end to end
After `apply` succeeds and the server is restarted:

1. **Save credentials**: Integrations & Settings -> broker card -> Configure -> fill the fields -> Save.
   *Dhan:* Client ID + Access token (web.dhan.co -> profile -> DhanHQ Trading APIs -> generate token, valid 24h), or Client ID + PIN +
   TOTP secret (enable TOTP in the same Dhan page and copy the secret) for automatic daily login. No login popup/callback is needed.
2. **Connect**: click the broker's refresh icon in the master header (same as INDstocks). The tab shows Connected when it works.
3. **Run the live test** (server must be running, you must be logged in to the app in your browser):

       node server\utils\brokerintegration\newbrokerintegration.mjs test Dhan

   It asks for the server address and your `aj_session` cookie (browser F12 -> Application -> Cookies -> aj_session -> Value) and checks:
   status -> login with saved credentials -> instrument list -> symbol search -> history candles -> option expiries/contracts ->
   **live ticks through /ws/market** -> account funds/positions -> execution adapter health. Each failure prints what to fix.
   It is read-only and never places an order. Live ticks only flow 09:15-15:30 IST (outside that you get a WARN, not a FAIL).

## Placing a first test order (manual, on purpose)
Order placement is never automated because it is a real trade. For Dhan: whitelist your server's static IP on web.dhan.co first
(orders from any other IP are rejected). Then in the app use the smallest quantity, a LIMIT price far from the market, confirm the order
appears in Positions & Orders, then cancel it. Try the app's paper mode first if you want zero risk.
