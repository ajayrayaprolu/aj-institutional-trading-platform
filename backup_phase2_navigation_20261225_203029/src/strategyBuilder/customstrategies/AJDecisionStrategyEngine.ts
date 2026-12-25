//==========================================================================
// File : src/strategyBuilder/customstrategies/AJDecisionStrategyEngine.ts
//===========================================================================

import { AJIndicator } from "../../indicators/AJIndicator/AJIndicator";

import type {
    AJIndicatorPayload,
    AJIndicatorResult
} from "../../indicators/AJIndicator/AJTypes";

export class AJDecisionStrategyEngine {
    private readonly indicator = new AJIndicator();

    evaluate(payload: AJIndicatorPayload): AJIndicatorResult {
        if (!payload || !payload.runtime || !payload.ajRuntime) {
            throw new Error(
                "AJ Indicator requires a valid runtime and AJ runtime payload."
            );
        }

        return this.indicator.calculate(payload);
    }
}
