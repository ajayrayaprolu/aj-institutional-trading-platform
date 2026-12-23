//==========================================================
// File :src\strategyBuilder\customstrategies\AJIndicatorStrategy.ts
// Its an AJInstitutionalStrategy file for Historical AJ strategy entry point
//===========================================================

import {
    AJDecisionStrategyEngine
} from "./AJDecisionStrategyEngine";

import type {
    AJIndicatorPayload,
    AJIndicatorResult
} from "../../indicators/AJIndicator/AJTypes";

export interface AJIndicatorStrategyInput {
    payload: AJIndicatorPayload;
}

export interface AJIndicatorStrategyOutput {
    strategy: "AJ_INDICATOR";
    result: AJIndicatorResult;
}

export function runAJIndicatorStrategy(
    input: AJIndicatorStrategyInput
): AJIndicatorStrategyOutput {
    const engine = new AJDecisionStrategyEngine();

    const result = engine.evaluate(input.payload);

    return {
        strategy: "AJ_INDICATOR",
        result
    };
}