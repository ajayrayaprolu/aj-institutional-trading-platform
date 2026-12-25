//========================================================================
// File : src/strategyBuilder/strategyadapters/openalgoIndicatorAdapter.ts
//========================================================================
import {
    calculateStrategyIndicator,
    getStrategyIndicator,
    getStrategyIndicatorOutputs,
    getSupportedStrategyIndicators
} from "../strategyIndicatorRegistry";

import type {
    StrategyIndicatorContext,
    StrategyIndicatorResult
} from "../strategytypes/StrategyIndicatorTypes";

const PRICE_SERIES = new Set([
    "Open",
    "High",
    "Low",
    "Close",
    "Volume"
]);

export function isOpenAlgoStrategyIndicator(id: string): boolean {
    return getSupportedStrategyIndicators().includes(id) &&
        !PRICE_SERIES.has(id);
}

export function calculateOpenAlgoIndicator(
    id: string,
    context: StrategyIndicatorContext
): StrategyIndicatorResult {
    if (!isOpenAlgoStrategyIndicator(id)) {
        throw new Error(
            `Indicator "${id}" is not registered as an OpenAlgo numeric indicator.`
        );
    }

    const definition = getStrategyIndicator(id);
    const period = context.period ?? definition.defaultPeriod;

    const calculated = calculateStrategyIndicator(
        id,
        [...context.candles],
        period
    );

    return {
        indicator: id,
        candleCount: context.candles.length,
        series: getStrategyIndicatorOutputs(id).map(output => ({
            name: output,
            values: (calculated[output] ?? []).map(value =>
                Number.isFinite(value) ? value : null
            )
        }))
    };
}