// File : src/indicators/Openalgo/MovingAverageEnvelopes.ts
import { calc, type S } from "./_formulaKernel";
/** MovingAverageEnvelopes formula module. Inputs are chronological; optional high/low/open/volume arrays support OHLCV formulas. */
export function MovingAverageEnvelopes(close:S, period=14, high:S=close, low:S=close, open:S=close, volume:S=close): ReturnType<typeof calc> { return calc("MovingAverageEnvelopes", close, period, high, low, open, volume); }
export default MovingAverageEnvelopes;
