'use strict';
import { ist, tfMinutes, timeGate, evaluateSignal, buildEntry, managePosition } from './engine.js';

/**
 * deps (injected from your server, see index.example.js):
 *  store:        { listBots(), getBot(id), saveBot(bot), deleteBot(id), getState(id), saveState(id, st) }
 *  getCandles:   async (scope, underlying, tf, count) -> CLOSED candles [{t,o,h,l,c,v}]
 *  resolveOption:async (scope, {underlying, side:'CE'|'PE', strike, expiry}) -> { symbol, lotSize, ... }
 *  getLTP:       async (scope, instrument) -> number
 *  placeOrder:   async (scope, {broker, instrument, side, qty, orderType, product, tag}) -> { orderId, fillPrice? }  (LIVE)
 *  paperOrder:   async (scope, {instrument, side, qty, product, tag, brokers}) -> { orderId, fillPrice }           (paper engine)
 *  notify:       async (scope, title, body)   (optional)
 *  isHoliday:    (yyyy-mm-dd) -> bool          (optional)
 */
class StrategyBotRunner {
  constructor(deps, { intervalMs = 15000 } = {}) { this.d = deps; this.intervalMs = intervalMs; this.timer = null; this.busy = false; }
  start() { if (this.timer) return; this.timer = setInterval(() => this.tick(), this.intervalMs); console.log('[strategy-bots] runner started'); }
  stop() { clearInterval(this.timer); this.timer = null; }

  async tick() {
    if (this.busy) return; this.busy = true;
    try {
      for (const bot of await this.d.store.listBots()) {
        if (!bot.enabled) continue;
        try { await this.runBot(bot); } catch (e) { console.error('[strategy-bots]', bot.id, e.message); }
      }
    } finally { this.busy = false; }
  }

  isLive(bot) { return bot.mode === 'live' && process.env.STRATEGY_BOTS_LIVE === '1' && !!bot.liveConfirmedAt; }

  async loadState(bot, now) {
    const st = (await this.d.store.getState(bot.id)) || { positions: [], closed: [], events: [], lastBar: {} };
    const today = ist(now).date;
    if (st.day !== today) { st.day = today; st.tradesToday = 0; st.realizedToday = 0; st.lossLimitHit = false; st.lastBar = {}; }
    return st;
  }

  log(st, msg, level = 'info') { st.events.unshift({ ts: Date.now(), level, msg }); st.events.length = Math.min(st.events.length, 300); }

  async runBot(bot) {
    const now = new Date();
    const gate = timeGate(bot, now, this.d.isHoliday);
    if (gate === 'weekend' || gate === 'closed') return;
    const st = await this.loadState(bot, now);

    for (const pos of st.positions.filter((p) => p.open)) {
      try {
        if (gate === 'force_close') { await this.exit(bot, st, pos, pos.lotsRemaining, 'EOD force close'); continue; }
        const ltp = await this.d.getLTP(bot.scope, pos.instrument);
        if (!(ltp > 0)) continue;
        pos.lastLtp = ltp;
        for (const a of managePosition(pos, ltp, bot)) {
          if (a.type === 'EXIT') await this.exit(bot, st, pos, pos.lotsRemaining, a.reason);
          else if (a.type === 'PARTIAL') { await this.exit(bot, st, pos, a.lots, 'Partial profit'); pos.partialDone = true; }
          else if (a.type === 'MOVE_SL') { this.log(st, `SL ${pos.sl} -> ${a.sl} (${pos.instrument.symbol})`); pos.sl = a.sl; }
          if (!pos.open) break;
        }
      } catch (e) { this.log(st, `manage error ${pos.instrument && pos.instrument.symbol}: ${e.message}`, 'error'); }
    }

    if (gate === 'ok') await this.scanEntries(bot, st, now);
    await this.d.store.saveState(bot.id, st);
  }

