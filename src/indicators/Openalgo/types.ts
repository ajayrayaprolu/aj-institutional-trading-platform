// File : src/indicators/Openalgo/types.ts
/** Array-based OHLCV interface for the OpenAlgo TypeScript port. */
export interface OHLCV {
  open?: readonly number[];
  high?: readonly number[];
  low?: readonly number[];
  close: readonly number[];
  volume?: readonly number[];
}
export type IndicatorResult = number[] | Record<string, number[]>;
export interface IndicatorOptions { period?: number; fastPeriod?: number; slowPeriod?: number; signalPeriod?: number; multiplier?: number; kPeriod?: number; dPeriod?: number; }
export type IndicatorFunction = (data: OHLCV, options?: IndicatorOptions) => IndicatorResult;
