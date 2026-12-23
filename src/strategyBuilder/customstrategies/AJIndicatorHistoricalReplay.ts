//======================================================================
// Sequential AJ Indicator historical replay.
//
// ISOLATION: this module runs ONLY inside AJIndicatorReplay.worker.ts.
// A Web Worker has its own module instances, so every static cache used
// by the AJ engine (PaperPosition, StateMachine, zone cache, plan lock,
// pipeline trace, RuntimeParameters, SmartTradeSync, index bias) is a
// private copy. The live chart's copies are never read or written.
//======================================================================
import type { Candle } from "../../types/Candle";
import type { RuntimeContext } from "../../runtime/RuntimeContext";
import { EngineState } from "../../core/EngineState";
import { AJConstants } from "../../indicators/AJIndicator/AJConstants";
import { AJRuntimeContextBuilder } from "../../indicators/AJIndicator/AJRuntimeContextBuilder";
import { AJPayloadBuilder } from "../../indicators/AJIndicator/AJPayloadBuilder";
import { AJDecisionEngine } from "../../indicators/AJIndicator/AJDecisionEngine";
import { PaperPosition, type PaperTrade } from "../../indicators/AJIndicator/engines/Execution/PaperPosition";
import type { AJReplayExitReason, AJReplayRequest, AJReplayResult, AJReplayTrade } from "./AJIndicatorReplayTypes";

const CHART_ID = "AJ_HISTORICAL_REPLAY";
const WARMUP_BARS = 50;
const IST_OFFSET = 19800;

const istDay = (seconds: number) => Math.floor((seconds + IST_OFFSET) / 86400);

/** Seconds, ascending, one candle per timestamp, finite prices only. */
function prepareCandles(input: Candle[]): Candle[] {
    const byTime = new Map<number, Candle>();
    for (const c of input) {
        const time = c.time > 1e12 ? Math.floor(c.time / 1000) : c.time;
        if (![time, c.open, c.high, c.low, c.close].every(Number.isFinite)) continue;
        byTime.set(time, { ...c, time });
    }
    return [...byTime.values()].sort((a, b) => a.time - b.time);
}

