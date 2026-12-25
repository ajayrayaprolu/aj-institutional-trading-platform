/****************************************************************************************
// File : src/indicators/AJIndicator/AJDecisionEngine.ts
 * AJDecisionEngine.ts
 *
 * Purpose:
 * Central orchestration pipeline for the AJ Institutional Indicator.
 * Coordinates every engine in the frozen AJ v2 architecture while keeping
 * each engine responsible for a single concern.
 *
 * Responsibility:
 * - Execute engines in pipeline order
 * - Pass runtime context between engines
 * - Collect engine outputs
 * - Build the final AJIndicatorResult
 *
 * This class DOES NOT perform trading calculations directly.
 * All business logic belongs inside the individual engines.
 *
 * AJ v2 Pipeline
 * ===================
 * Runtime Context
 *      │
 *      ▼
 * Context
 *      │
 *      ▼
 * Market State
 *      │
 *      ▼
 * Order Flow
 *      │
 *      ▼
 * Market Structure
 *      │
 *      ▼
 * Liquidity
 *      │
 *      ▼
 * Order Block
 *      │
 *      ▼
 * Trend
 *      │
 *      ▼
 * Price Action
 *      │
 *      ▼
 * Momentum
 *      │
 *      ▼
 * Volatility
 *      │
 *      ▼
 * Multi-Timeframe
 *      │
 *      ▼
 * Risk Qualification
 *      │
 *      ▼
 * Confidence
 *      │
 *      ▼
 * Authority
 *      │
 *      ▼
 * State Machine
 *      │
 *      ▼
 * Execution
 ****************************************************************************************/

import type {
    AJContextResult,
    AJIndicatorPayload,
    AJIndicatorResult
} from "./AJTypes";
import type { AJRuntimeContext } from "./AJRuntimeContext";

import { AJContextEngine } from "./AJContextEngine";
import { ConfidenceEngine } from "./engines/Confidence";
import { AIEngine } from "./ai/AIEngine";
import { SMCEngine } from "./smc/SMCEngine";
import { EngineState } from "./core/EngineState";
import { StateMachine } from "./core/StateMachine";
import { ExecutionAuthority } from "./engines/Authority";
import { ExecutionEngine } from "./engines/Execution/ExecutionEngine";
import { PaperPosition } from "./engines/Execution/PaperPosition";
import { AJExecutionEngine } from "./AJExecutionEngine";
import { evaluateEntryFilters } from "./filters/EntryFilters";
import type { ExecutionContext } from "./engines/Execution/ExecutionTypes";
import { OptionRecommendation } from "./options/OptionRecommendation";
import { AJDashboardAdapter } from "../../dashboard/AJDashboardAdapter";
import { AJPipelineTrace } from "./debug/AJPipelineTrace";
import { AJLoggingGate } from "./debug/AJLoggingGate";
import type { AJDecisionSnapshot } from "./debug/AJDecisionSnapshot";
import { AJDebugBuilder } from "./debug/AJDebugBuilder";
import { RuntimeParameters } from "../../runtime/config/RuntimeParameters";
import { AJRuntimeParameters } from "./config/AJRuntimeParameters";
import { CryptoScoreEngine } from "./crypto/CryptoScoreEngine";
import { SmartTradeSyncEngine } from "../../runtime/sync/SmartTradeSyncEngine";
import { RiskQualificationEngine } from "./engines/RiskQualification";

type AJContextPipelineResult = AJContextResult & {
    structureScore?: number;
    liquidityScore?: number;
    volatilityScore?: number;
    volatilityState?: string;
    trendScore?: number;
    momentumScore: number;
    institutionalScore?: number;
    overallScore: number;
    emaScore?: number;
    vwapScore?: number;
    orderFlowScore?: number;
    insideBarScore?: number;
    boostScore?: number;
    bosBull?: boolean;
    bosBear?: boolean;
    chochBull?: boolean;
    chochBear?: boolean;
    liquidityGrabConfirmed?: boolean;
    emaBull?: boolean;
    emaBear?: boolean;
    vwapBull?: boolean;
    vwapBear?: boolean;
    cvdBull?: boolean;
    cvdBear?: boolean;
    retailTrap?: string;
    marketRegime?: string;
    marketState?: string;
};

type AJRuntimePipelineContext = AJRuntimeContext & {
    requestedTradeEngineMode?: string;
    effectiveCalculationMode?: string;
    intelligentModeEnabled?: boolean;
    intelligentModeReason?: string;
    intelligentMarketRegime?: string;
    showRRPosition?: boolean;
    dashboardDirection?: number;
    decisionSnapshot?: AJDecisionSnapshot;
};

type LockedTradePlan = {
    entryPrice: number;
    slPrice: number;
    tp1: number;
    tp2: number;
    tp3: number;
    entryBarIndex: number;
};

type LastTradeSnapshot = {
    entryPrice: number;
    stopLoss: number;
    tp1: number;
    tp2: number;
    tp3: number;
    optionSymbol: string;
    direction: number;
    entryBarIndex: number;
};

type TradeManagementView = {
    tp1Hit?: boolean;
    tp2Hit?: boolean;
    tp3Hit?: boolean;
    stopLossHit?: boolean;
    trailingActive?: boolean;
    trailingStop?: number | null;
    trailingMode?: string;
    reEntryPrice?: number | null;
    reEntryStopLoss?: number | null;
    reentryAllowed?: boolean;
    showRRPosition?: boolean;
};

type ExecutionManagementFields = {
    reentryAllowed?: boolean;
    reentryTriggered?: boolean;
    reentryPrice?: number;
    reEntryStopLoss?: number;
    trailingStop?: number;
    trailingMode?: string;
    trailingActive?: boolean;
};

const isActiveZone = (zone: unknown): boolean =>
    typeof zone === "object" &&
    zone !== null &&
    "active" in zone &&
    (zone as { active?: unknown }).active === true;

//=========================================================================================

export class AJDecisionEngine {

    //--------------------------------------------------
    // CORE PIPELINE ENGINES
    //--------------------------------------------------

    /**
     * Stage 1
     * Context / Legacy compatibility
     */
    private readonly contextEngine =
        new AJContextEngine();

    /**
     * Stage 2
     * AI Decision Engine
     */
    private readonly aiEngine =
        new AIEngine();

    /**
     * Stage 3
     * SMC Decision Engine
     */
    private readonly smcEngine =
        new SMCEngine();

    /**
     * Stage 4
     * Execution Authority
     */
    private readonly authorityEngine =
        new ExecutionAuthority();

	/**
     * Stage 5
     * Pine-compatible lifecycle state machine
     */
    private readonly stateMachine =
        new StateMachine();

    /**
     * Stage 6
     * Execution planning engine
     */
    private readonly executionEngine =
        new ExecutionEngine();
		
	private static mgmtViewByKey: Record<string, TradeManagementView> = {};

    private readonly ajExecutionEngine =
        new AJExecutionEngine();

    private readonly cryptoScoreEngine =
        new CryptoScoreEngine();
    //--------------------------------------------------
    // TRADE PLAN LOCK
    //
    // Once a trade is ARMED, entry/SL/TP1-3 must freeze at
    // the price they were computed at that moment - not keep
    // re-deriving from the live price every cycle. Without
    // this, every candle silently redraws the trade plan,
    // which is why entries/levels and the AJ Advisory verdict
    // (which reads the same live-recomputed state) kept
    // changing on every tick instead of holding a locked plan
    // until the trade reaches SCAN/CLOSED again.
    //--------------------------------------------------

	private static tradePlanLock: Record<string, LockedTradePlan> = {};
	
	/**
	* Last executed trade snapshot.
	*
	* This is intentionally separate from tradePlanLock.
	*
	* tradePlanLock:
	*   controls the ACTIVE trade plan.
	*
	* lastTradeSnapshot:
	*   preserves the last executed trade's ENTRY / SL / TP1-3
	*   after the lifecycle reaches CLOSED/LOCKED.
	*
	* The dashboard must continue displaying this snapshot until
	* another trade is actually executed.
	*/
	private static lastTradeSnapshot: Record<string, LastTradeSnapshot> = {};

     //--------------------------------------------------
    // EVALUATE
    //--------------------------------------------------

