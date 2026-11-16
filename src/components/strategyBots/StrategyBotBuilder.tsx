import React, { useState } from 'react';
import { BOT_TEMPLATES, cloneTemplate } from '../../strategyBots/templates';
import { saveBot, startBot } from '../../strategyBots/api';
import type { BrokerId, StrategyBotConfig } from '../../strategyBots/types';

const ALL_BROKERS: BrokerId[] = ['fyers', 'indstocks', 'aliceblue', 'zerodha'];
const C = { bg: '#0b1220', card: '#0f172a', line: '#1e293b', txt: '#e2e8f0', mut: '#94a3b8', acc: '#3b82f6', ok: '#22c55e', bad: '#ef4444' };
const inp: React.CSSProperties = { background: C.bg, border: `1px solid ${C.line}`, color: C.txt, borderRadius: 8, padding: '6px 8px', width: '100%' };
const btn = (primary = false): React.CSSProperties => ({ background: primary ? C.acc : 'transparent', color: primary ? '#fff' : C.txt, border: `1px solid ${primary ? C.acc : C.line}`, borderRadius: 8, padding: '8px 14px', cursor: 'pointer', fontWeight: 600 });

interface Props { open: boolean; onClose: () => void; masterBrokers: string[]; initial?: StrategyBotConfig | null; onSaved: () => void }

const Num = ({ label, value, onChange, step = 1 }: { label: string; value: number; onChange: (n: number) => void; step?: number }) => (
  <label style={{ display: 'block', fontSize: 12, color: C.mut }}>{label}
    <input type="number" step={step} value={value} style={inp} onChange={(e) => onChange(Number(e.target.value))} /></label>
);

