import type { Candle } from "../../types/Candle";
import type { RuntimeContext } from "../../runtime/RuntimeContext";
import { AJRuntimeContextBuilder } from "../../indicators/AJIndicator/AJRuntimeContextBuilder";
import { AJPayloadBuilder } from "../../indicators/AJIndicator/AJPayloadBuilder";
import { AJDecisionEngine } from "../../indicators/AJIndicator/AJDecisionEngine";
import type { AJIndicatorResult } from "../../indicators/AJIndicator/AJTypes";

export interface AJIndicatorHistoricalReplayOptions {
    candles: Candle[];
    symbol: string;
    timeframe: string;
    chartId?: string;
    datasource?: string;
    exchange?: string;
    broker?: string;
    accountId?: string;
    positionSize?: number;
}

export interface AJIndicatorHistoricalReplayBar {
    index: number;
    candle: Candle;
    result: AJIndicatorResult;
}

export interface AJIndicatorHistoricalReplayOutput {
    strategy: "AJ_INDICATOR";
    chartId: string;
    symbol: string;
    timeframe: string;
    bars: AJIndicatorHistoricalReplayBar[];
}

export function runAJIndicatorHistoricalReplay(
    options: AJIndicatorHistoricalReplayOptions
): AJIndicatorHistoricalReplayOutput {
    if (!options || !Array.isArray(options.candles) || options.candles.length === 0) {
        throw new Error("AJ Indicator historical replay requires candles.");
    }
    const symbol = options.symbol?.trim();
    if (!symbol) throw new Error("AJ Indicator historical replay requires a symbol.");

    const chartId = options.chartId ??
        `AJ_BACKTEST_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const engine = new AJDecisionEngine();
    const bars: AJIndicatorHistoricalReplayBar[] = [];

    for (let index = 0; index < options.candles.length; index += 1) {
        const candle = options.candles[index];
        const candles = options.candles.slice(0, index + 1);
        const previous = candles.length > 1 ? candles[candles.length - 2] : candle;
        const runtime = {
            chartId,
            symbol,
            timeframe: options.timeframe,
            datasource: options.datasource ?? "HISTORICAL",
            candles,
            current: candle,
            previous,
            barIndex: index,
            timestamp: candle.time,
            open: candle.open,
            high: candle.high,
            low: candle.low,
            close: candle.close,
            volume: candle.volume ?? 0,
            tradeDirection: 0,
            entryPrice: 0,
            stopLoss: 0,
            slPrice: 0,
            targets: [],
            currentPrice: candle.close,
            positionSize: options.positionSize ?? 1,
            positionOpen: false,
            inPosition: false,
            atr: 0,
            riskReward: 0,
            riskAmount: 0,
            optionSymbol: "",
            optionType: "",
            optionStrike: 0,
            optionExpiry: "",
            optionMode: false,
            delta: 0,
            gamma: 0,
            theta: 0,
            vega: 0,
            iv: 0,
            aiEnabled: false,
            smcEnabled: false,
            safeMode: false,
            lifecycleLocked: false,
            vwapEnabled: true,
            cvdEnabled: true,
            session: "",
            sessionName: "",
            exchange: options.exchange ?? "NSE",
            broker: options.broker ?? "HISTORICAL",
            accountId: options.accountId ?? "AJ_BACKTEST",
            currency: "INR",
            tickSize: 0.05,
            lotSize: 1,
            pointValue: 1,
            precision: 2,
            orderId: "",
            orderType: "",
            orderSide: "",
            orderStatus: "",
            quantity: options.positionSize ?? 1,
            averagePrice: 0,
            unrealizedPnL: 0,
            realizedPnL: 0,
            state: "SCAN",
            engineState: "SCAN",
            metadata: { historicalReplay: true }
        } as unknown as RuntimeContext;

        (runtime as any).isHistoricalReplay = true;
        const ajRuntime = AJRuntimeContextBuilder.build(runtime);
        (ajRuntime as any).isHistoricalReplay = true;
        const payload = AJPayloadBuilder.build(runtime, ajRuntime);
        (payload.runtime as any).isHistoricalReplay = true;
        (payload.ajRuntime as any).isHistoricalReplay = true;

        const result = engine.evaluate(payload);
        bars.push({ index, candle, result });
    }

    return { strategy: "AJ_INDICATOR", chartId, symbol, timeframe: options.timeframe, bars };
}
