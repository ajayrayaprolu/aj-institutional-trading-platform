//============================================================
// File: src/strategyBuilder/customstrategies/AJSniperStrategyEngine.ts
// Purpose: Historical Strategy Builder integration for AJ Spot Sniper.
// Uses the existing AJSpotSniper calculation engine.
// Does not modify or depend on live chart settings.
//============================================================

import type { AJCandle, AJSpotSniperSettings, SniperResult } from "../../indicators/AJSpotSniper/AJSpotSniperTypes";

import {
    DEFAULT_AJ_SPOT_SNIPER_SETTINGS
} from "../../indicators/AJSpotSniper/AJSpotSniperTypes";

import {
    analyzeSniper
} from "../../indicators/AJSpotSniper/AJSniperEngine";

import {
    normalizeCandles
} from "../../indicators/AJSpotSniper/AJSpotSniperMath";

export interface AJSniperStrategyInput {
    candles: readonly AJCandle[];
    index: string;
    settings?: Partial<AJSpotSniperSettings>;
    gate?: (candleIndex: number) => boolean;
}

export interface AJSniperStrategyOutput {
    strategy: "AJ_SPOT_SNIPER";
    index: string;
    candleCount: number;
    settings: AJSpotSniperSettings;
    result: SniperResult;
}

/**
 * Executes AJ Spot Sniper against historical candles.
 *
 * The original Sniper engine remains the single source of truth
 * for entries, exits, targets, stop-losses and re-entries.
 *
 * Open trades are deliberately preserved as RUNNING trades.
 * This wrapper does not force-close them on the final candle.
 */
export function runAJSniperStrategy(
    input: AJSniperStrategyInput
): AJSniperStrategyOutput {

    const candles = normalizeCandles(input.candles);

    if (candles.length < 30) {
        throw new Error(
            `AJ Sniper requires at least 30 historical candles. Received: ${candles.length}.`
        );
    }

    const settings: AJSpotSniperSettings = {
        ...DEFAULT_AJ_SPOT_SNIPER_SETTINGS,
        ...(input.settings ?? {})
    };

    const index = String(input.index || "NIFTY").toUpperCase();

    const result = analyzeSniper(
        candles,
        index,
        settings,
        input.gate ?? (() => true)
    );

    return {
        strategy: "AJ_SPOT_SNIPER",
        index,
        candleCount: candles.length,
        settings,
        result
    };
}
