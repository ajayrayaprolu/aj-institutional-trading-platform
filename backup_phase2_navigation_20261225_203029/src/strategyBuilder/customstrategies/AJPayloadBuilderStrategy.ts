//========================================================================
// File : src/strategyBuilder/customstrategies/AJPayloadBuilderStrategy.ts
//=========================================================================
import {
    runAJIndicatorStrategy
} from "./AJIndicatorStrategy";

import type {
    AJIndicatorPayload
} from "../../indicators/AJIndicator/AJTypes";

/**
 * Strategy Builder entry point for an already-built AJ payload.
 *
 * This does not construct historical runtime inputs.
 * The caller must supply a complete AJIndicatorPayload.
 */
export function runAJPayloadBuilderStrategy(
    payload: AJIndicatorPayload
) {
    return runAJIndicatorStrategy({ payload });
}