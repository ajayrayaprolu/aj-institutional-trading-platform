import { useMemo, useState } from "react";
import { useTheme } from "../theme/useTheme";
import { Play, RefreshCw, TrendingUp, ShieldAlert } from "lucide-react";
import type { CSSProperties } from "react";

type Broker = "fyers" | "indstocks" | "aliceblue" | "zerodha" | "yahoo" | "dhan";
type Timeframe = "1m" | "5m" | "15m" | "30m" | "1h" | "1d";
type Candle = { time: number; open: number; high: number; low: number; close: number; volume?: number; };
type Trade = { entryTime: number; exitTime: number; entryPrice: number; exitPrice: number; pnl: number; returnPct: number; barsHeld: number; };
type Result = { trades: Trade[]; netProfit: number; winRate: number; profitFactor: number; expectancy: number; maxDrawdown: number; equity: number[]; };

const API: Record<Broker, (symbol: string, tf: Timeframe) => string> = {
  fyers: (s, tf) => `/api/fyers/history?symbol=${encodeURIComponent(s)}&timeframe=${encodeURIComponent(tf)}`,
  indstocks: (s, tf) => `/api/indstocks/history?symbol=${encodeURIComponent(s)}&timeframe=${encodeURIComponent(tf)}`,
  dhan: (s, tf) => `/api/dhan/history?symbol=${encodeURIComponent(s)}&timeframe=${encodeURIComponent(tf)}`,
  aliceblue: (s, tf) => `/api/aliceblue/history?symbol=${encodeURIComponent(s)}&timeframe=${encodeURIComponent(tf)}`,
  zerodha: (s, tf) => `/api/zerodha/history/${encodeURIComponent(s)}?timeframe=${encodeURIComponent(tf)}`,
  yahoo: (s, tf) => `/api/yahoo/${encodeURIComponent(s)}?timeframe=${encodeURIComponent(tf)}`,
};

