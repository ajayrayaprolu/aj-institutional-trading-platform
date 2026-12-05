//==================================
// src/runtime/PlotEngine.ts
//==================================

import type {Candle} from "../types/Candle";
import {IndicatorRuntime} from "./IndicatorRuntime";

export interface PlotSeries {
  name: string;
  points: {
    time: number;
    value: number;
  }[];
}

export class PlotEngine {
  static build(
    indicatorName: string,
    candles: Candle[]
  ): PlotSeries | null {
    const result =
      IndicatorRuntime.execute(
        indicatorName,
        candles
      );

    if (!result)
      return null;
  
    // Candle input selects the legacy runtime path. Validate its untyped
    // output before treating it as numeric plot data.
    const values: number[] =
        result.type === "legacy" &&
        Array.isArray(result.values) &&
        result.values.every(
          (value: unknown): value is number => typeof value === "number"
        )
          ? result.values
          : [];
    
    const offset =
        candles.length -
        values.length;

    return {
      name: indicatorName,
        points:
            values.map(
            (
                value: number,
                index: number
            ) => ({
            time:
              candles[
                index + offset
              ].time,
            value
          })
        )
    };
  }
}


