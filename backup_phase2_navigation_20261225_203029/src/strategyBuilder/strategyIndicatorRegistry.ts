//===================================================
// File: src\strategyBuilder\strategyIndicatorRegistry.ts
//===================================================
import {
  SMA,
  EMA,
  WMA,
  VWAP,
  ADX,
  RSI,
  MACD,
  Stochastic,
  CCI,
  BollingerBands,
  ATR,
  OBV,
} from "../indicators/Openalgo";

// ============================================================
// Strategy Indicator Registry
//
// Responsibilities:
// 1. Register supported indicators.
// 2. Calculate from actual chronological OHLCV candles.
// 3. Return named numeric output series.
// 4. Reject unknown or unsupported indicators.
// 5. Keep the backtest evaluator independent of formulas.
// ============================================================

export type StrategyCandle = {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume?: number;
};

export type IndicatorContext = {
  candles: StrategyCandle[];
  period: number;
};

export type IndicatorSeries = Record<string, number[]>;

export type IndicatorDefinition = {
  id: string;
  label: string;
  defaultPeriod: number;
  outputs: string[];
  calculate: (context: IndicatorContext) => IndicatorSeries;
};

function buildInputs(candles: StrategyCandle[]) {
  if (!Array.isArray(candles) || candles.length === 0) {
    throw new Error("Indicator calculation requires historical candles.");
  }

  const open = candles.map(c => c.open);
  const high = candles.map(c => c.high);
  const low = candles.map(c => c.low);
  const close = candles.map(c => c.close);
  const volume = candles.map(c => c.volume ?? 0);

  const length = close.length;

  if (
    open.length !== length ||
    high.length !== length ||
    low.length !== length ||
    volume.length !== length
  ) {
    throw new Error("Historical OHLCV arrays have inconsistent lengths.");
  }

  for (let i = 0; i < length; i++) {
    if (
      !Number.isFinite(open[i]) ||
      !Number.isFinite(high[i]) ||
      !Number.isFinite(low[i]) ||
      !Number.isFinite(close[i]) ||
      !Number.isFinite(volume[i]) ||
      high[i] < low[i]
    ) {
      throw new Error(`Invalid OHLCV candle at index ${i}.`);
    }
  }

  return { open, high, low, close, volume };
}

function validatePeriod(period: number) {
  if (!Number.isInteger(period) || period < 1) {
    throw new Error("Indicator period must be a positive integer.");
  }
}

function numericOutput(
  name: string,
  values: number[],
  expectedLength: number
): IndicatorSeries {
  if (!Array.isArray(values) || values.length !== expectedLength) {
    throw new Error(`${name} returned an invalid historical series.`);
  }

  return { [name]: values };
}

function multiOutput(
  name: string,
  result: Record<string, number[]>,
  expectedLength: number,
  requiredFields: string[]
): IndicatorSeries {
  if (!result || typeof result !== "object") {
    throw new Error(`${name} returned an invalid result.`);
  }

  const normalized: IndicatorSeries = {};

  for (const field of requiredFields) {
    const values = result[field];

    if (!Array.isArray(values) || values.length !== expectedLength) {
      throw new Error(`${name}.${field} returned an invalid series.`);
    }

    normalized[field] = values;
  }

  return normalized;
}

// ============================================================
// Indicator definitions
// ============================================================

