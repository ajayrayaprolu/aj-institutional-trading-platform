//=========================================
// File : server/strategyBots/mount.js
//=========================================
import { createStrategyBotRouter } from './routes.js';
import { StrategyBotRunner } from './runner.js';
import { createFileStore } from './store.js';
import authRoutes from '../uiauth/authRoutes.js';

import { getExecutionService } from '../brokerexecution/service.js';
import { resolvePreferredOptionContract } from '../brokerexecution/optionContractResolver.js';
import { resolveBrokerSessionScope } from '../brokerexecution/scopedBrokerSessions.js';
import { getExchangeSessionStatus, assertExchangeSessionOpen } from '../brokerexecution/marketSession.js';
import { createExecutionGateStore } from '../brokerexecution/executionGateStore.js';

import { getHistoricalData as getZerodhaHistory } from '../zerodha/history.js';
import { getHistory as getFyersHistory } from '../fyers/history.js';
import { resolveFyersSymbol } from '../fyers/symbolMaster.js';
import { createIndstocksFeed } from '../indstocks/INDstocksFeed.js';
import { createDhanFeed } from '../dhan/DhanFeed.js';
import { createAliceBlueFeed } from '../aliceblue/AliceBlueFeed.js';

const indstocksFeed = createIndstocksFeed();
const dhanFeed = createDhanFeed();
const aliceBlueFeed = createAliceBlueFeed();

function rowsFromHistory(result) {
  if (Array.isArray(result)) return result;
  if (Array.isArray(result?.candles)) return result.candles;
  if (Array.isArray(result?.data?.candles)) return result.data.candles;
  return [];
}

import { getAllIndstocksSymbols } from '../indstocks/symbolMaster.js';
import { scopeForHistoryFallback } from '../utils/historyFallbackScope.js';

const INDEX_NAMES = { NIFTY: ['NIFTY', 'NIFTY50'], BANKNIFTY: ['BANKNIFTY', 'NIFTYBANK'] };

function indstocksIndexId(symbol) {
  const name = String(symbol ?? '').toUpperCase().replace(/\s+/g, '');
  const names = INDEX_NAMES[name] || [name];
  const match = getAllIndstocksSymbols().find((item) =>
    String(item?.type ?? item?.instrumentType ?? '').toUpperCase().includes('INDEX') &&
    names.includes(String(item?.tradingSymbol ?? item?.displayName ?? item?.symbol ?? '').toUpperCase().replace(/\s+/g, '')));
  return match?.exchange && match?.securityId ? `${match.exchange}_${match.securityId}` : symbol;
}

// AliceBlue has no BSE chart data, so SENSEX and BANKEX go straight to IndStocks
async function getAliceBlueBotCandles(symbol, timeframe, scope) {
  let failure = null;
  if (!/^(SENSEX|BANKEX)$/i.test(symbol)) {
    try {
      const result = await aliceBlueFeed.getHistory(symbol, timeframe, scope);
      if (rowsFromHistory(result).length) return result;
    } catch (error) { failure = error; }
  }
  try {
    const result = await indstocksFeed.getHistory(indstocksIndexId(symbol), timeframe, scopeForHistoryFallback('indstocks', () => scope));
    if (rowsFromHistory(result).length) return result;
  } catch (error) {
    console.warn('[strategy-bots] IndStocks fallback failed:', error.message);
    failure = failure || error;
  }
  if (failure) throw failure;
  return [];
}

function toClosedCandles(result, timeframe, count) {
  const intervalMs = ({ '1m': 60_000, '3m': 180_000, '5m': 300_000, '15m': 900_000 }[timeframe] || 300_000);
  const now = Date.now();
  return rowsFromHistory(result).map((row) => {
    const rawTime = row.time ?? row.timestamp ?? row.t ?? row.date;
    const numericTime = Number(rawTime);
    const t = Number.isFinite(numericTime) ? (numericTime < 1e12 ? numericTime * 1000 : numericTime) : Date.parse(String(rawTime ?? ''));
    return { t, o: Number(row.open ?? row.o), h: Number(row.high ?? row.h), l: Number(row.low ?? row.l), c: Number(row.close ?? row.c), v: Number(row.volume ?? row.v ?? 0) };
  }).filter((row) => Number.isFinite(row.t) && Number.isFinite(row.o) && Number.isFinite(row.h) && Number.isFinite(row.l) && Number.isFinite(row.c) && row.t + intervalMs <= now)
    .sort((a, b) => a.t - b.t).slice(-Math.max(1, Number(count) || 150));
}

