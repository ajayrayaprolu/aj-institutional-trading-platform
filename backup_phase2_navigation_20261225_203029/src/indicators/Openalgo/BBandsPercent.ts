// File : src/indicators/Openalgo/BBandsPercent.ts
import { BollingerBands } from './core';
import type { OHLCV, IndicatorOptions } from './types';
/** Alias module. Returns upper/middle/lower bands; percent-B can be derived from those outputs. */
export default (data: OHLCV, options: IndicatorOptions = {}) => BollingerBands(data, options);
export { BollingerBands };
