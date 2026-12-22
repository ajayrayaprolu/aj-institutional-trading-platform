// File : src/strategyBots/strategyBotTypes.ts
export type BotKind = 'ma_cross' | 'momentum' | 'breakout' | 'stock_option';
export type BrokerId = 'fyers' | 'indstocks' | 'aliceblue' | 'zerodha' | "dhan";

export interface StrategyBotConfig {
  id?: string;
  name: string;
  kind: BotKind;
  symbols: string[];                       // underlyings: NIFTY, BANKNIFTY or stock symbols
  timeframe: '1m' | '3m' | '5m' | '15m';
  direction: 'both' | 'ce_only' | 'pe_only';
  params: Record<string, number | boolean>;
  option: { strike: number; expiry: 'weekly' | 'monthly' | 'nearest' };
  time: { start: string; end: string; forceClose: string };   // IST HH:MM
  exit: { slPct: number; partialTriggerR: number; partialFraction: number; breakevenTriggerR: number; trailR: number; targetR: number };
  risk: { lots: number; maxRiskInr: number; maxLots: number; maxTradesPerDay: number; maxConcurrent: number; maxDailyLossInr: number; minPremium: number; maxPremium: number };
  mode: 'paper' | 'live';
  brokers: BrokerId[];
  enabled?: boolean;
  summary?: { trades: number; winRate: number | null; pnl: number; realizedToday: number; open: number };
}

export interface BotPosition {
  id: string; open: boolean; side: 'CE' | 'PE'; instrument: { symbol: string }; entry: number; sl: number;
  lotsRemaining: number; lotsTotal: number; lastLtp?: number; mode: 'paper' | 'live'; reason: string; orderIds?: string[];
}
export interface BotState {
  positions: BotPosition[];
  closed: { symbol: string; side?: 'CE' | 'PE'; entry?: number; pnl: number; reason: string; closedAt: number; orderIds?: string[] }[];
  events: { ts: number; level: string; msg: string }[];
  realizedToday?: number; tradesToday?: number; pendingOrders?: { kind: 'entry' | 'exit'; orderId?: string; brokerOrderId?: string; requestedQuantity: number; appliedFilledQuantity?: number; instrument?: { symbol: string } }[];
}
