import type { StrategyBotConfig } from './strategyBotTypes';

const base = {
  direction: 'both' as const,
  option: { strike: 0, expiry: 'weekly' as const },
  time: { start: '09:30', end: '14:45', forceClose: '15:15' },
  exit: { slPct: 25, partialTriggerR: 0.75, partialFraction: 0.33, breakevenTriggerR: 1, trailR: 1, targetR: 0 },
  // NOTE: lot sizes come from your instrument master at runtime (resolveOption), never hard-coded here.
  risk: { lots: 1, maxRiskInr: 2000, maxLots: 5, maxTradesPerDay: 3, maxConcurrent: 1, maxDailyLossInr: 3000, minPremium: 30, maxPremium: 400 },
  mode: 'paper' as const,
  brokers: [] as StrategyBotConfig['brokers'],
};

export interface BotTemplate { key: string; label: string; blurb: string; config: StrategyBotConfig; }

export const BOT_TEMPLATES: BotTemplate[] = [
  {
    key: 'nifty-momentum', label: 'NIFTY Momentum', blurb: '5m EMA trend + RSI + N-bar break, option buy',
    config: {
      ...base, name: 'NIFTY Momentum', kind: 'momentum', symbols: ['NIFTY'], timeframe: '5m',
      params: { emaFast: 20, emaSlow: 50, rsiBull: 58, rsiBear: 42, lookback: 10 }
    }
  },
  {
    key: 'banknifty-breakout', label: 'BankNifty Breakout', blurb: '5m opening-range breakout, option buy',
    config: {
      ...base, name: 'BankNifty Breakout', kind: 'breakout', symbols: ['BANKNIFTY'], timeframe: '5m',
      params: { orMinutes: 15, rvolMin: 1.2 }, time: { start: '09:30', end: '14:30', forceClose: '15:15' }
    }
  },
  {
    key: 'stock-option-buy', label: 'Stock Option Buy', blurb: '15m EMA cross + volume filter on a stock list',
    config: {
      ...base, name: 'Stock Option Buy', kind: 'stock_option', timeframe: '15m',
      symbols: ['RELIANCE', 'HDFCBANK', 'ICICIBANK', 'INFY', 'TCS'], params: { fast: 9, slow: 21, rvolMin: 1.5 },
      risk: { ...base.risk, maxConcurrent: 2 }
    }
  },
  {
    key: 'ma-cross-option-buy', label: 'MA Crossover Option Buy', blurb: 'EMA fast/slow cross with RSI filter, option buy',
    config: {
      ...base, name: 'MA Crossover Option Buy', kind: 'ma_cross', symbols: ['NIFTY'], timeframe: '5m',
      params: { fast: 9, slow: 21, rsiFilter: true, rsiBull: 55, rsiBear: 45 }
    }
  },
];

export const cloneTemplate = (key: string): StrategyBotConfig =>
  JSON.parse(JSON.stringify((BOT_TEMPLATES.find((t) => t.key === key) || BOT_TEMPLATES[0]).config));
