//======================================
// src/types/ChartConfig.ts
// AJ v2 - Chart Configuration
//======================================

import type {
  ChartStyle
} from "../components/ChartStyleSelector";

//======================================
// CHART INDICATORS
//======================================

export interface ChartIndicators {

  ema: boolean;
  ema9?: boolean;
  ema21?: boolean;
  /** Legacy workspace field; ignored by the renderer after EMA 50 was renamed to EMA 21. */
  ema50?: boolean;
  supertrend?: boolean;

  vwap: boolean;

  rsi: boolean;

  atr: boolean;

  adx: boolean;

  ajindicator: boolean;
  ajspotsniper?: boolean;

}

//======================================
// CHART CONFIGURATION
//======================================

export interface CandleColors {
  upColor: string;
  downColor: string;
  borderUpColor: string;
  borderDownColor: string;
  wickUpColor: string;
  wickDownColor: string;
}


export interface ChartConfig {
  id: number;
  symbol: string;
  displayName?: string;
  yahooSymbol?: string;
  timeframe: string;
  datasource: string;
  chartStyle: ChartStyle;
  indicators: ChartIndicators;
  candleColors?: CandleColors;
  backgroundColor?: string;
  exchange?: string;
  segment?: string;
  feedSource?: string;
  underlying?: string;
  expiry?: string;
  strike?: number;
  optionType?: string;
  brokerSymbol?: string;
  instrumentId?: string;
  tokenIdentifier?: string;
  lotSize?: number;
  tickSize?: number;
  instrumentType?: string;
  /** Per-chart AJ Institutional Dashboard visibility; legacy workspaces default to ON. */
  institutionalDashboardEnabled?: boolean;
}
