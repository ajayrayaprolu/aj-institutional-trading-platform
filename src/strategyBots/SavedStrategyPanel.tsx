// File : src/strategyBots/SavedStrategyPanel.tsx — option strategy builder: legs on the left, payoff on the right.
import { useEffect, useState, type CSSProperties } from 'react';
import { marketSocket } from '../websocket/MarketSocket';
import { useExecutionModeStatus } from '../core/useExecutionMode';
import { savedStrategyApi, type StrategyApiRecord } from '../services/savedStrategyApi';
import { loadStrategyBotStrikeGuidance, type StrategyBotStrikeGuidance } from './strategyBotStrikeGuidance';

type Leg = { id: number; on?: boolean; segment: string; side: 'BUY' | 'SELL'; optionType: 'CE' | 'PE'; strikeType: string; strike: number; lots: number; expiry: string; price?: number };
type Run = { id: string; name: string; symbol: string; slPct: number; rr: number; legs: { key: string; side: string; qty: number; entry: number }[] };
type Position = { symbol?: string; brokerSymbol?: string; instrumentId?: string; netQuantity?: number; averagePrice?: number; lastPrice?: number; ltp?: number };
const holds = (p: Position, key: string) => Number(p.netQuantity) !== 0 && [p.instrumentId, p.brokerSymbol, p.symbol].includes(key);
const readRuns = (store: string): Run[] => { try { return JSON.parse(localStorage.getItem(store) || '[]') as Run[]; } catch { return []; } };
const strategyType = (legs: Leg[]) => {
  if (legs.length === 1) return `${legs[0].side === 'BUY' ? 'Long' : 'Short'} ${legs[0].optionType === 'CE' ? 'Call' : 'Put'}`;
  const [a, b] = legs;
  if (legs.length !== 2) return 'Multi-leg';
  if (a.optionType === b.optionType && a.side !== b.side) { const buy = a.side === 'BUY' ? a : b, sell = buy === a ? b : a; return a.optionType === 'CE' ? (buy.strike < sell.strike ? 'Bull Call Spread' : 'Bear Call Spread') : (buy.strike > sell.strike ? 'Bear Put Spread' : 'Bull Put Spread'); }
  if (a.optionType !== b.optionType && a.side === b.side) return `${a.side === 'BUY' ? 'Long' : 'Short'} ${a.strike === b.strike ? 'Straddle' : 'Strangle'}`;
  return 'Two-leg';
};
type Draft = { rr?: number; slPct?: number; from: string; symbol: string; expiry: string; qty: number; legs: Leg[] };
const P = '#8b5cf6', LINE = 'var(--chart-border)', BG = 'var(--bg-panel)', TXT = 'var(--text-primary)', MUT = 'var(--text-muted)';
const box: CSSProperties = { border: `1px solid ${LINE}`, borderRadius: 8, background: BG, color: TXT, padding: '7px 10px', fontSize: 13, cursor: 'pointer' };
const day = (iso: string) => iso ? new Date(`${iso}T12:00:00+05:30`).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: '2-digit' }) : '—';
const cdf = (x: number) => { const t = 1 / (1 + 0.2316419 * Math.abs(x)); const d = 0.3989423 * Math.exp(-x * x / 2) * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274)))); return x > 0 ? 1 - d : d; };
const intrinsic = (l: Leg, s: number) => Math.max(0, l.optionType === 'CE' ? s - l.strike : l.strike - s);
const model = (l: Leg, s: number, v: number, t: number) => { const a = (Math.log(s / l.strike) + v * v * t / 2) / (v * Math.sqrt(t)), b = a - v * Math.sqrt(t); return l.optionType === 'CE' ? s * cdf(a) - l.strike * cdf(b) : l.strike * cdf(-b) - s * cdf(-a); };
const implied = (l: Leg, s: number, t: number) => { let lo = 0.01, hi = 3; for (let i = 0; i < 40; i++) { const m = (lo + hi) / 2; if (model(l, s, m, t) > Number(l.price)) hi = m; else lo = m; } return lo; };

const blankLegs = (): Leg[] => (['BUY', 'SELL'] as const).map((side, i) => ({ id: i + 1, segment: 'Options', side, optionType: i ? 'PE' : 'CE', strikeType: 'ATM', strike: 0, lots: 1, expiry: 'Weekly' }));

