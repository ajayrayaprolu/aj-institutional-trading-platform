//=========================================
// src/components/ChartExecutionPanel.tsx
//=========================================

import { useCallback, useEffect, useMemo, useState, type CSSProperties } from "react";

type Row = Record<string, any>;
type Snapshot = { success?: boolean; sync?: { resource?: string; lastSuccessAt?: string | null }[]; refresh?: { pending?: boolean }; data?: { orders?: Row[]; trades?: Row[]; positions?: Row[]; positionHistory?: Row[] } };
type Mode = "PAPER" | "LIVE";
type ActivityRow = Row & { mode: Mode; kind: "POSITION" | "ORDER" | "FILL"; rowKey: string };

const money = (input: unknown) => {
  const amount = Number(input);
  return Number.isFinite(amount) && amount > 0
    ? new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 2 }).format(amount)
    : "—";
};
const signedMoney = (input: unknown) => {
  if (input === undefined || input === null || input === "") return "—";
  const amount = Number(input);
  if (!Number.isFinite(amount)) return "—";
  const formatted = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 2 }).format(Math.abs(amount));
  return `${amount > 0 ? "+" : amount < 0 ? "−" : ""}${formatted}`;
};
const show = (input: unknown) => input === undefined || input === null || input === "" ? "—" : String(input);
const statusKey = (input: unknown) => String(input ?? "").toUpperCase().replace(/[ -]+/g, "_");
const isOpenOrder = (row: Row) => !["FILLED", "COMPLETE", "COMPLETED", "CANCELLED", "CANCELED", "REJECTED", "EXPIRED", "TRADED"].includes(statusKey(row.status));
const todayIndia = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const isToday = (input: unknown) => {
  if (!input) return false;
  const date = new Date(String(input));
  return Number.isFinite(date.getTime()) && new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(date) === todayIndia();
};
const time = (input: unknown) => {
  if (!input) return "—";
  const parsed = new Date(String(input));
  return Number.isNaN(parsed.getTime()) ? String(input) : parsed.toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
};
const timeParts = (input: unknown) => {
  if (!input) return { date: "—", clock: "" };
  const parsed = new Date(String(input));
  if (Number.isNaN(parsed.getTime())) return { date: String(input), clock: "" };
  return {
    date: parsed.toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short" }),
    clock: parsed.toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit" }),
  };
};
const rowIdentity = (row: Row, mode: Mode, kind: ActivityRow["kind"], index: number) =>
  `${mode}:${kind}:${row.brokerOrderId ?? row.orderId ?? row.recordKey ?? row.tradeKey ?? row.tradeId ?? row.positionKey ?? `${row.symbol}:${row.orderTime ?? row.timestamp ?? index}`}`;
const target = (row: Row, n: 1 | 2 | 3) => row[`tp${n}`] ?? row[`target${n}`] ?? row[`target${n}Price`] ?? row.riskLevels?.[`tp${n}`] ?? row.protection?.[`tp${n}`];

