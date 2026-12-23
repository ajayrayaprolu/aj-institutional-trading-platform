//==========================================================================
// File : src/strategyBuilder/strategyadapters/standaloneIndicatorAdapter.ts
//===========================================================================
import {
    calculateStrategyIndicator,
    getStrategyIndicator,
    getStrategyIndicatorOutputs
} from "../strategyIndicatorRegistry";

import type {
    StrategyIndicatorContext,
    StrategyIndicatorResult
} from "../strategytypes/StrategyIndicatorTypes";

export function calculateStandaloneIndicator(
    id: string,
    context: StrategyIndicatorContext
): StrategyIndicatorResult {
    const definition = getStrategyIndicator(id);
    const period = context.period ?? definition.defaultPeriod;

    const calculated = calculateStrategyIndicator(
        id,
        [...context.candles],
        period
    );

    const outputs = getStrategyIndicatorOutputs(id);

    return {
        indicator: id,
        candleCount: context.candles.length,
        series: outputs.map(output => ({
            name: output,
            values: (calculated[output] ?? []).map(value =>
                Number.isFinite(value) ? value : null
            )
        }))
    };
}