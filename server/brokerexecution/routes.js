import express from "express";
import crypto from "node:crypto";
import { getExecutionService, ExecutionServiceError } from "./service.js";
import { OrderValidationError, validateOrderIntent } from "./validation.js";
import { createProposalQueueStore } from "./proposalQueueStore.js";
import { createExecutionGateStore } from "./executionGateStore.js";
import { getExchangeSessionStatus, assertExchangeSessionOpen } from "./marketSession.js";
import { getTokenStatus as getFyersTokenStatus } from "../fyers/token.js";
import { getTokenStatus as getIndstocksTokenStatus } from "../indstocks/token.js";
import { getTokenStatus as getDhanTokenStatus } from "../dhan/token.js";
import { sizeLongOption } from "./skills/strategies/optionLongStrategy.js";
import authRoutes from "../uiauth/authRoutes.js";

const SUPPORTED_EXECUTION_BROKERS = new Set(["fyers", "indstocks", "aliceblue", "zerodha", "dhan"]);

function resolveExecutionScope(req) {
  const broker = String(req.query?.broker ?? req.body?.broker ?? (req.path === "/status" ? "" : "fyers")).trim().toLowerCase();
  return authRoutes.resolveExecutionScope({
    userId: req.ajUser?.id ?? req.ajUser?.sub,
    requestedTenant: req.query?.tenantId ?? req.body?.tenantId,
    broker,
  });
}

function scopeMiddleware(req, res, next) {
  try {
    req.executionScope = resolveExecutionScope(req);
    next();
  } catch (error) {
    const status = Number(error?.httpStatus ?? 500);
    res.status(status).json({ success: false, code: error?.code ?? "EXECUTION_SCOPE_RESOLUTION_FAILED", message: status >= 500 ? "Unable to resolve execution access." : error.message });
  }
}
function requireFeatureForMode(req, mode) {
  const scope = req.executionScope;
  if (scope.platformAdmin) return;
  const allowed = mode === "trade"
    ? scope.features.some((feature) => ["strategies", "terminal"].includes(feature))
    : scope.features.some((feature) => ["positions", "terminal", "strategies"].includes(feature));
  if (!allowed) throw Object.assign(new Error(mode === "trade" ? "Strategy/terminal execution permission is required." : "Positions/terminal permission is required."), { code: "FEATURE_ACCESS_DENIED", httpStatus: 403 });
}

function hasAuthenticatedPrincipal(req) {
  return Boolean(
    req.ajUser?.id ||
    req.ajUser?.sub ||
    req.user?.id ||
    req.user?.sub ||
    req.auth?.sub ||
    req.session?.user?.id ||
    req.session?.userId,
  );
}

function requireExecutionApiEnabled(_req, _res, next) {
  // AJ auth and the trusted execution scope are resolved before this router.
  // Every mutation is separately authorized and validated by its route handler.
  return next();
}

function requireUserIdentity(req, res, next) {
  // Do not provide a loopback bypass. This backend may be published through a
  // reverse proxy or tunnel, where a public request can arrive from loopback.
  if (!hasAuthenticatedPrincipal(req)) {
    return res.status(401).json({
      success: false,
      code: "AUTHENTICATION_REQUIRED",
      message: "Execution endpoints require an authenticated application user.",
    });
  }
  return next();
}

function handleError(res, error) {
  const status = Number(error?.httpStatus ?? 500);
  const code = String(error?.code ?? "EXECUTION_API_ERROR");
  const safeMessage = error instanceof OrderValidationError || error instanceof ExecutionServiceError || error?.name === "BrokerAdapterError"
    ? error.message
    : status >= 500
      ? "The broker operation failed. Check server diagnostics and sync status."
      : String(error?.message ?? "Request failed.");
  return res.status(status).json({ success: false, code, message: safeMessage });
}

