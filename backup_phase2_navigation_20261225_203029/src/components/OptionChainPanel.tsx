//====================================
// src/components/OptionChainPanel.tsx
//====================================
import { useEffect, useMemo, useState, type CSSProperties } from "react";
import { reportMarketDiag } from "../websocket/MarketSocket";

type Contract = {
  /** Identifier accepted by this broker's market-data/quote API. */
  symbol: string;
  nativeSymbol?: string;
  brokerNativeId?: string;
  exchange?: string;
  segment?: string;
  underlying?: string;
  expiry?: string;
  strike: number;
  optionType: "CE" | "PE";
  lotSize?: number;
  tradingSymbol?: string;
  displayName?: string;
  feedSource?: string;
};

type Props = {
  /** Verified live price of the underlying index/equity, never the option premium. */
  underlyingPrice?: number;
  broker: string;
  underlying: string;
  expiry?: string;
  selectedStrike?: number;
  selectedType?: string;
  onClose: () => void;
  onSelect: (contract: Contract) => void;
};

const BROKER_PATH: Record<string, string> = {
  fyers: "fyers", indstocks: "indstocks", aliceblue: "aliceblue", zerodha: "zerodha"
};
const cleanBroker = (value: string) => value.toLowerCase().replace(/[^a-z]/g, "");
const toIsoExpiry = (value?: string) => {
  const raw = String(value ?? "").trim();
  let match = raw.match(/^(\d{4}-\d{2}-\d{2})(?:[T\s].*)?$/);
  if (match) return match[1];
  match = raw.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+.*)?$/);
  if (match) return `${match[3]}-${match[1].padStart(2, "0")}-${match[2].padStart(2, "0")}`;
  match = raw.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})(?:\s+.*)?$/);
  if (match) { const a = Number(match[1]), b = Number(match[2]); const month = a > 12 ? b : a; const day = a > 12 ? a : b; return `${match[3]}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`; }
  match = raw.match(/^(\d{1,2})[- ]?(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)[- ]?(\d{4})?$/i);
  if (!match) return "";
  const months: Record<string, string> = { JAN:"01", FEB:"02", MAR:"03", APR:"04", MAY:"05", JUN:"06", JUL:"07", AUG:"08", SEP:"09", OCT:"10", NOV:"11", DEC:"12" };
  const year = match[3] || String(new Date().getFullYear());
  return `${year}-${months[match[2].toUpperCase()]}-${match[1].padStart(2, "0")}`;
};
function canonicalUnderlying(value: unknown): string {
  const root = String(value ?? "").trim().toUpperCase()
    .replace(/^(?:BSE|NSE|NFO|BFO|MCX|FYERS|ALICEBLUE|INDSTOCKS|ZERODHA|DHAN)\s*:/, "")
    .replace(/-EQ$/i, "").replace(/\s+/g, " ").trim();
  if (["NIFTY 50", "NIFTY50"].includes(root)) return "NIFTY";
  if (["NIFTY BANK", "BANK NIFTY", "NIFTYBANK", "NIFTY BANK INDEX"].includes(root)) return "BANKNIFTY";
  if (["BSE SENSEX", "SENSEX 30"].includes(root)) return "SENSEX";
  return root;
}
function expiryDropdownLabel(value: string): string {
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value ?? "").trim());
  if (!iso) return value;
  const month = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][Number(iso[2]) - 1];
  return `${iso[3]}${month}${iso[1]}`;
}
function canonicalExpiryLabel(value?: string): string {
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value ?? "").trim());
  if (iso) return `${iso[3]}${["JAN","FEB","MAR","APR","MAY","JUN","JUL","AUG","SEP","OCT","NOV","DEC"][Number(iso[2]) - 1]}`;
  const compact = /^(\d{1,2})[- ]?(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)[- ]?(\d{4})?$/i.exec(String(value ?? "").trim());
  if (compact) return `${String(Number(compact[1])).padStart(2, "0")}${compact[2].toUpperCase()}`;
  return String(value ?? "").trim().toUpperCase();
}