const definitions: IndicatorDefinition[] = [
  {
    id: "SMA",
    label: "Simple Moving Average",
    defaultPeriod: 14,
    outputs: ["value"],
    calculate: ({ candles, period }) => {
      validatePeriod(period);
      const { close } = buildInputs(candles);
      return numericOutput("value", SMA(close, period), close.length);
    },
  },
  {
    id: "EMA",
    label: "Exponential Moving Average",
    defaultPeriod: 14,
    outputs: ["value"],
    calculate: ({ candles, period }) => {
      validatePeriod(period);
      const { close } = buildInputs(candles);
      return numericOutput("value", EMA(close, period), close.length);
    },
  },
  {
    id: "WMA",
    label: "Weighted Moving Average",
    defaultPeriod: 14,
    outputs: ["value"],
    calculate: ({ candles, period }) => {
      validatePeriod(period);
      const { close } = buildInputs(candles);
      return numericOutput("value", WMA(close, period), close.length);
    },
  },
  {
    id: "VWAP",
    label: "Volume Weighted Average Price",
    defaultPeriod: 1,
    outputs: ["value"],
    calculate: ({ candles }) => {
      const { high, low, close, volume } = buildInputs(candles);
      return numericOutput("value", VWAP(high, low, close, volume), close.length);
    },
  },
  {
    id: "RSI",
    label: "Relative Strength Index",
    defaultPeriod: 14,
    outputs: ["value"],
    calculate: ({ candles, period }) => {
      validatePeriod(period);
      const { close } = buildInputs(candles);
      return numericOutput("value", RSI(close, period), close.length);
    },
  },
  {
    id: "MACD",
    label: "Moving Average Convergence Divergence",
    defaultPeriod: 12,
    outputs: ["macd", "signal", "histogram"],
    calculate: ({ candles }) => {
      const { close } = buildInputs(candles);
      return multiOutput("MACD", MACD(close), close.length, [
        "macd",
        "signal",
        "histogram",
      ]);
    },
  },
  {
    id: "Stochastic",
    label: "Stochastic Oscillator",
    defaultPeriod: 14,
    outputs: ["k", "d"],
    calculate: ({ candles, period }) => {
      validatePeriod(period);
      const { high, low, close } = buildInputs(candles);
      return multiOutput(
        "Stochastic",
        Stochastic(high, low, close, period),
        close.length,
        ["k", "d"]
      );
    },
  },
  {
    id: "CCI",
    label: "Commodity Channel Index",
    defaultPeriod: 14,
    outputs: ["value"],
    calculate: ({ candles, period }) => {
      validatePeriod(period);
      const { open, high, low, close, volume } = buildInputs(candles);
      const result = CCI(close, period, high, low, open, volume);
      if (!Array.isArray(result)) {
        throw new Error("CCI returned an unsupported result.");
      }
      return numericOutput("value", result, close.length);
    },
  },
  {
    id: "Bollinger Bands",
    label: "Bollinger Bands",
    defaultPeriod: 20,
    outputs: ["middle", "upper", "lower"],
    calculate: ({ candles, period }) => {
      validatePeriod(period);
      const { close } = buildInputs(candles);
      return multiOutput(
        "Bollinger Bands",
        BollingerBands(close, period),
        close.length,
        ["middle", "upper", "lower"]
      );
    },
  },
  {
    id: "ATR",
    label: "Average True Range",
    defaultPeriod: 14,
    outputs: ["value"],
    calculate: ({ candles, period }) => {
      validatePeriod(period);
      const { high, low, close } = buildInputs(candles);
      return numericOutput("value", ATR(high, low, close, period), close.length);
    },
  },
  {
    id: "ADX",
    label: "Average Directional Index",
    defaultPeriod: 14,
    outputs: ["value"],
    calculate: ({ candles, period }) => {
      validatePeriod(period);
      const { open, high, low, close, volume } = buildInputs(candles);
      const result = ADX(close, period, high, low, open, volume);

      if (!Array.isArray(result)) {
        throw new Error("ADX returned an unsupported result.");
      }

      return numericOutput("value", result, close.length);
    },
  },
  {
    id: "OBV",
    label: "On Balance Volume",
    defaultPeriod: 1,
    outputs: ["value"],
    calculate: ({ candles }) => {
      const { close, volume } = buildInputs(candles);
      return numericOutput("value", OBV(close, volume), close.length);
    },
  },
  {
    id: "Open",
    label: "Candle Open",
    defaultPeriod: 1,
    outputs: ["value"],
    calculate: ({ candles }) => {
      const { open } = buildInputs(candles);
      return numericOutput("value", open, open.length);
    },
  },
  {
    id: "High",
    label: "Candle High",
    defaultPeriod: 1,
    outputs: ["value"],
    calculate: ({ candles }) => {
      const { high } = buildInputs(candles);
      return numericOutput("value", high, high.length);
    },
  },
  {
    id: "Low",
    label: "Candle Low",
    defaultPeriod: 1,
    outputs: ["value"],
    calculate: ({ candles }) => {
      const { low } = buildInputs(candles);
      return numericOutput("value", low, low.length);
    },
  },
  {
    id: "Close",
    label: "Candle Close",
    defaultPeriod: 1,
    outputs: ["value"],
    calculate: ({ candles }) => {
      const { close } = buildInputs(candles);
      return numericOutput("value", close, close.length);
    },
  },
  {
    id: "Volume",
    label: "Candle Volume",
    defaultPeriod: 1,
    outputs: ["value"],
    calculate: ({ candles }) => {
      const { volume } = buildInputs(candles);
      return numericOutput("value", volume, volume.length);
    },
  },
];

// ============================================================
// Public registry API
// ============================================================

export const strategyIndicatorRegistry: Record<string, IndicatorDefinition> =
  Object.fromEntries(definitions.map(definition => [definition.id, definition]));

export function getStrategyIndicator(id: string): IndicatorDefinition {
  const definition = strategyIndicatorRegistry[id];

  if (!definition) {
    throw new Error(
      `Indicator "${id}" is not enabled in the historical strategy engine.`
    );
  }

  return definition;
}

export function getStrategyIndicatorOutputs(id: string): string[] {
  return [...getStrategyIndicator(id).outputs];
}

export function calculateStrategyIndicator(
  id: string,
  candles: StrategyCandle[],
  period: number
): IndicatorSeries {
  const definition = getStrategyIndicator(id);
  validatePeriod(period);

  const result = definition.calculate({ candles, period });

  for (const [field, values] of Object.entries(result)) {
    if (values.length !== candles.length) {
      throw new Error(`${id}.${field} returned an incorrect series length.`);
    }
  }

  return result;
}

export function getSupportedStrategyIndicators(): string[] {
  return Object.keys(strategyIndicatorRegistry);
}

