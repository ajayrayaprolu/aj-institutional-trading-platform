// lib/livetest.mjs - READ-ONLY live end-to-end test of a broker against the RUNNING AlgoHomes server.
// It signs in with your own browser session cookie (aj_session), so it exercises exactly what the UI uses:
//   status -> connect (login with the saved credentials) -> symbol master -> symbol search -> history candles
//   -> option expiries/contracts -> live ticks through /ws/market -> account/funds -> execution session health.
// It NEVER places, modifies or cancels an order.
import fs from "node:fs";
import path from "node:path";
import WebSocket from "ws";

const HINTS = {
  NOT_CONFIGURED: "Save the broker credentials first: Integrations & Settings -> broker card -> Configure -> Save.",
  credentials_not_configured: "Save the broker credentials first: Integrations & Settings -> broker card -> Configure -> Save.",
  BAD_CREDENTIALS: "The broker rejected the saved credentials. Re-enter them (a Dhan access token lasts 24h - paste a fresh one).",
  TOKEN_EXPIRED: "The saved access token expired. Paste a fresh token on the broker card (or save PIN + TOTP secret for automatic login).",
  SESSION_EXPIRED: "The broker session expired. Click the broker's refresh icon in the header, then re-run the test.",
  DATA_API_NOT_SUBSCRIBED: "Market data is not enabled on the broker account (e.g. Dhan needs the Data API subscription).",
  RATE_LIMITED: "The broker rate-limited the call. Wait a few seconds and re-run.",
  session_unavailable: "Your user has no access to this broker. Ask the admin to grant it (Admin Access page).",
};
const hint = (code) => HINTS[code] ?? null;