function toMs(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value)) return value < 1e12 ? value * 1000 : value;
  const n = Number(value);
  if (value !== "" && Number.isFinite(n)) return n < 1e12 ? n * 1000 : n;
  const parsed = Date.parse(String(value ?? ""));
  return Number.isFinite(parsed) ? parsed : NaN;
}
function normalizeCandles(payload: unknown): Candle[] {
  let rows: unknown = payload;
  if (rows && typeof rows === "object" && !Array.isArray(rows)) {
    const obj = rows as Record<string, unknown>;
    rows = obj.candles ?? obj.data ?? obj.history ?? obj.result ?? obj.rows ?? [];
    if (rows && typeof rows === "object" && !Array.isArray(rows)) {
      const nested = rows as Record<string, unknown>;
      rows = nested.candles ?? nested.data ?? [];
    }
  }
  if (!Array.isArray(rows)) return [];
  const out: Candle[] = [];
  for (const item of rows) {
    let c: Candle | null = null;
    if (Array.isArray(item) && item.length >= 5) {
      c = { time: toMs(item[0]), open: Number(item[1]), high: Number(item[2]), low: Number(item[3]), close: Number(item[4]), volume: Number(item[5] ?? 0) };
    } else if (item && typeof item === "object") {
      const r = item as Record<string, unknown>;
      c = {
        time: toMs(r.time ?? r.timestamp ?? r.ts ?? r.date ?? r.t),
        open: Number(r.open ?? r.o), high: Number(r.high ?? r.h),
        low: Number(r.low ?? r.l), close: Number(r.close ?? r.c),
        volume: Number(r.volume ?? r.v ?? 0),
      };
    }
    if (c && Number.isFinite(c.time) && [c.open, c.high, c.low, c.close].every(Number.isFinite)) out.push(c);
  }
  return out.sort((a, b) => a.time - b.time).filter((c, i, a) => i === 0 || c.time !== a[i - 1].time);
}
function ema(values: number[], period: number): number[] {
  const out: number[] = []; const alpha = 2 / (period + 1); let current = values[0] ?? 0;
  values.forEach((v, i) => { current = i === 0 ? v : alpha * v + (1 - alpha) * current; out.push(current); });
  return out;
}
function rsi(values: number[], period = 14): number[] {
  const out = Array(values.length).fill(50) as number[];
  let gain = 0, loss = 0;
  for (let i = 1; i < values.length; i++) {
    const d = values[i] - values[i - 1]; gain += Math.max(0, d); loss += Math.max(0, -d);
    if (i >= period) {
      if (i > period) {
        const prev = values[i - period - 1], next = values[i - period];
        gain -= Math.max(0, next - prev); loss -= Math.max(0, prev - next);
      }
      const avgG = gain / period, avgL = loss / period;
      out[i] = avgL === 0 ? 100 : 100 - 100 / (1 + avgG / avgL);
    }
  }
  return out;
}
function runBacktest(candles: Candle[], strategy: string, startingCapital: number, quantity: number, feePct: number): Result {
  const closes = candles.map(c => c.close);
  const fast = ema(closes, 9), slow = ema(closes, 21), rs = rsi(closes);
  const trades: Trade[] = []; let entry: { index: number; price: number; } | null = null;
  for (let i = 1; i < candles.length; i++) {
    // Signals are evaluated using the completed bar; simulated fill is at that bar's close.
    const buy = strategy === "EMA Crossover"
      ? fast[i - 1] <= slow[i - 1] && fast[i] > slow[i]
      : rs[i - 1] >= 30 && rs[i] < 30;
    const sell = strategy === "EMA Crossover"
      ? fast[i - 1] >= slow[i - 1] && fast[i] < slow[i]
      : rs[i - 1] <= 70 && rs[i] > 70;
    if (buy && !entry) entry = { index: i, price: candles[i].close };
    else if (sell && entry) {
      const gross = (candles[i].close - entry.price) * quantity;
      const fees = (entry.price + candles[i].close) * quantity * feePct / 100;
      const pnl = gross - fees;
      trades.push({ entryTime: candles[entry.index].time, exitTime: candles[i].time, entryPrice: entry.price, exitPrice: candles[i].close, pnl, returnPct: entry.price ? pnl / (entry.price * quantity) * 100 : 0, barsHeld: i - entry.index });
      entry = null;
    }
  }
  const equity: number[] = []; let balance = startingCapital;
  for (const t of trades) { balance += t.pnl; equity.push(balance); }
  let peak = startingCapital, maxDrawdown = 0;
  for (const e of equity) { peak = Math.max(peak, e); maxDrawdown = Math.max(maxDrawdown, peak - e); }
  const wins = trades.filter(t => t.pnl > 0), losses = trades.filter(t => t.pnl < 0);
  const grossWin = wins.reduce((s, t) => s + t.pnl, 0), grossLoss = Math.abs(losses.reduce((s, t) => s + t.pnl, 0));
  return { trades, netProfit: trades.reduce((s, t) => s + t.pnl, 0), winRate: trades.length ? wins.length / trades.length * 100 : 0, profitFactor: grossLoss ? grossWin / grossLoss : grossWin ? Infinity : 0, expectancy: trades.length ? trades.reduce((s, t) => s + t.pnl, 0) / trades.length : 0, maxDrawdown, equity };
}
const money = (v: number) => `${v < 0 ? "-" : ""}₹${Math.abs(v).toLocaleString("en-IN", { maximumFractionDigits: 2, minimumFractionDigits: 2 })}`;
const date = (v: number) => new Date(v).toLocaleString();