// Build Paper display rows from fills in time order. An exit is a leg of the
// original position, not a second SELL/BUY position row.
function paperLifecycleRows(data?: Snapshot["data"]): ActivityRow[] {
  const trades = [...(data?.trades ?? [])].sort((a, b) => String(a.timestamp ?? a.tradeTime ?? "").localeCompare(String(b.timestamp ?? b.tradeTime ?? "")));
  const history = data?.positionHistory ?? [];
  const openPositions = data?.positions ?? [];
  const groups = new Map<string, Row[]>();
  for (const trade of trades) {
    const contract = `${String(trade.exchange ?? "").toUpperCase()}|${String(trade.brokerSymbol || trade.tradingSymbol || trade.symbol || "").toUpperCase()}|${String(trade.product ?? "").toUpperCase()}`;
    groups.set(contract, [...(groups.get(contract) ?? []), trade]);
  }
  const rows: ActivityRow[] = [];
  for (const [contract, fills] of groups) {
    const [exchange, symbol, product] = contract.split("|");
    let life: Row | null = null;
    const completed: Row[] = [];
    const begin = (trade: Row, quantity: number) => ({
      exchange, symbol, brokerSymbol: trade.brokerSymbol || trade.tradingSymbol || trade.symbol,
      product, initialSide: String(trade.side ?? "BUY").toUpperCase(), initialEntryValue: Number(trade.price) * quantity,
      initialEntryPrice: Number(trade.price), initialQuantity: quantity, netQuantity: (String(trade.side).toUpperCase() === "BUY" ? 1 : -1) * quantity,
      entryTime: trade.timestamp ?? trade.tradeTime, exitEvents: [] as Row[], targetEvents: [] as Row[], stopEvents: [],
    });
    for (const trade of fills) {
      const quantity = Math.max(0, Math.trunc(Number(trade.quantity) || 0));
      const price = Number(trade.price);
      if (!quantity || !Number.isFinite(price) || price <= 0) continue;
      if (!life) { life = begin(trade, quantity); continue; }
      const signed = String(trade.side).toUpperCase() === "BUY" ? quantity : -quantity;
      if (Math.sign(signed) === Math.sign(Number(life.netQuantity))) {
        life.initialEntryValue += price * quantity;
        life.initialQuantity += quantity;
        life.netQuantity += signed;
        life.initialEntryPrice = life.initialEntryValue / life.initialQuantity;
        continue;
      }
      const closedQuantity = Math.min(Math.abs(Number(life.netQuantity)), quantity);
      life.exitEvents.push({ price, quantity: closedQuantity, time: trade.timestamp ?? trade.tradeTime, side: trade.side });
      life.netQuantity += Math.sign(Number(life.netQuantity)) * -closedQuantity;
      if (Number(life.netQuantity) === 0) {
        completed.push(life);
        life = null;
      }
      if (quantity > closedQuantity) life = begin(trade, quantity - closedQuantity);
    }
    if (life) completed.push(life);

    const current = openPositions.find((row) => `${String(row.exchange ?? "").toUpperCase()}|${String(row.brokerSymbol ?? row.tradingSymbol ?? row.symbol ?? "").toUpperCase()}|${String(row.product ?? "").toUpperCase()}` === contract);
    for (const item of completed) {
      const match = history.find((row) =>
        `${String(row.exchange ?? "").toUpperCase()}|${String(row.brokerSymbol ?? row.tradingSymbol ?? row.symbol ?? "").toUpperCase()}|${String(row.product ?? "").toUpperCase()}` === contract &&
        String(row.initialSide ?? "").toUpperCase() === item.initialSide &&
        Math.abs(Date.parse(String(row.entryTime ?? "")) - Date.parse(String(item.entryTime ?? ""))) < 5_000,
      );
      const targets = Array.isArray(match?.targetEvents) ? match.targetEvents : [];
      const stops = Array.isArray(match?.stopEvents) ? match.stopEvents : [];
      const targetTimes = new Set(targets.map((event: Row) => String(event.time ?? "")));
      const stopTimes = new Set(stops.map((event: Row) => String(event.time ?? "")));
      const targetEvents = targets.map((event: Row) => ({ ...event, reason: `TP${event.target}` }));
      const stopEvents = stops.map((event: Row) => ({ ...event, reason: "SL" }));
      const exits = item.exitEvents.map((event: Row) => ({
        ...event,
        reason: stopTimes.has(String(event.time ?? "")) ? "SL" : targetTimes.has(String(event.time ?? "")) ? "TARGET" : "EXIT",
      }));
      const row = {
        ...item,
        ...(match ?? {}),
        exchange, symbol, brokerSymbol: item.brokerSymbol,
        initialSide: item.initialSide,
        initialEntryPrice: item.initialEntryValue / item.initialQuantity,
        initialQuantity: item.initialQuantity,
        netQuantity: Number(item.netQuantity),
        exitEvents: exits.filter((event: Row) => event.reason === "EXIT" || event.reason === "SL"),
        targetEvents,
        stopEvents,
        positionKey: Number(item.netQuantity) !== 0 ? current?.positionKey : undefined,
        averagePrice: Number(item.netQuantity) !== 0 ? current?.averagePrice ?? item.initialEntryPrice : undefined,
        ...(Number(item.netQuantity) !== 0 && current ? {
          stopLoss: current.stopLoss, tp1: current.tp1, tp2: current.tp2, tp3: current.tp3,
          trailingDistance: current.trailingDistance,
          targetEvents: current.targetEvents ?? targetEvents,
          stopEvents: current.stopEvents ?? stopEvents,
        } : {}),
      };
      const isOpen = Number(item.netQuantity) !== 0;
      if (!isOpen && !isToday(item.entryTime) && !item.exitEvents.some((event: Row) => isToday(event.time))) continue;
      rows.push({ ...row, mode: "PAPER", kind: "POSITION", rowKey: rowIdentity(row, "PAPER", "POSITION", rows.length), status: isOpen ? "OPEN" : "CLOSED", time: item.entryTime } as ActivityRow);
    }
  }
  for (const position of openPositions) {
    if (rows.some((row) => row.status === "OPEN" && (
      (row.positionKey && String(row.positionKey) === String(position.positionKey)) ||
      `${String(row.exchange ?? "").toUpperCase()}|${String(row.brokerSymbol ?? row.symbol ?? "").toUpperCase()}|${String(row.product ?? "").toUpperCase()}` === `${String(position.exchange ?? "").toUpperCase()}|${String(position.brokerSymbol || position.tradingSymbol || position.symbol || "").toUpperCase()}|${String(position.product ?? "").toUpperCase()}`
    ))) continue;
    const row: Row = {
      ...position,
      initialSide: position.initialSide ?? (Number(position.netQuantity) >= 0 ? "BUY" : "SELL"),
      initialEntryPrice: position.initialEntryPrice ?? position.averagePrice,
      initialQuantity: Number(position.initialQuantity) || Math.abs(Number(position.netQuantity) || 0),
      exitEvents: Array.isArray(position.exitEvents) ? position.exitEvents : [],
      targetEvents: Array.isArray(position.targetEvents) ? position.targetEvents : [],
    };
    rows.push({ ...row, mode: "PAPER", kind: "POSITION", rowKey: rowIdentity(row, "PAPER", "POSITION", rows.length), status: "OPEN", time: row.entryTime ?? row.updatedAt } as ActivityRow);
  }
  return rows;
}

