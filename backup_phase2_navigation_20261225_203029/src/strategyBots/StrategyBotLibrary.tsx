//=======================================================
// File : src\strategyBots\StrategyBotLibrary.tsx
//========================================================
import React, { useCallback, useEffect, useState } from 'react';
import StrategyBotBuilder from './StrategyBotBuilder';
import { loadStrategyBotStrikeGuidance, type StrategyBotStrikeGuidance } from './strategyBotStrikeGuidance';
import { listBots, startBot, stopBot, exitAll, deleteBot, botState } from '../strategyBots/strategyBotApi';
import type { StrategyBotConfig, BotState } from '../strategyBots/strategyBotTypes';
import { BOT_TEMPLATES } from '../strategyBots/strategyBotTemplates';

const C = { card: 'var(--bg-panel)', line: 'var(--chart-border)', txt: 'var(--text-primary)', mut: 'var(--text-muted)', acc: '#3b82f6', ok: '#22c55e', bad: '#ef4444' };
const b = (c = C.line): React.CSSProperties => ({ background: 'transparent', color: C.txt, border: `1px solid ${c}`, borderRadius: 8, padding: '7px 11px', cursor: 'pointer', fontSize: 12 });
const errorMessage = (error: unknown): string => error instanceof Error ? error.message : String(error);
const KIND: Record<string, string> = { ma_cross: 'MA Crossover', momentum: 'Momentum', breakout: 'Breakout', stock_option: 'Signal driven' };

