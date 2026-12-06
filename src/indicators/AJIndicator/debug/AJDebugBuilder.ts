/************************************************************************************************
// File : src/indicators/AJIndicator/debug/AJDebugBuilder.ts
 * AJDebugBuilder.ts
 *
 * Purpose:
 * Builds the unified developer debug model for AJ Institutional Indicator.
 *
 * This class does NOT calculate trading logic.
 * It is a presentation adapter that converts the canonical AJ v2 pipeline
 * outputs into a Pine-style debug dashboard, console tables and overlay
 * diagnostics.
 *
 * AJDebugBuilder is the single source of truth for every developer-facing
 * debug view.
 *
 * Responsibilities
 *
 * • Collect outputs from every completed pipeline stage
 * • Normalize runtime values into a common debug model
 * • Generate Pine-compatible debug metrics
 * • Build console/debug overlay tables
 * • Produce lifecycle diagnostics
 * • Display execution readiness
 * • Display routing decisions
 * • Display AI / SMC / Authority status
 * • Display pipeline execution state
 *
 * AJDebugBuilder never performs:
 *
 * • score calculations
 * • confidence calculations
 * • AI logic
 * • SMC logic
 * • authority decisions
 * • state transitions
 * • execution logic
 *
 * Those belong exclusively to their respective engines.
 *
 * ==============================================================================================
 *
 * AJ v2 Debug Pipeline
 *
 *                      AJDecisionEngine
 *                              │
 *                              ▼
 *                     ContextResult
 *                              │
 *                              ▼
 *                  ConfidenceResult
 *                              │
 *                              ▼
 *                        AIResult
 *                              │
 *                              ▼
 *                       SMCResult
 *                              │
 *                              ▼
 *                  AuthorityResult
 *                              │
 *                              ▼
 *                    StateResult
 *                              │
 *                              ▼
 *                    Runtime (ajRuntime)
 *                              │
 *                              ▼
 *                  AJDecisionSnapshot
 *                              │
 *                              ▼
 *                 Pipeline Diagnostics
 *                              │
 *                              ▼
 *                     AJDebugBuilder
 *                              │
 *                              ▼
 *                 AJDebugResult (Debug Model)
 *                              │
 *            ┌─────────────────┼──────────────────┐
 *            ▼                 ▼                  ▼
 *      Debug Overlay     Console Output     Developer Logs
 *
 * ==============================================================================================
 *
 * Canonical AJ v2 Inputs
 *
 * contextResult
 * confidenceResult
 * aiResult
 * smcResult
 * authorityResult
 * stateResult
 * payload.ajRuntime
 * AJPipelineTrace
 * pipelineDiagnostics
 *
 * AJDebugBuilder should consume ONLY these canonical outputs.
 *
 * Legacy execution/risk/option placeholders should not be used as primary
 * data sources. They may only be used temporarily during migration until
 * their dedicated AJ v2 engines are introduced.
 *
 ************************************************************************************************/

import { AJLoggingGate } from "./AJLoggingGate";
import { AJRuntimeParameters } from "../config/AJRuntimeParameters";
import type { AJDecisionSnapshot } from "./AJDecisionSnapshot";

//======================================================
// DEBUG CONTRACT
//======================================================

export interface AJDebugReasonGate {
    label:string;
    value:string;
    passed:boolean;
}

export interface AJDebugTradeReasons {
    summary:string;
    gates:AJDebugReasonGate[];
    positiveFactors:string[];
    negativeFactors:string[];
}

export interface AJDebugResult {

    //--------------------------------------------------
    // TRADE MODE ROUTER
    //--------------------------------------------------

    tradeEngineMode:string;
    routerMode:string;

    //--------------------------------------------------
    // PINE ENGINE STATE
    //--------------------------------------------------
    state:string;
    stateText:string;
	symbol:string;

    //--------------------------------------------------
    // TRADE MODE ROUTER
    //--------------------------------------------------
    requestedTradeEngineMode?:string;

    effectiveCalculationMode?:string;

    intelligentModeEnabled?:boolean;

    intelligentModeReason?:string;

    intelligentMarketRegime?:string;

    //--------------------------------------------------
    // DIRECTION VARIABLES
    //--------------------------------------------------
    direction:number;
    directionText:string;
    bias:number;