export default function BacktestLabPage() {
  const theme = useTheme() as { theme?: string; isDark?: boolean; };
  const dark = theme.isDark ?? theme.theme !== "light";
  const palette = {
    bg: dark ? "#050b16" : "#eef3f9",
    panel: dark ? "#0b1423" : "#fff",
    panel2: dark ? "#101c2e" : "#f8fafc",
    line: dark ? "#243247" : "#d7e1ed",
    text: dark ? "#eaf2ff" : "#15243a",
    muted: dark ? "#91a3bc" : "#64748b",
  };
  const [broker, setBroker] = useState<Broker>("fyers");
  const [symbol, setSymbol] = useState("NSE:SBIN-EQ");
  const [timeframe, setTimeframe] = useState<Timeframe>("5m");
  const [strategy, setStrategy] = useState("EMA Crossover");
  const [from, setFrom] = useState(() => { const d = new Date(); d.setDate(d.getDate() - 30); return d.toISOString().slice(0, 10); });
  const [to, setTo] = useState(() => new Date().toISOString().slice(0, 10));
  const [capital, setCapital] = useState(100000);
  const [quantity, setQuantity] = useState(1);
  const [feePct, setFeePct] = useState(0.03);
  const [candles, setCandles] = useState<Candle[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [result, setResult] = useState<Result | null>(null);

  const filtered = useMemo(() => {
    const start = new Date(`${from}T00:00:00`).getTime();
    const end = new Date(`${to}T23:59:59.999`).getTime();
    return candles.filter(c => c.time >= start && c.time <= end);
  }, [candles, from, to]);
  const styles = useMemo(() => ({
    page: { minHeight: "100vh", padding: "0 22px 24px", background: "var(--background, #0b1020)", color: "var(--foreground, #e5e7eb)", fontFamily: "inherit" } as CSSProperties,
    panel: { background: dark ? "rgba(22,30,48,.92)" : "#fff", border: `1px solid ${dark ? "#26334a" : "#d9e0ea"}`, borderRadius: 14, padding: 18 } as CSSProperties,
    field: { width: "100%", boxSizing: "border-box", marginTop: 7, padding: "10px 11px", borderRadius: 8, border: `1px solid ${dark ? "#34435c" : "#cbd5e1"}`, background: dark ? "#0e1728" : "#fff", color: dark ? "#e5e7eb" : "#111827" } as CSSProperties,
    muted: { color: dark ? "#9caec5" : "#64748b" } as CSSProperties,
  }), [dark]);

  async function loadAndRun() {
    if (!symbol.trim()) { setError("Enter a symbol."); return; }
    if (new Date(from).getTime() > new Date(to).getTime()) { setError("Start date must be on or before end date."); return; }
    setLoading(true); setError(""); setResult(null); setLoaded(false);
    try {
      const response = await fetch(API[broker](symbol.trim(), timeframe), { credentials: "include", cache: "no-store" });
      const body = await response.json().catch(() => null);
      if (!response.ok) throw new Error(body?.error ?? body?.message ?? `Historical data request failed (${response.status}).`);
      const all = normalizeCandles(body);
      if (!all.length) throw new Error("The historical-data endpoint returned no recognizable candles. Check symbol format, broker session, and endpoint response.");
      setCandles(all); setLoaded(true);
      const start = new Date(`${from}T00:00:00`).getTime(), end = new Date(`${to}T23:59:59.999`).getTime();
      const inRange = all.filter(c => c.time >= start && c.time <= end);
      if (inRange.length < 30) throw new Error(`Only ${inRange.length} candles fall in the selected date range. Choose a wider range or another timeframe.`);
      setResult(runBacktest(inRange, strategy, Math.max(0, capital), Math.max(1, quantity), Math.max(0, feePct)));
    } catch (e) { setError(e instanceof Error ? e.message : "Backtest failed."); }
    finally { setLoading(false); }
  }
  const metricCards = result ? [
    ["Net P&L", money(result.netProfit), result.netProfit >= 0],
    ["Win rate", `${result.winRate.toFixed(1)}%`, result.winRate >= 50],
    ["Profit factor", Number.isFinite(result.profitFactor) ? result.profitFactor.toFixed(2) : "∞", result.profitFactor >= 1],
    ["Expectancy", money(result.expectancy), result.expectancy >= 0],
    ["Max drawdown", money(result.maxDrawdown), false],
    ["Closed trades", String(result.trades.length), true],
  ] as const : [];

  return <main style={styles.page}>
    <header style={{ display: "flex", justifyContent: "flex-start", alignItems: "flex-start", gap: 18, flexWrap: "wrap", marginBottom: 12 }}>
      <div>
        <h1 style={{ margin: "10px 0 8px", fontSize: "clamp(27px, 3vw, 38px)", letterSpacing: "-.045em", lineHeight: 1.12, fontWeight: 850 }}>Backtest Lab</h1>
        <p style={{ margin: 0, maxWidth: 800, color: palette.muted, fontSize: 13, lineHeight: 1.7 }}>Historical data · simulated fills · performance analytics</p>
      </div>
    </header>

    <section style={{ ...styles.panel, marginBottom: 18 }}>
      <div style={{ fontSize: 16, fontWeight: 750, marginBottom: 16 }}>Backtest configuration</div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(175px,1fr))", gap: 14 }}>
        <label>Historical source<select style={styles.field} value={broker} onChange={e => setBroker(e.target.value as Broker)}>{(["fyers", "indstocks", "aliceblue", "zerodha", "yahoo", "dhan"] as Broker[]).map(x => <option key={x} value={x}>{x === "indstocks" ? "INDSTOCKS" : x === "aliceblue" ? "AliceBlue" : x === "yahoo" ? "Yahoo" : x.toUpperCase()}</option>)}</select></label>
        <label>Symbol<input style={styles.field} value={symbol} onChange={e => setSymbol(e.target.value)} placeholder="NSE:SBIN-EQ" /></label>
        <label>Timeframe<select style={styles.field} value={timeframe} onChange={e => setTimeframe(e.target.value as Timeframe)}>{(["1m", "5m", "15m", "30m", "1h", "1d"] as Timeframe[]).map(x => <option key={x}>{x}</option>)}</select></label>
        <label>Strategy<select style={styles.field} value={strategy} onChange={e => setStrategy(e.target.value)}><option>EMA Crossover</option><option>RSI Reversal</option></select></label>
        <label>From<input style={styles.field} type="date" value={from} onChange={e => setFrom(e.target.value)} /></label>
        <label>To<input style={styles.field} type="date" value={to} onChange={e => setTo(e.target.value)} /></label>
        <label>Starting capital (₹)<input style={styles.field} type="number" min="0" value={capital} onChange={e => setCapital(Number(e.target.value))} /></label>
        <label>Quantity<input style={styles.field} type="number" min="1" value={quantity} onChange={e => setQuantity(Number(e.target.value))} /></label>
        <label>Fee per side (%)<input style={styles.field} type="number" min="0" step="0.01" value={feePct} onChange={e => setFeePct(Number(e.target.value))} /></label>
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap", marginTop: 18 }}>
        <button onClick={loadAndRun} disabled={loading} style={{ display: "inline-flex", alignItems: "center", gap: 9, padding: "11px 17px", border: 0, borderRadius: 9, background: loading ? "#64748b" : "#2563eb", color: "#fff", fontWeight: 750, cursor: loading ? "wait" : "pointer" }}>{loading ? <RefreshCw size={17} /> : <Play size={17} />} {loading ? "Loading history…" : "Run backtest"}</button>
        <span style={{ fontSize: 12, ...styles.muted }}>Uses historical candles only. No live orders are submitted.</span>
      </div>
      {error && <div role="alert" style={{ marginTop: 15, padding: 12, borderRadius: 9, border: "1px solid #f87171", background: dark ? "rgba(127,29,29,.22)" : "#fef2f2", color: dark ? "#fecaca" : "#991b1b" }}><ShieldAlert size={16} style={{ verticalAlign: "middle", marginRight: 8 }} />{error}</div>}
    </section>

    {loaded && <div style={{ ...styles.muted, marginBottom: 12 }}>Loaded {candles.length.toLocaleString()} candles from the source; {filtered.length.toLocaleString()} are inside the selected date range.</div>}
    {result && <><section style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(155px,1fr))", gap: 12, marginBottom: 18 }}>
      {metricCards.map(([label, value, positive]) => <div key={label} style={styles.panel}><div style={{ fontSize: 12, ...styles.muted, marginBottom: 9 }}>{label}</div><div style={{ fontSize: 22, fontWeight: 800, color: label === "Max drawdown" ? "#f97316" : positive ? "#22c55e" : "#ef4444" }}>{value}</div></div>)}
    </section>
      <section style={styles.panel}>
        <div style={{ display: "flex", alignItems: "center", gap: 9, fontSize: 16, fontWeight: 750, marginBottom: 14 }}><TrendingUp size={19} /> Trade journal</div>
        <div style={{ overflowX: "auto" }}><table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13, textAlign: "left" }}><thead><tr>{["#", "Entry time", "Exit time", "Entry", "Exit", "P&L", "Return", "Bars"].map(x => <th key={x} style={{ padding: "11px 9px", borderBottom: "1px solid #475569", whiteSpace: "nowrap" }}>{x}</th>)}</tr></thead><tbody>
          {result.trades.length === 0 ? <tr><td colSpan={8} style={{ padding: 22, textAlign: "center", ...styles.muted }}>No completed trades for these settings and candles.</td></tr> : result.trades.slice().reverse().map((t, i) => <tr key={`${t.entryTime}-${i}`}><td style={{ padding: "10px 9px", borderBottom: "1px solid #334155" }}>{result.trades.length - i}</td><td style={{ padding: "10px 9px", whiteSpace: "nowrap" }}>{date(t.entryTime)}</td><td style={{ padding: "10px 9px", whiteSpace: "nowrap" }}>{date(t.exitTime)}</td><td style={{ padding: "10px 9px" }}>{t.entryPrice.toFixed(2)}</td><td style={{ padding: "10px 9px" }}>{t.exitPrice.toFixed(2)}</td><td style={{ padding: "10px 9px", color: t.pnl >= 0 ? "#22c55e" : "#ef4444" }}>{money(t.pnl)}</td><td style={{ padding: "10px 9px" }}>{t.returnPct.toFixed(2)}%</td><td style={{ padding: "10px 9px" }}>{t.barsHeld}</td></tr>)}
        </tbody></table></div>
      </section></>}
    <p style={{ fontSize: 12, lineHeight: 1.6, marginTop: 18, ...styles.muted }}>Prototype limitations: EMA(9/21) and RSI(14) are built-in examples; entries/exits are simulated at completed candle closes. This version does not model slippage, spread, partial fills, corporate actions, options contract multipliers, taxes, margin, or intrabar stop/target execution. Verify the selected provider’s symbol format and history coverage before relying on results.</p>
  </main>;
}
