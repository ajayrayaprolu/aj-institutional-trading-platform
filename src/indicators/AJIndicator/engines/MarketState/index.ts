/****************************************************************************************
 *
 *
 * Purpose:
 * Public exports for the AJ Institutional MarketState engine.
 *
 * Responsibility:
 * Provides a single import point for the MarketState engine,
 * input types, and result contracts.
 *
 * AJ Institutional Architecture:
 *
 * Raw Market Data
 *      │
 *      ▼
 * MarketStateEngine
 *      ▼
 * OrderFlowEngine
 ****************************************************************************************/

// ENGINE

export { MarketStateEngine } from "./MarketStateEngine";

// TYPES

export type {
  MarketStateInput
} from "./MarketStateTypes";

// RESULT

export type {
  MarketStateResult
} from "./MarketStateResult";
