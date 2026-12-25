// File : src/indicators/Openalgo/HistoricalVolatility.ts
import { calc, type S } from "./_formulaKernel";
/** HistoricalVolatility formula module. Inputs are chronological; optional high/low/open/volume arrays support OHLCV formulas. */
export function HistoricalVolatility(close:S, period=14, high:S=close, low:S=close, open:S=close, volume:S=close): ReturnType<typeof calc> { return calc("HistoricalVolatility", close, period, high, low, open, volume); }
export default HistoricalVolatility;
