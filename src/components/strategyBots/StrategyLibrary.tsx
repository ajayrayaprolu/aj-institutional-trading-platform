import React, { useCallback, useEffect, useState } from 'react';
import StrategyBotBuilder from './StrategyBotBuilder';
import { listBots, startBot, stopBot, exitAll, deleteBot, botState } from '../../strategyBots/api';
import type { StrategyBotConfig, BotState } from '../../strategyBots/types';

const C = { card: '#0f172a', line: '#1e293b', txt: '#e2e8f0', mut: '#94a3b8', acc: '#3b82f6', ok: '#22c55e', bad: '#ef4444' };
const b = (c = C.line): React.CSSProperties => ({ background: 'transparent', color: C.txt, border: `1px solid ${c}`, borderRadius: 8, padding: '5px 10px', cursor: 'pointer', fontSize: 12 });
const KIND: Record<string, string> = { ma_cross: 'MA Crossover', momentum: 'Momentum', breakout: 'Breakout', stock_option: 'Signal driven' };

// masterBrokers = the broker ids currently selected in AlgoHome's top master-broker selector.
export default function StrategyLibrary({ masterBrokers }: { masterBrokers: string[] }) {
  const [bots, setBots] = useState<StrategyBotConfig[]>([]);
  const [open, setOpen] = useState(false);
  const [edit, setEdit] = useState<StrategyBotConfig | null>(null);
  const [sel, setSel] = useState<string | null>(null);
  const [state, setState] = useState<BotState | null>(null);
  const [err, setErr] = useState('');

  const refresh = useCallback(() => { listBots().then(setBots).catch((e) => setErr(e.message)); }, []);
  useEffect(() => { refresh(); const t = setInterval(refresh, 5000); return () => clearInterval(t); }, [refresh]);
  useEffect(() => { if (!sel) return setState(null); const f = () => botState(sel).then(setState).catch(() => {}); f(); const t = setInterval(f, 5000); return () => clearInterval(t); }, [sel]);

  const act = async (fn: () => Promise<unknown>) => { setErr(''); try { await fn(); refresh(); } catch (e: any) { setErr(e.message); } };
  const toggle = (bot: StrategyBotConfig) => act(async () => {
    if (bot.enabled) return stopBot(bot.id!);
    if (bot.mode === 'live' && !window.confirm(`Start "${bot.name}" in LIVE mode on ${bot.brokers.join(', ')}? Real orders will be placed.`)) return;
    return startBot(bot.id!, bot.mode === 'live');
  });

  return (
    <div style={{ background: C.card, border: `1px solid ${C.line}`, borderRadius: 20, padding: 24, color: C.txt }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <div><div style={{ fontSize: 20, fontWeight: 700 }}>Strategy Library</div>
          <div style={{ color: C.mut, fontSize: 14 }}>Bots use your master brokers: {masterBrokers.length ? masterBrokers.join(', ') : 'none selected'}</div></div>
        <button style={{ ...b(C.acc), background: C.acc, fontWeight: 600 }} onClick={() => { setEdit(null); setOpen(true); }}>+ Build Strategy Bot</button>
      </div>
      {err && <div style={{ color: C.bad, fontSize: 13, marginTop: 8 }}>{err}</div>}
      {!bots.length && <div style={{ color: C.mut, marginTop: 16 }}>No bots yet. Click “Build Strategy Bot” to add NIFTY Momentum, BankNifty Breakout, Stock Option Buy or MA Crossover.</div>}

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill,minmax(270px,1fr))', gap: 14, marginTop: 16 }}>
        {bots.map((bot) => (
          <div key={bot.id} style={{ border: `1px solid ${sel === bot.id ? C.acc : C.line}`, borderRadius: 14, padding: 14 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
              <b onClick={() => setSel(sel === bot.id ? null : bot.id!)} style={{ cursor: 'pointer' }}>{bot.name}</b>
              <span style={{ fontSize: 11, color: bot.enabled ? C.ok : C.mut }}>{bot.enabled ? '● RUNNING' : '○ STOPPED'}</span>
            </div>
            <div style={{ color: C.mut, fontSize: 12, margin: '4px 0' }}>
              {bot.timeframe} · Option Buy · {KIND[bot.kind]} · <span style={{ color: bot.mode === 'live' ? C.bad : C.mut }}>{bot.mode.toUpperCase()}</span>
            </div>
            <div style={{ color: C.mut, fontSize: 12 }}>
              {bot.summary && bot.summary.trades ? `${bot.summary.winRate}% win · ${bot.summary.trades} trades · P&L ₹${bot.summary.pnl.toFixed(0)}` : 'no closed trades yet'}
              {bot.summary && bot.summary.open ? ` · ${bot.summary.open} open` : ''}
            </div>
            <div style={{ display: 'flex', gap: 6, marginTop: 10, flexWrap: 'wrap' }}>
              <button style={b(bot.enabled ? C.bad : C.ok)} onClick={() => toggle(bot)}>{bot.enabled ? 'Stop' : 'Start'}</button>
              <button style={b()} onClick={() => { setEdit(bot); setOpen(true); }}>Configure ›</button>
              <button style={b()} onClick={() => window.confirm('Exit all open positions of this bot?') && act(() => exitAll(bot.id!))}>Exit all</button>
              <button style={b()} onClick={() => window.confirm('Delete this bot?') && act(() => deleteBot(bot.id!))}>Delete</button>
            </div>
          </div>))}
      </div>

      {sel && state && (
        <div style={{ marginTop: 16, borderTop: `1px solid ${C.line}`, paddingTop: 12, fontSize: 13 }}>
          <div style={{ color: C.mut, marginBottom: 6 }}>Open positions</div>
          {state.positions.filter((p) => p.open).map((p) => (
            <div key={p.id}>{p.instrument.symbol} · {p.lotsRemaining}/{p.lotsTotal}L · entry {p.entry} · LTP {p.lastLtp ?? '-'} · SL {p.sl} · {p.mode}</div>))}
          {!state.positions.some((p) => p.open) && <div style={{ color: C.mut }}>none</div>}
          <div style={{ color: C.mut, margin: '10px 0 6px' }}>Recent activity</div>
          {state.events.slice(0, 8).map((e, i) => <div key={i} style={{ color: e.level === 'error' ? C.bad : C.txt }}>{new Date(e.ts).toLocaleTimeString()} · {e.msg}</div>)}
        </div>)}

      {open && <StrategyBotBuilder open={open} onClose={() => setOpen(false)} masterBrokers={masterBrokers} initial={edit} onSaved={refresh} />}
    </div>
  );
}