export function runAJIndicatorHistoricalReplay(
    request: AJReplayRequest,
    onProgress?: (done: number, total: number) => void
): AJReplayResult {
    if (typeof window !== "undefined") {
        throw new Error("AJ replay must run inside its Web Worker so it cannot touch live AJ state.");
    }

    const candles = prepareCandles(request.candles);
    const symbol = request.symbol.trim();
    if (!symbol) throw new Error("AJ Indicator replay requires a symbol.");
    if (candles.length <= WARMUP_BARS) {
        throw new Error(`AJ Indicator replay needs more than ${WARMUP_BARS} candles; received ${candles.length}.`);
    }

    const { capital, quantity, feePct } = request;
    const engine = new AJDecisionEngine();

    const history: Candle[] = [];       // grows one bar per step, so no future bar is reachable
    const trades: AJReplayTrade[] = [];
    const equity: number[] = [];
    const drawdown: number[] = [];
    const stateCounts: Record<string, number> = {};
    let open: AJReplayTrade | null = null;
    let handled: PaperTrade | undefined;
    let state: EngineState = EngineState.SCAN;
    let skippedStalePlans = 0;
    let realized = 0;
    let peak = capital;
    let maxDrawdown = 0;
    let day = Number.NaN;
    let dayHigh = 0;
    let dayLow = 0;

    const netPnl = (trade: AJReplayTrade, exit: number) =>
        (exit - trade.entryPrice) * trade.direction * quantity -
        (trade.entryPrice + exit) * quantity * feePct / 100;

    for (let index = 0; index < candles.length; index += 1) {
        const candle = candles[index];
        history.push(candle);

        if (istDay(candle.time) !== day) {
            day = istDay(candle.time);
            dayHigh = candle.high;
            dayLow = candle.low;
        } else {
            dayHigh = Math.max(dayHigh, candle.high);
            dayLow = Math.min(dayLow, candle.low);
        }

        if (index >= WARMUP_BARS) {
            const previous = history[index - 1];
            const runtime: RuntimeContext = {
                chartId: CHART_ID, symbol, timeframe: request.timeframe, datasource: request.broker,
                candles: history, current: candle, previous, barIndex: index, timestamp: candle.time,
                open: candle.open, high: candle.high, low: candle.low, close: candle.close,
                volume: candle.volume ?? 0, currentPrice: candle.close,
                // The live chart supplies no position data; PaperPosition tracks the trade.
                tradeDirection: 0, entryPrice: 0, stopLoss: 0, slPrice: 0,
                takeProfit1: 0, takeProfit2: 0, takeProfit3: 0, tp1: 0, tp2: 0, tp3: 0,
                positionSize: 0, positionOpen: false, inPosition: false, positionSide: 0,
                unrealizedPnL: 0, realizedPnL: 0,
                atr: 0, riskATR: 0, slBuffer: AJConstants.SL_BUFFER,
                tp1RR: AJConstants.TP1_RR, tp2RR: AJConstants.TP2_RR, tp3RR: AJConstants.TP3_RR,
                isOptionsMode: false, isOptionChart: false, isMirrorOptionChart: false,
                underlying: request.underlying, expiry: "", strike: 0,
                strikeStep: AJConstants.DEFAULT_STRIKE_STEP, currentOptionType: "",
                greekExecOk: true, greekOptionMode: false,
                enableAITradeSafety: false, enableAISMCMode: false, tradeLifecycleLocked: false,
                useVWAP: true, useCVD: true,
                sessionName: "HISTORICAL", sessionOpen: true,
                sessionHigh: dayHigh, sessionLow: dayLow, dayHigh, dayLow,
                marketOpen: true, marketClose: false,
                exchange: symbol.includes(":") ? symbol.split(":")[0] : "",
                broker: request.broker, accountId: "HISTORICAL_REPLAY", currency: "INR",
                tickSize: 0.05, lotSize: 1, pointValue: 1, pricePrecision: 2, quantityPrecision: 0,
                orderId: "", orderActive: false, orderFilled: false, orderCancelled: false,
                state, engineState: state
            };

            const ajRuntime = AJRuntimeContextBuilder.build(runtime);
            const payload = AJPayloadBuilder.build(runtime, ajRuntime);
            const inputs = payload.stateInputs as typeof payload.stateInputs & { isAdvCryptoSymbol?: boolean };
            const intraday = !inputs.isAdvCryptoSymbol;
            // The same key the decision engine uses (the context builder sets it to the symbol).
            const key = ajRuntime.chartId ?? ajRuntime.symbol ?? "GLOBAL";

            // 1. Exit first, before the engine can release its paper trade.
            if (open) {
                const check = PaperPosition.check(key, history, { closeOnNewDay: intraday });
                const newDay = intraday && istDay(candle.time) !== istDay(open.entryTime);
                if (check.exit || newDay) {
                    const long = open.direction > 0;
                    let reason: AJReplayExitReason = check.reason === "NONE" ? "NEW_DAY" : check.reason;
                    let price = candle.close;
                    let time = candle.time;
                    if (newDay) {
                        // Square off at the last close of the entry day.
                        reason = "NEW_DAY";
                        price = previous.close;
                        time = previous.time;
                    } else if (reason === "STOPLOSS") {
                        // A gap through the stop fills at the open.
                        price = long ? Math.min(candle.open, open.stopLoss) : Math.max(candle.open, open.stopLoss);
                    } else if (reason === "TP3") {
                        price = long ? Math.max(candle.open, open.tp3) : Math.min(candle.open, open.tp3);
                    }
                    open.tp1Hit = !newDay && check.tp1Hit;
                    open.tp2Hit = !newDay && check.tp2Hit;
                    open.exitReason = reason;
                    open.exitPrice = price;
                    open.exitTime = time;
                    open.pnl = netPnl(open, price);
                    realized += open.pnl;
                    open = null;
                } else {
                    open.tp1Hit = check.tp1Hit;
                    open.tp2Hit = check.tp2Hit;
                }
            }

            // 2. Production decision logic on this closed bar.
            const result = engine.evaluate(payload);
            const lifecycle = String(result.lifecycleState);
            state = lifecycle as EngineState;
            stateCounts[lifecycle] = (stateCounts[lifecycle] ?? 0) + 1;

            // 3. Entry: the engine has just started a new paper trade.
            const paper = PaperPosition.get(key);
            if (paper && paper !== handled) {
                handled = paper;
                const fill = candle.close;
                const valid = paper.dir > 0
                    ? paper.sl < fill && fill < paper.tp3
                    : paper.tp3 < fill && fill < paper.sl;
                if (valid && !open) {
                    open = {
                        id: trades.length + 1, direction: paper.dir,
                        entryTime: candle.time, entryPrice: fill, planEntry: paper.entry,
                        stopLoss: paper.sl, tp1: paper.tp1, tp2: paper.tp2, tp3: paper.tp3,
                        tp1Hit: false, tp2Hit: false,
                        exitTime: candle.time, exitPrice: fill, exitReason: "OPEN", pnl: 0
                    };
                    trades.push(open);
                } else {
                    skippedStalePlans += 1;
                }
            }
        }

        // 4. Mark-to-market equity and drawdown.
        if (open) {
            open.exitTime = candle.time;
            open.exitPrice = candle.close;
            open.pnl = netPnl(open, candle.close);
        }
        const value = capital + realized + (open ? open.pnl : 0);
        peak = Math.max(peak, value);
        maxDrawdown = Math.max(maxDrawdown, peak - value);
        equity.push(value);
        drawdown.push(peak - value);

        if (onProgress && (index % 100 === 0 || index === candles.length - 1)) {
            onProgress(index + 1, candles.length);
        }
    }

    const closed = trades.filter(t => t.exitReason !== "OPEN");
    const wins = closed.filter(t => t.pnl > 0);
    const grossWin = wins.reduce((sum, t) => sum + t.pnl, 0);
    const grossLoss = -closed.filter(t => t.pnl < 0).reduce((sum, t) => sum + t.pnl, 0);
    const months = new Map<string, { month: string; trades: number; pnl: number }>();
    for (const t of closed) {
        const month = new Date((t.exitTime + IST_OFFSET) * 1000).toISOString().slice(0, 7);
        const row = months.get(month) ?? { month, trades: 0, pnl: 0 };
        row.trades += 1;
        row.pnl += t.pnl;
        months.set(month, row);
    }

    return {
        candles, trades, closedTrades: closed.length,
        netPnl: realized, openPnl: open ? open.pnl : 0,
        winRate: closed.length ? wins.length / closed.length * 100 : 0,
        profitFactor: grossLoss ? grossWin / grossLoss : grossWin ? Infinity : 0,
        maxDrawdown, equity, drawdown, monthly: [...months.values()],
        warmupBars: WARMUP_BARS, skippedStalePlans, stateCounts, source: request.broker
    };
}
