// File : src/pages/PositionsOrdersPage.tsx
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent } from "react";
import { useTheme } from "../theme/ThemeContext";
import { getClientMarketSession } from "../utils/MarketSession";

type Broker = "fyers" | "indstocks" | "aliceblue" | "zerodha" | "dhan";
type Tab = "positions" | "orders" | "history" | "trades" | "performance";
type AnyRow = Record<string, unknown>;
type PaperSnapshot = {
  success: boolean;
  broker?: Broker;
  data: {
    orders: AnyRow[];
    trades: AnyRow[];
    positions: AnyRow[];
    pnl?: AnyRow;
  };
};
type Snapshot = {
  success: boolean; broker: Broker; readOnly?: boolean; source?: string; message?: string;
  returnedAt?: string; data: { orders: AnyRow[]; trades: AnyRow[]; positions: AnyRow[]; pnl?: AnyRow };
  sync?: AnyRow[]; refresh?: AnyRow; liveOrderSubmissionEnabled?: boolean;
  range?: { days?: number; totalOrders?: number; totalTrades?: number; shownOrders?: number; shownTrades?: number };
};
const tabs: { id: Tab; label: string; description: string }[] = [
  { id: "positions", label: "Positions", description: "Current broker and Paper Trade positions, labelled by mode." },
  { id: "orders", label: "Orders", description: "Working broker and Paper Trade orders, grouped by date." },
  { id: "trades", label: "Trade Book", description: "Broker fills and Paper Trade simulation fills, grouped by date." },
  { id: "history", label: "Order History", description: "Broker and Paper Trade order history, grouped by date." },
  { id: "performance", label: "P&L & Performance", description: "Broker-reported values and explicitly labelled estimates." },
];
const money = (v: unknown) => {
  const n = Number(v);
  return v === null || v === undefined || v === "" || !Number.isFinite(n) ? "—" :
    new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 2 }).format(n);
};
const dateTime = (v: unknown) => {
  if (!v) return "—";
  const d = new Date(String(v));
  return Number.isNaN(d.getTime()) ? String(v) : d.toLocaleString("en-IN");
};
const text = (v: unknown) => v === null || v === undefined || v === "" ? "—" : String(v);
const normalizeOrderStatus = (s: unknown) => {
  const value = String(s ?? "").trim().toUpperCase().replace(/[ -]+/g, "_");
  if (["COMPLETE", "COMPLETED", "TRADED", "EXECUTED", "FULLY_FILLED"].includes(value)) return "FILLED";
  if (["CANCELED", "CANCEL", "CANCEL_REQUESTED", "CANCEL_PENDING"].includes(value)) return "CANCELLED";
  if (["REJECT", "FAILED", "ERROR"].includes(value)) return "REJECTED";
  if (["TIMEOUT", "TIMED_OUT"].includes(value)) return "EXPIRED";
  if (["PARTIAL", "PARTIALLY_TRADED", "PARTIALLY_FILLED"].includes(value)) return "PARTIALLY_FILLED";
  return value;
};
const terminal = (s: unknown) => ["FILLED", "CANCELLED", "REJECTED", "EXPIRED"].includes(normalizeOrderStatus(s));
const orderDateKey = (value: unknown) => {
  if (!value) return "undated";
  const d = new Date(String(value));
  if (!Number.isFinite(d.getTime())) return "undated";
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
};
const orderDateLabel = (key: string) => key === "undated" ? "Date unavailable" :
  new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", year: "numeric" }).format(new Date(`${key}T00:00:00+05:30`));

