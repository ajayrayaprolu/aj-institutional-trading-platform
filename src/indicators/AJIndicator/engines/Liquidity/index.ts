/****************************************************************************************
 *
 *
 * Purpose:
 * Public exports for the AJ Institutional Liquidity Engine.
 *
 * This file provides the canonical entry point for all Liquidity Engine
 * components, including the engine implementation, result contract,
 * shared types, and default configuration.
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
 *      │
 *      ▼
 * OrderBlock
 ****************************************************************************************/

// ENGINE

export { LiquidityEngine } from "./LiquidityEngine";

// RESULT

export type {
  LiquidityResult
} from "./LiquidityResult";

// TYPES

export type {
  LiquidityBias,
  LiquiditySide,
  SweepType,
  RetailTrapType,
  StopHuntType,
  LiquidityState,
  LiquiditySignal,
  LiquidityLevel,
  RetailTrap,
  StopHunt,
  LiquidityVoid,
  FakeBreakout,
  LiquidityConfig
} from "./LiquidityTypes";

// DEFAULT CONFIGURATION

export {
  DEFAULT_LIQUIDITY_CONFIG
} from "./LiquidityTypes";
