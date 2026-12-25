/****************************************************************************************
 *
 *
 * Purpose:
 * Public exports for the AJ Institutional OrderFlow engine.
 *
 * Responsibility:
 * Provides a single entry point for importing the OrderFlow engine,
 * input contracts, and result contracts throughout the AJ platform.
 *
 * AJ Institutional Architecture
 *
 * MarketStateEngine
 *          │
 *          ▼
 * OrderFlowEngine
 *          │
 *          ▼
 * MarketStructureEngine
 *
 ****************************************************************************************/

// ENGINE

export { OrderFlowEngine } from "./OrderFlowEngine";

// TYPES

export type {
  OrderFlowInput
} from "./OrderFlowTypes";

// RESULT

export type {
  OrderFlowResult
} from "./OrderFlowResult";
