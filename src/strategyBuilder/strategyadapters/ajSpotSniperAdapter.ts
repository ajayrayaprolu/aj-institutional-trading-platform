//==============================================================
// File : src/strategyBuilder/strategyadapters/ajSpotSniperAdapter.ts
//===================================================================

import {
    runAJSniperStrategy,
    type AJSniperStrategyInput
} from "../customstrategies/AJSniperStrategyEngine";

import type {
    StrategyEvaluationResult,
    StrategySignal
} from "../strategytypes/StrategyIndicatorResult";

export function calculateAJSpotSniper(
    input: AJSniperStrategyInput
): StrategyEvaluationResult {
    const output = runAJSniperStrategy(input);

    const signals: StrategySignal[] = [];

    for (const trade of output.result.trades) {
        for (const event of trade.events) {
            const eventType = String(event.type).toUpperCase();

            let direction: StrategySignal["direction"];

            if (eventType === "ENTRY" || eventType === "RE_ENTRY") {
                direction = "BUY";
            } else if (
                eventType.includes("EXIT") ||
                eventType.includes("SL") ||
                eventType.includes("TP") ||
                eventType.includes("SESSION_END")
            ) {
                direction = "EXIT";
            } else {
                direction = "NONE";
            }

            const candle = input.candles[event.idx];

            signals.push({
                candleIndex: event.idx,
                time: Number(candle?.time ?? trade.time),
                direction,
                price: event.price,
                reason: eventType
            });
        }
    }

    signals.sort((a, b) =>
        a.candleIndex - b.candleIndex
    );

    return {
        strategy: "AJ_SPOT_SNIPER",
        candleCount: output.candleCount,
        signals,
        metadata: {
            index: output.index,
            settings: output.settings,

            // Keep the original result intact.
            // Do not convert RUNNING trades into generic closed trades.
            sniperResult: output.result
        }
    };
}
