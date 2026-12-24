//=========================================
// src/components/ChartExecutionPanel.tsx
//=========================================

import { useCallback, useEffect, useMemo, useState, type CSSProperties } from "react";

type Row = Record<string, unknown> & {
  riskLevels?: Record<string, unknown>;
  protection?: Record<string, unknown>;
};
type LifecycleRow = Row & {
  initialEntryValue: number;
  initialEntryPrice: number;
  initialQuantity: number;
  netQuantity: number;
  exitEvents: Row[];
  targetEvents: Row[];
  stopEvents: Row[];
};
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

const eventTargetNumber = (event: Row): number => {
  const direct = Number(event.target ?? event.targetNumber ?? event.targetIndex ?? event.tp);
  if ([1, 2, 3].includes(direct)) return direct;
  const label = String(event.reason ?? event.type ?? event.tag ?? event.orderTag ?? event.remarks ?? event.name ?? "").toUpperCase();
  const match = label.match(/(?:TP|TARGET)\s*([123])/);
  return match ? Number(match[1]) : 0;
};
const eventTime = (event: Row) => event.time ?? event.timestamp ?? event.tradeTime ?? event.executedAt ?? event.createdAt;
const eventPrice = (event: Row) => Number(event.price ?? event.averagePrice ?? event.averageFillPrice ?? event.fillPrice ?? event.executionPrice);
const eventQuantity = (event: Row) => Math.abs(Number(event.quantity ?? event.filledQuantity ?? event.tradedQuantity ?? event.qty) || 0);
const normalizeTargetEvents = (events: Row[] = []) => events
  .map((event) => ({ ...event, target: eventTargetNumber(event), price: eventPrice(event), quantity: eventQuantity(event), time: eventTime(event) }))
  .filter((event) => [1, 2, 3].includes(Number(event.target)) && Number.isFinite(event.price) && event.price > 0 && event.quantity > 0)
  .sort((a, b) => String(a.time ?? "").localeCompare(String(b.time ?? "")));
const normalizeStopEvents = (events: Row[] = []) => events
  .map((event) => ({ ...event, price: eventPrice(event), quantity: eventQuantity(event), time: eventTime(event), reason: "SL" }))
  .filter((event) => Number.isFinite(event.price) && event.price > 0 && event.quantity > 0);
const sameExecution = (a: Row, b: Row) => {
  const at = Date.parse(String(eventTime(a) ?? ""));
  const bt = Date.parse(String(eventTime(b) ?? ""));
  const timeMatches = Number.isFinite(at) && Number.isFinite(bt) && Math.abs(at - bt) <= 5_000;
  const ap = eventPrice(a), bp = eventPrice(b);
  const aq = eventQuantity(a), bq = eventQuantity(b);
  const priceMatches = Number.isFinite(ap) && Number.isFinite(bp) && Math.abs(ap - bp) < 0.011;
  const quantityMatches = aq > 0 && bq > 0 && aq === bq;
  return (timeMatches && (!aq || !bq || quantityMatches)) || (priceMatches && quantityMatches);
};
const historyFor = (history: Row[], row: Row, contract: string) => history.find((item) => {
  const itemContract = `${String(item.exchange ?? "").toUpperCase()}|${String(item.brokerSymbol ?? item.tradingSymbol ?? item.symbol ?? "").toUpperCase()}|${String(item.product ?? "").toUpperCase()}`;
  if (row.positionKey && item.positionKey && String(row.positionKey) === String(item.positionKey)) return true;
  if (itemContract !== contract) return false;
  const side = String(row.initialSide ?? (Number(row.netQuantity ?? row.netQty) >= 0 ? "BUY" : "SELL")).toUpperCase();
  if (item.initialSide && String(item.initialSide).toUpperCase() !== side) return false;
  const rowTime = Date.parse(String(row.entryTime ?? row.openedAt ?? row.createdAt ?? ""));
  const itemTime = Date.parse(String(item.entryTime ?? item.openedAt ?? ""));
  return !Number.isFinite(rowTime) || !Number.isFinite(itemTime) || Math.abs(rowTime - itemTime) < 5_000;
});
const splitExecutions = (fills: Row[], targetEvents: Row[], stopEvents: Row[]) => {
  const targets = normalizeTargetEvents(targetEvents);
  const stops = normalizeStopEvents(stopEvents);
  const targetMarkers = targetEvents.map((event) => ({ ...event, target: eventTargetNumber(event) })).filter((event) => [1, 2, 3].includes(Number(event.target)));
  const exits = fills.map((fill) => {
    const targetEvent = targetMarkers.find((event) => sameExecution(fill, event));
    const stopEvent = stops.find((event) => sameExecution(fill, event));
    const explicitTarget = eventTargetNumber(fill);
    if (explicitTarget) return { ...fill, target: explicitTarget, reason: `TP${explicitTarget}` };
    if (targetEvent) return { ...fill, target: targetEvent.target, reason: `TP${targetEvent.target}` };
    if (stopEvent || /STOP.?LOSS|(?:^|[^A-Z])SL(?:$|[^A-Z])/.test(String(fill.reason ?? fill.tag ?? fill.orderTag ?? fill.remarks ?? "").toUpperCase())) return { ...fill, reason: "SL" };
    return { ...fill, reason: "EXIT" };
  });
  const targetFills = exits.filter((event) => /^TP[123]$/.test(String(event.reason)));
  const slFills = exits.filter((event) => event.reason === "SL");
  const unmatchedStopEvents = stops.filter((stop) => !slFills.some((fill) => sameExecution(fill, stop)));
  const manualExits = exits.filter((event) => event.reason === "EXIT");
  const mergedTargets = normalizeTargetEvents([...targets, ...targetFills])
    .filter((event, index, all) => all.findIndex((other) => Number(other.target) === Number(event.target) && sameExecution(event, other)) === index)
    .map((event) => ({ ...event, reason: `TP${event.target}` }));
  return {
    targetEvents: mergedTargets,
    stopEvents: stops,
    exitEvents: [...manualExits, ...slFills, ...unmatchedStopEvents].sort((a, b) => String(eventTime(a) ?? "").localeCompare(String(eventTime(b) ?? ""))),
  };
};