    evaluate(
        payload: AJIndicatorPayload
    ): AJIndicatorResult {

	AJLoggingGate.log(
		"AJDecisionEngine.evaluate()",
		payload.ajRuntime.symbol,
		payload.ajRuntime.barIndex
	);
        //--------------------------------------------------
        // PIPELINE TRACE
        //--------------------------------------------------
        
        const traceId =
            payload.ajRuntime.chartId ??
            payload.ajRuntime.symbol ??
            "GLOBAL";
        
        AJPipelineTrace.begin(
            traceId,
            {
                symbol: payload.ajRuntime.symbol,
                timeframe: payload.ajRuntime.timeframe,
                chartId: payload.ajRuntime.chartId,
                tradeMode:
                    payload.ajRuntime.tradeEngineMode ??
                    "SCORE"
            }
        );
        
        //--------------------------------------------------
        // MODE TRACE
        //
        // Mode is resolved after canonical ContextResult
        // creation below. Do not reference the decision
        // before it exists.
        //--------------------------------------------------
		
		//--------------------------------------------------
		// RV-CTX-CANONICAL
		// Canonical ContextResult creation + typed rich view
		//--------------------------------------------------
		
		const contextResult =
            this.contextEngine.evaluate(
                payload.contextInputs,
                payload.scoreInputs
            ) as unknown as AJContextPipelineResult;

        const context = contextResult;
        const runtimeCompat =
            payload.ajRuntime as AJRuntimePipelineContext;
        const stateInputsCompat =
            payload.stateInputs as typeof payload.stateInputs & {
                isAdvCryptoSymbol?: boolean;
            };
		
		//--------------------------------------------------
		// RV-07E
		// CANONICAL PAYLOAD NORMALIZATION
		//
		// Replace the runtime placeholder carried by the
		// transport payload with the evaluated market
		// direction produced by ContextEngine.
		//
		// Only normalize fields that belong to the
		// ConfidenceInput contract.
		//--------------------------------------------------
		
		payload.scoreInputs.tradeDirection =
			contextResult.tradeDirectionFinal;

		//--------------------------------------------------
		// RV-07F
		// CANONICAL DIRECTION SYNC
		//
		// RV-07E above normalizes payload.scoreInputs only.
		// payload.tradeDirectionFinal is the field actually
		// read by AI Engine, Authority Engine, State Machine
		// and the final router output later in this function.
		// Sync it here so every downstream stage sees the
		// same canonical value produced by ContextEngine.
		//--------------------------------------------------

		payload.tradeDirectionFinal =
			contextResult.tradeDirectionFinal;

        //--------------------------------------------------
        // RUNTIME SYNCHRONIZATION
        //--------------------------------------------------

		payload.ajRuntime.ctxLong =
			contextResult.ctxLong;
		
		payload.ajRuntime.ctxShort =
			contextResult.ctxShort;
		
		payload.ajRuntime.scoreLong =
			contextResult.longScore;
		
		payload.ajRuntime.scoreShort =
			contextResult.shortScore;

		// RV-11B — ajRuntime.tradeDirectionFinal/tradeScore were never
		// synced (only the top-level payload.tradeDirectionFinal was).
		// If the debug dashboard reads ajRuntime directly, this is why
		// it shows SCORE 0 / DIRECTION NONE despite real values upstream.
		payload.ajRuntime.tradeDirectionFinal =
			contextResult.tradeDirectionFinal;

		payload.ajRuntime.tradeScore =
			contextResult.tradeScore;
		
		//--------------------------------------------------
        // SMART TRADE SYNC
        //--------------------------------------------------

        const syncRuntime =
            RuntimeParameters.forChart(
                payload.ajRuntime.chartId ??
                payload.ajRuntime.symbol ??
                "GLOBAL"
            );
        const syncRuntimeOptions =
            syncRuntime as typeof syncRuntime & {
                syncMode?: string;
                syncBars?: number;
                desyncBars?: number;
            };

        const syncResult =
            SmartTradeSyncEngine.evaluate({

                chartId:
                    payload.ajRuntime.chartId,

                symbol:
                    payload.ajRuntime.symbol,

                direction:
                    contextResult.tradeDirectionFinal,

                tradeScore:
                    contextResult.tradeScore,

                confidence:
                    payload.ajRuntime.executionConfidence,

                barIndex:
                    payload.ajRuntime.barIndex,

                mode:
                    syncRuntimeOptions.syncMode ??
                    "Sync OFF",

                syncBars:
                    syncRuntimeOptions.syncBars ??
                    3,

                desyncBars:
                    syncRuntimeOptions.desyncBars ??
                    2

            });

        SmartTradeSyncEngine.publish({

            chartId:
                payload.ajRuntime.chartId,

            symbol:
                payload.ajRuntime.symbol,

            direction:
                contextResult.tradeDirectionFinal,

            tradeScore:
                contextResult.tradeScore,

            confidence:
                payload.ajRuntime.executionConfidence,

            barIndex:
                payload.ajRuntime.barIndex,

            timestamp:
                Date.now()

        });

		payload.ajRuntime.smartSync = {
			enabled:
				syncResult.enabled,
		
			mode:
				"Sync OFF",
		
			pair:
				syncResult.pair,
		
			available:
				syncResult.available,
		
			aligned:
				syncResult.aligned,
		
			detached:
				syncResult.detached,
		
			direction:
				syncResult.direction ?? 0,
		
			score:
				syncResult.score ?? 0,
		
			confidence:
				syncResult.confidence ?? 0,
		
			barDistance:
				syncResult.barDistance ?? 0,
		
			reason:
				syncResult.reason ?? ""
		};

        payload.ajRuntime.runtimeIntelligence = {

            ...payload.ajRuntime.runtimeIntelligence,

            syncEnabled:
                syncResult.enabled,

            syncAligned:
                syncResult.aligned,

            syncDetached:
                syncResult.detached,

            syncPair:
                syncResult.pair,

            syncReason:
                syncResult.reason

        };

		//--------------------------------------------------
        // AJ v2 Confidence Compatibility
        //
        // RV-08B
        // AJContextEngine.evaluate() already computes this result
        // internally (see its own RV-07E TRACE) but never returns it.
        // Re-deriving it here is a stopgap — evaluate() is a pure
        // static function, so this is identical to what AJContextEngine
        // already computed, not a second independent calculation.
        //--------------------------------------------------

		// RV-16B
		// Same fix as RV-16 below, applied to the input actually
		// consumed by ConfidenceEngine. payload.scoreInputs.trend/
		// momentum.direction were captured in AJPayloadBuilder.ts
		// from ajRuntime.tradeDirectionFinal, which is always 0 at
		// build time (AJRuntimeContextBuilder.ts leaves it as a
		// placeholder). Only payload.scoreInputs.tradeDirection was
		// ever resynced (RV-07E) — trend.direction/momentum.direction
		// stayed stale at 0, permanently failing ConfidenceEngine's
		// trend/momentum checks against the real direction.
		payload.scoreInputs.trend = {
			...payload.scoreInputs.trend,
			direction: payload.tradeDirectionFinal
		};

		payload.scoreInputs.momentum = {
			...payload.scoreInputs.momentum,
			direction: payload.tradeDirectionFinal
		};

		const confidenceResult =
			ConfidenceEngine.evaluate(
				payload.scoreInputs
			);

		payload.ajRuntime.confidence =
			confidenceResult;

		payload.ajRuntime.contextConfidence =
			confidenceResult.confidence;

		payload.ajRuntime.executionConfidence =
			confidenceResult.confidence;

		payload.ajRuntime.institutionalScore =
			confidenceResult.confidence;

        //--------------------------------------------------
        // PIPELINE TRACE
        //--------------------------------------------------

        AJPipelineTrace.stage(
            traceId,
            "context",
            {
                executed: true,
                passed:
                    contextResult.ctxLong ||
                    contextResult.ctxShort,
                value:
                    contextResult.tradeScore,
				message:
					contextResult.tradeDirectionFinal > 0
						? "LONG"
						: contextResult.tradeDirectionFinal < 0
							? "SHORT"
							: "NONE",
                details: {
					tradeDirection:	contextResult.tradeDirectionFinal,
					longScore: contextResult.longScore,
					shortScore:	contextResult.shortScore,
					tradeScore:	contextResult.tradeScore,
                    confidence: payload.ajRuntime.contextConfidence
                }
            }
        );
        
        //--------------------------------------------------
        // INTELLIGENT TRADE MODE CONTROLLER
        // Intelligent-mode decision
        // SCORE is the default intelligent controller.
        // AI / AI_SMC are manual overrides.
        //--------------------------------------------------

        const runtime =
            RuntimeParameters.forChart(
                payload.ajRuntime.chartId ??
                payload.ajRuntime.symbol
            );

	const intelligentModeDecision =
		runtime.resolveIntelligentMode({
	
			tradeScore:
				context.tradeScore ?? 0,
	
			trendScore:
				context.trendScore ?? 0,
	
			momentumScore:
				context.momentumScore ?? 0,
	
			structureScore:
				contextResult.structureScore ?? 0,
	
			liquidityScore:
				contextResult.liquidityScore ?? 0,
	
			institutionalScore:
				context.institutionalScore ?? 0,
	
			volatilityScore:
				contextResult.volatilityScore ?? 0,
				
			volatilityState:
				contextResult.volatilityState ?? "NORMAL",
				
			bosBull:
				!!contextResult.bosBull ||
				!!contextResult.bosBear,
			
			chochBull:
				!!contextResult.chochBull ||
				!!contextResult.chochBear,
			
			liquiditySweep:
				!!contextResult.liquidityGrabConfirmed,
	
			fvgRetest:
				payload.contextInputs.smcBullFvgRetest ||
				payload.contextInputs.smcBearFvgRetest,
	
			retailTrap:
				context.retailTrap,
	
			marketRegime:
				context.marketRegime,
	
			marketState:
				context.marketState
	
		});
		
		//--------------------------------------------------
        // SMART SYNC AS INTELLIGENT EVIDENCE
        //--------------------------------------------------

        if(
            syncResult.enabled &&
            syncResult.available
        ){

            if(
                syncResult.aligned &&
                syncResult.direction ===
                    contextResult.tradeDirectionFinal
            ){

                intelligentModeDecision.reason +=
                    " | Cross-market sync aligned";

            }

            if(
                syncResult.detached
            ){

                intelligentModeDecision.reason +=
                    " | Cross-market sync detached";

            }

        }

        //--------------------------------------------------
        // RUNTIME MODE SYNCHRONIZATION
        //--------------------------------------------------

        payload.ajRuntime.tradeEngineMode =
            intelligentModeDecision.effectiveMode;

        runtimeCompat.requestedTradeEngineMode =
            intelligentModeDecision.requestedMode;

        runtimeCompat.effectiveCalculationMode =
            intelligentModeDecision.effectiveMode;

        runtimeCompat.intelligentModeEnabled =
            intelligentModeDecision.intelligent;

        runtimeCompat.intelligentModeReason =
            intelligentModeDecision.reason;

        runtimeCompat.intelligentMarketRegime =
            intelligentModeDecision.regime;

        payload.ajRuntime.enableAITradeSafety =
            intelligentModeDecision.effectiveMode !== "SCORE";

        payload.ajRuntime.enableAISMCMode =
            intelligentModeDecision.effectiveMode === "AI_SMC";

        //--------------------------------------------------
        // PIPELINE TRACE
        //--------------------------------------------------

        AJPipelineTrace.stage(
            traceId,
            "mode" as Parameters<typeof AJPipelineTrace.stage>[1],
            {
                executed: true,
                passed: true,
                value:
                    intelligentModeDecision.effectiveMode === "AI_SMC"
                        ? 3
                        : intelligentModeDecision.effectiveMode === "AI"
                            ? 2
                            : 1,
                message:
                    intelligentModeDecision.intelligent
                        ? "SCORE (INTELLIGENT)"
                        : `${intelligentModeDecision.effectiveMode} (MANUAL)`,
                details: {

                    requestedMode:
                        intelligentModeDecision.requestedMode,

                    effectiveCalculation:
                        intelligentModeDecision.effectiveMode,

                    intelligent:
                        intelligentModeDecision.intelligent,

                    reason:
                        intelligentModeDecision.reason,

                    regime:
                        intelligentModeDecision.regime

                }
            }
        );

        //--------------------------------------------------
        // AI ENGINE
        //--------------------------------------------------

        const aiEnabled =
            payload.ajRuntime.tradeEngineMode === "AI" ||
            payload.ajRuntime.tradeEngineMode === "AI_SMC";

        const aiResult =
            aiEnabled

                ? this.aiEngine.evaluate({
					tradeDirectionFinal: payload.tradeDirectionFinal,

					aiScalperEnabled:
						RuntimeParameters.forChart(
							payload.ajRuntime.chartId ?? payload.ajRuntime.symbol
						).aiScalperEnabled,
					
					strategyProfile:
						RuntimeParameters.forChart(
							payload.ajRuntime.chartId ?? payload.ajRuntime.symbol
						).smcProfile,

					aiTrendLong: payload.contextInputs.aiTrendLong,
					aiTrendShort: payload.contextInputs.aiTrendShort,
					vwapBull: payload.contextInputs.vwapBull,
					vwapBear: payload.contextInputs.vwapBear,
					cvdBull: payload.contextInputs.cvdBull,
					cvdBear: payload.contextInputs.cvdBear,
					aiBullDisplacement:	payload.contextInputs.aiBullDisplacement,
					aiBearDisplacement:	payload.contextInputs.aiBearDisplacement,
					aiBreakFollowLong: payload.contextInputs.aiBreakFollowLong,
					aiBreakFollowShort:	payload.contextInputs.aiBreakFollowShort,
					aiSweepThenLong: payload.contextInputs.aiSweepThenLong,
					aiSweepThenShort: payload.contextInputs.aiSweepThenShort,
					
					aiMarketQualityOk:
						context.overallScore >= 50 &&
						context.volatilityState !== "EXTREME",
					
					aiWeakBody:
						context.momentumScore < 40,
					
					aiTrapDetected:
						context.retailTrap !== "NONE",
					
					aiSideways:
						context.marketRegime === "RANGING" ||
						context.marketRegime === "CHOPPY",
					
					aiWeakPremium:
						false
				})

                : {

                    aiScoreLong: 0,
                    aiScoreShort: 0,

                    aiBestScore: 0,
                    aiBestDir: 0,

                    aiSafeEntry: false,
                    aiFastScalp: false,

                    aiCorePass: false,

                    aiModeText: "DISABLED",

                    aiReasonText:
                        "Score Mode"

                };

        //--------------------------------------------------
        // RUNTIME SYNCHRONIZATION
        //--------------------------------------------------

        payload.ajRuntime.aiScoreLong =
            aiResult.aiScoreLong;

        payload.ajRuntime.aiScoreShort =
            aiResult.aiScoreShort;

        payload.ajRuntime.aiBestScore =
            aiResult.aiBestScore;

        payload.ajRuntime.aiBestDir =
            aiResult.aiBestDir;

        payload.ajRuntime.aiSafeEntry =
            aiResult.aiSafeEntry;

        payload.ajRuntime.aiFastScalp =
            aiResult.aiFastScalp;

        payload.ajRuntime.aiCorePass =
            aiResult.aiCorePass;

        //--------------------------------------------------
        // AJ v2 Runtime Intelligence
        //--------------------------------------------------

        payload.ajRuntime.runtimeIntelligence = {

            ...payload.ajRuntime.runtimeIntelligence,

            aiConfidence:
                payload.ajRuntime.aiConfidence,

            executionConfidence:
                payload.ajRuntime.executionConfidence,

            institutionalScore:
                payload.ajRuntime.institutionalScore,

            requestedTradeEngineMode:
                payload.ajRuntime.requestedTradeEngineMode,

            effectiveCalculationMode:
                payload.ajRuntime.effectiveCalculationMode,

            intelligentModeEnabled:
                payload.ajRuntime.intelligentModeEnabled,

            intelligentModeReason:
                payload.ajRuntime.intelligentModeReason,

            intelligentMarketRegime:
                payload.ajRuntime.intelligentMarketRegime

        };
		
		//--------------------------------------------------
        // INTELLIGENT MODE DEBUG
        //--------------------------------------------------

        AJLoggingGate.group(
            "[AJ INTELLIGENT MODE]"
        );

        AJLoggingGate.table({

            tradeMode:
                intelligentModeDecision.intelligent
                    ? "SCORE (INTELLIGENT)"
                    : `${intelligentModeDecision.effectiveMode} (MANUAL)`,

            requestedMode:
                intelligentModeDecision.requestedMode,

            effectiveCalculation:
                intelligentModeDecision.effectiveMode,

            intelligent:
                intelligentModeDecision.intelligent,

            marketRegime:
                intelligentModeDecision.regime,

            reason:
                intelligentModeDecision.reason,

            tradeScore:
                contextResult.tradeScore,

            structureScore:
                contextResult.structureScore,

            liquidityScore:
                contextResult.liquidityScore,

            volatilityScore:
                contextResult.volatilityScore,

			volatilityState:
				contextResult.volatilityState ?? "NORMAL",

            bos:
				!!contextResult.bosBull ||
				!!contextResult.bosBear,

            choch:
				!!contextResult.chochBull ||
				!!contextResult.chochBear,

            liquiditySweep:
                !!contextResult.liquidityGrabConfirmed,

            fvgRetest:
                payload.contextInputs.smcBullFvgRetest ||
                payload.contextInputs.smcBearFvgRetest

        });

        AJLoggingGate.groupEnd();

        //--------------------------------------------------
        // PIPELINE TRACE
        //--------------------------------------------------

        AJPipelineTrace.stage(
            traceId,
            "ai",
            {
                executed: aiEnabled,
                passed: aiResult.aiCorePass,
                value: aiResult.aiBestScore,
                message: aiResult.aiModeText,
                details: {
                    direction: aiResult.aiBestDir,
                    scoreLong: aiResult.aiScoreLong,
                    scoreShort: aiResult.aiScoreShort,
                    safeEntry: aiResult.aiSafeEntry,
                    fastScalp: aiResult.aiFastScalp,
                    corePass: aiResult.aiCorePass,
                    marketQuality: payload.ajRuntime.aiConfidence ?? false
                }
            }
        );

        //--------------------------------------------------
        // SMC
        //--------------------------------------------------
        
		const smcResult =
			payload.ajRuntime.tradeEngineMode === "AI_SMC"

        ? this.smcEngine.evaluate({

            tradeDirectionFinal:
                payload.tradeDirectionFinal,

            smcProfile:
                RuntimeParameters.forChart(
                    payload.ajRuntime.chartId ??
                    payload.ajRuntime.symbol
                ).smcProfile,

            smcBosBull:
                payload.contextInputs.smcBosBull,

            smcBosBear:
                payload.contextInputs.smcBosBear,

            smcChochBull:
                payload.contextInputs.smcChochBull,

            smcChochBear:
                payload.contextInputs.smcChochBear,

            smcBullFvgRetest:
                payload.contextInputs.smcBullFvgRetest,

            smcBearFvgRetest:
                payload.contextInputs.smcBearFvgRetest,

            smcSweepLow:
                payload.contextInputs.smcSweepLow,

            smcSweepHigh:
                payload.contextInputs.smcSweepHigh,

            aiBullDisplacement:
                payload.contextInputs.aiBullDisplacement,

            aiBearDisplacement:
                payload.contextInputs.aiBearDisplacement,

            aiBreakFollowLong:
                payload.contextInputs.aiBreakFollowLong,

            aiBreakFollowShort:
                payload.contextInputs.aiBreakFollowShort,

            aiSweepThenLong:
                payload.contextInputs.aiSweepThenLong,

            aiSweepThenShort:
                payload.contextInputs.aiSweepThenShort
        })

        : {
            smcLong: false,
            smcShort: false,
            smcCorePass: false,
            smcReason: "SKIPPED"
        };
        
        AJPipelineTrace.stage(
            traceId,
            "smc",
            {
                executed:
                    payload.ajRuntime.tradeEngineMode === "AI_SMC",
                passed:
                    smcResult.smcCorePass,
                message:
                    smcResult.smcReason
            }
        );

		//--------------------------------------------------
        // ADVANCED CRYPTO QUALIFICATION
        //--------------------------------------------------

        const cryptoSymbol =
            payload.ajRuntime.symbol ?? "";

		const normalizedAdvancedSymbol =
			cryptoSymbol
				.replace(/^[A-Z]+:/i, "")
				.replace(/[^A-Z0-9]/gi, "")
				.toUpperCase();
		
		const isAdvancedCryptoSymbol =
			/^(BTC|ETH|SOL|XRP|BNB|ADA|DOGE|AVAX|DOT|LINK|LTC|TRX|MATIC|XAU)(USD|USDT|USDC|INR)?$/
				.test(normalizedAdvancedSymbol) ||
			/^(EURUSD|GBPUSD|USDJPY|AUDUSD|USDCAD|USDCHF|NZDUSD|EURGBP|EURJPY|GBPJPY|XAUUSD|GOLD)$/
				.test(normalizedAdvancedSymbol);

        const cryptoScoreResult =
            this.cryptoScoreEngine.calculate({

                chartId:
                    payload.ajRuntime.chartId ??
                    cryptoSymbol,

                advCryptoMode:
                    payload.ajRuntime.enableAdvancedCrypto,

                isAdvCryptoSymbol:
                    isAdvancedCryptoSymbol,

                tradeScore:
                    contextResult.tradeScore,

                advMinScore:
                    RuntimeParameters.forChart(
                        payload.ajRuntime.chartId ??
                        cryptoSymbol
                    ).cryptoMinimumScore,

                advTrendOk:
                    (contextResult.trendScore ?? 0) >= 50,

                advRegimeOk:
                    contextResult.volatilityState !== "HIGH",

                inducementBlock:
                    contextResult.retailTrap !== "NONE",

				emaBull:
					!!contextResult.emaBull,
				
				emaBear:
					!!contextResult.emaBear,
				
				vwapBull:
					!!contextResult.vwapBull,
				
				vwapBear:
					!!contextResult.vwapBear,
				
				cvdBull:
					!!contextResult.cvdBull,
				
				cvdBear:
					!!contextResult.cvdBear,
				
				bosBull:
					!!contextResult.bosBull,
				
				bosBear:
					!!contextResult.bosBear,
				
				chochBull:
					!!contextResult.chochBull,
				
				chochBear:
					!!contextResult.chochBear,
				
                liquiditySweepBull:
                    !!contextResult.liquidityGrabConfirmed &&
                    payload.tradeDirectionFinal > 0,

                liquiditySweepBear:
                    !!contextResult.liquidityGrabConfirmed &&
                    payload.tradeDirectionFinal < 0,

                aiConfidence:
                    payload.ajRuntime.aiConfidence,

                volatilityScore:
                    Number(contextResult.volatilityScore ?? 0),

                liquidityScore:
                    Number(contextResult.liquidityScore ?? 0)

            });

        payload.ajRuntime.advCryptoReady =
            cryptoScoreResult.advCryptoReady;

		payload.ajRuntime.cryptoScoreResult = {
			...cryptoScoreResult
		};

        //--------------------------------------------------
        // CRYPTO TRACE
        //--------------------------------------------------

        AJPipelineTrace.stage(
            traceId,
            "crypto" as Parameters<typeof AJPipelineTrace.stage>[1],
            {
                executed:
                    payload.ajRuntime.enableAdvancedCrypto &&
                    isAdvancedCryptoSymbol,

                passed:
                    cryptoScoreResult.advCryptoReady,

                value:
                    cryptoScoreResult.institutionalScore,

                message:
                    cryptoScoreResult.advCryptoReady
                        ? "ADVANCED CRYPTO READY"
                        : "ADVANCED CRYPTO BLOCKED",

				details: {
					cryptoScoreResult: {
						...cryptoScoreResult
					}
				}
            }
        );
		
		//--------------------------------------------------
		// CANONICAL RISK QUALIFICATION
		//--------------------------------------------------
		
		const runtimeParameters =
			RuntimeParameters.forChart(
				payload.ajRuntime.chartId ??
				payload.ajRuntime.symbol ??
				"GLOBAL"
			);
		
		const riskQualificationResult = 
			RiskQualificationEngine.qualify({
				tradeDirection:
					payload.tradeDirectionFinal as -1 | 0 | 1,
		
				riskReward:
					runtimeParameters.riskReward,
		
				minimumRiskReward:
					runtimeParameters.riskReward,
		
				choppyMarket:
					payload.ajRuntime.marketRegime === "CHOPPY",
		
				nearbySupply:
					payload.ajRuntime.supplyZones
						?.some(
							(zone) => isActiveZone(zone) &&
								payload.tradeDirectionFinal > 0
						) ?? false,
		
				nearbyDemand:
					payload.ajRuntime.demandZones
						?.some(
							(zone) => isActiveZone(zone) &&
								payload.tradeDirectionFinal < 0
						) ?? false,
		
				oppositeTrend:
					(
						payload.tradeDirectionFinal > 0 &&
						payload.ajRuntime.emaBear
					) ||
					(
						payload.tradeDirectionFinal < 0 &&
						payload.ajRuntime.emaBull
					),
		
				oppositeStructure:
					(
						payload.tradeDirectionFinal > 0 &&
						payload.ajRuntime.chochBear
					) ||
					(
						payload.tradeDirectionFinal < 0 &&
						payload.ajRuntime.chochBull
					),
		
				oppositeLiquidity:
					false,
		
				volatilityAcceptable:
					context.volatilityState !== "EXTREME",
		
				sessionOpen:
					true,
		
				highImpactNews:
					false,
		
				marketEnvironment:
					payload.ajRuntime.marketRegime as Parameters<typeof RiskQualificationEngine.qualify>[0]["marketEnvironment"],
		
				confidence:
					payload.ajRuntime.executionConfidence,
		
				minimumConfidence:
					runtimeParameters.minimumConfidence,
		
				orderFlowQualified:
					Boolean(
						payload.ajRuntime.cvdBull ||
						payload.ajRuntime.cvdBear ||
						payload.ajRuntime.orderFlow?.bullish ||
						payload.ajRuntime.orderFlow?.bearish
					),
		
				maximumRiskExceeded:
					false
			});
		
		payload.ajRuntime.riskQualificationResult =
			riskQualificationResult;
		
		payload.ajRuntime.riskQualificationApproved =
			riskQualificationResult.approved;
		
		payload.ajRuntime.riskQualification = {
            qualified: riskQualificationResult.approved,
            noTrade:
                riskQualificationResult.decision === "NO_TRADE" ||
                !riskQualificationResult.approved,
            grade: String(riskQualificationResult.decision ?? "NO_TRADE"),
            riskScore: Number(riskQualificationResult.qualificationScore ?? 0),
            trapDetected: Boolean(
                context.retailTrap && context.retailTrap !== "NONE"
            ),
            choppyMarket: riskQualificationResult.choppyRejected,
            conflictingSignals: Boolean(
                riskQualificationResult.liquidityRejected ||
                riskQualificationResult.structureRejected ||
                riskQualificationResult.trendRejected
            ),
            nearbyResistance: riskQualificationResult.supplyRejected,
            nearbySupport: riskQualificationResult.demandRejected,
            reason: riskQualificationResult.rejectionReasons.join(", ")
        };
        //--------------------------------------------------
        // AUTHORITY ENGINE
        // Phase 1
        // Final execution gate.
        // (Confidence Engine will feed this in later phases.)
        //--------------------------------------------------

		//--------------------------------------------------
        // AJ ENTRY FILTERS: AMD Protection + CPR Rejection
        // (toggle driven). Evaluated only while NO trade is
        // open. A block reaches the authority engine through
        // riskQualification below.
        //--------------------------------------------------
        const entryFilterKey =
            payload.ajRuntime.chartId ??
            payload.ajRuntime.symbol ??
            "GLOBAL";

        const entryFilterRuntime =
            RuntimeParameters.forChart(entryFilterKey);

        const entryFilter =
            PaperPosition.get(entryFilterKey) === undefined
                ? evaluateEntryFilters({
                    candles: payload.ajRuntime.candles ?? [],
                    direction: payload.tradeDirectionFinal,
                    enableAMD: entryFilterRuntime.enableAMDProtection === true,
                    enableCPR: entryFilterRuntime.enableCPRRejection === true,
                    cprBuffer: Number(entryFilterRuntime.cprBuffer ?? 0.15),
                    isCrypto: stateInputsCompat.isAdvCryptoSymbol === true
                })
                : { blocked: false, reasons: [] as string[], cpr: null };

        const authorityResult =
            this.authorityEngine.evaluate({

                ...payload.authorityInputs,

                //--------------------------------------------------
                // CONTEXT
                //--------------------------------------------------

                tradeDirection: payload.tradeDirectionFinal,
				
				tradeEngineMode:
                    payload.ajRuntime.tradeEngineMode,
				
				effectiveCalculationMode:
					payload.ajRuntime.effectiveCalculationMode,
				
				requestedTradeEngineMode:
					payload.ajRuntime.requestedTradeEngineMode,
				
				aiCorePass:
					aiResult.aiCorePass,
				
				smcCorePass:
					smcResult.smcCorePass,
				
				advancedCryptoEnabled:
					payload.ajRuntime.enableAdvancedCrypto,
				
				advancedCryptoApplicable:
					isAdvancedCryptoSymbol,
				
				advancedCryptoReady:
					cryptoScoreResult.advCryptoReady,

                intelligentModeEnabled:
                    payload.ajRuntime.intelligentModeEnabled,

				// RV-08C
				// RV-08B's reasoning was wrong (see chat). Only
				// `confidence` is confirmed valid on
				// ExecutionAuthorityInputs — the compiler itself
				// suggested it ("Did you mean to write 'confidence'?").
				// Removed the other 5 guessed fields instead of
				// whack-a-moling them one build at a time.
				// confidenceResult already carries .confidence,
				// .tradeQualified, .confidenceGrade, .evidence in
				// one object — likely sufficient on its own.
				
				confidence:
					confidenceResult,

				// RV-16
				// trend.direction / momentum.direction inside
				// payload.authorityInputs were captured in
				// AJPayloadBuilder.ts BEFORE RV-07F synced
				// ajRuntime.tradeDirectionFinal to the canonical
				// value — only the top-level tradeDirection above
				// was ever refreshed. trendAligned/structureAligned
				// therefore compared a stale 0 against the real
				// direction (1/-1) on every cycle, permanently
				// failing mandatoryGatesPassed and locking the
				// engine in ARMED. Re-sync both nested objects here.

				trend: {
					...payload.authorityInputs.trend,
					direction: payload.tradeDirectionFinal
				},

				momentum: {
					...payload.authorityInputs.momentum,
					direction: payload.tradeDirectionFinal
				},
				
				riskQualification: {
					tradeAllowed:
                        !!riskQualificationResult.approved &&
                        !entryFilter.blocked,
				
				approved:
                        !!riskQualificationResult.approved &&
                        !entryFilter.blocked,
				
				decision: entryFilter.blocked
                    ? "NO_TRADE"
                    : String(
                        riskQualificationResult.decision ??
                        (riskQualificationResult.approved ? "APPROVED" : "NO_TRADE")
                    ),
				
				qualificationScore:
					(riskQualificationResult.qualificationScore ?? 0),
				
				rejectionReasons: [
                    ...(Array.isArray(riskQualificationResult.rejectionReasons)
                        ? riskQualificationResult.rejectionReasons
                        : []),
                    ...entryFilter.reasons
                ],
				
				riskScore:
					riskQualificationResult.qualificationScore
				},
            });
			
        //--------------------------------------------------
        // RUNTIME SYNCHRONIZATION
        //--------------------------------------------------

        payload.ajRuntime.authorityResult =
            authorityResult;

        payload.ajRuntime.executionReady =
            authorityResult.executionAllowed;
		
		payload.ajRuntime.runtimeIntelligence = {

			...payload.ajRuntime.runtimeIntelligence,
		
			executionReady:
				authorityResult.executionAllowed,
		
			requestedTradeEngineMode:
				payload.ajRuntime.requestedTradeEngineMode,
		
			effectiveCalculationMode:
				payload.ajRuntime.effectiveCalculationMode,
		
			intelligentModeEnabled:
				payload.ajRuntime.intelligentModeEnabled,
		
			intelligentModeReason:
				payload.ajRuntime.intelligentModeReason,
		
			intelligentMarketRegime:
				payload.ajRuntime.intelligentMarketRegime,
		
			riskGrade:
				String(riskQualificationResult.decision ?? (riskQualificationResult.approved ? "APPROVED" : "NO_TRADE")),
		
			evidence: [
				...(payload.ajRuntime.runtimeIntelligence.evidence ?? []),
				...(Array.isArray(riskQualificationResult.rejectionReasons) ? riskQualificationResult.rejectionReasons : [])
			]
		};

        //--------------------------------------------------
        // PIPELINE TRACE
        //--------------------------------------------------

        AJPipelineTrace.stage(
            traceId,
            "authority",
            {
                executed: true,
                passed: authorityResult.executionAllowed,
                value: payload.ajRuntime.executionConfidence,
                message: authorityResult.authorityText,
                details: {
                    executionAllowed: authorityResult.executionAllowed,
                    executionConfidence: payload.ajRuntime.executionConfidence,
                    institutionalConfidence: payload.ajRuntime.institutionalScore,
                    tradeDirection: payload.tradeDirectionFinal,
                    tradeScore: contextResult.tradeScore,
                    mode: payload.ajRuntime.tradeEngineMode
                }
            }
        );
		
		AJPipelineTrace.stage(
			traceId,
            "authorization" as Parameters<typeof AJPipelineTrace.stage>[1],
			{
				executed: true,
		
				passed:
					authorityResult.executionAllowed,
		
				value:
					payload.ajRuntime.executionConfidence,
		
				message:
					authorityResult.executionAllowed
						? "TRADE"
						: "NO_TRADE",
		
				details: {
		
					requestedMode:
						payload.ajRuntime.requestedTradeEngineMode,
		
					effectiveMode:
						payload.ajRuntime.effectiveCalculationMode,
		
					environment:
						AJRuntimeParameters.developerRuntimeOverride
							? "DEVELOPMENT"
							: "PRODUCTION",
		
					marketProfile:
						payload.ajRuntime.enableAdvancedCrypto
							? "ADVANCED_CRYPTO"
							: "NORMAL",
		
					strategyProfile:
						runtimeParameters.smcProfile,
		
					baseScore:
						context.tradeScore,
		
					finalConfidence:
						payload.ajRuntime.executionConfidence,
		
					requiredConfidence:
						AJRuntimeParameters.confidenceThreshold,
		
					riskScore:
						Number(riskQualificationResult.qualificationScore ?? 0),
		
					requiredRisk:
						(ExecutionAuthority as unknown as { minRiskScore?: number }).minRiskScore ??
						80,
		
					aiCorePass:
						aiResult.aiCorePass,
		
					smcCorePass:
						smcResult.smcCorePass,
		
					advancedCryptoReady:
						cryptoScoreResult.advCryptoReady,
		
					syncState:
						syncResult.enabled
							? (
								syncResult.aligned
									? "ALIGNED"
									: syncResult.detached
										? "DETACHED"
										: "MISMATCH"
							)
							: "OFF",
		
					blockers:
						authorityResult.rejectionReasons
				}
			}
		);
        
		//--------------------------------------------------
        // OPTION CHART DETECTION (hoisted)
        //
        // Needed here, before execution planning, because
        // options-buying strategy means SL/TP1/TP2/TP3 must
        // ALWAYS be built as an ascending buy-side ladder off
        // the option's own entry price - whether the loaded
        // contract is CE or PE, and regardless of whether the
        // underlying index bias is bullish or bearish. Index
        // bias only ever decides WHICH contract (CE vs PE) to
        // recommend, never the shape of the SL/TP ladder.
        //--------------------------------------------------

        const execChartSymbol =
            payload.ajRuntime.symbol ??
            "";

        const execIsOptionChart =
            /(CE|PE)$/i.test(execChartSymbol);
		
		//--------------------------------------------------
        // EXECUTION ENGINE
        //--------------------------------------------------
        const execAtr =
            payload.ajRuntime.atr || 0.0000001;
        const execSlDistance =
            Math.max(execAtr * 1.5, 0.0000001);

        const execDirection =
            execIsOptionChart
                ? 1                              // options-buy: always a long-premium ladder
                : payload.tradeDirectionFinal;   // index/stock chart: keep real bias direction

        //--------------------------------------------------
        // TRADE PLAN LOCK
        //
        // engineState from the PREVIOUS cycle (before this
        // cycle's state machine run) tells us whether a plan
        // is already locked for this chart. SCAN/CLOSED means
        // no active trade - free to recompute off the live
        // price. Anything past SCAN (ARMED/CONFIRMED/EXECUTED/
        // MANAGE) means a plan already exists - reuse it
        // untouched so entry/SL/TP never drift mid-trade.
        //--------------------------------------------------

        const lockKey =
            payload.ajRuntime.chartId ??
            payload.ajRuntime.symbol ??
            "GLOBAL";

        const previousEngineState =
            payload.ajRuntime.engineState;

        // AJ FIX: ajRuntime is rebuilt every bar, so engineState
        // write-back was lost between cycles. Consult the
        // tradePlanLock map itself so a locked plan is reused
        // until the state machine reports SCAN/CLOSED.
        const existingLockEarly =
            AJDecisionEngine.tradePlanLock[lockKey];

        const planIsLocked =
            (previousEngineState != null &&
                previousEngineState !== "SCAN" &&
                previousEngineState !== "CLOSED") ||
            (existingLockEarly != null &&
                Number.isFinite(existingLockEarly.entryPrice) &&
                existingLockEarly.entryPrice > 0);

        const existingLock =
            AJDecisionEngine.tradePlanLock[lockKey];

        let execEntryPrice: number;
        let execSlPrice: number;
        let execTp1: number;
        let execTp2: number;
        let execTp3: number;
        let execEntryBarIndex: number;

        if (planIsLocked && existingLock) {

            execEntryPrice = existingLock.entryPrice;
            execSlPrice = existingLock.slPrice;
            execTp1 = existingLock.tp1;
            execTp2 = existingLock.tp2;
            execTp3 = existingLock.tp3;
            execEntryBarIndex =
                existingLock.entryBarIndex ??
                payload.ajRuntime.barIndex;

        } else {

            const hasRealEntryPrice =
                payload.riskInputs.entryPrice > 0;

            // AJ FIX: fresh signal with no open position enters at
            // market (current close) instead of staying NaN forever.
            execEntryPrice =
                hasRealEntryPrice
                    ? payload.riskInputs.entryPrice
                    : payload.riskInputs.currentPrice;

            execSlPrice =
                execDirection > 0
                    ? execEntryPrice - execSlDistance
                    : execEntryPrice + execSlDistance;

            execTp1 =
                execDirection > 0
                    ? execEntryPrice + execSlDistance * 1.5
                    : execEntryPrice - execSlDistance * 1.5;

            execTp2 =
                execDirection > 0
                    ? execEntryPrice + execSlDistance * 2.5
                    : execEntryPrice - execSlDistance * 2.5;

            execTp3 =
                execDirection > 0
                    ? execEntryPrice + execSlDistance * 4
                    : execEntryPrice - execSlDistance * 4;

            execEntryBarIndex =
                payload.ajRuntime.barIndex;

            if (Number.isFinite(execEntryPrice) && execEntryPrice > 0) {
                AJDecisionEngine.tradePlanLock[lockKey] = {
                    entryPrice: execEntryPrice,
                    slPrice: execSlPrice,
                    tp1: execTp1,
                    tp2: execTp2,
                    tp3: execTp3,
                    entryBarIndex: execEntryBarIndex
                };
            }

        }

        const rawExecutionState =
            payload.stateInputs.engineState;

        const executionState: EngineState =
            typeof rawExecutionState === "string" &&
            Object.values(EngineState).includes(
                rawExecutionState as EngineState
            )
                ? rawExecutionState as EngineState
                : EngineState.SCAN;

        const executionContext: ExecutionContext = {
            state: executionState,
            barIndex: payload.ajRuntime.barIndex,
            entryBarIndex: execEntryBarIndex,
            tradeMode: (payload.ajRuntime.tradeEngineMode ?? "SCORE") as ExecutionContext["tradeMode"],
            authorityAction: authorityResult.authorityDecision,
            executionApproved: authorityResult.authorityApproved,
            confidence: confidenceResult.aiConfidence,
            riskApproved: 
				Boolean(riskQualificationResult.approved ?? payload.riskInputs.riskQualified),
            riskScore:
				Number(riskQualificationResult.qualificationScore ?? 0),
            mtfAgreement: payload.ajRuntime.mtfAlignment > 0,
            mtfAlignment: payload.ajRuntime.mtfAlignment,
            trendBull: authorityResult.trendAligned && execDirection > 0,
            trendBear: authorityResult.trendAligned && execDirection < 0,
            trendStrength: payload.ajRuntime.adx,
            momentumBull: authorityResult.momentumAligned && execDirection > 0,
            momentumBear: authorityResult.momentumAligned && execDirection < 0,
            momentumStrength: payload.ajRuntime.adx,
            volatilityScore: payload.ajRuntime.atr,
            atr: execAtr,
            tradeDir: execDirection,
            entryPrice: execEntryPrice,
            currentPrice: payload.riskInputs.currentPrice,
            high: payload.riskInputs.high,
            low: payload.riskInputs.low,
            inPosition: payload.riskInputs.positionSize > 0,
            positionSize: payload.riskInputs.positionSize || 1,
            slPrice: execSlPrice,
            tp1: execTp1,
            tp2: execTp2,
            tp3: execTp3,
            sessionOpen: true,
            sessionHigh: payload.riskInputs.high,
            sessionLow: payload.riskInputs.low,
            dayHigh: payload.riskInputs.high,
            dayLow: payload.riskInputs.low,
            barsInTrade: 0,
            maxHoldingBars: 999,
            tradeAge: 0,
            isScalping: payload.riskInputs.isScalping,
            isSwingTrade: false,
            isOptionsTrade: payload.riskInputs.isOptionsMode,
            isPaperTrade: true
        };

		const planningResult =
            this.executionEngine.evaluate(executionContext);

        //--------------------------------------------------
        // AJ TRADE-MGMT FIX
        //
        // TradeManagement / TrailingEngine / ExitEngine /
        // ReEntryEngine / LifecycleEngine were only reachable
        // through AJExecutionEngine, which nothing instantiated.
        // While a trade is open, run it and overlay its
        // trailing / re-entry / lifecycle fields on the result.
        // inPosition, positionClosed, stopLossHit and diagnostics
        // stay owned by the planning result + PaperPosition (RV-21).
        //--------------------------------------------------
        const mgmtOpen =
            PaperPosition.get(lockKey) !== undefined ||
            String(executionState) === "EXECUTED" ||
            String(executionState) === "MANAGE";

        let executionResult = planningResult;

        if (mgmtOpen && execEntryPrice > 0) {
            try {
                const barsOpen =
                    Math.max(0, payload.ajRuntime.barIndex - execEntryBarIndex);

                // high/low SINCE ENTRY so TP/SL/trailing logic sees cumulative
                // price action, not just the current bar.
                const openTrade = PaperPosition.get(lockKey);
                let sinceHigh = payload.riskInputs.high;
                let sinceLow = payload.riskInputs.low;
                if (openTrade) {
                    const mgmtCandles = payload.ajRuntime.candles;
                    for (let ci = mgmtCandles.length - 1; ci >= 0; ci--) {
                        const mc = mgmtCandles[ci];
                        if (!(mc.time > openTrade.entryTime)) { break; }
                        if (mc.high > sinceHigh) { sinceHigh = mc.high; }
                        if (mc.low < sinceLow) { sinceLow = mc.low; }
                    }
                }

                const mgmt =
                    this.ajExecutionEngine.evaluate({
                        ...executionContext,
                        high: sinceHigh,
                        low: sinceLow,
                        inPosition: true,
                        barsInTrade: barsOpen,
                        tradeAge: barsOpen
                    });

                const {
                    inPosition: _mgmtInPosition,
                    positionClosed: _mgmtClosed,
                    stopLossHit: _mgmtSlHit,
                    diagnostics: _mgmtDiag,
                    ...mgmtFields
                } = mgmt;
                // These fields are intentionally excluded from the spread below.
                void _mgmtInPosition;
                void _mgmtClosed;
                void _mgmtSlHit;
                void _mgmtDiag;

                executionResult = {
                    ...planningResult,
                    ...mgmtFields,
                    // ReEntryResult uses "reentryPrice"; dashboard expects "reEntryPrice"
                    reEntryPrice: mgmtFields.reentryPrice
                } as typeof planningResult;
            } catch (mgmtErr) {
                console.warn("[AJ] trade management evaluation failed", mgmtErr);
            }
        }

        //--------------------------------------------------
        // AJ TRADE-MGMT VIEW (dashboard + chart levels)
        // TP1/TP2/TP3/SL hit flags are cumulative since entry
        // (PaperPosition.check), trailing + re-entry come from the
        // management engines.  After CLOSED the last view is kept.
        //--------------------------------------------------
        const paperHits =
            PaperPosition.check(
                lockKey,
                payload.ajRuntime.candles as Parameters<typeof PaperPosition.check>[1],
                { closeOnNewDay: !stateInputsCompat.isAdvCryptoSymbol }
            );

        const mgmtEx = executionResult as typeof executionResult & ExecutionManagementFields;
        const reOk =
            mgmtEx.reentryAllowed === true ||
            mgmtEx.reentryTriggered === true;
        const rePx = Number(mgmtEx.reentryPrice);
        const reSl = Number(mgmtEx.reEntryStopLoss);
        const trailStop = Number(mgmtEx.trailingStop);

        const liveMgmtView: TradeManagementView | undefined =
            mgmtOpen
                ? {
                    tp1Hit: paperHits.tp1Hit,
                    tp2Hit: paperHits.tp2Hit,
                    tp3Hit: paperHits.tp3Hit,
                    stopLossHit: paperHits.stopLossHit,
                    trailingActive:
                        mgmtEx.trailingActive === true ||
                        (mgmtEx.trailingMode ?? "NONE") !== "NONE",
                    trailingStop:
                        Number.isFinite(trailStop) && trailStop > 0 ? trailStop : null,
                    trailingMode: mgmtEx.trailingMode ?? "NONE",
                    reEntryPrice:
                        reOk && Number.isFinite(rePx) && rePx > 0 ? rePx : null,
                    reEntryStopLoss:
                        reOk && Number.isFinite(reSl) && reSl > 0 ? reSl : null,
                    reentryAllowed: mgmtEx.reentryAllowed === true
                }
                : undefined;

        if (liveMgmtView) {
            AJDecisionEngine.mgmtViewByKey[lockKey] = liveMgmtView;
        } else if (String(executionState) !== "CLOSED") {
            delete AJDecisionEngine.mgmtViewByKey[lockKey];
        }

        const mgmtView: TradeManagementView = {
            ...(liveMgmtView ??
                AJDecisionEngine.mgmtViewByKey[lockKey] ??
                {}),

            // AJ RR FLAG: RR Position toggle (default ON when undefined)
            showRRPosition:
                runtimeCompat.showRRPosition !== false
        };

		AJPipelineTrace.stage(
            traceId,
            "execution",
            {
                executed: true,
                passed: executionResult.executionApproved,
                value: executionResult.executionScore,
                message: executionResult.executionApproved ? "APPROVED" : "BLOCKED",
                details: executionResult.diagnostics as unknown as Record<string, unknown>
            }
        );

        //--------------------------------------------------
        // OPTION RECOMMENDATION
        //
        // RV-33
        // If the chart's own symbol is already an option
        // contract (ends CE/PE), it IS the final contract -
        // never re-wrap it in a fresh recommendation.
        // OptionSymbolBuilder concatenates whatever
        // "underlying" it receives with a new strike/expiry
        // suffix, so passing an already-built contract symbol
        // through it produced strings like
        // "NSE:NIFTY26AUG24150CE 25AUG 150CE".
        //--------------------------------------------------
		// specifically makes an already-selected option chart authoritative 
		// for Option Focus instead of allowing a fresh recommendation to replace it.
		//--------------------------------------------------
		
		const chartSymbol =
			payload.ajRuntime.symbol ??
			"";
		
		const chartUnderlying =
				String(
						payload.ajRuntime.underlying ??
						""
				)
						.trim()
						.toUpperCase()
						.replace(/-EQ$/i, "");
		
		const chartExpiry =
				String(
						payload.ajRuntime.expiry ??
						""
				)
						.trim();
		
		const chartStrike =
			Number(payload.ajRuntime.strike);
		
		const chartOptionType =
				String(
						payload.ajRuntime.currentOptionType ??
						""
				)
						.trim()
						.toUpperCase();
		
		const isOptionChart =
				Boolean(
						chartUnderlying &&
						chartExpiry &&
						Number.isFinite(chartStrike) &&
						/^(CE|PE)$/.test(chartOptionType)
				);
		
		const baseOptionResult =
				isOptionChart
					? {
					optionSymbol:
							`${chartUnderlying} ${chartExpiry} ${chartStrike}${chartOptionType}`,
		
					recommendedOption:
							`${chartUnderlying} ${chartExpiry} ${chartStrike}${chartOptionType}`,
		
					underlying:
							chartUnderlying,
		
					expiry:
							chartExpiry,
		
					strike:
							chartStrike,
		
					optionType:
							chartOptionType as "CE" | "PE",
		
					// AJ FIX: build the ATM/ITM/OTM suggestions around
					// the CHART CONTRACT itself, not a spot lookup —
					// on an option chart, optionInputs.spotPrice is
					// the option's PREMIUM (~300), not the index level
					// (~73500), so resolving from it produced nonsense
					// strikes like 200CE/500PE. ITM/OTM = chart strike
					// +/- one strike step of the underlying. Fully
					// guarded so the chart can never crash.
					...(() => {
						try {
							const underlying =
								String(chartUnderlying ?? "").toUpperCase();

							const step =
								underlying.includes("BANK") ||
								underlying.includes("SENSEX") ||
								underlying.includes("BANKEX")
									? 100
									: 50;

							// For a CE chart: ITM is TWO steps BELOW,
							// OTM one step ABOVE (house convention,
							// matching the reference platform). For a
							// PE chart: the reverse. ATM stays the
							// chart strike.
							const isPE =
								String(chartOptionType).toUpperCase() === "PE";

							const itmStrike = isPE
								? chartStrike + (step * 2)
								: chartStrike - (step * 2);

							const otmStrike = isPE
								? chartStrike - step
								: chartStrike + step;

							// Format the expiry the same way the engine's
							// display symbols do (DDMMM, e.g. 01OCT).
							const expText = (() => {
								// AJ FIX: always build the expiry text from
								// a parsed date with a zero-padded day
								// (06OCT, not 6OCT) regardless of whether
								// chartExpiry is ISO, Date, or other.
								const months = [
									"JAN", "FEB", "MAR", "APR", "MAY", "JUN",
									"JUL", "AUG", "SEP", "OCT", "NOV", "DEC"
								];
								const d = new Date(String(chartExpiry));
								if (!Number.isNaN(d.getTime())) {
									return `${String(d.getDate()).padStart(2, "0")}${months[d.getMonth()]}`;
								}
								// Fallback: ISO-like.
								const match = String(chartExpiry).match(
									/^(\d{4})-(\d{2})-(\d{2})$/
								);
								if (match) {
									return `${match[3]}${months[Number(match[2]) - 1]}`;
								}
								// AJ FIX: compact form like "6OCT" —
								// zero-pad the day (06OCT).
								const compact =
									/^(\d{1,2})([A-Z]{3})$/i.exec(
										String(chartExpiry).trim()
									);
								if (compact) {
									return `${String(Number(compact[1])).padStart(2, "0")}${compact[2].toUpperCase()}`;
								}
								return String(chartExpiry).toUpperCase();
							})();

							const chartSym =
								`${chartUnderlying} ${expText} ${chartStrike}${chartOptionType}`;

							return {
								atmStrike: chartStrike,
								itmStrike,
								otmStrike,
								atmSymbol: chartSym,
								itmSymbol:
									`${chartUnderlying} ${expText} ${itmStrike}${chartOptionType}`,
								otmSymbol:
									`${chartUnderlying} ${expText} ${otmStrike}${chartOptionType}`
							};
						} catch {
							return {
								atmStrike: chartStrike,
								itmStrike: chartStrike,
								otmStrike: chartStrike,
								atmSymbol:
									`${chartUnderlying} ${chartExpiry} ${chartStrike}${chartOptionType}`,
								itmSymbol:
									`${chartUnderlying} ${chartExpiry} ${chartStrike}${chartOptionType}`,
								otmSymbol:
									`${chartUnderlying} ${chartExpiry} ${chartStrike}${chartOptionType}`
							};
						}
					})(),
		
					direction:
							payload.tradeDirectionFinal,
		
					strikeDistance: 0,
					premium: 0,
					impliedVolatility: 0,
					delta: 0,
					gamma: 0,
					theta: 0,
					vega: 0,
					liquidityScore: 0,
					isRecommended: true,
					confidenceScore: 0,
					recommendationReason:
						"Existing option chart contract."
				}
				: OptionRecommendation.evaluate(
						payload.optionInputs.underlying,
						payload.optionInputs.spotPrice,
						payload.tradeDirectionFinal
				);
		
		const optionResult =
			isOptionChart
				? {
			...baseOptionResult,
			
		optionSymbol:
			`${chartUnderlying} ${
				(() => {
					// AJ FIX: same zero-padded expiry logic as
					// baseOptionResult (Date parse → ISO → compact).
					const months = [
						"JAN", "FEB", "MAR", "APR", "MAY", "JUN",
						"JUL", "AUG", "SEP", "OCT", "NOV", "DEC"
					];
					const d = new Date(String(chartExpiry));
					if (!Number.isNaN(d.getTime())) {
						return `${String(d.getDate()).padStart(2, "0")}${months[d.getMonth()]}`;
					}
					const match = chartExpiry.match(
						/^(\d{4})-(\d{2})-(\d{2})$/
					);
					if (match) {
						return `${match[3]}${months[Number(match[2]) - 1]}`;
					}
					const compact =
						/^(\d{1,2})([A-Z]{3})$/i.exec(
							String(chartExpiry).trim()
						);
					if (compact) {
						return `${String(Number(compact[1])).padStart(2, "0")}${compact[2].toUpperCase()}`;
					}
					return String(chartExpiry).toUpperCase();
				})()
			} ${chartStrike}${chartOptionType}`,
		
		recommendedOption:
			`${chartUnderlying} ${
				(() => {
					const match = chartExpiry.match(
						/^(\d{4})-(\d{2})-(\d{2})$/
					);
		
					if (!match) {
						return chartExpiry.toUpperCase();
					}
		
					const months = [
						"JAN", "FEB", "MAR", "APR", "MAY", "JUN",
						"JUL", "AUG", "SEP", "OCT", "NOV", "DEC"
					];
		
					return `${match[3]}${months[Number(match[2]) - 1]}`;
				})()
			} ${chartStrike}${chartOptionType}`,
			
			underlying:
				chartUnderlying,
			
			expiry:
				chartExpiry,
			
			strike:
				chartStrike,
			
			optionType:
				chartOptionType as "CE" | "PE",
			
			// AJ FIX: keep the resolved ATM/ITM/OTM strikes and
			// symbols from baseOptionResult (live spot based) —
			// do NOT collapse them back onto the chart contract,
			// so the ITM suggestion works inside option charts too.
			isRecommended:
				true
		}
		: baseOptionResult;

        //--------------------------------------------------
        // INDEX BIAS PUBLISH / READ
        //
        // An option chart has no independent "index bias" -
        // its DIR must mirror whichever bias the underlying
        // index chart currently shows. Index charts publish
        // their bias every cycle; option charts read it back
        // for display only. Execution levels (entry/SL/TP)
        // are untouched - those stay driven by the option's
        // own premium price action.
        //--------------------------------------------------

        const rootSymbolMatch =
            chartSymbol
                .replace(/^[A-Z]+:/i, "")
                .match(/^(NIFTY|BANKNIFTY|FINNIFTY|MIDCPNIFTY)/i);

        const rootSymbol =
            rootSymbolMatch
                ? rootSymbolMatch[1].toUpperCase()
                : "";

        if (rootSymbol && !isOptionChart) {

            AJDashboardAdapter.setIndexBias(
                rootSymbol,
                payload.tradeDirectionFinal
            );

        }

        const dashboardDirection =
            (rootSymbol && isOptionChart)
                ? (
                    AJDashboardAdapter.getIndexBias(rootSymbol) ??
                    payload.tradeDirectionFinal
                )
                : payload.tradeDirectionFinal;

        runtimeCompat.dashboardDirection =
            dashboardDirection;

        //--------------------------------------------------
        // STATE MACHINE
        // Phase 1
        // Lifecycle controller.
        // No trading logic changes.
        //--------------------------------------------------

        const stateInputs = {

            ...payload.stateInputs,

            //--------------------------------------------------
            // Context
            //--------------------------------------------------

			tradeDirection:
				payload.tradeDirectionFinal,

			longScore:
				contextResult.longScore,
			
			shortScore:
				contextResult.shortScore,
			
			tradeScore:
				contextResult.tradeScore,
			
			tradeDirectionFinal:
				contextResult.tradeDirectionFinal,

            //--------------------------------------------------
            // Confidence (AJ v2)
            //--------------------------------------------------

            confidence:
                payload.ajRuntime.contextConfidence,

            executionConfidence:
                payload.ajRuntime.executionConfidence,

            institutionalConfidence:
                payload.ajRuntime.institutionalScore,

            //--------------------------------------------------
            // Authority
            //--------------------------------------------------

            executionAllowed:
                authorityResult.executionAllowed,

            canEnter:
                payload.riskInputs.entryPrice > 0,

			entryPrice:
                payload.riskInputs.entryPrice,

            positionOpen:
                executionResult.inPosition,

            executionAcknowledged:
                executionResult.executionApproved,

            //--------------------------------------------------
            // Trade Mode Thresholds
            //--------------------------------------------------

            minimumTradeScore:

                RuntimeParameters.forChart(
                    payload.ajRuntime.chartId ??
                    payload.ajRuntime.symbol
                ).minimumTradeScore,

            //--------------------------------------------------
            // RV-09B
            // MODE CORE READINESS
            //
            // These three were hardcoded false in AJPayloadBuilder.ts
            // and never overridden, so StateMachine's genericReady was
            // always false and ARMED could never reach CONFIRMED, in
            // any mode. aiResult/smcResult only exist here (computed
            // earlier in this same function) — AJPayloadBuilder.ts
            // runs before either engine, so it can't supply these.
            //
            // common_originalCoreReady is an inference: for pure
            // Confidence/Score mode there's no separate "core engine"
            // the way AI/SMC have one, so this reuses the same context
            // check SCAN already required. Adjust if your intended
            // definition differs.
            //--------------------------------------------------

            common_originalCoreReady:
                contextResult.ctxLong ||
                contextResult.ctxShort,

            common_aiCoreReady:
                aiResult.aiCorePass,

            common_aiSmcCoreReady:
                smcResult.smcCorePass,

            //--------------------------------------------------
            // AI
            //--------------------------------------------------

            aiTrendLong:
                payload.ajRuntime.aiTrendLong,

            aiTrendShort:
                payload.ajRuntime.aiTrendShort,

            aiInstitutionalLong:
                payload.ajRuntime.aiInstitutionalLong,

            aiInstitutionalShort:
                payload.ajRuntime.aiInstitutionalShort,

            aiMarketStructureBull:
                payload.ajRuntime.aiMarketStructureBull,

            aiMarketStructureBear:
                payload.ajRuntime.aiMarketStructureBear,

            //--------------------------------------------------
            // Runtime
            //--------------------------------------------------

            engineState:
                payload.stateInputs.engineState,

            barIndex:
                payload.ajRuntime.barIndex,

            bias:
                payload.tradeDirectionFinal,

            lastBias:
                payload.stateInputs.lastBias

        };

		//--------------------------------------------------
		// AJ PAPER POSITION - lifecycle exit (see PaperPosition.ts)
		//
		// ChartWindow never reports an open position, so the StateMachine
		// could not leave EXECUTED. A trade is "open" from the cycle after
		// it entered EXECUTED until its stop loss / TP3 / new day / timeout.
		//--------------------------------------------------
		const paperTrade =
			PaperPosition.get(lockKey);

		const paperExit =
			PaperPosition.check(
				lockKey,
				payload.ajRuntime.candles as Parameters<typeof PaperPosition.check>[1],
				{
					closeOnNewDay:
						!stateInputsCompat.isAdvCryptoSymbol
				}
			);

		stateInputs.positionOpen =
			paperTrade !== undefined;

		stateInputs.positionClosed =
			paperTrade !== undefined &&
			paperExit.exit;

        const stateResult =
            this.stateMachine.evaluate(
                stateInputs
            );

		// remember the executed plan the moment the trade enters EXECUTED
		if (
			stateResult.enteredExecuted === true &&
			execEntryPrice > 0
		) {
			const paperCandles = payload.ajRuntime.candles;

			PaperPosition.start(
				lockKey,
				{
					entry: execEntryPrice,
					sl: execSlPrice,
					tp1: execTp1,
					tp2: execTp2,
					tp3: execTp3,
					dir: execDirection >= 0 ? 1 : -1,
					entryTime:
						paperCandles.length > 0
							? paperCandles[paperCandles.length - 1].time
							: 0,
					entryBar:
						payload.ajRuntime.barIndex
				}
			);
		}

		// lifecycle is back at SCAN / CLOSED: the paper position is over
		if (
			stateResult.engineState === "SCAN" ||
			stateResult.engineState === "CLOSED"
		) {
			PaperPosition.clear(lockKey);
		}

		//--------------------------------------------------
		// TRADE SNAPSHOT
		//
		// Once the StateMachine confirms that the trade has
		// entered EXECUTED, preserve the exact execution plan.
		//
		// This snapshot survives CLOSED/LOCKED states and prevents
		// the dashboard from recalculating ENTRY / SL / TP levels
		// from subsequent candles.
		//
		// A new snapshot is created ONLY when a new trade actually
		// reaches EXECUTED.
		//--------------------------------------------------
		
		if (
			stateResult.enteredExecuted === true &&
			execEntryPrice > 0
		) {
		
			AJDecisionEngine.lastTradeSnapshot[lockKey] = {
		
				entryPrice:
					execEntryPrice,
		
				stopLoss:
					execSlPrice,
		
				tp1:
					execTp1,
		
				tp2:
					execTp2,
		
				tp3:
					execTp3,
		
				optionSymbol:
					optionResult?.optionSymbol ??
					payload.ajRuntime.symbol ??
					"",
		
				direction:
					payload.tradeDirectionFinal,
				
				entryBarIndex:
					execEntryBarIndex
		
			};
		}
		
		//--------------------------------------------------
		// COMPATIBILITY VARIABLES
		//
		// AJ FIX: report the direction the trade ladder was
		// actually BUILT with (execDirection). Previously this
		// used payload.tradeDirectionFinal, which could flip
		// after the plan locked - producing "LONG" labels on a
		// SHORT ladder (SL above entry, TPs below).
		// For option charts execDirection is always 1 (buy-side
		// ladder, options-buy-only rule), so Indian-market
		// display stays "PE/CE buy long" as designed.
		//--------------------------------------------------
		
		//--------------------------------------------------
		// AJ DISPLAY: AUTH label (text only - authorityDecision / executionAllowed unchanged)
		//
		// 1) Option charts are always BOUGHT (CE or PE), so an approval is
		//    shown as BUY APPROVED even when the INDEX bias is bearish.
		// 2) ExecutionAuthority is re-evaluated on EVERY bar and its confidence
		//    swings around the threshold, so it flips to WAIT while a trade is
		//    running even though the trade was approved when it opened. While
		//    the lifecycle is EXECUTED or MANAGE that approval still stands.
		//--------------------------------------------------
		const authTradeActive =
			stateResult.engineState === "EXECUTED" ||
			stateResult.engineState === "MANAGE";
        const authorityDisplay =
            authorityResult as typeof authorityResult & {
                authorityText?: string;
            };

		const authCurrentText =
			String(authorityDisplay.authorityText ?? "");

		if (execIsOptionChart && /APPROVED$/.test(authCurrentText)) {
			authorityDisplay.authorityText = "BUY APPROVED";
		}
		else if (authTradeActive && authCurrentText === "WAIT") {
			authorityDisplay.authorityText =
				(execIsOptionChart || execDirection > 0)
					? "BUY APPROVED"
					: "SELL APPROVED";
		}
		const tradeDirection =
			execDirection;
		
		const executionAllowed =
			authorityResult.executionAllowed;

		//--------------------------------------------------
		// ENTRY SIGNAL EVENTS
		//
		// These are ONE-SHOT lifecycle events.
		// Do not derive BUY/SELL markers directly from
		// tradeDirection because direction can remain LONG
		// or SHORT across multiple candles.
		//--------------------------------------------------

		const longSignal =
			stateResult.enteredExecuted === true &&
			tradeDirection === 1;

		const shortSignal =
			stateResult.enteredExecuted === true &&
			tradeDirection === -1;
		
		//--------------------------------------------------
		// DASHBOARD TRADE PLAN
		//
		// ACTIVE states use the current locked execution plan.
		//
		// CLOSED/LOCKED states use the last executed trade
		// snapshot. They must NOT fall back to live candle
		// calculations.
		//--------------------------------------------------
		
		const lastTrade =
			AJDecisionEngine.lastTradeSnapshot[lockKey];
		
		const lifecycleIsClosed =
			stateResult.engineState === "CLOSED";
		
		const dashboardTradePlan =
			lifecycleIsClosed && lastTrade
		
				? lastTrade
		
				: {
					entryPrice:
						execEntryPrice,
		
					stopLoss:
						execSlPrice,
		
					tp1:
						execTp1,
		
					tp2:
						execTp2,
		
					tp3:
						execTp3
				};
	
        //--------------------------------------------------
        // Runtime Synchronization
        //--------------------------------------------------

		payload.ajRuntime.engineState =
            stateResult.engineState;

		payload.ajRuntime.executionReady =
			stateResult.readyForExecution;

		// RV-21
		// executionResult.inPosition was computed but never written
		// back onto ajRuntime.positionOpen. AJPayloadBuilder.ts derives
		// stateInputs.positionClosed from the STALE ajRuntime.positionOpen
		// (set before this cycle's execution ran), so a trade that just
		// entered MANAGE looked already closed on the very next tick,
		// firing MANAGE -> CLOSED one cycle after execution.
		
		payload.ajRuntime.positionOpen =
			executionResult.inPosition;

		//--------------------------------------------------
		// CLEAR TRADE PLAN LOCK ON RESET
		//
		// Once the state machine reports SCAN or CLOSED after
		// this cycle's transition, drop the cached plan so the
		// NEXT opportunity computes a brand new entry/SL/TP
		// from that moment's live price instead of reusing a
		// stale one from the trade that just ended.
		//--------------------------------------------------

		if (
			stateResult.engineState === "SCAN" ||
			stateResult.engineState === "CLOSED"
		) {
			delete AJDecisionEngine.tradePlanLock[lockKey];
		}

        //--------------------------------------------------
        // Pipeline Trace
        //--------------------------------------------------

		AJPipelineTrace.stage(
            traceId,
            "stateMachine",
            {

                executed: true,

                passed:
                    stateResult.readyForExecution,

                value:
                    contextResult.tradeScore,

                message:
                    EngineState[
                        stateResult.engineState
                    ],

                details: {

                    stateScanReady:
                        stateResult.stateScanReady,

                    stateConfirmReady:
                        stateResult.stateConfirmReady,

                    genericReady:
                        stateResult.genericReady,

                    readyForExecution:
                        stateResult.readyForExecution,

                    enteredArmed:
                        stateResult.enteredArmed,

                    enteredConfirmed:
                        stateResult.enteredConfirmed,

                    enteredExecuted:
                        stateResult.enteredExecuted,

                    enteredManage:
                        stateResult.enteredManage,

                    tradeDirection:
                        payload.tradeDirectionFinal,

                    executionAllowed:
                        authorityResult.executionAllowed,

                    confidence:
                        payload.ajRuntime.contextConfidence

                }

            }
        );

		//--------------------------------------------------
		// RV-14
		// PIPELINE TRACE UPDATE
		//
		// .stage() above only ever writes the nested details of
		// ONE named stage. The top-level snapshot fields
		// AJDebugBuilder.ts actually reads (trace.direction,
		// trace.longScore, trace.tradeScore, trace.lifecycle,
		// trace.aiBestScore, trace.aiBestDir) are only set once —
		// to their defaults, inside AJPipelineTrace.begin() — and
		// .update(), the only method that can change them, was
		// never called anywhere in this file. This single call
		// closes that gap.
		//--------------------------------------------------

		// RV-22
		// scoreComposition (ema/vwap/cvd/bos/choch/htf/aiTrend) is
		// computed inside ContextEngine.evaluate() but never returned
		// on ContextResult, so it never reached this file. The debug
		// dashboard's expected shape (ema, vwap, cvd, adx, context,
		// insideBar, boost) doesn't map 1:1 onto AJ v2's real engine
		// output either — insideBar and boost have no equivalent
		// anywhere in the current pipeline, left at 0 rather than
		// invented. Everything else below maps to a real ContextResult
		// field already present on contextResult.
		
		const scoreBreakdown = {
			ema: contextResult.emaScore ?? 0,
			vwap: contextResult.vwapScore ?? 0,
			cvd: contextResult.orderFlowScore ?? 0,
			adx: payload.ajRuntime.adx ?? 0,
			context: contextResult.contextScore,
			insideBar: contextResult.insideBarScore ?? 0,
			boost: contextResult.boostScore ?? 0
		};

		AJPipelineTrace.update(
			traceId,
			{
				direction:
					tradeDirection,

				longScore:
					contextResult.longScore,

				shortScore:
					contextResult.shortScore,

				tradeScore:
					contextResult.tradeScore,

				lifecycle:
					stateResult.engineState,

				tradeMode:
					payload.ajRuntime.tradeEngineMode,

				aiScoreLong:
					aiResult.aiScoreLong,

				aiScoreShort:
					aiResult.aiScoreShort,

				aiBestScore:
					aiResult.aiBestScore,

				aiBestDir:
					aiResult.aiBestDir,

				smcCorePass:
					smcResult.smcCorePass,

				authorityApproved:
					authorityResult.authorityApproved,

				barIndex:
					payload.ajRuntime.barIndex,

				scoreBreakdown
			}
		);

        //--------------------------------------------------
        // PIPELINE DIAGNOSTICS
        //--------------------------------------------------

        const pipelineDiagnostics = {

            context:
                null,

            confidence:
                null,

            authority:
                null,

            state:
                null,

            execution:
                null

        };
		
		//--------------------------------------------------
		// AJ v2 Decision Snapshot
		//--------------------------------------------------
	
		const authorizationDiagnostics = {

			approved:
				authorityResult.executionAllowed,
		
			requestedMode:
				payload.ajRuntime.requestedTradeEngineMode ??
				"AUTO",
		
			effectiveMode:
				payload.ajRuntime.effectiveCalculationMode ??
				payload.ajRuntime.tradeEngineMode,
		
			environment:
				AJRuntimeParameters.developerRuntimeOverride ? "DEVELOPMENT" : "PRODUCTION",
		
			marketProfile:
				payload.ajRuntime.enableAdvancedCrypto
					? "ADVANCED_CRYPTO"
					: "NORMAL",
		
			strategyProfile:
				runtimeParameters.smcProfile ??
				"SCALPER",
		
			baseScore:
				context.tradeScore,
		
			finalConfidence:
				payload.ajRuntime.executionConfidence,
		
			requiredConfidence:
				AJRuntimeParameters.confidenceThreshold,
		
			riskScore:
				Number(riskQualificationResult.qualificationScore ?? 0),
		
			requiredRisk:
				(ExecutionAuthority as unknown as { minRiskScore?: number }).minRiskScore ??
				80,
		
			executionScore:
				payload.ajRuntime.executionConfidence,
		
			requiredExecution:
				AJRuntimeParameters.executionConfidence,
		
			blockers:
				authorityResult.rejectionReasons,
		
			warnings:
				riskQualificationResult.rejectionReasons,
		
			marketRegime:
				payload.ajRuntime.marketRegime,
		
			syncState:
				syncResult.enabled
					? (
						syncResult.aligned
							? "ALIGNED"
							: syncResult.detached
								? "DETACHED"
								: "MISMATCH"
					)
					: "OFF"
		};
		
		const decisionSnapshot: AJDecisionSnapshot = {
		
			runtime:
				payload.ajRuntime,
		
			context:
				contextResult as unknown as AJDecisionSnapshot["context"],
		
			confidence:
				confidenceResult,
		
			authority:
				authorityResult,
		
			execution:
				executionResult,
		
			state:
				stateResult as unknown as AJDecisionSnapshot["state"],
		
			option:
				optionResult as unknown as AJDecisionSnapshot["option"],
		
			ai:
				aiResult as unknown as AJDecisionSnapshot["ai"],
		
			smc:
				smcResult as unknown as AJDecisionSnapshot["smc"],
		
			diagnostics:
				pipelineDiagnostics,

			authorization:
				authorizationDiagnostics,
		
			trace:
				AJPipelineTrace.get(traceId) as unknown as AJDecisionSnapshot["trace"]
		
		};
		
        //--------------------------------------------------
        // FINAL ROUTER OUTPUT
        // Pine Decision Router
        //--------------------------------------------------
		runtimeCompat.decisionSnapshot =
			decisionSnapshot;
		
        //--------------------------------------------------
        // RETURN
        //--------------------------------------------------

        return {

            //--------------------------------------------------
            // PIPELINE RESULTS
            //--------------------------------------------------

            context: contextResult,
			authority: authorityResult,
            state: stateResult,
			option:	optionResult,
			execution: executionResult,
			pipelineDiagnostics: pipelineDiagnostics,

            decision: {
                context: contextResult,
                authority: authorityResult,
                state: stateResult,
				option:	optionResult,
            },

            //--------------------------------------------------
            // EXECUTION SUMMARY
            //--------------------------------------------------

            tradeDirectionFinal: tradeDirection,
            direction: tradeDirection,
            dashboardDirection: dashboardDirection,

            longSignal: longSignal,
            shortSignal: shortSignal,

            tradeMode:
                runtimeCompat.intelligentModeEnabled
                    ? "SCORE (INTELLIGENT)"
                    : `${payload.ajRuntime.tradeEngineMode} (MANUAL)`,

            canExecute: executionAllowed,
            executionAllowed: executionAllowed,
            lifecycleState: stateResult.engineState,

            //--------------------------------------------------
            // CONFIDENCE
            //--------------------------------------------------

            tradeScore: contextResult.tradeScore,
            confidence: payload.ajRuntime.executionConfidence,

			//--------------------------------------------------
			// TRADE PLAN
			//
			// IMPORTANT:
			// Never use payload.riskInputs.entryPrice here for the
			// dashboard because that value changes with every candle.
			//
			// dashboardTradePlan is frozen at execution and remains
			// available after CLOSED.
			//--------------------------------------------------
			
			entryPrice:
				dashboardTradePlan.entryPrice ?? null,
			
			stopLoss:
				dashboardTradePlan.stopLoss ?? null,
			
			tp1:
				dashboardTradePlan.tp1 ?? null,
			
			tp2:
				dashboardTradePlan.tp2 ?? null,
			
			tp3:
				dashboardTradePlan.tp3 ?? null,

			// AJ TRADE-MGMT: tp/sl hit, trailing SL, re-entry
			...mgmtView,

            //--------------------------------------------------
            // OPTION OUTPUT
            //--------------------------------------------------

			optionSymbol: optionResult.optionSymbol,
            optionType: optionResult.optionType,
            strike: optionResult.strike,

            //--------------------------------------------------
            // SMC VISUAL ZONES
            //--------------------------------------------------

            demandZones: payload.ajRuntime.demandZones ?? [],

            supplyZones: payload.ajRuntime.supplyZones ?? [],

            fvgZones: payload.ajRuntime.fvgZones ?? [],

            liquidityZones: payload.ajRuntime.liquidityZones ?? [],

            orderBlockZones: payload.ajRuntime.orderBlockZones ?? [],

			// RV-31
			// targetZones/neutralZones were hardcoded [] — never
			// populated anywhere in the pipeline. Target Zone now
			// tracks TP3 whenever a trade plan is approved; Neutral
			// Zone shows the recent 20-bar range whenever Authority
			// is WAIT (no active trade bias).
			targetZones:
				executionResult.plan.approved && payload.ajRuntime.candles.length > 0
					? [{
						id: `target-${payload.ajRuntime.symbol}-${payload.ajRuntime.barIndex}`,
						type: "target",
						from: payload.ajRuntime.candles[
							Math.max(0, payload.ajRuntime.candles.length - 20)
						].time,
						to: payload.ajRuntime.current.time,
						high: executionResult.plan.tp3 + (execAtr * 0.15),
						low: executionResult.plan.tp3 - (execAtr * 0.15),
						color: "rgba(0, 255, 68, 0.15)",
						borderColor: "rgba(0, 255, 68, 0.7)",
						opacity: 0.15,
						label: "TARGET Zone"
					}]
					: [],

			neutralZones:
				authorityResult.authorityDecision === "WAIT" && payload.ajRuntime.candles.length > 0
					? [{
						id: `neutral-${payload.ajRuntime.symbol}-${payload.ajRuntime.barIndex}`,
						type: "neutral",
						from: payload.ajRuntime.candles[
							Math.max(0, payload.ajRuntime.candles.length - 20)
						].time,
						to: payload.ajRuntime.current.time,
						high: Math.max(
							...payload.ajRuntime.candles
								.slice(-20)
								.map((c) => c.high)
						),
						low: Math.min(
							...payload.ajRuntime.candles
								.slice(-20)
								.map((c) => c.low)
						),
						color: "rgba(255, 255, 255, 0.06)",
						borderColor: "rgba(255, 255, 255, 0.25)",
						opacity: 0.06,
						label: "NEUTRAL Zone"
					}]
					: [],

            //--------------------------------------------------
            // RUNTIME OUTPUTS
            //--------------------------------------------------

            runtimeResult:
                payload.ajRuntime,

			decisionResult: {
			
				context: contextResult,
			
				authority:
					authorityResult,
			
				state:
					stateResult,
			
				option:
					optionResult,
			
				execution:
					executionResult,
			
				risk:
					riskQualificationResult
			},

            stats: {

                marketRegime:
                    payload.ajRuntime.marketRegime,

                trendConfidence:
                    payload.ajRuntime.trendConfidence,

                structureConfidence:
                    payload.ajRuntime.structureConfidence,

                liquidityConfidence:
                    payload.ajRuntime.liquidityConfidence,

                contextConfidence:
                    payload.ajRuntime.contextConfidence,

                executionConfidence:
                    payload.ajRuntime.executionConfidence,

                institutionalConfidence:
                    payload.ajRuntime.institutionalScore

            },

            overlays: {
                runtimeIntelligence:
                    payload.ajRuntime.runtimeIntelligence

            },

			//--------------------------------------------------
			// DEBUG
			//--------------------------------------------------
			
			debug:
				AJDebugBuilder.build(decisionSnapshot)

        };
    }
}








