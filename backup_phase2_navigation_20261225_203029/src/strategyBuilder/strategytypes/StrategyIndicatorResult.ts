//===================================================================
// File: src\strategyBuilder\strategytypes\StrategyIndicatorResult.ts
//===================================================================

import type {
    StrategyIndicatorResult,
    StrategyIndicatorSeries
} from "./StrategyIndicatorTypes";

export type {
    StrategyIndicatorResult,
    StrategyIndicatorSeries
};

export interface StrategySignal {
    candleIndex: number;
    time: number;
    direction: "BUY" | "SELL" | "EXIT" | "NONE";
    price: number;
    reason?: string;
}

export interface StrategyEvaluationResult {
    strategy: string;
    signals: StrategySignal[];
    candleCount: number;
    metadata?: Record<string, unknown>;
}