function zerodhaUnderlying(symbol) {
  const aliases = { NIFTY: 'NIFTY 50', NIFTY50: 'NIFTY 50', BANKNIFTY: 'NIFTY BANK', NIFTYBANK: 'NIFTY BANK', FINNIFTY: 'NIFTY FIN SERVICE', MIDCPNIFTY: 'NIFTY MID SELECT' };
  return aliases[String(symbol ?? '').trim().toUpperCase()] || symbol;
}

export default async function mountStrategyBots(app) {
  const store = createFileStore();
  const executionGates = createExecutionGateStore();
  for (const bot of await store.listBots()) {
    // Older live configs predate the explicit per-bot confirmation marker and
    // must remain disabled. Confirmed live bots retain their selected mode.
    if (bot.mode === 'live' && !Number.isFinite(Number(bot.liveConfirmedAt))) {
      bot.enabled = false;
      bot.mode = 'paper';
      await store.saveBot(bot);
    }
  }
  const execService = await getExecutionService();

  const runner = new StrategyBotRunner({
    store,

    // Closed candles provider (OHLCV)
    async getCandles(scope, symbol, timeframe, count) {
      try {
        let result;
        if (scope.strategyBroker === 'fyers') result = await getFyersHistory(resolveFyersSymbol(symbol), timeframe, { scope });
        else if (scope.strategyBroker === 'indstocks') result = await indstocksFeed.getHistory(symbol, timeframe, scope); else if (scope.strategyBroker === 'dhan') result = await dhanFeed.getHistory(symbol, timeframe, scope);
        else if (scope.strategyBroker === 'aliceblue') result = await getAliceBlueBotCandles(symbol, timeframe, scope);
        else if (scope.strategyBroker === 'zerodha') result = await getZerodhaHistory(zerodhaUnderlying(symbol), timeframe, scope);
        else throw new Error('Choose one supported broker before starting this paper bot.');
        return toClosedCandles(result, timeframe, count);
      } catch (e) {
        console.error('[strategy-bots] getCandles error:', e.message);
        throw e; // runner records it in Bot Status
      }
    },

    // Option contract resolver
    async resolveOption(scope, { underlying, side, strike, expiry }) {
      const broker = scope.strategyBroker;
      const exchange = /^(SENSEX|BANKEX)$/i.test(underlying) ? 'BFO' : 'NFO';
      const contract = await resolvePreferredOptionContract({
        broker,
        underlying,
        expiryPreference: expiry || 'nearest',
        strike,
        optionType: side,
        exchange,
      });
      return contract;
    },

    // Live market LTP
    async getLTP(scope, inst) {
      const broker = scope.strategyBroker;
      const quote = await execService.getQuoteFor(broker, {
        symbol: broker === 'aliceblue' ? inst.instrumentId : (inst.quoteSymbol || inst.brokerSymbol || inst.symbol),
        exchange: inst.exchange || 'NFO',
        scope,
      });
      return quote.price;
    },

    async isModeEnabled(bot) {
      const broker = bot.brokers?.[0];
      const mode = bot.mode === 'live' ? 'quick' : 'paper';
      return executionGates.read(bot.scope, broker, mode, bot.scope.accountKey || 'primary');
    },

    // Paper order execution
    async paperOrder(scope, { instrument, side, qty, product, tag }) {
      const broker = scope.strategyBroker;
      if (side === 'BUY' && !executionGates.read(scope, broker, 'paper', scope.accountKey || 'primary')) {
        throw Object.assign(new Error('Paper Trade is OFF for this broker account; new bot entries are paused.'), { code: 'EXECUTION_GATE_DISABLED' });
      }
      assertExchangeSessionOpen(instrument.exchange || 'NFO');
      const result = await execService.createPaperOrder({
        broker,
        order: {
          symbol: instrument.underlying || instrument.symbol,
          brokerSymbol: instrument.brokerSymbol || instrument.symbol,
          instrumentId: instrument.instrumentId,
          exchange: instrument.exchange || 'NFO',
          product: product || 'MIS',
          side,
          orderType: 'MARKET',
          quantity: qty,
          clientRequestId: tag,
        },
        scope,
        accountKey: scope.accountKey || 'primary',
      });
      const order = result.order;
      const filledQuantity = Number(order?.filledQuantity) || 0;
      if (filledQuantity < qty && order?.recordKey) {
        try {
          await execService.cancelPaperOrder({ broker, orderId: order.recordKey, scope, accountKey: scope.accountKey || 'primary' });
        } catch { /* Preserve any partial fill, but cancel the unfilled remainder. */ }
      }
      if (filledQuantity <= 0) throw new Error('Paper order was not filled; a fresh broker quote is required.');
      return {
        orderId: order?.recordKey || tag,
        fillPrice: Number(order?.averageFillPrice) || 0,
        filledQuantity,
      };
    },

    async liveOrder(scope, { instrument, side, qty, product, tag, confirmed }) {
      const broker = scope.strategyBroker;
      if (confirmed !== true) throw new Error('Explicit live bot confirmation is required.');
      if (side === 'BUY' && !executionGates.read(scope, broker, 'quick', scope.accountKey || 'primary')) {
        throw Object.assign(new Error('Quick Trade is OFF for this broker account; new live bot entries are paused.'), { code: 'EXECUTION_GATE_DISABLED' });
      }
      assertExchangeSessionOpen(instrument.exchange || 'NFO');
      const result = await execService.submitLiveOrder({
        broker,
        order: {
          symbol: instrument.underlying || instrument.symbol,
          brokerSymbol: instrument.brokerSymbol || instrument.symbol,
          instrumentId: instrument.instrumentId,
          exchange: instrument.exchange || 'NFO',
          product: product || 'MIS',
          side,
          orderType: 'MARKET',
          quantity: qty,
          confirmLiveOrder: true,
          clientRequestId: tag,
        },
        scope,
        accountKey: scope.accountKey || 'primary',
        idempotencyKey: tag,
        liveGateEnabled: true,
      });
      const order = result.order;
      return {
        orderId: order?.recordKey || order?.brokerOrderId || tag,
        clientRequestId: order?.clientRequestId || tag,
        brokerOrderId: order?.brokerOrderId || null,
        fillPrice: Number(order?.averageFillPrice) || 0,
        filledQuantity: Number(order?.filledQuantity) || 0,
        status: String(order?.status || 'SUBMITTED').toUpperCase(),
      };
    },

    async syncPendingOrders(scope) {
      const broker = scope.strategyBroker;
      const snapshot = await execService.syncSnapshot(broker, { force: true, scope, accountKey: scope.accountKey || 'primary' });
      return snapshot?.data?.orders || [];
    },

    // Holiday check
    isHoliday(dateStr) {
      const status = getExchangeSessionStatus('NSE', new Date(`${dateStr}T12:00:00+05:30`)); // noon IST, inside market hours
      return !status.isOpen;
    },
  });

  // Mount API router
  app.use(
    '/api/strategy-bots',
    authRoutes.requireAuth,
    authRoutes.requireFeature('strategies'),
    createStrategyBotRouter({
      store,
      runner,
      gateStore: executionGates,
      getScope(req) {
        const broker = String(req.query.broker || req.body?.brokers?.[0] || req.body?.broker || '').toLowerCase();
        if (!broker) throw Object.assign(new Error('The selected broker is required.'), { httpStatus: 400 });
        return { ...resolveBrokerSessionScope(req, broker), strategyBroker: broker };
      },
    })
  );

  runner.start();
  console.log('[strategy-bots] Engine mounted and running.');
  return runner;
}