function istNow() { const p = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", weekday: "short", hour: "2-digit", minute: "2-digit", hour12: false }).formatToParts(new Date()).map((x) => [x.type, x.value])); return { day: p.weekday, mins: Number(p.hour) * 60 + Number(p.minute) }; }
const marketOpen = () => { const n = istNow(); return !["Sat", "Sun"].includes(n.day) && n.mins >= 9 * 60 + 15 && n.mins <= 15 * 60 + 30; };

export function readEnvPort(root) {
  try { const m = fs.readFileSync(path.join(root, ".env"), "utf8").match(/^\s*PORT\s*=\s*"?(\d+)"?/m); return m ? m[1] : null; } catch { return null; }
}

async function probe(base) {
  try { const r = await fetch(base, { signal: AbortSignal.timeout(4000) }); return r.status > 0; } catch { return false; }
}
export async function resolveBase(input, port) {
  if (input && /^https?:\/\//.test(input)) return input.replace(/\/+$/, "");
  const p = input || port || "5000";
  process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0"; // localhost only (self-signed certificates)
  for (const scheme of ["https", "http"]) { const b = `${scheme}://localhost:${p}`; if (await probe(b)) return b; }
  return null;
}

export async function runLiveTest({ id, label, base, cookie }) {
  const results = [];
  const add = (name, status, detail = "", help = null) => { results.push({ name, status, detail, help }); const icon = { PASS: "PASS", FAIL: "FAIL", WARN: "WARN", SKIP: "SKIP" }[status]; console.log(`  [${icon}] ${name}${detail ? ` - ${detail}` : ""}`); if (help) console.log(`         -> ${help}`); };
  const call = async (method, urlPath, body) => {
    try {
      const r = await fetch(`${base}${urlPath}`, { method, headers: { Cookie: `aj_session=${cookie}`, Accept: "application/json", ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(45000) });
      let json = null; try { json = await r.json(); } catch { /* not json */ }
      return { status: r.status, json };
    } catch (e) { return { status: 0, json: null, error: e?.message ?? String(e) }; }
  };
  const codeOf = (r) => r.json?.code ?? r.json?.reason ?? r.json?.status ?? null;
  const why = (r) => `HTTP ${r.status}${r.error ? ` (${r.error})` : ""}${codeOf(r) ? ` ${codeOf(r)}` : ""}${r.json?.message ? `: ${String(r.json.message).slice(0, 110)}` : ""}`;

  // 1. who am I + broker status
  let st = await call("GET", `/api/${id}/status`);
  if (st.status === 0) { add("Server reachable", "FAIL", st.error ?? "no response", "Is the server running? Start it, then run the test again."); return summarize(results, label); }
  if (st.status === 401) { add("Signed in with your session cookie", "FAIL", why(st), "The aj_session cookie is missing/expired. Log in to the app in your browser and copy it again."); return summarize(results, label); }
  if (st.status === 404) { add(`${label} routes exist (/api/${id}/status)`, "FAIL", "HTTP 404", "Restart the server - the routes are only registered at startup."); return summarize(results, label); }
  add("Signed in with your session cookie", "PASS");
  add(`${label} status`, st.status === 200 ? "PASS" : "FAIL", st.status === 200 ? `${st.json?.status} (configured=${st.json?.configured}, loggedIn=${st.json?.loggedIn})` : why(st), hint(codeOf(st)));

  // 2. connect (logs in with the SAVED credentials; this is what the header refresh icon does)
  if (!st.json?.loggedIn) {
    if (!st.json?.configured) { add(`${label} connect`, "FAIL", "no credentials saved for your account", hint("NOT_CONFIGURED")); return summarize(results, label); }
    const c = await call("POST", `/api/${id}/connect`);
    add(`${label} connect (login with saved credentials)`, c.json?.success ? "PASS" : "FAIL", c.json?.success ? `token valid ~${c.json.minutesRemaining ?? "?"} min` : why(c), hint(codeOf(c)));
    if (!c.json?.success) return summarize(results, label);
  } else add(`${label} connect`, "PASS", `already connected, ~${st.json.minutesRemaining} min of token left`);

  // 3. symbol master
  let diag = await call("GET", `/api/${id}/symbols/diagnostics`);
  const findKey = (o, k, depth = 0) => { if (!o || typeof o !== "object" || depth > 4) return undefined; if (typeof o[k] === "boolean") return o[k]; for (const v of Object.values(o)) { const r = findKey(v, k, depth + 1); if (r !== undefined) return r; } return undefined; };
  const loaded = (d) => findKey(d.json, "loaded");
  if (diag.status === 200 && !loaded(diag)) { await call("POST", `/api/${id}/symbols/refresh`); diag = await call("GET", `/api/${id}/symbols/diagnostics`); }
  add("Symbol master (instrument list) loaded", diag.status === 200 && loaded(diag) === true ? "PASS" : diag.status === 200 && loaded(diag) === undefined ? "WARN" : "FAIL", diag.status === 200 ? JSON.stringify(diag.json).slice(0, 120) : why(diag));

  // 4. symbol search
  const s1 = await call("GET", `/api/${id}/symbols/search?q=NIFTY&limit=20`), s2 = await call("GET", `/api/${id}/symbols/search?q=RELIANCE&limit=10`);
  const idx = (s1.json?.results ?? []).find((r) => /INDEX/i.test(r.type ?? "") || /IDX$/.test(r.exchange ?? "")) ?? s1.json?.results?.[0];
  const eq = s2.json?.results?.[0];
  add("Symbol search: NIFTY index", idx ? "PASS" : "FAIL", idx ? `${idx.symbol} (${idx.name ?? idx.tradingSymbol})` : why(s1));
  add("Symbol search: RELIANCE equity", eq ? "PASS" : "WARN", eq ? `${eq.symbol} (${eq.name ?? eq.tradingSymbol})` : "no result");

  // 5. history candles
  for (const [lbl, sym] of [["index", idx?.symbol], ["equity", eq?.symbol]]) {
    if (!sym) { add(`History candles (${lbl})`, "SKIP", "no symbol"); continue; }
    const h = await call("GET", `/api/${id}/history?symbol=${encodeURIComponent(sym)}&timeframe=5m`);
    const n = h.json?.candles?.length ?? 0, last = h.json?.candles?.[n - 1];
    add(`History candles 5m (${lbl} ${sym})`, n > 0 ? "PASS" : "FAIL", n > 0 ? `${n} candles, last close ${last?.close} @ ${last?.time ? new Date(last.time * 1000).toISOString() : "?"}` : why(h), hint(h.json?.reason ?? h.json?.code));
  }

  // 6. options
  const ex = await call("GET", `/api/${id}/options/expiries?underlying=NIFTY`);
  const exp0 = ex.json?.expiries?.[0];
  add("Option expiries (NIFTY)", exp0 ? "PASS" : "FAIL", exp0 ? ex.json.expiries.join(", ") : why(ex));
  if (exp0) {
    const oc = await call("GET", `/api/${id}/options/search?underlying=NIFTY&expiry=${encodeURIComponent(exp0)}&type=CE&limit=3`);
    const list = oc.json?.contracts ?? oc.json?.results ?? [];
    add("Option contracts (NIFTY CE)", list.length ? "PASS" : "FAIL", list.length ? `${list.length} contracts, e.g. ${list[0].tradingSymbol ?? list[0].symbol ?? list[0].customSymbol}` : why(oc));
  }

  // 7. live ticks through the app's own websocket (what the charts use)
  const sym = idx?.symbol;
  if (!sym) add("Live ticks via /ws/market", "SKIP", "no index symbol");
  else {
    const res = await new Promise((resolve) => {
      const wsUrl = base.replace(/^http/, "ws") + "/ws/market";
      const ws = new WebSocket(wsUrl, { headers: { Cookie: `aj_session=${cookie}`, Origin: base }, rejectUnauthorized: false });
      let subscribed = false, quote = null; const done = (r) => { try { ws.close(); } catch { /* ignore */ } resolve(r); };
      const timer = setTimeout(() => done({ subscribed, quote }), 25000);
      ws.on("open", () => ws.send(JSON.stringify({ action: "subscribe", requestId: "aj-livetest", provider: id, symbol: sym })));
      ws.on("message", (raw) => { try { const m = JSON.parse(raw.toString()); if (m.type === "subscribed") subscribed = true; else if (m.type === "quote") { quote = m; clearTimeout(timer); done({ subscribed, quote }); } else if (m.type === "error") { clearTimeout(timer); done({ subscribed, error: m.error ?? m.message }); } } catch { /* ignore */ } });
      ws.on("error", (e) => { clearTimeout(timer); done({ subscribed, error: e.message }); });
      ws.on("close", () => { clearTimeout(timer); });
    });
    if (res.quote) add(`Live ticks via /ws/market (${sym})`, "PASS", `ltp ${res.quote.ltp ?? res.quote.lastPrice ?? JSON.stringify(res.quote).slice(0, 80)}`);
    else if (res.subscribed) add(`Live ticks via /ws/market (${sym})`, marketOpen() ? "FAIL" : "WARN", marketOpen() ? "subscribed but no tick in 25s" : "subscribed OK; no tick because the market is closed right now - re-run during 09:15-15:30 IST", marketOpen() ? "Check the server log for [DHAN WS] lines and that Data APIs are enabled on the broker account." : null);
    else add(`Live ticks via /ws/market (${sym})`, "FAIL", res.error ?? "subscribe was not acknowledged", /denied|access/i.test(String(res.error)) ? hint("session_unavailable") : null);
  }

  // 8. account snapshot (funds / positions) - read only
  const acc = await call("GET", `/api/broker-readonly/${id}`);
  add("Account snapshot (funds/positions, read-only)", acc.status === 200 && acc.json?.success !== false ? "PASS" : "FAIL", acc.status === 200 ? JSON.stringify(acc.json?.account ?? acc.json).slice(0, 140) : why(acc), hint(codeOf(acc)));

  // 9. execution adapter reachability (read-only probe)
  const sh = await call("GET", `/api/execution/session-health?broker=${id}`);
  add("Execution adapter session health", sh.status === 200 && sh.json?.success ? "PASS" : sh.status === 403 ? "WARN" : "FAIL", sh.status === 200 ? `${sh.json?.session?.state ?? ""}` : why(sh), sh.status === 403 ? "Needs an admin / 'broker-config' permission - run as an admin user." : hint(codeOf(sh)));

  return summarize(results, label);
}

function summarize(results, label) {
  const c = (s) => results.filter((r) => r.status === s).length;
  console.log(`\n  ${label}: ${c("PASS")} passed, ${c("FAIL")} failed, ${c("WARN")} warnings, ${c("SKIP")} skipped`);
  console.log("  Order placement is NOT automated (it would be a real trade). Test it manually: see the README \"Placing a first test order\".");
  return c("FAIL") === 0;
}
