import { createStrategyBotRouter } from './routes.js';
import { StrategyBotRunner } from './runner.js';
import { createFileStore } from './store.js';

import { getExecutionService } from '../brokerexecution/service.js';
import { resolveOptionContract } from '../brokerexecution/optionContractResolver.js';
import { resolveBrokerSessionScope } from '../brokerexecution/scopedBrokerSessions.js';
import { getExchangeSessionStatus } from '../brokerexecution/marketSession.js';

import { getHistoricalData as getZerodhaHistory } from '../zerodha/history.js';
import { getHistory as getFyersHistory } from '../fyers/history.js';

export default async function mountStrategyBots(app) {
  const store = createFileStore();
  const execService = await getExecutionService();

  const runner = new StrategyBotRunner({
    store,

    // Closed candles provider (OHLCV)
    async getCandles(scope, symbol, timeframe, count) {
      try {
        // Try Zerodha first, fallback to FYERS
        const zCandles = await getZerodhaHistory(symbol, timeframe, scope).catch(() => null);
        if (Array.isArray(zCandles) && zCandles.length) {
          return zCandles.map((c) => ({
            t: typeof c.time === 'number' ? (c.time < 1e12 ? c.time * 1000 : c.time) : Date.parse(c.time),
            o: c.open,
            h: c.high,
            l: c.low,
            c: c.close,
            v: c.volume || 0,
          }));
        }

        const fCandles = await getFyersHistory(symbol, timeframe, { scope }).catch(() => null);
        if (Array.isArray(fCandles) && fCandles.length) {
          return fCandles.map((c) => ({
            t: typeof c.time === 'number' ? (c.time < 1e12 ? c.time * 1000 : c.time) : Date.parse(c.time),
            o: c.open,
            h: c.high,
            l: c.low,
            c: c.close,
            v: c.volume || 0,
          }));
        }
        return [];
      } catch (e) {
        console.error('[strategy-bots] getCandles error:', e.message);
        return [];
      }
    },

    // Option contract resolver
    async resolveOption(scope, { underlying, side, strike, expiry }) {
      const broker = scope.brokers?.[0] || 'fyers';
      const contract = await resolveOptionContract({
        broker,
        underlying,
        expiry: expiry || 'current_weekly',
        strike: typeof strike === 'number' ? strike : 0,
        optionType: side,
        exchange: 'NFO',
      });
      return {
        symbol: contract.symbol || contract.brokerSymbol,
        brokerSymbol: contract.brokerSymbol,
        exchange: contract.exchange || 'NFO',
        lotSize: contract.lotSize || 25,
        tickSize: contract.tickSize || 0.05,
        underlying,
      };
    },

    // Live market LTP
    async getLTP(scope, inst) {
      const broker = scope.brokers?.[0] || 'fyers';
      const quote = await execService.getQuoteFor(broker, {
        symbol: inst.symbol || inst.brokerSymbol,
        exchange: inst.exchange || 'NFO',
        scope,
      });
      return quote.price;
    },

    // Paper order execution
    async paperOrder(scope, { instrument, side, qty, product, tag }) {
      const broker = scope.brokers?.[0] || 'fyers';
      const result = await execService.createPaperOrder({
        broker,
        order: {
          symbol: instrument.underlying || instrument.symbol,
          brokerSymbol: instrument.symbol || instrument.brokerSymbol,
          exchange: instrument.exchange || 'NFO',
          product: product || 'MIS',
          side,
          orderType: 'MARKET',
          quantity: qty,
          clientRequestId: tag,
        },
        scope,
      });
      return {
        orderId: result.order?.recordKey || tag,
        fillPrice: result.order?.averagePrice || result.order?.limitPrice || 0,
      };
    },

    // Live order execution
    async placeOrder(scope, { broker, instrument, side, qty, orderType, product, tag }) {
      const result = await execService.submitLiveOrder({
        broker,
        order: {
          symbol: instrument.underlying || instrument.symbol,
          brokerSymbol: instrument.symbol || instrument.brokerSymbol,
          exchange: instrument.exchange || 'NFO',
          product: product || 'MIS',
          side,
          orderType: orderType || 'MARKET',
          quantity: qty,
          confirmLiveOrder: true,
          clientRequestId: tag,
        },
        scope,
        liveGateEnabled: true,
      });
      return {
        orderId: result.acknowledgement?.brokerOrderId || result.order?.recordKey,
        fillPrice: result.order?.averagePrice || 0,
      };
    },

    // Holiday check
    isHoliday(dateStr) {
      const status = getExchangeSessionStatus('NSE', new Date(dateStr));
      return !status.isOpen;
    },
  });

  // Mount API router
  app.use(
    '/api/strategy-bots',
    createStrategyBotRouter({
      store,
      runner,
      getScope(req) {
        // Development bypass: allow unauthenticated paper-mode testing.
        if (process.env.AJ_STRATEGY_BOTS_DEV === '1') {
          const broker = String(req.query.broker || (req.body && req.body.broker) || 'fyers').toLowerCase();
          return {
            userId: 'dev-user',
            tenantId: 'platform',
            accountKey: 'primary',
            brokers: ['fyers', 'indstocks', 'aliceblue', 'zerodha'],
            dev: true,
            devBroker: broker,
          };
        }
        try {
          const broker = req.query.broker || (req.body && req.body.broker) || 'fyers';
          return resolveBrokerSessionScope(req, broker);
        } catch (e) {
          // GET requests have no body; treat as unauthenticated rather than crash.
          if (req.ajUser) {
            return {
              userId: req.ajUser.id,
              tenantId: 'platform',
              accountKey: 'primary',
              brokers: ['fyers', 'indstocks', 'aliceblue', 'zerodha'],
            };
          }
          return null;
        }
      },
    })
  );

  runner.start();
  console.log('[strategy-bots] Engine mounted and running.');
  return runner;
}