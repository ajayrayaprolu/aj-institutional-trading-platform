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
  constructor(deps, { intervalMs = 15000, clock = () => new Date() } = {}) { this.d = deps; this.intervalMs = intervalMs; this.clock = clock; this.timer = null; this.busy = false; }
  start() { if (this.timer) return; this.timer = setInterval(() => this.tick(), this.intervalMs); console.log('[strategy-bots] runner started'); }
  stop() { clearInterval(this.timer); this.timer = null; }

  async tick() {
    if (this.busy) return; this.busy = true;
    try {
      for (const bot of await this.d.store.listBots()) {
        if (!['paper', 'live'].includes(bot.mode)) continue;
        if (bot.mode === 'live' && !Number.isFinite(Number(bot.liveConfirmedAt))) continue;
        const state = await this.d.store.getState(bot.id);
        const hasOpenModePositions = Boolean(state?.positions?.some((position) => position.open && position.mode === bot.mode));
        // Stop prevents new entries; existing paper positions remain managed until closed.
        if (!bot.enabled && !hasOpenModePositions) continue;
        try { await this.runBot(bot, { allowEntries: Boolean(bot.enabled) }); } catch (e) { console.error('[strategy-bots]', bot.id, e.message); }
      }
    } finally { this.busy = false; }
  }

  async loadState(bot, now) {
    const st = (await this.d.store.getState(bot.id)) || { positions: [], closed: [], events: [], lastBar: {} };
    st.positions ||= []; st.closed ||= []; st.events ||= []; st.lastBar ||= {}; st.pendingOrders ||= [];
    const today = ist(now).date;
    if (st.day !== today) { st.day = today; st.tradesToday = 0; st.realizedToday = 0; st.lossLimitHit = false; st.lastBar = {}; }
    return st;
  }

  log(st, msg, level = 'info') { st.events.unshift({ ts: Date.now(), level, msg }); st.events.length = Math.min(st.events.length, 300); }

  logOnce(st, key, msg, now = this.clock()) {
    st.statusAt ||= {};
    if (now.getTime() - Number(st.statusAt[key] || 0) < 60_000) return;
    st.statusAt[key] = now.getTime();
    this.log(st, msg, 'warn');
  }

  async runBot(bot, { allowEntries = Boolean(bot.enabled) } = {}) {
    const now = this.clock();
    const gate = timeGate(bot, now, this.d.isHoliday);
    if (gate === 'weekend' || gate === 'closed') {
      const idle = await this.loadState(bot, now);
      if (this.noteGate(idle, gate, 'Market is closed (weekend, holiday or outside 09:15-15:30 IST).')) await this.d.store.saveState(bot.id, idle);
      return;
    }
    const st = await this.loadState(bot, now);
    if (gate === 'manage_only' && allowEntries) this.noteGate(st, gate, `Outside the entry window ${bot.time.start}-${bot.time.end} IST. No new entries now.`);
    const scope = { ...bot.scope, strategyBroker: bot.brokers?.[0] };
    await this.reconcilePending(bot, st, scope);

    for (const pos of st.positions.filter((p) => p.open && p.mode === bot.mode)) {
      try {
        if (st.pendingOrders.some((pending) => pending.kind === 'exit' && pending.positionId === pos.id)) continue;
        if (gate === 'force_close') { await this.exit(bot, st, pos, this.remainingQuantity(pos), 'EOD force close'); continue; }
        const ltp = await this.d.getLTP(scope, pos.instrument);
        if (!(ltp > 0)) continue;
        pos.lastLtp = ltp;
        for (const a of managePosition(pos, ltp, bot)) {
          if (a.type === 'EXIT') await this.exit(bot, st, pos, this.remainingQuantity(pos), a.reason);
          else if (a.type === 'PARTIAL') { await this.exit(bot, st, pos, Math.min(this.remainingQuantity(pos), a.lots * pos.lotSize), 'Partial profit'); pos.partialDone = true; }
          else if (a.type === 'MOVE_SL') { this.log(st, `SL ${pos.sl} -> ${a.sl} (${pos.instrument.symbol})`); pos.sl = a.sl; }
          if (!pos.open) break;
        }
      } catch (e) { this.log(st, `manage error ${pos.instrument && pos.instrument.symbol}: ${e.message}`, 'error'); }
    }

    if (allowEntries && gate === 'ok') {
      const modeEnabled = this.d.isModeEnabled ? await this.d.isModeEnabled(bot) : bot.mode === 'paper';
      if (modeEnabled) await this.scanEntries(bot, st, now, scope);
      else this.logOnce(st, `mode:${bot.mode}`, `${bot.mode === 'live' ? 'Quick Trade' : 'Paper Trade'} is OFF for this broker account; new entries are paused.`, now);
    }
    await this.d.store.saveState(bot.id, st);
  }

  noteGate(st, gate, msg) {
    const key = `${st.day}:${gate}`;
    if (st.gateNote === key) return false;
    st.gateNote = key;
    this.log(st, msg, 'warn');
    return true;
  }

  remainingQuantity(pos) { return Math.max(0, Math.trunc(Number(pos.quantityRemaining ?? (pos.lotsRemaining * pos.lotSize)) || 0)); }

  async scanEntries(bot, st, now, scope) {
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
      if (st.pendingOrders.some((pending) => pending.kind === 'entry' && pending.underlying === sym)) continue;
      try {
        let candles;
        try { candles = await this.d.getCandles(scope, sym, bot.timeframe, 150); }
        catch (e) { this.logOnce(st, `${sym}:nodata`, `Could not load ${bot.timeframe} candles for ${sym}: ${e.message}`, now); continue; }
        if (!candles || !candles.length) { this.logOnce(st, `${sym}:nodata`, `No closed ${bot.timeframe} candles received for ${sym}.`, now); continue; }
        const last = candles[candles.length - 1];
        if (now.getTime() - last.t > tfMinutes(bot.timeframe) * 60000 * 3) {
          const statusKey = `${sym}:stale`;
          st.statusAt ||= {};
          if (now.getTime() - Number(st.statusAt[statusKey] || 0) >= 60_000) {
            st.statusAt[statusKey] = now.getTime();
            this.log(st, `Waiting for updated ${bot.timeframe} candles for ${sym}; the latest candle is stale.`, 'warn');
          }
          continue;
        }
        if (st.lastBar[sym] === last.t) continue;                                    // evaluate each closed bar once
        st.lastBar[sym] = last.t;
        const sig = evaluateSignal(bot, candles);
        if (!sig.side) { this.log(st, `${sym} ${bot.timeframe}: waiting for signal (${sig.reason}).`); continue; }
        if ((bot.direction === 'ce_only' && sig.side === 'PE') || (bot.direction === 'pe_only' && sig.side === 'CE')) {
          this.log(st, `${sym} ${bot.timeframe}: ${sig.side} signal ignored by direction setting.`);
          continue;
        }

        const inst = await this.d.resolveOption(scope, { underlying: sym, side: sig.side, strike: bot.option.strike, expiry: bot.option.expiry });
        const ltp = await this.d.getLTP(scope, inst);
        const e = buildEntry(bot, ltp, inst.lotSize);
        if (!e || e.skip) { this.log(st, `${sym} ${sig.side} signal skipped: ${e ? e.skip : 'no premium'}`, 'warn'); continue; }

        const tradeId = `${bot.id}:${sym}:${last.t}`;
        const requestedQuantity = e.lots * e.lotSize;
        const tag = `${tradeId}:entry`;
        const res = await this.send(bot, scope, inst, 'BUY', requestedQuantity, tag);
        const filledQuantity = Math.min(requestedQuantity, res.filledQuantity);
        const entrySpec = {
          id: tradeId, underlying: sym, side: sig.side, instrument: inst, reason: sig.reason,
          sl: e.sl, R: e.R, lotSize: e.lotSize, openedAt: Date.now(), mode: bot.mode
        };
        if (filledQuantity > 0) {
          this.recordEntryFill(st, entrySpec, filledQuantity, res.fill, res.orderId);
          await this.notify(bot, `BUY ${inst.symbol}`, `${filledQuantity} units @ ${res.fill}, SL ${e.sl} - ${sig.reason}`);
        }
        if (res.pending) {
          st.pendingOrders.push({
            kind: 'entry', ...entrySpec, requestedQuantity, appliedFilledQuantity: filledQuantity,
            appliedFillValue: filledQuantity * (res.fill || 0), orderId: res.orderId, brokerOrderId: res.brokerOrderId,
            clientRequestId: tag, orderIds: [res.orderId], tradeCounted: filledQuantity > 0, mode: bot.mode
          });
          if (filledQuantity > 0) st.tradesToday += 1;
          this.log(st, `ENTRY ${inst.symbol} order submitted; waiting for broker fill confirmation (${res.orderId}).`);
        } else if (filledQuantity > 0) {
          st.tradesToday += 1;
          this.log(st, `ENTRY ${inst.symbol} ${filledQuantity / e.lotSize}L @${res.fill} SL ${e.sl} (${sig.reason})`);
        } else throw new Error('Entry order returned without a confirmed fill or pending broker status.');
      } catch (err) { this.log(st, `entry error ${sym}: ${err.message}`, 'error'); }
    }
  }

  recordEntryFill(st, spec, quantity, price, orderId) {
    const existing = st.positions.find((position) => position.id === spec.id);
    if (existing) {
      const previousQty = Number(existing.quantityTotal) || 0;
      const nextQty = previousQty + quantity;
      existing.entry = ((existing.entry * previousQty) + (price * quantity)) / nextQty;
      existing.quantityTotal = nextQty;
      existing.quantityRemaining += quantity;
      existing.lotsTotal = nextQty / existing.lotSize;
      existing.lotsRemaining = existing.quantityRemaining / existing.lotSize;
      existing.orderIds ||= [];
      if (orderId && !existing.orderIds.includes(orderId)) existing.orderIds.push(orderId);
      return existing;
    }
    const riskDistance = Number(spec.R) || price * 0.25;
    const actualSl = Number.isFinite(Number(spec.sl)) && Number(spec.sl) > 0 && Number(spec.sl) < price ? Number(spec.sl) : price - riskDistance;
    const r = price - actualSl;
    const position = {
      id: spec.id, open: true, underlying: spec.underlying, side: spec.side, instrument: spec.instrument, reason: spec.reason,
      entry: price, sl: actualSl, initialSl: actualSl, R: r, lotSize: spec.lotSize,
      lotsTotal: quantity / spec.lotSize, lotsRemaining: quantity / spec.lotSize,
      quantityTotal: quantity, quantityRemaining: quantity, peak: price, partialDone: false, realized: 0,
      openedAt: spec.openedAt, mode: spec.mode, orderIds: orderId ? [orderId] : [], exitNumber: 0,
    };
    st.positions.push(position);
    return position;
  }

  async send(bot, scope, instrument, side, qty, tag) {
    if (bot.mode === 'live') {
      const result = await this.d.liveOrder(scope, { instrument, side, qty, product: 'MIS', tag, confirmed: Number.isFinite(Number(bot.liveConfirmedAt)) });
      const filledQuantity = Math.min(qty, Math.max(0, Number(result.filledQuantity) || 0));
      const fillPrice = Number(result.fillPrice) || 0;
      const pending = !['FILLED', 'COMPLETE', 'COMPLETED', 'REJECTED', 'CANCELLED', 'EXPIRED'].includes(String(result.status || '').toUpperCase());
      if (filledQuantity > 0 && !(fillPrice > 0)) throw new Error('Live broker reported filled quantity without an average fill price; reconcile the broker order book.');
      return { fill: fillPrice, filledQuantity, orderId: result.orderId, brokerOrderId: result.brokerOrderId, pending, ids: [result.orderId] };
    }
    const result = await this.d.paperOrder(scope, { instrument, side, qty, product: 'MIS', tag });
    if (!(Number(result.fillPrice) > 0) || !(Number(result.filledQuantity) > 0)) throw new Error('Paper order has no confirmed fill.');
    return { fill: Number(result.fillPrice), filledQuantity: Number(result.filledQuantity), orderId: result.orderId, pending: false, ids: [result.orderId] };
  }

  async exit(bot, st, pos, quantity, reason) {
    const scope = { ...bot.scope, strategyBroker: bot.brokers?.[0] };
    quantity = Math.min(Math.max(0, Math.trunc(Number(quantity) || 0)), this.remainingQuantity(pos));
    if (quantity <= 0) return;
    const tag = `${pos.id}:exit:${pos.exitNumber || 0}:${Math.floor(Date.now() / 15000)}`;
    const res = await this.send(bot, scope, pos.instrument, 'SELL', quantity, tag);
    const filledQuantity = Math.min(quantity, res.filledQuantity);
    if (filledQuantity > 0) await this.applyExitFill(bot, st, pos, filledQuantity, res.fill, reason, res.orderId);
    pos.exitNumber = (pos.exitNumber || 0) + 1;
    if (res.pending) st.pendingOrders.push({
      kind: 'exit', positionId: pos.id, instrument: pos.instrument, reason,
      requestedQuantity: quantity, appliedFilledQuantity: filledQuantity, appliedFillValue: filledQuantity * (res.fill || 0),
      orderId: res.orderId, brokerOrderId: res.brokerOrderId, clientRequestId: tag, mode: bot.mode
    });
    else if (filledQuantity <= 0) throw new Error('Exit order returned without a confirmed fill or pending broker status.');
  }

  async applyExitFill(bot, st, pos, quantity, price, reason, orderId) {
    const filledQuantity = Math.min(Math.max(0, Math.trunc(Number(quantity) || 0)), this.remainingQuantity(pos));
    if (!filledQuantity || !(Number(price) > 0)) return;
    const pnl = (Number(price) - pos.entry) * filledQuantity;
    pos.quantityRemaining = this.remainingQuantity(pos) - filledQuantity;
    pos.lotsRemaining = pos.quantityRemaining / pos.lotSize;
    pos.exitOrderIds ||= [];
    if (orderId && !pos.exitOrderIds.includes(orderId)) pos.exitOrderIds.push(orderId);
    pos.realized += pnl; st.realizedToday += pnl;
    this.log(st, `EXIT ${pos.instrument.symbol} ${filledQuantity} units @${price} (${reason}) P&L Rs ${pnl.toFixed(0)}`);
    if (pos.quantityRemaining === 0) {
      pos.open = false; pos.closedAt = Date.now(); pos.exitReason = reason;
      st.closed.unshift({ symbol: pos.instrument.symbol, side: pos.side, entry: pos.entry, pnl: pos.realized, reason, openedAt: pos.openedAt, closedAt: pos.closedAt, mode: pos.mode, orderIds: [...(pos.orderIds || []), ...(pos.exitOrderIds || [])] });
      st.closed.length = Math.min(st.closed.length, 200);
      await this.notify(bot, `EXIT ${pos.instrument.symbol}`, `${reason}, P&L Rs ${pos.realized.toFixed(0)}`);
    }
  }

  async reconcilePending(bot, st, scope) {
    const livePending = st.pendingOrders.filter((pending) => pending.mode === 'live' && bot.mode === 'live');
    if (!livePending.length || !this.d.syncPendingOrders) return;
    let orders;
    try { orders = await this.d.syncPendingOrders(scope); }
    catch (error) { this.logOnce(st, 'pending-sync', `Broker order reconciliation is delayed: ${error.message}`, this.clock()); return; }
    for (const pending of livePending) {
      const order = orders.find((item) =>
        (pending.orderId && String(item.recordKey || item.brokerOrderId) === String(pending.orderId)) ||
        (pending.brokerOrderId && String(item.brokerOrderId) === String(pending.brokerOrderId)) ||
        (pending.clientRequestId && String(item.clientRequestId) === String(pending.clientRequestId)));
      if (!order) continue;
      const cumulativeQty = Math.max(0, Math.min(pending.requestedQuantity, Number(order.filledQuantity) || 0));
      const averagePrice = Number(order.averageFillPrice) || 0;
      const cumulativeValue = cumulativeQty * averagePrice;
      const deltaQty = cumulativeQty - Number(pending.appliedFilledQuantity || 0);
      const deltaValue = cumulativeValue - Number(pending.appliedFillValue || 0);
      if (deltaQty > 0 && deltaValue > 0) {
        const deltaPrice = deltaValue / deltaQty;
        if (pending.kind === 'entry') {
          this.recordEntryFill(st, pending, deltaQty, deltaPrice, order.recordKey || pending.orderId);
          if (!pending.tradeCounted) {
            st.tradesToday = (st.tradesToday || 0) + 1;
            pending.tradeCounted = true;
            await this.notify(bot, `BUY ${pending.instrument.symbol}`, `${deltaQty} units @ ${deltaPrice}, SL ${pending.sl} - ${pending.reason}`);
          }
        } else {
          const pos = st.positions.find((position) => position.id === pending.positionId);
          if (pos) await this.applyExitFill(bot, st, pos, deltaQty, deltaPrice, pending.reason, order.recordKey || pending.orderId);
        }
        pending.appliedFilledQuantity = cumulativeQty;
        pending.appliedFillValue = cumulativeValue;
      }
      const terminal = ['FILLED', 'COMPLETE', 'COMPLETED', 'REJECTED', 'CANCELLED', 'EXPIRED'].includes(String(order.status || '').toUpperCase());
      if (terminal) {
        st.pendingOrders = st.pendingOrders.filter((item) => item !== pending);
        if (pending.appliedFilledQuantity < pending.requestedQuantity) this.log(st, `${pending.kind.toUpperCase()} order ${pending.orderId} ended ${String(order.status).toUpperCase()} with ${pending.appliedFilledQuantity}/${pending.requestedQuantity} filled.`, 'warn');
      }
    }
  }

  async exitAll(bot, reason = 'Manual exit all') {
    const st = await this.loadState(bot, this.clock());
    for (const pos of st.positions.filter((p) => p.open && p.mode === bot.mode)) {
      try { await this.exit(bot, st, pos, this.remainingQuantity(pos), reason); } catch (e) { this.log(st, `exit-all error: ${e.message}`, 'error'); }
    }
    await this.d.store.saveState(bot.id, st);
    return st;
  }

  async notify(bot, title, body) { try { if (this.d.notify) await this.d.notify(bot.scope, title, body); } catch (_) { /* never break trading */ } }
}
export { StrategyBotRunner };
