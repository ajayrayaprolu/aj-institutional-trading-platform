// File : server/brokerexecution/skills/strategies/equityRiskSizing.js
function fail(code, message) {
  return Object.assign(new Error(message), { code, httpStatus: 422 });
}

export function sizeEquityRiskForLevels({ price, stopLoss, target, tickSize, maxQuantity, config }) {
  const entry = Number(price), stop = Number(stopLoss), take = Number(target), tick = Number(tickSize);
  const capQuantity = Number(maxQuantity);
  const budget = Number(config?.budget), maxLoss = Number(config?.max_loss_per_trade_inr);
  const buffer = Number(config?.cash_buffer_pct), positionPct = Number(config?.max_position_pct);
  const maxOrder = Number(config?.max_order_inr), minOrder = Number(config?.min_order_inr), minRR = Number(config?.min_reward_risk);
  if (![entry, stop, take, tick, capQuantity, budget, maxLoss, buffer, positionPct, maxOrder, minOrder, minRR].every(Number.isFinite) ||
      !(entry > 0 && stop > 0 && stop < entry && take > entry && tick > 0 && Number.isInteger(capQuantity) && capQuantity > 0 &&
        budget > 0 && maxLoss > 0 && buffer >= 0 && buffer < 100 && positionPct > 0 && positionPct <= 100 &&
        maxOrder > 0 && minOrder > 0 && minRR > 0)) {
    throw fail("EQUITY_RISK_INPUT_INVALID", "A fresh price, valid plan levels, positive share quantity and complete risk configuration are required.");
  }
  const aligned = value => Math.abs(value / tick - Math.round(value / tick)) < 1e-6;
  if (![entry, stop, take].every(aligned)) throw fail("EQUITY_PRICE_TICK_MISMATCH", "The fresh quote or AI stop/target is not aligned with the selected strategy tick size.");
  const rewardRisk = (take - entry) / (entry - stop);
  if (rewardRisk < minRR) throw fail("REWARD_RISK_TOO_LOW", "The fresh selected-broker quote no longer meets the configured minimum reward/risk.");
  const capitalLimit = Math.min(maxOrder, budget * (1 - buffer / 100) * positionPct / 100);
  const quantity = Math.min(capQuantity, Math.floor(capitalLimit / entry), Math.floor(maxLoss / (entry - stop)));
  const notional = quantity * entry, risk = quantity * (entry - stop);
  if (!Number.isInteger(quantity) || quantity <= 0 || notional < minOrder || risk > maxLoss) {
    throw fail("EQUITY_RISK_LIMIT_TOO_SMALL", "Configured risk limits do not permit a valid whole-share order at the fresh selected-broker price.");
  }
  return { entry, stopLoss: stop, target: take, quantity, notional, risk, rewardRisk, priceTickSize: tick };
}
