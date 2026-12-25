/**
 * Rolling Breakout Box / Box Theory signal engine.
 *
 * The box on candle i is the high/low of the preceding N candles [i-N, i-1],
 * excluding candle i. A confirmed close above/below the box produces a BUY or
 * SELL event. This is a reusable, framework-neutral module because no app
 * source or existing signal interface was present in the workspace.
 *
 * The transcript mentions candle strength but gives no measurable formula.
 * The optional directional filter below checks candle color only; it does not
 * claim to reproduce an undisclosed strength threshold or pattern.
 *
 * Optional assumed exit: close a held long on a downside breakout and a held
 * short on an upside breakout. No stop loss or profit target is invented.
 */

import type { Candle as AppCandle } from "../types/Candle";
import type { IndicatorMeta, IndicatorParams, IndicatorPlot, LinePoint, MarkerPoint } from "./_catalog/IndicatorMeta";

export interface Candle {
  timestamp: number | string;
  open: number;
  high: number;
  low: number;
  close: number;
  /** Set false for a still-forming candle. Omit when input is close-only. */
  confirmed?: boolean;
}

export type BreakoutEvent = "BUY" | "SELL" | "EXIT_LONG" | "EXIT_SHORT";
export type Position = "FLAT" | "LONG" | "SHORT";

export interface BreakoutOptions {
  /** Number of prior candles used for the range. Defaults to 20. */
  lookback?: number;
  /** If true, require green candle for BUY and red candle for SELL. */
  requireDirectionalCandle?: boolean;
  /** If true, emit an assumed exit on an opposite breakout. Defaults to true. */
  closeOnOppositeBreakout?: boolean;
}

export interface BreakoutResult {
  timestamp: Candle["timestamp"];
  boxHigh: number | null;
  boxLow: number | null;
  events: BreakoutEvent[];
  position: Position;
}

const DEFAULT_LOOKBACK = 20;

/**
 * Calculate rolling box levels and confirmed breakout events for candle data.
 * State starts FLAT at the start of the provided array. For a continuing
 * stream, pass sufficient historical candles along with the latest candles,
 * or retain the returned position in the caller's state layer.
 */
export function calculateBreakoutBoxSignals(
  candles: readonly Candle[],
  options: BreakoutOptions = {},
): BreakoutResult[] {
  const lookback = options.lookback ?? DEFAULT_LOOKBACK;
  if (!Number.isInteger(lookback) || lookback < 1) {
    throw new RangeError("lookback must be a positive integer");
  }

  const requireDirectionalCandle = options.requireDirectionalCandle ?? false;
  const closeOnOppositeBreakout = options.closeOnOppositeBreakout ?? true;
  const results: BreakoutResult[] = [];
  let position: Position = "FLAT";

  for (let i = 0; i < candles.length; i += 1) {
    const candle = candles[i];
    const start = i - lookback;
    let boxHigh: number | null = null;
    let boxLow: number | null = null;
    const events: BreakoutEvent[] = [];

    if (start >= 0) {
      boxHigh = -Infinity;
      boxLow = Infinity;
      for (let j = start; j < i; j += 1) {
        boxHigh = Math.max(boxHigh, candles[j].high);
        boxLow = Math.min(boxLow, candles[j].low);
      }
    }

    const confirmed = candle.confirmed !== false;
    const bullish = candle.close > candle.open;
    const bearish = candle.close < candle.open;
    const longBreakout =
      boxHigh !== null &&
      candle.close > boxHigh &&
      (!requireDirectionalCandle || bullish);
    const shortBreakout =
      boxLow !== null &&
      candle.close < boxLow &&
      (!requireDirectionalCandle || bearish);

    if (confirmed) {
      if (closeOnOppositeBreakout && position === "LONG" && shortBreakout) {
        events.push("EXIT_LONG");
        position = "FLAT";
      } else if (closeOnOppositeBreakout && position === "SHORT" && longBreakout) {
        events.push("EXIT_SHORT");
        position = "FLAT";
      }

      if (position === "FLAT" && longBreakout) {
        events.push("BUY");
        position = "LONG";
      } else if (position === "FLAT" && shortBreakout) {
        events.push("SELL");
        position = "SHORT";
      }
    }

    results.push({
      timestamp: candle.timestamp,
      boxHigh,
      boxLow,
      events,
      position,
    });
  }

  return results;
}

//======================================================
// Auto-registration: metadata + declarative plot
// (adapter from the app Candle {time} to this module's Candle {timestamp})
//======================================================

export const meta: IndicatorMeta = {
  id: "BREAKOUTBOX",
  name: "Breakout Box",
  category: "Custom",
  pane: "overlay",
  description: "Rolling N-candle high/low box with BUY/SELL on a confirmed close outside the box.",
  params: [
    { key: "lookback", label: "Box Lookback (candles)", type: "number", default: 20, min: 2, max: 500 },
    { key: "requireDirectionalCandle", label: "Require green/red breakout candle", type: "boolean", default: false },
    { key: "closeOnOppositeBreakout", label: "Exit on opposite breakout", type: "boolean", default: true }
  ]
};

export function plot(candles: readonly AppCandle[], params: IndicatorParams): IndicatorPlot {
  const results = calculateBreakoutBoxSignals(
    candles.map(c => ({
      timestamp: c.time,
      open: c.open,
      high: c.high,
      low: c.low,
      close: c.close
    })),
    {
      lookback: Math.max(1, Math.floor(Number(params.lookback))),
      requireDirectionalCandle: Boolean(params.requireDirectionalCandle),
      closeOnOppositeBreakout: Boolean(params.closeOnOppositeBreakout)
    }
  );

  const high: LinePoint[] = [];
  const low: LinePoint[] = [];
  const markers: MarkerPoint[] = [];

  results.forEach((r, i) => {
    const time = candles[i].time;
    if (r.boxHigh !== null) high.push({ time, value: r.boxHigh });
    if (r.boxLow !== null) low.push({ time, value: r.boxLow });
    for (const e of r.events) {
      if (e === "BUY") markers.push({ time, position: "belowBar", shape: "arrowUp", color: "#22c55e", text: "BUY" });
      else if (e === "SELL") markers.push({ time, position: "aboveBar", shape: "arrowDown", color: "#ef4444", text: "SELL" });
      else markers.push({ time, position: e === "EXIT_LONG" ? "aboveBar" : "belowBar", shape: "circle", color: "#94a3b8", text: "EXIT" });
    }
  });

  return {
    series: [
      { kind: "line", id: "box-high", data: high, color: "#38bdf8", lineWidth: 1, lineStyle: 2 },
      { kind: "line", id: "box-low", data: low, color: "#f59e0b", lineWidth: 1, lineStyle: 2 },
      { kind: "markers", id: "box-signals", data: markers }
    ]
  };
}
