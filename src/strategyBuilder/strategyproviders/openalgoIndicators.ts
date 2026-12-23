//===================================================================
// File : src/strategyBuilder/strategyproviders/openalgoIndicators.ts
//====================================================================

import {
    getStrategyIndicator,
    getSupportedStrategyIndicators
} from "../strategyIndicatorRegistry";

import type {
    StrategyIndicatorDefinition,
    StrategyIndicatorContext
} from "../strategytypes/StrategyIndicatorTypes";

import {
    calculateOpenAlgoIndicator
} from "../strategyadapters/openalgoIndicatorAdapter";

export function getOpenAlgoIndicators(): StrategyIndicatorDefinition[] {
    return getSupportedStrategyIndicators()
        .filter(id => ![
            "Open",
            "High",
            "Low",
            "Close",
            "Volume"
        ].includes(id))
        .map(id => {
            const definition = getStrategyIndicator(id);

            return {
                id,
                name: definition.label,
                category: "OpenAlgo",
                outputs: definition.outputs,
                calculate: (context: StrategyIndicatorContext) =>
                    calculateOpenAlgoIndicator(id, context)
            };
        });
}

export function getOpenAlgoIndicator(
    id: string
): StrategyIndicatorDefinition | undefined {
    return getOpenAlgoIndicators().find(item => item.id === id);
}