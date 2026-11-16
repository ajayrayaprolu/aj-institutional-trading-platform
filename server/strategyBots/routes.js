'use strict';
import express from 'express';
import crypto from 'node:crypto';

const KINDS = ['ma_cross', 'momentum', 'breakout', 'stock_option'];
function validate(b) {
  const e = [];
  if (!b.name || typeof b.name !== 'string') e.push('name required');
  if (!KINDS.includes(b.kind)) e.push('invalid kind');
  if (!Array.isArray(b.symbols) || !b.symbols.length) e.push('symbols required');
  if (!['1m', '3m', '5m', '15m'].includes(b.timeframe)) e.push('invalid timeframe');
  if (!Array.isArray(b.brokers) || !b.brokers.length) e.push('select at least one broker');
  if (!b.exit || !(b.exit.slPct > 0 && b.exit.slPct < 90)) e.push('slPct must be 0-90');
  if (!b.risk || !(b.risk.maxRiskInr > 0) || !(b.risk.maxLots >= 1)) e.push('risk limits required');
  return e;
}

function summarize(st) {
  const closed = (st && st.closed) || [];
  const wins = closed.filter((t) => t.pnl > 0).length;
  return {
    trades: closed.length, winRate: closed.length ? Math.round((wins / closed.length) * 100) : null,
    pnl: closed.reduce((a, t) => a + t.pnl, 0), realizedToday: st ? st.realizedToday || 0 : 0,
    open: st ? st.positions.filter((p) => p.open).length : 0,
  };
}

// getScope(req) -> string key for user+tenant (reuse your existing auth scoping); return null to reject.
function createStrategyBotRouter({ store, runner, getScope }) {
  const r = express.Router();
  r.use(express.json());
  r.use((req, res, next) => { const s = getScope(req); if (!s) return res.status(401).json({ error: 'unauthorized' }); req.scope = s; next(); });
  const mine = async (req, res) => { const b = await store.getBot(req.params.id); if (!b || b.scope !== req.scope) { res.status(404).json({ error: 'not found' }); return null; } return b; };

  r.get('/', async (req, res) => {
    const bots = (await store.listBots()).filter((b) => b.scope === req.scope);
    res.json(await Promise.all(bots.map(async (b) => ({ ...b, summary: summarize(await store.getState(b.id)) }))));
  });
  r.post('/', async (req, res) => {
    const b = req.body || {}; const errs = validate(b);
    if (errs.length) return res.status(400).json({ error: errs.join('; ') });
    const prev = b.id ? await store.getBot(b.id) : null;
    if (prev && prev.scope !== req.scope) return res.status(404).json({ error: 'not found' });
    const bot = { ...b, id: prev ? prev.id : crypto.randomUUID(), scope: req.scope,
      enabled: prev ? prev.enabled : false, liveConfirmedAt: prev && b.mode === 'live' ? prev.liveConfirmedAt : undefined, updatedAt: Date.now() };
    if (prev && prev.mode !== bot.mode) { bot.enabled = false; bot.liveConfirmedAt = undefined; } // mode change forces a re-start
    res.json(await store.saveBot(bot));
  });
  r.post('/:id/start', async (req, res) => {
    const bot = await mine(req, res); if (!bot) return;
    if (bot.mode === 'live') {
      if (process.env.STRATEGY_BOTS_LIVE !== '1') return res.status(403).json({ error: 'Live disabled on server (set STRATEGY_BOTS_LIVE=1)' });
      if (!req.body || req.body.confirmLive !== true) return res.status(400).json({ error: 'confirmLive required' });
      bot.liveConfirmedAt = Date.now();
    }
    bot.enabled = true; res.json(await store.saveBot(bot));
  });
  r.post('/:id/stop', async (req, res) => { const bot = await mine(req, res); if (!bot) return; bot.enabled = false; res.json(await store.saveBot(bot)); });
  r.post('/:id/exit-all', async (req, res) => { const bot = await mine(req, res); if (!bot) return; bot.enabled = false; await store.saveBot(bot); res.json(await runner.exitAll(bot)); });
  r.get('/:id/state', async (req, res) => { const bot = await mine(req, res); if (!bot) return; res.json((await store.getState(bot.id)) || { positions: [], closed: [], events: [] }); });
  r.delete('/:id', async (req, res) => {
    const bot = await mine(req, res); if (!bot) return;
    const st = await store.getState(bot.id);
    if (st && st.positions.some((p) => p.open)) return res.status(409).json({ error: 'Exit open positions first' });
    await store.deleteBot(bot.id); res.json({ ok: true });
  });
  return r;
}
export { createStrategyBotRouter };
