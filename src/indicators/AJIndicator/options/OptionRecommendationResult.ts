/**
 * Normalized option recommendation returned by OptionRecommendationEngine.
 * Includes the selected contract, strike and expiry alternatives, option
 * Greeks, liquidity, confidence, and recommendation rationale.
 */

export interface OptionRecommendationResult {

  // RECOMMENDED CONTRACT

  optionSymbol: string;

  recommendedOption: string;

  // OPTION DETAILS

  underlying: string;

  optionType: "CE" | "PE" | "";

  strike: number;
  atmStrike: number;
  itmStrike: number;
  otmStrike: number;

  atmSymbol: string;
  itmSymbol: string;
  otmSymbol: string;

  direction: number;

  // EXPIRY

  expiry: string;

  expiryMode:

  | "WEEKLY"

  | "MONTHLY"

  | "CUSTOM";

  // STRIKE SELECTION

  strikeMode:

  | "ATM"

  | "ITM"

  | "OTM"

  | "CUSTOM";

  strikeDistance: number;

  // CONTRACT QUALITY

  premium: number;

  impliedVolatility: number;

  delta: number;

  gamma: number;

  theta: number;

  vega: number;

  liquidityScore: number;

  // VALIDATION

  isRecommended: boolean;

  confidenceScore: number;

  recommendationReason: string;

}
