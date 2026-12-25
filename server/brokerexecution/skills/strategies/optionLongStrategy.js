import { resolveOptionContract } from "../../optionContractResolver.js";

function fail(code, message, httpStatus = 422) {
  return Object.assign(new Error(message), { code, httpStatus });
}

function floorTick(value, tick) { return Math.floor((value + 1e-9) / tick) * tick; }
function ceilTick(value, tick) { return Math.ceil((value - 1e-9) / tick) * tick; }

export function validateOptionSetupQuote(liveQuote, { allowStaleQuote = false, now = Date.now() } = {}) {
  const price = Number(liveQuote?.price ?? liveQuote?.ltp);
  const quoteTime = Date.parse(String(liveQuote?.timestamp ?? ""));
  const ageMs = now - quoteTime;
  const maxAgeMs = allowStaleQuote ? 15 * 60_000 : Number(liveQuote?.maxAgeMs ?? 60_000);
  if (!Number.isFinite(price) || price <= 0 || !Number.isFinite(quoteTime) || ageMs < -30_000 || ageMs > maxAgeMs) {
    const detail = !Number.isFinite(quoteTime)
      ? "the broker response had no usable exchange timestamp"
      : ageMs < -30_000
        ? "the broker exchange timestamp is in the future"
        : `the last-trade quote is ${Math.max(0, Math.round(ageMs / 1000))} seconds old (limit ${Math.round(maxAgeMs / 1000)} seconds)`;
    throw fail("OPTION_QUOTE_STALE_OR_INVALID", `The selected broker option quote is invalid: ${detail}.`);
  }
  return { price, quoteTime, maxAgeMs };
}

export function sizeLongOption({ premium, contract, config }) {
  const entry = Number(premium), lotSize = Number(contract?.lotSize), tick = Number(contract?.tickSize);
  const stopPct = Number(config?.option_stop_loss_pct);
  const budget = Number(config?.budget), maxLoss = Number(config?.max_loss_per_trade_inr);
  const bufferPct = Number(config?.cash_buffer_pct), positionPct = Number(config?.max_position_pct);
  const maxOrder = Number(config?.max_order_inr), minOrder = Number(config?.min_order_inr);
  const minRR = Number(config?.min_reward_risk);
  if (!Number.isFinite(entry) || entry <= 0 || !Number.isInteger(lotSize) || lotSize <= 0 || !Number.isFinite(tick) || tick <= 0) {
    throw fail("OPTION_SIZING_INPUT_INVALID", "A positive fresh premium and validated contract lot/tick sizes are required.");
  }
  if (!(stopPct > 0 && stopPct < 100) || !(budget > 0 && maxLoss > 0 && bufferPct >= 0 && bufferPct < 100 &&
    positionPct > 0 && positionPct <= 100 && maxOrder > 0 && minOrder > 0 && minRR > 0)) {
    throw fail("OPTION_RISK_CONFIG_INVALID", "Configure a valid option stop-loss percentage and positive risk limits before generating this proposal.");
  }
  const stopLoss = floorTick(entry * (1 - stopPct / 100), tick);
  if (!(stopLoss > 0 && stopLoss < entry)) throw fail("OPTION_STOP_INVALID", "The configured stop-loss does not produce a valid price at this contract's tick size.");
  const riskPerUnit = entry - stopLoss;
  const target = ceilTick(entry + riskPerUnit * minRR, tick);
  const capitalLimit = Math.min(maxOrder, budget * (1 - bufferPct / 100) * positionPct / 100);
  const lotsByCapital = Math.floor(capitalLimit / (entry * lotSize));
  const lotsByRisk = Math.floor(maxLoss / (riskPerUnit * lotSize));
  const lots = Math.min(lotsByCapital, lotsByRisk);
  const quantity = lots * lotSize;
  const notional = quantity * entry;
  const risk = quantity * riskPerUnit;
  if (lots < 1 || quantity <= 0 || notional < minOrder) {
    throw fail("OPTION_RISK_LIMIT_TOO_SMALL", "The configured budget and maximum loss do not permit one full lot of this contract.");
  }
  return {
    entry, stopLoss, target, lots, quantity, notional, risk,
    rewardRisk: (target - entry) / riskPerUnit
  };
}