export default function PositionsOrdersPage() {
  const { theme } = useTheme();
  const light = theme === "light";
  const [broker, setBroker] = useState<Broker>(() =>
    new URLSearchParams(window.location.search).get("feed")?.toLowerCase() === "indstocks" ? "indstocks" :
    new URLSearchParams(window.location.search).get("feed")?.toLowerCase() === "aliceblue" ? "aliceblue" :
    new URLSearchParams(window.location.search).get("feed")?.toLowerCase() === "zerodha" ? "zerodha" :
    "fyers"
  );
  const [tab, setTab] = useState<Tab>("positions");
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [paperSnapshot, setPaperSnapshot] = useState<PaperSnapshot | null>(null);
  const snapshotRequestRef = useRef(0);
  const [account, setAccount] = useState<AnyRow | null>(null);
  const [accountError, setAccountError] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [rangeDays, setRangeDays] = useState(7);
  const [modeFilter, setModeFilter] = useState("ALL");
  const [paperMode, setPaperMode] = useState(false);
  const [paperMessage, setPaperMessage] = useState("");
  const [symbol, setSymbol] = useState("NSE:RELIANCE");
  const [exchange, setExchange] = useState("NSE");
  const paperMarketStatus = getClientMarketSession(exchange);
  const paperMarketOpen = paperMarketStatus.isOpen;
  const marketMessage = paperMarketStatus.message;
  const [product, setProduct] = useState("MIS");
  const [side, setSide] = useState("BUY");
  const [orderType, setOrderType] = useState("MARKET");
  const [quantity, setQuantity] = useState("1");
  const [limitPrice, setLimitPrice] = useState("");
  const [triggerPrice, setTriggerPrice] = useState("");
  const [creatingPaper, setCreatingPaper] = useState(false);

  const border = light ? "#d7e0ea" : "rgba(148,163,184,.18)";
  const muted = light ? "#64748b" : "#94a3b8";
  const panel: CSSProperties = { border: `1px solid ${border}`, borderRadius: 14, padding: 18, background: light ? "#fff" : "rgba(15,23,42,.72)", minWidth: 0 };
  const button: CSSProperties = { border: `1px solid ${border}`, borderRadius: 8, padding: "9px 12px", background: light ? "#fff" : "rgba(15,23,42,.75)", color: "inherit", cursor: "pointer", fontWeight: 650, fontSize: 12 };
  const field: CSSProperties = { width: "100%", boxSizing: "border-box", padding: "9px 10px", border: `1px solid ${border}`, borderRadius: 8, background: light ? "#fff" : "#0b1220", color: "inherit", minWidth: 0 };

  // Read one persisted, account-scoped snapshot endpoint. Do not issue a
  // second fallback request that can double the wait and replace the first
  // useful error with a second timeout.
  const loadSnapshot = useCallback(async () => {
    const requestId = ++snapshotRequestRef.current;
    const requestedBroker = broker;
    setLoading(true);
    setError("");
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 12_000);
    try {
      const response = await fetch(
        `/api/live-portfolio/snapshot?broker=${encodeURIComponent(requestedBroker)}`,
        {
          credentials: "include",
          headers: { Accept: "application/json" },
          cache: "no-store",
          signal: controller.signal,
        },
      );
      const payload = await response.json().catch(() => null);
      if (requestId !== snapshotRequestRef.current) return;
      if (!response.ok || payload?.success !== true || !payload?.data ||
          !Array.isArray(payload.data.orders) || !Array.isArray(payload.data.trades) ||
          !Array.isArray(payload.data.positions)) {
        throw new Error(payload?.message || "Saved broker report is temporarily unavailable.");
      }
      if (payload?.broker && String(payload.broker).toLowerCase() !== requestedBroker) {
        throw new Error("The saved report belongs to a different broker account.");
      }
      setSnapshot(payload as Snapshot);
      setError("");
    } catch {
      if (requestId !== snapshotRequestRef.current) return;
      // Preserve the last-good snapshot and retry silently. Transport timeouts
      // are diagnostics, not report content for the trading dashboard.
    } finally {
      window.clearTimeout(timeout);
      if (requestId === snapshotRequestRef.current) setLoading(false);
    }
  }, [broker]);
  const loadPaperSnapshot = useCallback(async () => {
    try {
      const response = await fetch(`/api/execution/paper/snapshot?broker=${encodeURIComponent(broker)}&accountKey=primary`, {
        credentials: "include", headers: { Accept: "application/json" }, cache: "no-store",
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok || payload?.success !== true || !payload?.data) throw new Error(payload?.message || "Paper ledger unavailable.");
      setPaperSnapshot(payload);
    } catch {
      // Keep the last successfully loaded Paper Trade snapshot visible.
      // A transient ledger timeout is retried by the background poll.
    }
  }, [broker]);

  useEffect(() => {
    let stopped = false;
    let timer: number | undefined;
    const poll = async () => {
      if (!stopped) await loadPaperSnapshot();
      if (!stopped) timer = window.setTimeout(poll, 60_000);
    };
    void poll();
    return () => { stopped = true; if (timer !== undefined) window.clearTimeout(timer); };
  }, [loadPaperSnapshot]);

  // Refresh is asynchronous: the server returns the last-good snapshot immediately
  // and performs broker reconciliation in the background. Polling never blocks
  // the report tables and a slow broker cannot cause a 45-second page hang.
  const refreshBrokerSnapshot = useCallback(async () => {
    const requestId = ++snapshotRequestRef.current;
    const requestedBroker = broker;
    setLoading(true);
    setError("");

    const readSnapshot = async () => {
      const controller = new AbortController();
      const timeout = window.setTimeout(() => controller.abort(), 5_000);
      try {
        const response = await fetch(
          `/api/live-portfolio/snapshot?broker=${encodeURIComponent(requestedBroker)}&days=${encodeURIComponent(String(rangeDays))}`,
          { credentials: "include", headers: { Accept: "application/json" }, cache: "no-store", signal: controller.signal },
        );
        const payload = await response.json().catch(() => null);
        if (!response.ok || payload?.success !== true || !payload?.data ||
            !Array.isArray(payload.data.orders) || !Array.isArray(payload.data.trades) ||
            !Array.isArray(payload.data.positions)) {
          throw new Error(payload?.message || `Stored snapshot failed (${response.status}).`);
        }
        if (String(payload.broker ?? "").toLowerCase() !== requestedBroker) {
          throw new Error(`Snapshot broker mismatch: expected ${requestedBroker.toUpperCase()}.`);
        }
        return payload as Snapshot;
      } finally {
        window.clearTimeout(timeout);
      }
    };

    try {
      const controller = new AbortController();
      const timeout = window.setTimeout(() => controller.abort(), 12_000);
      let accepted: Snapshot | null = null;
      try {
        const response = await fetch("/api/live-portfolio/sync", {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json", Accept: "application/json" },
          body: JSON.stringify({ broker: requestedBroker, days: rangeDays, force: true }),
          signal: controller.signal,
        });
        accepted = await response.json().catch(() => null) as Snapshot | null;
        if (!response.ok || accepted?.success !== true || !accepted?.data ||
            !Array.isArray(accepted.data.orders) || !Array.isArray(accepted.data.trades) ||
            !Array.isArray(accepted.data.positions)) {
          throw new Error(accepted?.message || `Broker refresh could not be started (${response.status}).`);
        }
      } finally {
        window.clearTimeout(timeout);
      }

      if (requestId !== snapshotRequestRef.current) return;
      setSnapshot(accepted);
      const deadline = Date.now() + 20_000;
      let latest = accepted;
      while (Date.now() < deadline) {
        if (requestId !== snapshotRequestRef.current) return;
        const status = latest.refresh as AnyRow | undefined;
        if (status && status.pending === false) break;
        await new Promise((resolve) => window.setTimeout(resolve, 1_000));
        latest = await readSnapshot();
        if (requestId !== snapshotRequestRef.current) return;
        setSnapshot(latest);
      }

      // A refresh may still be running or may fail for one resource. Keep the
      // accepted/last-good snapshot visible and do not replace the report with
      // a timeout/status banner. The user can request another refresh later.
      setError("");
    } catch {
      if (requestId !== snapshotRequestRef.current) return;
      // Keep the currently rendered last-good snapshot. A later manual refresh
      // can retry reconciliation; do not show a timeout banner in the report.
      try {
        const latest = await readSnapshot();
        if (requestId === snapshotRequestRef.current) setSnapshot(latest);
      } catch { /* keep the snapshot already rendered */ }
      setError("");
    } finally {
      if (requestId === snapshotRequestRef.current) setLoading(false);
    }
  }, [broker, rangeDays]);
  const loadAccount = useCallback(async () => {
    setAccountError("");
    try {
      const r = await fetch(`/api/broker-readonly/${encodeURIComponent(broker)}`, {
        credentials: "include", headers: { Accept: "application/json" }, cache: "no-store",
      });
      const p = await r.json().catch(() => null);
      if (!r.ok || p?.success !== true) throw new Error(p?.message || `Account funds request failed (${r.status}).`);
      setAccount(p.account ?? null);
    } catch (e) {
      setAccount(null);
      setAccountError(e instanceof Error ? e.message : "Account balance unavailable.");
    }
  }, [broker]);

  useEffect(() => {
    const refreshAfterChartOrder = (event: Event) => {
      const orderEvent = event as CustomEvent<{ broker?: string }>;
      if (orderEvent.detail?.broker?.toLowerCase() !== broker) return;
      void Promise.all([refreshBrokerSnapshot(), loadAccount(), loadPaperSnapshot()]);
    };
    window.addEventListener("aj:execution-order-updated", refreshAfterChartOrder);
    return () => window.removeEventListener("aj:execution-order-updated", refreshAfterChartOrder);
  }, [broker, refreshBrokerSnapshot, loadAccount, loadPaperSnapshot]);


  // The master header is the single broker selector. This page only follows ?feed=.
  useEffect(() => {
    const readMasterBroker = () => {
      const value = new URLSearchParams(window.location.search).get("feed")?.toLowerCase();
      if (value === "fyers" || value === "indstocks" || value === "aliceblue" || value === "zerodha" || value === "dhan") {
        snapshotRequestRef.current += 1;
        setSnapshot(null);
        setPaperSnapshot(null);
        setAccount(null);
        setBroker(value as Broker);
      }
    };
    readMasterBroker();
    window.addEventListener("popstate", readMasterBroker);
    window.addEventListener("aj:broker-change", readMasterBroker as EventListener);
    return () => {
      window.removeEventListener("popstate", readMasterBroker);
      window.removeEventListener("aj:broker-change", readMasterBroker as EventListener);
    };
  }, []);

  // Initial page load is a fast read of the persisted broker snapshot only.
  // Broker reconciliation runs only when the user explicitly clicks Refresh.
  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadSnapshot();
      void loadAccount();
      void loadPaperSnapshot();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadSnapshot, loadAccount, loadPaperSnapshot]);
  // If the first persisted snapshot read is temporarily unavailable, retry it
  // quietly until the first good snapshot arrives. Never turn a timeout into
  // a user-facing report error or clear a previously loaded snapshot.
  useEffect(() => {
    if (snapshot) return;
    const retry = window.setTimeout(() => { void loadSnapshot(); }, 5_000);
    return () => window.clearTimeout(retry);
  }, [snapshot, loadSnapshot]);

  // Explicit row annotations prevent TypeScript from narrowing spread records
  // to { reportMode: string } and preserve the broker adapter's dynamic fields.
  const brokerOrders: AnyRow[] = useMemo(() => (snapshot?.data?.orders ?? []).map((o: AnyRow): AnyRow => ({
    ...o, reportMode: /^(AJQT-|CHART-QUICK-|AJ53-)/i.test(String(o.clientRequestId ?? "")) ? "QT" : "NORMAL",
  })), [snapshot?.data?.orders]);
  const paperOrders: AnyRow[] = useMemo(
    () => (paperSnapshot?.data?.orders ?? []).map((o: AnyRow): AnyRow => ({ ...o, reportMode: "PT" })),
    [paperSnapshot?.data?.orders],
  );
  const orders: AnyRow[] = useMemo(() => [...brokerOrders, ...paperOrders], [brokerOrders, paperOrders]);
  const orderModeById = useMemo(() => {
    const result = new Map<string, string>();
    for (const order of brokerOrders) {
      if (order.brokerOrderId) result.set(String(order.brokerOrderId), String(order.reportMode));
    }
    return result;
  }, [brokerOrders]);
  const trades: AnyRow[] = useMemo(() => [
    ...(snapshot?.data?.trades ?? []).map((t: AnyRow): AnyRow => ({ ...t, reportMode: orderModeById.get(String(t.brokerOrderId ?? "")) ?? "NORMAL" })),
    ...(paperSnapshot?.data?.trades ?? []).map((t: AnyRow): AnyRow => ({ ...t, reportMode: "PT" })),
  ], [snapshot?.data?.trades, paperSnapshot?.data?.trades, orderModeById]);
  const brokerPositions: AnyRow[] = (snapshot?.data?.positions ?? []).map((position: AnyRow): AnyRow => {
    const related = brokerOrders.filter((order: AnyRow) => String(order.symbol).toUpperCase() === String(position.symbol).toUpperCase() && String(order.exchange).toUpperCase() === String(position.exchange).toUpperCase());
    const quick = related.some((order) => order.reportMode === "QT");
    const normal = related.some((order) => order.reportMode === "NORMAL");
    return { ...position, reportMode: quick && normal ? "MIXED" : quick ? "QT" : "NORMAL" };
  });
  const paperPositions: AnyRow[] = (paperSnapshot?.data?.positions ?? []).map((position: AnyRow): AnyRow => ({
    ...position, ltp: position.lastPrice, pnl: position.unrealizedPnl, pnlSource: "PAPER_SIMULATION", reportMode: "PT",
  }));
  const positions: AnyRow[] = [...brokerPositions, ...paperPositions];
  const pnl = snapshot?.data?.pnl ?? {};
  const [pageLoadedAt, setPageLoadedAt] = useState(0);
  useEffect(() => {
    const timer = window.setTimeout(() => setPageLoadedAt(Date.now()), 0);
    return () => window.clearTimeout(timer);
  }, []);
  const rangeCutoff = rangeDays > 0 && pageLoadedAt > 0 ? pageLoadedAt - rangeDays * 86_400_000 : 0;
  const inDateRange = useCallback((value: unknown) => rangeDays === 0 || (Number.isFinite(Date.parse(String(value ?? ""))) && Date.parse(String(value ?? "")) >= rangeCutoff), [rangeDays, rangeCutoff]);
  const visibleOrders = useMemo(() => orders.filter((o) => {
    const matchesSearch = !search || [o.symbol, o.brokerOrderId, o.status, o.side, o.product].some((v) => String(v ?? "").toLowerCase().includes(search.toLowerCase()));
    const matchesStatus = statusFilter === "ALL" || normalizeOrderStatus(o.status) === statusFilter;
    const matchesDate = inDateRange(o.orderTime ?? o.createdAt);
    const matchesMode = modeFilter === "ALL" || o.reportMode === modeFilter;
    return matchesSearch && matchesStatus && matchesDate && matchesMode;
  }), [orders, search, statusFilter, modeFilter, inDateRange]);
  const activeOrders = visibleOrders.filter((o) => !terminal(o.status));
  const shownOrders = tab === "orders" ? activeOrders : visibleOrders;
  const visibleTrades = useMemo(() => trades.filter((t) =>
    inDateRange(t.timestamp ?? t.tradeTime) &&
    (modeFilter === "ALL" || t.reportMode === modeFilter) &&
    (!search || [t.symbol, t.brokerTradeId, t.tradeKey, t.side].some((v) => String(v ?? "").toLowerCase().includes(search.toLowerCase())))
  ), [trades, modeFilter, search, inDateRange]);
  const visiblePositions = positions.filter((p) => (modeFilter === "ALL" || p.reportMode === modeFilter) &&
    (!search || [p.symbol, p.exchange, p.product].some((v) => String(v ?? "").toLowerCase().includes(search.toLowerCase()))));


  const createPaperOrder = useCallback(async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!paperMode) {
      setPaperMessage("Open the Paper Order Form first.");
      return;
    }
    if (!paperMarketOpen) {
      setPaperMessage(`Paper order not recorded. ${marketMessage}`);
      return;
    }
    setCreatingPaper(true); setPaperMessage("");
    try {
      const requestId = typeof crypto !== "undefined" && "randomUUID" in crypto
        ? crypto.randomUUID() : `paper-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
      const payload: AnyRow = {
        broker, dryRun: true, symbol: symbol.trim(), exchange, product, side, orderType,
        quantity: Number(quantity), clientRequestId: requestId,
      };
      if (orderType === "LIMIT") payload.limitPrice = Number(limitPrice);
      if (orderType === "SL" || orderType === "SL-M") payload.triggerPrice = Number(triggerPrice);
      const r = await fetch("/api/execution/orders", {
        method: "POST", credentials: "include",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify(payload),
      });
      const p = await r.json().catch(() => null);
      if (!r.ok || p?.success !== true) throw new Error(p?.message || `Paper order failed (${r.status}).`);
      setPaperMessage(`Paper intent recorded locally (${p.order?.status ?? "DRY_RUN"}). No broker order was sent.`);
      setTab("history");
      await loadSnapshot();
    } catch (e) { setPaperMessage(e instanceof Error ? e.message : "Could not create paper intent."); }
    finally { setCreatingPaper(false); }
  }, [broker, paperMode, paperMarketOpen, marketMessage, symbol, exchange, product, side, orderType, quantity, limitPrice, triggerPrice, loadSnapshot]);

  const columns: Record<Exclude<Tab, "performance">, string[]> = {
    positions: ["Symbol", "Mode", "Exchange", "Product", "Net qty", "Average", "LTP", "P&L", "P&L source"],
    orders: ["Time", "Order ID", "Symbol", "Mode", "Side", "Type", "Qty", "Filled", "Avg fill", "Status"],
    history: ["Time", "Order ID", "Symbol", "Mode", "Side", "Qty", "Filled", "Price", "Status"],
    trades: ["Time", "Trade ID", "Symbol", "Mode", "Side", "Qty", "Fill price", "Value", "Exchange"],
  };

  function tableRows() {
    if (tab === "positions") return visiblePositions.map((r) => [r.symbol, r.reportMode, r.exchange, r.product, r.netQuantity, money(r.averagePrice), money(r.ltp), money(r.brokerReportedPnl ?? r.pnl ?? r.unrealizedPnl), r.pnlSource]);
    if (tab === "orders") return shownOrders.map((r) => [dateTime(r.orderTime), r.brokerOrderId ?? r.clientRequestId ?? r.recordKey, r.symbol, r.reportMode, r.side, r.orderType, r.quantity, r.filledQuantity, money(r.averageFillPrice ?? r.limitPrice), normalizeOrderStatus(r.status) || "UNKNOWN"]);
    if (tab === "history") return shownOrders.map((r) => [dateTime(r.orderTime), r.brokerOrderId ?? r.clientRequestId ?? r.recordKey, r.symbol, r.reportMode, r.side, r.quantity, r.filledQuantity, money(r.averageFillPrice ?? r.limitPrice), normalizeOrderStatus(r.status) || "UNKNOWN"]);
    return visibleTrades.map((r) => [dateTime(r.timestamp ?? r.tradeTime), r.brokerTradeId ?? r.tradeKey, r.symbol, r.reportMode, r.side, r.quantity, money(r.price), money(r.tradeValue), r.exchange]);
  }
  const rows = tab === "performance" ? [] : tableRows();
  const headerCols = tab === "performance" ? [] : columns[tab as Exclude<Tab, "performance">];
  const groupedOrders = (() => {
    const groups = new Map<string, AnyRow[]>();
    for (const order of shownOrders) {
      const key = orderDateKey(order.orderTime ?? order.createdAt);
      const current = groups.get(key) ?? [];
      current.push(order);
      groups.set(key, current);
    }
    return [...groups.entries()].sort(([a], [b]) => b.localeCompare(a));
  })();
  const groupedTrades = (() => {
    const groups = new Map<string, AnyRow[]>();
    for (const trade of visibleTrades) {
      const key = orderDateKey(trade.timestamp ?? trade.tradeTime);
      const current = groups.get(key) ?? [];
      current.push(trade);
      groups.set(key, current);
    }
    return [...groups.entries()].sort(([a], [b]) => b.localeCompare(a));
  })();

  return <main style={{ minHeight: "100vh", boxSizing: "border-box", padding: "0 22px 24px", color: light ? "#202938" : "#e5edf8", background: light ? "#f3f6fa" : "radial-gradient(circle at 12% 0%, rgba(37,99,235,.18), transparent 28%), #050816", fontFamily: 'Inter, ui-sans-serif, system-ui, sans-serif' }}>
    <header style={{ display: "flex", justifyContent: "flex-start", alignItems: "flex-start", gap: 18, flexWrap: "wrap", marginBottom: 12 }}>
      <div><h1 style={{ margin: "10px 0 8px", fontSize: "clamp(27px, 3vw, 38px)", letterSpacing: "-.045em", lineHeight: 1.12, fontWeight: 850 }}>Positions &amp; Orders</h1><p style={{ margin: 0, maxWidth: 800, color: muted, fontSize: 13, lineHeight: 1.7 }}>Broker account records and Paper Trade simulation records, shown independently of execution mode.</p></div>
    </header>

    <section style={{ ...panel, marginBottom: 16 }}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: 14, flexWrap: "wrap", alignItems: "center" }}>
        <div><strong>{broker.toUpperCase()} · Broker data status</strong><div style={{ color: muted, fontSize: 12, marginTop: 5 }}>{snapshot?.source ?? "Waiting for account snapshot"} · Last response: {dateTime(snapshot?.returnedAt)}</div></div>
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <button style={button} onClick={() => { void Promise.all([refreshBrokerSnapshot(), loadAccount(), loadPaperSnapshot()]); }} disabled={loading}> {loading ? "Refreshing…" : "Refresh broker data"} </button>
          <label style={{ display: "flex", alignItems: "center", gap: 7, fontSize: 12 }}><input type="checkbox" checked={paperMode} onChange={(e) => setPaperMode(e.target.checked)} /> Show Paper Order Form</label>
        </div>
      </div>
      {error && <p role="alert" style={{ color: "#f59e0b", marginBottom: 0 }}>{error}</p>}
      {paperMessage && <p role="status" style={{ color: "#38bdf8", marginBottom: 0 }}>{paperMessage}</p>}
      <p style={{ color: muted, fontSize: 11, lineHeight: 1.6, marginBottom: 0 }}>Broker records and Paper Trade ledger records are always shown together. Reports do not depend on the Quick Trade or Paper Trade switches.</p>
    </section>

    <section style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(180px,1fr))", gap: 12, marginBottom: 16 }}>
      {[
        ["Available Balance", money(account?.availableBalance ?? account?.available_balance ?? account?.availableCash ?? account?.cashAvailable), accountError || "Broker funds API"],
        ["Open Positions", positions.filter((p) => p.netQuantity !== 0).length, "Broker + PT snapshots"],
        ["Active Orders", orders.filter((o) => !terminal(o.status)).length, "Working + paper intents"],
        ["Executed Trades", trades.length, "Returned trade-book rows"],
        ["Broker P&L", money(pnl.brokerReportedPnlTotal), "Only where reported"],
      ].map(([label, value, note]) => <article key={String(label)} style={panel}><div style={{ color: muted, fontSize: 12 }}>{label}</div><div style={{ fontSize: 25, fontWeight: 850, margin: "10px 0 4px", color: light ? "var(--text-heading)" : "#60a5fa" }}>{value}</div><div style={{ color: muted, fontSize: 11 }}>{note}</div></article>)}
    </section>

    {paperMode && <form onSubmit={createPaperOrder} style={{ ...panel, marginBottom: 16 }}>
      <h2 style={{ marginTop: 0, fontSize: 17 }}>Create a paper order intent</h2>
      <p style={{ color: muted, fontSize: 12, lineHeight: 1.5 }}>Paper orders are recorded in AJ's Paper Trade ledger and may receive simulated fills using fresh market quotes. No broker order is submitted.</p>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(135px,1fr))", gap: 10 }}>
        <label style={{ fontSize: 11, color: muted }}>Symbol<input required value={symbol} onChange={(e) => setSymbol(e.target.value)} style={{ ...field, marginTop: 5 }} /></label>
        <label style={{ fontSize: 11, color: muted }}>Exchange<select value={exchange} onChange={(e) => setExchange(e.target.value)} style={{ ...field, marginTop: 5 }}><option>NSE</option><option>NFO</option><option>BSE</option><option>BFO</option><option>MCX</option></select></label>
        <label style={{ fontSize: 11, color: muted }}>Product<select value={product} onChange={(e) => setProduct(e.target.value)} style={{ ...field, marginTop: 5 }}><option>MIS</option><option>CNC</option><option>NRML</option></select></label>
        <label style={{ fontSize: 11, color: muted }}>Side<select value={side} onChange={(e) => setSide(e.target.value)} style={{ ...field, marginTop: 5 }}><option>BUY</option><option>SELL</option></select></label>
        <label style={{ fontSize: 11, color: muted }}>Order type<select value={orderType} onChange={(e) => setOrderType(e.target.value)} style={{ ...field, marginTop: 5 }}><option>MARKET</option><option>LIMIT</option><option>SL</option><option>SL-M</option></select></label>
        <label style={{ fontSize: 11, color: muted }}>Quantity<input type="number" min="1" max="1000000" step="1" required value={quantity} onChange={(e) => setQuantity(e.target.value)} style={{ ...field, marginTop: 5 }} /></label>
        {orderType === "LIMIT" && <label style={{ fontSize: 11, color: muted }}>Limit price<input type="number" min="0.01" step="0.05" required value={limitPrice} onChange={(e) => setLimitPrice(e.target.value)} style={{ ...field, marginTop: 5 }} /></label>}
        {(orderType === "SL" || orderType === "SL-M") && <label style={{ fontSize: 11, color: muted }}>Trigger price<input type="number" min="0.01" step="0.05" required value={triggerPrice} onChange={(e) => setTriggerPrice(e.target.value)} style={{ ...field, marginTop: 5 }} /></label>}
      </div>
      <button type="submit" style={{ ...button, marginTop: 12, background: "#0e7490", borderColor: "#0891b2", color: "#fff" }} disabled={creatingPaper || !paperMarketOpen}>{creatingPaper ? "Recording…" : "Record paper order"}</button>
      {!paperMarketOpen && <span style={{ color: muted, fontSize: 11, marginLeft: 10 }}>{marketMessage}</span>}
    </form>}

    <section style={panel}>
      <div role="tablist" aria-label="Order management views" style={{ display: "flex", gap: 7, flexWrap: "wrap", marginBottom: 16 }}>
        {tabs.map((item) => <button key={item.id} role="tab" aria-selected={tab === item.id} style={{ ...button, background: tab === item.id ? (light ? "#dbeafe" : "rgba(37,99,235,.18)") : button.background, borderColor: tab === item.id ? "#3b82f6" : border }} onClick={() => setTab(item.id)}>{item.label}</button>)}
      </div>
      <p style={{ color: muted, fontSize: 12 }}>{tabs.find((x) => x.id === tab)?.description}</p>
      {tab !== "performance" && <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", marginBottom: 12 }}>
        <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search symbol, order ID, side…" aria-label="Search account records" style={{ ...field, maxWidth: 330 }} />
        {(tab === "orders" || tab === "history") && <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} aria-label="Filter order status" style={{ ...field, maxWidth: 190 }}><option value="ALL">All statuses</option>{["NEW", "OPEN", "TRIGGER_PENDING", "PARTIALLY_FILLED", "FILLED", "CANCELLED", "REJECTED", "EXPIRED", "DRY_RUN", "UNKNOWN"].map((s) => <option key={s}>{s}</option>)}</select>}
        {(tab === "orders" || tab === "history" || tab === "trades") && <select value={String(rangeDays)} onChange={(e) => setRangeDays(Number(e.target.value))} aria-label="Report date range" style={{ ...field, maxWidth: 180 }}>
          <option value="1">Today</option><option value="7">Last 7 days</option><option value="30">Last 30 days</option><option value="0">All history</option>
        </select>}
        <select value={modeFilter} onChange={(e) => setModeFilter(e.target.value)} aria-label="Filter records by mode" style={{ ...field, maxWidth: 150 }}>
          <option value="ALL">All modes</option><option value="NORMAL">NORMAL</option><option value="QT">QT</option><option value="PT">PT</option><option value="MIXED">MIXED</option>
        </select>
      </div>}
      {tab === "performance" ? <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(190px,1fr))", gap: 12 }}>
        {[
          ["Broker-reported open P&L", money(pnl.brokerReportedPnlTotal)],
          ["Estimated open P&L", money(pnl.estimatedOpenPnlTotal)],
          ["Broker-reported realized P&L", money(pnl.brokerReportedRealizedPnlTotal)],
          ["Estimated gross realized P&L", money(pnl.estimatedGrossRealizedPnlFromAvailableTrades)],
          ["Charges / taxes", money(pnl.chargesAndTaxes)],
          ["Net P&L after charges", money(pnl.netPnlAfterCharges)],
        ].map(([k,v]) => <div key={k} style={{ ...panel, padding: 14 }}><div style={{ color: muted, fontSize: 12 }}>{k}</div><strong style={{ display: "block", marginTop: 8, fontSize: 20 }}>{v}</strong></div>)}
        <p style={{ gridColumn: "1 / -1", color: muted, fontSize: 11 }}>Estimated values are not broker-confirmed. Charges, taxes and realized P&amp;L may be unavailable or incomplete depending on broker payloads.</p>
      </div> : (tab === "orders" || tab === "history") ? <div>
        <div style={{ color: muted, fontSize: 11, marginBottom: 9 }}>
          {shownOrders.length} {tab === "orders" ? "working orders" : "orders"} shown for {broker.toUpperCase()} · {rangeDays ? `last ${rangeDays === 1 ? "day" : `${rangeDays} days`}` : "all available dates"}
        </div>
        {groupedOrders.length === 0 ? <div style={{ padding: 22, color: muted, textAlign: "center" }}>{loading ? "Loading account records…" : error || `No ${tab === "orders" ? "working orders" : "order history"} for ${broker.toUpperCase()} in this date range.`}</div> :
          groupedOrders.map(([dateKey, items], index) => (
            <details key={dateKey} open={index === 0} style={{ border: `1px solid ${border}`, borderRadius: 9, marginBottom: 8, overflow: "hidden" }}>
              <summary style={{ cursor: "pointer", padding: "11px 13px", fontWeight: 750, display: "flex", justifyContent: "space-between", gap: 12 }}>
                <span>{orderDateLabel(dateKey)}</span><span style={{ color: muted, fontSize: 11 }}>{items.length} orders</span>
              </summary>
              <div style={{ overflowX: "auto" }}>
                <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12 }}>
                  <thead><tr>{headerCols.map((h) => <th key={h} style={{ textAlign: "left", padding: "10px 8px", borderBottom: `1px solid ${border}`, color: muted, whiteSpace: "nowrap" }}>{h}</th>)}</tr></thead>
                  <tbody>{items.map((order, i) => {
                    const row = tab === "orders"
                      ? [dateTime(order.orderTime), order.brokerOrderId ?? order.clientRequestId ?? order.recordKey, order.symbol, order.reportMode, order.side, order.orderType, order.quantity, order.filledQuantity, money(order.averageFillPrice ?? order.limitPrice), normalizeOrderStatus(order.status) || "UNKNOWN"]
                      : [dateTime(order.orderTime), order.brokerOrderId ?? order.clientRequestId ?? order.recordKey, order.symbol, order.reportMode, order.side, order.quantity, order.filledQuantity, money(order.averageFillPrice ?? order.limitPrice), normalizeOrderStatus(order.status) || "UNKNOWN"];
                    return <tr key={`${order.brokerOrderId ?? order.recordKey ?? order.symbol}-${i}`}>{row.map((v, j) => <td key={j} style={{ padding: "10px 8px", borderBottom: `1px solid ${border}`, whiteSpace: "nowrap" }}>{text(v)}</td>)}</tr>;
                  })}</tbody>
                </table>
              </div>
            </details>
          ))}
      </div> : tab === "trades" ? <div>
        <div style={{ color: muted, fontSize: 11, marginBottom: 9 }}>{visibleTrades.length} trades shown for {broker.toUpperCase()} · {rangeDays ? `last ${rangeDays} days` : "all available dates"}</div>
        {groupedTrades.length === 0 ? <div style={{ padding: 22, color: muted, textAlign: "center" }}>{loading ? "Loading account records…" : error || "No trades returned for this account and date range."}</div> :
          groupedTrades.map(([dateKey, items], index) => <details key={dateKey} open={index === 0} style={{ border: `1px solid ${border}`, borderRadius: 9, marginBottom: 8, overflow: "hidden" }}>
            <summary style={{ cursor: "pointer", padding: "11px 13px", fontWeight: 750, display: "flex", justifyContent: "space-between", gap: 12 }}><span>{orderDateLabel(dateKey)}</span><span style={{ color: muted, fontSize: 11 }}>{items.length} trades</span></summary>
            <div style={{ overflowX: "auto" }}><table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12 }}>
              <thead><tr>{headerCols.map((h) => <th key={h} style={{ textAlign: "left", padding: "10px 8px", borderBottom: `1px solid ${border}`, color: muted, whiteSpace: "nowrap" }}>{h}</th>)}</tr></thead>
              <tbody>{items.map((r, i) => <tr key={`${r.tradeKey ?? r.brokerTradeId ?? r.symbol}-${i}`}>{[dateTime(r.timestamp ?? r.tradeTime), r.brokerTradeId ?? r.tradeKey, r.symbol, r.reportMode, r.side, r.quantity, money(r.price), money(r.tradeValue), r.exchange].map((v, j) => <td key={j} style={{ padding: "10px 8px", borderBottom: `1px solid ${border}`, whiteSpace: "nowrap" }}>{text(v)}</td>)}</tr>)}</tbody>
            </table></div>
          </details>)}
      </div> : <div style={{ overflowX: "auto" }}>
        <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12 }}>
          <thead><tr>{headerCols.map((h) => <th key={h} style={{ textAlign: "left", padding: "10px 8px", borderBottom: `1px solid ${border}`, color: muted, whiteSpace: "nowrap" }}>{h}</th>)}</tr></thead>
          <tbody>{rows.map((row, i) => <tr key={`${tab}-${i}`}>{row.slice(0, headerCols.length).map((v, j) => <td key={j} style={{ padding: "10px 8px", borderBottom: `1px solid ${border}`, whiteSpace: "nowrap" }}>{text(v)}</td>)}</tr>)}
          {rows.length === 0 && <tr><td colSpan={headerCols.length} style={{ padding: 22, color: muted, textAlign: "center" }}>{loading ? "Loading account records…" : error || "No records returned for this account and view."}</td></tr>}</tbody>
        </table>
      </div>}
      <div style={{ marginTop: 12, color: muted, fontSize: 10 }}>Sync status: {(snapshot?.sync ?? []).map((s) => `${s.resource}: ${s.lastErrorCode ? `ERROR (${s.lastErrorCode})` : s.lastSuccessAt ? `OK · ${s.recordCount ?? "?"} rows` : "not synced"}`).join(" · ") || "No sync data"} </div>
    </section>
  </main>;
}
