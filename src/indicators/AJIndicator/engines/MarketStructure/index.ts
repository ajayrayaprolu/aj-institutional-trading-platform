/****************************************************************************************
 *
 *
 * Purpose:
 * Public exports for the AJ Institutional Market Structure Engine.
 *
 * This file serves as the single entry point for all Market Structure
 * contracts, engine implementations and result types.
 *
 * AJ Institutional Architecture
 *
 * MarketState
 *      │
 *      ▼
 * OrderFlow
 *      │
 *      ▼
 * MarketStructure
 *      │
 *      ▼
 * Liquidity
 ****************************************************************************************/

// ENGINE

export { MarketStructureEngine } from "./MarketStructureEngine";

// RESULT

export type { MarketStructureResult } from "./MarketStructureResult";

// TYPES

export type {
  MarketBias,
  BOSStrength,
  StructureSide,
  MarketStructureType,
  StructureEvent,
  BOSInformation,
  CHOCHInformation,
  InternalStructure,
  ExternalStructure,
  MarketStructureConfig
} from "./MarketStructureTypes";

export {
  DEFAULT_MARKET_STRUCTURE_CONFIG
} from "./MarketStructureTypes";