export function sizeOptionRiskForLevels({ entry, stopLoss, target, contract, config }) {
  const price = Number(entry), stop = Number(stopLoss), take = Number(target);
  const lotSize = Number(contract?.lotSize), tick = Number(contract?.tickSize);
  const budget = Number(config?.budget), maxLoss = Number(config?.max_loss_per_trade_inr);
  const bufferPct = Number(config?.cash_buffer_pct), positionPct = Number(config?.max_position_pct);
  const maxOrder = Number(config?.max_order_inr), minOrder = Number(config?.min_order_inr), minRR = Number(config?.min_reward_risk);
  if (config?.allow_options !== true) throw fail("OPTIONS_NOT_ENABLED", "Enable options explicitly in your Trade Setup risk settings.");
  if (!Number.isFinite(price) || !Number.isFinite(stop) || !Number.isFinite(take) || !(stop > 0 && stop < price && take > price) ||
    !Number.isInteger(lotSize) || lotSize <= 0 || !Number.isFinite(tick) || tick <= 0) throw fail("OPTION_SIGNAL_INVALID", "The chart signal has invalid option risk levels or contract sizing data.");
  const aligned = (n) => Math.abs(n / tick - Math.round(n / tick)) < 1e-6;
  if (!aligned(price) || !aligned(stop) || !aligned(take)) throw fail("OPTION_PRICE_TICK_MISMATCH", "The chart signal levels do not match the selected contract tick size.");
  const rewardRisk = (take - price) / (price - stop);
  if (!(budget > 0 && maxLoss > 0 && bufferPct >= 0 && bufferPct < 100 && positionPct > 0 && positionPct <= 100 && maxOrder > 0 && minOrder > 0 && minRR > 0) || rewardRisk < minRR)
    throw fail("OPTION_RISK_LIMITS_FAILED", "The chart signal does not pass configured budget, loss or reward/risk limits.");
  const capitalLimit = Math.min(maxOrder, budget * (1 - bufferPct / 100) * positionPct / 100);
  const lots = Math.min(Math.floor(capitalLimit / (price * lotSize)), Math.floor(maxLoss / ((price - stop) * lotSize)));
  const quantity = lots * lotSize, notional = quantity * price, risk = quantity * (price - stop);
  if (lots < 1 || notional < minOrder) throw fail("OPTION_RISK_LIMIT_TOO_SMALL", "Configured limits do not permit one full lot of this chart signal.");
  return { entry: price, stopLoss: stop, target: take, lots, quantity, notional, risk, rewardRisk };
}

export async function generateOptionLong({ broker, accountKey = "primary", scope, instrument, quote, config, allowStaleQuote = false, allowUnpricedDraft = false }) {
  if (config?.allow_options !== true) throw fail("OPTIONS_NOT_ENABLED", "Enable options explicitly in your Trade Setup risk settings before generating a CE/PE proposal.");
  const contract = await resolveOptionContract({
    broker,
    underlying: instrument?.underlying || instrument?.name,
    exchange: instrument?.exchange,
    expiry: instrument?.expiry || instrument?.expiryDate || instrument?.expiryCode,
    strike: instrument?.strike,
    optionType: instrument?.optionType,
  });

  let liveQuote = quote;
  let quoteFailure = null;
  if (!liveQuote) {
    try {
      const service = await (await import("../../service.js")).getExecutionService();
      liveQuote = await service.getQuoteFor(broker, {
        symbol: contract.quoteSymbol,
        exchange: contract.exchange,
        scope,
        accountKey,
        allowStale: allowStaleQuote,
      });
    } catch (error) {
      quoteFailure = error;
    }
  }
  // Saving a proposal is a draft operation: allow up to 15 minutes of priced
  // context, then require a newly fetched quote and full risk validation on
  // approval. Direct execution keeps the broker's stricter quote age.
  let validatedQuote = null;
  if (liveQuote) {
    try {
      validatedQuote = validateOptionSetupQuote(liveQuote, { allowStaleQuote });
    } catch (error) {
      quoteFailure = error;
    }
  }
  if (!validatedQuote && allowUnpricedDraft) {
    return {
      status: "PENDING_APPROVAL",
      instrumentType: "OPTION",
      broker,
      marketDataProvider: broker,
      symbol: contract.symbol,
      exchange: contract.exchange,
      contract,
      quote: null,
      requiresFreshQuote: true,
      quoteStatus: "NEEDS_FRESH_QUOTE",
      quoteMessage: String(quoteFailure?.message || "No timestamped option quote is available. A fresh quote is required before approval."),
      userConfig: config,
      orders: [],
    };
  }
  if (!validatedQuote) throw quoteFailure || fail("OPTION_QUOTE_STALE_OR_INVALID", "The broker did not return a usable option quote.");
  const { price, quoteTime, maxAgeMs } = validatedQuote;
  const sizing = sizeLongOption({ premium: price, contract, config });
  const proposalOrder = {
    symbol: contract.symbol,
    brokerSymbol: contract.brokerSymbol,
    instrumentId: contract.instrumentId,
    exchange: contract.exchange,
    product: config.product,
    side: "BUY",
    orderType: "LIMIT",
    quantity: sizing.quantity,
    limitPrice: price,
    validity: "DAY",
  };
  return {
    status: "PENDING_APPROVAL",
    instrumentType: "OPTION",
    broker,
    marketDataProvider: broker,
    symbol: contract.symbol,
    exchange: contract.exchange,
    contract,
    quote: { price, timestamp: new Date(quoteTime).toISOString(), maxAgeMs, source: liveQuote.source ?? "BROKER_QUOTES_API" },
    ...sizing,
    orders: [proposalOrder],
  };
}
