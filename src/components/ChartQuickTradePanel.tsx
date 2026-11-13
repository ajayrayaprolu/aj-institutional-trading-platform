import { useState, type CSSProperties } from "react";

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
};

function brokerKey(value: string) {
  const normalized = value.toLowerCase().replace(/[^a-z]/g, "");
  return ["fyers", "indstocks", "aliceblue", "zerodha"].includes(normalized) ? normalized : "";
}

export default function ChartQuickTradePanel({
  symbol, datasource, exchange, brokerSymbol, instrumentId, lotSize, accountKey = "primary",
  mode, product = "MIS", underlying, expiry, strike, optionType, isOptionChart, tradable = true, premiumPrice,
}: Props) {
  const [quantityInput, setQuantityInput] = useState("1");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  const broker = brokerKey(datasource);
  const quantityCount = Number(quantityInput);
  const validCount = Number.isInteger(quantityCount) && quantityCount > 0 && quantityCount <= 1000;
  const validLotSize = Number.isInteger(Number(lotSize)) && Number(lotSize) > 0;
  const units = validCount ? (isOptionChart && validLotSize ? Number(lotSize) * quantityCount : isOptionChart ? 0 : quantityCount) : 0;
  const premium = Number.isFinite(premiumPrice) && Number(premiumPrice) > 0 ? Number(premiumPrice) : undefined;
  const estimate = premium !== undefined && units > 0 ? premium * units : undefined;
  const money = (value: number) => new Intl.NumberFormat("en-IN", {
    style: "currency", currency: "INR", maximumFractionDigits: 2,
  }).format(value);
  const brokerNativeSymbol = String(brokerSymbol || "").trim();
  const exactExchange = String(exchange || "").trim().toUpperCase();
  const contractReady = Boolean(broker && symbol.trim() && brokerNativeSymbol && instrumentId && exactExchange && validCount && units > 0 && tradable);
  const canTrade = contractReady && mode !== null && !busy;
  const modeLabel = mode === "paper" ? "Paper" : mode === "quick" ? "Quick · Live" : "Trade mode OFF";
  const countLabel = isOptionChart ? `${quantityCount} ${quantityCount === 1 ? "lot" : "lots"}` : `${quantityCount} ${quantityCount === 1 ? "share" : "shares"}`;
  const quantityHint = isOptionChart
    ? validLotSize ? `${countLabel} = ${units} qty` : "Master lot size unavailable"
    : `${countLabel} · quantity in shares`;
  const contractLabel = isOptionChart
    ? `${underlying ?? ""} ${expiry ?? ""} ${strike ?? ""} ${optionType ?? ""}`.trim()
    : brokerNativeSymbol;

  const submit = async (side: "BUY" | "SELL") => {
    if (!canTrade || !mode) {
      setMessage(!mode ? "Turn Paper Trade or Quick Trade ON above to place an order." : "Select a tradable broker instrument with complete master identity.");
      return;
    }
    if (mode === "quick" && !window.confirm(
      `Submit a LIVE ${side} MARKET order for ${units} ${units === 1 ? "unit" : "units"} of ${contractLabel} through ${datasource}?`,
    )) return;

    setBusy(true);
    setMessage("");
    const clientRequestId = `${mode === "quick" ? "AJQT" : "AJPT"}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    try {
      const response = await fetch("/api/execution/orders", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json", "Idempotency-Key": clientRequestId },
        body: JSON.stringify({
          broker,
          mode,
          accountKey,
          symbol,
          brokerSymbol: brokerNativeSymbol,
          instrumentId,
          exchange: exactExchange,
          product,
          side,
          orderType: "MARKET",
          quantity: units,
          validity: "DAY",
          clientRequestId,
          ...(mode === "quick" ? { confirmLiveOrder: true } : {}),
        }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || payload?.success === false) {
        throw new Error(payload?.message || payload?.error || `Order rejected (HTTP ${response.status}).`);
      }
      const orderId = payload?.orderId ?? payload?.order?.orderId ?? payload?.order?.id ?? payload?.id;
      setMessage(`${mode === "paper" ? "Paper" : "Live"} ${side} order accepted${orderId ? ` · ${orderId}` : ""}.`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Order request failed.");
    } finally {
      setBusy(false);
    }
  };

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
    <section
      aria-label="Chart Buy and Sell"
      onClick={event => event.stopPropagation()}
      style={{
        boxSizing: "border-box", width: "100%", flex: "0 0 30px", height: 30, minHeight: 30,
        position: "relative", display: "flex", alignItems: "center", justifyContent: "center",
        padding: "1px 6px", overflow: "visible",
        borderTop: "1px solid var(--border-primary)", borderBottom: "1px solid var(--border-primary)",
        background: "var(--bg-panel)", color: "var(--text-primary)",
      }}
    >
      <div style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 8, minWidth: 0, maxWidth: "100%", whiteSpace: "nowrap" }}>
        <span title={modeLabel} style={{ fontSize: 9, fontWeight: 800, color: mode === "quick" ? "#16a34a" : mode === "paper" ? "#0891b2" : "#94a3b8" }}>
          {modeLabel}
        </span>
        <span title={premium === undefined ? "Latest chart price unavailable" : "Indicative chart price; market execution price may differ"} style={{ flex: "0 1 auto", minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", fontSize: 10, fontWeight: 700 }}>
          {premium === undefined ? "₹—" : money(premium)}
        </span>
        <button type="button" disabled={!canTrade} onClick={() => void submit("SELL")} style={{ ...buttonBase, background: "#e3262e", flex: "0 0 auto" }}>
          {busy ? "…" : "Sell"}
        </button>
        <div title={quantityHint} style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 3, whiteSpace: "nowrap", flex: "0 0 auto" }}>
          <button type="button" aria-label="Decrease order quantity" disabled={busy || !validCount || quantityCount <= 1} onClick={() => setQuantityInput(String(Math.max(1, (validCount ? quantityCount : 1) - 1)))} style={controlButton}>−</button>
          <input aria-label={isOptionChart ? "Order quantity in lots" : "Order quantity in shares"} title={quantityHint} inputMode="numeric" type="number" min="1" max="1000" step="1" value={quantityInput} onChange={event => setQuantityInput(event.target.value)} style={{ boxSizing: "border-box", width: 38, height: 20, textAlign: "center", background: "var(--bg-panel-secondary)", color: "var(--text-primary)", border: "1px solid var(--border-primary)", borderRadius: 3, padding: "0 1px", fontSize: 10 }} />
          <button type="button" aria-label="Increase order quantity" disabled={busy || (validCount && quantityCount >= 1000)} onClick={() => setQuantityInput(String(Math.min(1000, (validCount ? quantityCount : 0) + 1)))} style={controlButton}>+</button>
        </div>
        <button type="button" disabled={!canTrade} onClick={() => void submit("BUY")} style={{ ...buttonBase, background: "#079b60", flex: "0 0 auto" }}>
          {busy ? "…" : "Buy"}
        </button>
        <span title="Indicative chart price × quantity; actual execution price may differ" style={{ flex: "0 1 auto", minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", fontSize: 10, fontWeight: 700 }}>
          {estimate === undefined ? "₹—" : money(estimate)}
        </span>
      </div>
      {message && <div role="status" style={{ position: "absolute", top: "100%", left: 0, zIndex: 20, fontSize: 9, color: message.includes("accepted") ? "#16a34a" : "#e59b35", overflowWrap: "anywhere" }}>{message}</div>}
    </section>
  );
}
