//====================================
//File : src/charts/OverlayManager.ts
//=====================================

import type {Candle} from "../types/Candle";
import {EMA} from "../indicators/EMA";
import {VWAP} from "../indicators/VWAP";
import {RSI} from "../indicators/RSI";
import { SuperTrend } from "../indicators/SuperTrend";
import {ATR} from "../indicators/ATR";
import { ADX } from "../indicators/ADX/ADX";

export class OverlayManager {

  static buildEMA(
    candles: Candle[],
    period = 20
  ) {

    const values =
      EMA.calculate(
        candles.map(
          c => c.close
        ),
        period
      );

    return values.map(
      (v, i) => ({
        time:
          candles[
            i + period - 1
          ].time,
        value: v
      })
    );

  }

  static buildVWAP(
    candles: Candle[],
    source: "typical" | "close" = "typical"
  ) {

    const values =
      VWAP.calculate(
        candles,
        source
      );

    return candles.map(
      (c, i) => ({
        time: c.time,
        value: values[i]
      })
    );

  }

  static buildVWAPBands(candles: Candle[], multiplier = 2) {
    const bands = VWAP.calculateBands(candles, multiplier);
    return {
      upper: candles.map((candle, index) => ({ time: candle.time, value: bands.upper[index] })),
      lower: candles.map((candle, index) => ({ time: candle.time, value: bands.lower[index] })),
    };
  }


  static buildSuperTrend(
    candles: Candle[],
    period = 7,
    multiplier = 3
  ) {
    const results = SuperTrend.calculateResults(candles, period, multiplier);

    return results.flatMap((result, i) =>
      result.valid && result.value !== null
        ? [{ time: candles[i].time, value: result.value }]
        : []
    );
  }
  static buildRSI(
    candles: Candle[],
    period = 9,
    useRequestedPeriod = false
  ) {

    const values =
      RSI.calculate(
        candles.map(
          c => c.close
        ),
        useRequestedPeriod ? period : 14
      );

    return values.map(
      (v, i) => ({
        time:
          candles[
          i + period
          ].time,
        value: v
      })
    );

  }

  static buildATR(
    candles: Candle[],
    period = 14
  ) {

    const values =
      ATR.calculate(
        candles,
        period
      );

    return values.map(
      (v, i) => ({
        time:
          candles[
          i + period - 1
          ].time,
        value: v
      })
    );

  }

  static buildADX(
    candles: Candle[],
    period = 14
  ) {

    const values =
      ADX.calculate(
        candles,
        period
      );

    return values.map(
      (v, i) => ({
        time:
          candles[
            i + period
          ].time,
        value: v
      })
    );

  }

}
