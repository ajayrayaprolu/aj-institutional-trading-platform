// AJ Spot SMC + Sniper : shared types + default settings
// Reverse-engineered from the SARMA "Spot & SMC Mentor" (index chart)
// and "SMC Sniper" (option premium chart) indicators.

import type { Candle } from "../../types/Candle";

export type AJCandle = Candle;

// SETTINGS (names mirror the TradingView inputs dialogs)
export interface AJSpotSniperSettings {

  // Spot & SMC Mentor
  swingLeft: number;
  swingRight: number;
  ntzGap: number;
  ntzOffset: number;
  ntzMaxWidth: number;       // max height of the no-trade box in points (Pine: No-TradeZone Width Max)
  ntzDisplayBars: number;    // how many bars back the current no-trade box starts (Pine: Current No-Trade Range)
  zoneMaxAgeBars: number;    // SMC zones older than this many bars after confirmation are dropped (Pine: SMC Zone Age Max)
  maxZones: number;          // Pine: Max Zones Kept (oldest dropped first)
  zoneFloorAtr: number;      // Pine zonefix4: Zone Minimum Thickness (ATR multiple)
  zonesPerSide: number;      // Pine zonefix4: Zones Shown Per Side (display only)
  sensexZoneRule: boolean;   // Pine zonefix4: SENSEX price inside a live zone = SIDEWAYS
  niftyResShift: number;     // Pine zonefix5: draw NIFTY resistance boxes this many points higher (look only)
  showSMCZones: boolean;
  showMentorDashboard: boolean;

  // SMC Sniper
  obDisplacement: number;
  optionBuyerMode: boolean;
  waitForTargetSL: boolean;
  requireAboveAvgVolume: boolean;
  requireAboveVWAP: boolean;
  minTargetPoints: number;
  cooldownBars: number;
  useTrailingSL: boolean;
  trailingATRMult: number;
  niftyMaxSLCap: number;
  sensexMaxSLCap: number;
  otherMaxSLCap: number;
  showFVGOB: boolean;
  maxSniperZones: number;      // Pine sniper v8: Maximum visible zones per side
  showExtraBoxes: boolean;     // sweep / trap / trade-result boxes (TS only, not in Pine)
  tradesDrawn: number;
  tradesOnChart: number;       // trades drawn on the option chart (Pine v9: 1)
  sarmaFirstBack: number;      // SARMA sweep: earliest candle back (0-2)
  sarmaExit: boolean;          // SARMA exits: close at T3, stop only trails, no re-entry
  sarmaLastBack: number;       // SARMA sweep: oldest candle back (2-4)

  // merged-indicator extras
  enableSpotMentor: boolean;   // Spot Mentor: index chart analysis; on an option chart it only feeds the mentor dock (never gates trades)
  entryMode: "sarma" | "classic";   // sarma = sweep 2-4 bars ago + green candle (matches SARMA, 2026-10-26); classic = previous rule (not in the panel)
  confirmMode: "strict" | "bull" | "reclaim" | "green" | "none";   // entry confirm-candle rule (calibration; not in the panel)
  enableSniper: boolean;       // SMC Sniper: runs on the option premium chart
  t2Mult: number;          // fitted from screenshots: T1~1R, T2~2R, T3~2.8R
  t3Mult: number;
  sweepLookback: number;
  swingLen: number;

  // re-entry (mirrors the AJ ReEntryEngine: a protected winner pulls back to its entry, then confirms)
  enableReEntry: boolean;
  maxReEntries: number;
  reEntryCooldownBars: number;
  reEntryWindowBars: number;
}

export const DEFAULT_AJ_SPOT_SNIPER_SETTINGS: AJSpotSniperSettings = {
  swingLeft: 10,
  swingRight: 10,
  ntzGap: 25,
  ntzOffset: 15,
  ntzMaxWidth: 75,
  ntzDisplayBars: 12,
  zoneMaxAgeBars: 300,
  maxZones: 20,
  zoneFloorAtr: 0.05,
  zonesPerSide: 2,
  sensexZoneRule: true,
  niftyResShift: 8,
  showSMCZones: true,
  showMentorDashboard: true,

  obDisplacement: 0.8,
  optionBuyerMode: true,
  waitForTargetSL: true,
  requireAboveAvgVolume: false,
  requireAboveVWAP: false,
  minTargetPoints: 10,
  cooldownBars: 1,
  useTrailingSL: true,
  trailingATRMult: 2.3,
  niftyMaxSLCap: 20,
  sensexMaxSLCap: 60,
  otherMaxSLCap: 40,
  showFVGOB: false,
  maxSniperZones: 4,
  showExtraBoxes: false,
  tradesDrawn: 10,
  tradesOnChart: 1,
  sarmaFirstBack: 2,
  sarmaExit: true,
  sarmaLastBack: 4,

  enableSpotMentor: true,
  enableSniper: true,
  entryMode: "sarma",
  confirmMode: "strict",
  t2Mult: 2.0,
  t3Mult: 2.8,
  sweepLookback: 12,
  swingLen: 3,

  enableReEntry: true,
  maxReEntries: 2,
  reEntryCooldownBars: 3,
  reEntryWindowBars: 30
};

