//==================================================================
// File : src/strategyBuilder/strategyproviders/standaloneIndicators.ts
//=====================================================================
import {
    getStrategyIndicator,
    getSupportedStrategyIndicators
} from "../strategyIndicatorRegistry";

import type {
    StrategyIndicatorDefinition,
    StrategyIndicatorContext
} from "../strategytypes/StrategyIndicatorTypes";

import {
    calculateStandaloneIndicator
} from "../strategyadapters/standaloneIndicatorAdapter";

const PRICE_SERIES = new Set([
    "Open",
    "High",
    "Low",
    "Close",
    "Volume"
]);

export function getStandaloneIndicators(): StrategyIndicatorDefinition[] {
    return getSupportedStrategyIndicators()
        .filter(id => PRICE_SERIES.has(id))
        .map(id => {
            const definition = getStrategyIndicator(id);

            return {
                id,
                name: definition.label,
                category: "Price Action",
                outputs: definition.outputs,
                calculate: (context: StrategyIndicatorContext) =>
                    calculateStandaloneIndicator(id, context)
            };
        });
}

export function getStandaloneIndicator(
    id: string
): StrategyIndicatorDefinition | undefined {
    return getStandaloneIndicators().find(item => item.id === id);
}