export default function ChartExecutionPanel({ broker, accountKey = "primary", onClose }: { broker: string; accountKey?: string; onClose: () => void }) {
  const selectedBroker = broker.toLowerCase();
  const [live, setLive] = useState<Snapshot | null>(null);
  const [paper, setPaper] = useState<Snapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [updatedAt, setUpdatedAt] = useState("");
  const [error, setError] = useState("");
  const [actionError, setActionError] = useState("");
  const [busyKey, setBusyKey] = useState("");
  useEffect(() => { setLive(null); setPaper(null); }, [selectedBroker]);

  const refresh = useCallback(async () => {
    if (!["fyers", "indstocks", "aliceblue", "zerodha"].includes(selectedBroker)) {
      setLoading(false);
      setError("Select a supported broker in the chart toolbar.");
      return;
    }
    try {
      const [liveResponse, paperResponse] = await Promise.all([
        fetch(`/api/live-portfolio/snapshot?broker=${encodeURIComponent(selectedBroker)}`, { credentials: "include", cache: "no-store", headers: { Accept: "application/json" } }),
        fetch(`/api/execution/paper/snapshot?broker=${encodeURIComponent(selectedBroker)}&accountKey=${encodeURIComponent(accountKey)}`, { credentials: "include", cache: "no-store", headers: { Accept: "application/json" } }),
      ]);
      const [livePayload, paperPayload] = await Promise.all([liveResponse.json().catch(() => null), paperResponse.json().catch(() => null)]);
      const liveOk = liveResponse.ok && livePayload?.success === true && livePayload?.data;
      const paperOk = paperResponse.ok && paperPayload?.success === true && paperPayload?.data;
      if (liveOk) setLive(livePayload);
      if (paperOk) setPaper(paperPayload);
      if (!liveOk && !paperOk) setError(livePayload?.message || paperPayload?.message || "Current order data is temporarily unavailable.");
      else { setError(""); setUpdatedAt(new Date().toISOString()); }
    } catch {
      setError("Current order data is temporarily unavailable. The last successful view is retained.");
    } finally {
      setLoading(false);
    }
  }, [selectedBroker, accountKey]);

  useEffect(() => {
    let active = true;
    let timer: number | undefined;
    const poll = async () => {
      if (active) await refresh();
      // The panel is a compact account summary, not a live quote surface.
      // Refresh less often; order actions still trigger an immediate refresh.
      if (active) timer = window.setTimeout(poll, 15_000);
    };
    const onOrderUpdate = () => { void refresh(); };
    window.addEventListener("aj:execution-order-updated", onOrderUpdate);
    void poll();
    return () => {
      active = false;
      if (timer !== undefined) window.clearTimeout(timer);
      window.removeEventListener("aj:execution-order-updated", onOrderUpdate);
    };
  }, [refresh]);

  const activity = useMemo<ActivityRow[]>(() => {
    const result: ActivityRow[] = [];
    const books: { mode: Mode; data?: Snapshot["data"] }[] = [{ mode: "LIVE", data: live?.data }, { mode: "PAPER", data: paper?.data }];
    for (const book of books) {
      if (book.mode === "PAPER") {
        result.push(...paperLifecycleRows(book.data));
        (book.data?.orders ?? []).filter((row: Row) => isToday(row.orderTime ?? row.createdAt ?? row.timestamp)).forEach((row: Row, index: number) => {
          const orderStatus = statusKey(row.status);
          if (["FILLED", "COMPLETE", "COMPLETED", "TRADED"].includes(orderStatus) && Number(row.remainingQuantity) === 0) return;
          result.push({ ...row, mode: "PAPER", kind: "ORDER", rowKey: rowIdentity(row, "PAPER", "ORDER", index), status: isOpenOrder(row) ? "OPEN" : "CLOSED", time: row.orderTime ?? row.createdAt ?? row.timestamp });
        });
        continue;
      }
      const trades = (book.data?.trades ?? []).filter((row: Row) => isToday(row.timestamp ?? row.tradeTime ?? row.orderTime ?? row.createdAt));
      const todayContracts = new Set(trades.map((row: Row) => `${String(row.exchange ?? "").toUpperCase()}|${String(row.brokerSymbol ?? row.tradingSymbol ?? row.symbol ?? "").toUpperCase()}`));
      const positions = (book.data?.positions ?? []).filter((row: Row) => {
        const qty = Number(row.netQuantity ?? row.netQty);
        const contract = `${String(row.exchange ?? "").toUpperCase()}|${String(row.brokerSymbol ?? row.tradingSymbol ?? row.symbol ?? "").toUpperCase()}`;
        return qty !== 0 && (todayContracts.has(contract) || (book.mode === "PAPER" && isToday(row.entryTime)));
      });
      positions.forEach((row: Row, index: number) => {
        const contract = `${String(row.exchange ?? "").toUpperCase()}|${String(row.brokerSymbol ?? row.tradingSymbol ?? row.symbol ?? "").toUpperCase()}`;
        const relatedTrades = trades.filter((trade: Row) => `${String(trade.exchange ?? "").toUpperCase()}|${String(trade.brokerSymbol ?? trade.tradingSymbol ?? trade.symbol ?? "").toUpperCase()}` === contract);
        const side = Number(row.netQuantity ?? row.netQty) >= 0 ? "BUY" : "SELL";
        const entries = relatedTrades.filter((trade: Row) => String(trade.side ?? "").toUpperCase() === side).sort((a: Row, b: Row) => String(a.timestamp ?? a.tradeTime ?? "").localeCompare(String(b.timestamp ?? b.tradeTime ?? "")));
        const entryTrade = entries[0];
        const inferredExits = relatedTrades.filter((trade: Row) => String(trade.side ?? "").toUpperCase() !== side).map((trade: Row) => ({ price: trade.price, quantity: trade.quantity, time: trade.timestamp ?? trade.tradeTime }));
        result.push({ ...row,
          initialSide: row.initialSide ?? side,
          initialEntryPrice: row.initialEntryPrice ?? row.averagePrice ?? entryTrade?.price,
          initialQuantity: Number(row.initialQuantity) || (entries.length ? entries.reduce((sum: number, trade: Row) => sum + Number(trade.quantity || 0), 0) : Math.abs(Number(row.netQuantity ?? row.netQty))),
          exitEvents: Array.isArray(row.exitEvents) && row.exitEvents.length ? row.exitEvents : inferredExits,
          mode: book.mode, kind: "POSITION", rowKey: rowIdentity(row, book.mode, "POSITION", index), status: "OPEN", time: entryTrade?.timestamp ?? entryTrade?.tradeTime ?? entryTrade?.orderTime ?? row.entryTime ?? row.openedAt ?? row.createdAt,
        });
      });

      const representedContracts = new Set(positions.map((row: Row) => `${String(row.exchange ?? "").toUpperCase()}|${String(row.brokerSymbol ?? row.tradingSymbol ?? row.symbol ?? "").toUpperCase()}`));
      const todayTradeGroups = new Map<string, Row[]>();
      trades.forEach((trade: Row) => {
        const key = `${String(trade.exchange ?? "").toUpperCase()}|${String(trade.brokerSymbol ?? trade.tradingSymbol ?? trade.symbol ?? "").toUpperCase()}`;
        if (!representedContracts.has(key)) todayTradeGroups.set(key, [...(todayTradeGroups.get(key) ?? []), trade]);
      });
      todayTradeGroups.forEach((group, contract) => {
        const net = group.reduce((sum, trade) => sum + (String(trade.side).toUpperCase() === "BUY" ? 1 : -1) * Number(trade.quantity || 0), 0);
        if (net !== 0 || !group.length) return;
        const side = String(group[0].side ?? "BUY").toUpperCase();
        const entries = group.filter((trade) => String(trade.side).toUpperCase() === side).sort((a, b) => String(a.timestamp ?? a.tradeTime ?? "").localeCompare(String(b.timestamp ?? b.tradeTime ?? "")));
        const exits = group.filter((trade) => String(trade.side).toUpperCase() !== side).map((trade) => ({ price: trade.price, quantity: trade.quantity, time: trade.timestamp ?? trade.tradeTime }));
        const entryQuantity = entries.reduce((sum, trade) => sum + Number(trade.quantity || 0), 0);
        const entryValue = entries.reduce((sum, trade) => sum + Number(trade.tradeValue ?? Number(trade.price) * Number(trade.quantity)), 0);
        const [exchange, symbol] = contract.split("|");
        const row = { exchange, symbol, brokerSymbol: symbol, initialSide: side, initialEntryPrice: entryQuantity ? entryValue / entryQuantity : undefined, initialQuantity: entryQuantity, entryTime: entries[0]?.timestamp ?? entries[0]?.tradeTime, exitEvents: exits };
        result.push({ ...row, mode: book.mode, kind: "POSITION", rowKey: rowIdentity(row, book.mode, "POSITION", result.length), status: "CLOSED", time: row.entryTime });
        representedContracts.add(contract);
      });
      const openPositionContracts = representedContracts;

      const orders = (book.data?.orders ?? []).filter((row: Row) => isToday(row.orderTime ?? row.createdAt ?? row.timestamp));
      orders.forEach((row: Row, index: number) => {
        const orderStatus = statusKey(row.status);
        const contract = `${String(row.exchange ?? "").toUpperCase()}|${String(row.brokerSymbol ?? row.tradingSymbol ?? row.symbol ?? "").toUpperCase()}`;
        if ((["FILLED", "COMPLETE", "COMPLETED", "TRADED"].includes(orderStatus) || (book.mode === "PAPER" && Number(row.filledQuantity) > 0)) && openPositionContracts.has(contract)) return;
        const status = isOpenOrder(row) ? "OPEN" : "CLOSED";
        result.push({ ...row, mode: book.mode, kind: "ORDER", rowKey: rowIdentity(row, book.mode, "ORDER", index), status, time: row.orderTime ?? row.createdAt ?? row.timestamp });
      });
    }
    return result.sort((a, b) => String(b.time ?? "").localeCompare(String(a.time ?? "")));
  }, [live, paper]);

  const actOnRow = async (row: ActivityRow) => {
    const id = row.kind === "POSITION"
      ? String(row.positionKey ?? row.positionId ?? "")
      : String(row.mode === "PAPER" ? row.recordKey ?? row.orderId ?? "" : row.brokerOrderId ?? row.orderId ?? "");
    if (!id || busyKey) return;
    setBusyKey(row.rowKey);
    setActionError("");
    try {
      const isPosition = row.kind === "POSITION";
      const path = isPosition
        ? `/api/execution/positions/${encodeURIComponent(id)}/exit`
        : `/api/execution/orders/${encodeURIComponent(id)}/cancel`;
      const response = await fetch(path, {
        method: "POST", credentials: "include", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ broker: selectedBroker, mode: row.mode === "PAPER" ? "paper" : "quick", accountKey, ...(isPosition ? { confirmExit: true } : {}) }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || payload?.success === false) throw new Error(payload?.message || `Could not ${isPosition ? "exit this position" : "exit this working order"}.`);
      window.dispatchEvent(new CustomEvent("aj:execution-order-updated", { detail: { broker: selectedBroker, mode: row.mode.toLowerCase() } }));
      await refresh();
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : "The action could not be completed.");
    } finally {
      setBusyKey("");
    }
  };

  const columns = ["Mode", "Contract", "Side", "Qty", "Status", "Time"];
  const tableStyle: CSSProperties = { width: "100%", tableLayout: "fixed", borderCollapse: "collapse", fontSize: 9, minWidth: 0 };
  const cellStyle: CSSProperties = { padding: "5px 3px", borderBottom: "1px solid var(--border-primary)", textAlign: "left", verticalAlign: "middle", whiteSpace: "normal", overflowWrap: "normal" };

  return (
    <section aria-label="Current positions and today's orders" style={{ display: "flex", flexDirection: "column", minHeight: 0, minWidth: 0, width: "100%", height: "100%", boxSizing: "border-box", flex: 1, color: "var(--text-primary)" }}>
      <header style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, padding: "10px 12px", borderBottom: "1px solid var(--border-primary)" }}>
        <div><strong style={{ fontSize: 13 }}>Positions &amp; Today’s Orders</strong><div style={{ color: "var(--text-secondary)", fontSize: 10, marginTop: 3 }}>{selectedBroker.toUpperCase()} · updated {updatedAt ? time(updatedAt) : "—"}</div></div>
        <div style={{ display: "flex", gap: 5 }}>
          <button type="button" onClick={() => void refresh()} title="Refresh current positions and today's activity" style={{ border: "1px solid var(--border-primary)", background: "var(--bg-panel-secondary)", color: "inherit", borderRadius: 5, padding: "5px 7px", cursor: "pointer" }}>↻</button>
          <button type="button" onClick={onClose} title="Close positions and orders panel" aria-label="Close positions and orders panel" style={{ border: "1px solid var(--border-primary)", background: "var(--bg-panel-secondary)", color: "inherit", borderRadius: 5, padding: "5px 7px", cursor: "pointer" }}>×</button>
        </div>
      </header>
      <div style={{ padding: 8, overflow: "auto", minHeight: 0, minWidth: 0, width: "100%", boxSizing: "border-box", flex: 1 }}>
        {error && <div role="status" style={{ color: "#f59e0b", fontSize: 10, marginBottom: 8 }}>{error}</div>}
        {actionError && <div role="alert" style={{ color: "#f87171", fontSize: 10, marginBottom: 8 }}>{actionError}</div>}
        {activity.length ? <table style={{ ...tableStyle, display: "table", boxSizing: "border-box" }}><colgroup><col style={{ width: "14%" }} /><col style={{ width: "30%" }} /><col style={{ width: "8%" }} /><col style={{ width: "8%" }} /><col style={{ width: "20%" }} /><col style={{ width: "20%" }} /></colgroup><thead><tr>{columns.map((label) => <th key={label} style={{ ...cellStyle, color: "var(--text-secondary)", fontSize: 8, whiteSpace: "nowrap" }}>{label}</th>)}</tr></thead>
          {activity.map((row) => {
            const isPosition = row.kind === "POSITION";
            const canExit = row.status === "OPEN" && (isPosition || (row.kind === "ORDER" && isOpenOrder(row)));
            const rawQty = row.netQuantity ?? row.netQty ?? row.quantity;
            const qty = isPosition ? (row.status === "CLOSED" ? Number(row.initialQuantity) || 0 : Math.abs(Number(rawQty))) : rawQty;
            const price = isPosition ? (row.averagePrice || row.initialEntryPrice) : (row.averageFillPrice ?? row.averagePrice ?? row.avgPrice ?? row.entryPrice ?? (Number(row.filledQuantity) > 0 ? row.price : undefined));
            const liveQty = Math.abs(Number(row.netQuantity ?? row.netQty ?? row.quantity ?? 0));
            const entryQty = row.kind === "POSITION" ? Math.max(liveQty, Number(row.initialQuantity) || 0) : Math.abs(Number(row.filledQuantity ?? row.quantity ?? 0));
            const firstTargetQty = Math.max(1, Math.ceil(entryQty / 3));
            const targetQty = (n: number) => row.kind !== "POSITION" || !Number(row.initialQuantity)
              ? entryQty
              : n < 3 ? firstTargetQty : Math.max(1, entryQty - firstTargetQty * 2);
            const amountCell = (value: unknown, qty: number, event?: Row, eventLabel = "Hit") => {
              const amount = Number(value);
              const shownPrice = event?.price ?? value;
              const total = event ? Number(event.price) * Number(event.quantity) : amount * qty;
              const entryPrice = Number(row.initialEntryPrice ?? row.averagePrice);
              const pnl = event && Number.isFinite(entryPrice) ? (Number(event.price) - entryPrice) * Number(event.quantity) * (String(row.initialSide ?? "BUY").toUpperCase() === "BUY" ? 1 : -1) : null;
              const detail = event
                ? `${money(total)}${pnl === null ? "" : ` · ${signedMoney(pnl)}`}`
                : Number.isFinite(amount) && amount > 0 && qty > 0 ? money(total) : "—";
              const eventName = event?.reason === "SL" ? "SL exit" : event?.reason === "EXIT" ? "Manual exit" : eventLabel;
              return <div title={event ? `${eventName}: ${money(event.price)} × ${event.quantity} = ${money(total)}; P&L ${signedMoney(pnl)} at ${time(event.time)}` : undefined} style={{ minWidth: 0, textAlign: "center" }}><div style={{ fontWeight: 700 }}>{money(shownPrice)}</div><small style={{ color: event ? (pnl !== null && pnl < 0 ? "#f87171" : "#22c55e") : "var(--text-secondary)", fontSize: 8, lineHeight: 1.2, overflowWrap: "anywhere" }}>{detail}{event && <><br />{timeParts(event.time).clock}</>}</small></div>;
            };
            const events = Array.isArray(row.targetEvents) ? row.targetEvents as Row[] : [];
            const exitEvents = Array.isArray(row.exitEvents) ? row.exitEvents as Row[] : [];
            const exitEvent = exitEvents.at(-1);
            const contract = show(row.tradingSymbol ?? row.brokerSymbol ?? row.symbol).replace(/[-_]+/g, " ").trim();
            const contractParts = contract.split(/\s+/);
            const contractLast = contractParts.at(-1) ?? "";
            const contractStrike = contractParts.at(-2) ?? "";
            const contractDisplay = /^(CE|PE)$/i.test(contractLast) && /^\d+(?:\.\d+)?$/.test(contractStrike) && contractParts.length > 2
              ? <>{contractParts.slice(0, -2).join(" ")}<br />{contractStrike} {contractLast}</>
              : contract;
            const dateClock = timeParts(row.time);
            return <tbody key={row.rowKey}>
              <tr>
                <td style={{ ...cellStyle, whiteSpace: "nowrap", overflowWrap: "normal" }}>{row.mode}</td>
                <td style={{ ...cellStyle, lineHeight: 1.2, overflowWrap: "normal", wordBreak: "keep-all" }}>{contractDisplay}</td>
                <td style={cellStyle}>{show(isPosition ? (row.status === "CLOSED" ? row.initialSide : Number(rawQty) >= 0 ? "BUY" : "SELL") : row.side)}</td>
                <td style={cellStyle}>{show(qty)}</td>
                <td style={{ ...cellStyle, whiteSpace: "nowrap", color: statusKey(row.status) === "OPEN" ? "#22c55e" : "var(--text-primary)" }}><div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 3, whiteSpace: "nowrap" }}><span style={{ whiteSpace: "nowrap", flex: "0 0 auto" }}>{show(row.status)}</span>{canExit && <button type="button" disabled={Boolean(busyKey)} title={isPosition ? "Exit this open position" : "Exit this working order"} onClick={() => void actOnRow(row)} style={{ flex: "0 0 auto", whiteSpace: "nowrap", border: 0, borderRadius: 4, padding: "3px 4px", color: "white", background: "#9f1239", fontSize: 8, fontWeight: 700, cursor: busyKey ? "wait" : "pointer" }}>{busyKey === row.rowKey ? "…" : "Exit"}</button>}</div></td>
                <td style={{ ...cellStyle, lineHeight: 1.2 }}><div>{dateClock.date}</div><small style={{ color: "var(--text-secondary)", fontSize: 8 }}>{dateClock.clock}</small></td>
              </tr>
              <tr><td colSpan={6} style={{ padding: "4px 0 7px", borderBottom: "1px solid var(--border-primary)" }}>
                <div style={{ display: "grid", gridTemplateColumns: "repeat(5,minmax(0,1fr))", gap: 0, alignItems: "stretch", textAlign: "center" }}>
                  <div style={{ minWidth: 0, minHeight: 58, padding: "4px 2px", boxSizing: "border-box", borderRight: "1px solid var(--border-primary)" }}><small style={{ display: "block", color: "var(--text-secondary)", fontSize: 8 }}>Entry / Buy</small>{price ? amountCell(price, entryQty) : <div><div>—</div><small style={{ color: "var(--text-secondary)", fontSize: 8 }}>{row.kind === "ORDER" ? isOpenOrder(row) ? "Waiting for quote" : "No fill" : "—"}</small></div>}</div>
                  <div style={{ minWidth: 0, minHeight: 58, padding: "4px 2px", boxSizing: "border-box", borderRight: "1px solid var(--border-primary)" }}><small style={{ display: "block", color: "var(--text-secondary)", fontSize: 8 }}>{exitEvent?.reason === "SL" ? "SL / Exit" : "Exit"}</small>{exitEvent ? amountCell(exitEvent.price, Number(exitEvent.quantity), exitEvent, "Exit") : <div><div>—</div><small style={{ color: "var(--text-secondary)", fontSize: 8 }}>—</small></div>}</div>
                  {[1, 2, 3].map((n) => {
                    const event = events.filter((item) => Number(item.target) === n).at(-1);
                    return <div key={n} style={{ minWidth: 0, minHeight: 58, padding: "4px 2px", boxSizing: "border-box", borderRight: n < 3 ? "1px solid var(--border-primary)" : undefined }}><small style={{ display: "block", color: "var(--text-secondary)", fontSize: 8 }}>TP{n}</small>{amountCell(target(row, n as 1 | 2 | 3), targetQty(n), event)}</div>;
                  })}
                </div>
              </td></tr>
            </tbody>;
          })}
        </table> : <div style={{ padding: 16, color: "var(--text-secondary)", fontSize: 11, textAlign: "center" }}>{loading ? "Loading current activity…" : "No open positions, working orders, or trades today."}</div>}
      </div>
    </section>
  );
}
