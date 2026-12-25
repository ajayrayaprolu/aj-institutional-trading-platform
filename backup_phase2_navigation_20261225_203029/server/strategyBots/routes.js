// File : server/strategyBots/routes.js
'use strict';
import express from 'express';
import crypto from 'node:crypto';

const KINDS = ['ma_cross', 'momentum', 'breakout', 'stock_option'];
function validate(b, { requireStrike = true } = {}) {
  const e = [];
  if (!b.name || typeof b.name !== 'string') e.push('name required');
  if (!KINDS.includes(b.kind)) e.push('invalid kind');
  if (!Array.isArray(b.symbols) || !b.symbols.length) e.push('symbols required');
  if (!['1m', '3m', '5m', '15m'].includes(b.timeframe)) e.push('invalid timeframe');
  if (!Array.isArray(b.brokers) || b.brokers.length !== 1) e.push('select exactly one broker account');
  if (Array.isArray(b.brokers) && b.brokers.some((broker) => !['fyers', 'indstocks', 'aliceblue', 'zerodha', 'dhan'].includes(String(broker).toLowerCase()))) e.push('unsupported broker');
  if (!['paper', 'live'].includes(b.mode)) e.push('select paper or live mode');
  if (requireStrike && (!b.option || !Number.isInteger(Number(b.option.strike)) || Number(b.option.strike) <= 0)) e.push('enter a positive whole-number option strike');
  if (!b.exit || !(b.exit.slPct > 0 && b.exit.slPct < 90)) e.push('slPct must be 0-90');
  if (!b.risk || !(b.risk.maxRiskInr > 0) || !(b.risk.maxLots >= 1)) e.push('risk limits required');
  return e;
}

function scopeKey(scope) {
  return [scope?.tenantId, scope?.userId, scope?.accountKey || 'primary'].map((value) => String(value ?? '').trim()).join('|');
}

function belongsToScope(bot, scope) {
  return Boolean(bot?.scope && scopeKey(bot.scope) === scopeKey(scope)
    && (!scope?.strategyBroker || bot.brokers?.[0] === scope.strategyBroker));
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
function createStrategyBotRouter({ store, runner, getScope, gateStore }) {
  const r = express.Router();
  r.use(express.json());
  r.use((req, res, next) => {
    try {
      const scope = getScope(req);
      if (!scope?.userId || !scope?.tenantId) return res.status(401).json({ error: 'authenticated broker scope required' });
      req.scope = scope;
      next();
    } catch (error) {
      res.status(error?.httpStatus || 403).json({ error: error?.message || 'broker scope denied' });
    }
  });
  const mine = async (req, res) => { const bot = await store.getBot(req.params.id); if (!belongsToScope(bot, req.scope)) { res.status(404).json({ error: 'not found' }); return null; } return bot; };

  r.get('/', async (req, res) => {
    const bots = (await store.listBots()).filter((bot) => belongsToScope(bot, req.scope));
    res.json(await Promise.all(bots.map(async (b) => ({ ...b, summary: summarize(await store.getState(b.id)) }))));
  });
  r.post('/', async (req, res) => {
    const b = req.body || {}; const errs = validate(b, { requireStrike: false });
    if (req.scope.strategyBroker && b.brokers?.[0] !== req.scope.strategyBroker) errs.push('bot broker must match the selected broker');
    if (Array.isArray(b.brokers) && b.brokers.some((broker) => !req.scope.brokers?.includes(String(broker).toLowerCase()))) errs.push('broker is not assigned to this account');
    if (errs.length) return res.status(400).json({ error: errs.join('; ') });
    const prev = b.id ? await store.getBot(b.id) : null;
    if (prev && !belongsToScope(prev, req.scope)) return res.status(404).json({ error: 'not found' });
    const bot = { ...b, mode: prev?.mode || 'paper', id: prev ? prev.id : crypto.randomUUID(), scope: req.scope,
      enabled: prev ? prev.enabled : false, updatedAt: Date.now() };
    if (prev && prev.mode !== bot.mode) bot.enabled = false;
    res.json(await store.saveBot(bot));
  });
  r.post('/:id/start', async (req, res) => {
    const bot = await mine(req, res); if (!bot) return;
    const mode = String(req.body?.mode || '').toLowerCase();
    if (!['paper', 'live'].includes(mode)) return res.status(400).json({ error: 'Choose Paper Trade or Live Trade before starting this bot.' });
    if (!Number.isInteger(Number(bot.option?.strike)) || Number(bot.option.strike) <= 0) return res.status(400).json({ error: 'Enter a positive whole-number option strike before starting this bot.' });
    if (mode === 'live' && req.body?.confirmLive !== true) return res.status(400).json({ error: 'Confirm that this bot may submit real broker orders before starting in live mode.' });
    const broker = bot.brokers?.[0];
    if (!broker || broker !== req.scope.strategyBroker) return res.status(400).json({ error: 'The bot broker must match the selected broker.' });
    if (!gateStore) return res.status(503).json({ error: 'Execution mode controls are unavailable.' });
    const state = await store.getState(bot.id);
    if (state?.positions?.some((position) => position.open && position.mode !== mode)) {
      return res.status(409).json({ error: 'Close the bot’s open positions in its current mode before starting it in a different mode.' });
    }
    gateStore.write(req.scope, broker, mode === 'live' ? 'quick' : 'paper', true, req.scope.accountKey || 'primary');
    bot.mode = mode;
    bot.liveConfirmedAt = mode === 'live' ? Date.now() : null;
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