const aggregateExecutionEvents = (events: Row[]) => {
  if (!events.length) return undefined;
  const valid = events.filter((event) => eventPrice(event) > 0 && eventQuantity(event) > 0);
  if (!valid.length) return undefined;
  const quantity = valid.reduce((sum, event) => sum + eventQuantity(event), 0);
  const value = valid.reduce((sum, event) => sum + eventPrice(event) * eventQuantity(event), 0);
  const latest = [...valid].sort((a, b) => String(eventTime(a) ?? "").localeCompare(String(eventTime(b) ?? ""))).at(-1)!;
  const reasons = new Set(valid.map((event) => String(event.reason ?? "").toUpperCase()));
  return {
    ...latest,
    price: value / quantity,
    quantity,
    time: eventTime(latest),
    reason: reasons.size === 1 ? [...reasons][0] : "EXIT",
    fillCount: valid.length,
  };
};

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
    let life: LifecycleRow | null = null;
    const completed: LifecycleRow[] = [];
    const begin = (trade: Row, quantity: number): LifecycleRow => ({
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
      const currentHistory = match ?? {};
      const classified = splitExecutions(
        item.exitEvents,
        Array.isArray(currentHistory.targetEvents) ? currentHistory.targetEvents : [],
        Array.isArray(currentHistory.stopEvents) ? currentHistory.stopEvents : [],
      );
      const targetEvents = classified.targetEvents;
      const stopEvents = classified.stopEvents;
      const exits = classified.exitEvents;
      const row = {
        ...item,
        ...(match ?? {}),
        exchange, symbol, brokerSymbol: item.brokerSymbol,
        initialSide: item.initialSide,
        initialEntryPrice: item.initialEntryValue / item.initialQuantity,
        initialQuantity: item.initialQuantity,
        netQuantity: Number(item.netQuantity),
        exitEvents: exits,
        targetEvents,
        stopEvents,
        positionKey: Number(item.netQuantity) !== 0 ? current?.positionKey : undefined,
        averagePrice: Number(item.netQuantity) !== 0 ? current?.averagePrice ?? item.initialEntryPrice : undefined,
        ...(Number(item.netQuantity) !== 0 && current ? {
          stopLoss: current.stopLoss, tp1: current.tp1, tp2: current.tp2, tp3: current.tp3,
          trailingDistance: current.trailingDistance,
          targetEvents: normalizeTargetEvents([...(targetEvents ?? []), ...(Array.isArray(current.targetEvents) ? current.targetEvents : [])]),
          stopEvents: normalizeStopEvents([...(stopEvents ?? []), ...(Array.isArray(current.stopEvents) ? current.stopEvents : [])]),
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
      targetEvents: normalizeTargetEvents(Array.isArray(position.targetEvents) ? position.targetEvents : []),
      stopEvents: normalizeStopEvents(Array.isArray(position.stopEvents) ? position.stopEvents : []),
    };
    rows.push({ ...row, mode: "PAPER", kind: "POSITION", rowKey: rowIdentity(row, "PAPER", "POSITION", rows.length), status: "OPEN", time: row.entryTime ?? row.updatedAt } as ActivityRow);
  }
  return rows;
}

type ChartExecutionPanelProps = { broker: string; accountKey?: string; onClose: () => void };

export default function ChartExecutionPanel(props: ChartExecutionPanelProps) {
  // Remount the broker-scoped panel when its account context changes.
  // This resets broker-specific snapshots without a cascading state effect.
  return <ChartExecutionPanelContent key={props.broker.toLowerCase()} {...props} />;
}

function ChartExecutionPanelContent({ broker, accountKey = "primary", onClose }: ChartExecutionPanelProps) {
  const selectedBroker = broker.toLowerCase();
  const [live, setLive] = useState<Snapshot | null>(null);
  const [paper, setPaper] = useState<Snapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [updatedAt, setUpdatedAt] = useState("");
  const [error, setError] = useState("");
  const [actionError, setActionError] = useState("");
  const [busyKey, setBusyKey] = useState("");

  const refresh = useCallback(async () => {
    if (!["fyers", "indstocks", "aliceblue", "zerodha", "dhan"].includes(selectedBroker)) {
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
        const inferredExits = relatedTrades.filter((trade: Row) => String(trade.side ?? "").toUpperCase() !== side).map((trade: Row) => ({ ...trade, price: trade.price, quantity: trade.quantity, time: trade.timestamp ?? trade.tradeTime }));
        const historyContract = `${String(row.exchange ?? "").toUpperCase()}|${String(row.brokerSymbol ?? row.tradingSymbol ?? row.symbol ?? "").toUpperCase()}|${String(row.product ?? "").toUpperCase()}`;
        const matchedHistory = historyFor(book.data?.positionHistory ?? [], row, historyContract);
        const rawTargets = [
          ...(Array.isArray(matchedHistory?.targetEvents) ? matchedHistory.targetEvents : []),
          ...(Array.isArray(row.targetEvents) ? row.targetEvents : []),
        ];
        const rawStops = [
          ...(Array.isArray(matchedHistory?.stopEvents) ? matchedHistory.stopEvents : []),
          ...(Array.isArray(row.stopEvents) ? row.stopEvents : []),
        ];
        const rawExits = Array.isArray(row.exitEvents) && row.exitEvents.length ? row.exitEvents : inferredExits;
        const classified = splitExecutions(rawExits, rawTargets, rawStops);
        result.push({ ...row, ...(matchedHistory ?? {}),
          initialSide: row.initialSide ?? side,
          initialEntryPrice: row.initialEntryPrice ?? matchedHistory?.initialEntryPrice ?? row.averagePrice ?? entryTrade?.price,
          initialQuantity: Number(row.initialQuantity ?? matchedHistory?.initialQuantity) || (entries.length ? entries.reduce((sum: number, trade: Row) => sum + Number(trade.quantity || 0), 0) : Math.abs(Number(row.netQuantity ?? row.netQty))),
          targetEvents: classified.targetEvents,
          stopEvents: classified.stopEvents,
          exitEvents: classified.exitEvents,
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
        const exits = group.filter((trade) => String(trade.side).toUpperCase() !== side).map((trade) => ({ ...trade, price: trade.price, quantity: trade.quantity, time: trade.timestamp ?? trade.tradeTime }));
        const entryQuantity = entries.reduce((sum, trade) => sum + Number(trade.quantity || 0), 0);
        const entryValue = entries.reduce((sum, trade) => sum + Number(trade.tradeValue ?? Number(trade.price) * Number(trade.quantity)), 0);
        const [exchange, symbol] = contract.split("|");
        const row = { exchange, symbol, brokerSymbol: symbol, initialSide: side, initialEntryPrice: entryQuantity ? entryValue / entryQuantity : undefined, initialQuantity: entryQuantity, entryTime: entries[0]?.timestamp ?? entries[0]?.tradeTime };
        const historyContract = `${exchange}|${symbol}|${String(group[0]?.product ?? "").toUpperCase()}`;
        const matchedHistory = historyFor(book.data?.positionHistory ?? [], row, historyContract);
        const classified = splitExecutions(
          exits,
          Array.isArray(matchedHistory?.targetEvents) ? matchedHistory.targetEvents : [],
          Array.isArray(matchedHistory?.stopEvents) ? matchedHistory.stopEvents : [],
        );
        const completedRow = { ...row, ...(matchedHistory ?? {}), initialSide: side, initialEntryPrice: row.initialEntryPrice ?? matchedHistory?.initialEntryPrice, initialQuantity: entryQuantity, targetEvents: classified.targetEvents, stopEvents: classified.stopEvents, exitEvents: classified.exitEvents };
        result.push({ ...completedRow, mode: book.mode, kind: "POSITION", rowKey: rowIdentity(completedRow, book.mode, "POSITION", result.length), status: "CLOSED", time: row.entryTime });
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

  // AJ_HIDE_ROWS_V1: rows the user hid from this panel (browser-only; the order record stays in the database)
  const [hiddenRows, setHiddenRows] = useState<string[]>(() => {
    try {
      const stored = JSON.parse(window.localStorage.getItem("aj-hidden-order-rows") ?? "[]");
      return Array.isArray(stored) ? stored.map(String) : [];
    } catch { return []; }
  });
  const updateHiddenRows = (next: string[]) => {
    setHiddenRows(next);
    try { window.localStorage.setItem("aj-hidden-order-rows", JSON.stringify(next.slice(-200))); } catch { /* storage unavailable */ }
  };
  const visibleActivity = activity.filter((row) => !hiddenRows.includes(String(row.rowKey)));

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
        {hiddenRows.length > 0 && <button type="button" onClick={() => updateHiddenRows([])} title="Show the rows you hid" style={{ border: 0, background: "transparent", color: "var(--text-secondary)", fontSize: 9, cursor: "pointer", marginBottom: 6, padding: 0, textDecoration: "underline" }}>Show {hiddenRows.length} hidden row{hiddenRows.length === 1 ? "" : "s"}</button>}
        {visibleActivity.length ? <table style={{ ...tableStyle, display: "table", boxSizing: "border-box" }}><colgroup><col style={{ width: "14%" }} /><col style={{ width: "30%" }} /><col style={{ width: "8%" }} /><col style={{ width: "8%" }} /><col style={{ width: "20%" }} /><col style={{ width: "20%" }} /></colgroup><thead><tr>{columns.map((label) => <th key={label} style={{ ...cellStyle, color: "var(--text-secondary)", fontSize: 8, whiteSpace: "nowrap" }}>{label}</th>)}</tr></thead>
          {visibleActivity.map((row) => {
            const isPosition = row.kind === "POSITION";
            const noBrokerId = row.kind === "ORDER" && row.mode === "LIVE" && !String(row.brokerOrderId ?? "").trim() && statusKey(row.status) === "OPEN"; // AJ_UNCERTAIN_ORDER_V1: sent but never acknowledged by the broker
            const canExit = row.status === "OPEN" && !noBrokerId && (isPosition || (row.kind === "ORDER" && isOpenOrder(row)));
            const rawQty = row.netQuantity ?? row.netQty ?? row.quantity;
            const qty = isPosition ? (row.status === "CLOSED" ? Number(row.initialQuantity) || 0 : Math.abs(Number(rawQty))) : rawQty;
            const price = isPosition ? (row.initialEntryPrice || row.averagePrice) : (row.averageFillPrice ?? row.averagePrice ?? row.avgPrice ?? row.entryPrice ?? (Number(row.filledQuantity) > 0 ? row.price : undefined));
            const liveQty = Math.abs(Number(row.netQuantity ?? row.netQty ?? row.quantity ?? 0));
            const entryQty = row.kind === "POSITION" ? Math.max(liveQty, Number(row.initialQuantity) || 0) : Math.abs(Number(row.filledQuantity ?? row.quantity ?? 0));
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
            const exitEvent = aggregateExecutionEvents(exitEvents);
            // AJ_READABLE_CONTRACT_V1: show the readable contract name (SENSEX 24DEC 82200 PE), not a broker code (BSE_825162, NFO|58630)
            const contractNames = [row.symbol, row.tradingSymbol, row.brokerSymbol].map((value) => String(value ?? "").trim());
            const contract = show(contractNames.find((name) => /^\S+ .*(CE|PE|FUT)$/i.test(name)) ?? row.tradingSymbol ?? row.brokerSymbol ?? row.symbol).replace(/[-_]+/g, " ").trim();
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
                <td style={{ ...cellStyle, whiteSpace: "nowrap", color: statusKey(row.status) === "OPEN" ? "#22c55e" : "var(--text-primary)" }}><div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 3, whiteSpace: "nowrap" }}><span style={{ whiteSpace: "nowrap", flex: "0 0 auto" }}>{show(noBrokerId ? "UNCERTAIN" : row.kind === "ORDER" && statusKey(row.status) === "CLOSED" && /reject|refus/i.test(String(row.statusMessage ?? "")) ? "REJECTED" : row.status)}</span>{canExit && <button type="button" disabled={Boolean(busyKey)} title={isPosition ? "Exit this open position" : "Exit this working order"} onClick={() => void actOnRow(row)} style={{ flex: "0 0 auto", whiteSpace: "nowrap", border: 0, borderRadius: 4, padding: "3px 4px", color: "white", background: "#9f1239", fontSize: 8, fontWeight: 700, cursor: busyKey ? "wait" : "pointer" }}>{busyKey === row.rowKey ? "…" : "Exit"}</button>}</div></td>
                <td style={{ ...cellStyle, lineHeight: 1.2 }}><div>{dateClock.date}</div><small style={{ color: "var(--text-secondary)", fontSize: 8 }}>{dateClock.clock}</small></td>
              </tr>
              <tr><td colSpan={6} style={{ padding: "4px 0 7px", borderBottom: "1px solid var(--border-primary)" }}>
                <div style={{ display: "grid", gridTemplateColumns: "repeat(5,minmax(0,1fr))", gap: 0, alignItems: "stretch", textAlign: "center" }}>
                  <div style={{ minWidth: 0, minHeight: 58, padding: "4px 2px", boxSizing: "border-box", borderRight: "1px solid var(--border-primary)" }}><small style={{ display: "block", color: "var(--text-secondary)", fontSize: 8 }}>Entry / Buy</small>{price ? amountCell(price, entryQty) : <div><div>—</div><small style={{ color: "var(--text-secondary)", fontSize: 8 }}>{row.kind === "ORDER" ? noBrokerId ? "Not confirmed" : statusKey(row.status) === "OPEN" ? "Waiting for quote" : "No fill" : "—"}</small></div>}</div>
                  <div style={{ minWidth: 0, minHeight: 58, padding: "4px 2px", boxSizing: "border-box", borderRight: "1px solid var(--border-primary)" }}><small style={{ display: "block", color: "var(--text-secondary)", fontSize: 8 }}>Exit / SL Hit</small>{exitEvent ? amountCell(exitEvent.price, Number(exitEvent.quantity), exitEvent, "Exit") : <div><div>—</div><small style={{ color: "var(--text-secondary)", fontSize: 8 }}>—</small></div>}</div>
                  {[1, 2, 3].map((n) => {
                    const event = aggregateExecutionEvents(events.filter((item) => eventTargetNumber(item) === n));
                    const configuredTarget = target(row, n as 1 | 2 | 3);
                    return <div key={n} style={{ minWidth: 0, minHeight: 58, padding: "4px 2px", boxSizing: "border-box", borderRight: n < 3 ? "1px solid var(--border-primary)" : undefined }}><small style={{ display: "block", color: "var(--text-secondary)", fontSize: 8 }}>TP{n}</small>{event ? amountCell(event.price, Number(event.quantity), event, `TP${n} Hit`) : <div title={configuredTarget ? `Configured TP${n} price; no execution fill recorded` : undefined} style={{ minWidth: 0, textAlign: "center" }}><div style={{ fontWeight: 700 }}>{configuredTarget ? money(configuredTarget) : "—"}</div><small style={{ color: "var(--text-secondary)", fontSize: 8 }}>Not hit</small></div>}</div>;
                  })}
                </div>
              {row.kind === "ORDER" && (statusKey(row.status) !== "OPEN" || noBrokerId) && String(row.statusMessage ?? "").trim() !== "" && (
                <div role="note" title={String(row.statusMessage)} style={{ padding: "4px 6px 0", fontSize: 9, lineHeight: 1.35, color: "#f59e0b", textAlign: "left" }}>{String(row.statusMessage).trim()} <button type="button" onClick={() => updateHiddenRows([...hiddenRows, String(row.rowKey)])} title="Hide this row from the panel. The order record stays in your history." style={{ marginLeft: 6, border: "1px solid var(--border-primary)", background: "transparent", color: "var(--text-secondary)", borderRadius: 4, padding: "1px 5px", fontSize: 8, cursor: "pointer" }}>Hide</button></div>
              )}
              </td></tr>
            </tbody>;
          })}
        </table> : <div style={{ padding: 16, color: "var(--text-secondary)", fontSize: 11, textAlign: "center" }}>{loading ? "Loading current activity…" : "No open positions, working orders, or trades today."}</div>}
      </div>
    </section>
  );
}