export default function StrategyBotBuilder({ open, onClose, masterBrokers, initial, onSaved }: Props) {
  const [step, setStep] = useState(initial ? 1 : 0);
  const [cfg, setCfg] = useState<StrategyBotConfig>(() => {
    const c = initial ? JSON.parse(JSON.stringify(initial)) : cloneTemplate(BOT_TEMPLATES[0].key);
    if (!c.brokers.length) c.brokers = ALL_BROKERS.filter((b) => masterBrokers.includes(b));
    return c;
  });
  const [ack, setAck] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  if (!open) return null;

  const set = <K extends keyof StrategyBotConfig>(k: K, v: StrategyBotConfig[K]) => setCfg((c) => ({ ...c, [k]: v }));
  const sub = (k: 'exit' | 'risk' | 'params' | 'time' | 'option', f: string, v: any) => setCfg((c) => ({ ...c, [k]: { ...(c as any)[k], [f]: v } }));
  const pickTemplate = (key: string) => { const t = cloneTemplate(key); t.brokers = cfg.brokers; setCfg({ ...t, id: cfg.id }); setStep(1); };
  const toggleBroker = (b: BrokerId) => set('brokers', cfg.brokers.includes(b) ? cfg.brokers.filter((x) => x !== b) : [...cfg.brokers, b]);

  const save = async (andStart: boolean) => {
    setBusy(true); setErr('');
    try {
      const saved = await saveBot(cfg);
      if (andStart) await startBot(saved.id!, cfg.mode === 'live');
      onSaved(); onClose();
    } catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  };
  const liveBlocked = cfg.mode === 'live' && !ack;

  return (
    <div style={{ position: 'fixed', inset: 0, background: 'rgba(2,6,23,.75)', zIndex: 1000, display: 'grid', placeItems: 'center' }}>
      <div style={{ background: C.card, color: C.txt, border: `1px solid ${C.line}`, borderRadius: 16, width: 'min(760px, 94vw)', maxHeight: '90vh', overflow: 'auto', padding: 22 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 12 }}>
          <h3 style={{ margin: 0 }}>Strategy Bot Builder <span style={{ color: C.mut, fontSize: 13 }}>· step {step + 1}/4</span></h3>
          <button style={btn()} onClick={onClose}>✕</button>
        </div>

        {step === 0 && (
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
            {BOT_TEMPLATES.map((t) => (
              <button key={t.key} onClick={() => pickTemplate(t.key)} style={{ ...btn(), textAlign: 'left', padding: 14 }}>
                <div style={{ fontSize: 15 }}>{t.label}</div><div style={{ color: C.mut, fontSize: 12, fontWeight: 400 }}>{t.blurb}</div>
              </button>))}
          </div>)}

        {step === 1 && (
          <div style={{ display: 'grid', gap: 10 }}>
            <label style={{ fontSize: 12, color: C.mut }}>Name<input style={inp} value={cfg.name} onChange={(e) => set('name', e.target.value)} /></label>
            <label style={{ fontSize: 12, color: C.mut }}>Underlyings (comma separated)
              <input style={inp} value={cfg.symbols.join(',')} onChange={(e) => set('symbols', e.target.value.split(',').map((s) => s.trim().toUpperCase()).filter(Boolean))} /></label>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3,1fr)', gap: 10 }}>
              <label style={{ fontSize: 12, color: C.mut }}>Timeframe
                <select style={inp} value={cfg.timeframe} onChange={(e) => set('timeframe', e.target.value as any)}>{['1m', '3m', '5m', '15m'].map((x) => <option key={x}>{x}</option>)}</select></label>
              <label style={{ fontSize: 12, color: C.mut }}>Direction
                <select style={inp} value={cfg.direction} onChange={(e) => set('direction', e.target.value as any)}><option value="both">CE + PE</option><option value="ce_only">CE only</option><option value="pe_only">PE only</option></select></label>
              <label style={{ fontSize: 12, color: C.mut }}>Strike
                <select style={inp} value={cfg.option.strike} onChange={(e) => sub('option', 'strike', e.target.value)}><option>ATM</option><option>ITM1</option><option>OTM1</option></select></label>
            </div>
            <div style={{ color: C.mut, fontSize: 12, marginTop: 4 }}>Signal parameters</div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3,1fr)', gap: 10 }}>
              {Object.entries(cfg.params).map(([k, v]) => typeof v === 'boolean'
                ? <label key={k} style={{ fontSize: 12, color: C.mut }}><input type="checkbox" checked={v} onChange={(e) => sub('params', k, e.target.checked)} /> {k}</label>
                : <Num key={k} label={k} value={v as number} step={0.1} onChange={(n) => sub('params', k, n)} />)}
            </div>
          </div>)}

        {step === 2 && (
          <div style={{ display: 'grid', gap: 10 }}>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3,1fr)', gap: 10 }}>
              <Num label="Initial SL % of premium" value={cfg.exit.slPct} onChange={(n) => sub('exit', 'slPct', n)} />
              <Num label="Partial at (R)" value={cfg.exit.partialTriggerR} step={0.05} onChange={(n) => sub('exit', 'partialTriggerR', n)} />
              <Num label="Partial fraction" value={cfg.exit.partialFraction} step={0.05} onChange={(n) => sub('exit', 'partialFraction', n)} />
              <Num label="Breakeven at (R)" value={cfg.exit.breakevenTriggerR} step={0.05} onChange={(n) => sub('exit', 'breakevenTriggerR', n)} />
              <Num label="Trail distance (R, 0=off)" value={cfg.exit.trailR} step={0.1} onChange={(n) => sub('exit', 'trailR', n)} />
              <Num label="Target (R, 0=off)" value={cfg.exit.targetR} step={0.5} onChange={(n) => sub('exit', 'targetR', n)} />
              <Num label="Lots (0 = size by risk)" value={cfg.risk.lots} onChange={(n) => sub('risk', 'lots', n)} />
              <Num label="Max risk / trade (₹)" value={cfg.risk.maxRiskInr} onChange={(n) => sub('risk', 'maxRiskInr', n)} />
              <Num label="Max lots" value={cfg.risk.maxLots} onChange={(n) => sub('risk', 'maxLots', n)} />
              <Num label="Max trades / day" value={cfg.risk.maxTradesPerDay} onChange={(n) => sub('risk', 'maxTradesPerDay', n)} />
              <Num label="Max open positions" value={cfg.risk.maxConcurrent} onChange={(n) => sub('risk', 'maxConcurrent', n)} />
              <Num label="Max daily loss (₹)" value={cfg.risk.maxDailyLossInr} onChange={(n) => sub('risk', 'maxDailyLossInr', n)} />
              <Num label="Min premium (₹)" value={cfg.risk.minPremium} onChange={(n) => sub('risk', 'minPremium', n)} />
              <Num label="Max premium (₹)" value={cfg.risk.maxPremium} onChange={(n) => sub('risk', 'maxPremium', n)} />
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3,1fr)', gap: 10 }}>
              {(['start', 'end', 'forceClose'] as const).map((k) => (
                <label key={k} style={{ fontSize: 12, color: C.mut }}>{k === 'forceClose' ? 'Force close (IST)' : `Entry ${k} (IST)`}
                  <input type="time" style={inp} value={cfg.time[k]} onChange={(e) => sub('time', k, e.target.value)} /></label>))}
            </div>
          </div>)}

        {step === 3 && (
          <div style={{ display: 'grid', gap: 12 }}>
            <div>
              <div style={{ color: C.mut, fontSize: 12, marginBottom: 6 }}>Brokers (pre-selected from your master brokers)</div>
              <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap' }}>
                {ALL_BROKERS.map((b) => <label key={b}><input type="checkbox" checked={cfg.brokers.includes(b)} onChange={() => toggleBroker(b)} /> {b}{masterBrokers.includes(b) ? ' ★' : ''}</label>)}
              </div>
            </div>
            <div>
              <div style={{ color: C.mut, fontSize: 12, marginBottom: 6 }}>Mode</div>
              <label style={{ marginRight: 18 }}><input type="radio" checked={cfg.mode === 'paper'} onChange={() => set('mode', 'paper')} /> Paper (simulated, recommended first)</label>
              <label><input type="radio" checked={cfg.mode === 'live'} onChange={() => set('mode', 'live')} /> Live (real orders)</label>
            </div>
            {cfg.mode === 'live' && (
              <label style={{ color: C.bad, fontSize: 13 }}><input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} /> I understand this places real orders on the selected broker accounts and can lose money.</label>)}
            <div style={{ fontSize: 13, color: C.mut, background: C.bg, border: `1px solid ${C.line}`, borderRadius: 10, padding: 12 }}>
              <b style={{ color: C.txt }}>{cfg.name}</b> · {cfg.symbols.join(', ')} · {cfg.timeframe} · {cfg.direction} · {cfg.option.strike} {cfg.option.expiry}<br />
              SL {cfg.exit.slPct}% · partial {cfg.exit.partialFraction * 100}% at {cfg.exit.partialTriggerR}R · BE at {cfg.exit.breakevenTriggerR}R · trail {cfg.exit.trailR}R<br />
              Max risk ₹{cfg.risk.maxRiskInr}/trade · {cfg.risk.maxTradesPerDay} trades/day · daily loss cap ₹{cfg.risk.maxDailyLossInr} · force close {cfg.time.forceClose} IST
            </div>
          </div>)}

        {err && <div style={{ color: C.bad, marginTop: 10, fontSize: 13 }}>{err}</div>}
        <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 16 }}>
          <button style={btn()} disabled={step === 0} onClick={() => setStep(step - 1)}>Back</button>
          {step < 3 ? (step > 0 && <button style={btn(true)} onClick={() => setStep(step + 1)}>Next</button>) : (
            <div style={{ display: 'flex', gap: 8 }}>
              <button style={btn()} disabled={busy || !cfg.brokers.length || liveBlocked} onClick={() => save(false)}>Add to library</button>
              <button style={btn(true)} disabled={busy || !cfg.brokers.length || liveBlocked} onClick={() => save(true)}>Add &amp; start</button>
            </div>)}
        </div>
      </div>
    </div>
  );
}
