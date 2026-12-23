//=======================================================
// File : src\strategyBots\StrategyBotLibrary.tsx
//========================================================
import React, { useCallback, useEffect, useState } from 'react';
import StrategyBotBuilder from './StrategyBotBuilder';
import { listBots, startBot, stopBot, exitAll, deleteBot, botState } from '../strategyBots/strategyBotApi';
import type { StrategyBotConfig, BotState } from '../strategyBots/strategyBotTypes';
import { BOT_TEMPLATES } from '../strategyBots/strategyBotTemplates';

const C = { card: '#0f172a', line: '#1e293b', txt: '#e2e8f0', mut: '#94a3b8', acc: '#3b82f6', ok: '#22c55e', bad: '#ef4444' };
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
  const [tab, setTab] = useState<'saved' | 'status'>('saved');
  const [startChoice, setStartChoice] = useState<StrategyBotConfig | null>(null);
  const [liveConfirmed, setLiveConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);

  const broker = masterBrokers[0] ?? '';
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
    if (!sel || !broker) {
      void Promise.resolve().then(() => { if (active) setState(null); });
      return () => { active = false; };
    }
    const f = () => botState(sel, broker).then((next) => { if (active) setState(next); }).catch(() => {});
    void Promise.resolve().then(f);
    const t = setInterval(f, 3000);
    return () => { active = false; clearInterval(t); };
  }, [sel, broker]);

  const act = async (fn: () => Promise<unknown>) => { setErr(''); try { await fn(); refresh(); } catch (e: unknown) { setErr(errorMessage(e)); } };
  const start = async (mode: 'paper' | 'live') => {
    if (!startChoice?.id || !broker) return;
    if (mode === 'live' && !liveConfirmed) return;
    setBusy(true); setErr('');
    try {
      await startBot(startChoice.id, broker, mode, mode === 'live' && liveConfirmed);
      setNotice(`${startChoice.name} started in ${mode === 'live' ? 'Live Trade' : 'Paper Trade'}. The matching trade mode was enabled for this broker account.`);
      setSel(startChoice.id); setTab('status'); setStartChoice(null); setLiveConfirmed(false); refresh();
    } catch (e: unknown) { setErr(errorMessage(e)); }
    finally { setBusy(false); }
  };

  const tabs = [{ id: 'saved' as const, label: `My Saved Strategies · ${bots.length}` }, { id: 'status' as const, label: 'Bot Status' }];
  return (
    <div style={{ background: C.card, border: `1px solid ${C.line}`, borderRadius: 20, padding: 24, color: C.txt, width: '100%', boxSizing: 'border-box' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        <div><div style={{ fontSize: 20, fontWeight: 700 }}>Strategy Library</div>
          <div style={{ color: C.mut, fontSize: 13 }}>Your saved strategies for {broker ? broker.toUpperCase() : 'the selected broker'} · save templates without starting a bot.</div></div>
        <button style={{ ...b(C.acc), background: C.acc, fontWeight: 600 }} onClick={() => { setEdit(null); setTemplateKey(null); setOpen(true); }}>+ Browse Strategy Templates</button>
      </div>
      {!broker && <div style={{ color: C.bad, fontSize: 13, marginTop: 8 }}>Select a broker in the workspace header before opening the strategy library.</div>}
      {err && <div role="alert" style={{ color: C.bad, fontSize: 13, marginTop: 8 }}>{err}</div>}
      {notice && <div role="status" style={{ color: C.ok, fontSize: 13, marginTop: 8 }}>{notice}</div>}
      <div role="tablist" aria-label="Strategy library views" style={{ display: 'flex', gap: 8, borderBottom: `1px solid ${C.line}`, marginTop: 18 }}>
        {tabs.map((item) => <button key={item.id} role="tab" aria-selected={tab === item.id} onClick={() => setTab(item.id)} style={{ ...b(tab === item.id ? C.acc : C.line), borderBottomLeftRadius: 0, borderBottomRightRadius: 0, background: tab === item.id ? 'rgba(59,130,246,.16)' : 'transparent', fontWeight: 700 }}>{item.label}</button>)}
      </div>

      {tab === 'saved' && <>
        {!bots.length && <div style={{ color: C.mut, marginTop: 16 }}>No saved strategies yet. Browse a template, configure it, then add it to your library.</div>}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill,minmax(270px,1fr))', gap: 14, marginTop: 16 }}>
          {bots.map((bot) => (
            <div key={bot.id} style={{ border: `1px solid ${sel === bot.id ? C.acc : C.line}`, borderRadius: 14, padding: 14 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                <b onClick={() => { setSel(bot.id!); setTab('status'); }} style={{ cursor: 'pointer' }}>{bot.name}</b>
                <span style={{ fontSize: 11, color: bot.enabled ? C.ok : C.mut }}>{bot.enabled ? `● RUNNING · ${bot.mode?.toUpperCase()}` : '○ STOPPED'}</span>
              </div>
              <div style={{ color: C.mut, fontSize: 12, margin: '5px 0' }}>{bot.timeframe} · {KIND[bot.kind]} · {bot.symbols.join(', ')}</div>
              <div style={{ color: C.mut, fontSize: 12 }}>{bot.summary?.trades ? `${bot.summary.winRate}% win · ${bot.summary.trades} closed · P&L ₹${bot.summary.pnl.toFixed(0)}` : 'No closed trades yet'}{bot.summary?.open ? ` · ${bot.summary.open} open` : ''}</div>
              <div style={{ display: 'flex', gap: 6, marginTop: 10, flexWrap: 'wrap' }}>
                <button style={b(bot.enabled ? C.bad : C.ok)} onClick={() => bot.enabled ? void act(() => stopBot(bot.id!, broker)) : (setStartChoice(bot), setLiveConfirmed(false))}>{bot.enabled ? 'Stop entries' : 'Start…'}</button>
                <button style={b()} onClick={() => { setTemplateKey(null); setEdit(bot); setOpen(true); }}>Configure</button>
                <button style={b()} onClick={() => { setSel(bot.id!); setTab('status'); }}>Bot status</button>
                <button style={b()} onClick={() => window.confirm('Exit all open positions for this bot?') && act(() => exitAll(bot.id!, broker))}>Exit all</button>
                <button style={b()} onClick={() => window.confirm('Delete this saved strategy?') && act(() => deleteBot(bot.id!, broker))}>Delete</button>
              </div>
            </div>))}
        </div>
        <div style={{ marginTop: 24 }}>
          <div style={{ fontSize: 15, fontWeight: 700 }}>Available strategy templates</div>
          <div style={{ color: C.mut, fontSize: 12, marginTop: 3 }}>Choose a template to configure. Saving adds it to your account library; trading starts only after you choose a mode.</div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill,minmax(230px,1fr))', gap: 10, marginTop: 10 }}>
            {BOT_TEMPLATES.map((template) => <button key={template.key} style={{ ...b(), textAlign: 'left', padding: 12 }} disabled={!broker} onClick={() => { setEdit(null); setTemplateKey(template.key); setOpen(true); }}>
              <strong>{template.label}</strong><div style={{ color: C.mut, fontSize: 12, marginTop: 5 }}>{template.blurb}</div>
            </button>)}
          </div>
        </div>
      </>}

      {tab === 'status' && <div style={{ marginTop: 16 }}>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginBottom: 12 }}>
          <label style={{ color: C.mut, fontSize: 12 }}>Strategy <select value={sel || ''} onChange={(event) => setSel(event.target.value || null)} style={{ marginLeft: 8, padding: 7, borderRadius: 7, background: C.card, color: C.txt, border: `1px solid ${C.line}` }}><option value="">Select a saved strategy</option>{bots.map((bot) => <option key={bot.id} value={bot.id}>{bot.name}</option>)}</select></label>
          {sel && <span style={{ color: bots.find((bot) => bot.id === sel)?.enabled ? C.ok : C.mut, fontWeight: 700, fontSize: 12 }}>{bots.find((bot) => bot.id === sel)?.enabled ? `RUNNING · ${bots.find((bot) => bot.id === sel)?.mode?.toUpperCase()}` : 'STOPPED'}</span>}
        </div>
        {!sel && <div style={{ color: C.mut }}>Choose a saved strategy to see its status, open positions, orders, and recent events.</div>}
        {sel && state && <>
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
          {state.events.slice(0, 20).map((event, index) => <div key={`${event.ts}-${index}`} style={{ padding: '5px 0', color: event.level === 'error' ? C.bad : C.txt, fontSize: 12 }}>{new Date(event.ts).toLocaleString()} · {event.msg}</div>)}
          <h4 style={{ margin: '18px 0 8px' }}>Closed trades and orders</h4>
          {state.closed.slice(0, 20).map((trade, index) => <div key={`${trade.closedAt}-${index}`} style={{ padding: '7px 0', borderBottom: `1px solid ${C.line}` }}>{trade.symbol} · {trade.side || 'OPTION'} · P&amp;L ₹{Number(trade.pnl).toFixed(2)} · {trade.reason} · orders {(trade.orderIds || []).join(', ') || '—'}</div>)}
          {!state.closed.length && <div style={{ color: C.mut }}>No closed trades yet.</div>}
        </>}
      </div>}

      {startChoice && <div role="presentation" style={{ position: 'fixed', inset: 0, zIndex: 1100, background: 'rgba(2,6,23,.82)', display: 'grid', placeItems: 'center', padding: 18 }}>
        <section role="dialog" aria-modal="true" aria-label="Choose bot trading mode" style={{ width: 'min(520px,94vw)', background: C.card, color: C.txt, border: `1px solid ${C.line}`, borderRadius: 14, padding: 20 }}>
          <h3 style={{ marginTop: 0 }}>Start {startChoice.name}</h3>
          <p style={{ color: C.mut, fontSize: 13 }}>Choose a mode for {broker.toUpperCase()}. The matching mode is enabled for this account. Orders still require an open market session, strategy signal, contract, and broker fill.</p>
          <div style={{ display: 'grid', gap: 10 }}>
            <button style={{ ...b(C.acc), background: C.acc, textAlign: 'left' }} disabled={busy} onClick={() => void start('paper')}>{busy ? 'Starting…' : 'Start in Paper Trade'}</button>
            <label style={{ display: 'flex', alignItems: 'flex-start', gap: 8, color: C.mut, fontSize: 12 }}><input type="checkbox" checked={liveConfirmed} onChange={(event) => setLiveConfirmed(event.target.checked)} />I understand Live Trade can place real orders in my selected broker account when the strategy signals.</label>
            <button style={{ ...b(C.bad), color: C.bad, textAlign: 'left', opacity: liveConfirmed ? 1 : .5 }} disabled={busy || !liveConfirmed} onClick={() => void start('live')}>{busy ? 'Starting…' : 'Start in Live Trade'}</button>
            <button style={b()} disabled={busy} onClick={() => { setStartChoice(null); setLiveConfirmed(false); }}>Cancel</button>
          </div>
        </section>
      </div>}
      {open && <StrategyBotBuilder key={edit?.id ?? templateKey ?? 'new'} open={open} onClose={() => setOpen(false)} masterBrokers={masterBrokers} initial={edit} initialTemplateKey={templateKey} onSaved={(message) => { setErr(''); setNotice(message); refresh(); }} />}
    </div>
  );
}
