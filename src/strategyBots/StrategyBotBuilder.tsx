//==========================================================
// File : src/strategyBots/StrategyBotBuilder.tsx
//===========================================================
import React, { useEffect, useState } from 'react';
import { BOT_TEMPLATES, cloneTemplate } from '../strategyBots/strategyBotTemplates';
import { saveBot, startBot } from '../strategyBots/strategyBotApi';
import type { BrokerId, StrategyBotConfig } from '../strategyBots/strategyBotTypes';
import { getClientMarketSession } from '../utils/MarketSession';
import { loadStrategyBotStrikeGuidance, type StrategyBotStrikeGuidance } from '../strategyBots/strategyBotStrikeGuidance';

const ALL_BROKERS: BrokerId[] = ['fyers', 'indstocks', 'aliceblue', 'zerodha', 'dhan'];
const C = { bg: '#0b1220', card: '#0f172a', line: '#1e293b', txt: '#e2e8f0', mut: '#94a3b8', acc: '#3b82f6', ok: '#22c55e', bad: '#ef4444' };
const inp: React.CSSProperties = { background: C.bg, border: `1px solid ${C.line}`, color: C.txt, borderRadius: 8, padding: '6px 8px', width: '100%' };
const errorMessage = (error: unknown): string => error instanceof Error ? error.message : String(error);
const btn = (primary = false): React.CSSProperties => ({ background: primary ? C.acc : 'transparent', color: primary ? '#fff' : C.txt, border: `1px solid ${primary ? C.acc : C.line}`, borderRadius: 8, padding: '8px 14px', cursor: 'pointer', fontWeight: 600 });

interface Props { open: boolean; onClose: () => void; masterBrokers: string[]; initial?: StrategyBotConfig | null; initialTemplateKey?: string | null; onSaved: (message: string) => void }

const Num = ({ label, value, onChange, step = 1 }: { label: string; value: number; onChange: (n: number) => void; step?: number }) => (
  <label style={{ display: 'block', fontSize: 12, color: C.mut }}>{label}
    <input type="number" step={step} value={value} style={inp} onChange={(e) => onChange(Number(e.target.value))} /></label>
);

