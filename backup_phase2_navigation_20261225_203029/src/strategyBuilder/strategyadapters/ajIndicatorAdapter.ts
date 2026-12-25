//==================================================================
// File : src/strategyBuilder/strategyadapters/ajIndicatorAdapter.ts
//==================================================================

import {
    runAJIndicatorStrategy
} from "../customstrategies/AJIndicatorStrategy";

import type {
    AJIndicatorPayload
} from "../../indicators/AJIndicator/AJTypes";

export function calculateAJIndicator(
    payload: AJIndicatorPayload
) {
    return runAJIndicatorStrategy({ payload });
}