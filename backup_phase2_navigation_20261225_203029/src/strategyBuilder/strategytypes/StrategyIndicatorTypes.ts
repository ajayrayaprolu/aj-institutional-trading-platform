//==================================================================
// File: src\strategyBuilder\strategytypes\StrategyIndicatorTypes.ts
//==================================================================

import type { StrategyCandle } from "./StrategyCandle";

export type StrategyIndicatorValue = number | null;

export interface StrategyIndicatorContext {
    candles: readonly StrategyCandle[];
    period?: number;
    parameters?: Record<string, number | string | boolean>;
}

export interface StrategyIndicatorSeries {
    name: string;
    values: StrategyIndicatorValue[];
}

export interface StrategyIndicatorResult {
    indicator: string;
    series: StrategyIndicatorSeries[];
    candleCount: number;
}

export interface StrategyIndicatorDefinition {
    id: string;
    name: string;
    category: string;
    description?: string;

    outputs: string[];

    calculate: (
        context: StrategyIndicatorContext
    ) => StrategyIndicatorResult;
}