  async scanEntries(bot, st, now) {
    const r = bot.risk;
    if (st.tradesToday >= r.maxTradesPerDay) return;
    if (st.realizedToday <= -Math.abs(r.maxDailyLossInr)) {
      if (!st.lossLimitHit) { st.lossLimitHit = true; this.log(st, `Daily loss limit reached (Rs ${st.realizedToday.toFixed(0)}). No new entries.`, 'warn'); await this.notify(bot, 'Daily loss limit', bot.name); }
      return;
    }
    const open = () => st.positions.filter((p) => p.open);
    for (const sym of bot.symbols) {
      if (open().length >= r.maxConcurrent || st.tradesToday >= r.maxTradesPerDay) return;
      if (open().some((p) => p.underlying === sym)) continue;
      try {
        const candles = await this.d.getCandles(bot.scope, sym, bot.timeframe, 150);
        if (!candles || !candles.length) continue;
        const last = candles[candles.length - 1];
        if (now.getTime() - last.t > tfMinutes(bot.timeframe) * 60000 * 3) continue; // stale feed
        if (st.lastBar[sym] === last.t) continue;                                    // evaluate each closed bar once
        st.lastBar[sym] = last.t;
        const sig = evaluateSignal(bot, candles);
        if (!sig.side) continue;
        if ((bot.direction === 'ce_only' && sig.side === 'PE') || (bot.direction === 'pe_only' && sig.side === 'CE')) continue;

        const inst = await this.d.resolveOption(bot.scope, { underlying: sym, side: sig.side, strike: bot.option.strike, expiry: bot.option.expiry });
        const ltp = await this.d.getLTP(bot.scope, inst);
        const e = buildEntry(bot, ltp, inst.lotSize);
        if (!e || e.skip) { this.log(st, `${sym} ${sig.side} signal skipped: ${e ? e.skip : 'no premium'}`, 'warn'); continue; }

        const res = await this.send(bot, inst, 'BUY', e.lots * e.lotSize, `${bot.id}:entry`);
        const fill = res.fill > 0 ? res.fill : e.entry;
        const R = fill - e.sl > 0 ? fill - e.sl : e.R;
        st.positions.push({
          id: `${bot.id}-${Date.now()}`, open: true, underlying: sym, side: sig.side, instrument: inst, reason: sig.reason,
          entry: fill, sl: e.sl, initialSl: e.sl, R, lotSize: e.lotSize, lotsTotal: e.lots, lotsRemaining: e.lots,
          peak: fill, partialDone: false, realized: 0, openedAt: Date.now(), mode: this.isLive(bot) ? 'live' : 'paper', orderIds: res.ids,
        });
        st.tradesToday += 1;
        this.log(st, `ENTRY ${inst.symbol} ${e.lots}L @${fill} SL ${e.sl} (${sig.reason})${res.failed ? ` [${res.failed} broker(s) failed]` : ''}`);
        await this.notify(bot, `BUY ${inst.symbol}`, `${e.lots}L @ ${fill}, SL ${e.sl} - ${sig.reason}`);
      } catch (err) { this.log(st, `entry error ${sym}: ${err.message}`, 'error'); }
    }
  }

  async send(bot, instrument, side, qty, tag) {
    if (!this.isLive(bot)) {
      const r = await this.d.paperOrder(bot.scope, { instrument, side, qty, product: 'MIS', tag, brokers: bot.brokers });
      return { fill: r.fillPrice, ids: [r.orderId], failed: 0 };
    }
    const results = await Promise.allSettled(bot.brokers.map((broker) =>
      this.d.placeOrder(bot.scope, { broker, instrument, side, qty, orderType: 'MARKET', product: 'MIS', tag })));
    const ok = results.filter((x) => x.status === 'fulfilled').map((x) => x.value);
    if (!ok.length) throw new Error('all broker orders failed: ' + results.map((x) => x.reason && x.reason.message).join('; '));
    return { fill: ok[0].fillPrice, ids: ok.map((o) => o.orderId), failed: results.length - ok.length };
  }

  async exit(bot, st, pos, lots, reason) {
    lots = Math.min(lots, pos.lotsRemaining);
    if (lots <= 0) return;
    const res = await this.send(bot, pos.instrument, 'SELL', lots * pos.lotSize, `${bot.id}:exit`);
    const px = res.fill > 0 ? res.fill : pos.lastLtp || pos.entry;
    const pnl = (px - pos.entry) * lots * pos.lotSize;
    pos.lotsRemaining -= lots; pos.realized += pnl; st.realizedToday += pnl;
    this.log(st, `EXIT ${pos.instrument.symbol} ${lots}L @${px} (${reason}) P&L Rs ${pnl.toFixed(0)}`);
    if (pos.lotsRemaining === 0) {
      pos.open = false; pos.closedAt = Date.now(); pos.exitReason = reason;
      st.closed.unshift({ symbol: pos.instrument.symbol, side: pos.side, entry: pos.entry, pnl: pos.realized, reason, openedAt: pos.openedAt, closedAt: pos.closedAt, mode: pos.mode });
      st.closed.length = Math.min(st.closed.length, 200);
      await this.notify(bot, `EXIT ${pos.instrument.symbol}`, `${reason}, P&L Rs ${pos.realized.toFixed(0)}`);
    }
  }

  async exitAll(bot, reason = 'Manual exit all') {
    const st = await this.loadState(bot, new Date());
    for (const pos of st.positions.filter((p) => p.open)) {
      try { await this.exit(bot, st, pos, pos.lotsRemaining, reason); } catch (e) { this.log(st, `exit-all error: ${e.message}`, 'error'); }
    }
    await this.d.store.saveState(bot.id, st);
    return st;
  }

  async notify(bot, title, body) { try { if (this.d.notify) await this.d.notify(bot.scope, title, body); } catch (_) { /* never break trading */ } }
}
export { StrategyBotRunner };
