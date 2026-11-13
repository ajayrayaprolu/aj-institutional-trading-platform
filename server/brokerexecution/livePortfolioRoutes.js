// server/brokerexecution/livePortfolioRoutes.js  (AJ_LIVE_PORTFOLIO_V4)
// Per-user, per-broker orders / trades / positions / holdings for the Positions & Orders page.
// Scope comes from resolveBrokerSessionScope (tenant membership + broker assignment enforced). Broker traffic is capped by a
// per-user, per-broker refresh window (default 30 minutes) with in-flight de-duplication.
import express from "express";
import { getExecutionService } from "./service.js";
import { resolveBrokerSessionScope } from "./scopedBrokerSessions.js";
import { createExecutionGateStore } from "./executionGateStore.js";

const BROKERS = new Set(["fyers", "indstocks", "aliceblue", "zerodha"]);
const GATE_BROKERS = new Set(["fyers", "indstocks", "aliceblue", "zerodha"]);
const executionGateStore = createExecutionGateStore();
const TTL_MS = Math.max(60_000, Number(process.env.PORTFOLIO_SYNC_TTL_MS) || 30 * 60 * 1000);
const RETRY_GAP_MS = 2 * 60 * 1000;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const inflight = new Map();    // key -> Promise (shared broker fetch)
const lastAttempt = new Map(); // key -> ms of last sync attempt
const liveCache = new Map();   // key -> { at, rows }

function fail(res, error, ctx) {
  const status = Number(error?.httpStatus) >= 400 && Number(error?.httpStatus) < 600 ? Number(error.httpStatus) : 500;
  console.warn(`[LIVE PORTFOLIO] ${ctx} failed: ${error?.code || "ERROR"} ${String(error?.message || error).slice(0, 160)}`);
  return res.status(status).json({ success: false, code: String(error?.code || "LIVE_PORTFOLIO_ERROR"), message: String(error?.message || "Request failed.") });
}

function scopeFor(req, brokerRaw) {
  const broker = String(brokerRaw ?? "").trim().toLowerCase();
  if (!BROKERS.has(broker)) throw Object.assign(new Error("A supported broker name is required."), { code: "BROKER_NOT_SUPPORTED", httpStatus: 400 });
  const s = resolveBrokerSessionScope(req, broker);
  const userId = String(s.userId);
  const tenantId = String(s.tenantId);
  return {
    broker,
    userId,
    tenantId,
    scope: { userId, tenantId, accountKey: String(s.accountKey || "primary"), credentialScope: s.credentialScope },
    accountKey: String(s.accountKey || "primary"),
  };
}

const keyOf = (c) => `${c.tenantId}|${c.userId}|${c.broker}|${c.accountKey}`;
const tag = (c) => `user=${c.userId.slice(0, 8)} tenant=${c.tenantId.slice(0, 8)} broker=${c.broker}`;
const counts = (snap) => `orders=${snap?.data?.orders?.length ?? 0} trades=${snap?.data?.trades?.length ?? 0} positions=${snap?.data?.positions?.length ?? 0}`;
const num = (v) => { const x = Number(v); return Number.isFinite(x) ? x : 0; };
const nul = (v) => (v === null || v === undefined || v === "" ? null : (Number.isFinite(Number(v)) ? Number(v) : null));
const truthy = (v) => v === true || v === 1 || String(v ?? "").trim() === "1" || String(v ?? "").toLowerCase() === "true";

// Oldest "last successful fetch" across orders / trades / positions (0 if any of them never succeeded).
function lastSuccess(snapshot) {
  const rows = Array.isArray(snapshot?.sync) ? snapshot.sync : [];
  const times = ["orders", "trades", "positions"].map((name) => {
    const t = Date.parse(rows.find((r) => r.resource === name)?.lastSuccessAt ?? "");
    return Number.isFinite(t) ? t : 0;
  });
  return Math.min(...times);
}
function cacheInfo(lastMs, extra = {}) {
  return { ttlMs: TTL_MS, lastSyncAt: lastMs ? new Date(lastMs).toISOString() : null, nextRefreshAt: lastMs ? new Date(lastMs + TTL_MS).toISOString() : null, ...extra };
}

