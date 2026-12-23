//=====================================================================
// File : src/strategyBuilder/strategyproviders/ajIndicatorProvider.ts
//=====================================================================

import {
    calculateAJIndicator
} from "../strategyadapters/ajIndicatorAdapter";

import type {
    AJIndicatorPayload
} from "../../indicators/AJIndicator/AJTypes";

export const ajIndicatorProvider = {
    id: "AJ_INDICATOR",
    name: "AJ Indicator",
    category: "Custom Strategy",

    // This adapter accepts an existing runtime payload.
    // It does not claim that historical candle replay is implemented.
    historicalSupported: false,

    calculate(payload: AJIndicatorPayload) {
        return calculateAJIndicator(payload);
    }
};