function normalize(raw: Record<string, unknown>, type: "CE" | "PE", underlying: string, expiry: string): Contract | null {
  const requestedUnderlying = canonicalUnderlying(underlying);
  const actualUnderlying = canonicalUnderlying(raw?.underlying);
  const actualExpiry = toIsoExpiry(String(raw?.expiry ?? ""));
  const requestedExpiry = toIsoExpiry(expiry);
  const actualType = String(raw?.optionType ?? raw?.type ?? "").trim().toUpperCase();
  const strike = Number(raw?.strike);

  // Fail closed: never fill missing contract identity from the request.
  if (!raw || !actualUnderlying || actualUnderlying !== requestedUnderlying) return null;
  if (!actualExpiry || !requestedExpiry || actualExpiry !== requestedExpiry) return null;
  if (actualType !== type) return null;
  if (!Number.isFinite(strike) || strike <= 0) return null;

  const nativeSymbol = String(raw?.nativeSymbol ?? raw?.symbol ?? raw?.tradingSymbol ?? "").trim();
  const displayName = `${actualUnderlying} ${canonicalExpiryLabel(actualExpiry)} ${strike}${actualType}`;
  if (!nativeSymbol || !displayName) return null;

  return {
    symbol: nativeSymbol,
    nativeSymbol,
    brokerNativeId: String(raw?.brokerNativeId ?? raw?.token ?? raw?.securityId ?? nativeSymbol).trim(),
    exchange: String(raw?.exchange ?? "").trim() || undefined,
    segment: typeof raw?.segment === "string" ? raw.segment : undefined,
    underlying: actualUnderlying,
    expiry: actualExpiry,
    strike,
    optionType: actualType,
    lotSize: Number(raw?.lotSize) || undefined,
    tradingSymbol: String(raw?.tradingSymbol ?? "").trim() || undefined,
    displayName
  };
}

// AJ_DIAG_20261104
function explainContractReject(raw: Record<string, unknown>, type: "CE" | "PE", underlying: string, expiry: string): string {
  if (!raw) return "empty_row";
  const reqU = canonicalUnderlying(underlying), actU = canonicalUnderlying(raw?.underlying);
  if (!actU || actU !== reqU) return "underlying_mismatch:" + actU + "!=" + reqU;
  const actE = toIsoExpiry(String(raw?.expiry ?? "")), reqE = toIsoExpiry(expiry);
  if (!actE || !reqE || actE !== reqE) return "expiry_mismatch:" + actE + "!=" + reqE;
  const actT = String(raw?.optionType ?? raw?.type ?? "").trim().toUpperCase();
  if (actT !== type) return "type_mismatch:" + actT + "!=" + type;
  const strikeValue = Number(raw?.strike);
  if (!Number.isFinite(strikeValue) || strikeValue <= 0) return "bad_strike";
  if (!String(raw?.nativeSymbol ?? raw?.symbol ?? raw?.tradingSymbol ?? "").trim()) return "no_native_symbol";
  return "unknown";
}