export default function SavedStrategyPanel({ broker }: { broker: string }) {
  const [list, setList] = useState<StrategyApiRecord[]>([]);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [chain, setChain] = useState<{ key: string; data?: StrategyBotStrikeGuidance & { expiries?: string[]; lastClose?: boolean; contracts?: { strike: number; type: string; symbol: string; exchange: string; lotSize?: number; instrumentId?: string; brokerSymbol?: string; tradingSymbol?: string }[] }; error?: string } | null>(null);
  const [note, setNote] = useState('');
  const [search, setSearch] = useState<string | null>(null);
  const [hover, setHover] = useState<number | null>(null);
  const [tab, setTab] = useState('Payoff Graph');
  const [hits, setHits] = useState<{ symbol: string; name: string }[]>([]);
  const [manual, setManual] = useState<Record<string, number>>({});

  useEffect(() => {
    savedStrategyApi.list(broker).then((r) => setList(r.strategies)).catch((e: Error) => setNote(e.message));
  }, [broker]);

  const load = (s: StrategyApiRecord): Draft => {
    const extra = s as StrategyApiRecord & { expiryDate?: string; qty?: number; rr?: number; slPct?: number };
    return { from: s.id, symbol: s.underlying, expiry: extra.expiryDate ?? '', qty: extra.qty ?? 1, legs: s.legs as Leg[], rr: extra.rr, slPct: extra.slPct };
  };
  const view: Draft = draft ?? (list[0] ? load(list[0]) : { from: '', symbol: 'NIFTY', expiry: '', qty: 1, legs: blankLegs() });
  const key = `${broker}|${view.symbol}|${view.expiry}|${manual[view.symbol] ?? 0}`;
  useEffect(() => {
    const c = new AbortController();
    const [b, symbol, expiry, typed] = key.split('|');
    loadStrategyBotStrikeGuidance(b as Parameters<typeof loadStrategyBotStrikeGuidance>[0], symbol, (expiry || 'nearest') as 'nearest', c.signal, Number(typed))
      .then((data) => setChain({ key, data }))
      .catch((e: Error) => { if (!c.signal.aborted) setChain({ key, error: e.message }); });
    return () => c.abort();
  }, [key]);

  useEffect(() => {
    if (!search || search.trim().length < 2) return;
    const c = new AbortController();
    fetch(`/api/fyers/symbols/search?q=${encodeURIComponent(search.trim())}&limit=30`, { credentials: 'include', signal: c.signal })
      .then((r) => r.json())
      .then((p: { results?: Record<string, string>[] }) => setHits((p.results ?? []).filter((r) => !r.optionType && !/\d(CE|PE|FUT)$|\d{2}[A-Z]{3}\d{2}/.test(r.symbol ?? '')).slice(0, 8)
        .map((r) => ({ symbol: String(r.underlyingSymbol ?? r.symbol ?? '').replace(/-EQ$/, ''), name: r.companyName ?? r.displayName ?? r.name ?? '' }))))
      .catch(() => setHits([]));
    return () => c.abort();
  }, [broker, search]);

  const [company, setCompany] = useState<{ symbol: string; name: string } | null>(null);
  useEffect(() => {
    const c = new AbortController();
    fetch(`/api/fyers/symbols/search?q=${encodeURIComponent(view.symbol)}&limit=30`, { credentials: 'include', signal: c.signal })
      .then((r) => r.json())
      .then((j: { results?: { symbol?: string; companyName?: string }[] }) => setCompany({ symbol: view.symbol, name: j.results?.find((x) => x.symbol === view.symbol)?.companyName ?? '' }))
      .catch(() => {});
    return () => c.abort();
  }, [view.symbol]);
  const data = chain?.key === key ? chain.data : undefined;
  // Live ticks: the underlying, plus every contract used by a leg.
  const [ticks, setTicks] = useState<Record<string, number>>({});
  const tickKey = (symbol: string) => `${broker}|${symbol}`;
  const contractFor = (l: Leg) => data?.contracts?.find((c) => c.strike === l.strike && c.type === l.optionType);
  const spot = ticks[tickKey(view.symbol)] ?? data?.spot ?? 0;
  const legs = view.legs.map((l) => ({ ...l, strike: data && (!data.strikes.includes(l.strike) || (l.strikeType === 'ATM' && !l.price)) ? data.calls.atm : l.strike }));
  // IndStocks streams stocks by its own code (NSE_nnnn), not by the NSE symbol.
  const [nseCode, setNseCode] = useState<{ symbol: string; code: string } | null>(null);
  useEffect(() => {
    if (broker !== 'indstocks' || company?.symbol !== view.symbol || !company.name) return;
    fetch(`/api/indstocks/symbols/search?q=${encodeURIComponent(view.symbol)}&limit=30`, { credentials: 'include' })
      .then((r) => r.json())
      .then((j: { results?: { symbol?: string; companyName?: string; name?: string }[] }) => {
        const hit = (j.results as { symbol?: string; tradingSymbol?: string; exchange?: string }[] | undefined)?.find((x) => x.exchange === 'NSE' && x.tradingSymbol === view.symbol && x.symbol?.startsWith('NSE_'));
        if (hit?.symbol) setNseCode({ symbol: view.symbol, code: hit.symbol });
      })
      .catch(() => {});
  }, [broker, view.symbol, company]);
  const feed = nseCode?.symbol === view.symbol ? nseCode.code : view.symbol;

  const wanted = JSON.stringify([
    { symbol: view.symbol, feed, exchange: ['SENSEX', 'BANKEX'].includes(view.symbol) ? 'BSE' : 'NSE' },
    ...legs.flatMap((l) => { const c = contractFor(l); if (!c) return [];
      if (broker !== 'indstocks') return [{ symbol: c.symbol, exchange: c.exchange }];
      // IndStocks option ticks arrive as NFO_/BFO_, so subscribe under the same prefix.
      const foExchange = ['SENSEX', 'BANKEX'].includes(view.symbol) ? 'BFO' : 'NFO';
      return [{ symbol: c.symbol, feed: c.symbol.replace(/^[A-Z]+_/, `${foExchange}_`), exchange: foExchange }]; }),
  ]);
  useEffect(() => {
    const subs = JSON.parse(wanted) as { feed?: string; symbol: string; exchange: string }[];
    const ids = subs.map((sub, i) => {
      const requestId = `builder-${broker}-${i}-${sub.feed ?? sub.symbol}`;
      marketSocket.subscribe({ requestId, provider: broker, symbol: sub.feed ?? sub.symbol, exchange: sub.exchange, accountKey: 'primary' }, (q) => {
        if (Number(q.ltp) > 0) setTicks((old) => ({ ...old, [`${broker}|${sub.symbol}`]: Number(q.ltp) }));
      });
      return requestId;
    });
    marketSocket.connect();
    return () => ids.forEach((id) => marketSocket.unsubscribe(id));
  }, [broker, wanted]);
  // A typed price wins; otherwise the live premium is used.
  const priced = legs.map((l) => ({ ...l, price: l.price ?? ticks[tickKey(contractFor(l)?.symbol ?? '')] }));
  const moneyness = (l: Leg) => !spot || !l.strike ? '' : data && l.strike === data.calls.atm ? 'ATM' : (l.optionType === 'CE' ? l.strike < spot : l.strike > spot) ? 'ITM' : 'OTM';
  const mode = useExecutionModeStatus(broker);
  const [busy, setBusy] = useState(false);
  const rr = view.rr ?? 2, slPct = view.slPct ?? 25;
  const store = `aj-runs:${broker}:${mode.mode ?? 'off'}`;
  const [open, setOpen] = useState<{ store: string; rows: Position[] } | null>(null);
  useEffect(() => {
    if (!mode.mode) return;
    let alive = true;
    const url = `/api/execution/${mode.mode === 'paper' ? 'paper/snapshot' : 'positions'}?broker=${encodeURIComponent(broker)}`;
    const read = () => fetch(url, { credentials: 'include' }).then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((j) => { if (alive) setOpen({ store, rows: j.positions ?? j.data?.positions ?? [] }); }).catch(() => {});
    void read();
    const timer = window.setInterval(() => void read(), 5000);
    return () => { alive = false; window.clearInterval(timer); };
  }, [broker, mode.mode, store]);
  const rows = open?.store === store ? open.rows.filter((p) => Number(p.netQuantity) !== 0) : [];
  const running = readRuns(store).filter((run) => run.legs.every((l) => rows.some((p) => holds(p, l.key))));
  const others = rows.filter((p) => !running.some((run) => run.legs.some((l) => holds(p, l.key))));
  const lot = Number(legs.map(contractFor).find(Boolean)?.lotSize) || 0;
  const perLot = lot > 1 ? lot : view.qty;
  const chosen = legs.filter((l) => l.on !== false);
  const live = mode.mode === 'quick';
  const route = live ? 'LIVE (Quick Trade)' : 'PAPER';
  const blocked = !mode.available || !mode.mode ? 'Turn on Paper Trade or Quick Trade on AlgoHome to execute'
    : !chosen.length ? 'Add a leg' : chosen.some((l) => !contractFor(l)?.instrumentId) ? 'Contract not loaded for every leg'
    : new Set(chosen.map((l) => contractFor(l)!.instrumentId)).size < chosen.length ? 'Two legs use the same contract'
    : lot < 1 ? 'Lot size not available' : '';
  const premium = chosen.reduce((sum, l) => sum + (l.side === 'BUY' ? 1 : -1) * Number(priced.find((p) => p.id === l.id)?.price ?? NaN) * l.lots * perLot, 0);
  const risk = Math.abs(premium) * slPct / 100;
  const uncovered = (['CE', 'PE'] as const).some((t) => { const lots = (side: string) => chosen.filter((l) => l.optionType === t && l.side === side).reduce((n, l) => n + l.lots, 0); return lots('SELL') > lots('BUY'); });
  const levels = uncovered ? 'No stop loss or target: a sold option is uncovered, loss can be very large' : risk > 0 ? `Stop loss ₹${Math.round(risk).toLocaleString('en-IN')} · Target ₹${Math.round(risk * rr).toLocaleString('en-IN')}` : 'Stop loss and target need a price on every leg';
  const execute = async () => {
    const orders = [...chosen].sort((a, b) => Number(a.side === 'SELL') - Number(b.side === 'SELL'));
    const describe = orders.map((l) => `${l.side} ${view.symbol} ${l.strike} ${l.optionType} x ${l.lots * perLot}`);
    const warning = live ? 'WARNING: REAL orders will be sent to your broker with real money.\nEach leg is a separate order, so one can fill while another fails.' : 'Simulated order. No money is used.';
    if (!window.confirm(`${route} on ${broker.toUpperCase()}, expiry ${data!.expiry}, MARKET, MIS\n${warning}\n\n${describe.join('\n')}\n\n${levels}\n(Watched on this screen only. No stop-loss order is sent.)`)) return;
    setBusy(true);
    const done: string[] = [];
    const record: Run = { id: `${Date.now()}`, name: `${list.find((s) => s.id === view.from)?.name ?? strategyType(orders)} (${strategyType(orders)})`, symbol: view.symbol, slPct: uncovered ? 0 : slPct, rr, legs: [] };
    try {
      for (const [i, l] of orders.entries()) {
        const c = contractFor(l)!;
        const clientRequestId = `${live ? 'AJQT' : 'AJPT'}-${Date.now()}-${i}-${Math.random().toString(36).slice(2, 8)}`;
        const response = await fetch('/api/execution/orders', {
          method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': clientRequestId },
          body: JSON.stringify({ broker, mode: mode.mode, ...(live ? { confirmLiveOrder: true } : {}), accountKey: 'primary', symbol: c.tradingSymbol || c.symbol, brokerSymbol: c.brokerSymbol || c.symbol, instrumentId: c.instrumentId,
            exchange: ['SENSEX', 'BANKEX'].includes(view.symbol) ? 'BFO' : 'NFO', product: 'MIS', side: l.side, orderType: 'MARKET', quantity: l.lots * perLot, lotSize: perLot, validity: 'DAY', clientRequestId }),
        });
        const payload = await response.json().catch(() => ({}));
        if (!response.ok || payload?.success === false) throw new Error(`${describe[i]}: ${payload?.message || payload?.error || `HTTP ${response.status}`}`);
        const filled = Number(payload?.order?.filledQuantity) > 0;
        const status = String(payload?.order?.status ?? 'sent').toUpperCase();
        if (!/REJECT|CANCEL|FAIL/.test(status)) {
          record.legs.push({ key: c.instrumentId!, side: l.side, qty: l.lots * perLot, entry: Number(payload?.order?.averageFillPrice) || Number(priced.find((p) => p.id === l.id)?.price) || 0 });
          try { localStorage.setItem(store, JSON.stringify([...readRuns(store).filter((r) => r.id !== record.id), record].slice(-20))); } catch { /* storage unavailable */ }
        }
        done.push(`${describe[i]}: ${filled ? `filled at ${payload.order.averageFillPrice}` : `${status}, fill not confirmed`}`);
        window.dispatchEvent(new CustomEvent('aj:execution-order-updated', { detail: { broker, mode: mode.mode } }));
        if (/REJECT|CANCEL|FAIL/.test(status)) throw new Error('Stopped. Remaining legs were not sent.');
        // Never send a SELL behind an unconfirmed BUY without asking.
        const next = orders[i + 1];
        if (!filled && next) {
          if (!live) throw new Error('Stopped: waiting for a paper price. Remaining legs were not sent.');
          if (next.side === 'SELL' && l.side === 'BUY' && !window.confirm(`LIVE: the BUY leg's fill is not confirmed. Check your broker.\n\nSend the next SELL leg anyway?`)) throw new Error('SELL leg not sent.');
        }
      }
      setNote(`${live ? 'Live order' : 'Paper trade'}: ${done.join(' · ')}`);
    } catch (e) { setNote([...done, (e as Error).message].join(' · ')); }
    finally { setBusy(false); }
  };
  const update = (patch: Partial<Draft>) => { setNote(''); setDraft({ ...view, legs, ...patch }); };
  const change = (i: number, patch: Partial<Leg>) => update({ legs: legs.map((l, n) => n === i ? { ...l, ...patch } : l) });
  const make = (side: Leg['side'], optionType: Leg['optionType'], offset = 0, i = 0): Leg => {
    const s = data!.strikes, at = s.indexOf(data!.calls.atm);
    return { id: Date.now() + i, segment: 'Options', side, optionType, strikeType: 'Custom', strike: s[Math.max(0, Math.min(s.length - 1, at + offset))], lots: 1, expiry: 'Weekly' };
  };
  const fast: Record<string, () => Leg[]> = {
    'Buy ATM Call': () => [make('BUY', 'CE', 0, 1)],
    'Buy ATM Put': () => [make('BUY', 'PE', 0, 1)],
    'Bull Call Spread': () => [make('BUY', 'CE', 0, 1), make('SELL', 'CE', 4, 2)],
    'Bear Put Spread': () => [make('BUY', 'PE', 0, 1), make('SELL', 'PE', -4, 2)],
    'Long Straddle': () => [make('BUY', 'CE', 0, 1), make('BUY', 'PE', 0, 2)],
    'Short Strangle': () => [make('SELL', 'CE', 4, 1), make('SELL', 'PE', -4, 2)],
  };
  const save = async () => {
    const old = list.find((s) => s.id === view.from);
    const item = { timeframe: '5m', risk: 1, rules: [], exit: '', ...old, id: old?.id ?? crypto.randomUUID(), name: old?.name ?? `${view.symbol} strategy`, underlying: view.symbol, legs, expiryDate: data?.expiry ?? view.expiry, qty: view.qty, rr: view.rr ?? 2, slPct: view.slPct ?? 25, updatedAt: new Date().toISOString() };
    try {
      await savedStrategyApi.save(item, broker);
      setList((await savedStrategyApi.list(broker)).strategies); setDraft(load(item)); setNote('Saved.');
    } catch (e) { setNote((e as Error).message); }
  };

  const active = priced.filter((l) => l.on !== false && l.segment !== 'Futures');
  const ready = !!data && active.length > 0 && active.every((l) => Number(l.price) > 0);
  const demo = (strike: number, side: Leg['side'], price: number): Leg => ({ id: strike, segment: 'Options', side, optionType: 'CE', strikeType: 'Custom', strike, lots: 1, expiry: '', price });
  const used = ready ? active : [demo(25000, 'BUY', 180), demo(25300, 'SELL', 60)];
  const at = ready ? spot : 25050, qty = ready ? perLot : 75;
  const t = ready ? Math.max(1 / 365, (Date.parse(`${data!.expiry}T15:30:00+05:30`) - Date.now()) / 31536e6) : 7 / 365;
  const vols = used.map((l) => implied(l, at, t));
  const sd = at * vols.reduce((a, v) => a + v, 0) / vols.length * Math.sqrt(1 / 365);
  const sign = (l: Leg) => (l.side === 'BUY' ? 1 : -1) * l.lots * qty;
  const total = (s: number, today: boolean, left = t) => used.reduce((sum, l, i) => sum + sign(l) * ((today && left > 0 ? model(l, s, vols[i], left) : intrinsic(l, s)) - Number(l.price)), 0);
  const rs = (v: number) => Math.round(v).toLocaleString('en-IN');
  const table = (head: string[], rows: (string | number)[][]) => <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13, textAlign: 'right' }}><thead><tr>{head.map((h) => <th key={h} style={{ padding: 8, color: MUT }}>{h}</th>)}</tr></thead><tbody>{rows.map((r, i) => <tr key={i} style={{ borderTop: `1px solid ${LINE}` }}>{r.map((v, n) => <td key={n} style={{ padding: 8 }}>{v}</td>)}</tr>)}</tbody></table>;
  const payoff = () => {
    const ks = used.map((l) => l.strike);
    const low = Math.min(at - 3 * sd, ...ks) * 0.99, high = Math.max(at + 3 * sd, ...ks) * 1.01;
    const xs = [...new Set([...Array.from({ length: 121 }, (_, i) => low + (high - low) * i / 120), ...ks])].sort((a, b) => a - b);
    const all = xs.flatMap((s) => [total(s, false), total(s, true)]);
    const top = Math.max(1, ...all) * 1.2, bottom = Math.min(-1, ...all) * 1.2;
    const x = (s: number) => 60 + (s - low) / (high - low) * 620, y = (v: number) => 20 + (top - v) / (top - bottom) * 340;
    const path = (today: boolean) => xs.map((s, i) => `${i ? 'L' : 'M'}${x(s)},${y(total(s, today))}`).join('');
    const area = `${path(false)}L${x(high)},${y(0)}L${x(low)},${y(0)}Z`;
    return <svg viewBox="0 0 700 400" style={{ width: '100%' }} onMouseLeave={() => setHover(null)} onMouseMove={(e) => { const r = e.currentTarget.getBoundingClientRect(); const s = low + ((e.clientX - r.left) / r.width * 700 - 60) / 620 * (high - low); setHover(s >= low && s <= high ? s : null); }}>
      <clipPath id="up"><rect x={60} y={0} width={620} height={y(0)} /></clipPath>
      <clipPath id="down"><rect x={60} y={y(0)} width={620} height={400 - y(0)} /></clipPath>
      {[2, 1].map((n) => <g key={n}><rect x={x(at - n * sd)} y={20} width={x(at + n * sd) - x(at - n * sd)} height={340} fill="#3b82f6" opacity={0.06} /><text x={x(at + (n - 0.5) * sd)} y={34} fontSize={11} fill="#6b7280" textAnchor="middle">{n}σ</text></g>)}
      {[0, 1, 2, 3, 4].map((i) => { const v = bottom + (top - bottom) * i / 4, s = low + (high - low) * i / 4; return <g key={i} fontSize={11} fill="#6b7280"><line x1={60} x2={680} y1={y(v)} y2={y(v)} stroke={LINE} strokeDasharray="2 4" /><text x={54} y={y(v) + 4} textAnchor="end">{Math.round(v).toLocaleString('en-IN')}</text><text x={x(s)} y={380} textAnchor="middle">{Math.round(s).toLocaleString('en-IN')}</text></g>; })}
      <line x1={60} x2={680} y1={y(0)} y2={y(0)} stroke="#cbd5e1" strokeWidth={2} />
      <line x1={x(at)} x2={x(at)} y1={20} y2={360} stroke="#93a4c3" />
      {(['up', 'down'] as const).map((c) => <g key={c} clipPath={`url(#${c})`}><path d={area} fill={c === 'up' ? '#22c55e' : '#ef4444'} opacity={0.1} /><path d={path(false)} fill="none" stroke={c === 'up' ? '#16803c' : '#dc2626'} strokeWidth={2} /></g>)}
      <path d={path(true)} fill="none" stroke="#3b82f6" strokeWidth={2} />
      {hover !== null && <g fontSize={12} fill={TXT}><line x1={x(hover)} x2={x(hover)} y1={20} y2={360} stroke="#6b7280" strokeDasharray="4" /><text x={350} y={14} textAnchor="middle">At {Math.round(hover)}: Today {Math.round(total(hover, true))} · Expiry {Math.round(total(hover, false))}</text></g>}
      {!ready && <text x={70} y={60} fontSize={30} letterSpacing={4} fill={MUT} opacity={0.35}>PREVIEW</text>}
    </svg>;
  };
  const pdf = (x: number) => Math.exp(-x * x / 2) / Math.sqrt(2 * Math.PI);
  let graph = payoff();
  if (tab === 'P&L Table') graph = table(['Spot at expiry', 'P&L today (est.)', 'P&L at expiry'], [-4, -3, -2, -1, 0, 1, 2, 3, 4].map((n) => { const s = at * (1 + n / 100); return [rs(s), rs(total(s, true)), rs(total(s, false))]; }));
  if (tab === 'Greeks') graph = table(['Leg', 'Delta', 'Gamma', 'Theta / day', 'Vega / 1%'], used.map((l, i) => { const v = vols[i], d = (Math.log(at / l.strike) + v * v * t / 2) / (v * Math.sqrt(t)), k = sign(l); return [`${l.side} ${l.strike} ${l.optionType}`, (k * (cdf(d) - (l.optionType === 'PE' ? 1 : 0))).toFixed(2), (k * pdf(d) / (at * v * Math.sqrt(t))).toFixed(4), (-k * at * pdf(d) * v / (2 * Math.sqrt(t)) / 365).toFixed(1), (k * at * pdf(d) * Math.sqrt(t) / 100).toFixed(1)]; }));
  if (tab === 'Strategy Chart') {
    const values = Array.from({ length: 41 }, (_, i) => total(at, true, t * (1 - i / 40)));
    const hi = Math.max(0, ...values), lo = Math.min(0, ...values), y = (v: number) => 30 + (hi - v) / (hi - lo || 1) * 300;
    graph = <svg viewBox="0 0 700 400" style={{ width: '100%' }} fill={MUT} fontSize={12}>
      <line x1={60} x2={680} y1={y(0)} y2={y(0)} stroke={LINE} />
      <polyline fill="none" stroke="#3b82f6" strokeWidth={2} points={values.map((v, i) => `${60 + i * 15.5},${y(v)}`).join(' ')} />
      <text x={54} y={y(hi) + 4} textAnchor="end">{rs(hi)}</text><text x={54} y={y(lo) + 4} textAnchor="end">{rs(lo)}</text>
      <text x={60} y={360}>Now</text><text x={680} y={360} textAnchor="end">Expiry</text>
      <text x={370} y={388} textAnchor="middle">Estimated P&amp;L over time if spot stays at {rs(at)}</text>
      {!ready && <text x={70} y={60} fontSize={30} letterSpacing={4} opacity={0.35}>PREVIEW</text>}
    </svg>;
  }
  const symbols = [...new Set(['NIFTY', 'SENSEX', 'BANKNIFTY', 'RELIANCE', view.symbol])];
  const pickSymbol = (symbol: string) => { setNote(''); setSearch(null); setDraft({ from: '', symbol, expiry: '', qty: view.qty, legs: view.legs.length ? view.legs.map((l) => ({ ...l, strike: 0, strikeType: 'ATM', price: undefined })) : blankLegs() }); };
  const expiries = data?.expiries ?? [];
  const expirySelect = <select aria-label="Expiry" style={box} value={data?.expiry ?? ''} onChange={(e) => update({ expiry: e.target.value, legs: legs.map((l) => ({ ...l, price: undefined })) })}>{expiries.length ? expiries.map((v) => <option key={v} value={v}>{day(v)}</option>) : <option value="">No data</option>}</select>;

  return <div style={{ background: BG, color: TXT, border: `1px solid ${LINE}`, borderRadius: 12, padding: 18, margin: '16px 0' }}>
    <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
      <span style={{ fontSize: 15 }}>Build Strategy For</span>
      {symbols.map((s) => <button key={s} style={{ ...box, borderColor: s === view.symbol ? '#f59e0b' : LINE, color: s === view.symbol ? '#d97706' : MUT }} onClick={() => pickSymbol(s)}>{s}</button>)}
      {search === null ? <button aria-label="Search symbol" style={box} onClick={() => setSearch('')}>🔍</button>
        : <span style={{ position: 'relative' }}><input autoFocus placeholder="Search symbol or company" style={box} value={search} onChange={(e) => setSearch(e.target.value.toUpperCase())} />
          {search.length > 1 && <span style={{ position: 'absolute', top: '100%', left: 0, zIndex: 20, width: 320, display: 'grid', background: BG, border: `1px solid ${LINE}`, borderRadius: 8 }}>
            {hits.length ? hits.map((h) => <button key={h.symbol + h.name} style={{ ...box, border: 'none', textAlign: 'left' }} onClick={() => pickSymbol(h.symbol)}><b>{h.symbol}</b> · {h.name}</button>) : <span style={{ padding: 8, fontSize: 12 }}>No results</span>}
          </span>}</span>}
      <select aria-label="Saved strategies" style={{ ...box, marginLeft: 'auto' }} value={view.from} onChange={(e) => { const s = list.find((v) => v.id === e.target.value); if (s) { setNote(''); setDraft(load(s)); } }}>
        <option value="">Saved strategies ({list.length})</option>{list.map((s) => <option key={s.id} value={s.id}>{s.name} · {s.underlying}</option>)}
      </select>
    </div>
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 20, marginTop: 14 }}>
      <div style={{ flex: '1 1 560px', minWidth: 0 }}>
        <div style={{ fontSize: 16 }}>{view.symbol}{company?.symbol === view.symbol && company.name ? ` · ${company.name}` : ''}{data?.lastClose && !ticks[tickKey(view.symbol)] && <span style={{ fontSize: 12, color: '#d97706' }}> · last close, not live</span>}</div>
        <div style={{ fontSize: 26, fontWeight: 600 }}>{spot ? spot.toLocaleString('en-IN') : chain?.key === key && chain.error ? '—' : 'Loading…'}</div>
        {chain?.key === key && chain.error && <div role="alert" style={{ color: '#dc2626', fontSize: 12 }}>{chain.error}</div>}
        {((chain?.key === key && chain.error?.includes('spot quote')) || manual[view.symbol] > 0) && <label style={{ fontSize: 12 }}>Manual spot (type, then Tab) <input key={view.symbol} type="number" min={0} style={{ ...box, width: 120 }} defaultValue={manual[view.symbol] || ''} onBlur={(e) => setManual({ ...manual, [view.symbol]: Number(e.target.value) })} /></label>}
        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', margin: '10px 0' }}>
          <button style={box} disabled={!data} onClick={() => update({ legs: [...legs, make('BUY', 'CE')] })}>➕ Add New</button>
          <select style={box} disabled={!data} value="" onChange={(e) => update({ legs: fast[e.target.value]() })}><option value="">⚡ Fast Create</option>{Object.keys(fast).map((n) => <option key={n}>{n}</option>)}</select>
        </div>
        <div style={{ overflowX: 'auto', border: `1px solid ${LINE}`, borderRadius: 8 }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13, textAlign: 'center' }}>
            <thead style={{ background: 'rgba(148,163,184,.1)' }}><tr>{['✓', 'B/S', 'Expiry', 'Strike Price', 'Type', 'Lot', 'Price', ''].map((h, i) => <th key={i} style={{ padding: 10 }}>{h}</th>)}</tr></thead>
            <tbody>{legs.map((l, i) => { const at = data?.strikes.indexOf(l.strike) ?? -1; const step = (n: number) => { const next = data?.strikes[at + n]; if (next) change(i, { strike: next, strikeType: 'Custom', price: undefined }); }; return <tr key={l.id} style={{ borderTop: `1px solid ${LINE}` }}>
              <td style={{ padding: 8 }}><input aria-label="Include leg" type="checkbox" checked={l.on !== false} onChange={(e) => change(i, { on: e.target.checked })} /></td>
              <td><button title="Toggle buy or sell" style={{ ...box, background: l.side === 'BUY' ? '#58a618' : '#e05a5a', color: '#fff', fontWeight: 700 }} onClick={() => change(i, { side: l.side === 'BUY' ? 'SELL' : 'BUY' })}>{l.side[0]}</button></td>
              <td>{day(data?.expiry ?? '')}</td>
              <td style={{ whiteSpace: 'nowrap' }}><button aria-label="Lower strike" style={box} onClick={() => step(-1)}>−</button> <b>{l.strike ? l.strike.toLocaleString('en-IN') : '—'}</b><small style={{ color: moneyness(l) === 'ITM' ? '#22c55e' : MUT }}> {moneyness(l)}</small> <button aria-label="Higher strike" style={box} onClick={() => step(1)}>+</button></td>
              <td><button style={{ ...box, borderColor: '#f59e0b', color: '#d97706' }} onClick={() => change(i, { optionType: l.optionType === 'CE' ? 'PE' : 'CE', price: undefined })}>{l.optionType}</button></td>
              <td><input aria-label="Lots" type="number" min={1} style={{ ...box, width: 60 }} value={l.lots} onChange={(e) => change(i, { lots: Math.max(1, Math.floor(Number(e.target.value)) || 1) })} /></td>
              <td><input aria-label="Price" type="number" min={0} style={{ ...box, width: 90 }} value={l.price ?? ''} placeholder={priced[i].price ? `${priced[i].price} live` : 'No quote'} onChange={(e) => change(i, { price: Number(e.target.value) || undefined })} /></td>
              <td><button aria-label="Remove leg" style={{ ...box, border: 'none' }} onClick={() => update({ legs: legs.filter((_, n) => n !== i) })}>✕</button></td>
            </tr>; })}</tbody>
          </table>
        </div>
        <div style={{ display: 'flex', gap: 14, alignItems: 'center', justifyContent: 'center', margin: '14px 0', fontSize: 13 }}>Expiry {expirySelect} Qty per lot <input aria-label="Quantity per lot" type="number" min={1} style={{ ...box, width: 80 }} value={perLot} disabled={lot > 1} onChange={(e) => update({ qty: Math.max(1, Math.floor(Number(e.target.value)) || 1) })} /></div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', margin: '0 0 10px', fontSize: 13 }}>
          {[2, 3].map((n) => <button key={n} style={{ ...box, borderRadius: 999, background: rr === n ? '#2563eb' : BG, color: rr === n ? '#fff' : TXT }} onClick={() => update({ rr: n })}>R:R 1:{n}</button>)}
          <span style={{ color: MUT }}>{levels}</span>
          {view.from && <details style={{ width: '100%' }}><summary>Adjust R:R</summary>
            Stop loss % of net premium <input type="number" min={1} max={100} style={{ ...box, width: 70 }} value={slPct} onChange={(e) => update({ slPct: Math.min(100, Math.max(1, Number(e.target.value) || 25)) })} />{' '}
            Target (R) <input type="number" min={0.5} step={0.5} style={{ ...box, width: 70 }} value={rr} onChange={(e) => update({ rr: Math.max(0.5, Number(e.target.value) || 2) })} /> then press Save Strategy
          </details>}
        </div>
        {running.map((run) => {
          const value = run.legs.reduce((sum, l) => { const p = rows.find((x) => holds(x, l.key))!; const now = Number(p.lastPrice ?? p.ltp); return sum + (now > 0 && l.entry > 0 ? (l.side === 'BUY' ? 1 : -1) * (now - l.entry) * l.qty : NaN); }, 0);
          const cost = Math.abs(run.legs.reduce((sum, l) => sum + (l.side === 'BUY' ? 1 : -1) * l.entry * l.qty, 0)) * run.slPct / 100;
          const hit = !cost ? '' : value <= -cost ? 'STOP LOSS REACHED. Exit in Positions.' : value >= cost * run.rr ? 'TARGET REACHED. Exit in Positions.' : '';
          return <div key={run.id} role="status" style={{ border: `1px solid ${hit ? '#dc2626' : '#16a34a'}`, borderRadius: 8, padding: 10, marginBottom: 8, fontSize: 13 }}>
            <b>● {run.symbol}: {run.name} running</b> ({mode.mode === 'quick' ? 'Live' : 'Paper'})<br />
            P&L {Number.isFinite(value) ? `₹${Math.round(value).toLocaleString('en-IN')}` : 'waiting for price'} {cost ? ` · SL ₹${Math.round(cost)} · Target ₹${Math.round(cost * run.rr)} (1:${run.rr})` : ' · No SL or target (uncovered sold option)'} {hit && <b style={{ color: '#dc2626' }}>{hit}</b>}
          </div>;
        })}
        {others.length > 0 && <div style={{ border: `1px solid ${LINE}`, borderRadius: 8, padding: 10, marginBottom: 8, fontSize: 12 }}>
          <b>Other open {mode.mode === 'quick' ? 'Live' : 'Paper'} positions</b>{others.map((p, i) => <div key={i}>{p.symbol ?? p.brokerSymbol} · {Number(p.netQuantity) > 0 ? 'BUY' : 'SELL'} {Math.abs(Number(p.netQuantity))}</div>)}
        </div>}
        <div style={{ display: 'flex', gap: 12, justifyContent: 'flex-end', alignItems: 'center', background: 'rgba(148,163,184,.1)', padding: 14, borderRadius: 8 }}>
          <span role="status" style={{ fontSize: 12, marginRight: 'auto' }}>{note || blocked || 'Pick a saved strategy above, or use Fast Create.'}</span>
          <button style={{ ...box, borderColor: P, color: P, fontWeight: 700 }} disabled={!data || !legs.length} onClick={() => void save()}>Save Strategy</button>
          <button style={{ ...box, background: live ? '#dc2626' : P, color: '#fff', opacity: blocked || busy ? 0.45 : 1, cursor: blocked || busy ? 'not-allowed' : 'pointer' }} disabled={!!blocked || busy} title={blocked} onClick={() => void execute()}>{busy ? 'Sending…' : live ? 'Execute LIVE ▶▶' : 'Execute (Paper) ▶▶'}</button>
        </div>
      </div>
      <div style={{ flex: '1 1 560px', minWidth: 0 }}>
        <div style={{ display: 'flex', gap: 14, justifyContent: 'flex-end', fontSize: 12 }}><span style={{ marginRight: 'auto', display: 'flex', flexWrap: 'wrap', gap: 4 }}>{['Payoff Graph', 'P&L Table', 'Greeks', 'Strategy Chart'].map((n) => <button key={n} style={{ ...box, background: tab === n ? '#2563eb' : BG, color: tab === n ? '#fff' : TXT }} onClick={() => setTab(n)}>{n}</button>)}</span><span style={{ color: '#3b82f6' }}>━ Today (est.)</span><span><span style={{ color: '#16803c' }}>━</span><span style={{ color: '#dc2626' }}>━</span> Expiry</span></div>
        {!ready && <div style={{ fontSize: 12, color: MUT, marginTop: 8 }}>Preview: sample bull call spread, not your trade. Add legs and enter prices.</div>}
        {graph}
      </div>
    </div>
  </div>;
}