// SPOT MENTOR
export type SpotZoneKind =
  | "RESISTANCE"
  | "SUPPORT"
  | "FLIPPED_SUPPORT"
  | "FLIPPED_RESISTANCE";

export type SpotMood = "BULLISH" | "BEARISH" | "SIDEWAYS";

export interface SpotZone {
  kind: SpotZoneKind;
  top: number;
  bottom: number;
  start: number;
  end: number | null;
  big: boolean;
  trap: boolean;
  flipIdx?: number;
  trapIdx?: number;
  label: string;
  show?: boolean;    // true = drawn (Pine zonefix4 display filter: nearest zones per side)
}

export interface SpotReversal {
  idx: number;       // candle that triggered it
  top: number;       // range of the zone that was touched
  bottom: number;
  bull: boolean;
}

/** Same values as the Pine DEBUG row, so both can be compared on screen. */
export interface SpotDebugRow {
  vwap: number;
  structure: "BULL-STR" | "BEAR-STR" | "MIXED";
  near: boolean;
  live: number;
  aged: number;
  made: number;
  above: number | null;
  aboveTop: number | null;
  belowBottom: number | null;
  below: number | null;
  inZone: boolean;
  ph: number | null;
  pl: number | null;
  s15High: number | null;
  s15Low: number | null;
  brk: "UP" | "DN" | "-";
  brkBarsAgo: number | null;
  range: "ABOVE" | "BELOW" | "INSIDE";
}

export interface NoTradeZone {
  bottom: number;
  top: number;
  start: number;
}

export interface SpotDashboard {
  marketMood: string;
  mentorAdvice: string;
  bestCE: string;
  bestPE: string;
  timeframeRule: string;
  spotPrice: number;     // price the strikes were computed from (last spot close)
  strikeStep: number;
}

export interface SpotResult {
  zones: SpotZone[];
  noTradeZone: NoTradeZone | null;
  vwap: number[];
  moodSeries: SpotMood[];
  dashboard: SpotDashboard;
  reversal: SpotReversal | null;                        // the one HIGH PROBABILITY REVERSAL box
  liveCue: { bull: boolean; price: number } | null;     // text cue on the unclosed candle
  debug: SpotDebugRow;
}

// SNIPER
export type SniperStatus =
  | "RUNNING"
  | "TP1_HIT"
  | "TP2_HIT"
  | "TP3_HIT"
  | "SL_HIT"
  | "TRAIL_SL_HIT"
  | "SESSION_END";

export interface SniperEvent {
  idx: number;
  type: string;
  price: number;
}

export interface SniperTrade {
  id: number;
  idx: number;
  time: number;
  entry: number;
  sl: number;
  sl0: number;
  t1: number;
  t2: number;
  t3: number;
  tp1: boolean;
  tp2: boolean;
  tp3: boolean;
  trail: boolean;
  hh: number;
  status: SniperStatus;
  exit: number | null;
  exitIdx: number | null;
  reason: string;
  spotMood: SpotMood | null;
  isReEntry: boolean;
  parentId: number | null;     // id of the original trade a re-entry belongs to
  slPath: { idx: number; sl: number; }[];
  events: SniperEvent[];
}

export interface SniperZone {
  kind: "BULL_OB" | "BULL_FVG" | "BEAR_OB" | "BEAR_FVG";
  top: number;
  bottom: number;
  start: number;
  end: number | null;
}

export interface SniperSweep {
  idx: number;
  level: number;
  low: number;
}

export interface SniperTrap {
  idx: number;
  level: number;
  top: number;
}

export interface SniperResult {
  trades: SniperTrade[];
  demand: SniperZone[];
  supply: SniperZone[];
  sweeps: SniperSweep[];
  traps: SniperTrap[];
  stats: { trades: number; closed: number; wins: number; points: number; };
}

// hard-coded SARMA session rules (no longer settings)
export const SNIPER_MAX_TRADES_PER_DAY = 100;
export const SNIPER_START_MIN = 9 * 60 + 15;     // 09:15 IST
export const SNIPER_END_MIN = 23 * 60 + 40;      // 23:40 IST

// timeframe of the index candles fetched for the Spot Mentor display on an option chart (SARMA spot indicator: 5m)
export const SPOT_FETCH_TF = "5m";