// One shared fetch per key; cached in memory for TTL_MS.
async function cached(key, force, loader) {
  const hit = liveCache.get(key);
  if (!force && hit && Date.now() - hit.at < TTL_MS) return { ...hit, cached: true };
  let p = inflight.get(key);
  if (!p) {
    p = loader().then((rows) => { const v = { at: Date.now(), rows }; liveCache.set(key, v); return v; }).finally(() => inflight.delete(key));
    inflight.set(key, p);
  }
  const v = await p;
  return { ...v, cached: false };
}

async function indstocksAdapter(c) {
  const mod = await import("./brokers/IndstocksExecutionAdapter.js");
  const Cls = Object.values(mod).find((v) => typeof v === "function" && v.prototype && typeof v.prototype.getTrades === "function");
  if (!Cls) throw Object.assign(new Error("The INDstocks adapter is not available."), { code: "ADAPTER_UNAVAILABLE", httpStatus: 501 });
  return new Cls({ scope: { userId: c.userId, tenantId: c.tenantId, accountKey: c.accountKey } });
}

function normalizeHolding(r) {
  const totalQty = num(r.total_qty);
  const avg = num(r.avg_price);
  return {
    securityId: String(r.security_id ?? ""),
    symbol: String(r.symbol ?? ""),
    isin: String(r.isin ?? ""),
    totalQty,
    usedQty: num(r.used_qty),
    avgPrice: avg,
    t1Qty: num(r.t1_qty),
    t1AvgPrice: num(r.t1_avg_price),
    dpQty: num(r.dp_qty),
    dpAvgPrice: num(r.dp_avg_price),
    invested: Math.round(totalQty * avg * 100) / 100,
  };
}

function contractLabel(r) {
  const base = String(r.symbol ?? "");
  if (String(r.segment ?? "").toUpperCase() === "EQUITY") return base;
  const m = /^(\d{2})\/(\d{2})\/(\d{4})/.exec(String(r.drv_expiry_date ?? ""));
  const exp = m ? `${m[2]} ${MONTHS[Number(m[1]) - 1] ?? ""}` : "";
  const strike = r.drv_strike_price !== undefined && r.drv_strike_price !== null && r.drv_strike_price !== "" ? ` ${r.drv_strike_price}` : "";
  return `${base}${strike} ${r.drv_option_type ?? ""} ${exp}`.replace(/\s+/g, " ").trim();
}

function normalizePositionDetail(p) {
  const r = p?.raw ?? p ?? {};
  return {
    positionId: String(r.position_id ?? ""),
    securityId: String(r.security_id ?? ""),
    label: contractLabel(r),
    symbol: String(r.symbol ?? ""),
    segment: String(r.segment ?? ""),
    product: String(r.product ?? ""),
    exchange: String(r.exchange || p?.exchange || ""),
    instrument: String(r.drv_instrument ?? ""),
    expiry: String(r.drv_expiry_date ?? ""),
    optionType: String(r.drv_option_type ?? ""),
    strike: nul(r.drv_strike_price),
    netQty: num(r.net_qty),
    avgPrice: num(r.avg_price),
    buyQty: num(r.buy_qty), buyAvg: num(r.buy_avg),
    sellQty: num(r.sell_qty), sellAvg: num(r.sell_avg),
    realizedProfit: num(r.realized_profit),
    dayBuyQty: nul(r.day_buy_qty), daySellQty: nul(r.day_sell_qty),
    cfBuyQty: nul(r.cf_buy_qty), cfSellQty: nul(r.cf_sell_qty),
    isOpen: num(r.net_qty) !== 0,
  };
}

// Optional date window for the lists (?days=7). days=0 / missing = everything stored. Positions are never filtered.
const DAY_MS = 86_400_000;
const msOf = (v) => { const t = Date.parse(String(v ?? "")); return Number.isFinite(t) ? t : null; };
function limitDays(snapshot, daysRaw) {
  const days = Math.min(Math.max(Math.trunc(Number(daysRaw)) || 0, 0), 365);
  const orders = Array.isArray(snapshot?.data?.orders) ? snapshot.data.orders : [];
  const trades = Array.isArray(snapshot?.data?.trades) ? snapshot.data.trades : [];
  if (!days) return { shown: snapshot, range: { days: 0, totalOrders: orders.length, totalTrades: trades.length, shownOrders: orders.length, shownTrades: trades.length } };
  const since = Date.now() - days * DAY_MS - 6 * 3_600_000; // 6 h tolerance: some trade times are stored without a UTC offset
  const o = orders.filter((r) => { const t = msOf(r.orderTime ?? r.createdAt); return t === null || t >= since; });
  const t = trades.filter((r) => { const x = msOf(r.timestamp ?? r.fetchedAt); return x === null || x >= since; });
  return {
    shown: { ...snapshot, data: { ...snapshot.data, orders: o, trades: t } },
    range: { days, totalOrders: orders.length, totalTrades: trades.length, shownOrders: o.length, shownTrades: t.length },
  };
}

