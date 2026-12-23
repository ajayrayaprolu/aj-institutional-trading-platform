// Shared contract between the AJ replay worker and the Strategy Builder page.
import type { Candle } from "../../types/Candle";

export interface AJReplayRequest {
    candles: Candle[];          // seconds or milliseconds
    symbol: string;
    underlying: string;
    timeframe: string;
    broker: string;
    capital: number;
    quantity: number;
    feePct: number;             // percent of turnover, charged on entry and exit
}

export type AJReplayExitReason = "STOPLOSS" | "TP3" | "NEW_DAY" | "TIMEOUT" | "OPEN";

export interface AJReplayTrade {
    id: number;
    direction: 1 | -1;
    entryTime: number;          // seconds
    entryPrice: number;         // close of the bar on which the engine executed
    planEntry: number;          // price at which the engine locked its plan
    stopLoss: number;
    tp1: number;
    tp2: number;
    tp3: number;
    tp1Hit: boolean;
    tp2Hit: boolean;
    exitTime: number;           // for OPEN: last candle
    exitPrice: number;          // for OPEN: last close
    exitReason: AJReplayExitReason;
    pnl: number;                // net of fees; unrealised while OPEN
}

export interface AJReplayResult {
    candles: Candle[];          // sorted, unique, seconds
    trades: AJReplayTrade[];    // includes the open trade, if any
    closedTrades: number;
    netPnl: number;             // closed trades only
    openPnl: number;
    winRate: number;
    profitFactor: number;
    maxDrawdown: number;        // bar-by-bar, mark-to-market
    equity: number[];           // one value per candle
    drawdown: number[];         // one value per candle
    monthly: { month: string; trades: number; pnl: number }[];
    warmupBars: number;
    skippedStalePlans: number;
    stateCounts: Record<string, number>;
    source: string;
}

export type AJReplayMessage =
    | { type: "progress"; done: number; total: number }
    | { type: "result"; result: AJReplayResult }
    | { type: "error"; message: string };
