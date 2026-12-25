//=======================================
//src/components/ChartQuickTradePanel.tsx
//=======================================
import { useEffect, useState, type CSSProperties } from "react";
import { getClientMarketSession } from "../core/MarketSession";
import { useExecutionModeStatus } from "../utils/useExecutionMode";

export type ChartPosition = {
  positionKey: string; netQuantity: number; averagePrice?: number; mode: "quick" | "paper"; lotSize?: number; initialQuantity?: number; hitTargets?: number[]; stopLoss?: number | null; tp1?: number | null; tp2?: number | null; tp3?: number | null; stopLossArmed?: boolean; tp1Armed?: boolean; tp2Armed?: boolean; tp3Armed?: boolean; trailingDistance?: number | null;
  tp1Lots?: number;
  tp2Lots?: number;
  tp3Lots?: number;
};
type ChartOrder = { orderId: string; status: string; price?: number; };
type ResolvedOptionContract = { lotSize?: number; instrumentId?: string; brokerSymbol?: string; tickSize?: number; };

export type ChartPriceOrderRequest = {
  side: "BUY" | "SELL";
  orderType: "LIMIT" | "SL" | "SL-M";
  price: number;
  label: string;
};

type Props = {
  symbol: string;
  datasource: string;
  exchange?: string;
  brokerSymbol?: string;
  instrumentId?: string;
  lotSize?: number;
  tickSize?: number;
  accountKey?: string;
  mode: "quick" | "paper" | null;
  product?: string;
  underlying?: string;
  expiry?: string;
  strike?: number;
  optionType?: string;
  isOptionChart: boolean;
  tradable?: boolean;
  premiumPrice?: number;
  priceOrderRequest?: ChartPriceOrderRequest | null;
  onPriceOrderRequestHandled?: () => void;
  onPositionChange?: (position: ChartPosition | null) => void;
};

function brokerKey(value: string) {
  const normalized = value.toLowerCase().replace(/[^a-z]/g, "");
  return ["fyers", "indstocks", "aliceblue", "zerodha", "dhan"].includes(normalized) ? normalized : "";
}

