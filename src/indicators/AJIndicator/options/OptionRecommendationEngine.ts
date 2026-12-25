/**
 * Resolves ATM, ITM, or OTM option recommendations and returns the selected
 * contract together with its strike and expiry alternatives.
 */

import { OptionContractResolver, type OptionContractConfig } from "./OptionContractResolver";
import type { OptionRecommendationResult } from "./OptionRecommendationResult";

export class OptionRecommendationEngine {

  static build(

    underlying: string,
    spot: number,
    direction: number,
    config?: OptionContractConfig
  ): OptionRecommendationResult {

    const EXCHANGE_KEY_TO_UNDERLYING: Record<string, string> = {
      "NSE_40000001": "NIFTY",
      "BSE_40000006": "SENSEX"
    };

    const normalizedUnderlying =
      EXCHANGE_KEY_TO_UNDERLYING[
      String(underlying ?? "").trim().toUpperCase()
      ] ?? underlying;

    const contract =
      OptionContractResolver.resolve(
        normalizedUnderlying,
        spot,
        direction,
        config
      );

    return {
      optionSymbol: contract.symbol,
      recommendedOption: contract.symbol,

      underlying: normalizedUnderlying,

      optionType:
        contract.optionType === "CE" ||
          contract.optionType === "PE"
          ? contract.optionType
          : "",
      strike: contract.strike,

      direction,

      expiry: contract.expiry.toISOString().slice(0, 10),

      expiryMode: "CUSTOM",
      strikeMode: "CUSTOM",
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
        "Canonical option contract resolved.",

      atmStrike: contract.atmStrike,
      itmStrike: contract.itmStrike,
      otmStrike: contract.otmStrike,

      atmSymbol: contract.atmSymbol,
      itmSymbol: contract.itmSymbol,
      otmSymbol: contract.otmSymbol,
    };
  }
}