export function createExecutionRouter({ service = null } = {}) {
  const router = express.Router();
  const resolveService = async () => service ?? await getExecutionService();
  const proposalStore = createProposalQueueStore();
  const gateStore = createExecutionGateStore();
  const readGate = (scope, broker, mode, accountKey = "primary") => gateStore.read(scope, broker, mode, accountKey);
  const requireGate = (scope, broker, mode, accountKey = "primary") => {
    if (!readGate(scope, broker, mode, accountKey)) {
      throw Object.assign(new Error(`${mode === "quick" ? "Quick Trade" : "Paper Trade"} is OFF for this broker account.`), { code: "EXECUTION_GATE_DISABLED", httpStatus: 423 });
    }
  };

  router.use(requireExecutionApiEnabled, requireUserIdentity, scopeMiddleware);

  // AJ FIX5.3: queue and pause controls are scoped to authenticated principal,
  // selected broker and account key. Pause does not mutate accepted orders.
  function proposalContext(req) {
    const broker = String(req.query?.broker ?? req.body?.broker ?? '').trim().toLowerCase();
    if (!SUPPORTED_EXECUTION_BROKERS.has(broker)) throw Object.assign(new Error('Select a supported broker.'), { code: 'BROKER_NOT_SUPPORTED', httpStatus: 400 });
    const accountKey = String(req.query?.accountKey ?? req.body?.accountKey ?? 'primary').trim();
    return { broker, scope: { tenantId: req.executionScope.tenantId, userId: req.executionScope.userId, accountKey } };
  }
  router.get('/proposals', (req, res) => {
    try {
      requireFeatureForMode(req, 'read'); const { broker, scope } = proposalContext(req);
      return res.json({ success: true, broker, accountKey: scope.accountKey, paused: proposalStore.paused(scope, broker), activeCount: proposalStore.count(scope, broker), proposals: proposalStore.list(scope, broker) });
    } catch (error) { return handleError(res, error); }
  });
  router.patch('/proposals/pause', (req, res) => {
    try {
      requireFeatureForMode(req, 'trade'); const { broker, scope } = proposalContext(req);
      const paused = proposalStore.setPaused(scope, broker, req.body?.paused);
      return res.json({ success: true, broker, paused, ordersCancelled: false, positionsClosed: false });
    } catch (error) { return handleError(res, error); }
  });
  router.post('/proposals/:id/cancel', (req, res) => {
    try {
      requireFeatureForMode(req, 'trade'); const { broker, scope } = proposalContext(req);
      const p = proposalStore.get(scope, broker, req.params.id);
      if (!p || !['PENDING_APPROVAL', 'APPROVED'].includes(p.status)) throw Object.assign(new Error('Only queued unexecuted proposals can be cancelled.'), { code: 'PROPOSAL_NOT_CANCELLABLE', httpStatus: 409 });
      const result = proposalStore.transition(scope, broker, p.id, p.status, 'CANCELLED');
      return res.json({ success: true, proposal: result, ordersCancelled: false });
    } catch (error) { return handleError(res, error); }
  });
  router.post('/proposals/:id/reject', (req, res) => {
    try {
      requireFeatureForMode(req, 'trade'); const { broker, scope } = proposalContext(req);
      const p = proposalStore.get(scope, broker, req.params.id);
      if (!p || p.status !== 'PENDING_APPROVAL') throw Object.assign(new Error('Only a pending proposal can be rejected.'), { code: 'PROPOSAL_NOT_REJECTABLE', httpStatus: 409 });
      const result = proposalStore.transition(scope, broker, p.id, 'PENDING_APPROVAL', 'REJECTED', { rejectedAt: new Date().toISOString() });
      return res.json({ success: true, proposal: result, orderSubmitted: false });
    } catch (error) { return handleError(res, error); }
  });
  router.post('/proposals/:id/approve', async (req, res) => {
    try {
      requireFeatureForMode(req, 'trade'); const { broker, scope } = proposalContext(req);
      const p = proposalStore.get(scope, broker, req.params.id);
      if (!p) throw Object.assign(new Error('Proposal not found.'), { code: 'PROPOSAL_NOT_FOUND', httpStatus: 404 });
      if (!['AI_SKILLS', 'AJ_INDICATOR'].includes(p.source)) throw Object.assign(new Error('This proposal source cannot be approved.'), { code: 'SIGNAL_NOT_VERIFIED', httpStatus: 422 });
      const proposal = p.proposal;
      let suggestedOrder = proposal.orders?.[0] ?? {};
      let approvalOptionQuote = null;
      if (proposal.instrumentType === 'OPTION' && proposal.requiresFreshQuote === true && !suggestedOrder.symbol) {
        const contract = proposal.contract || {};
        if (!contract.symbol || !contract.instrumentId || !contract.quoteSymbol) throw Object.assign(new Error('The queued draft has no verified broker option identity.'), { code: 'OPTION_CONTRACT_IDENTITY_REQUIRED', httpStatus: 422 });
        const api = await resolveService();
        const quote = await api.getQuoteFor(broker, { symbol: contract.quoteSymbol, exchange: contract.exchange, scope, accountKey: scope.accountKey });
        approvalOptionQuote = quote;
        const quoteAt = Date.parse(String(quote.timestamp || ''));
        const maxAgeMs = Number(quote.maxAgeMs || 60_000);
        if (!Number.isFinite(quoteAt) || Date.now() - quoteAt < -30_000 || Date.now() - quoteAt > maxAgeMs)
          throw Object.assign(new Error(!Number.isFinite(quoteAt) ? 'The broker returned no usable timestamp for this option.' : `The option quote is ${Math.max(0, Math.round((Date.now() - quoteAt) / 1000))} seconds old; limit is ${Math.round(maxAgeMs / 1000)} seconds. The draft is still saved; retry approval when a fresh quote is available.`), { code: 'OPTION_QUOTE_STALE_OR_INVALID', httpStatus: 422 });
        const sizing = sizeLongOption({ premium: quote.price, contract, config: proposal.userConfig || {} });
        suggestedOrder = { symbol: contract.symbol, brokerSymbol: contract.brokerSymbol, instrumentId: contract.instrumentId, exchange: contract.exchange, product: proposal.userConfig?.product || 'MIS', side: 'BUY', orderType: 'LIMIT', quantity: sizing.quantity, limitPrice: sizing.entry, validity: 'DAY' };
        proposal.orders = [suggestedOrder];
        proposal.quote = { price: sizing.entry, timestamp: quote.timestamp, source: quote.source || 'BROKER_QUOTES_API', maxAgeMs };
        proposal.requiresFreshQuote = false;
        proposal.quoteStatus = 'PRICED';
        proposal.entry = sizing.entry; proposal.stopLoss = sizing.stopLoss; proposal.target = sizing.target;
        proposal.quantity = sizing.quantity; proposal.notional = sizing.notional; proposal.risk = sizing.risk;
      }
      const order = validateOrderIntent({ ...suggestedOrder, ...req.body?.order, clientRequestId: `AJPROPOSAL-${p.id}` });
      if (order.side !== 'BUY' || order.symbol.toUpperCase() !== String(proposal.symbol).toUpperCase() || order.exchange !== proposal.exchange)
        throw Object.assign(new Error('BUY-only order must match the generated symbol and exchange.'), { code: 'PROPOSAL_ORDER_MISMATCH', httpStatus: 422 });
      if (order.orderType !== 'LIMIT') throw Object.assign(new Error('Proposal execution requires an explicit LIMIT price.'), { code: 'LIMIT_REQUIRED', httpStatus: 422 });
      const stopLoss = Number(req.body?.stopLoss ?? proposal.stopLoss), target = Number(req.body?.target ?? proposal.target);
      if (!Number.isFinite(stopLoss) || stopLoss <= 0 || stopLoss >= order.limitPrice || !Number.isFinite(target) || target <= order.limitPrice)
        throw Object.assign(new Error('For BUY, stop loss must be below entry and target above entry.'), { code: 'INVALID_RISK_LEVELS', httpStatus: 422 });
      if (proposal.instrumentType === 'OPTION') {
        const contract = proposal.contract || {};
        const lotSize = Number(contract.lotSize), tickSize = Number(contract.tickSize);
        if (!Number.isInteger(lotSize) || lotSize <= 0 || !Number.isFinite(tickSize) || tickSize <= 0 ||
          order.quantity % lotSize !== 0 || order.instrumentId !== String(contract.instrumentId) ||
          order.brokerSymbol !== String(contract.brokerSymbol) || order.exchange !== String(contract.exchange))
          throw Object.assign(new Error('The order must retain this broker contract identity and use a whole number of validated lots.'), { code: 'OPTION_ORDER_CONTRACT_MISMATCH', httpStatus: 422 });
        const tickAligned = (v) => Math.abs(Number(v) / tickSize - Math.round(Number(v) / tickSize)) < 1e-6;
        if (!tickAligned(order.limitPrice) || !tickAligned(stopLoss) || !tickAligned(target))
          throw Object.assign(new Error('Option entry, stop-loss and target must match the selected contract tick size.'), { code: 'OPTION_PRICE_TICK_MISMATCH', httpStatus: 422 });
        const api = await resolveService();
        const quote = approvalOptionQuote || await api.getQuoteFor(broker, { symbol: contract.quoteSymbol, exchange: contract.exchange, scope, accountKey: scope.accountKey });
        const quoteAt = Date.parse(String(quote.timestamp || ''));
        if (!Number.isFinite(quoteAt) || Date.now() - quoteAt < -30_000 || Date.now() - quoteAt > Number(quote.maxAgeMs || 60_000))
          throw Object.assign(new Error('The selected broker option quote is stale. Generate a fresh proposal before approval.'), { code: 'OPTION_QUOTE_STALE', httpStatus: 422 });
        const currentPrice = Number(quote.price);
        if (!Number.isFinite(currentPrice) || currentPrice <= 0 || !tickAligned(currentPrice))
          throw Object.assign(new Error('The fresh option quote is invalid or does not match the contract tick size.'), { code: 'OPTION_QUOTE_INVALID', httpStatus: 422 });
        const allowedDrift = Math.max(tickSize * 2, currentPrice * 0.01);
        if (Math.abs(Number(order.limitPrice) - currentPrice) > allowedDrift)
          throw Object.assign(new Error('The option premium has moved from this proposal. Generate a fresh proposal before approval.'), { code: 'OPTION_PRICE_MOVED', httpStatus: 409 });
        // Approval refreshes the LIMIT entry to the verified quote. Later risk
        // checks below run against this execution price before the proposal can be
        // approved, avoiding a newly approved order that can never cross its stale limit.
        order.limitPrice = currentPrice;
      } else if (proposal.instrumentType === 'EQUITY') {
        const contract = proposal.contract || {};
        if (contract.broker !== broker || contract.exchange !== order.exchange || contract.symbol !== order.symbol ||
          contract.brokerSymbol !== order.brokerSymbol || (contract.instrumentId && contract.instrumentId !== order.instrumentId))
          throw Object.assign(new Error('The equity order must retain the exact selected broker master identity.'), { code: 'EQUITY_ORDER_CONTRACT_MISMATCH', httpStatus: 422 });
        const api = await resolveService();
        const quote = await api.getQuoteFor(broker, { symbol: contract.quoteSymbol, exchange: contract.exchange, scope, accountKey: scope.accountKey });
        const quoteAt = Date.parse(String(quote.timestamp || ''));
        if (!Number.isFinite(quoteAt) || Date.now() - quoteAt < -30_000 || Date.now() - quoteAt > Number(quote.maxAgeMs || 15_000))
          throw Object.assign(new Error('The selected broker equity quote is stale. Generate a fresh proposal before approval.'), { code: 'EQUITY_QUOTE_STALE', httpStatus: 422 });
        if (!(Number(quote.price) > stopLoss && Number(quote.price) < target) ||
          (target - Number(quote.price)) / (Number(quote.price) - stopLoss) < Number((proposal.userConfig || {}).min_reward_risk))
          throw Object.assign(new Error('The fresh equity quote no longer fits the approved stop, target and reward/risk limits.'), { code: 'EQUITY_PRICE_OUTSIDE_PLAN', httpStatus: 409 });
        const allowedDrift = Math.max(Number(proposal.priceTickSize || contract.tickSize || 0) * 2, Number(quote.price) * 0.01);
        if (Math.abs(Number(order.limitPrice) - Number(quote.price)) > allowedDrift)
          throw Object.assign(new Error('The equity price has moved from this proposal. Generate a fresh setup before approval.'), { code: 'EQUITY_PRICE_MOVED', httpStatus: 409 });
        const currentPrice = Number(quote.price), tickSize = Number(proposal.priceTickSize || contract.tickSize);
        if (!Number.isFinite(currentPrice) || currentPrice <= 0 || !Number.isFinite(tickSize) || tickSize <= 0 || Math.abs(currentPrice / tickSize - Math.round(currentPrice / tickSize)) >= 1e-6)
          throw Object.assign(new Error('The fresh equity quote is invalid or does not match the contract tick size.'), { code: 'EQUITY_QUOTE_INVALID', httpStatus: 422 });
        order.limitPrice = currentPrice;
      }
      if (!(Number.isFinite(order.limitPrice) && stopLoss < order.limitPrice && order.limitPrice < target))
        throw Object.assign(new Error('The refreshed entry price no longer sits between the approved stop-loss and target. Generate a new proposal.'), { code: 'PRICE_OUTSIDE_APPROVED_LEVELS', httpStatus: 409 });
      const risk = order.quantity * (order.limitPrice - stopLoss), notional = order.quantity * order.limitPrice;
      const c = proposal.userConfig || {};
      if (!(Number(c.max_loss_per_trade_inr) > 0 && risk <= Number(c.max_loss_per_trade_inr) && Number(c.max_order_inr) > 0 && notional <= Number(c.max_order_inr) && notional <= Number(c.budget) * (1 - Number(c.cash_buffer_pct) / 100) * Number(c.max_position_pct) / 100))
        throw Object.assign(new Error('Order exceeds configured risk, notional, or capital limits.'), { code: 'RISK_LIMIT_EXCEEDED', httpStatus: 422 });
      if ((target - order.limitPrice) / (order.limitPrice - stopLoss) < Number(c.min_reward_risk))
        throw Object.assign(new Error('Reward/risk ratio is below configured minimum.'), { code: 'REWARD_RISK_TOO_LOW', httpStatus: 422 });
      if (req.body?.confirmApproval !== true) throw Object.assign(new Error('Explicit proposal approval required.'), { code: 'APPROVAL_REQUIRED', httpStatus: 400 });
      const result = proposalStore.transition(scope, broker, p.id, 'PENDING_APPROVAL', 'APPROVED', { order, stopLoss, target, risk, notional, approvedAt: new Date().toISOString() });
      return res.json({ success: true, proposal: result, orderSubmitted: false });
    } catch (error) { return handleError(res, error); }
  });
  router.post('/proposals/:id/execute', async (req, res) => {
    try {
      requireFeatureForMode(req, 'trade'); const { broker, scope } = proposalContext(req);
      const mode = String(req.body?.mode || '').toLowerCase();
      if (!['quick', 'paper'].includes(mode)) throw Object.assign(new Error('Select quick or paper mode.'), { code: 'MODE_REQUIRED', httpStatus: 400 });
      requireGate(scope, broker, mode, scope.accountKey);
      if (proposalStore.paused(scope, broker)) throw Object.assign(new Error('Auto Trade is paused; queued proposals are preserved.'), { code: 'AUTO_TRADE_PAUSED', httpStatus: 423 });
      if (req.body?.confirmExecution !== true) throw Object.assign(new Error('Explicit execution confirmation required.'), { code: 'EXECUTION_CONFIRMATION_REQUIRED', httpStatus: 400 });
      const p = proposalStore.get(scope, broker, req.params.id);
      if (!p || p.status !== 'APPROVED' || !p.execution?.order) throw Object.assign(new Error('Only approved proposals can execute.'), { code: 'PROPOSAL_NOT_APPROVED', httpStatus: 409 });
      const order = { ...p.execution.order, clientRequestId: `${mode === "quick" ? "AJQT" : "AJPT"}-PROPOSAL-${p.id}`, confirmLiveOrder: mode === 'quick' };
      assertExchangeSessionOpen(order?.exchange);
      // Claim before I/O; never automatically retry an unknown live outcome.
      proposalStore.transition(scope, broker, p.id, 'APPROVED', 'EXECUTING');
      try {
        const api = await resolveService();
        const result = mode === 'paper'
          ? await api.createPaperOrder({ broker, order, scope, accountKey: scope.accountKey })
          : await api.submitLiveOrder({ broker, order, scope, accountKey: scope.accountKey, idempotencyKey: order.clientRequestId, liveGateEnabled: true });
        const updated = proposalStore.transition(scope, broker, p.id, 'EXECUTING', 'EXECUTED', { ...p.execution, mode, result });
        return res.status(201).json({ success: true, proposal: updated, result });
      } catch (error) {
        proposalStore.transition(scope, broker, p.id, 'EXECUTING', 'EXECUTION_UNKNOWN', { ...p.execution, mode, errorCode: error?.code || 'EXECUTION_ERROR' });
        throw error;
      }
    } catch (error) { return handleError(res, error); }
  });
  router.post('/proposals/execute-approved', async (req, res) => {
    try {
      requireFeatureForMode(req, 'trade');
      const { broker, scope } = proposalContext(req);
      const mode = String(req.body?.mode || '').toLowerCase();
      if (!['quick', 'paper'].includes(mode)) throw Object.assign(new Error('Select quick or paper mode.'), { code: 'MODE_REQUIRED', httpStatus: 400 });
      requireGate(scope, broker, mode, scope.accountKey);
      if (req.body?.confirmExecution !== true) throw Object.assign(new Error('Explicit confirmation is required to process the approved queue.'), { code: 'EXECUTION_CONFIRMATION_REQUIRED', httpStatus: 400 });
      if (proposalStore.paused(scope, broker)) throw Object.assign(new Error('Auto Trade is paused; approved proposals remain queued.'), { code: 'AUTO_TRADE_PAUSED', httpStatus: 423 });
      const api = await resolveService();
      const approved = proposalStore.list(scope, broker).filter((p) => p.status === 'APPROVED');
      const results = [];
      for (const p of approved) {
        if (proposalStore.paused(scope, broker)) { results.push({ proposalId: p.id, status: 'HELD', code: 'AUTO_TRADE_PAUSED' }); continue; }
        const order = { ...p.execution?.order, clientRequestId: `${mode === "quick" ? "AJQT" : "AJPT"}-PROPOSAL-${p.id}`, confirmLiveOrder: mode === 'quick' };
        if (!order.symbol || !Number.isInteger(Number(order.quantity))) { results.push({ proposalId: p.id, status: 'REJECTED', code: 'APPROVED_ORDER_INVALID' }); continue; }
        try {
          assertExchangeSessionOpen(order?.exchange);
          proposalStore.transition(scope, broker, p.id, 'APPROVED', 'EXECUTING');
          const result = mode === 'paper'
            ? await api.createPaperOrder({ broker, order, scope, accountKey: scope.accountKey })
            : await api.submitLiveOrder({ broker, order, scope, accountKey: scope.accountKey, idempotencyKey: order.clientRequestId, liveGateEnabled: true });
          proposalStore.transition(scope, broker, p.id, 'EXECUTING', 'EXECUTED', { ...p.execution, mode, result });
          results.push({ proposalId: p.id, status: 'EXECUTED', result });
        } catch (error) {
          const latest = proposalStore.get(scope, broker, p.id);
          if (latest?.status === 'EXECUTING') {
            proposalStore.transition(scope, broker, p.id, 'EXECUTING', 'EXECUTION_UNKNOWN', { ...p.execution, mode, errorCode: error?.code || 'EXECUTION_ERROR' });
            results.push({ proposalId: p.id, status: 'EXECUTION_UNKNOWN', code: error?.code || 'EXECUTION_ERROR', message: error?.message || 'Execution outcome requires reconciliation.' });
          } else {
            results.push({ proposalId: p.id, status: 'REJECTED', code: error?.code || 'EXECUTION_ERROR', message: error?.message || 'The order was not sent.' });
          }
        }
      }
      return res.json({ success: true, broker, accountKey: scope.accountKey, mode, results, orderSubmitted: results.some((r) => r.status === 'EXECUTED') });
    } catch (error) { return handleError(res, error); }
  });

  // Pure AJ market-calendar endpoint. It never reads/writes a broker mode or contacts a broker.
  router.get("/market-session", (req, res) => {
    try {
      const exchange = String(req.query?.exchange || "NSE").toUpperCase();
      return res.json({ success: true, marketSession: getExchangeSessionStatus(exchange), checkedAt: new Date().toISOString() });
    } catch (error) { return handleError(res, error); }
  });

  router.get("/status", (req, res) => {
    try {
      const broker = String(req.query?.broker || "fyers").trim().toLowerCase();
      const accountKey = String(req.query?.accountKey || "primary");
      const modes = gateStore.readPair(req.executionScope, broker, accountKey);
      return res.json({ success: true, ...modes, marketSession: getExchangeSessionStatus(req.query?.exchange || "NSE"), mode: "SCOPED_PERSISTED_TRADE_MODE" });
    } catch (error) { return handleError(res, error); }
  });
  // convert uncertain submission status to REJECTED
  // so users can cancel/modify orders that were submitted with uncertain status
  router.patch("/orders/:orderId/status", async (req, res) => {
    try {
      requireFeatureForMode(req, "trade");
      const orderId = String(req.params.orderId);
      const broker = String(req.body?.broker ?? "fyers").trim().toLowerCase();
      if (!SUPPORTED_EXECUTION_BROKERS.has(broker)) return res.status(400).json({ success: false, code: "BROKER_NOT_SUPPORTED", message: "A supported broker name is required." });
      const scope = req.executionScope;
      const accountKey = String(req.body?.accountKey ?? "primary");
      requireGate(req.executionScope, broker, "trade", accountKey);
      const service = await resolveService();
      // Read the current order using service.readOrder
      const order = service.readOrder.get(broker, accountKey, orderId);
      if (!order) return res.status(404).json({ success: false, code: "ORDER_NOT_FOUND", message: "Order not found in this scope." });
      // Only allow conversion from SUBMISSION_UNKNOWN to REJECTED
      if (String(order.status).toUpperCase() !== "SUBMISSION_UNKNOWN") {
        return res.status(400).json({ success: false, code: "INVALID_STATUS_TRANSITION", message: `Order status is "${order.status}", not SUBMISSION_UNKNOWN. Only SUBMISSION_UNKNOWN orders can be converted to REJECTED.` });
      }
      const now = new Date().toISOString();
      // Update status to REJECTED - use the same pattern as recordLiveSubmissionError in store.js
      const statusMessage = "Submission result uncertain; reconcile broker order book before retrying.";
      service.db.prepare(`UPDATE execution_orders SET status=?, status_message=?, raw_json=?, updated_at=? WHERE broker=? AND account_key=? AND record_key=?`)
        .run("REJECTED", statusMessage, JSON.stringify({ code: "BROKER_SUBMISSION_UNCERTAIN", message: "Converted from SUBMISSION_UNKNOWN to REJECTED" }), now, broker, accountKey, orderId);
      // Log the status change
      service.insertEvent.run(randomUUID(), broker, accountKey, orderId, order.broker_order_id, "LIVE_SUBMISSION_CONVERTED", String(order.status), "REJECTED", "BROKER_API", now, JSON.stringify({ code: "BROKER_SUBMISSION_UNCERTAIN", message: "Converted from SUBMISSION_UNKNOWN to REJECTED" }));
      return res.json({ success: true, orderId, broker, previousStatus: "SUBMISSION_UNKNOWN", newStatus: "REJECTED", message: "Order status converted from SUBMISSION_UNKNOWN to REJECTED. Order can now be cancelled or modified." });
    } catch (error) { return handleError(res, error); }
  });
  router.get("/market-session", (req, res) => {
    try {
      const exchange = String(req.query?.exchange || "NSE").toUpperCase();
      return res.json({ success: true, marketSession: getExchangeSessionStatus(exchange), checkedAt: new Date().toISOString() });
    } catch (error) { return handleError(res, error); }
  });
  router.get("/gate", (req, res) => {
    res.set("Cache-Control", "no-store");
    try {
      requireFeatureForMode(req, "trade");
      const broker = String(req.query?.broker || "").trim().toLowerCase();
      const accountKey = String(req.query?.accountKey || "primary");
      if (!SUPPORTED_EXECUTION_BROKERS.has(broker)) throw Object.assign(new Error("Select a supported broker."), { code: "BROKER_NOT_SUPPORTED", httpStatus: 400 });
      return res.json({ success: true, broker, accountKey, ...gateStore.readPair(req.executionScope, broker, accountKey) });
    } catch (error) { return handleError(res, error); }
  });
  router.patch("/gate", (req, res) => {
    try {
      requireFeatureForMode(req, "trade");
      const broker = String(req.body?.broker || "").trim().toLowerCase();
      const mode = String(req.body?.mode || "").trim().toLowerCase();
      const enabled = req.body?.enabled;
      const accountKey = String(req.body?.accountKey || "primary");
      if (!SUPPORTED_EXECUTION_BROKERS.has(broker)) throw Object.assign(new Error("Select a supported broker."), { code: "BROKER_NOT_SUPPORTED", httpStatus: 400 });
      if (!["quick", "paper"].includes(mode)) throw Object.assign(new Error("mode must be quick or paper."), { code: "INVALID_EXECUTION_MODE", httpStatus: 400 });
      if (typeof enabled !== "boolean") throw Object.assign(new Error("enabled must be a boolean."), { code: "INVALID_EXECUTION_GATE", httpStatus: 400 });
      const gates = gateStore.write(req.executionScope, broker, mode, enabled, accountKey);
      return res.json({ success: true, broker, accountKey, ...gates });
    } catch (error) { return handleError(res, error); }
  });

  router.get("/session-health", async (req, res) => {
    const broker = String(req.query?.broker ?? "fyers").trim().toLowerCase();
    if (!SUPPORTED_EXECUTION_BROKERS.has(broker)) return res.status(400).json({ success: false, code: "BROKER_NOT_SUPPORTED", message: "A supported broker name is required." });
    try {
      if (!req.executionScope.platformAdmin && !req.executionScope.features.includes("broker-config")) throw Object.assign(new Error("Broker integration management permission is required."), { code: "FEATURE_ACCESS_DENIED", httpStatus: 403 });
      const scope = { userId: req.executionScope.userId, tenantId: req.executionScope.tenantId, accountKey: String(req.query?.accountKey ?? "primary") };
      const api = await (await resolveService()).probeBroker(broker, { scope, accountKey: scope.accountKey });
      let session = null;
      try { if (broker === "fyers") session = getFyersTokenStatus(scope); else if (broker === "indstocks") session = getIndstocksTokenStatus(scope); else if (broker === "dhan") session = getDhanTokenStatus(scope); } catch { session = null; }
      const configured = session ? Boolean(session.configured) : Boolean(api.apiReachable);
      const sessionAvailable = session ? (broker === "fyers" ? Boolean(session.loggedIn) : Boolean(session.hasToken)) : Boolean(api.apiReachable);
      const state = api.apiReachable ? "AUTHENTICATED_API_REACHABLE" : session && !configured ? "CREDENTIALS_NOT_CONFIGURED" : !sessionAvailable ? "LOGIN_REQUIRED" : api.status;
      return res.json({ success: true, broker, tenantId: req.executionScope.tenantId, session: { state, configured, available: sessionAvailable, expiresAt: session?.expiresAt ?? session?.generatedAt ?? null }, api, checkedAt: new Date().toISOString() });
    } catch (error) { return handleError(res, error); }
  });

  router.get("/paper/snapshot", async (req, res) => {
    try {
      requireFeatureForMode(req, "read");
      const service = await resolveService();
      const options = {
        scope: { userId: req.executionScope.userId, tenantId: req.executionScope.tenantId },
        accountKey: req.query.accountKey ?? "primary",
      };
      // Return the Paper ledger immediately. Quote marking/fill simulation is
      // queued once per scoped account and cannot hold the reporting request.
      const snapshot = service.getStoredPaperSnapshot(req.query.broker ?? "fyers", options);
      service.queuePaperSnapshotRefresh(req.query.broker ?? "fyers", options);
      return res.json(snapshot);
    } catch (error) { return handleError(res, error); }
  });

  router.put("/paper/account/capital", async (req, res) => {
    const broker = String(req.body?.broker ?? req.query?.broker ?? "fyers").trim().toLowerCase();
    try {
      requireFeatureForMode(req, "trade");
      if (!SUPPORTED_EXECUTION_BROKERS.has(broker)) return res.status(400).json({ success: false, code: "BROKER_NOT_SUPPORTED", message: "A supported broker name is required." });
      const account = await (await resolveService()).setPaperStartingCapital({ broker, startingCapital: req.body?.startingCapital, scope: { userId: req.executionScope.userId, tenantId: req.executionScope.tenantId }, accountKey: req.body?.accountKey ?? "primary" });
      return res.json({ success: true, broker, mode: "paper", account });
    } catch (error) { return handleError(res, error); }
  });

  router.post("/paper/orders", async (req, res) => {
    const broker = String(req.body?.broker ?? "fyers").trim().toLowerCase();
    if (!SUPPORTED_EXECUTION_BROKERS.has(broker)) return res.status(400).json({ success: false, code: "BROKER_NOT_SUPPORTED", message: "A supported broker name is required." });
    try {
      requireFeatureForMode(req, "trade");
      assertExchangeSessionOpen(req.body?.exchange);
      const result = await (await resolveService()).createPaperOrder({ broker, order: req.body, scope: { userId: req.executionScope.userId, tenantId: req.executionScope.tenantId }, accountKey: req.body?.accountKey ?? "primary" });
      return res.status(201).json(result);
    } catch (error) { return handleError(res, error); }
  });

  router.post("/paper/orders/:orderId/cancel", async (req, res) => {
    const broker = String(req.body?.broker ?? req.query?.broker ?? "fyers").trim().toLowerCase();
    try {
      requireFeatureForMode(req, "trade");
      if (!SUPPORTED_EXECUTION_BROKERS.has(broker)) return res.status(400).json({ success: false, code: "BROKER_NOT_SUPPORTED", message: "A supported broker name is required." });
      const result = (await resolveService()).cancelPaperOrder({ broker, orderId: req.params.orderId, scope: { userId: req.executionScope.userId, tenantId: req.executionScope.tenantId }, accountKey: req.body?.accountKey ?? req.query?.accountKey ?? "primary" });
      return res.json({ success: true, broker, mode: "paper", order: result });
    } catch (error) { return handleError(res, error); }
  });
  router.patch("/paper/orders/:orderId", async (req, res) => {
    const broker = String(req.body?.broker ?? req.query?.broker ?? "fyers").trim().toLowerCase();
    try {
      requireFeatureForMode(req, "trade");
      if (!SUPPORTED_EXECUTION_BROKERS.has(broker)) return res.status(400).json({ success: false, code: "BROKER_NOT_SUPPORTED", message: "A supported broker name is required." });
      const result = (await resolveService()).modifyPaperOrder({ broker, orderId: req.params.orderId, changes: req.body, scope: { userId: req.executionScope.userId, tenantId: req.executionScope.tenantId }, accountKey: req.body?.accountKey ?? req.query?.accountKey ?? "primary" });
      return res.json({ success: true, broker, mode: "paper", order: result });
    } catch (error) { return handleError(res, error); }
  });
  router.patch("/paper/positions/:positionKey/risk", async (req, res) => {
    const broker = String(req.body?.broker ?? req.query?.broker ?? "fyers").trim().toLowerCase();
    const accountKey = req.body?.accountKey ?? req.query?.accountKey ?? "primary";
    try {
      requireFeatureForMode(req, "trade");
      if (!SUPPORTED_EXECUTION_BROKERS.has(broker)) return res.status(400).json({ success: false, code: "BROKER_NOT_SUPPORTED", message: "A supported broker name is required." });
      requireGate(req.executionScope, broker, "paper", accountKey);
      const position = await (await resolveService()).setPaperPositionRisk({ broker, positionKey: req.params.positionKey, risk: req.body?.risk ?? {}, scope: { userId: req.executionScope.userId, tenantId: req.executionScope.tenantId }, accountKey });
      return res.json({ success: true, broker, mode: "paper", position });
    } catch (error) { return handleError(res, error); }
  });

  router.get("/snapshot", async (req, res) => {
    try {
      requireFeatureForMode(req, "read");
      // Reads must never wait on live broker I/O. Return the last persisted,
      // correctly scoped snapshot immediately; POST /sync remains the refresh path.
      const broker = req.query.broker ?? "fyers";
      const snapshot = (await resolveService()).getStoredSnapshot(
        broker,
        {
          scope: {
            userId: req.executionScope.userId,
            tenantId: req.executionScope.tenantId,
          },
          accountKey: req.query.accountKey ?? "primary",
        },
      );

      // LOGGING FIX: Log snapshot data to backend.log for debugging
      console.log(`[DEBUG SNAPSHOT] Broker: ${broker}, Success: ${snapshot.success}, Orders: ${snapshot.data.orders?.length}, Trades: ${snapshot.data.trades?.length}`);

      return res.json(snapshot);
    } catch (error) {
      return handleError(res, error);
    }
  });

  router.post("/sync", async (req, res) => {
    try {
      requireFeatureForMode(req, "read");
      const snapshot = await (await resolveService()).syncSnapshot(req.body?.broker ?? "fyers", { force: true, scope: { userId: req.executionScope.userId, tenantId: req.executionScope.tenantId }, accountKey: req.body?.accountKey ?? "primary" });
      return res.json(snapshot);
    } catch (error) {
      return handleError(res, error);
    }
  });

  router.get("/orders", async (req, res) => {
    try {
      requireFeatureForMode(req, "read");
      const snapshot = (await resolveService()).getStoredSnapshot(req.query.broker ?? "fyers", { scope: { userId: req.executionScope.userId, tenantId: req.executionScope.tenantId }, accountKey: req.query.accountKey ?? "primary" });
      return res.json({ success: true, broker: snapshot.broker, orders: snapshot.data.orders, sync: snapshot.sync });
    } catch (error) {
      return handleError(res, error);
    }
  });

  router.get("/trades", async (req, res) => {
    try {
      requireFeatureForMode(req, "read");
      const snapshot = (await resolveService()).getStoredSnapshot(req.query.broker ?? "fyers", { scope: { userId: req.executionScope.userId, tenantId: req.executionScope.tenantId }, accountKey: req.query.accountKey ?? "primary" });
      return res.json({ success: true, broker: snapshot.broker, trades: snapshot.data.trades, sync: snapshot.sync });
    } catch (error) {
      return handleError(res, error);
    }
  });

  router.get("/positions", async (req, res) => {
    try {
      requireFeatureForMode(req, "read");
      const snapshot = (await resolveService()).getStoredSnapshot(req.query.broker ?? "fyers", { scope: { userId: req.executionScope.userId, tenantId: req.executionScope.tenantId }, accountKey: req.query.accountKey ?? "primary" });
      return res.json({ success: true, broker: snapshot.broker, positions: snapshot.data.positions, pnl: snapshot.data.pnl, sync: snapshot.sync });
    } catch (error) {
      return handleError(res, error);
    }
  });

  router.post("/orders", async (req, res) => {
    const broker = String(req.body?.broker ?? "fyers").trim().toLowerCase();
    const mode = String(req.body?.mode ?? (req.body?.dryRun === true ? "paper" : "quick")).trim().toLowerCase();
    if (!SUPPORTED_EXECUTION_BROKERS.has(broker)) return res.status(400).json({ success: false, code: "BROKER_NOT_SUPPORTED", message: "A supported broker name is required." });
    if (!["quick", "paper"].includes(mode)) return res.status(400).json({ success: false, code: "INVALID_EXECUTION_MODE", message: "mode must be quick or paper." });
    try {
      requireFeatureForMode(req, "trade");
      const scope = { userId: req.executionScope.userId, tenantId: req.executionScope.tenantId };
      const accountKey = req.body?.accountKey ?? "primary";
      requireGate(req.executionScope, broker, mode, accountKey);
      assertExchangeSessionOpen(req.body?.exchange);
      if (mode === "quick" && req.body?.confirmLiveOrder !== true) {
        throw Object.assign(new Error("Explicit confirmation is required for a live Quick Trade order."), { code: "LIVE_CONFIRMATION_REQUIRED", httpStatus: 400 });
      }
      // reject stop orders until Paper trigger simulation exists.
      if (mode === "paper" && ["SL", "SL-M"].includes(String(req.body?.orderType ?? "").trim().toUpperCase())) {
        throw Object.assign(new Error("Paper mode currently simulates MARKET and LIMIT orders only; stop-trigger activation is not implemented."), { code: "PAPER_STOP_ORDERS_UNSUPPORTED", httpStatus: 501 });
      }
      if (mode === "paper") {
        const result = await (await resolveService()).createPaperOrder({ broker, order: req.body, scope, accountKey });
        return res.status(201).json(result);
      }
      const result = await (await resolveService()).submitLiveOrder({ broker, order: req.body, scope, accountKey, idempotencyKey: req.get("Idempotency-Key") ?? req.body?.clientRequestId, liveGateEnabled: true });
      return res.status(201).json(result);
    } catch (error) { return handleError(res, error); }
  });

  router.post("/orders/:orderId/cancel", async (req, res) => {
    const broker = String(req.body?.broker ?? req.query?.broker ?? "fyers").trim().toLowerCase();
    const mode = String(req.body?.mode ?? req.query?.mode ?? "quick").trim().toLowerCase();
    const accountKey = req.body?.accountKey ?? req.query?.accountKey ?? "primary";
    const scope = { userId: req.executionScope.userId, tenantId: req.executionScope.tenantId };
    try {
      requireFeatureForMode(req, "trade");
      if (!SUPPORTED_EXECUTION_BROKERS.has(broker)) return res.status(400).json({ success: false, code: "BROKER_NOT_SUPPORTED", message: "A supported broker name is required." });
      if (!["quick", "paper"].includes(mode)) return res.status(400).json({ success: false, code: "INVALID_EXECUTION_MODE", message: "mode must be quick or paper." });
      requireGate(req.executionScope, broker, mode, accountKey);
      if (mode === "paper") {
        const order = (await resolveService()).cancelPaperOrder({ broker, orderId: req.params.orderId, scope, accountKey });
        return res.json({ success: true, broker, mode, order });
      }
      const result = await (await resolveService()).mutateLiveOrder({ broker, orderId: req.params.orderId, operation: "cancel", scope, accountKey, liveGateEnabled: true });
      return res.json({ ...result, mode });
    } catch (error) { return handleError(res, error); }
  });

  router.patch("/orders/:orderId", async (req, res) => {
    const broker = String(req.body?.broker ?? req.query?.broker ?? "fyers").trim().toLowerCase();
    const mode = String(req.body?.mode ?? req.query?.mode ?? "quick").trim().toLowerCase();
    const accountKey = req.body?.accountKey ?? req.query?.accountKey ?? "primary";
    const scope = { userId: req.executionScope.userId, tenantId: req.executionScope.tenantId };
    try {
      requireFeatureForMode(req, "trade");
      if (!SUPPORTED_EXECUTION_BROKERS.has(broker)) return res.status(400).json({ success: false, code: "BROKER_NOT_SUPPORTED", message: "A supported broker name is required." });
      if (!["quick", "paper"].includes(mode)) return res.status(400).json({ success: false, code: "INVALID_EXECUTION_MODE", message: "mode must be quick or paper." });
      requireGate(req.executionScope, broker, mode, accountKey);
      if (mode === "paper") {
        const order = (await resolveService()).modifyPaperOrder({ broker, orderId: req.params.orderId, changes: req.body, scope, accountKey });
        return res.json({ success: true, broker, mode, order });
      }
      const result = await (await resolveService()).mutateLiveOrder({ broker, orderId: req.params.orderId, operation: "modify", changes: req.body, scope, accountKey, liveGateEnabled: true });
      return res.json({ ...result, mode });
    } catch (error) { return handleError(res, error); }
  });

  function makeExitIntent(broker, position, scope, mode = "quick") {
    const qty = Math.abs(Number(position?.netQuantity));
    const exchange = String(position?.exchange || "").toUpperCase();
    const product = String(position?.product || "").toUpperCase();
    const symbol = String(position?.symbol || "").trim();
    const brokerSymbol = String(position?.brokerSymbol || symbol).trim();
    const raw = position?.raw || {};
    const instrumentId = String(position?.instrumentId ?? raw.instrumentId ?? raw.instrument_id ?? raw.token ?? raw.Token ?? raw.securityId ?? raw.security_id ?? raw.instrument_token ?? "").trim();
    if (!position || !Number.isInteger(qty) || qty <= 0 || !symbol || !brokerSymbol || !exchange || !product || product === "UNKNOWN")
      throw Object.assign(new Error('The selected open position is missing broker-confirmed identity or quantity.'), { code: 'POSITION_IDENTITY_INVALID', httpStatus: 422 });
    if (broker === 'aliceblue' && !/^\d+$/.test(instrumentId)) throw Object.assign(new Error('AliceBlue position data did not include the numeric contract token needed to exit this position.'), { code: 'POSITION_INSTRUMENT_ID_MISSING', httpStatus: 422 });
    const key = crypto.createHash('sha256').update(`${scope.tenantId}|${scope.userId}|${scope.accountKey}|${broker}|${position.positionKey || symbol}|${position.netQuantity}`).digest('hex').slice(0, 48);
    return validateOrderIntent({ symbol, brokerSymbol, instrumentId, exchange, product, side: Number(position.netQuantity) > 0 ? 'SELL' : 'BUY', orderType: 'MARKET', quantity: qty, clientRequestId: `${mode === "paper" ? "AJPT" : "AJQT"}-EXIT-${key}` });
  }

  async function readExitPositions(api, broker, scope, mode) {
    if (mode === 'paper') {
      const snapshot = await api.getPaperSnapshot(broker, { scope, accountKey: scope.accountKey });
      return snapshot?.data?.positions || [];
    }
    const snapshot = await api.syncSnapshot(broker, { force: true, scope, accountKey: scope.accountKey });
    if (snapshot?.refresh?.hasErrors) throw Object.assign(new Error('Broker reconciliation is incomplete. No exit orders were submitted.'), { code: 'POSITION_RECONCILIATION_FAILED', httpStatus: 502 });
    return snapshot?.data?.positions || [];
  }

  async function submitPositionExit(api, broker, scope, mode, position) {
    const order = makeExitIntent(broker, position, scope, mode);
    if (mode === 'paper') {
      return api.closePaperPositionAtLastMark({ broker, positionKey: position.positionKey, order, scope, accountKey: scope.accountKey });
    }
    return api.submitLiveOrder({ broker, order: { ...order, confirmLiveOrder: true }, scope, accountKey: scope.accountKey, idempotencyKey: order.clientRequestId, liveGateEnabled: true, positionExitReferencePrice: Number(position.lastPrice) || Number(position.averagePrice) || null });
  }

  function validateExitMode(req, broker, scope) {
    const mode = String(req.body?.mode ?? req.query?.mode ?? 'quick').toLowerCase();
    if (!['quick', 'paper'].includes(mode)) throw Object.assign(new Error('Select quick or paper mode.'), { code: 'INVALID_EXECUTION_MODE', httpStatus: 400 });
    if (proposalStore.paused(scope, broker)) throw Object.assign(new Error('Execution is paused. Position exit requests were held.'), { code: 'AUTO_TRADE_PAUSED', httpStatus: 423 });
    return mode;
  }

  router.post('/positions/:positionKey/exit', async (req, res) => {
    try {
      requireFeatureForMode(req, 'trade');
      const { broker, scope } = proposalContext(req);
      const mode = validateExitMode(req, broker, scope);
      if (req.body?.confirmExit !== true) throw Object.assign(new Error('Confirm this position exit before submitting.'), { code: 'EXIT_CONFIRMATION_REQUIRED', httpStatus: 400 });
      const api = await resolveService();
      const positions = await readExitPositions(api, broker, scope, mode);
      const position = positions.find((item) => String(item.positionKey || '') === String(req.params.positionKey));
      if (!position || Number(position.netQuantity) === 0) throw Object.assign(new Error('The open position was not found in the selected account reconciliation.'), { code: 'POSITION_NOT_FOUND', httpStatus: 404 });
      const result = await submitPositionExit(api, broker, scope, mode, position);
      return res.status(202).json({ success: true, broker, accountKey: scope.accountKey, mode, positionKey: position.positionKey, exitOrder: result, reconciliationRequired: true, positionClosed: false });
    } catch (error) { return handleError(res, error); }
  });

  router.post('/positions/exit-all', async (req, res) => {
    try {
      requireFeatureForMode(req, 'trade');
      const { broker, scope } = proposalContext(req);
      const mode = validateExitMode(req, broker, scope);
      if (req.body?.confirmExitAll !== true) throw Object.assign(new Error('Explicit Exit All confirmation is required.'), { code: 'EXIT_ALL_CONFIRMATION_REQUIRED', httpStatus: 400 });
      const api = await resolveService();
      const positions = (await readExitPositions(api, broker, scope, mode)).filter((item) => Number(item.netQuantity) !== 0);
      const results = [];
      for (const position of positions) {
        try { const exitOrder = await submitPositionExit(api, broker, scope, mode, position); results.push({ positionKey: position.positionKey, status: 'SUBMITTED', exitOrder }); }
        catch (error) { const code = String(error?.code || 'POSITION_EXIT_FAILED'); const unknown = Number(error?.httpStatus) >= 500 || /UNKNOWN|TIMEOUT|NETWORK/.test(code); results.push({ positionKey: position.positionKey, status: unknown ? 'UNKNOWN' : 'FAILED', code, message: error?.message || 'Position exit failed.' }); }
      }
      let reconciliation = { confirmed: false, openPositions: null, error: null };
      try {
        const after = mode === 'paper' ? await api.getPaperSnapshot(broker, { scope, accountKey: scope.accountKey }) : await api.syncSnapshot(broker, { force: true, scope, accountKey: scope.accountKey });
        const open = (after?.data?.positions || []).filter((item) => Number(item.netQuantity) !== 0);
        reconciliation = { confirmed: !after?.refresh?.hasErrors && open.length === 0, openPositions: open.length, error: after?.refresh?.hasErrors ? 'Broker reconciliation returned partial errors.' : null };
      } catch (error) { reconciliation = { confirmed: false, openPositions: null, error: error?.message || 'Post-exit reconciliation failed.' }; }
      return res.status(202).json({ success: true, broker, accountKey: scope.accountKey, mode, results, reconciliation, allPositionsClosed: reconciliation.confirmed });
    } catch (error) { return handleError(res, error); }
  });

  return router;
}

export default createExecutionRouter;