function isToday(value: unknown) {
  const date = new Date(String(value ?? ""));
  if (!Number.isFinite(date.getTime())) return false;
  const indiaDate = (time: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(time);
  return indiaDate(date) === indiaDate(new Date());
}

function expiryParts(value: unknown) {
  const raw = String(value ?? "").trim().toUpperCase();
  const iso = raw.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (iso) return { year: Number(iso[1]), month: Number(iso[2]), day: Number(iso[3]) };
  const monthNames: Record<string, number> = { JAN: 1, FEB: 2, MAR: 3, APR: 4, MAY: 5, JUN: 6, JUL: 7, AUG: 8, SEP: 9, OCT: 10, NOV: 11, DEC: 12 };
  const compact = raw.match(/^(\d{1,2})[\s-]*([A-Z]{3})(\d{2}|\d{4})?$/);
  if (compact && monthNames[compact[2]]) return { year: compact[3] ? (compact[3].length === 2 ? 2000 + Number(compact[3]) : Number(compact[3])) : undefined, month: monthNames[compact[2]], day: Number(compact[1]) };
  const slash = raw.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (slash) return { year: Number(slash[3]), month: Number(slash[1]), day: Number(slash[2]) };
  const parsed = Date.parse(raw);
  if (Number.isFinite(parsed)) {
    const date = new Date(parsed);
    return { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate() };
  }
  return null;
}

function canonicalUnderlying(value: unknown) {
  const root = String(value ?? "").trim().toUpperCase().replace(/\s+/g, " ");
  if (["NIFTY50", "NIFTY 50"].includes(root)) return "NIFTY";
  if (["BANK NIFTY", "NIFTY BANK", "NIFTYBANK"].includes(root)) return "BANKNIFTY";
  if (["BSE SENSEX", "SENSEX 30"].includes(root)) return "SENSEX";
  return root;
}

export default function ChartQuickTradePanel({
  symbol, datasource, exchange, brokerSymbol, instrumentId, lotSize, tickSize, accountKey = "primary",
  product = "MIS", isOptionChart, tradable = true, premiumPrice,
  underlying, expiry, strike, optionType, priceOrderRequest, onPriceOrderRequestHandled,
  onPositionChange,
}: Props) {
  const [quantityInput, setQuantityInput] = useState("1");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [openPosition, setOpenPosition] = useState<ChartPosition | null>(null);
  const [openOrders, setOpenOrders] = useState<ChartOrder[]>([]);
  const [activeOrderCount, setActiveOrderCount] = useState(0);
  const [resolvedOption, setResolvedOption] = useState<ResolvedOptionContract | null>(null);
  const [contractLookupError, setContractLookupError] = useState("");
  const [contractLookupLoading, setContractLookupLoading] = useState(false);
  const [priceOrderTriggerInput, setPriceOrderTriggerInput] = useState("");
  const [priceOrderLimitInput, setPriceOrderLimitInput] = useState("");

  const broker = brokerKey(datasource);
  const brokerModeStatus = useExecutionModeStatus(broker);
  const selectedMode = brokerModeStatus.available ? brokerModeStatus.mode : null;
  const quantityCount = Number(quantityInput);
  const validCount = Number.isInteger(quantityCount) && quantityCount > 0 && quantityCount <= 1000;
  const hasPropLotSize = Number.isInteger(Number(lotSize)) && Number(lotSize) > 0;
  const effectiveLotSize = hasPropLotSize ? Number(lotSize) : Number(resolvedOption?.lotSize);
  const validLotSize = Number.isInteger(effectiveLotSize) && effectiveLotSize > 0;
  const configuredTickSize = Number(tickSize || resolvedOption?.tickSize);
  const tick = Number.isFinite(configuredTickSize) && configuredTickSize > 0 ? configuredTickSize : 0.05;
  // the selected broker's own contract lookup wins over contract details carried by the chart tile
  // (for example a Fyers tile carrying IndStocks details); the tile's values are only a fallback if the lookup returns nothing.
  const effectiveBrokerSymbol = String(resolvedOption?.brokerSymbol || brokerSymbol || "").trim();
  const effectiveInstrumentId = String(resolvedOption?.instrumentId || instrumentId || "").trim();
  const units = validCount ? (isOptionChart && validLotSize ? effectiveLotSize * quantityCount : isOptionChart ? 0 : quantityCount) : 0;
  const premium = Number.isFinite(premiumPrice) && Number(premiumPrice) > 0 ? Number(premiumPrice) : undefined;
  const estimate = premium !== undefined && units > 0 ? premium * units : undefined;
  const money = (value: number) => new Intl.NumberFormat("en-IN", {
    style: "currency", currency: "INR", maximumFractionDigits: 2,
  }).format(value);
  const brokerNativeSymbol = effectiveBrokerSymbol;
  const exactExchange = String(exchange || "").trim().toUpperCase();
  const session = getClientMarketSession(exactExchange);
  const contractReady = Boolean(broker && symbol.trim() && brokerNativeSymbol && effectiveInstrumentId && exactExchange && validCount && units > 0 && tradable);
  // Manual chart orders are available during the session once the contract is
  // resolved. The selected Paper/Quick mode is checked when an order is sent.
  const canTrade = contractReady && session.isOpen && Boolean(selectedMode) && !busy && !contractLookupLoading;
  const unavailableReason = busy ? "Submitting order…"
    : contractLookupLoading ? "Loading the exact broker contract and units per lot…"
      : !broker ? "Select a supported broker."
        : !contractReady ? (isOptionChart && !validLotSize ? (contractLookupError || "The option lot size is missing from the selected broker contract master.") : "The selected chart instrument is not fully resolved for this broker.")
          : !selectedMode ? "Turn on Paper Trade or Quick Trade for this broker on AlgoHome."
            : !session.isOpen ? session.message
              : "Ready to place a manual market order for this selected contract.";
  const countLabel = isOptionChart ? `${quantityCount} ${quantityCount === 1 ? "lot" : "lots"}` : `${quantityCount} ${quantityCount === 1 ? "share" : "shares"}`;
  const quantityHint = isOptionChart
    ? validLotSize ? `${countLabel} = ${units.toLocaleString("en-IN")} qty` : "Master lot size unavailable"
    : `${countLabel} · quantity in shares`;
  const buyUnavailableReason = unavailableReason;
  const blockedLabel = busy ? "ORDER SUBMITTING"
    : contractLookupLoading ? "RESOLVING CONTRACT"
      : !selectedMode ? "MODE OFF"
        : !contractReady ? (isOptionChart && !validLotSize ? "LOT SIZE MISSING" : "CONTRACT NOT READY")
          : !session.isOpen ? "MARKET CLOSED"
            : "";

  useEffect(() => {
    const propContractComplete = false; // always resolve through the selected broker's own contract master
    if (!isOptionChart || !broker || propContractComplete || !underlying || !expiry || !Number.isFinite(Number(strike)) || Number(strike) <= 0 || !/^(CE|PE)$/i.test(String(optionType || ""))) {
      let active = true;
      void Promise.resolve().then(() => {
        if (!active) return;
        setResolvedOption(null);
        setContractLookupError("");
        setContractLookupLoading(false);
      });
      return () => { active = false; };
    }
    const controller = new AbortController();
    const lookup = async () => {
      try {
        const root = canonicalUnderlying(underlying);
        const expiryResponse = await fetch(`/api/${broker}/options/expiries?underlying=${encodeURIComponent(root)}`, { credentials: "include", cache: "no-store", signal: controller.signal, headers: { Accept: "application/json" } });
        const expiryPayload = await expiryResponse.json().catch(() => null);
        if (!expiryResponse.ok || expiryPayload?.success === false) throw new Error(expiryPayload?.error || `Contract expiry lookup failed (HTTP ${expiryResponse.status}).`);
        const requested = expiryParts(expiry);
        const expiries: unknown[] = Array.isArray(expiryPayload?.expiries) ? expiryPayload.expiries : [];
        const exactExpiryValue = requested ? expiries.find((value) => {
          const parts = expiryParts(value);
          return parts && parts.day === requested.day && parts.month === requested.month && (!requested.year || parts.year === requested.year);
        }) : undefined;
        if (typeof exactExpiryValue !== "string") throw new Error("The selected contract expiry was not found in this broker’s current option master.");
        const exactParts = expiryParts(exactExpiryValue);
        if (!exactParts?.year) throw new Error("The broker returned an unrecognized expiry for this contract.");
        const isoExpiry = `${exactParts.year}-${String(exactParts.month).padStart(2, "0")}-${String(exactParts.day).padStart(2, "0")}`;
        const providerExpiry = broker === "indstocks"
          ? `${exactParts.day}${["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"][exactParts.month - 1]}`
          : isoExpiry;
        const params = new URLSearchParams({ underlying: root, expiry: providerExpiry, strike: String(Number(strike)), type: String(optionType).toUpperCase(), limit: "50" });
        const response = await fetch(`/api/${broker}/options/search?${params.toString()}`, { credentials: "include", cache: "no-store", signal: controller.signal, headers: { Accept: "application/json" } });
        const payload = await response.json().catch(() => null);
        if (!response.ok || payload?.success === false) throw new Error(payload?.error || `Contract lookup failed (HTTP ${response.status}).`);
        const rows: Record<string, unknown>[] = Array.isArray(payload?.results) ? payload.results : Array.isArray(payload?.contracts) ? payload.contracts : [];
        const selected = rows.find((row) => {
          const rowExpiry = expiryParts(row.expiry);
          return canonicalUnderlying(row.underlying) === root && Number(row.strike) === Number(strike) && String(row.optionType ?? row.type ?? "").toUpperCase() === String(optionType).toUpperCase() && rowExpiry?.day === exactParts.day && rowExpiry?.month === exactParts.month && rowExpiry?.year === exactParts.year;
        });
        if (!selected) throw new Error("The exact selected option was not found in this broker’s current contract master.");
        const resolvedLotSize = Number(selected.lotSize ?? selected.lot_size);
        const resolvedTickSize = Number(selected.tickSize ?? selected.tick_size);
        setResolvedOption({
          lotSize: Number.isInteger(resolvedLotSize) && resolvedLotSize > 0 ? resolvedLotSize : undefined,
          tickSize: Number.isFinite(resolvedTickSize) && resolvedTickSize > 0 ? resolvedTickSize : undefined,
          instrumentId: String(selected.instrumentId ?? selected.brokerNativeId ?? selected.tokenIdentifier ?? selected.token ?? "") || undefined,
          brokerSymbol: String(selected.brokerSymbol ?? selected.nativeSymbol ?? selected.symbol ?? "") || undefined,
        });
        if (!Number.isInteger(resolvedLotSize) || resolvedLotSize <= 0) setContractLookupError("The selected broker master has no valid units-per-lot value for this option.");
      } catch (error) {
        if (controller.signal.aborted) return;
        setResolvedOption(null);
        setContractLookupError(error instanceof Error ? error.message : "The exact option contract could not be loaded.");
      } finally {
        if (!controller.signal.aborted) setContractLookupLoading(false);
      }
    };
    const startTimer = window.setTimeout(() => {
      setResolvedOption(null);
      setContractLookupError("");
      setContractLookupLoading(true);
      void lookup();
    }, 0);
    return () => {
      window.clearTimeout(startTimer);
      controller.abort();
    };
  }, [broker, isOptionChart, hasPropLotSize, instrumentId, brokerSymbol, underlying, expiry, strike, optionType]);

  useEffect(() => {
    let active = true;
    const refreshChartAccount = async () => {
      if (!selectedMode || !broker || !brokerNativeSymbol || !exactExchange) {
        if (active) { setOpenPosition(null); setOpenOrders([]); setActiveOrderCount(0); onPositionChange?.(null); }
        return;
      }
      try {
        const endpoint = selectedMode === "paper"
          ? `/api/execution/paper/snapshot?broker=${encodeURIComponent(broker)}&accountKey=${encodeURIComponent(accountKey)}`
          : `/api/live-portfolio/snapshot?broker=${encodeURIComponent(broker)}`;
        const response = await fetch(endpoint, { credentials: "include", cache: "no-store", headers: { Accept: "application/json" } });
        const payload = await response.json().catch(() => null);
        if (!response.ok || payload?.success !== true || !payload?.data) return;
        const normalize = (value: unknown) => String(value ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
        const matchesContract = (row: Record<string, unknown>) =>
          normalize(row.brokerSymbol ?? row.tradingSymbol ?? row.symbol) === normalize(brokerNativeSymbol) &&
          normalize(row.exchange) === normalize(exactExchange);
        const positions = Array.isArray(payload.data.positions) ? payload.data.positions as Record<string, unknown>[] : [];
        const position = positions.find(row => matchesContract(row) && Number(row.netQuantity ?? row.netQty) !== 0);
        const orders = Array.isArray(payload.data.orders) ? payload.data.orders as Record<string, unknown>[] : [];
        const terminal = ["CANCELLED", "CANCELED", "REJECTED", "EXPIRED"];
        const countedOrders = orders.filter(row => matchesContract(row) && !terminal.includes(String(row.status ?? "").toUpperCase()) && (
          ["OPEN", "PENDING", "PARTIALLY_FILLED", "SUBMISSION_UNKNOWN", "ACKNOWLEDGED"].includes(String(row.status ?? "").toUpperCase()) ||
          isToday(row.orderTime ?? row.createdAt ?? row.timestamp)
        ));
        const pending = orders.filter(row => matchesContract(row) && ["OPEN", "PENDING", "PARTIALLY_FILLED", "SUBMISSION_UNKNOWN", "ACKNOWLEDGED"].includes(String(row.status ?? "").toUpperCase()));
        if (!active) return;
        const nextPosition: ChartPosition | null = position ? ({
          positionKey: String(position.positionKey ?? position.positionId ?? ""),
          netQuantity: Number(position.netQuantity ?? position.netQty),
          averagePrice: Number(position.averagePrice ?? position.avgPrice ?? position.averageFillPrice) || undefined,
          mode: selectedMode as "quick" | "paper",
          lotSize: Number(position.lotSize) || effectiveLotSize || 1,
          initialQuantity: Number(position.initialQuantity) || Math.abs(Number(position.netQuantity ?? position.netQty)),
          hitTargets: Array.isArray(position.hitTargets) ? position.hitTargets.map(Number) : [],
          stopLoss: Number(position.stopLoss) || undefined,
          tp1: Number(position.tp1) || undefined,
          tp2: Number(position.tp2) || undefined,
          tp3: Number(position.tp3) || undefined,
          stopLossArmed: position.stopLossArmed === true,
          tp1Armed: position.tp1Armed === true,
          tp2Armed: position.tp2Armed === true,
          tp3Armed: position.tp3Armed === true,
          trailingDistance: Number(position.trailingDistance) || undefined,
          tp1Lots: position.tp1Lots !== undefined && position.tp1Lots !== null && Number.isInteger(Number(position.tp1Lots)) ? Number(position.tp1Lots) : undefined,
          tp2Lots: position.tp2Lots !== undefined && position.tp2Lots !== null && Number.isInteger(Number(position.tp2Lots)) ? Number(position.tp2Lots) : undefined,
          tp3Lots: position.tp3Lots !== undefined && position.tp3Lots !== null && Number.isInteger(Number(position.tp3Lots)) ? Number(position.tp3Lots) : undefined,
        }) : null;
        setOpenPosition(nextPosition);
        onPositionChange?.(nextPosition);
        setActiveOrderCount(countedOrders.length);
        const uniqueOrders = pending.map(row => ({
          orderId: String(selectedMode === "paper" ? row.recordKey ?? row.orderId ?? "" : row.brokerOrderId ?? row.orderId ?? ""),
          status: String(row.status ?? "OPEN"),
          price: Number(row.averageFillPrice ?? row.limitPrice ?? row.triggerPrice) || undefined,
        })).filter((row, index, rows) => row.orderId && rows.findIndex(candidate => candidate.orderId === row.orderId) === index);
        setOpenOrders(uniqueOrders);
      } catch {
        // Keep the last successful chart position/order controls while retrying.
      }
    };
    void refreshChartAccount();
    const timer = window.setInterval(() => void refreshChartAccount(), 5_000);
    window.addEventListener("aj:execution-order-updated", refreshChartAccount);
    return () => {
      active = false;
      window.clearInterval(timer);
      window.removeEventListener("aj:execution-order-updated", refreshChartAccount);
    };
  }, [selectedMode, broker, accountKey, brokerNativeSymbol, exactExchange, onPositionChange, effectiveLotSize]);
  // status/error text clears itself after 15 s and when the contract or trade mode changes
  useEffect(() => {
    if (!message) return;
    const timer = window.setTimeout(() => setMessage(""), 15_000);
    return () => window.clearTimeout(timer);
  }, [message]);
  useEffect(() => {
    const timer = window.setTimeout(() => setMessage(""), 0);
    return () => window.clearTimeout(timer);
  }, [brokerNativeSymbol, exactExchange, selectedMode]);
  useEffect(() => {
    if (!priceOrderRequest) return;
    const snappedPrice = Number((Math.round(priceOrderRequest.price / tick) * tick).toFixed(8));
    const selectedPrice = String(snappedPrice);
    let active = true;
    void Promise.resolve().then(() => {
      if (!active) return;
      setPriceOrderTriggerInput(selectedPrice);
      setPriceOrderLimitInput(selectedPrice);
      setMessage("");
    });
    return () => { active = false; };
  }, [priceOrderRequest, tick]);

  const submit = async (
    side: "BUY" | "SELL",
    orderSpec?: { orderType: "MARKET" | "LIMIT" | "SL" | "SL-M"; limitPrice?: number; triggerPrice?: number; }
  ) => {
    if (!contractReady || !session.isOpen || busy || !selectedMode) {
      const reason = !selectedMode
        ? "Enable a trade mode before placing an order."
        : !session.isOpen
          ? session.message
          : !contractReady
            ? unavailableReason
            : "Select a tradable broker instrument with complete master identity.";
      setMessage(reason);
      return false;
    }

    setBusy(true);
    setMessage("");
    const clientRequestId = `${selectedMode === "quick" ? "AJQT" : "AJPT"}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    try {
      const response = await fetch("/api/execution/orders", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json", "Idempotency-Key": clientRequestId },
        body: JSON.stringify({
          broker,
          mode: selectedMode,
          accountKey,
          symbol,
          brokerSymbol: brokerNativeSymbol,
          instrumentId: effectiveInstrumentId,
          exchange: exactExchange,
          product,
          side,
          orderType: orderSpec?.orderType ?? "MARKET",
          ...(orderSpec?.limitPrice !== undefined ? { limitPrice: orderSpec.limitPrice } : {}),
          ...(orderSpec?.triggerPrice !== undefined ? { triggerPrice: orderSpec.triggerPrice } : {}),
          quantity: units,
          lotSize: isOptionChart && validLotSize ? effectiveLotSize : 1,
          validity: "DAY",
          clientRequestId,
          ...(selectedMode === "quick" ? { confirmLiveOrder: true } : {}),
        }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || payload?.success === false) {
        throw new Error(payload?.message || payload?.error || `Order rejected (HTTP ${response.status}).`);
      }
      if (side === "BUY") setActiveOrderCount(count => Math.max(count, 0) + 1);
      const paperOrder = selectedMode === "paper" ? payload?.order : null;
      if (paperOrder && Number(paperOrder.filledQuantity) > 0) {
        setMessage(`Paper fill: ${Number(paperOrder.filledQuantity)} units at ₹${Number(paperOrder.averageFillPrice).toFixed(2)}.`);
      } else if (paperOrder) {
        setMessage(`Paper order is working with no fill yet. ${payload?.message || paperOrder.statusMessage || "Waiting for a verified price."}`);
      } else {
        setMessage("");
      }
      window.dispatchEvent(new CustomEvent("aj:execution-order-updated", { detail: { broker, mode: selectedMode } }));
      return true;
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Order request failed.");
      return false;
    } finally {
      setBusy(false);
    }
  };

  const submitPriceOrder = async () => {
    const request = priceOrderRequest;
    if (!request) return;
    const triggerPrice = Number(priceOrderTriggerInput);
    const limitPrice = Number(priceOrderLimitInput);
    if (!Number.isFinite(request.price) || request.price <= 0) {
      setMessage("The selected chart price is invalid.");
      return;
    }
    if (request.orderType === "SL" || request.orderType === "SL-M") {
      if (!Number.isFinite(triggerPrice) || triggerPrice <= 0) {
        setMessage("Enter a valid positive stop trigger price.");
        return;
      }
      if (premium !== undefined && request.side === "BUY" && triggerPrice <= premium) {
        setMessage("A Buy Stop trigger must be above the current chart price.");
        return;
      }
    }
    if (request.orderType === "LIMIT" && (!Number.isFinite(limitPrice) || limitPrice <= 0)) {
      setMessage("Enter a valid positive limit price.");
      return;
    }
    if (request.orderType === "SL") {
      if (!Number.isFinite(limitPrice) || limitPrice <= 0) {
        setMessage("Enter a valid positive stop-limit price.");
        return;
      }
      if (request.side === "BUY" && limitPrice < triggerPrice) {
        setMessage("For a Buy Stop Limit, the limit price must be at or above the trigger price.");
        return;
      }
    }
    if (selectedMode === "paper" && ["SL", "SL-M"].includes(request.orderType)) {
      setMessage("Paper mode currently simulates MARKET and LIMIT fills only; stop-trigger simulation is not implemented.");
      return;
    }
    if (selectedMode === "quick" && broker === "indstocks" && ["SL", "SL-M"].includes(request.orderType)) {
      setMessage("INDstocks execution adapter currently supports MARKET and LIMIT orders only.");
      return;
    }

    const summary = [
      `${request.side} ${symbol}`,
      `${request.orderType === "LIMIT" ? "LIMIT ₹" + limitPrice.toFixed(2) : request.orderType === "SL-M" ? "STOP MARKET trigger ₹" + triggerPrice.toFixed(2) : "STOP LIMIT trigger ₹" + triggerPrice.toFixed(2) + " / limit ₹" + limitPrice.toFixed(2)}`,
      `${countLabel} (${units.toLocaleString("en-IN")} units)`,
      `Mode: ${selectedMode === "quick" ? "LIVE QUICK TRADE" : "PAPER"}`
    ].join("\\n");
    if (selectedMode === "quick" && !window.confirm(`Confirm live broker order?\\n\\n${summary}\\n\\nThis will submit an order to your broker.`)) return;

    const orderSpec = request.orderType === "LIMIT"
      ? { orderType: "LIMIT" as const, limitPrice }
      : request.orderType === "SL-M"
        ? { orderType: "SL-M" as const, triggerPrice }
        : { orderType: "SL" as const, triggerPrice, limitPrice };
    const submitted = await submit(request.side, orderSpec);
    if (submitted) onPriceOrderRequestHandled?.();
  };

  const exitChartPosition = async () => {
    if (!openPosition?.positionKey || !selectedMode || busy) return;
    setBusy(true);
    setMessage("");
    try {
      const response = await fetch(`/api/execution/positions/${encodeURIComponent(openPosition.positionKey)}/exit`, {
        method: "POST", credentials: "include", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ broker, mode: selectedMode, accountKey, confirmExit: true }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || payload?.success === false) throw new Error(payload?.message || `Exit request failed (HTTP ${response.status}).`);
      setMessage(selectedMode === "paper"
        ? payload?.exitOrder?.message || "Paper position closed at its last stored mark."
        : "Exit request sent to the broker; check the order status for confirmation.");
      window.dispatchEvent(new CustomEvent("aj:execution-order-updated", { detail: { broker, mode: selectedMode } }));
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Exit request failed.");
    } finally {
      setBusy(false);
    }
  };

  const cancelChartOrder = async (orderId: string) => {
    if (!selectedMode || busy) return;
    setBusy(true);
    setMessage("");
    try {
      const response = await fetch(`/api/execution/orders/${encodeURIComponent(orderId)}/cancel`, {
        method: "POST", credentials: "include", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ broker, mode: selectedMode, accountKey }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || payload?.success === false) throw new Error(payload?.message || `Cancel request failed (HTTP ${response.status}).`);
      setMessage("");
      window.dispatchEvent(new CustomEvent("aj:execution-order-updated", { detail: { broker, mode: selectedMode } }));
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Cancel request failed.");
    } finally {
      setBusy(false);
    }
  };

  const exitChartExecution = () => {
    if (openPosition?.positionKey) return void exitChartPosition();
    const pending = openOrders[0];
    if (pending) return void cancelChartOrder(pending.orderId);
  };

  const buyTitle = activeOrderCount > 0
    ? `Buy accepted · ${activeOrderCount} matching order${activeOrderCount === 1 ? "" : "s"} today (${openOrders.length} working)${openPosition ? "; position is open" : ""}. Click Buy to place another order.`
    : buyUnavailableReason;
  const exitTitle = openPosition?.positionKey
    ? `Exit the open position${openPosition.averagePrice ? ` from ₹${openPosition.averagePrice.toFixed(2)}` : ""}`
    : openOrders.length
      ? `Exit the working entry order${openOrders[0].price ? ` at ₹${openOrders[0].price.toFixed(2)}` : ""}`
      : "No open order or position to exit.";

  const buttonBase: CSSProperties = {
    border: 0, borderRadius: 4, color: "#fff", fontWeight: 700,
    padding: "3px 9px", fontSize: 10, lineHeight: "15px",
    cursor: canTrade ? "pointer" : "not-allowed",
    opacity: canTrade ? 1 : 0.55, minWidth: 43, whiteSpace: "nowrap",
  };
  const controlButton: CSSProperties = {
    ...buttonBase, minWidth: 20, padding: "2px 5px",
    background: "var(--bg-panel-secondary)", color: "var(--text-primary)",
    border: "1px solid var(--border-primary)",
  };

  return (
    <>
      <section
        aria-label="Chart Buy and Sell"
        onClick={event => event.stopPropagation()}
        style={{
          boxSizing: "border-box", width: "100%", flex: "0 0 30px", height: 30, minHeight: 30,
          position: "relative", display: "flex", alignItems: "center", justifyContent: "center",
          padding: "1px 6px", overflow: "hidden",
          borderTop: "1px solid var(--border-primary)", borderBottom: "1px solid var(--border-primary)",
          background: "var(--bg-panel)", color: "var(--text-primary)",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 8, minWidth: 0, maxWidth: "100%", whiteSpace: "nowrap" }}>
          {/* the mode THIS tile's broker is in */}
          <span title={selectedMode === "quick" ? "This broker is in LIVE Quick Trade mode: Buy/Sell sends real orders." : selectedMode === "paper" ? "This broker is in PAPER mode: Buy/Sell is simulated." : "Trade mode is off for this broker."} style={{ flex: "0 0 auto", padding: "1px 4px", borderRadius: 3, fontSize: 8, fontWeight: 800, letterSpacing: 0.3, color: "#fff", background: selectedMode === "quick" ? "#047857" : selectedMode === "paper" ? "#b45309" : "#475569" }}>{selectedMode === "quick" ? "LIVE" : selectedMode === "paper" ? "PAPER" : "OFF"}</span>
          <span title={premium === undefined ? "Latest chart price unavailable" : "Indicative chart price; market execution price may differ"} style={{ flex: "0 1 auto", minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", fontSize: 10, fontWeight: 700 }}>
            {premium === undefined ? "₹—" : money(premium)}
          </span>
          <button type="button" disabled={!canTrade} title={unavailableReason} aria-label={`Sell selected chart contract. ${unavailableReason}`} onClick={() => void submit("SELL")} style={{ ...buttonBase, background: "#e3262e", flex: "0 0 auto" }}>
            {busy ? "…" : "Sell"}
          </button>
          <div title={quantityHint} style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 3, whiteSpace: "nowrap", flex: "0 0 auto" }}>
            <button type="button" aria-label="Decrease order quantity" disabled={busy || !validCount || quantityCount <= 1} onClick={() => setQuantityInput(String(Math.max(1, (validCount ? quantityCount : 1) - 1)))} style={controlButton}>−</button>
            <input aria-label={isOptionChart ? "Order quantity in lots" : "Order quantity in shares"} title={quantityHint} inputMode="numeric" type="number" min="1" max="1000" step="1" value={quantityInput} onChange={event => setQuantityInput(event.target.value)} style={{ boxSizing: "border-box", width: 38, height: 20, textAlign: "center", background: "var(--bg-panel-secondary)", color: "var(--text-primary)", border: "1px solid var(--border-primary)", borderRadius: 3, padding: "0 1px", fontSize: 10 }} />
            <button type="button" aria-label="Increase order quantity" disabled={busy || (validCount && quantityCount >= 1000)} onClick={() => setQuantityInput(String(Math.min(1000, (validCount ? quantityCount : 0) + 1)))} style={controlButton}>+</button>
          </div>
          <button type="button" disabled={!canTrade} title={buyTitle} aria-label={`Buy selected chart contract. ${buyTitle}`} onClick={() => void submit("BUY")} style={{ ...buttonBase, background: "#079b60", flex: "0 0 auto" }}>
            {busy ? "…" : "Buy"}
          </button>
          <span title={estimate === undefined ? (isOptionChart ? `Estimated cost unavailable: ${quantityHint}; latest option premium is missing.` : "Estimated order value unavailable: latest chart price is missing.") : `Estimated ${isOptionChart ? "option cost" : "order value"}: ${money(premium!)} × ${units.toLocaleString("en-IN")} units (${quantityHint}); market execution price may differ.`} aria-label={estimate === undefined ? "Estimated order value unavailable" : `Estimated total ${money(estimate)}`} style={{ flex: "0 0 auto", whiteSpace: "nowrap", fontSize: 9, fontWeight: 800, color: estimate === undefined ? "#94a3b8" : "var(--text-primary)" }}>
            {estimate === undefined ? "Total ₹—" : `Total ${money(estimate)}`}
          </span>
          {blockedLabel && <span title={unavailableReason} style={{ flex: "0 0 auto", maxWidth: 112, overflow: "hidden", textOverflow: "ellipsis", color: !session.isOpen ? "#f59e0b" : "#94a3b8", fontSize: 8, fontWeight: 800 }}>{blockedLabel}</span>}
          {(openPosition?.positionKey || openOrders.length > 0) && <button type="button" disabled={!selectedMode || busy} title={exitTitle} onClick={exitChartExecution} style={{ ...buttonBase, cursor: !selectedMode || busy ? "not-allowed" : "pointer", opacity: !selectedMode || busy ? 0.55 : 1, background: "#7f1d1d", flex: "0 0 auto" }}>{openPosition?.positionKey ? "Exit" : "Cancel"}</button>}
          {message && !/accepted/i.test(message) && <span role="status" title={message} style={{ flex: "0 1 150px", minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", color: "#f59e0b", fontSize: 8, fontWeight: 700 }}>{message}</span>}
        </div>
      </section>
      {}
      {priceOrderRequest && (
        <div
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) onPriceOrderRequestHandled?.();
          }}
          style={{
            position: "fixed", inset: 0, zIndex: 12000,
            display: "flex", alignItems: "center", justifyContent: "center",
            padding: 16, background: "rgba(2, 6, 23, 0.58)"
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="aj-price-order-title"
            onClick={(event) => event.stopPropagation()}
            style={{
              width: "min(420px, 100%)", boxSizing: "border-box",
              padding: 16, borderRadius: 10,
              border: "1px solid var(--border-primary)",
              background: "var(--bg-panel)", color: "var(--text-primary)",
              boxShadow: "var(--shadow)", display: "flex", flexDirection: "column", gap: 11
            }}
          >
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
              <strong id="aj-price-order-title" style={{ fontSize: 14 }}>{priceOrderRequest.label}</strong>
              <button type="button" aria-label="Close price order dialog" onClick={() => onPriceOrderRequestHandled?.()}
                style={{ border: "1px solid var(--border-primary)", borderRadius: 4, background: "var(--bg-panel-secondary)", color: "var(--text-primary)", padding: "3px 8px", cursor: "pointer" }}>×</button>
            </div>
            <div style={{ fontSize: 11, color: "var(--text-secondary)" }}>
              {symbol} · {exactExchange} · {selectedMode === "quick" ? "LIVE QUICK TRADE" : selectedMode === "paper" ? "PAPER" : "TRADE MODE OFF"}
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 9 }}>
              <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 11 }}>
                {isOptionChart ? "Lots" : "Quantity"}
                <input type="number" min="1" max="1000" step="1" value={quantityInput}
                  onChange={(event) => setQuantityInput(event.target.value)}
                  style={{ width: "100%", boxSizing: "border-box", height: 32, padding: "4px 7px", border: "1px solid var(--border-primary)", borderRadius: 4, background: "var(--bg-panel-secondary)", color: "var(--text-primary)" }} />
              </label>
              {priceOrderRequest.orderType !== "SL-M" && (
                <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 11 }}>
                  {priceOrderRequest.orderType === "SL" ? "Limit price (₹)" : "Limit price (₹)"}
                  <input type="number" min="0.01" step={tick} value={priceOrderLimitInput}
                    onChange={(event) => setPriceOrderLimitInput(event.target.value)}
                    style={{ width: "100%", boxSizing: "border-box", height: 32, padding: "4px 7px", border: "1px solid var(--border-primary)", borderRadius: 4, background: "var(--bg-panel-secondary)", color: "var(--text-primary)" }} />
                </label>
              )}
              {priceOrderRequest.orderType !== "LIMIT" && (
                <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 11, gridColumn: priceOrderRequest.orderType === "SL-M" ? "1 / -1" : "1 / -1" }}>
                  Stop trigger price (₹)
                  <input type="number" min="0.01" step={tick} value={priceOrderTriggerInput}
                    onChange={(event) => setPriceOrderTriggerInput(event.target.value)}
                    style={{ width: "100%", boxSizing: "border-box", height: 32, padding: "4px 7px", border: "1px solid var(--border-primary)", borderRadius: 4, background: "var(--bg-panel-secondary)", color: "var(--text-primary)" }} />
                </label>
              )}
            </div>
            <div style={{ padding: "7px 9px", borderRadius: 5, background: "var(--bg-panel-secondary)", fontSize: 10, color: "var(--text-secondary)" }}>
              {quantityHint}. Estimated current value: {estimate === undefined ? "unavailable" : money(estimate)}. Final execution price is determined by the broker.
            </div>
            {selectedMode === "paper" && ["SL", "SL-M"].includes(priceOrderRequest.orderType) && (
              <div role="alert" style={{ color: "#b45309", fontSize: 11 }}>
                Stop-trigger orders are not currently simulated in Paper mode. Use Quick Trade with a supported broker for these order types.
              </div>
            )}
            {selectedMode === "quick" && broker === "indstocks" && ["SL", "SL-M"].includes(priceOrderRequest.orderType) && (
              <div role="alert" style={{ color: "#b45309", fontSize: 11 }}>
                INDstocks currently supports MARKET and LIMIT only in this execution adapter.
              </div>
            )}
            {message && !/accepted/i.test(message) && (
              <div role="alert" style={{ color: "#b45309", fontSize: 11 }}>{message}</div>
            )}
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
              <button type="button" disabled={busy} onClick={() => onPriceOrderRequestHandled?.()}
                style={{ padding: "7px 12px", border: "1px solid var(--border-primary)", borderRadius: 5, background: "var(--bg-panel-secondary)", color: "var(--text-primary)", cursor: "pointer" }}>Cancel</button>
              <button type="button" disabled={!canTrade || busy || !validCount || units <= 0 ||
                (selectedMode === "paper" && ["SL", "SL-M"].includes(priceOrderRequest.orderType)) ||
                (selectedMode === "quick" && broker === "indstocks" && ["SL", "SL-M"].includes(priceOrderRequest.orderType))}
                onClick={() => void submitPriceOrder()}
                style={{ padding: "7px 14px", border: 0, borderRadius: 5, background: priceOrderRequest.side === "BUY" ? "#079b60" : "#e3262e", color: "#fff", fontWeight: 800, cursor: "pointer", opacity: !canTrade || busy ? 0.55 : 1 }}>
                {busy ? "Submitting…" : `${priceOrderRequest.side} ${priceOrderRequest.orderType === "LIMIT" ? "LIMIT" : priceOrderRequest.orderType === "SL-M" ? "STOP" : "STOP LIMIT"}`}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
