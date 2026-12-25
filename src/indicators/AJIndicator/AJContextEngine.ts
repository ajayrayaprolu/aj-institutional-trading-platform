/**
 * Coordinates market-context and confidence engines.
 *
 * Produces the combined context result consumed by AJDecisionEngine. This
 * module orchestrates dedicated engines; it does not calculate signals,
 * perform market analysis, or make trading decisions itself.
 */

// Canonical Context Orchestrator

import { ContextEngine } from "./context/ContextEngine";
import { ConfidenceEngine } from "./engines/Confidence";
import { AJLoggingGate } from "./debug/AJLoggingGate";

import type { ContextInputs } from "./context/AJContextTypes";
import type { AJContextResult } from "./AJTypes";
import type { ConfidenceInput } from "./engines/Confidence";

// AJ CONTEXT ENGINE

export class AJContextEngine {

  // SUB ENGINES

  private readonly contextEngine =
    new ContextEngine();

  // ConfidenceEngine is currently used statically.

  // CONTEXT + CONFIDENCE

  evaluate(
    contextInputs: ContextInputs,
    confidenceInput: ConfidenceInput
  ): AJContextResult {

    // BUILD MARKET CONTEXT

    const context =
      this.contextEngine.evaluate(
        contextInputs
      );

    // FINAL FIX
    // CANONICAL PROPAGATION

    confidenceInput.tradeDirection =
      context.tradeDirectionFinal;

    // CONFIDENCE

    const confidenceResult =
      ConfidenceEngine.evaluate(
        confidenceInput
      );

    // TRACE (Temporary)

    AJLoggingGate.group("[RV-07E TRACE]");
    // CONTEXT PRODUCER

    AJLoggingGate.table({

      contextEngine: {

        ctxLong:
          context.ctxLong,

        ctxShort:
          context.ctxShort,

        contextTradeDirection:
          context.tradeDirectionFinal

      }

    });
    // ROUTING RESULT
    AJLoggingGate.table({

      routing: {

        canonicalTradeDirection:
          context.tradeDirectionFinal,

        confidenceTradeDirection:
          confidenceInput.tradeDirection,

        directionsMatch:
          context.tradeDirectionFinal ===
          confidenceInput.tradeDirection,

        ctxLong:
          context.ctxLong,

        ctxShort:
          context.ctxShort

      }

    });
    // CONFIDENCE RESULT
    AJLoggingGate.table({

      confidenceEngine: {

        receivedTradeDirection:
          confidenceInput.tradeDirection,

        receivedAuthorityDecision:
          confidenceInput.authorityDecision,

        confidence:
          confidenceResult.confidence,

        confidenceGrade:
          confidenceResult.confidenceGrade,

        recommendation:
          confidenceResult.recommendation,

        tradeQualified:
          confidenceResult.tradeQualified,

        evidenceCount:
          confidenceResult.evidence.length

      }

    });

    AJLoggingGate.groupEnd();

    // RETURN CANONICAL OUTPUT

    return {

      ...context,

      // RV-09A
      // REMOVED the longScore/shortScore/tradeScore
      // overrides that used to sit here. context already
      // carries the correct weighted longScore/shortScore
      // (e.g. 85/15) and tradeScore = Math.max(longScore,
      // shortScore) via the ...context spread above — the
      // 3 deleted lines were replacing all of that with
      // contextScore (same number for BOTH long and short)
      // and confluenceScore (silently ~contextScore/3,
      // since institutionalScore and confluenceScore are
      // both hardcoded 0 upstream). stateInputs.tradeScore
      // in AJDecisionEngine.ts is StateMachine's ONLY score
      // gate for SCAN -> ARMED, so this needs to be real.

      // RV-07G
      // Forward the canonical value ContextEngine already
      // computed instead of re-deriving it here. The old
      // re-derivation (ctxLong ? 1 : ctxShort ? -1 : 0) had
      // no guard against ctxLong and ctxShort both being
      // true, so it could disagree with context.tradeDirectionFinal,
      // which correctly resolves that conflicting case to 0.

      tradeDirectionFinal:
        context.tradeDirectionFinal

    };

  }

}