    //--------------------------------------------------
    // PIPELINE FLAGS
    //--------------------------------------------------
    scoreReady:boolean;
    contextReady:boolean;
    breakoutReady:boolean;
    executionReady:boolean;

    //--------------------------------------------------
    // CONFIDENCE
    //--------------------------------------------------
    confidence:number;
    aiConfidence:number;
    institutionalConfidence:number;

    //--------------------------------------------------
    // TRADE STATUS
    //--------------------------------------------------
    tradeActive:boolean;
    blockReason:string;

    //--------------------------------------------------
    // MARKET
    //--------------------------------------------------
    regime:string;

    //--------------------------------------------------
    // OPTIONS
    //--------------------------------------------------

    optionSymbol:string;
    optionUnderlying?:string;
    optionExpiry?:string;
    optionType?:string;
    optionStrike?:number;

    atmStrike:string;
    itmStrike:string;
    itmSymbol:string;
    otmStrike:string;

    //--------------------------------------------------
    // PINE STATUS DEBUG
    //--------------------------------------------------
    aiStatus:string;
    smcStatus:string;
    authorityStatus:string;

    //--------------------------------------------------
    // RAW DEBUG TEXT
    //--------------------------------------------------
    lines:string[];

    //--------------------------------------------------
    // REASON FOR TRADE (tooltip source)
    //--------------------------------------------------
    tradeReasons?:AJDebugTradeReasons;
}

//======================================================
// BUILDER
//======================================================

/**
 * Narrow presentation contracts for optional fields emitted by the decision
 * snapshot. These types are deliberately confined to the debug adapter; they
 * do not participate in scoring, signal generation, authority, or execution.
 */
interface AJDebugOptionFields {
    underlying?: string;
    symbol?: string;
    indexSymbol?: string;
    optionSymbol?: string;
    expiry?: string;
    optionType?: string;
    strike?: string | number;
    atmStrike?: string;
    itmStrike?: string;
    itmSymbol?: string;
    otmStrike?: string;
}

interface AJDebugRuntimeFields {
    symbol?: string;
    dashboardDirection?: number;
    cvdBull?: boolean;
    cvdBear?: boolean;
    enableAdvancedCrypto?: boolean;
    cryptoBTCMode?: boolean;
    intelligentModeEnabled?: boolean;
    effectiveCalculationMode?: string;
    tradeEngineMode?: string;
    requestedTradeEngineMode?: string;
    intelligentModeReason?: string;
}

interface AJDebugTraceStageFields {
    executed?: boolean;
    message?: string;
}

interface AJDebugPipelineTraceFields {
    lifecycle?: string;
    direction?: number;
    longScore?: number;
    shortScore?: number;
    tradeScore?: number;
    aiBestScore?: number;
    aiBestDir?: number;
    barIndex?: number | string;
    tradeMode?: string;
    scoreBreakdown?: {
        ema?: number;
        vwap?: number;
        cvd?: number;
        adx?: number;
        context?: number;
        insideBar?: number;
        boost?: number;
    };
    context?: AJDebugTraceStageFields;
    ai?: AJDebugTraceStageFields;
    smc?: AJDebugTraceStageFields;
    authority?: AJDebugTraceStageFields;
    stateMachine?: AJDebugTraceStageFields;
    execution?: AJDebugTraceStageFields;
}

interface AJDebugContextFields {
    tradeDirectionFinal?: number;
    volumeStatus?: string;
}

interface AJDebugStateFields {
    routeAISMC?: boolean;
    routeAI?: boolean;
}

interface AJDebugAiFields {
    aiBestScore?: number;
}

interface AJDebugSmcFields {
    smcCorePass?: boolean;
}

interface AJDebugAuthorityFields {
    authorityText?: string;
}
export class AJDebugBuilder {