export default function StrategyBotBuilder({ open, onClose, masterBrokers, initial, initialTemplateKey, onSaved }: Props) {
  const [step, setStep] = useState(initial || initialTemplateKey ? 1 : 0);
  const [cfg, setCfg] = useState<StrategyBotConfig>(() => {
    const c = initial ? JSON.parse(JSON.stringify(initial)) : cloneTemplate(initialTemplateKey || BOT_TEMPLATES[0].key);
    c.brokers = ALL_BROKERS.filter((b) => masterBrokers.includes(b) && (!initial || initial.brokers.includes(b))).slice(0, 1);
    if (!c.brokers.length) c.brokers = ALL_BROKERS.filter((b) => masterBrokers.includes(b)).slice(0, 1);
    c.mode = 'paper';
    if (!(Number(c.exit?.targetR) > 0)) c.exit.targetR = 2;
    return c;
  });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [modePrompt, setModePrompt] = useState(false);
  const [liveConfirmed, setLiveConfirmed] = useState(false);
  const [strikeGuide, setStrikeGuide] = useState<StrategyBotStrikeGuidance | null>(null);
  const [strikeGuideLoading, setStrikeGuideLoading] = useState(false);
  const [strikeGuideError, setStrikeGuideError] = useState('');
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const guideBroker = (cfg.brokers[0] || masterBrokers[0] || '') as BrokerId;
  const guideUnderlying = cfg.symbols[0] || '';

  const set = <K extends keyof StrategyBotConfig>(k: K, v: StrategyBotConfig[K]) => setCfg((c) => ({ ...c, [k]: v }));
  type NestedConfigKey = "exit" | "risk" | "params" | "time" | "option";
  const sub = <K extends NestedConfigKey, F extends keyof StrategyBotConfig[K]>(
    k: K,
    f: F,
    v: StrategyBotConfig[K][F]
  ) => setCfg((c) => ({ ...c, [k]: { ...c[k], [f]: v } } as StrategyBotConfig));

  useEffect(() => {
    if (!open || step !== 1 || !guideBroker || !guideUnderlying.trim()) {
      let active = true;
      void Promise.resolve().then(() => {
        if (!active) return;
        setStrikeGuide(null);
        setStrikeGuideError('');
        setStrikeGuideLoading(false);
      });
      return () => { active = false; };
    }
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setStrikeGuideLoading(true);
      setStrikeGuideError('');
      void loadStrategyBotStrikeGuidance(guideBroker, guideUnderlying, cfg.option.expiry, controller.signal)
        .then((result) => {
          setStrikeGuide(result);
          setCfg((current) => {
            const currentStrike = Number(current.option.strike);
            return { ...current, option: { ...current.option, strike: result.strikes.includes(currentStrike) ? currentStrike : result.calls.atm } };
          });
        })
        .catch((error) => {
          if (controller.signal.aborted) return;
          setStrikeGuide(null);
          setStrikeGuideError(error instanceof Error ? error.message : 'Live strike guidance is unavailable.');
        })
        .finally(() => { if (!controller.signal.aborted) setStrikeGuideLoading(false); });
    }, 350);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [open, step, guideBroker, guideUnderlying, cfg.option.expiry]);

  if (!open) return null;

  const pickTemplate = (key: string) => { const t = cloneTemplate(key); t.brokers = ALL_BROKERS.filter((b) => masterBrokers.includes(b)).slice(0, 1); t.exit.targetR = 2; setCfg({ ...t, id: cfg.id, mode: 'paper' }); setStep(1); };
  const canSave = !busy && cfg.brokers.length === 1 && Boolean(cfg.name.trim()) && cfg.symbols.length > 0;
  const canStart = canSave && Number.isInteger(cfg.option.strike) && cfg.option.strike > 0;
  const chooseRewardRatio = (ratio: 2 | 3) => {
    setCfg((current) => ({ ...current, exit: {
      ...current.exit, slPct: 25, partialTriggerR: ratio === 2 ? 0.75 : 1,
      partialFraction: 0.33, breakevenTriggerR: ratio === 2 ? 1 : 1.5,
      trailR: 1, targetR: ratio,
    } }));
  };
  const expiryLabel = (value: string) => {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
    return match ? `${Number(match[3])} ${['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][Number(match[2]) - 1]} ${match[1]}` : value;
  };
  const guideSession = getClientMarketSession(guideUnderlying.toUpperCase().includes('SENSEX') ? 'BFO' : 'NFO');
  const strikeGroups = [
    ...(cfg.direction !== 'pe_only' && strikeGuide ? [{ label: 'CALL (CE)', values: strikeGuide.calls }] : []),
    ...(cfg.direction !== 'ce_only' && strikeGuide ? [{ label: 'PUT (PE)', values: strikeGuide.puts }] : []),
  ];

  const save = async () => {
    setBusy(true); setErr('');
    try {
      const selectedBroker = cfg.brokers[0];
      if (!selectedBroker) throw new Error('Choose a broker in the workspace header first.');
      await saveBot({ ...cfg, mode: 'paper' }, selectedBroker);
      onSaved('Strategy saved to your broker-specific Strategy Library. No trade mode was enabled and no order was placed.');
      onClose();
    } catch (e: unknown) { setErr(errorMessage(e)); } finally { setBusy(false); }
  };
  const start = async (mode: 'paper' | 'live') => {
    setBusy(true); setErr('');
    try {
      if (!Number.isInteger(cfg.option.strike) || cfg.option.strike <= 0) throw new Error('Enter a positive whole-number option strike before starting.');
      const selectedBroker = cfg.brokers[0];
      if (!selectedBroker) throw new Error('Choose a broker in the workspace header first.');
      if (mode === 'live' && !liveConfirmed) throw new Error('Confirm the live order notice before starting in live mode.');
      const saved = await saveBot({ ...cfg, mode: 'paper' }, selectedBroker);
      await startBot(saved.id!, selectedBroker, mode, mode === 'live' && liveConfirmed);
      onSaved(mode === 'live'
        ? 'Live bot started. Quick Trade is enabled for this broker account; orders still require a market signal, open session, valid contract, fresh broker quote, and broker acknowledgement.'
        : 'Paper bot started. Paper Trade is enabled for this broker account; orders require a market signal, open session, valid contract, and fresh quote.');
      onClose();
    } catch (e: unknown) { setErr(errorMessage(e)); } finally { setBusy(false); }
  };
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
                <select style={inp} value={cfg.timeframe} onChange={(e) => set('timeframe', e.target.value as StrategyBotConfig["timeframe"])}>{['1m', '3m', '5m', '15m'].map((x) => <option key={x}>{x}</option>)}</select></label>
              <label style={{ fontSize: 12, color: C.mut }}>Direction
                <select style={inp} value={cfg.direction} onChange={(e) => set('direction', e.target.value as StrategyBotConfig["direction"])}><option value="both">CE + PE</option><option value="ce_only">CE only</option><option value="pe_only">PE only</option></select></label>
              <Num label="Exact option strike (whole number)" value={cfg.option.strike} onChange={(n) => sub('option', 'strike', n)} />
            </div>
            <section aria-label="Live option strike guide" style={{ padding: 12, borderRadius: 10, border: `1px solid ${C.line}`, background: C.bg }}>
              <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', marginBottom: 8 }}>
                <strong style={{ fontSize: 12, color: C.txt }}>Strike guide · {guideUnderlying || 'Underlying'}</strong>
                <span style={{ fontSize: 11, color: strikeGuide && guideSession.isOpen ? C.ok : C.mut }}>
                  {strikeGuideLoading ? 'Loading broker quote and listed strikes…' : strikeGuide
                    ? `Spot ₹${strikeGuide.spot.toLocaleString('en-IN', { maximumFractionDigits: 2 })} · ${guideSession.isOpen ? 'session open' : 'last available quote'}${strikeGuide.quoteRetrievedAt ? ` · quote as of ${new Date(strikeGuide.quoteRetrievedAt).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}` : ''} · ${expiryLabel(strikeGuide.expiry)} expiry`
                    : 'Choose a broker and index underlying to load listed strikes.'}
                </span>
              </div>
              {strikeGuideError && <div role="status" style={{ color: C.mut, fontSize: 11 }}>{strikeGuideError}</div>}
              {strikeGuide && <>
                <div style={{ color: C.mut, fontSize: 10, marginBottom: 8 }}>
                  Select a listed strike to fill the exact strike field. ATM is nearest to spot; ITM/OTM are shown separately for calls and puts. {cfg.direction === 'both' ? 'With CE + PE selected, the same strike is used for either signal direction.' : ''}
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: cfg.direction === 'both' ? '1fr 1fr' : '1fr', gap: 8 }}>
                  {strikeGroups.map((group) => <div key={group.label} style={{ padding: 9, borderRadius: 8, border: `1px solid ${C.line}` }}>
                    <div style={{ color: C.txt, fontSize: 10, fontWeight: 800, marginBottom: 6 }}>{group.label}</div>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 6 }}>
                      {(['itm', 'atm', 'otm'] as const).map((kind) => {
                        const strike = group.values[kind];
                        const selected = strike !== null && Number(cfg.option.strike) === strike;
                        return <button key={kind} type="button" disabled={strike === null} onClick={() => strike !== null && sub('option', 'strike', strike)} title={strike === null ? `No listed ${kind.toUpperCase()} strike returned` : `Use ${strike} ${group.label} (${kind.toUpperCase()})`} style={{ ...btn(selected), textAlign: 'center', padding: '6px 5px', borderColor: selected ? C.acc : C.line, background: selected ? `${C.acc}22` : 'transparent', opacity: strike === null ? 0.45 : 1 }}>
                          <span style={{ display: 'block', color: C.mut, fontSize: 9 }}>{kind.toUpperCase()}</span><strong style={{ fontSize: 12 }}>{strike === null ? '—' : strike.toLocaleString('en-IN')}</strong>
                        </button>;
                      })}
                    </div>
                  </div>)}
                </div>
              </>}
            </section>
            {!Number.isInteger(cfg.option.strike) || cfg.option.strike <= 0 ? <div style={{ color: C.bad, fontSize: 12 }}>A positive whole-number strike is required before this bot can start. You can still save the strategy now and add the strike later.</div> : null}
            <div style={{ color: C.mut, fontSize: 12, marginTop: 4 }}>Signal parameters</div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3,1fr)', gap: 10 }}>
              {Object.entries(cfg.params).map(([k, v]) => typeof v === 'boolean'
                ? <label key={k} style={{ fontSize: 12, color: C.mut }}><input type="checkbox" checked={v} onChange={(e) => sub('params', k, e.target.checked)} /> {k}</label>
                : <Num key={k} label={k} value={v as number} step={0.1} onChange={(n) => sub('params', k, n)} />)}
            </div>
          </div>)}

        {step === 2 && (
          <div style={{ display: 'grid', gap: 10 }}>
            <section aria-label="Risk reward preset" style={{ padding: 12, borderRadius: 10, border: `1px solid ${C.line}`, background: C.bg }}>
              <strong style={{ display: 'block', fontSize: 13, marginBottom: 3 }}>Target reward : risk ratio</strong>
              <div style={{ color: C.mut, fontSize: 11, marginBottom: 9 }}>Quick start for index and stock options: 1:2. Choose 1:3 when the entry signal and stop placement support a wider target. For example, 1:2 sets a 2R target for each 1R of planned risk. Selecting a ratio fills the exit inputs below; risk limits stay in force and remain editable.</div>
              <div role="radiogroup" aria-label="Minimum reward to risk ratio" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                {([2, 3] as const).map((ratio) => {
                  const selected = Number(cfg.exit.targetR) === ratio;
                  return <button type="button" role="radio" aria-checked={selected} key={ratio} onClick={() => chooseRewardRatio(ratio)} style={{ ...btn(selected), textAlign: 'left', padding: 10, borderColor: selected ? C.acc : C.line, background: selected ? `${C.acc}22` : 'transparent' }}>
                    <strong>1 : {ratio} · {ratio === 2 ? 'Balanced preset' : 'Extended target'}</strong>
                    <div style={{ color: C.mut, fontSize: 10, marginTop: 3 }}>SL {cfg.exit.slPct}% · partial {Math.round(cfg.exit.partialFraction * 100)}% at {cfg.exit.partialTriggerR}R · breakeven {cfg.exit.breakevenTriggerR}R · target {ratio}R</div>
                  </button>;
                })}
              </div>
            </section>
            <details open={advancedOpen} onToggle={(event) => setAdvancedOpen((event.currentTarget as HTMLDetailsElement).open)} style={{ border: `1px solid ${C.line}`, borderRadius: 10, padding: 10 }}>
              <summary style={{ cursor: 'pointer', color: C.txt, fontSize: 12, fontWeight: 700 }}>Adjust risk, exit and session settings (optional)</summary>
              <div style={{ display: 'grid', gap: 10, marginTop: 10 }}>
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
              </div>
            </details>
            <div style={{ color: C.mut, fontSize: 11 }}>Preset values are editable limits, not a return promise. Per-trade and daily loss caps remain in force.</div>
          </div>)}

        {step === 3 && (
          <div style={{ display: 'grid', gap: 12 }}>
            <div>
              <div style={{ color: C.mut, fontSize: 12, marginBottom: 6 }}>Selected broker for orders</div>
              <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap' }}>
                {ALL_BROKERS.filter((b) => masterBrokers.includes(b)).map((b) => <label key={b}><input type="radio" checked={cfg.brokers.length === 1 && cfg.brokers[0] === b} onChange={() => set('brokers', [b])} /> {b.toUpperCase()}</label>)}
              </div>
            </div>
            <div>
              <div style={{ color: C.mut, fontSize: 12, marginBottom: 6 }}>Execution mode</div>
              <div style={{ color: C.ok }}>Saving stores this strategy only. Choose Paper Trade or Live Trade when you start it.</div>
            </div>
            <div style={{ fontSize: 13, color: C.mut, background: C.bg, border: `1px solid ${C.line}`, borderRadius: 10, padding: 12 }}>
              <b style={{ color: C.txt }}>{cfg.name}</b> · {cfg.symbols.join(', ')} · {cfg.timeframe} · {cfg.direction} · {cfg.option.strike} {cfg.option.expiry}<br />
              SL {cfg.exit.slPct}% · partial {cfg.exit.partialFraction * 100}% at {cfg.exit.partialTriggerR}R · BE at {cfg.exit.breakevenTriggerR}R · trail {cfg.exit.trailR}R<br />
              Max risk ₹{cfg.risk.maxRiskInr}/trade · {cfg.risk.maxTradesPerDay} trades/day · daily loss cap ₹{cfg.risk.maxDailyLossInr} · force close {cfg.time.forceClose} IST
            </div>
            <div style={{ color: C.mut, fontSize: 12 }}>Starting enables scheduled signal checks during market sessions. An order is submitted only after a fresh closed-candle signal, a matching option contract, an enabled trade mode, and an eligible quote.</div>
            {!Number.isInteger(cfg.option.strike) || cfg.option.strike <= 0 ? <div role="alert" style={{ color: C.bad, fontSize: 13 }}>Cannot start: go back and enter a positive whole-number option strike.</div> : null}
          </div>)}

        {err && <div style={{ color: C.bad, marginTop: 10, fontSize: 13 }}>{err}</div>}
        <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 16 }}>
          <button style={btn()} disabled={step === 0} onClick={() => setStep(step - 1)}>Back</button>
          {step < 3 ? (step > 0 && <button style={btn(true)} onClick={() => setStep(step + 1)}>Next</button>) : (
            <div style={{ display: 'flex', gap: 8 }}>
              <button style={{ ...btn(), opacity: canSave ? 1 : 0.48, cursor: canSave ? 'pointer' : 'not-allowed' }} disabled={!canSave} onClick={() => void save()}>{busy ? 'Saving…' : 'Add to library'}</button>
              <button style={{ ...btn(true), opacity: canStart ? 1 : 0.48, cursor: canStart ? 'pointer' : 'not-allowed' }} disabled={!canStart} onClick={() => { setErr(''); setModePrompt(true); }}>Add to library and start bot</button>
            </div>)}
        </div>
      </div>
      {modePrompt && <div role="presentation" style={{ position: 'fixed', inset: 0, zIndex: 1001, background: 'rgba(2,6,23,.82)', display: 'grid', placeItems: 'center', padding: 18 }}>
        <section role="dialog" aria-modal="true" aria-label="Choose bot trading mode" style={{ width: 'min(560px,94vw)', background: C.card, color: C.txt, border: `1px solid ${C.line}`, borderRadius: 14, padding: 20 }}>
          <h3 style={{ marginTop: 0 }}>Choose how to start this bot</h3>
          <p style={{ color: C.mut, fontSize: 13 }}>This choice enables the matching trade-mode switch for {cfg.brokers[0]?.toUpperCase()}. The bot still waits for its signal and the exchange session.</p>
          <div style={{ display: 'grid', gap: 10 }}>
            <button style={{ ...btn(true), textAlign: 'left' }} disabled={busy} onClick={() => void start('paper')}>{busy ? 'Starting…' : 'Start in Paper Trade'}</button>
            <label style={{ display: 'flex', alignItems: 'flex-start', gap: 8, color: C.mut, fontSize: 12 }}>
              <input type="checkbox" checked={liveConfirmed} onChange={(event) => setLiveConfirmed(event.target.checked)} />
              I understand Live Trade may submit real orders to my selected broker account when this strategy signals.
            </label>
            <button style={{ ...btn(), borderColor: C.bad, color: C.bad, textAlign: 'left', opacity: liveConfirmed ? 1 : 0.48, cursor: liveConfirmed ? 'pointer' : 'not-allowed' }} disabled={busy || !liveConfirmed} onClick={() => void start('live')}>{busy ? 'Starting…' : 'Start in Live Trade'}</button>
            <button style={btn()} disabled={busy} onClick={() => setModePrompt(false)}>Cancel</button>
          </div>
        </section>
      </div>}
    </div>
  );
}