export function createLivePortfolioRouter() {
  const router = express.Router();
  router.use(express.json({ limit: "16kb" }));

  router.get("/ping", (req, res) => {
    try {
      const c = scopeFor(req, req.query.broker ?? "fyers");
      return res.json({ success: true, user: c.userId.slice(0, 8), tenant: c.tenantId, broker: c.broker, ttlMs: TTL_MS, at: new Date().toISOString() });
    } catch (error) { return fail(res, error, "ping"); }
  });

  // Stored, correctly scoped snapshot. Never waits on a broker.
  router.get("/snapshot", async (req, res) => {
    const t0 = Date.now();
    try {
      const c = scopeFor(req, req.query.broker);
      const service = await getExecutionService();
      const snapshot = service.getStoredSnapshot(c.broker, { scope: c.scope, accountKey: c.accountKey });
      const { shown, range } = limitDays(snapshot, req.query.days);
      console.log(`[LIVE PORTFOLIO] snapshot ${tag(c)} ${counts(snapshot)} days=${range.days} ${Date.now() - t0}ms`);
      return res.json({ success: true, ...shown, cache: cacheInfo(lastSuccess(snapshot)), range });
    } catch (error) { return fail(res, error, "snapshot"); }
  });

  // Broker refresh for THIS user. Honours the refresh window unless force is set.
  router.post("/sync", async (req, res) => {
    const t0 = Date.now();
    try {
      const c = scopeFor(req, req.body?.broker ?? req.query.broker);
      const force = truthy(req.body?.force) || truthy(req.query.force);
      const key = keyOf(c);
      const service = await getExecutionService();
      const stored = service.getStoredSnapshot(c.broker, { scope: c.scope, accountKey: c.accountKey });
      const last = lastSuccess(stored);
      const fresh = last > 0 && Date.now() - last < TTL_MS;
      const recentTry = Date.now() - (lastAttempt.get(key) ?? 0) < RETRY_GAP_MS;
      if (!force && (fresh || recentTry)) {
        const reason = fresh ? "FRESH_WITHIN_TTL" : "RECENT_ATTEMPT";
        console.log(`[LIVE PORTFOLIO] sync skipped ${tag(c)} reason=${reason} ${Date.now() - t0}ms`);
        const skippedView = limitDays(stored, req.body?.days ?? req.query.days);
        return res.json({ success: true, ...skippedView.shown, refresh: { skipped: true, reason, hasErrors: false, resources: [] }, cache: cacheInfo(last), range: skippedView.range });
      }
      let p = inflight.get(`sync|${key}`);
      if (!p) {
        lastAttempt.set(key, Date.now());
        p = service.syncSnapshot(c.broker, { force: true, scope: c.scope, accountKey: c.accountKey }).finally(() => inflight.delete(`sync|${key}`));
        inflight.set(`sync|${key}`, p);
      }
      const snapshot = await p;
      const parts = (snapshot?.refresh?.resources ?? []).map((r) => `${r.resource}:${r.status}${r.error?.code ? "!" + r.error.code : ""}`).join(" ");
      console.log(`[LIVE PORTFOLIO] sync ${tag(c)} force=${force} ${counts(snapshot)} ${parts} ${Date.now() - t0}ms`);
      const syncedView = limitDays(snapshot, req.body?.days ?? req.query.days);
      return res.json({ success: true, ...syncedView.shown, cache: cacheInfo(lastSuccess(snapshot)), range: syncedView.range });
    } catch (error) { return fail(res, error, "sync"); }
  });

  // Equity holdings (delivery / BTST / T1). INDstocks only for now.
  router.get("/holdings", async (req, res) => {
    const t0 = Date.now();
    try {
      const c = scopeFor(req, req.query.broker);
      if (c.broker !== "indstocks") return res.json({ success: true, broker: c.broker, supported: false, rows: [], message: "Holdings are currently read for INDstocks only." });
      const v = await cached(`${keyOf(c)}|holdings`, truthy(req.query.force), async () => {
        const adapter = await indstocksAdapter(c);
        const payload = await adapter.request("holdings", "/portfolio/holdings");
        const list = Array.isArray(payload) ? payload : (payload?.data ?? payload?.result ?? []);
        return (Array.isArray(list) ? list : []).map(normalizeHolding);
      });
      console.log(`[LIVE PORTFOLIO] holdings ${tag(c)} rows=${v.rows.length} cached=${v.cached} ${Date.now() - t0}ms`);
      return res.json({ success: true, broker: c.broker, supported: true, rows: v.rows, cache: cacheInfo(v.at, { cached: v.cached }) });
    } catch (error) { return fail(res, error, "holdings"); }
  });

  // Every position the broker reports (open and flat) with realized profit. INDstocks only for now.
  router.get("/positions-detail", async (req, res) => {
    const t0 = Date.now();
    try {
      const c = scopeFor(req, req.query.broker);
      if (c.broker !== "indstocks") return res.json({ success: true, broker: c.broker, supported: false, rows: [], message: "Position detail is currently read for INDstocks only." });
      const v = await cached(`${keyOf(c)}|positions`, truthy(req.query.force), async () => {
        const adapter = await indstocksAdapter(c);
        const rows = await adapter.getPositions();
        // live prices for OPEN positions only: one request per code format, inside the cached load
        const mapped = rows.map(normalizePositionDetail);
        const open = mapped.filter((r) => r.isOpen && r.securityId);
        for (const r of mapped) r.ltp = null;
        for (const prefix of ["NSE", "NFO"]) {
          const need = open.filter((r) => r.ltp === null);
          if (!need.length) break;
          try {
            const codes = need.map((r) => `${prefix}_${r.securityId}`).join(",");
            const payload = await adapter.request("quotes", `/market/quotes/ltp?scrip-codes=${codes}`);
            const data = payload?.data ?? {};
            for (const r of need) {
              const px = Number(data[`${prefix}_${r.securityId}`]?.live_price);
              if (Number.isFinite(px) && px > 0) { r.ltp = px; r.ltpCode = `${prefix}_${r.securityId}`; }
            }
          } catch { /* this code format is not accepted for these instruments - try the next one */ }
        }
        console.log(`[LIVE PORTFOLIO] ltp ${tag(c)} open=${open.length} priced=${mapped.filter((r) => r.ltp !== null).length}`);
        return mapped;
      });
      console.log(`[LIVE PORTFOLIO] positions-detail ${tag(c)} rows=${v.rows.length} open=${v.rows.filter((r) => r.isOpen).length} cached=${v.cached} ${Date.now() - t0}ms`);
      return res.json({ success: true, broker: c.broker, supported: true, rows: v.rows, cache: cacheInfo(v.at, { cached: v.cached }) });
    } catch (error) { return fail(res, error, "positions-detail"); }
  });

  // Read-only copy of the dry-run gate state (same table and answers as GET /api/execution/gate).
  router.get("/gate", (req, res) => {
    try {
      const c = scopeFor(req, req.query.broker);
      const mode = String(req.query.mode ?? "quick").trim().toLowerCase();
      if (!GATE_BROKERS.has(c.broker)) return res.status(400).json({ success: false, code: "BROKER_NOT_SUPPORTED", message: "A supported broker name is required." });
      if (!["quick", "paper"].includes(mode)) return res.status(400).json({ success: false, code: "INVALID_GATE_MODE", message: "mode must be quick or paper." });
      const pair = executionGateStore.readPair(c.scope, c.broker, c.accountKey);
      const enabled = mode === "quick" ? pair.quickEnabled : pair.paperEnabled;
      return res.json({ success: true, broker: c.broker, accountKey: c.accountKey, mode, enabled, ...pair });
    } catch (error) { return fail(res, error, "gate"); }
  });

  return router;
}

export default createLivePortfolioRouter;