// masterBrokers = the broker ids currently selected in AlgoHome's top master-broker selector.
export default function StrategyLibrary({ masterBrokers }: { masterBrokers: string[] }) {
  const [bots, setBots] = useState<StrategyBotConfig[]>([]);
  const [open, setOpen] = useState(false);
  const [edit, setEdit] = useState<StrategyBotConfig | null>(null);
  const [templateKey, setTemplateKey] = useState<string | null>(null);
  const [sel, setSel] = useState<string | null>(null);
  const [state, setState] = useState<BotState | null>(null);
  const [err, setErr] = useState('');
  const [notice, setNotice] = useState('');
  const [tab, setTab] = useState<'templates' | 'mine' | 'status'>('mine');
  const [mode, setMode] = useState<'paper' | 'live'>('paper');
  const [confirmLive, setConfirmLive] = useState(false);
  const [busy, setBusy] = useState(false);

  const broker = masterBrokers[0] ?? '';
  const current = bots.find((x) => x.id === sel) ?? bots[0];
  const curId = current?.id ?? null;
  const guideSymbol = current?.symbols[0] ?? '';
  const guidePref = current?.option.expiry ?? 'nearest';
  const guideKey = `${broker}|${guideSymbol}|${guidePref}`;
  const [guide, setGuide] = useState<{ key: string; data?: StrategyBotStrikeGuidance; error?: string } | null>(null);
  useEffect(() => {
    if (!broker || !guideSymbol) return;
    const controller = new AbortController();
    const load = () => loadStrategyBotStrikeGuidance(broker as Parameters<typeof loadStrategyBotStrikeGuidance>[0], guideSymbol, guidePref, controller.signal)
      .then((data) => setGuide({ key: guideKey, data }))
      .catch((e: unknown) => { if (!controller.signal.aborted) setGuide({ key: guideKey, error: e instanceof Error ? e.message : String(e) }); });
    void load();
    const timer = setInterval(() => void load(), 30000);
    return () => { controller.abort(); clearInterval(timer); };
  }, [broker, guideSymbol, guidePref, guideKey]);
  const live = guide?.key === guideKey ? guide : null;
  const expiryText = live?.data ? new Date(`${live.data.expiry}T12:00:00+05:30`).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: '2-digit', timeZone: 'Asia/Kolkata' }) : live?.error ? 'Unavailable' : 'Loading…';
  const refresh = useCallback(() => {
    if (!broker) { setBots([]); return; }
    listBots(broker).then(setBots).catch((e) => setErr(e.message));
  }, [broker]);
  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => { if (active) refresh(); });
    const t = setInterval(() => { if (active) refresh(); }, 5000);
    return () => { active = false; clearInterval(t); };
  }, [refresh]);
  useEffect(() => {
    let active = true;
    if (!curId || !broker) {
      void Promise.resolve().then(() => { if (active) setState(null); });
      return () => { active = false; };
    }
    const f = () => botState(curId, broker).then((next) => { if (active) setState(next); }).catch(() => {});
    void Promise.resolve().then(f);
    const t = setInterval(f, 3000);
    return () => { active = false; clearInterval(t); };
  }, [curId, broker]);

  const act = async (fn: () => Promise<unknown>) => { setErr(''); try { await fn(); refresh(); } catch (e: unknown) { setErr(errorMessage(e)); } };
  const pick = (id: string | null) => { setSel(id); setState(null); setMode('paper'); setConfirmLive(false); };
  const start = async () => {
    if (!current?.id || !broker) return;
    if (mode === 'live' && !confirmLive) { setConfirmLive(true); return; }
    setBusy(true); setErr(''); setNotice('');
    try {
      await startBot(current.id, broker, mode, mode === 'live');
      setNotice(`${current.name} started in ${mode === 'live' ? 'Live Trade' : 'Paper Trade'}.`);
      setSel(current.id); setTab('status'); refresh();
    } catch (e: unknown) { setErr(errorMessage(e)); }
    finally { setBusy(false); setConfirmLive(false); }
  };

  const tabs = [{ id: 'templates' as const, label: 'Templates' }, { id: 'mine' as const, label: `My Strategies · ${bots.length}` }, { id: 'status' as const, label: 'Bot Status' }];
  return (
    <div style={{ background: C.card, border: `1px solid ${C.line}`, borderRadius: 20, padding: 24, color: C.txt, width: '100%', boxSizing: 'border-box' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        <div><div style={{ fontSize: 20, fontWeight: 700 }}>Strategy Library</div>
          <div style={{ color: C.mut, fontSize: 13 }}>Your saved strategies for {broker ? broker.toUpperCase() : 'the selected broker'} · save templates without starting a bot.</div></div>
      </div>
      {!broker && <div style={{ color: C.bad, fontSize: 13, marginTop: 8 }}>Select a broker in the workspace header before opening the strategy library.</div>}
      {err && <div role="alert" style={{ color: C.bad, fontSize: 13, marginTop: 8 }}>{err}</div>}
      {notice && <div role="status" style={{ color: C.ok, fontSize: 13, marginTop: 8 }}>{notice}</div>}
      <div role="tablist" aria-label="Strategy library views" style={{ display: 'flex', gap: 8, borderBottom: `1px solid ${C.line}`, marginTop: 18 }}>
        {tabs.map((item) => <button key={item.id} role="tab" aria-selected={tab === item.id} onClick={() => setTab(item.id)} style={{ ...b(tab === item.id ? C.acc : C.line), borderBottomLeftRadius: 0, borderBottomRightRadius: 0, background: tab === item.id ? 'rgba(59,130,246,.16)' : 'transparent', fontWeight: 700 }}>{item.label}</button>)}
      </div>

      {tab === 'templates' && <div style={{ marginTop: 16 }}>
        <div style={{ fontSize: 15, fontWeight: 700 }}>Available strategy templates</div>
        <div style={{ color: C.mut, fontSize: 12, marginTop: 3 }}>Choose a template to configure. Saving adds it to your account library; trading starts only after you choose a mode.</div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill,minmax(260px,1fr))', gap: 12, marginTop: 12 }}>
          {BOT_TEMPLATES.map((template) => <button key={template.key} style={{ ...b(), textAlign: 'left', padding: 16 }} disabled={!broker} onClick={() => { setEdit(null); setTemplateKey(template.key); setOpen(true); }}>
            <strong>{template.label}</strong><div style={{ color: C.mut, fontSize: 12, marginTop: 5 }}>{template.blurb}</div>
          </button>)}
        </div>
      </div>}

      {tab === 'mine' && !current && <div style={{ color: C.mut, marginTop: 16 }}>No saved strategies yet. Open Templates to configure one.</div>}
      {tab === 'mine' && current && <div style={{ display: 'flex', flexWrap: 'wrap', gap: 14, marginTop: 16, alignItems: 'stretch' }}>
        <div style={{ flex: '1 1 600px', minWidth: 0, border: `1px solid ${C.line}`, borderRadius: 14, padding: 16 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <b>{current.name}: order to be placed on next signal</b>
            <div style={{ display: 'flex', gap: 6 }}>{(['paper', 'live'] as const).map((m) => <button key={m} disabled={current.enabled} aria-pressed={mode === m} style={{ ...b(mode === m ? C.acc : C.line), background: mode === m ? 'rgba(59,130,246,.16)' : 'transparent' }} onClick={() => { setMode(m); setConfirmLive(false); }}>{m === 'paper' ? 'Paper' : 'Live'}</button>)}</div>
          </div>
          <div style={{ overflowX: 'auto', marginTop: 12 }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13, textAlign: 'left' }}>
              <thead><tr style={{ color: C.mut }}>{['Side', 'Expiry', 'Strike', 'Type', 'Lots', 'Premium range', 'Spot'].map((h) => <th key={h} style={{ padding: 8, borderBottom: `1px solid ${C.line}` }}>{h}</th>)}</tr></thead>
              <tbody><tr>{['Buy', expiryText, current.option.strike || 'Not set', current.direction === 'both' ? 'CE or PE by signal' : current.direction === 'ce_only' ? 'CE only' : 'PE only', current.risk.lots > 0 ? current.risk.lots : `Auto, max ${current.risk.maxLots}`, `₹${current.risk.minPremium} to ₹${current.risk.maxPremium}`, live?.data ? live.data.spot.toLocaleString('en-IN') : '—'].map((v, i) => <td key={i} style={{ padding: 8, borderBottom: `1px solid ${C.line}` }}>{v}</td>)}</tr></tbody>
            </table>
          </div>
          <div style={{ display: 'flex', gap: 28, flexWrap: 'wrap', fontSize: 13, marginTop: 12 }}>
            <span>Stop loss <b>{current.exit.slPct}%</b></span>
            <span>Target <b>{current.exit.targetR > 0 ? `${current.exit.targetR}R` : 'Trailing stop'}</b></span>
            <span>Max entries today <b>{current.risk.maxTradesPerDay}</b></span>
            <span>Square off <b>{current.time.forceClose}</b></span>
          </div>
          {live?.error && <div role="alert" style={{ color: C.bad, fontSize: 12, marginTop: 8 }}>{live.error}</div>}
          {live?.data && current.option.strike > 0 && !live.data.strikes.includes(current.option.strike) && <div role="alert" style={{ color: C.bad, fontSize: 12, marginTop: 8 }}>Strike {current.option.strike} is not listed for {guideSymbol} on {expiryText}. Open Configure and pick another. At-the-money is {live.data.calls.atm}.</div>}
          {confirmLive && <div role="alert" style={{ color: C.bad, fontSize: 12, marginTop: 8 }}>Live Trade can place real orders in your {broker.toUpperCase()} account. Click Confirm live start to continue.</div>}
          <div style={{ display: 'flex', gap: 8, marginTop: 12, flexWrap: 'wrap' }}>
            {current.enabled
              ? <button style={b(C.bad)} onClick={() => void act(() => stopBot(current.id!, broker))}>Stop entries</button>
              : <button style={{ ...b(C.acc), background: C.acc }} disabled={busy} onClick={() => void start()}>{busy ? 'Starting…' : confirmLive ? 'Confirm live start' : 'Start bot'}</button>}
            <button style={{ ...b(), opacity: .45, cursor: 'not-allowed' }} disabled title="Not available yet">Execute once now</button>
            <button style={b()} onClick={() => window.confirm('Exit all open positions for this bot?') && act(() => exitAll(current.id!, broker))}>Exit all</button>
          </div>
        </div>
        <div style={{ flex: '0 1 300px', display: 'flex', flexDirection: 'column', gap: 10 }}>
          {bots.map((bot) => (
            <div key={bot.id} onClick={() => pick(bot.id!)} style={{ cursor: 'pointer', flex: bots.length === 1 ? 1 : undefined, border: `1px solid ${curId === bot.id ? C.acc : C.line}`, borderRadius: 14, padding: 14 }}>
              <button style={{ ...b(), border: 'none', padding: 0, fontSize: 14, fontWeight: 700 }} onClick={() => pick(bot.id!)}>{bot.name}</button>
              <div style={{ color: C.mut, fontSize: 12, margin: '6px 0' }}>{bot.timeframe} · {KIND[bot.kind]} · {bot.symbols.join(', ')}</div>
              <div style={{ fontSize: 12, color: bot.enabled ? C.ok : C.mut }}>{bot.enabled ? `● RUNNING · ${bot.mode?.toUpperCase()}` : '○ STOPPED'}</div>
              <div style={{ color: C.mut, fontSize: 12, marginTop: 4 }}>{bot.summary?.trades ? `${bot.summary.winRate}% win · ${bot.summary.trades} closed · P&L ₹${bot.summary.pnl.toFixed(0)}` : 'No closed trades yet'}{bot.summary?.open ? ` · ${bot.summary.open} open` : ''}</div>
              <div style={{ display: 'flex', gap: 6, marginTop: 10, flexWrap: 'wrap' }}>
                <button style={b()} onClick={() => { setTemplateKey(null); setEdit(bot); setOpen(true); }}>Configure</button>
                <button style={b()} onClick={() => { pick(bot.id!); setTab('status'); }}>Bot status</button>
                <button style={b()} onClick={() => window.confirm('Delete this saved strategy?') && act(() => deleteBot(bot.id!, broker))}>Delete</button>
              </div>
            </div>))}
        </div>
      </div>}

      {tab === 'status' && <div style={{ marginTop: 16 }}>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginBottom: 12 }}>
          <label style={{ color: C.mut, fontSize: 12 }}>Strategy <select value={curId || ''} onChange={(event) => pick(event.target.value || null)} style={{ marginLeft: 8, padding: 7, borderRadius: 7, background: C.card, color: C.txt, border: `1px solid ${C.line}` }}><option value="">Select a saved strategy</option>{bots.map((bot) => <option key={bot.id} value={bot.id}>{bot.name}</option>)}</select></label>
          {curId && <span style={{ color: bots.find((bot) => bot.id === curId)?.enabled ? C.ok : C.mut, fontWeight: 700, fontSize: 12 }}>{bots.find((bot) => bot.id === curId)?.enabled ? `RUNNING · ${bots.find((bot) => bot.id === curId)?.mode?.toUpperCase()}` : 'STOPPED'}</span>}
        </div>
        {!curId && <div style={{ color: C.mut }}>Choose a saved strategy to see its status, open positions, orders, and recent events.</div>}
        {curId && state && <>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(190px,1fr))', gap: 10 }}>
            <div style={{ border: `1px solid ${C.line}`, borderRadius: 10, padding: 12 }}><div style={{ color: C.mut, fontSize: 11 }}>OPEN BOT POSITIONS</div><strong>{state.positions.filter((p) => p.open).length}</strong></div>
            <div style={{ border: `1px solid ${C.line}`, borderRadius: 10, padding: 12 }}><div style={{ color: C.mut, fontSize: 11 }}>CLOSED TRADES</div><strong>{state.closed.length}</strong></div>
            <div style={{ border: `1px solid ${C.line}`, borderRadius: 10, padding: 12 }}><div style={{ color: C.mut, fontSize: 11 }}>TODAY’S ENTRIES</div><strong>{state.tradesToday ?? '—'}</strong></div>
            <div style={{ border: `1px solid ${C.line}`, borderRadius: 10, padding: 12 }}><div style={{ color: C.mut, fontSize: 11 }}>REALIZED TODAY</div><strong>₹{Number(state.realizedToday || 0).toFixed(2)}</strong></div>
            <div style={{ border: `1px solid ${C.line}`, borderRadius: 10, padding: 12 }}><div style={{ color: C.mut, fontSize: 11 }}>AWAITING BROKER UPDATE</div><strong>{state.pendingOrders?.length || 0}</strong></div>
          </div>
          {state.pendingOrders?.length ? <>
            <h4 style={{ margin: '18px 0 8px' }}>Pending orders</h4>
            {state.pendingOrders.map((order, index) => <div key={`${order.orderId || order.brokerOrderId}-${index}`} style={{ padding: '7px 0', borderBottom: `1px solid ${C.line}` }}>{order.kind.toUpperCase()} · {order.instrument?.symbol || 'Contract'} · {order.appliedFilledQuantity || 0}/{order.requestedQuantity} filled · order {order.orderId || order.brokerOrderId || 'submitted'}</div>)}
          </> : null}
          <h4 style={{ margin: '18px 0 8px' }}>Open positions and order activity</h4>
          {state.positions.filter((p) => p.open).map((p) => <div key={p.id} style={{ padding: '9px 0', borderBottom: `1px solid ${C.line}` }}>{p.instrument.symbol} · {p.lotsRemaining}/{p.lotsTotal} lots · entry ₹{p.entry} · LTP ₹{p.lastLtp ?? '—'} · SL ₹{p.sl} · {p.mode?.toUpperCase()} · orders {(p.orderIds || []).join(', ') || 'awaiting fill'}</div>)}
          {!state.positions.some((p) => p.open) && <div style={{ color: C.mut }}>No open positions.</div>}
          <h4 style={{ margin: '18px 0 8px' }}>Recent bot activity</h4>
          {!state.events.length && <div style={{ color: C.mut }}>No activity yet. The bot checks every 15 seconds while running.</div>}
          {state.events.slice(0, 20).map((event, index) => <div key={`${event.ts}-${index}`} style={{ padding: '5px 0', color: event.level === 'error' ? C.bad : C.txt, fontSize: 12 }}>{new Date(event.ts).toLocaleString()} · {event.msg}</div>)}
          <h4 style={{ margin: '18px 0 8px' }}>Closed trades and orders</h4>
          {state.closed.slice(0, 20).map((trade, index) => <div key={`${trade.closedAt}-${index}`} style={{ padding: '7px 0', borderBottom: `1px solid ${C.line}` }}>{trade.symbol} · {trade.side || 'OPTION'} · P&amp;L ₹{Number(trade.pnl).toFixed(2)} · {trade.reason} · orders {(trade.orderIds || []).join(', ') || '—'}</div>)}
          {!state.closed.length && <div style={{ color: C.mut }}>No closed trades yet.</div>}
        </>}
      </div>}

      {open && <StrategyBotBuilder key={edit?.id ?? templateKey ?? 'new'} open={open} onClose={() => setOpen(false)} masterBrokers={masterBrokers} initial={edit} initialTemplateKey={templateKey} onSaved={(message) => { setErr(''); setNotice(message); refresh(); }} />}
    </div>
  );
}
