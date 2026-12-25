//===========================================================
// File: src\strategyBuilder\strategytypes\StrategyCandle.ts
//===========================================================

import type { Candle } from "../../types/Candle";

/**
 * Canonical candle contract used by historical strategies.
 * Compatible with the existing broker candle model.
 */
export type StrategyCandle = Candle;

export type StrategyTimeframe =
    | "1m"
    | "3m"
    | "5m"
    | "10m"
    | "15m"
    | "30m"
    | "1h"
    | "1d";
