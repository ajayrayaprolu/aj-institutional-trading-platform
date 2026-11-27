// File : server/strategyBots/runner.paper.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { StrategyBotRunner } from './runner.js';

test('paper bot creates, manages, and closes a paper position with order history', async () => {
  const stateById = new Map();
  const orders = [];
  const bot = {
    id: 'paper-e2e', enabled: true, mode: 'paper', name: 'Test breakout',
    kind: 'breakout', symbols: ['NIFTY'], timeframe: '5m', direction: 'both',
    params: { orMinutes: 15, rvolMin: 1.2 },
    option: { strike: 25300, expiry: 'weekly' },
    time: { start: '09:30', end: '14:45', forceClose: '15:15' },
    exit: { slPct: 25, partialTriggerR: 0.75, partialFraction: 0.33, breakevenTriggerR: 1, trailR: 1, targetR: 1 },
    risk: { lots: 1, maxRiskInr: 2000, maxLots: 5, maxTradesPerDay: 3, maxConcurrent: 1, maxDailyLossInr: 3000, minPremium: 30, maxPremium: 400 },
    brokers: ['indstocks'], scope: { tenantId: 'tenant-1', userId: 'user-1', accountKey: 'primary' },
  };
  const store = {
    async listBots() { return [bot]; },
    async getState(id) { return stateById.get(id) || null; },
    async saveState(id, state) { stateById.set(id, structuredClone(state)); },
  };
  const now = new Date('2026-11-16T14:16:00+05:30');
  const candles = Array.from({ length: 60 }, (_, i) => {
    const t = Date.parse('2026-11-16T09:15:00+05:30') + i * 5 * 60_000;
    const isOpeningRange = i < 3;
    const isBreakout = i === 59;
    return {
      t, o: isBreakout ? 100 : 100, h: isBreakout ? 103 : isOpeningRange ? 101 : 100.5,
      l: 99, c: isBreakout ? 102 : 100, v: isBreakout ? 2 : 1,
    };
  });
  const runner = new StrategyBotRunner({
    store,
    async getCandles(scope, symbol, timeframe) {
      assert.equal(scope.strategyBroker, 'indstocks');
      assert.equal(symbol, 'NIFTY');
      assert.equal(timeframe, '5m');
      return candles;
    },
    async resolveOption(scope, query) {
      assert.equal(query.strike, 25300);
      return { symbol: 'NIFTY17NOV25300CE', underlying: 'NIFTY', exchange: 'NFO', lotSize: 50 };
    },
    async getLTP() { return 130; },
    async paperOrder(scope, order) {
      assert.equal(scope.strategyBroker, 'indstocks');
      const row = { orderId: `paper-${orders.length + 1}`, side: order.side, qty: order.qty, tag: order.tag };
      orders.push(row);
      return { orderId: row.orderId, fillPrice: order.side === 'BUY' ? 100 : 130, filledQuantity: order.qty };
    },
  }, { clock: () => now });

  // Tick one takes the breakout and records a confirmed paper buy.
  await runner.tick();
  let st = stateById.get(bot.id);
  assert.equal(orders.length, 1);
  assert.equal(orders[0].side, 'BUY');
  assert.equal(st.positions.filter((position) => position.open).length, 1);
  assert.equal(st.positions[0].orderIds[0], orders[0].orderId);

  // Stopping prevents new entries, but the runner still manages the open paper position.
  bot.enabled = false;
  await runner.tick();
  st = stateById.get(bot.id);
  assert.equal(orders.length, 2);
  assert.equal(orders[1].side, 'SELL');
  assert.equal(st.positions.some((position) => position.open), false);
  assert.equal(st.closed[0].pnl, 1500);
  assert.deepEqual(st.closed[0].orderIds, ['paper-1', 'paper-2']);
  assert.ok(st.events.some((event) => event.msg.includes('ENTRY')));
  assert.ok(st.events.some((event) => event.msg.includes('EXIT')));
});

test('disabled legacy live positions are never sent to the paper order adapter', async () => {
  const legacyState = {
    positions: [{ id: 'legacy-live', open: true, mode: 'live', lotsRemaining: 1, lotSize: 50 }],
    closed: [], events: [], lastBar: {},
  };
  const bot = { id: 'legacy-bot', enabled: false, mode: 'paper', brokers: ['indstocks'] };
  let paperOrders = 0;
  const runner = new StrategyBotRunner({
    store: {
      async listBots() { return [bot]; },
      async getState() { return legacyState; },
      async saveState() { throw new Error('disabled legacy state must not be rewritten'); },
    },
    async paperOrder() { paperOrders += 1; throw new Error('must not execute'); },
  });

  await runner.tick();
  assert.equal(paperOrders, 0);
  assert.equal(legacyState.positions[0].open, true);
});
