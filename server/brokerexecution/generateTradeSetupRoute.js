// FIX5.4 — single proposal-generation route. Queue writes are scoped and atomic.
import express from 'express';
import crypto from 'node:crypto';
import { generateTradeSetup } from './skills/skillOrchestrator.js';
import { createProposalQueueStore } from './proposalQueueStore.js';
import { resolveBrokerSessionScope } from './scopedBrokerSessions.js';
import { resolveOptionContract } from './optionContractResolver.js';
import { sizeOptionRiskForLevels } from './skills/strategies/optionLongStrategy.js';
import { getExecutionService } from './service.js';

const router = express.Router();
const queue = createProposalQueueStore();
const BROKERS = new Set(['fyers', 'indstocks', 'aliceblue', 'zerodha', 'dhan']);
const INDICATORS = new Set(['AJIndicator', 'AJSpotMentor', 'AJSpotSniper']);
const MAX_SIGNAL_AGE_MS = 120_000;
const num = (v) => Number.isFinite(Number(v)) ? Number(v) : null;

function validateIndicatorSignal(raw) {
  if (!raw || typeof raw !== 'object') throw Object.assign(new Error('A chart-published indicator signal is required.'), { code: 'INDICATOR_SIGNAL_REQUIRED', httpStatus: 422 });
  const indicator = String(raw.indicator || '');
  const direction = String(raw.direction || '').toUpperCase();
  const symbol = String(raw.symbol || '').trim().toUpperCase();
  const exchange = String(raw.exchange || '').trim().toUpperCase();
  const timestamp = Date.parse(raw.timestamp);
  const entry = num(raw.entry), stopLoss = num(raw.stopLoss), target = num(raw.target);
  if (!INDICATORS.has(indicator) || direction !== 'BUY' || !symbol || !['NSE', 'NFO', 'BSE', 'BFO', 'MCX'].includes(exchange) ||
    !Number.isFinite(timestamp) || Date.now() - timestamp < -30_000 || Date.now() - timestamp > MAX_SIGNAL_AGE_MS ||
    ![entry, stopLoss, target].every(v => v !== null && v > 0) || stopLoss >= entry || target <= entry) {
    throw Object.assign(new Error('Indicator signal is invalid, stale, or has incomplete BUY risk levels.'), { code: 'INDICATOR_SIGNAL_INVALID_OR_STALE', httpStatus: 422 });
  }
  const optionType = String(raw.optionType || '').toUpperCase();
  const underlying = String(raw.underlying || '').trim().toUpperCase();
  if (exchange === 'NFO' || exchange === 'BFO') {
    if (!['CE', 'PE'].includes(optionType) || !underlying || !raw.expiry || num(raw.strike) === null || !raw.instrumentId) {
      throw Object.assign(new Error('Option signal must include CE/PE, underlying, expiry, strike and broker instrument ID.'), { code: 'OPTION_CONTRACT_IDENTITY_REQUIRED', httpStatus: 422 });
    }
  }
  return {
    indicator, direction, symbol, exchange, timestamp: new Date(timestamp).toISOString(), entry, stopLoss, target,
    underlying: underlying || null, optionType: optionType || null, expiry: raw.expiry || null, strike: num(raw.strike), instrumentId: raw.instrumentId || null,
    lotSize: num(raw.lotSize), tickSize: num(raw.tickSize), signalId: String(raw.signalId || `${indicator}:${symbol}:${timestamp}`)
  };
}