export default function OptionChainPanel({ broker, underlying, underlyingPrice, expiry: currentExpiry, selectedStrike, selectedType, onClose, onSelect }: Props) {
  const brokerKey = cleanBroker(broker);
  const brokerPath = BROKER_PATH[brokerKey];
  const [expiry, setExpiry] = useState(toIsoExpiry(currentExpiry) || new Date().toISOString().slice(0, 10));
  const [expiryOptions, setExpiryOptions] = useState<string[]>([]);
  const [calls, setCalls] = useState<Contract[]>([]);
  const [puts, setPuts] = useState<Contract[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [activeTab, setActiveTab] = useState<"Chain" | "OI" | "Greeks">("Chain");
  // Workspace8 owns the authenticated, chart-broker-selected underlying quote.
  // Use that single verified source for ATM calculations across all four brokers.
  const effectiveUnderlyingPrice =
    Number.isFinite(underlyingPrice) && Number(underlyingPrice) > 0
      ? Number(underlyingPrice)
      : undefined;

  
  useEffect(() => {
    if (!currentExpiry || !/^\d{4}-\d{2}-\d{2}$/.test(currentExpiry)) return;
    let active = true;
    void Promise.resolve().then(() => {
      if (active) setExpiry(currentExpiry);
    });
    return () => { active = false; };
  }, [currentExpiry]);

  useEffect(() => {
    let cancelled = false;
    async function loadExpiries() {
      if (!brokerPath || !underlying.trim()) {
        setExpiryOptions([]);
        setExpiry("");
        return;
      }
      try {
        const params = new URLSearchParams({ underlying: underlying.trim().toUpperCase() });
        const response = await fetch(`/api/${brokerPath}/options/expiries?${params.toString()}`, { credentials: "include" });
        const payload = await response.json();
        if (!response.ok || payload?.success === false) {
          throw new Error(payload?.error || `${brokerPath} expiry discovery failed (HTTP ${response.status}).`);
        }
        const values = Array.isArray(payload?.expiries)
          ? Array.from(new Set<string>(
              payload.expiries
                .map((value: unknown) => toIsoExpiry(String(value ?? "")))
                .filter((value: string) => {
                  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
                  const expiryDate = new Date(`${value}T00:00:00+05:30`);
                  const today = new Date(new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }) + "T00:00:00+05:30");
                  const earliest = new Date(today);
                  earliest.setDate(earliest.getDate() - 7);
                  return Number.isFinite(expiryDate.getTime()) && expiryDate >= earliest;
                })
            )).sort((a, b) => a.localeCompare(b))
          : [];
        if (cancelled) return;
        reportMarketDiag("OPTIONS_EXPIRIES_RESPONSE", { broker: brokerPath, underlying: underlying.trim().toUpperCase(), httpStatus: response.status, rawCount: Array.isArray(payload?.expiries) ? payload.expiries.length : -1, validCount: values.length, first: values[0] ?? "", last: values[values.length - 1] ?? "" }, 10000);
        setExpiryOptions(values);
        setExpiry(previous => {
          const requested = toIsoExpiry(currentExpiry);
          if (requested && values.includes(requested)) return requested;
          const today = new Date(new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }) + "T00:00:00+05:30");
          const upcoming = values.filter(value => new Date(`${value}T00:00:00+05:30`) >= today);
          if (previous && upcoming.includes(previous)) return previous;
          if (upcoming.length) return upcoming[0];
          return previous && values.includes(previous) ? previous : (values[0] || "");
        });
      } catch (e) {
        if (!cancelled) {
          setExpiryOptions([]);
          reportMarketDiag("OPTIONS_EXPIRIES_RESPONSE", { broker: brokerPath, underlying: underlying.trim().toUpperCase(), reason: "request_failed", error: e instanceof Error ? e.message.slice(0, 160) : "unknown" }, 10000);
          setError(e instanceof Error ? e.message : `Unable to discover ${brokerPath} expiries.`);
        }
      }
    }
    void loadExpiries();
    return () => { cancelled = true; };
  }, [brokerPath, underlying, currentExpiry]);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      if (expiryOptions.length === 0) {
        setCalls([]); setPuts([]); setLoading(false); return;
      }
      if (!brokerPath || !underlying.trim()) {
        setError("Select a supported broker and an underlying index or symbol.");
        setCalls([]); setPuts([]);
        return;
      }
      setLoading(true); setError("");
      try {
        const fetchSide = async (type: "CE" | "PE") => {
          const indstocksExpiry = expiry ? expiry.match(/^(\d{4})-(\d{2})-(\d{2})$/) : null;
          const providerExpiry = brokerPath === "indstocks" && indstocksExpiry
            ? `${Number(indstocksExpiry[3])}${["JAN","FEB","MAR","APR","MAY","JUN","JUL","AUG","SEP","OCT","NOV","DEC"][Number(indstocksExpiry[2]) - 1]}`
            : expiry;
          const params = new URLSearchParams({ underlying: underlying.trim().toUpperCase(), expiry: providerExpiry, type, limit: "200" });
          const response = await fetch(`/api/${brokerPath}/options/search?${params.toString()}`, { credentials: "include" });
          const payload = await response.json();
          if (!response.ok || payload?.success === false) throw new Error(payload?.error || `${brokerPath} option search failed (HTTP ${response.status}).`);
          const rows = Array.isArray(payload?.results) ? payload.results : Array.isArray(payload?.contracts) ? payload.contracts : [];
          const normalizedRows = rows.map((row: Record<string, unknown>) => normalize(row, type, underlying.trim().toUpperCase(), expiry)).filter(Boolean) as Contract[];
          const firstRejected = rows.find((row: Record<string, unknown>) => !normalize(row, type, underlying.trim().toUpperCase(), expiry));
          reportMarketDiag("OPTIONS_CONTRACT_SEARCH_RESPONSE", { broker: brokerPath, type, httpStatus: response.status, requestedUnderlying: underlying.trim().toUpperCase(), requestedExpiry: params.get("expiry") ?? "", returned: rows.length, accepted: normalizedRows.length, sampleUnderlying: String(rows[0]?.underlying ?? ""), sampleExpiry: String(rows[0]?.expiry ?? ""), sampleType: String(rows[0]?.optionType ?? rows[0]?.type ?? ""), sampleStrike: String(rows[0]?.strike ?? ""), rejectReason: firstRejected ? explainContractReject(firstRejected, type, underlying.trim().toUpperCase(), expiry) : "" }, 10000);
          return normalizedRows;
        };
        const [ce, pe] = await Promise.all([fetchSide("CE"), fetchSide("PE")]);
        if (!cancelled) {
          setCalls(ce.sort((a,b) => a.strike-b.strike));
          setPuts(pe.sort((a,b) => a.strike-b.strike));
          if (!ce.length && !pe.length) setError("No contracts returned for this broker/expiry. Check the expiry format and broker symbol master.");
        }
      } catch (e) {
        if (!cancelled) { setCalls([]); setPuts([]); setError(e instanceof Error ? e.message : "Unable to load option contracts."); }
      } finally { if (!cancelled) setLoading(false); }
    }
    void load();
    return () => { cancelled = true; };
  }, [brokerPath, underlying, expiry, expiryOptions]);

  const allStrikes = useMemo(() => Array.from(new Set<number>([...calls.map(c => c.strike), ...puts.map(p => p.strike)]))
    .sort((a,b) => a-b), [calls, puts]);
  // AJ_OPTION_CHAIN_PATCH_20261102_V1
  // ATM is determined only from a verified underlying spot price.
  const focusStrike = useMemo(() => {
    if (!allStrikes.length || !Number.isFinite(effectiveUnderlyingPrice) || Number(effectiveUnderlyingPrice) <= 0) return undefined;
    return allStrikes.reduce((best, value) =>
      Math.abs(value - Number(effectiveUnderlyingPrice)) < Math.abs(best - Number(effectiveUnderlyingPrice)) ? value : best,
      allStrikes[0]);
  }, [allStrikes, effectiveUnderlyingPrice]);
  
  useEffect(() => {
    reportMarketDiag("OPTIONS_CHAIN_STATE", { broker: brokerPath ?? "", strikeCount: allStrikes.length, hasUnderlyingPrice: effectiveUnderlyingPrice !== undefined, hasFocusStrike: focusStrike !== undefined, loading, error: error.slice(0, 120), state: allStrikes.length + "|" + (effectiveUnderlyingPrice !== undefined) + "|" + loading }, 10000);
  }, [brokerPath, allStrikes.length, effectiveUnderlyingPrice, focusStrike, loading, error]);

  const strikes = useMemo(() => {
    // Without a verified underlying LTP, show the returned contract ladder
    // in strike order. Once LTP arrives, switch to the 21-strike ATM window.
    const normalizedQuery = query.trim();
    if (focusStrike === undefined) {
      if (brokerPath !== "indstocks") return [];
      return normalizedQuery
        ? allStrikes.filter(strike => String(strike).includes(normalizedQuery))
        : allStrikes;
    }

    const atmIndex = allStrikes.indexOf(focusStrike);
    if (atmIndex < 0) return [];

    const start = Math.max(0, Math.min(atmIndex - 10, allStrikes.length - 21));
    const atmWindow = allStrikes.slice(start, start + 21);

    return normalizedQuery
      ? atmWindow.filter(strike => String(strike).includes(normalizedQuery))
      : atmWindow;
  }, [allStrikes, query, focusStrike, brokerPath]);
  
  const callByStrike = useMemo(() => new Map(calls.map(c => [c.strike, c])), [calls]);
  const putByStrike = useMemo(() => new Map(puts.map(p => [p.strike, p])), [puts]);

  const panelStyle: CSSProperties = {
    position: "absolute", zIndex: 11000, top: 42, right: 0, bottom: 0,
    width: "min(430px, 92vw)", minWidth: 320, display: "flex", flexDirection: "column",
    background: "var(--bg-panel)", color: "var(--text-primary)", borderLeft: "1px solid var(--border-primary)",
    boxShadow: "-12px 0 28px rgba(0,0,0,.28)", fontSize: 12
  };
  const buttonStyle: CSSProperties = { border: "1px solid var(--border-primary)", background: "var(--bg-panel-secondary)", color: "var(--text-primary)", borderRadius: 5, padding: "5px 8px", cursor: "pointer" };

  return <aside aria-label="Options chain" style={panelStyle}>
    <div style={{ height: 42, minHeight: 42, display: "flex", alignItems: "center", justifyContent: "space-between", padding: "0 12px", borderBottom: "1px solid var(--border-primary)", fontWeight: 700 }}>
      <span>Option Chain <span style={{ color: "var(--text-muted)", fontWeight: 400 }}>· {broker.toUpperCase()}</span></span>
      <button type="button" style={buttonStyle} onClick={onClose} aria-label="Close options chain">✕</button>
    </div>
    <div style={{ display: "flex", gap: 8, alignItems: "center", padding: 10, borderBottom: "1px solid var(--border-primary)" }}>
      <label style={{ display: "flex", alignItems: "center", gap: 6, flex: 1, minWidth: 0 }}>
        <span style={{ color: "var(--text-secondary)" }}>Expiry</span>
        <select aria-label="Option expiry" value={expiry} onChange={e => setExpiry(e.target.value)} disabled={expiryOptions.length === 0} style={{ minWidth: 0, width: "100%", background: "var(--bg-panel-secondary)", color: "var(--text-primary)", border: "1px solid var(--border-primary)", borderRadius: 5, padding: 5 }}>
          {expiryOptions.length === 0 && <option value="">No valid expiries</option>}
          {expiryOptions.map(value => <option key={value} value={value}>{expiryDropdownLabel(value)}</option>)}
        </select>
      </label>
      <input aria-label="Filter strike" placeholder="Strike" value={query} onChange={e => setQuery(e.target.value)} style={{ width: 76, background: "var(--bg-panel-secondary)", color: "var(--text-primary)", border: "1px solid var(--border-primary)", borderRadius: 5, padding: 6 }} />

    </div>
    <div role="tablist" aria-label="Option chain views" style={{ display: "flex", gap: 6, padding: "8px 10px", borderBottom: "1px solid var(--border-primary)" }}>
      {(["Chain", "OI", "Greeks"] as const).map(tab => (
        <button key={tab} type="button" role="tab" aria-selected={activeTab === tab}
          onClick={() => setActiveTab(tab)}
          style={{ ...buttonStyle, flex: 1, fontWeight: activeTab === tab ? 700 : 400,
            background: activeTab === tab ? "var(--accent-bg)" : "var(--bg-panel-secondary)" }}>
          {tab}
        </button>
      ))}
    </div>
    {activeTab !== "Chain" && (
      <div role="status" style={{ margin: 10, padding: 12, border: "1px solid var(--border-primary)", borderRadius: 6, color: "var(--text-secondary)", lineHeight: 1.5 }}>
        {activeTab === "OI"
          ? "Open Interest data is unavailable: the current option-chain endpoint supplies contract-master data only."
          : "Greeks data is unavailable: the current option-chain endpoint does not supply verified provider Greeks."}
      </div>
    )}
    {activeTab === "Chain" && <>
    <div style={{ display: "grid", gridTemplateColumns: "1fr 74px 1fr", padding: "8px 10px", background: "var(--bg-panel-secondary)", borderBottom: "1px solid var(--border-primary)", color: "var(--text-secondary)", fontWeight: 700 }}>
      <span>CALL</span><span style={{ textAlign: "center" }}>STRIKE</span><span style={{ textAlign: "right" }}>PUT</span>
    </div>
    <div style={{ flex: 1, minHeight: 0, overflow: "auto" }}>
      {loading && <div style={{ padding: 16, color: "var(--text-secondary)" }}>Loading {broker.toUpperCase()} option contracts…</div>}
      {!loading && error && <div role="status" style={{ margin: 10, padding: 10, border: "1px solid var(--border-primary)", borderRadius: 6, color: "var(--text-secondary)", lineHeight: 1.5 }}>{error}</div>}
	        {focusStrike === undefined && !loading && (
        <div
          role="status"
          style={{
            padding: 16,
            color: "var(--text-secondary)",
            textAlign: "center",
            lineHeight: 1.5
          }}
        >
          {brokerPath === "indstocks" && allStrikes.length
            ? "Underlying spot price unavailable. Showing IndStocks contracts in strike order; ATM centering will activate when a verified price arrives."
            : "Underlying spot price unavailable. The ATM-centred option chain will appear when a verified underlying price is available."}
        </div>
      )}
      {strikes.map(strike => {
        const ce = callByStrike.get(strike), pe = putByStrike.get(strike);
        return <div key={strike} style={{ display: "grid", gridTemplateColumns: "1fr 74px 1fr", alignItems: "stretch", minHeight: 44, borderBottom: "1px solid var(--border-primary)", background: focusStrike === strike ? "var(--accent-bg)" : selectedStrike === strike ? "var(--bg-panel-secondary)" : "transparent" }}>
          <button type="button" disabled={!ce} onClick={() => ce && onSelect(ce)} title={ce?.symbol || "Call contract unavailable"} style={{ ...buttonStyle, border: 0, borderRadius: 0, textAlign: "left", opacity: ce ? 1 : .65, background: selectedStrike === strike && String(selectedType).toUpperCase().includes("CE") ? "var(--accent-bg)" : "transparent", color: "var(--text-primary)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            <span style={{ display: "block", fontWeight: 600 }}>{ce ? (ce.displayName || ce.tradingSymbol || ce.symbol) : "Unavailable"}</span>
          </button>
          <button type="button" onClick={() => { const chosen = ce || pe; if (chosen) onSelect(chosen); }} style={{ ...buttonStyle, borderTop: 0, borderBottom: 0, borderRadius: 0, padding: 2, fontWeight: 700, background: selectedStrike === strike ? "var(--accent-primary)" : focusStrike === strike ? "#2563eb" : "var(--bg-panel-secondary)", color: (selectedStrike === strike || focusStrike === strike) ? "#fff" : "var(--text-primary)" }}>{strike.toLocaleString("en-IN")}</button>
          <button type="button" disabled={!pe} onClick={() => pe && onSelect(pe)} title={pe?.symbol || "Put contract unavailable"} style={{ ...buttonStyle, border: 0, borderRadius: 0, textAlign: "right", opacity: pe ? 1 : .65, background: selectedStrike === strike && String(selectedType).toUpperCase().includes("PE") ? "var(--accent-bg)" : "transparent", color: "var(--text-primary)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            <span style={{ display: "block", fontWeight: 600 }}>{pe ? (pe.displayName || pe.tradingSymbol || pe.symbol) : "Unavailable"}</span>
          </button>
        </div>;
      })}
    </div>
    </>}
    <div style={{ padding: "8px 12px", borderTop: "1px solid var(--border-primary)", color: "var(--text-muted)", fontSize: 10, lineHeight: 1.4 }}>
      Contract-master data only. Live LTP, OI, bid/ask and Greeks are not wired to this panel. ATM centering requires a verified live underlying spot price.
    </div>
  </aside>;
}

