// File : server/brokerexecution/skills/skillOrchestrator.js
import path from 'node:path';
import { createSkillWorkspace, writeJson } from './skillWorkspace.js';
import { normalizeSymbol } from './skillValidation.js';
import { generateEquityLong } from './strategies/equityLongStrategy.js';
import { generateOptionLong } from './strategies/optionLongStrategy.js';
import { getFeed } from '../../feeds/FeedRegistry.js';
import { resolveEquityContract, resolveEquityMarketDataSymbol } from '../equityContractResolver.js';
import { getExecutionService } from '../service.js';
import { sizeEquityRiskForLevels } from './strategies/equityRiskSizing.js';

const ROOT = path.resolve(process.cwd(), 'server', 'brokerexecution', 'trader-workspaces');
const BROKERS = new Set(['fyers', 'indstocks', 'aliceblue', 'zerodha', 'dhan']);
function safeConfig(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw Object.assign(new Error('Approved trading budget and risk limits are required. Configure user-approved Trade Setup limits before generating a proposal.'), { httpStatus: 422, code: 'TRADE_CONFIG_REQUIRED' });
  }
  const keys = ['budget','max_loss_per_trade_inr','cash_buffer_pct','max_position_pct','max_order_inr','min_order_inr','min_reward_risk'];
  const c = {};
  for (const k of keys) {
    const n = Number(input[k]);
    if (input[k] === undefined || input[k] === null || input[k] === '' || !Number.isFinite(n) || n <= 0) {
      throw Object.assign(new Error(`Approved userConfig.${k} is required and must be greater than zero.`), { httpStatus: 422, code: 'TRADE_CONFIG_REQUIRED' });
    }
    c[k] = n;
  }
  if (c.cash_buffer_pct >= 100 || c.max_position_pct > 100 || c.min_order_inr > c.max_order_inr || c.max_loss_per_trade_inr > c.budget) {
    throw Object.assign(new Error('Trading budget/risk configuration is internally inconsistent.'), { httpStatus: 422, code: 'INVALID_CONFIG' });
  }
  c.allow_margin = false; c.allow_options = input.allow_options === true; c.allow_short = false;
  if (input.option_stop_loss_pct !== undefined && input.option_stop_loss_pct !== null && input.option_stop_loss_pct !== '') {
    c.option_stop_loss_pct = Number(input.option_stop_loss_pct);
  }
  c.product = ['MIS','CNC'].includes(String(input.product || 'MIS').toUpperCase()) ? String(input.product || 'MIS').toUpperCase() : 'MIS';
  return c;
}
export async function generateTradeSetup({ req, broker, accountType, selectedSymbol, exchange, marketAnalysisResult, userConfig, instrument, marketDataProvider, allowStaleOptionQuote = false, allowUnpricedOptionDraft = false }) {
  const scope = (await import('../scopedBrokerSessions.js')).resolveBrokerSessionScope(req, broker);
  const workspace = await createSkillWorkspace(ROOT, scope);
  const type = String(accountType || 'EQUITY').toUpperCase();
  const approvedConfig = safeConfig(userConfig);
  if (type === 'OPTION') {
    const result = await generateOptionLong({ broker, accountKey: scope.accountKey, scope, instrument, config: approvedConfig, allowStaleQuote: allowStaleOptionQuote, allowUnpricedDraft: allowUnpricedOptionDraft });
    return { setupId: workspace.id, status: result.status, tradeSetup: result,
      scope: { tenantId: scope.tenantId, userId: scope.userId, accountKey: scope.accountKey } };
  }
  if (type !== 'EQUITY') throw Object.assign(new Error('Only EQUITY or OPTION instrument types are supported'), { httpStatus: 400, code: 'INVALID_INSTRUMENT_TYPE' });
  const ex = String(exchange || 'NSE').toUpperCase();
  if (!['NSE','BSE'].includes(ex)) throw Object.assign(new Error('Equity exchange must be NSE or BSE'), { httpStatus: 400, code: 'INVALID_EXCHANGE' });
  const contract = await resolveEquityContract({ broker, instrument, selectedSymbol, exchange: ex });
  const symbol = normalizeSymbol(contract.symbol);
// AJ_INDSTOCKS_TRADESETUP_CANDLES_V1
  let bars;
  const selectedMarketDataProvider = String(marketDataProvider || broker).trim().toLowerCase();
  if (!BROKERS.has(selectedMarketDataProvider)) throw Object.assign(new Error('Select one of the supported broker market-data providers.'), { httpStatus: 400, code: 'INVALID_MARKET_DATA_PROVIDER' });
  let marketDataTimeframe = String(
    marketAnalysisResult?.timeframe ??
    marketAnalysisResult?.interval ??
    '5m'
  );

  const providerScope = (await import('../scopedBrokerSessions.js')).resolveBrokerSessionScope(req, selectedMarketDataProvider);
  const marketFeed = getFeed(selectedMarketDataProvider);
  if (!marketFeed || typeof marketFeed.getHistory !== 'function') {
    throw Object.assign(new Error(`${selectedMarketDataProvider} historical candle feed is unavailable.`), { httpStatus: 503, code: 'MARKET_DATA_FEED_UNAVAILABLE' });
  }
  // Reuse marketDataTimeframe declared above; do not redeclare it in this branch.
  const normalizedTimeframe = String(marketDataTimeframe || "5m").trim().toLowerCase();
  const supportedTimeframes = new Set([
    "1", "1m", "3", "3m", "5", "5m", "10", "10m",
    "15", "15m", "30", "30m", "60", "60m", "1h",
    "1d", "d", "day", "daily"
  ]);
  if (!supportedTimeframes.has(normalizedTimeframe)) {
    throw Object.assign(new Error(`Unsupported market-data timeframe: ${marketDataTimeframe}`), {
      httpStatus: 400,
      code: "INVALID_TIMEFRAME"
    });
  }
  marketDataTimeframe = normalizedTimeframe;
  let rawCandles;
  try {
    const scopedHistorySymbol = await resolveEquityMarketDataSymbol(selectedMarketDataProvider, symbol, ex);
    rawCandles = await marketFeed.getHistory(scopedHistorySymbol, marketDataTimeframe, providerScope);
  } catch (historyError) {
    const reason = String(historyError?.code || 'HISTORY_FAILED');
    throw Object.assign(new Error(`${selectedMarketDataProvider} historical candles could not be loaded (${reason}).`), {
      httpStatus: Number(historyError?.httpStatus) || (reason === 'SESSION_EXPIRED' ? 401 : 502),
      code: `MARKET_DATA_${reason}`
    });
  }
  if (!Array.isArray(rawCandles) || rawCandles.length < 3) {
    throw Object.assign(new Error(`${selectedMarketDataProvider} returned fewer than 3 candles.`), { httpStatus: 422, code: 'BARS_REQUIRED' });
  }
  const now = Date.now();
  bars = rawCandles.map((candle, index) => {
    const rawTime = candle?.time ?? candle?.timestamp ?? candle?.date;
    const numericTime = Number(rawTime);
    const date = typeof rawTime === 'string' && !/^\d+$/.test(rawTime)
      ? new Date(rawTime)
      : new Date(numericTime > 1e12 ? numericTime : numericTime > 0 ? numericTime * 1000 : NaN);
    const open = Number(candle?.open), high = Number(candle?.high), low = Number(candle?.low), close = Number(candle?.close);
    const volume = Number(candle?.volume ?? 0);
    if (!Number.isFinite(date.getTime()) || date.getTime() > now + 60000 ||
        ![open,high,low,close,volume].every(Number.isFinite) || [open,high,low,close].some(v => v <= 0) ||
        volume < 0 || high < Math.max(open,close,low) || low > Math.min(open,close,high)) {
      throw Object.assign(new Error(`${selectedMarketDataProvider} returned invalid, stale or inconsistent OHLCV data at candle ${index}.`), { httpStatus: 422, code: 'INVALID_MARKET_DATA' });
    }
    return { date: date.toISOString(), open, high, low, close, volume };
  }).sort((a,b) => Date.parse(a.date) - Date.parse(b.date));
  for (let i = 1; i < bars.length; i++) {
    if (Date.parse(bars[i].date) <= Date.parse(bars[i-1].date)) {
      throw Object.assign(new Error('Market-data candle timestamps are not strictly increasing.'), { httpStatus: 422, code: 'INVALID_MARKET_DATA' });
    }
  }
  if (Date.now() - Date.parse(bars[bars.length - 1].date) > 2 * 86400000) {
    throw Object.assign(new Error('Latest market-data candle is stale.'), { httpStatus: 422, code: 'STALE_MARKET_DATA' });
  }
  const result = await generateEquityLong({
    workspace,
    symbol,
    exchange: ex,
    bars,
    config: { ...approvedConfig, broker, exchange: ex, marketDataProvider: selectedMarketDataProvider }
  });

  if (result?.status === 'PENDING_APPROVAL') {
    const suggested = result.orders?.[0];
    const stopLoss = Number(result.exit?.stop ?? suggested?.plan?.stop);
    const target = Number(result.exit?.target ?? suggested?.plan?.target);
    const skillQuantity = Number(suggested?.quantity);
    const priceTickSize = Number(contract.tickSize);
    if (!suggested || !Number.isInteger(skillQuantity) || skillQuantity <= 0 || !Number.isFinite(stopLoss) || !Number.isFinite(target) ||
        !(stopLoss > 0 && target > stopLoss) || !Number.isFinite(priceTickSize) || priceTickSize <= 0) {
      throw Object.assign(new Error('The selected broker equity master or AI Skills result is missing a valid tick, quantity, stop, or target.'), { httpStatus: 422, code: 'EQUITY_SKILL_RESULT_INVALID' });
    }
    const api = await getExecutionService();
    const liveQuote = await api.getQuoteFor(broker, { symbol: contract.quoteSymbol, exchange: ex, scope, accountKey: scope.accountKey });
    const livePrice = Number(liveQuote?.price);
    const quoteAt = Date.parse(String(liveQuote?.timestamp ?? ''));
    if (!Number.isFinite(livePrice) || livePrice <= 0 || !Number.isFinite(quoteAt) || Date.now() - quoteAt < -30_000 || Date.now() - quoteAt > Number(liveQuote?.maxAgeMs ?? 15_000)) {
      throw Object.assign(new Error(`The selected ${broker} execution account did not return a fresh equity quote for this exact contract.`), { httpStatus: 422, code: 'EQUITY_QUOTE_STALE_OR_INVALID' });
    }
    if (!(stopLoss < livePrice && target > livePrice)) {
      throw Object.assign(new Error('The selected broker price has moved outside the AI Skills stop/target range. Generate a fresh setup.'), { httpStatus: 409, code: 'EQUITY_PRICE_OUTSIDE_PLAN' });
    }
    const sizing = sizeEquityRiskForLevels({ price: livePrice, stopLoss, target, tickSize: priceTickSize,
      maxQuantity: skillQuantity, config: approvedConfig });
    const quantity = sizing.quantity, notional = sizing.notional, risk = sizing.risk;
    const order = { symbol, brokerSymbol: contract.brokerSymbol, instrumentId: contract.instrumentId, exchange: ex,
      product: approvedConfig.product, side: 'BUY', orderType: 'LIMIT', quantity, limitPrice: livePrice, validity: 'DAY' };
    result.status = 'PENDING_APPROVAL';
    result.symbol = symbol;
    result.exchange = ex;
    result.contract = contract;
    Object.assign(result, sizing);
    result.entry = livePrice;
    result.quote = { price: livePrice, timestamp: new Date(quoteAt).toISOString(), source: liveQuote.source ?? 'BROKER_QUOTES_API' };
    result.quantity = quantity;
    result.notional = notional;
    result.risk = risk;
    result.orders = [order];
  }

  return {
    setupId: workspace.id,
    status: result.status,
    tradeSetup: { ...result, broker, symbol, exchange: ex, marketDataProvider: selectedMarketDataProvider, marketDataTimeframe, userConfig: approvedConfig },
    scope: { tenantId: scope.tenantId, userId: scope.userId, accountKey: scope.accountKey }
  };
}