router.post('/', async (req, res) => {
  const requestId = crypto.randomUUID();
  try {
    const broker = String(req.body?.broker || '').toLowerCase();
    if (!BROKERS.has(broker)) return res.status(400).json({ success: false, requestId, code: 'BROKER_REQUIRED', error: 'Select an assigned broker.' });
    const scope = resolveBrokerSessionScope(req, broker);
    const source = String(req.body?.source || 'AI_SKILLS').toUpperCase();
    if (!['AI_SKILLS', 'AJ_INDICATOR'].includes(source)) return res.status(400).json({ success: false, requestId, code: 'INVALID_PROPOSAL_SOURCE' });
    // FIX5.4: Pause holds execution only; proposal generation and review remain available.
    if (queue.count(scope, broker) >= 2) return res.status(409).json({ success: false, requestId, code: 'PROPOSAL_QUEUE_FULL', error: 'Two active proposals already exist for this account and broker.' });

    let payload;
    if (source === 'AJ_INDICATOR') {
      let signal = validateIndicatorSignal(req.body?.indicatorSignal);
      const instrumentType = ['NFO', 'BFO'].includes(signal.exchange) ? 'OPTION' : 'EQUITY';
      if (instrumentType === 'OPTION') {
        const contract = await resolveOptionContract({ broker, underlying: signal.underlying, expiry: signal.expiry, strike: signal.strike, optionType: signal.optionType, exchange: signal.exchange });
        if (String(signal.instrumentId) !== contract.instrumentId) throw Object.assign(new Error('Chart signal instrument ID does not match the selected broker instrument master.'), { code: 'OPTION_CONTRACT_ID_MISMATCH', httpStatus: 422 });
        const api = await getExecutionService();
        const queueDraft = req.body?.queueDraft === true;
        let quote = null, quoteMessage = null;
        try {
          quote = await api.getQuoteFor(broker, { symbol: contract.quoteSymbol, exchange: contract.exchange, scope, accountKey: scope.accountKey, allowStale: queueDraft });
          const quoteAt = Date.parse(String(quote.timestamp || ''));
          const maxQuoteAgeMs = queueDraft ? 15 * 60_000 : Number(quote.maxAgeMs || 60_000);
          if (!Number.isFinite(quoteAt) || Date.now() - quoteAt < -30_000 || Date.now() - quoteAt > maxQuoteAgeMs) {
            quoteMessage = !Number.isFinite(quoteAt) ? 'The broker returned no usable timestamp for this option quote.' : `The option quote is ${Math.max(0, Math.round((Date.now() - quoteAt) / 1000))} seconds old; limit is ${Math.round(maxQuoteAgeMs / 1000)} seconds.`;
            quote = null;
          }
        } catch (error) {
          if (!queueDraft) throw error;
          quoteMessage = String(error?.message || 'The broker could not return an option quote.');
        }
        if (!quote && !queueDraft) throw Object.assign(new Error(quoteMessage || 'The selected broker did not return a fresh option quote.'), { code: 'OPTION_QUOTE_STALE_OR_INVALID', httpStatus: 422 });
        const userConfig = req.body?.userConfig || {};
        const sizing = sizeOptionRiskForLevels({ entry: signal.entry, stopLoss: signal.stopLoss, target: signal.target, contract, config: userConfig });
        signal = { ...signal, symbol: contract.symbol, lotSize: contract.lotSize, tickSize: contract.tickSize };
        const order = { symbol: contract.symbol, brokerSymbol: contract.brokerSymbol, instrumentId: contract.instrumentId, exchange: contract.exchange, product: userConfig.product || 'MIS', side: 'BUY', orderType: 'LIMIT', quantity: sizing.quantity, limitPrice: signal.entry, validity: 'DAY' };
        payload = { source, symbol: contract.symbol, exchange: contract.exchange, instrumentType, signal, contract, quote: quote ? { price: quote.price, timestamp: quote.timestamp, source: quote.source } : null, requiresFreshQuote: !quote, quoteStatus: quote ? 'PRICED' : 'NEEDS_FRESH_QUOTE', quoteMessage: quote ? null : quoteMessage, ...sizing, orders: [order], userConfig };
      } else {
        payload = {
          source, symbol: signal.symbol, exchange: signal.exchange, instrumentType, signal,
          entry: signal.entry, stopLoss: signal.stopLoss, target: signal.target, userConfig: req.body?.userConfig || null
        };
      }
    } else {
      const result = await generateTradeSetup({
        req, broker, accountType: req.body?.instrumentType || req.body?.accountType || 'EQUITY',
        selectedSymbol: req.body?.selectedSymbol, exchange: req.body?.exchange,
        marketAnalysisResult: req.body?.marketAnalysisResult, userConfig: req.body?.userConfig,
        instrument: req.body?.instrument, marketDataProvider: req.body?.marketDataProvider,
        allowStaleOptionQuote: req.body?.queueDraft === true,
        allowUnpricedOptionDraft: req.body?.queueDraft === true
      });
      if (result?.status === 'WAITING') return res.status(200).json({ success: true, requestId, status: 'WAITING', tradeSetup: result, approval: { status: 'NOT_READY', orderSubmitted: false } });
      if (result?.status !== 'PENDING_APPROVAL' || !result.tradeSetup) return res.status(422).json({ success: false, requestId, code: 'PROPOSAL_NOT_APPROVAL_READY', error: 'Only validated proposals can be queued.', orderSubmitted: false });
      payload = { ...result.tradeSetup, setupId: result.setupId, source, userConfig: req.body?.userConfig || null };
    }
    const record = queue.add(scope, broker, source, payload);
    return res.status(201).json({ success: true, requestId, setupId: record.id, status: record.status, tradeSetup: record.proposal, approval: { status: 'PENDING', orderSubmitted: false } });
  } catch (error) {
    const status = Number(error?.httpStatus) || (error?.code === 'QUEUE_FULL' ? 409 : error?.code === 'SKILL_FAILED' ? 422 : 500);
    console.error('[FIX5.4 TRADE SETUP]', { requestId, code: error?.code || 'UNEXPECTED', message: String(error?.message || 'error').slice(0, 500) });
    return res.status(status).json({ success: false, requestId, code: error?.code || 'TRADE_SETUP_FAILED', error: error?.message || 'Failed to generate trade setup', orderSubmitted: false });
  }
});

export default router;
