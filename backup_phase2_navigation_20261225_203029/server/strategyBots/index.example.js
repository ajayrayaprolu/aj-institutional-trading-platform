// File : server/strategyBots/index.example.js
'use strict';
// Mount in your server entry (after auth middleware). Replace the adapter calls with your EXISTING code:
// candles feed, option instrument resolver, LTP cache, paper engine, per-broker order router.
const { StrategyBotRunner } = require('./runner');
const { createStrategyBotRouter } = require('./routes');
const { createFileStore } = require('./store');

module.exports = function mountStrategyBots(app, existing) {
  const store = createFileStore();
  const runner = new StrategyBotRunner({
    store,
    getCandles:    (scope, sym, tf, n) => existing.getCandles(scope, sym, tf, n),   // CLOSED candles only
    resolveOption: (scope, q) => existing.resolveOption(scope, q),                   // -> { symbol, lotSize, ... }
    getLTP:        (scope, inst) => existing.getLTP(scope, inst),
    placeOrder:    (scope, o) => existing.placeBrokerOrder(scope, o),                // fyers/indstocks/aliceblue/zerodha
    paperOrder:    (scope, o) => existing.placePaperOrder(scope, o),                 // your paper trading engine
    notify:        (scope, t, b) => existing.notify && existing.notify(scope, t, b),
    isHoliday:     (d) => existing.isHoliday && existing.isHoliday(d),
  });
  app.use('/api/strategy-bots', createStrategyBotRouter({ store, runner, getScope: (req) => existing.getScope(req) }));
  runner.start();
  return runner;
};
