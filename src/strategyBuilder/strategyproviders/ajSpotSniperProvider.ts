//====================================================================
//File : src/strategyBuilder/strategyproviders/ajSpotSniperProvider.ts
//====================================================================

import {
    calculateAJSpotSniper
} from "../strategyadapters/ajSpotSniperAdapter";

import type {
    AJSniperStrategyInput
} from "../customstrategies/AJSniperStrategyEngine";

export const ajSpotSniperProvider = {
    id: "AJ_SPOT_SNIPER",
    name: "AJ Spot Sniper",
    category: "Custom Strategy",
    historicalSupported: true,

    calculate(input: AJSniperStrategyInput) {
        return calculateAJSpotSniper(input);
    }
};