	static build(
		snapshot: AJDecisionSnapshot
	): AJDebugResult {
	
		const {
		
			runtime,
			context,
			confidence,
			authority,
			execution,
			state,
			option,
			ai,
			smc,
			trace: snapshotTrace
		
		} = snapshot;
		
		const pipelineTrace =
			snapshotTrace;
		
		const chartId =
		(option as unknown as AJDebugOptionFields)?.underlying
		??
		(option as unknown as AJDebugOptionFields)?.symbol
		??
		(option as unknown as AJDebugOptionFields)?.indexSymbol
		??
		"GLOBAL";
	
		//--------------------------------------------------
		// OPTION CHART DETECTION
		//
		// Needed before DIRECTION is resolved. Options-buy
		// strategy means the debug DIR must always read LONG
		// on a CE/PE chart - only the raw index direction
		// (kept separately below as indexDirection) still
		// carries the real bullish/bearish index bias for
		// display context.
		//--------------------------------------------------

		const debugSymbol =
			(runtime as unknown as AJDebugRuntimeFields)?.symbol
			??
			"";

		const isOptionSymbol =
			/(CE|PE)$/i.test(debugSymbol);

		//--------------------------------------------------
		// DIRECTION
		//--------------------------------------------------

        const indexDirection =
                (runtime as unknown as AJDebugRuntimeFields)?.dashboardDirection
                ??
                (pipelineTrace as unknown as AJDebugPipelineTraceFields)?.direction
                ??
                context.tradeDirectionFinal
                ??
                (
                        context.ctxLong
                                ? 1
                                : context.ctxShort
                                        ? -1
                                        : 0
                );

        const direction =
                isOptionSymbol
                        ? 1                // options-buy: debug DIR always LONG
                        : indexDirection;  // index/stock chart: real bias direction
		
		//--------------------------------------------------
		// STATE
		//--------------------------------------------------
		
		const engineState =
			(pipelineTrace as unknown as AJDebugPipelineTraceFields)?.lifecycle
			??
			(
				typeof state?.engineState === "number"
					? (
						[
							"SCAN",
							"ARMED",
							"CONFIRMED",
							"EXECUTED",
							"MANAGE",
							"CLOSED"
						][state.engineState]
						?? "SCAN"
					)
					: String(
						state?.engineState
						?? "SCAN"
					)
			);

		//--------------------------------------------------
        // RUNTIME VALUES
        //--------------------------------------------------
		
        const runtimeLongScore =
            (pipelineTrace as unknown as AJDebugPipelineTraceFields)?.longScore
            ??
            context.longScore
            ??
            0;
		
        const runtimeShortScore =
            (pipelineTrace as unknown as AJDebugPipelineTraceFields)?.shortScore
            ??
            context.shortScore
            ??
            0;
		
		const runtimeTradeScore =
			(pipelineTrace as unknown as AJDebugPipelineTraceFields)?.tradeScore
			??
			context.tradeScore
			??
			0;

        const lifecycleState =
               engineState;

		//--------------------------------------------------
		// BLOCK REASON
		//--------------------------------------------------
		
		let blockReason = "READY";
		
		if (runtimeTradeScore <= 0)
			blockReason = "NO SCORE";
		
		else if (!authority.executionAllowed)
			blockReason =
				"AUTHORITY: " +
				(
					authority.rejectionReasons?.[0] ??
					"gate not met"
				);
		
		else if (!execution.canEnter)
			blockReason = "NO BREAKOUT";

		//--------------------------------------------------
		// RV-13 DEBUG BUILDER TRACE (Temporary)
		//--------------------------------------------------

		AJLoggingGate.group("[RV-13 DEBUG BUILDER]");

		AJLoggingGate.table({
			traceLookup: {
				traceFound: pipelineTrace != null,
				chartId
			}
		});

		AJLoggingGate.table({
			resolved: {
				direction,
				runtimeLongScore,
				runtimeShortScore,
				runtimeTradeScore,
				lifecycleState,
				blockReason
			}
		});

		AJLoggingGate.table({
			contextRaw: {
				ctxLong: context.ctxLong,
				ctxShort: context.ctxShort,
				contextTradeDirectionFinal: (context as unknown as AJDebugContextFields).tradeDirectionFinal,
				contextLongScore: context.longScore
			}
		});

		AJLoggingGate.groupEnd();

        //--------------------------------------------------
        // DEBUG MODEL
        //--------------------------------------------------

        const result:AJDebugResult = {

            state:
                lifecycleState,

            stateText:
                lifecycleState,

			symbol:
				(runtime as unknown as AJDebugRuntimeFields).symbol
				??
				"",

            tradeEngineMode:
                (
                    runtime.intelligentModeEnabled
                        ? "SCORE (INTEL)"
                        : `${runtime.effectiveCalculationMode ?? runtime.tradeEngineMode ?? "SCORE"} (MANUAL)`
                ),

            requestedTradeEngineMode:
                runtime.requestedTradeEngineMode ??
                runtime.tradeEngineMode ??
                "SCORE",

            effectiveCalculationMode:
                runtime.effectiveCalculationMode ??
                runtime.tradeEngineMode ??
                "SCORE",

            intelligentModeEnabled:
                runtime.intelligentModeEnabled ??
                false,

            intelligentModeReason:
                runtime.intelligentModeReason ??
                "",

            intelligentMarketRegime:
                runtime.intelligentMarketRegime ??
                runtime.marketRegime ??
                "UNKNOWN",

            routerMode:
                (state as unknown as AJDebugStateFields).routeAISMC
                    ? "AI_SMC"
                    : (state as unknown as AJDebugStateFields).routeAI
                        ? "AI"
                        : "SCORE",

            direction:
                direction,

            directionText:
                direction > 0
                    ? "LONG"
                    : direction < 0
                        ? "SHORT"
                        : "NONE",

            bias:
                direction,

            scoreReady:
                runtimeTradeScore > 0,

            contextReady:
                context.contextScore > 0,

            breakoutReady:
                context.ctxLong || context.ctxShort,

            executionReady:
                authority.executionAllowed,

            confidence:
                runtimeTradeScore,

			aiConfidence:
				Number(
					(ai as unknown as AJDebugAiFields)?.aiBestScore
					??
					(pipelineTrace as unknown as AJDebugPipelineTraceFields)?.aiBestScore
					??
					0
				),

			institutionalConfidence:
				Number(confidence.confidence ?? 0),

            tradeActive:
                runtime.positionOpen
                ?? false,

            blockReason,

            regime:
                "-",

            optionSymbol:
                    (option as unknown as AJDebugOptionFields)?.optionSymbol
                    ?? "-",

            optionUnderlying:
                    (option as unknown as AJDebugOptionFields)?.underlying
                    ?? "",

            optionExpiry:
                    (option as unknown as AJDebugOptionFields)?.expiry
                    ?? "",

            optionType:
                    (option as unknown as AJDebugOptionFields)?.optionType
                    ?? "",

            optionStrike:
                    Number.isFinite(
                        Number((option as unknown as AJDebugOptionFields)?.strike)
                    )
                        ? Number((option as unknown as AJDebugOptionFields)?.strike)
                        : undefined,

            atmStrike:
				(option as unknown as AJDebugOptionFields)?.atmStrike
				?? "-",

			itmStrike:
				(option as unknown as AJDebugOptionFields)?.itmStrike
				?? "-",

			// AJ ADD: engine-built ITM symbol (same builder that
			// produces the ATM symbol — correct format on all feeds).
			itmSymbol:
				(option as unknown as AJDebugOptionFields)?.itmSymbol
				?? "-",

			otmStrike:
				(option as unknown as AJDebugOptionFields)?.otmStrike
				?? "-",

			aiStatus:
				((pipelineTrace as unknown as AJDebugPipelineTraceFields)?.ai?.message)
				?? "BLOCK",
			
			smcStatus:
				(smc as unknown as AJDebugSmcFields)?.smcCorePass
					? "ACTIVE"
					: "NA",
			
			// AJ DISPLAY: authorityStatus - same rule as the AUTH row
			authorityStatus:
				(
					typeof (authority as unknown as AJDebugAuthorityFields)?.authorityText === "string" &&
					(authority as unknown as AJDebugAuthorityFields).authorityText !== ""
						? (authority as unknown as AJDebugAuthorityFields).authorityText
						: undefined
				)
				?? ((pipelineTrace as unknown as AJDebugPipelineTraceFields)?.authority?.message)
				?? blockReason,

            lines:[]
        };

		//--------------------------------------------------
		// PINE STYLE DEBUG TABLE
		//--------------------------------------------------
	
		const tradeMode =
			((pipelineTrace as unknown as AJDebugPipelineTraceFields)?.tradeMode)
			??
			result.routerMode;
			
		const scoreBreakdown =
			((pipelineTrace as unknown as AJDebugPipelineTraceFields)?.scoreBreakdown)
			??
			{
				ema:0,
				vwap:0,
				cvd:0,
				adx:0,
				context:0,
				insideBar:0,
				boost:0
			};
	
		const longScore =
			runtimeLongScore;
	
		const shortScore =
			runtimeShortScore;
	
		const tradeScore =
			runtimeTradeScore;
	
		const indexBiasText =
			indexDirection > 0
				? "BULLISH"
				: indexDirection < 0
					? "BEARISH"
					: "NEUTRAL";

		const optionBiasText =
			isOptionSymbol
				? "BULLISH"    // buy-only: option premium bias is always long
				: null;

		const directionLabel =
			direction > 0
				? "LONG"
				: direction < 0
					? "SHORT"
					: "NONE";

        const isOptionChart =
                isOptionSymbol;

        const optionType =
                isOptionChart
                        ? (
                                /CE$/i.test(result.symbol)
                                        ? "CE"
                                        : "PE"
                          )
                        : direction > 0
                                ? "CE"
                                : direction < 0
                                        ? "PE"
                                        : "-";
	
		const volumeText =
			(context as unknown as AJDebugContextFields).volumeStatus
			??
			(
				authority.executionAllowed
					? "PASS"
					: "VALIDATING"
			);
	
		const lifecycleText =
			lifecycleState;
	
		const barText =
			String(
				(pipelineTrace as unknown as AJDebugPipelineTraceFields)?.barIndex
				??
				"-"
			);
	
		const topRejectionReason =
			!authority.executionAllowed
				? (authority.rejectionReasons?.[0] ?? "No reason reported")
				: "";

		// AJ DISPLAY: AUTH row - prefer the engine's FINAL authorityText (corrected by
		// AJDecisionEngine after the pipeline trace was written); fall back to the old chain.
		const authorityText =
			(
				typeof (authority as unknown as AJDebugAuthorityFields)?.authorityText === "string" &&
				(authority as unknown as AJDebugAuthorityFields).authorityText !== ""
					? (authority as unknown as AJDebugAuthorityFields).authorityText
					: undefined
			)
			??
			((pipelineTrace as unknown as AJDebugPipelineTraceFields)?.authority?.message)
			??
			(
				authority.executionAllowed
					? "PASS"
					: topRejectionReason
			);

		//--------------------------------------------------
		// REASON FOR TRADE (tooltip source)
		//
		// Mirrors ExecutionAuthority.ts's actual
		// mandatoryGatesPassed formula: recommendation +
		// confidence threshold + trendAligned + orderFlow
		// confirmed. Everything else (momentum/structure/
		// institutional confluence) is scored but NOT
		// currently a hard gate - shown for context only.
		//--------------------------------------------------

		const reasonThreshold =
			AJRuntimeParameters.confidenceThreshold;

		const orderFlowConfirmed =
			(runtime as unknown as AJDebugRuntimeFields)?.cvdBull === true ||
			(runtime as unknown as AJDebugRuntimeFields)?.cvdBear === true;

		const gateConfidence =
			(confidence.aiConfidence ?? 0) >= reasonThreshold;

		const gateRecommendation =
			(confidence.recommendation ?? "NO_TRADE") !== "NO_TRADE";

		const gateTrend =
			authority.trendAligned;

		const failingMandatoryGate =
			!gateRecommendation
				? "No trade recommendation"
				: !gateConfidence
					? "Confidence below threshold"
					: !gateTrend
						? "Trend not aligned"
						: !orderFlowConfirmed
							? "Order Flow not confirmed"
							: "";

		result.tradeReasons = {

			summary:
				authority.executionAllowed
					? "READY"
					: (failingMandatoryGate || blockReason),

			gates: [
				{
					label: "Confidence (required)",
					value: `${Math.round(confidence.aiConfidence ?? 0)} / ${reasonThreshold}`,
					passed: gateConfidence
				},
				{
					label: "Recommendation (required)",
					value: confidence.recommendation ?? "NO_TRADE",
					passed: gateRecommendation
				},
				{
					label: "Trend Aligned (required)",
					value: authority.trendAligned ? "YES" : "NO",
					passed: gateTrend
				},
				{
					label: "Order Flow Confirmed (required)",
					value: orderFlowConfirmed ? "YES" : "NO",
					passed: orderFlowConfirmed
				},
				{
					label: "Momentum Aligned",
					value: authority.momentumAligned ? "YES" : "NO",
					passed: authority.momentumAligned
				},
				{
					label: "Structure Aligned",
					value: authority.structureAligned ? "YES" : "NO",
					passed: authority.structureAligned
				},
				{
					label: "Institutional Confluence",
					value: authority.institutionalConfluence ? "YES" : "NO",
					passed: authority.institutionalConfluence
				}
			],

			positiveFactors:
				confidence.positiveFactors ?? [],

			negativeFactors:
				confidence.negativeFactors ?? []

		};

		const runtimeModeLabel =
			AJRuntimeParameters.developerRuntimeOverride
				? "DEV"
				: "PROD";

		const scoreThreshold =
			AJRuntimeParameters.confidenceThreshold;

		const scoreThresholdText =
			`${tradeScore} (${runtimeModeLabel} ${
				tradeScore >= scoreThreshold ? ">" : "<"
			} ${scoreThreshold})`;
	
		const advCryptoActive =
			(runtime as unknown as AJDebugRuntimeFields)?.enableAdvancedCrypto === true;
		
		const advBTCActive =
			(runtime as unknown as AJDebugRuntimeFields)?.cryptoBTCMode === true;
		
        const intelligentMode =
            (runtime as unknown as AJDebugRuntimeFields)?.intelligentModeEnabled === true;

        const effectiveMode =
            (runtime as unknown as AJDebugRuntimeFields)?.effectiveCalculationMode
            ??
            (runtime as unknown as AJDebugRuntimeFields)?.tradeEngineMode
            ??
            tradeMode;

        const requestedMode =
            (runtime as unknown as AJDebugRuntimeFields)?.requestedTradeEngineMode
            ??
            (runtime as unknown as AJDebugRuntimeFields)?.tradeEngineMode
            ??
            "SCORE";

        const tradeModeDisplay =
            intelligentMode
                ? `SCORE (INTEL) → ${effectiveMode}`
                : `${requestedMode} (MANUAL)`;
		
		const col = (
			c1:string,
			c2:string,
			c3:string,
			c4:string
		)=>
		
			"║ "
			+ c1.padEnd(10," ")
			+ "│ "
			+ c2.padEnd(14," ")
			+ "│ "
			+ c3.padEnd(10," ")
			+ "│ "
			+ c4.padEnd(14," ")
			+ "║";
		
		const sep =
		"╠═══════════╪═══════════════╪═══════════╪═══════════════╣";

		const lines:string[] = [
		
		"╔═══════════╤═══════════════╤═══════════╤═══════════════╗",
		
		col(
			"SYMBOL",
			result.symbol,
			"TRADE MODE",
			tradeModeDisplay
		),
		
		col(
			"LIFE",
			lifecycleText,
			"BAR",
			barText
		),
		
        col(
            "REQUESTED",
            requestedMode,
            "EFFECTIVE",
            effectiveMode
        ),

        col(
            "INTEL",
            intelligentMode ? "ON" : "OFF",
            "REASON",
            String(
                (runtime as unknown as AJDebugRuntimeFields)?.intelligentModeReason ??
                "-"
            ).slice(0, 14)
        ),
		
		col(
			"ADVCRYPTO",
			advCryptoActive ? "ON" : "OFF",
			"BTC MODE",
			advBTCActive ? "ON" : "OFF"
		),
		
		sep,
		
		col(
			"Runtime",
			runtime != null ? "[OK]" : "[X]",
			"Context",
			(pipelineTrace as unknown as AJDebugPipelineTraceFields)?.context?.executed? "[OK]" : "[X]"
		),
		
		col(
			"Score",
			(pipelineTrace as unknown as AJDebugPipelineTraceFields)?.context?.executed? "[OK]" : "[X]",
			"AI",
			tradeMode === "SCORE"
				? "HIDDEN"
				: ((pipelineTrace as unknown as AJDebugPipelineTraceFields)?.ai?.executed? "[OK]" : "[X]")
		),
		
		col(
			"SMC",
			tradeMode === "SCORE"
				? "HIDDEN"
				: ((pipelineTrace as unknown as AJDebugPipelineTraceFields)?.smc?.executed? "[OK]" : "[X]"),
			"Authority",
			(pipelineTrace as unknown as AJDebugPipelineTraceFields)?.authority?.executed? "[OK]" : "[X]"
		),
		
		col(
			"State",
			(pipelineTrace as unknown as AJDebugPipelineTraceFields)?.stateMachine?.executed? "[OK]" : "[X]",
			"Execution",
			(pipelineTrace as unknown as AJDebugPipelineTraceFields)?.execution?.executed? "[OK]" : "[X]"
		),
		
		sep,
		
		col(
			"EMA",
			String(scoreBreakdown.ema),
			"VWAP",
			String(scoreBreakdown.vwap)
		),
		
		col(
			"CVD",
			String(scoreBreakdown.cvd),
			"ADX",
			Number(scoreBreakdown.adx ?? 0).toFixed(2)
		),
		
		col(
			"CTX",
			String(scoreBreakdown.context),
			"INSIDE",
			String(scoreBreakdown.insideBar)
		),
		
		col(
			"BOOST",
			String(scoreBreakdown.boost),
			"TOTAL",
			scoreThresholdText
		),
		
		sep,
		
		col(
			"LONG",
			String(longScore),
			"SHORT",
			String(shortScore)
		),
		
		...(isOptionChart
		? [
		
//		Index/stock chart: one row → BIAS | BULLISH/BEARISH | DIR | LONG/SHORT (unchanged behavior).
//		Option (CE/PE) chart: two rows → BIAS(IDX) | <real index bias> | DIR | LONG and BIAS(OPT) | BULLISH | (blank).
		
		col(
			"BIAS(IDX)",
			indexBiasText,
			"DIR",
			directionLabel
		),

		col(
			"BIAS(OPT)",
			optionBiasText ?? "-",
			"",
			""
		)

		]
		: [

		col(
			"BIAS",
			indexBiasText,
			"DIR",
			directionLabel
		)

		]),
		

        ...(isOptionChart
        ? [

        col(
                "OPTION",
                optionType,
                "",
                ""
        )

        ]
        : [

        col(
                "OPTION",
                optionType,
                "ATM",
                String(result.atmStrike)
        ),

        col(
                "",
                "",
                "ITM",
                String(result.itmStrike)
        ),

        col(
                "",
                "",
                "OTM",
                String(result.otmStrike)
        )

        ]),
		
		col(
			"VOL",
			volumeText,
			"AUTH",
			authorityText
		),
		// AJ DISPLAY: CONF row - the authority gates on CONFIDENCE, a different number
		// from the score (TOTAL). Score 100 with confidence 53 < 60 means no trade.
		col(
			"CONF",
			String(Math.round((confidence.aiConfidence ?? 0) * 10) / 10),
			"NEED",
			String(AJRuntimeParameters.authorityConfidenceThreshold)
		),
		
		...(!authority.executionAllowed
		? [
			col(
				"REASON",
				topRejectionReason,
				"",
				""
			)
		]
		: []),
		
		...(tradeMode !== "SCORE"
		? [
		
		sep,
		
		col(
			"AI SCORE",
			String((pipelineTrace as unknown as AJDebugPipelineTraceFields)?.aiBestScore?? 0),
			"AI DIR",
			((pipelineTrace as unknown as AJDebugPipelineTraceFields)?.aiBestDir?? 0) > 0
				? "LONG"
				: ((pipelineTrace as unknown as AJDebugPipelineTraceFields)?.aiBestDir?? 0) < 0
					? "SHORT"
					: "NONE"
		),
		
		col(
			"AI MODE",
			result.aiStatus,
			"SMC",
			result.smcStatus
		)
		
		]
		:[]),
		
		"╚═══════════╧═══════════════╧═══════════╧═══════════════╝"
		
		];
	
		result.lines = lines;
			
        return result;
    }
}
