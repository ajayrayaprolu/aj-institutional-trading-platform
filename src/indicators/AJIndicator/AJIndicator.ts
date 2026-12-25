/**
 * Public indicator facade.
 *
 * Accepts the canonical indicator payload, delegates analysis and decision
 * work to AJDecisionEngine, and returns the normalized AJIndicatorResult.
 * Trading rules and mutable runtime state belong to the dedicated engines.
 */

import { AJDecisionEngine } from "./AJDecisionEngine";

import type {
  AJIndicatorPayload,
  AJIndicatorResult
} from "./AJTypes";

// AJ INDICATOR

export class AJIndicator {

  // DECISION ENGINE

  private readonly engine =
    new AJDecisionEngine();

  // CALCULATE

  calculate(
    payload: AJIndicatorPayload
  ): AJIndicatorResult {

    // EXECUTE COMPLETE PIPELINE

    const result =
      this.engine.evaluate(
        payload
      );

    // RETURN CANONICAL RESULT

    return result;

  }

}
