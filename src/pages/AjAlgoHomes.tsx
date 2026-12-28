/**
 * Main trading workspace for broker selection, chart orchestration, market
 * analysis, strategy tools, and account-level trading controls.
 * File : src\pages\AjAlgoHomes.tsx
 */

import { openBrokerLoginWithRelay } from "../utils/brokerCallbackRelay";
import { lazy, Suspense, useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { useTheme } from "../theme/ThemeContext";
import {
  clearNavigationState,
  getSelectedFeed,
  navigateToPage,
  navigateToPath,
  setNavigationUser,
  setSelectedFeed,
} from "../core/navigation/navigationController";
import ChartStyleSelector, { type ChartStyle } from "../components/ChartStyleSelector";
import { useAJSpotMentorEntries } from "../indicators/AJSpotSniper/AJSpotMentorStore";
import { mentorOptionStrikes } from "../indicators/AJSpotSniper/AJSpotMentorEngine";
import type { ChartIndicators } from "../types/ChartConfig";
import { puterChat } from "../services/puterAI";
import { getClientMarketSession } from "../core/MarketSession";
import { canonicalizeOptionInstrument, filterOptionResults, parseDerivativeSearchQuery as parseOptionSearchQuery } from "../utils/optionSearch";
import StrategyLibrary from "../strategyBots/StrategyBotLibrary";

// defer chart/workspace/settings code until rendered.
const LazyChartWindow = lazy(() => import("../components/ChartWindow"));
const LazyWorkspace8 = lazy(() => import("../layouts/Workspace8"));
const LazyAJSettingsPanel = lazy(() => import("../indicators/AJIndicator/config/AJIndicatorSettingsPanel"));
const LazyIndicatorSettingsPanel = lazy(() => import("../components/IndicatorSettingsPanel"));

import {
  Activity,
  ArrowDownRight,
  ArrowUpRight,
  Bell,
  Bot,
  BriefcaseBusiness,
  ChartNoAxesCombined,
  CheckCircle2,
  Circle,
  CircleUserRound,
  Clock3,
  Layers3,
  Moon,
  Minus,
  Plus,
  Pause,
  Search,
  Sun,
  Settings2,
  SlidersHorizontal,
  Square,
  Target,
  TrendingUp,
  LogOut,
  X,
} from "lucide-react";

type Feed = "fyers" | "indstocks" | "aliceblue" | "zerodha" | "dhan";
type AjAuthProfileTenantFields = {
  tenant_name?: string | null;
  tenantName?: string | null;
  tenant?: { name?: string | null; } | null;
  tenantMembership?: { tenantName?: string | null; } | null;
};
type SymbolSearchCategory = "ALL" | "STOCKS" | "F&O" | "INDICES";
type ActivityTab = "positions" | "orders" | "trades" | "history";
type TradeSetupSource = "AI_SKILLS" | "AJ_INDICATOR" | "AJ_SPOT_SNIPER";
type OptionSide = "CE" | "PE";
type OptionMoneyness = "ITM" | "ATM" | "OTM";
type TradeSetupFormState = {
  source: TradeSetupSource;
  budget: string;
  max_loss_per_trade_inr: string;
  cash_buffer_pct: string;
  max_position_pct: string;
  max_order_inr: string;
  min_order_inr: string;
  min_reward_risk: string;
  option_stop_loss_pct: string;
  product: "MIS" | "CNC";
};

const TRADE_SETUP_RISK_FIELDS = [
  ["max_loss_per_trade_inr", "Maximum loss per trade (INR)", "The most this one trade may lose if its stop is reached. Example: 1,000 caps the planned loss at ₹1,000."],
  ["cash_buffer_pct", "Cash buffer (%)", "The share of your budget kept unused. Example: 5% of ₹10,000 keeps ₹500 in cash and leaves ₹9,500 available for sizing."],
  ["max_position_pct", "Maximum position size (% of budget)", "The largest share of the budget allowed for this position after the cash buffer. Example: 50% with a ₹10,000 budget and 5% buffer caps it at ₹4,750."],
  ["max_order_inr", "Maximum order value (INR)", "A hard ceiling for the order's total value. Example: ₹5,000 prevents a larger order even when other limits allow it."],
  ["min_order_inr", "Minimum order value (INR)", "The smallest order value allowed for a proposal. Example: ₹500 rejects a proposal smaller than ₹500."],
] as const;

const TRADE_SETUP_OPTION_STOP_HELP = "Stop distance measured from the option premium. Example: 20% with a ₹100 entry premium places the stop near ₹80.";
const TRADE_SETUP_PRODUCT_HELP = "MIS is for intraday trades. CNC is for delivery or carry positions where the selected broker and instrument support it.";

type Instrument = {
  symbol: string;
  tradingSymbol?: string;
  displayName?: string;

  underlying?: string;
  expiry?: string;
  strike?: number | string;
  optionType?: string;

  exchange?: string;
  feedSource?: string;
  instrumentId?: string;
  tokenIdentifier?: string;

  instrumentType?: string;

  [key: string]: unknown;
};

type TradeSetupCandidate = {
  root: string;
  displayName: string;
  isIndex: boolean;
  spotPrice: number | null;
  spotAsOf: string | null;
  spotAgeMinutes: number | null;
  spotFresh: boolean;
  changePercent: number | null;
  expiry: string | null;
  spotInstrument: Instrument | null;
  chartInstrument: Instrument | null;
  contracts: Record<OptionSide, Record<OptionMoneyness, Instrument | null>>;
};

type TradeSetupDiscovery = {
  sentiment: MarketAnalysisPayload["sentiment"];
  reason: string;
  provider: string;
  analysisMode: string;
  candidates: TradeSetupCandidate[];
  recommendedRoot: string;
};

function optionLotSize(value: string): number | null {
  const key = String(value ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (key.includes("BANKEX")) return 30;
  if (key.includes("SENSEX")) return 20;
  if (key.includes("BANKNIFTY") || key.includes("NIFTYBANK")) return 30;
  if (key.includes("NIFTY")) return 65;
  return null;
}

function executionExchange(value: unknown, isOption: boolean, underlying?: unknown): string {
  const raw = String(value ?? "").trim().toUpperCase();
  const allowed = new Set(["NSE", "NFO", "BSE", "BFO", "CDS", "BCD", "MCX"]);
  if (allowed.has(raw) && (!isOption || raw === "NFO" || raw === "BFO")) return raw;
  const compact = raw.replace(/[^A-Z]/g, "");
  if (compact.includes("BFO") || compact.includes("BSEFO") || compact.includes("BSEFUT")) return "BFO";
  if (compact.includes("NFO") || compact.includes("NSEFO") || compact.includes("NSEFUT")) return "NFO";
  if (compact.startsWith("BSE")) return isOption ? "BFO" : "BSE";
  if (compact.startsWith("NSE")) return isOption ? "NFO" : "NSE";
  if (compact.startsWith("MCX")) return "MCX";
  if (isOption) {
    const root = String(underlying ?? "").toUpperCase().replace(/[^A-Z]/g, "");
    return root.includes("SENSEX") || root.includes("BANKEX") ? "BFO" : "NFO";
  }
  return allowed.has(raw) ? raw : "";
}

function executionGateExchange(instrument?: Instrument | null): string {
  if (!instrument) return "NSE";
  const root = `${instrument.underlying ?? ""} ${instrument.symbol ?? ""} ${instrument.displayName ?? ""}`.toUpperCase();
  const option = Boolean(instrument.optionType);
  if (option) return executionExchange(instrument.exchange, true, instrument.underlying ?? instrument.symbol) || "NFO";
  if (/SENSEX|BANKEX/.test(root)) return "BFO";
  if (/NIFTY|BANKNIFTY/.test(root)) return "NFO";
  return executionExchange(instrument.exchange, false, instrument.underlying ?? instrument.symbol) || "NSE";
}

function expiryTimestamp(value: unknown, feed: Feed): number {
  const raw = String(value ?? "").trim().toUpperCase();
  if (!raw) return Number.MAX_SAFE_INTEGER;
  let match = raw.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (match) return Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  match = raw.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})/);
  if (match) {
    const first = Number(match[1]);
    const second = Number(match[2]);
    const monthFirst = feed === "indstocks"
      ? first <= 12
      : first <= 12 && second > 12;
    const month = monthFirst ? first : second;
    const day = monthFirst ? second : first;
    return Date.UTC(Number(match[3]), month - 1, day);
  }
  match = raw.match(/^(\d{1,2})\s*[- ]?\s*(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)\s*[- ]?\s*(\d{2,4})/);
  if (match) {
    const months = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
    const year = Number(match[3]);
    return Date.UTC(year < 100 ? 2000 + year : year, months.indexOf(match[2]), Number(match[1]));
  }
  const parsed = Date.parse(raw);
  return Number.isFinite(parsed) ? parsed : Number.MAX_SAFE_INTEGER;
}

function formatExpiry(value: unknown, feed: Feed): string | null {
  const timestamp = expiryTimestamp(value, feed);
  if (timestamp === Number.MAX_SAFE_INTEGER) return null;
  return new Intl.DateTimeFormat("en-IN", {
    day: "2-digit", month: "short", year: "numeric", timeZone: "Asia/Kolkata",
  }).format(new Date(timestamp));
}

function emptyOptionRanks(): Record<OptionSide, Record<OptionMoneyness, Instrument | null>> {
  return {
    CE: { ITM: null, ATM: null, OTM: null },
    PE: { ITM: null, ATM: null, OTM: null },
  };
}

function rankBrokerOptionContracts(
  contracts: Instrument[],
  spotPrice: number | null,
  feed: Feed,
  underlying: string,
): { expiry: string | null; ranks: Record<OptionSide, Record<OptionMoneyness, Instrument | null>>; } {
  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit",
  }).format(new Date());
  const valid = contracts.filter((contract) => {
    const expiry = contract.expiry;
    const strike = Number(contract.strike);
    const side = String(contract.optionType ?? "").toUpperCase();
    const expiryDay = expiryTimestamp(expiry, feed);
    return (side === "CE" || side === "PE") && Number.isFinite(strike) && strike > 0 &&
      expiryDay !== Number.MAX_SAFE_INTEGER &&
      new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(expiryDay)) >= today;
  });
  const earliestExpiry = valid.reduce<number>((earliest, contract) => Math.min(earliest, expiryTimestamp(contract.expiry, feed)), Number.MAX_SAFE_INTEGER);
  if (earliestExpiry === Number.MAX_SAFE_INTEGER) return { expiry: null, ranks: emptyOptionRanks() };
  const expiryContracts = valid.filter((contract) => expiryTimestamp(contract.expiry, feed) === earliestExpiry);
  const ranks = emptyOptionRanks();
  if (!spotPrice || !Number.isFinite(spotPrice) || spotPrice <= 0) {
    return { expiry: expiryContracts[0]?.expiry ? String(expiryContracts[0].expiry) : null, ranks };
  }
  const mentorStrikes = mentorOptionStrikes(spotPrice, underlying);
  for (const side of ["CE", "PE"] as const) {
    const sideContracts = expiryContracts.filter((contract) => String(contract.optionType).toUpperCase() === side);
    const strikeOf = (contract: Instrument) => Number(contract.strike);
    const below = sideContracts.filter((contract) => strikeOf(contract) < spotPrice).sort((a, b) => strikeOf(b) - strikeOf(a));
    const above = sideContracts.filter((contract) => strikeOf(contract) > spotPrice).sort((a, b) => strikeOf(a) - strikeOf(b));
    const atMoney = [...sideContracts].sort((a, b) => Math.abs(strikeOf(a) - spotPrice) - Math.abs(strikeOf(b) - spotPrice));
    ranks[side].ATM = atMoney[0] ?? null;
    const mentorStrike = side === "CE" ? mentorStrikes.bestCE : mentorStrikes.bestPE;
    const mentorContract = mentorStrike === null ? null : sideContracts.find((contract) => strikeOf(contract) === mentorStrike) ?? null;
    ranks[side].ITM = mentorContract ?? (side === "CE" ? below[0] ?? null : above[0] ?? null);
    ranks[side].OTM = side === "CE" ? above[0] ?? null : below[0] ?? null;
  }
  return { expiry: expiryContracts[0]?.expiry ? String(expiryContracts[0].expiry) : null, ranks };
}

type Position = {
  positionKey: string;
  symbol: string;
  exchange: string;
  side: "BUY" | "SELL" | "—";
  qty: number;
  avg: number | null;
  ltp: number | null;
  pnl: number | null;
  reportMode: "NORMAL" | "QT" | "PT" | "MIXED";
  strategy: string;
  status: string;
};

type ExecutionOrderRecord = {
  orderId?: string | null;
  recordKey?: string | null;
  brokerOrderId: string | null;
  clientRequestId?: string | null;
  reportMode?: "NORMAL" | "QT" | "PT" | "MIXED";
  symbol: string;
  exchange: string;
  product: string;
  side: string;
  quantity: number;
  filledQuantity: number;
  remainingQuantity: number;
  averageFillPrice: number | null;
  limitPrice: number | null;
  status: string;
  statusMessage: string | null;
  orderTime: string | null;
  createdAt?: string | null;
  orderType?: string;
  triggerPrice?: number | null;
};

type ExecutionTradeRecord = {
  tradeKey: string;
  brokerOrderId?: string | null;
  orderKey?: string | null;
  reportMode?: "NORMAL" | "QT" | "PT" | "MIXED";
  symbol: string;
  exchange: string;
  side: string;
  quantity: number;
  price: number | null;
  timestamp: string | null;
};

type ExecutionPositionRecord = {
  positionKey: string;
  symbol: string;
  exchange: string;
  product: string;
  netQuantity: number;
  averagePrice: number | null;
  ltp: number | null;
  brokerReportedPnl: number | null;
  estimatedOpenPnl: number | null;
  pnl: number | null;
  pnlSource: string;
  realizedPnl: number | null;
  isOpen: boolean;
  unrealizedPnl?: number | null;
  reportMode?: "NORMAL" | "QT" | "PT" | "MIXED";
};

type ExecutionPnlSummary = {
  openPositionCount: number;
  brokerReportedPnlTotal: number | null;
  estimatedOpenPnlTotal: number | null;
  brokerReportedRealizedPnlTotal: number | null;
  estimatedGrossRealizedPnlFromAvailableTrades: number | null;
  chargesAndTaxes: number | null;
  netPnlAfterCharges: number | null;
  dataQuality?: {
    positionSnapshotComplete?: boolean;
    brokerPnlComplete?: boolean;
    estimatedOpenPnlComplete?: boolean;
    brokerRealizedPnlComplete?: boolean;
    chargesAvailable?: boolean;
  };
};

type ExecutionSyncResource = {
  resource: string;
  status?: string;
  lastSuccessAt?: string | null;
  lastAttemptAt?: string | null;
  lastErrorCode?: string | null;
  lastErrorMessage?: string | null;
  recordCount?: number | null;
};

type ExecutionSnapshot = {
  success: boolean;
  broker: string;
  readOnly: boolean;
  mode?: "PAPER_SIMULATION";
  data: {
    orders: ExecutionOrderRecord[];
    trades: ExecutionTradeRecord[];
    positions: ExecutionPositionRecord[];
    pnl: ExecutionPnlSummary;
    account?: { currency?: string; startingCapital?: number; cashBalance?: number; availableBalance?: number; equity?: number; reservedForShortPositions?: number; reservedForWorkingOrders?: number; source?: string; };
  };
  sync: ExecutionSyncResource[];
  returnedAt: string;
  source?: string;
  refresh?: { hasErrors?: boolean; skipped?: boolean; reason?: string; };
};

type ExecutionUiState = {
  loading: boolean;
  error: string;
  errorCode: string;
  lastAttemptAt: string | null;
};

const FEED_LABELS: Record<Feed, string> = {
  fyers: "Fyers",
  indstocks: "IndStocks",
  dhan: "Dhan",
  aliceblue: "AliceBlue",
  zerodha: "Zerodha",
};

const FEED_DATASOURCES: Record<Feed, string> = {
  fyers: "Fyers",
  indstocks: "IndStocks",
  dhan: "Dhan",
  aliceblue: "AliceBlue",
  zerodha: "Zerodha",
};

const FEED_SEARCH_ENDPOINTS: Record<Feed, string> = {
  fyers: "/api/fyers/symbols/search",
  indstocks: "/api/indstocks/symbols/search",
  dhan: "/api/dhan/symbols/search",
  aliceblue: "/api/aliceblue/symbols/search",
  zerodha: "/api/zerodha/symbols/search",
};

// Reuse each broker’s existing F&O search route.
const FEED_OPTION_SEARCH_ENDPOINTS: Record<Feed, string> = {
  fyers: "/api/fyers/options/search",
  indstocks: "/api/indstocks/options/search",
  dhan: "/api/dhan/options/search",
  aliceblue: "/api/aliceblue/options/search",
  zerodha: "/api/zerodha/options/search",
};

const FEED_OPTION_EXPIRY_ENDPOINTS: Record<Feed, string> = {
  fyers: "/api/fyers/options/expiries",
  indstocks: "/api/indstocks/options/expiries",
  dhan: "/api/dhan/options/expiries",
  aliceblue: "/api/aliceblue/options/expiries",
  zerodha: "/api/zerodha/options/expiries",
};

const fallbackInstruments: Instrument[] = [];

const DEFAULT_NIFTY_CHART_INSTRUMENT: Instrument = {
  symbol: "NIFTY",
  tradingSymbol: "NIFTY 50",
  displayName: "NIFTY 50",
  underlying: "NIFTY",
  exchange: "NSE",
  instrumentType: "INDEX",
  feedSource: "DEFAULT_PREVIEW",
};

function money(value: number) {
  return `${value < 0 ? "-" : ""}₹${Math.abs(value).toLocaleString("en-IN")}`;
}

function displayMoney(value: number | null | undefined) {
  return typeof value === "number" && Number.isFinite(value) ? money(value) : "—";
}

function executionPrice(value: number | null | undefined) {
  return typeof value === "number" && Number.isFinite(value) ? `₹${value.toFixed(2)}` : "—";
}

function executionTimestamp(value: string | null | undefined) {
  if (!value) return "—";
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return String(value);
  return date.toLocaleString("en-IN", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

function executionErrorMessage(code: string, message: string) {
  if (code === "EXECUTION_API_DISABLED") {
    return "Read-only account API is disabled by the safe rollout gate. No sample account data is shown.";
  }
  if (code === "AUTHENTICATION_REQUIRED") {
    return "Application authentication is required before account data can be displayed.";
  }
  if (code === "BROKER_NOT_SUPPORTED") {
    return "This broker's order/position read adapter is not verified yet.";
  }
  return message || "Unable to load broker account data.";
}

function selectFeed(feed: Feed) {
  setSelectedFeed(feed);
  window.dispatchEvent(new CustomEvent("aj:broker-change", {
    detail: { broker: feed, feed }
  }));
}

/**
 * Existing broker search responses can differ slightly between
 * adapters. We normalize the outer response here without creating
 * another symbol master.
 */
function extractSearchItems(payload: unknown): unknown[] {
  if (Array.isArray(payload)) {
    return payload;
  }

  if (!payload || typeof payload !== "object") {
    return [];
  }

  const value = payload as Record<string, unknown>;

  const candidates = [
    value.data,
    value.results,
    value.items,
    value.symbols,
    value.instruments,
  ];

  for (const candidate of candidates) {
    if (Array.isArray(candidate)) {
      return candidate;
    }

    if (
      candidate &&
      typeof candidate === "object"
    ) {
      const nested = candidate as Record<string, unknown>;

      for (const nestedValue of [
        nested.data,
        nested.results,
        nested.items,
        nested.symbols,
        nested.instruments,
      ]) {
        if (Array.isArray(nestedValue)) {
          return nestedValue;
        }
      }
    }
  }

  return [];
}

/**
 * Convert the existing broker search result into the canonical
 * metadata shape required by AlgoHome.
 *
 * Important:
 * We do not reconstruct option symbols from display text.
 * Unknown broker-specific fields are retained through ...item.
 */
function normalizeInstrument(
  value: unknown,
  feed: Feed,
): Instrument | null {
  if (typeof value === "string") {
    return {
      symbol: value,
      tradingSymbol: value,
      displayName: value,
      type: "EQUITY",
      feedSource: feed,
    };
  }

  if (!value || typeof value !== "object") return null;

  const item = value as Record<string, unknown>;

  const symbolTicker = firstString(
    item.symbolTicker,
    item.symbol_ticker,
  );

  const symbol = firstString(
    symbolTicker,
    item.symbol,
    item.tradingsymbol,
    item.tradingSymbol,
    item.displaySymbol,
    item.name,
  );

  if (!symbol) return null;

  const tradingSymbol = firstString(
    item.tradingSymbol,
    item.tradingsymbol,
    symbolTicker,
    item.symbol,
    item.name,
  );

  const rawDisplayName = firstString(
    item.displayName,
    item.display_name,
    item.description,
    item.companyName,
    item.company_name,
    item.name,
  );

  const rawType = firstString(
    item.type,
    item.instrumentType,
    item.instrument_type,
    item.kind,
  ) ?? "";

  const segment = firstString(
    item.segment,
    item.exchangeSegment,
    item.exchange_segment,
  ) ?? "";

  let underlying = firstString(
    item.underlying,
    item.underlyingSymbol,
    item.underlying_symbol,
    item.baseSymbol,
  );

  let expiry = firstString(
    item.expiry,
    item.expiryDate,
    item.expiry_date,
  );

  let strike = firstValue(
    item.strike,
    item.strikePrice,
    item.strike_price,
  );

  let optionType = firstString(
    item.optionType,
    item.option_type,
    item.optiontype,
    item.right,
  )?.toUpperCase();

  // Infer structured identity from compact broker symbols only when the
  // adapter omitted the corresponding fields. Keep all native fields intact.
  const nativeContractText = [tradingSymbol, symbol, rawDisplayName]
    .filter(Boolean).join(" ").toUpperCase();
  const compactContract = nativeContractText.match(/([A-Z][A-Z0-9]*?)(\d{1,2})(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)(\d{2,4})(\d{3,6}(?:\.\d+)?)(CE|PE)\b/);
  if (compactContract) {
    underlying = underlying || compactContract[1];
    expiry = expiry || `${compactContract[2]}${compactContract[3]}${compactContract[4]}`;
    strike = strike ?? compactContract[5];
    optionType = optionType || compactContract[6];
  }

  const exchange = firstString(
    item.exchange,
    item.exchangeSegment,
    item.exchange_segment,
  );

  const instrumentId = firstString(
    item.instrumentId, item.instrument_id, item.securityId, item.security_id,
    item.fyToken, item.fy_token, item.tokenIdentifier, item.token,
    item.instrumentToken, item.instrument_token,
  );
  const tokenIdentifier = firstString(
    item.tokenIdentifier, item.token, item.instrumentToken, item.instrument_token,
    item.securityId, item.security_id, item.fyToken, item.fy_token, instrumentId,
  );

  const indexEvidence = [
    rawType,
    segment,
    symbolTicker ?? "",
    symbol,
    underlying ?? "",
  ].join(" ").toUpperCase();

  // Index rows may expose a broad underlying such as "NIFTY" even when the
  // instrument itself is NIFTY IT, NIFTY 50, etc. Use the row's own name to
  // identify the index; the underlying field is not a safe alias for indexes.
  const identityForCanonicalization = [rawDisplayName, symbolTicker, item.symbol, tradingSymbol]
    .filter(Boolean);
  const knownIndex = canonicalIndexIdentity(identityForCanonicalization);
  const isIndex = /INDEX|INDICES|IDX/.test(indexEvidence) || Boolean(knownIndex);

  // IndStocks derives an index's underlying from the first word of its display
  // name ("NIFTY IT" -> "NIFTY"). Keep the full index name so search ranking
  // and duplicate removal cannot turn a sector index into NIFTY 50.
  if (feed === "indstocks" && isIndex && !optionType) {
    underlying = firstString(tradingSymbol, rawDisplayName, item.symbol, underlying);
  }

  const normalizedNames = [
    rawDisplayName,
    symbolTicker,
    item.symbol,
    tradingSymbol,
  ]
    .filter(Boolean)
    .map((v) => String(v).toUpperCase().replace(/[^A-Z0-9]/g, ""));

  let canonicalIndexName: string | undefined = optionType ? undefined : knownIndex?.displayName;

  if (isIndex && !canonicalIndexName) {
    if (
      normalizedNames.some((v) =>
        v === "NIFTY" ||
        v === "NIFTY50" ||
        v.includes("NIFTY50INDEX")
      )
    ) {
      canonicalIndexName = "NIFTY 50";
    } else if (
      normalizedNames.some((v) =>
        v === "BANKNIFTY" ||
        v === "NIFTYBANK" ||
        v === "BANKNIFTYINDEX"
      )
    ) {
      canonicalIndexName = "BANK NIFTY";
    }
  }

  const optionMonths = [
    "JAN", "FEB", "MAR", "APR", "MAY", "JUN",
    "JUL", "AUG", "SEP", "OCT", "NOV", "DEC",
  ];

  const optionExpiryLabel = (() => {
    const value = String(expiry ?? "").trim().toUpperCase();
    if (!value) return undefined;

    let match = value.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);

    if (match) {
      const month = Number(match[2]);
      const day = Number(match[3]);

      if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
        return String(day).padStart(2, "0") + optionMonths[month - 1];
      }
    }

    match = value.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})/);

    if (match) {
      // Broker instrument masters commonly expose expiry as DD/MM/YYYY.
      const day = Number(match[1]);
      const month = Number(match[2]);

      if (day >= 1 && day <= 31 && month >= 1 && month <= 12) {
        return String(day).padStart(2, "0") + optionMonths[month - 1];
      }
    }

    match = value.match(
      /^(\d{1,2})\s*[- ]?\s*(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)\s*[- ]?\s*(\d{2,4})/
    );

    if (match) {
      return String(Number(match[1])).padStart(2, "0") + match[2];
    }

    const parsed = new Date(value);

    if (Number.isFinite(parsed.getTime())) {
      return String(parsed.getUTCDate()).padStart(2, "0") +
        optionMonths[parsed.getUTCMonth()];
    }

    return undefined;
  })();

  const canonicalUnderlying = String(underlying ?? "")
    .trim()
    .toUpperCase()
    .replace(/\s+/g, " ");

  const compactUnderlying = canonicalUnderlying.replace(/[^A-Z0-9]/g, "");

  const optionUnderlying =
    compactUnderlying === "BANKNIFTY" || compactUnderlying === "NIFTYBANK"
      ? "BANK NIFTY"
      : compactUnderlying === "NIFTY" || compactUnderlying === "NIFTY50"
        ? "NIFTY 50"
        : canonicalUnderlying;

  const canonicalStrike =
    strike !== undefined && String(strike).trim() !== "" &&
      Number.isFinite(Number(strike))
      ? String(Number(strike))
      : undefined;

  const canonicalOptionName =
    optionType && optionUnderlying && optionExpiryLabel && canonicalStrike
      ? optionUnderlying + " " + optionExpiryLabel + " " +
      canonicalStrike + " " + String(optionType).toUpperCase()
      : undefined;

  const rawNameIsMachineGenerated = Boolean(
    rawDisplayName && (
      rawDisplayName.includes(":") ||
      /\b\d{4}-\d{2}-\d{2}\b/.test(rawDisplayName) ||
      /^[A-Z]+_\d+$/.test(rawDisplayName) ||
      /^(?:NSE|BSE|NFO|BFO):/i.test(rawDisplayName) ||
      (/^[A-Z0-9]+$/.test(rawDisplayName) && /(CE|PE)$/i.test(rawDisplayName))
    )
  );

  const displayName =
    canonicalIndexName ||
    canonicalOptionName ||
    (!rawNameIsMachineGenerated ? rawDisplayName : undefined) ||
    tradingSymbol ||
    symbol;

  const normalizedType =
    optionType
      ? "OPTION"
      : isIndex
        ? "INDEX"
        : rawType || "EQUITY";

  return canonicalizeOptionInstrument({
    ...item,
    symbol,
    underlyingSymbol: firstString(item.underlyingSymbol, item.underlying_symbol, item.baseSymbol, item.base_symbol, item.symbol),
    tradingSymbol,
    displayName,
    type: normalizedType,
    instrumentType: firstString(item.instrumentType, item.instrument_type) ?? normalizedType,
    underlying,
    expiry,
    strike,
    optionType,
    exchange,
    feedSource: firstString(item.feedSource, item.feed_source) ?? feed,
    instrumentId,
    tokenIdentifier,
  }) as Instrument;
}

function firstString(
  ...values: unknown[]
): string | undefined {
  for (const value of values) {
    if (
      typeof value === "string" &&
      value.trim().length > 0
    ) {
      return value.trim();
    }
  }

  return undefined;
}

function firstValue(
  ...values: unknown[]
): string | number | undefined {
  for (const value of values) {
    if (
      typeof value === "number" ||
      typeof value === "string"
    ) {
      if (String(value).trim().length > 0) {
        return value;
      }
    }
  }

  return undefined;
}

function instrumentLabel(instrument: Instrument) {
  if (instrument.optionType && /^(CE|PE)$/i.test(String(instrument.optionType))) {
    return instrument.displayName || instrument.tradingSymbol || instrument.symbol || "Option contract";
  }
  const canonicalIndex = canonicalIndexIdentity([
    instrument.displayName,
    instrument.symbol,
    instrument.tradingSymbol,
  ].filter(Boolean));
  if (canonicalIndex) return canonicalIndex.displayName;
  return (
    instrument.displayName ||
    instrument.symbol ||
    instrument.tradingSymbol ||
    "Unknown Instrument"
  );
}

function canonicalIndexIdentity(value: unknown): { root: string; displayName: string; } | null {
  // Evaluate each broker-provided identity field independently and require an
  // exact known alias. This avoids classifying "NIFTY PHARMA" as NIFTY 50.
  const candidates = (Array.isArray(value) ? value : [value])
    .map((item) => String(item ?? "").trim().toUpperCase())
    .filter(Boolean);
  const aliases = new Map<string, { root: string; displayName: string; }>([
    ["BSE40000006", { root: "SENSEX", displayName: "SENSEX" }],
    ["SENSEX", { root: "SENSEX", displayName: "SENSEX" }],
    ["SENSEX30", { root: "SENSEX", displayName: "SENSEX" }],
    ["SENSEX INDEX", { root: "SENSEX", displayName: "SENSEX" }],
    ["BSE30", { root: "SENSEX", displayName: "SENSEX" }],
    ["BANKEX", { root: "BANKEX", displayName: "BANKEX" }],
    ["BANKEXINDEX", { root: "BANKEX", displayName: "BANKEX" }],
    ["BANKNIFTY", { root: "BANKNIFTY", displayName: "BANK NIFTY" }],
    ["NIFTYBANK", { root: "BANKNIFTY", displayName: "BANK NIFTY" }],
    ["BANKNIFTYINDEX", { root: "BANKNIFTY", displayName: "BANK NIFTY" }],
    ["NIFTYBANKINDEX", { root: "BANKNIFTY", displayName: "BANK NIFTY" }],
    ["BANK NIFTY", { root: "BANKNIFTY", displayName: "BANK NIFTY" }],
    ["NIFTY BANK", { root: "BANKNIFTY", displayName: "BANK NIFTY" }],
    ["NIFTY", { root: "NIFTY", displayName: "NIFTY 50" }],
    ["NIFTY INDEX", { root: "NIFTY", displayName: "NIFTY 50" }],
    ["NIFTY50", { root: "NIFTY", displayName: "NIFTY 50" }],
    ["NIFTY50INDEX", { root: "NIFTY", displayName: "NIFTY 50" }],
    ["NIFTY 50", { root: "NIFTY", displayName: "NIFTY 50" }],
    ["NIFTY 50 INDEX", { root: "NIFTY", displayName: "NIFTY 50" }],
  ]);
  for (const candidate of candidates) {
    const normalized = candidate.replace(/^(?:NSE|BSE|NFO|BFO)[:_]/, "")
      .replace(/[-_]/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    const compact = normalized.replace(/\s+/g, "");
    const found = aliases.get(normalized) ?? aliases.get(compact);
    if (found) return found;
  }
  return null;
}

function brokerUnderlyingRoot(value: unknown): string {
  const raw = String(value ?? "").trim().toUpperCase().replace(/^(NSE|BSE|NFO|BFO)[:_]/i, "");
  return raw.replace(/[-_](EQ|BE|BZ|SM|ST)$/i, "").trim();
}

function instrumentSearchCategory(
  instrument: Instrument,
): Exclude<SymbolSearchCategory, "ALL"> {
  const type = String(
    instrument.type ??
    instrument.instrumentType ??
    instrument.kind ??
    ""
  ).toUpperCase();

  const segment = String(
    instrument.segment ??
    instrument.exchangeSegment ??
    instrument.exchange_segment ??
    ""
  ).toUpperCase();

  const optionType = String(instrument.optionType ?? "").toUpperCase();

  if (
    optionType === "CE" ||
    optionType === "PE" ||
    /OPTION|OPTIDX|OPTSTK|FUTURE|FUTIDX|FUTSTK|DERIVATIVE|F&O/.test(type) ||
    /NFO|BFO|_FO/.test(segment)
  ) {
    return "F&O";
  }

  if (
    /INDEX|INDICES|IDX/.test(type) ||
    /IDX|INDEX|INDICES/.test(segment) ||
    /-INDEX$/i.test(String(instrument.symbol ?? ""))
  ) {
    return "INDICES";
  }

  return "STOCKS";
}

function parseDerivativeSearchQuery(query: string) {
  const parsed = parseOptionSearchQuery(query);
  return {
    ...parsed,
    knownDerivativeUnderlying: ["NIFTY", "BANKNIFTY", "FINNIFTY", "MIDCPNIFTY", "SENSEX", "BANKEX"].includes(parsed.underlying),
  };
}

function instrumentSecondaryLabel(instrument: Instrument) {
  const parts: string[] = [];
  const nativeSymbol = firstString(instrument.symbol, instrument.tradingSymbol);

  if (
    nativeSymbol &&
    instrument.displayName &&
    nativeSymbol.toUpperCase() !== instrument.displayName.toUpperCase()
  ) {
    parts.push(nativeSymbol);
  }

  if (instrument.exchange) parts.push(instrument.exchange);

  const category = instrumentSearchCategory(instrument);

  if (category === "INDICES") parts.push("INDEX");
  if (category === "F&O" && !instrument.optionType) parts.push("F&O");
  if (instrument.optionType) parts.push(String(instrument.optionType));

  if (instrument.strike !== undefined && instrument.strike !== null) {
    parts.push("Strike " + String(instrument.strike));
  }

  if (instrument.expiry) parts.push(String(instrument.expiry));

  return parts.join(" · ");
}

type BrokerReadonlyAccountSnapshot = {
  apiVerified: boolean;
  availableBalance: number | null;
  positionPnl: number | null;
  collateral: number | null;
  utilizedMargin: number | null;
  realizedPnl: number | null;
  unrealizedPnl: number | null;
  unrealizedPnlSource?: string | null;
  fetchedAt: number;
  stale?: boolean;
  sourceFetchedAt?: string | null;
};

type BrokerMarketQuote = {
  symbol: string;
  name: string;
  available: boolean;
  ltp: number | null;
  change: number | null;
  changePercent: number | null;
  previousClose: number | null;
  source?: string;
  retrievedAt?: string;
  freshness?: string;
  lastRefreshFailed?: boolean;
};

type BrokerMarketResponse = {
  success: boolean;
  source?: string;
  fetchedAt?: string;
  quotes?: BrokerMarketQuote[];
};

type GiftNiftyQuoteResponse = {
  success: boolean;
  quote?: { ltp: number; previousClose?: number | null; changePercent?: number | null; retrievedAt?: string; pageAsOf?: string; } | null;
};

type MarketAnalysisBreakdownItem = {
  label: string;
  value: string;
  tone: "positive" | "negative" | "neutral" | "plain";
};

type MarketAnalysisQuote = {
  label: string;
  ticker: string | null;
  available: boolean;
  price: number | null;
  previousClose: number | null;
  change: number | null;
  changePercent: number | null;
  todayOpen: number | null;
  gapPercent: number | null;
  asOf: string | null;
  ageMinutes: number | null;
};

type MarketAnalysisPayload = {
  success: boolean;
  sentiment: "POSITIVE" | "NEGATIVE" | "NEUTRAL";
  reason: string;
  provider: string;
  model: string;
  analyzedAt: string;
  source: string;
  dataStatus: string;
  analysisMode?: "LIVE" | "PRE_MARKET" | "POST_MARKET";
  marketSession: { insideRegularWindow: boolean; label: string; };
  quotes: Record<string, MarketAnalysisQuote>;
  news: Array<{ title: string; publisher: string; publishedAt: string | null; }>;
  breakdown: MarketAnalysisBreakdownItem[];
  traceId?: string;
  diagnostics?: MarketAnalysisDiagnostic[];
};

type MarketAnalysisDiagnostic = {
  at?: string;
  level?: string;
  stage: string;
  message: string;
  details?: Record<string, unknown>;
};

// matches the actual generateTradeSetupRoute response.
// The route returns different strategy payloads for WAITING and PENDING_APPROVAL.
type TradeSetupResult = {
  success: boolean;
  requestId?: string;
  setupId?: string;
  status?: string;
  tradeSetup?: Record<string, unknown>;
  approval?: { status?: string; orderSubmitted?: boolean; };
  error?: string;
  code?: string;
};
type ProposalRecord = {
  id: string;
  source: string;
  status: string;
  proposal: Record<string, unknown>;
  execution?: Record<string, unknown> | null;
};

function readStoredTradeRiskConfig(): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(window.localStorage.getItem("aj.tradeSetupRisk.v1") || "null");
    return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
  } catch { return null; }
}

function readTradeSetupForm(): TradeSetupFormState {
  const saved = readStoredTradeRiskConfig() ?? {};
  const value = (key: string) => saved[key] === undefined || saved[key] === null ? "" : String(saved[key]);
  const budget = value("budget");
  const ratio = value("min_reward_risk") === "3" ? "3" : "2";
  const defaults = deriveTradeSetupRiskValues(budget, ratio);
  return {
    source: "AI_SKILLS",
    budget,
    max_loss_per_trade_inr: value("max_loss_per_trade_inr") || defaults.max_loss_per_trade_inr,
    cash_buffer_pct: value("cash_buffer_pct") || defaults.cash_buffer_pct,
    max_position_pct: value("max_position_pct") || defaults.max_position_pct,
    max_order_inr: value("max_order_inr") || defaults.max_order_inr,
    min_order_inr: value("min_order_inr") || defaults.min_order_inr,
    min_reward_risk: ratio,
    option_stop_loss_pct: value("option_stop_loss_pct") || "25",
    product: saved.product === "CNC" ? "CNC" : "MIS",
  };
}

function deriveTradeSetupRiskValues(budgetValue: string, rewardRiskValue: string) {
  const budget = Number(budgetValue);
  const validBudget = Number.isFinite(budget) && budget > 0 ? budget : 0;
  const cashBufferPct = 5;
  const maxPositionPct = 50;
  const maxOrder = validBudget * (1 - cashBufferPct / 100) * maxPositionPct / 100;
  return {
    max_loss_per_trade_inr: String(Math.max(0.01, Math.min(validBudget, Math.round(validBudget * 0.01 * 100) / 100))),
    cash_buffer_pct: String(cashBufferPct),
    max_position_pct: String(maxPositionPct),
    max_order_inr: String(Math.max(0.01, Math.round(maxOrder * 100) / 100)),
    min_order_inr: String(Math.max(0.01, Math.min(500, Math.round(maxOrder * 100) / 100))),
    min_reward_risk: rewardRiskValue === "3" ? "3" : "2",
  };
}

function formatMarketAnalysisTechnicalLog(
  events: MarketAnalysisDiagnostic[],
): string {
  const hasPrimaryFailure = events.some((event) =>
    [
      "provider.request_failed",
      "provider.not_configured",
      "ai.output_schema_failed",
    ].includes(event.stage),
  );

  const output: string[] = [];

  for (const event of events) {
    const details = event.details ?? {};
    const at = event.at ? new Date(event.at) : new Date();
    const time = Number.isNaN(at.getTime())
      ? "--:--:--"
      : at.toLocaleTimeString();

    const text = (key: string): string => {
      const value = details[key];
      return typeof value === "string" ? value : "";
    };

    const providerLabel = (value: string): string => {
      const key = value.toLowerCase().replace(/\.js$/, "");
      const labels: Record<string, string> = {
        gemini: "Gemini", google: "Gemini", openai: "OpenAI", anthropic: "Anthropic",
        puter: "Puter.js",
      };
      return labels[key] || value;
    };

    const number = (key: string): number | null => {
      const value = details[key];
      return typeof value === "number" && Number.isFinite(value)
        ? value
        : null;
    };

    let message: string | null = null;

    switch (event.stage) {
      case "client.request_received": {
        const preset = text("preset") || "Market Analysis";
        const symbol = text("selectedSymbol");
        message = "START — " + preset + (symbol ? " · " + symbol : "");
        break;
      }

      case "market_data.snapshot_ready": {
        const quoteCount = number("quoteCount");
        const newsCount = number("newsCount");
        const marketSession = text("marketSession");
        const age = number("niftyAgeMinutes");
        const niftyAvailable = details.niftyAvailable === true;

        const parts = [
          "DATA — " +
          (quoteCount === null ? "quote count unavailable" : quoteCount + " quotes") +
          ", " +
          (newsCount === null ? "news count unavailable" : newsCount + " headlines"),
        ];

        if (marketSession) parts.push(marketSession);

        if (!niftyAvailable) {
          parts.push("NIFTY quote unavailable");
        } else if (age !== null && age >= 5) {
          parts.push("last NIFTY quote " + Math.round(age) + " minutes old");
        }

        message = parts.join(" · ");
        break;
      }

      case "provider.configuration_checked": {
        const provider = text("preferredProvider");
        const candidates = Array.isArray(details.candidateProviders)
          ? (details.candidateProviders as unknown[]).filter(
            (value): value is string => typeof value === "string",
          )
          : [];

        message = candidates.length
          ? "AI — configured provider order: " + candidates.map(providerLabel).join(" → ") + (provider && provider !== "auto" ? " · preference " + providerLabel(provider) : "")
          : "FAILED — no configured AI provider key was found";
        break;
      }

      case "provider.request_started": {
        const provider = text("provider") || text("preferredProvider");
        const model = text("model");
        message = "AI — attempting " + (provider ? providerLabel(provider) : "provider not identified") + (model ? " · " + model : "");
        break;
      }

      case "provider.response_received": {
        const provider = text("provider");
        const model = text("model");
        message = "AI — response received from " + (provider ? providerLabel(provider) : "provider not identified") + (model ? " · " + model : "");
        break;
      }

      case "provider.failover_to_puter": {
        const model = text("model");
        message = "AI — server providers failed; falling back to Puter.js" + (model ? " · " + model : "");
        break;
      }

      case "provider.not_configured":
        message = "FAILED — no AI provider key is configured on the server";
        break;

      case "provider.request_failed": {
        const provider = text("provider");
        message = "FAILED — " + (provider ? providerLabel(provider) + " · " : "") +
          (text("message") || event.message || "AI provider request failed");
        break;
      }

      case "ai.output_schema_failed":
        message = "FAILED — AI reply was not valid sentiment JSON; no result published";
        break;

      case "analysis.failed": {
        // The more specific upstream/provider/schema event already explains
        // the failure. Suppress this duplicate generic failure line.
        if (hasPrimaryFailure) break;

        message = "FAILED — " +
          (text("message") || event.message || "Market Analysis failed");
        break;
      }

      case "analysis.completed": {
        const sentiment = text("sentiment");
        const provider = text("provider");
        const model = text("model");
        message = "SUCCESS — analysis completed" +
          (sentiment ? " · " + sentiment : "") +
          (provider ? " · via " + providerLabel(provider) : " · provider not reported") +
          (model ? " · " + model : "");
        break;
      }

      default:
        // Hide routine fetch-start, provider-start, and internal parsing stages.
        break;
    }

    if (message) {
      output.push("[" + time + "] " + message);
    }
  }

  return output.join("\n");
}

const BROKER_ACCOUNT_REFRESH_MS = 120_000; // Account summary is served from the scoped SQLite-backed cache.
function useBrokerReadonlyAccount(broker: Feed) {
  const emptyAccount = (): BrokerReadonlyAccountSnapshot => ({
    apiVerified: false,
    availableBalance: null,
    collateral: null,
    utilizedMargin: null,
    realizedPnl: null,
    positionPnl: null,
    unrealizedPnl: null,
    unrealizedPnlSource: null,
    fetchedAt: 0,
  });
  const [account, setAccount] = useState<BrokerReadonlyAccountSnapshot>(emptyAccount);

  useEffect(() => {
    let active = true;
    let inFlight = false;
    let controller: AbortController | null = null;
    queueMicrotask(() => {
      if (active) setAccount(emptyAccount());
    });

    const asFiniteNumber = (value: unknown): number | null =>
      typeof value === "number" && Number.isFinite(value) ? value : null;

    const refresh = async () => {
      if (!active || inFlight) return;
      inFlight = true;
      const requestController = new AbortController();
      controller = requestController;
      try {
        const response = await fetch(`/api/broker-readonly/${broker}`, {
          credentials: "include",
          cache: "no-store",
          headers: { Accept: "application/json" },
          signal: requestController.signal,
        });
        const payload = await response.json().catch(() => null);
        const raw = payload?.account ?? {};
        if (!response.ok || payload?.success !== true || payload?.apiVerified !== true) {
          if (active) setAccount(emptyAccount());
          return;
        }
        if (active) setAccount({
          apiVerified: true,
          availableBalance: asFiniteNumber(raw.availableBalance),
          collateral: asFiniteNumber(raw.collateral),
          utilizedMargin: asFiniteNumber(raw.utilizedMargin),
          realizedPnl: asFiniteNumber(raw.realizedPnl),
          positionPnl: asFiniteNumber(raw.positionPnl),
          unrealizedPnl: asFiniteNumber(raw.unrealizedPnl),
          unrealizedPnlSource: typeof raw.unrealizedPnlSource === "string" ? raw.unrealizedPnlSource : null,
          fetchedAt: payload?.cache?.fetchedAt ? Date.parse(payload.cache.fetchedAt) || Date.now() : Date.now(),
          stale: payload?.stale === true || payload?.cache?.stale === true,
          sourceFetchedAt: payload?.cache?.fetchedAt ?? payload?.verifiedAt ?? null,
        });
      } catch {
        if (active && !requestController.signal.aborted) setAccount(emptyAccount());
      } finally {
        if (controller === requestController) controller = null;
        inFlight = false;
      }
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") void refresh();
    };

    void refresh();
    const timer = window.setInterval(() => void refresh(), BROKER_ACCOUNT_REFRESH_MS);
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", onVisibilityChange);

    return () => {
      active = false;
      window.clearInterval(timer);
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      controller?.abort();
    };
  }, [broker]);
  return account;
}

const BROKER_MARKET_REFRESH_MS = 30 * 1000;
function ajAlgoHomeMarketIsOpen(at = new Date()): boolean {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-IN", {
      timeZone: "Asia/Kolkata",
      weekday: "short",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).formatToParts(at).map((part) => [part.type, part.value]),
  );

  if (parts.weekday === "Sat" || parts.weekday === "Sun") return false;

  const minutes = Number(parts.hour) * 60 + Number(parts.minute);
  return minutes >= 555 && minutes < 930;
}

function ajReadStoredMarketQuotes(
  broker: Feed,
): Record<string, BrokerMarketQuote> {
  try {
    const raw = window.localStorage.getItem(
      "aj-institutional:last-market-quotes:" + broker,
    );
    if (!raw) return {};

    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return {};

    const result: Record<string, BrokerMarketQuote> = {};

    for (const [name, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (!value || typeof value !== "object") continue;
      const quote = value as Partial<BrokerMarketQuote>;

      if (
        quote.available === true &&
        typeof quote.ltp === "number" &&
        Number.isFinite(quote.ltp)
      ) {
        result[name] = quote as BrokerMarketQuote;
      }
    }

    return result;
  } catch {
    return {};
  }
}

function GiftNiftyMarketCard() {
  const [ltp, setLtp] = useState<number | null>(null);
  const [gapPercent, setGapPercent] = useState<number | null>(null);
  useEffect(() => {
    let active = true;
    let controller: AbortController | null = null;
    const refresh = async () => {
      controller?.abort();
      controller = new AbortController();
      try {
        const response = await fetch("/api/market-analysis/gift-nifty", {
          credentials: "include",
          cache: "no-store",
          headers: { Accept: "application/json" },
          signal: controller.signal,
        });
        const payload = await response.json() as GiftNiftyQuoteResponse;
        if (!response.ok || payload?.success !== true) return;
        if (active) {
          const value = payload.quote?.ltp;
          setLtp(typeof value === "number" && Number.isFinite(value) ? value : null);
          const gap = payload.quote?.changePercent;
          setGapPercent(typeof gap === "number" && Number.isFinite(gap) ? gap : null);
        }
      } catch (error) {
        if (!(error instanceof DOMException && error.name === "AbortError")) return;
      }
    };
    void refresh();
    const timer = window.setInterval(() => void refresh(), 60 * 60 * 1000);
    return () => {
      active = false;
      controller?.abort();
      window.clearInterval(timer);
    };
  }, []);

  return <div className="aj-panel aj-stat">
    <div className="aj-market-stat-heading">
      <div className="aj-stat-label"><span className="aj-market-index-icon is-gift">G</span>GIFT NIFTY</div>
    </div>
    <div className="aj-stat-value">
      {ltp === null ? "—" : ltp.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
    </div>
    <div className={`aj-stat-change ${gapPercent === null ? "" : gapPercent >= 0 ? "aj-positive" : "aj-negative"}`}>
      {gapPercent === null ? "Gap versus previous close unavailable" : <>
        {gapPercent > 0 ? <ArrowUpRight size={12} /> : gapPercent < 0 ? <ArrowDownRight size={12} /> : <Circle size={10} />}
        {gapPercent > 0 ? "GAP UP " : gapPercent < 0 ? "GAP DOWN " : "FLAT "}{gapPercent > 0 ? "+" : ""}{gapPercent.toFixed(2)}% vs previous close
      </>}
    </div>
  </div>;
}
function BrokerLiveMarketCards({ broker }: { broker: Feed; }) {
  const [quotes, setQuotes] = useState<Record<string, BrokerMarketQuote>>(
    () => ajReadStoredMarketQuotes(broker),
  );
  const [marketSessionOpen, setMarketSessionOpen] = useState<boolean>(
    () => ajAlgoHomeMarketIsOpen(),
  );

  useEffect(() => {
    let active = true;
    let requestInProgress = false;
    let controller: AbortController | null = null;
    let closedBootstrapAttempted = false;

    queueMicrotask(() => {
      if (!active) return;
      setMarketSessionOpen(ajAlgoHomeMarketIsOpen());
      setQuotes(ajReadStoredMarketQuotes(broker));
    });

    const refresh = async () => {
      const marketOpenNow = ajAlgoHomeMarketIsOpen();
      if (active) setMarketSessionOpen(marketOpenNow);

      if (!marketOpenNow) {
        // Try one authoritative post-close broker refresh even when local storage has a quote.
        // Stored values are only a display fallback and do not prove freshness.
        if (closedBootstrapAttempted) return;
        closedBootstrapAttempted = true;
      }

      if (requestInProgress) return;

      requestInProgress = true;
      controller = new AbortController();
      let authRejected = false;

      try {
        const response = await fetch(`/api/broker-readonly/${broker}/market-snapshot`, {
          method: "GET",
          credentials: "include",
          cache: "no-store",
          headers: { Accept: "application/json" },
          signal: controller.signal,
        });

        const payload = await response.json() as BrokerMarketResponse;
        // Clear stale quote state when broker authorization is rejected.
        if (!response.ok && (response.status === 401 || response.status === 403)) {
          authRejected = true;
          if (active) setQuotes({});
        }

        if (!response.ok || payload?.success !== true || !Array.isArray(payload.quotes)) {
          throw new Error("Broker index quote request failed.");
        }

        if (!active) return;

        setQuotes(previous => {
          const next = { ...previous };

          for (const quote of payload.quotes ?? []) {
            // Replace stale values even when the broker explicitly reports
            // an unavailable quote; the UI then renders null fields as "—".
            next[quote.name] = {
              ...quote,
              ltp: typeof quote.ltp === "number" && Number.isFinite(quote.ltp) ? quote.ltp : null,
              previousClose: typeof quote.previousClose === "number" && Number.isFinite(quote.previousClose) ? quote.previousClose : null,
              change: typeof quote.change === "number" && Number.isFinite(quote.change) ? quote.change : null,
              changePercent: typeof quote.changePercent === "number" && Number.isFinite(quote.changePercent) ? quote.changePercent : null,
            };
          }

          try {
            window.localStorage.setItem(
              "aj-institutional:last-market-quotes:" + broker,
              JSON.stringify(next),
            );
          } catch {
            // React state still retains the quotes if browser storage is unavailable.
          }

          return next;
        });
      } catch (error) {
        if (error instanceof DOMException && error.name === "AbortError") return;
        // Keep last-known prices visible but explicitly mark them stale after a failed refresh.
        if (active && !authRejected) {
          setQuotes(previous => {
            const next = { ...previous };
            for (const [name, quote] of Object.entries(previous)) {
              next[name] = { ...quote, freshness: "stale", lastRefreshFailed: true } as BrokerMarketQuote;
            }
            try {
              window.localStorage.setItem("aj-institutional:last-market-quotes:" + broker, JSON.stringify(next));
            } catch {
              // Keep the stale status in React state even when local storage is unavailable.
            }
            return next;
          });
        }
      } finally {
        requestInProgress = false;
      }
    };

    void refresh();

    const timer = window.setInterval(
      () => void refresh(),
      BROKER_MARKET_REFRESH_MS
    );

    return () => {
      active = false;
      controller?.abort();
      window.clearInterval(timer);
    };
  }, [broker]);

  const marketItems = [
    { name: "NIFTY 50", label: "NIFTY 50", icon: "N", iconClass: "is-nifty" },
    { name: "BANK NIFTY", label: "BANK NIFTY", icon: "BN", iconClass: "is-banknifty" },
    { name: "SENSEX", label: "SENSEX", icon: "S", iconClass: "is-sensex" },
    { name: "GIFT NIFTY", label: "GIFT NIFTY", icon: "G", iconClass: "is-gift" },
  ];

  const formatPrice = (value: number | null) =>
    value === null
      ? "—"
      : value.toLocaleString("en-IN", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      });

  const formatChange = (value: number | null) =>
    value === null
      ? "Change unavailable"
      : `${value > 0 ? "+" : ""}${value.toFixed(2)}%`;

  return <>
    {marketItems.map(item => {
      if (item.name === "GIFT NIFTY") return <GiftNiftyMarketCard key={item.name} />;
      const quote = quotes[item.name];
      const quoteMeta = quote;

      const percentage = quote?.changePercent ?? null;
      const positive = percentage !== null && percentage > 0;
      const negative = percentage !== null && percentage < 0;

      return <div className="aj-panel aj-stat" key={item.name}>
        <div className="aj-market-stat-heading">
          <div className="aj-stat-label"><span className={`aj-market-index-icon ${item.iconClass}`}>{item.icon}</span>{item.label}</div>
          <span
            className={`aj-market-stat-icon ${positive ? "is-positive" : negative ? "is-negative" : "is-neutral"}`}
            title={positive ? "Positive change versus previous close" : negative ? "Negative change versus previous close" : "Quote direction unavailable"}
            aria-label={positive ? "Positive market change" : negative ? "Negative market change" : "Market direction unavailable"}
          >
            {positive
              ? <ArrowUpRight size={18} />
              : negative
                ? <ArrowDownRight size={18} />
                : <Circle size={13} />}
          </span>
        </div>
        {}
        <div
          className="aj-stat-value"
          title={quote
            ? `${quote.source ?? broker.toUpperCase()} market quote. Previous close: ₹${formatPrice(quote.previousClose)}${quoteMeta?.freshness === "stale" || quoteMeta?.lastRefreshFailed ? " · STALE: last refresh failed" : ""}`
            : `Waiting for a verified ${broker.toUpperCase()} quote snapshot.`}
        >
          {quote ? formatPrice(quote.ltp) : "—"}
        </div>
        <div className={`aj-stat-change ${positive ? "aj-positive" : negative ? "aj-negative" : ""}`}>
          {quoteMeta?.freshness === "stale" || quoteMeta?.lastRefreshFailed
            ? "STALE · last known value"
            : !marketSessionOpen
              ? (quote && percentage !== null
                ? `${formatChange(percentage)} (market closed)`
                : "Market closed")
              : percentage === null
                ? (quote ? "Change unavailable" : "Waiting for live quote")
                : <>
                  {positive ? <ArrowUpRight size={12} /> : negative ? <ArrowDownRight size={12} /> : null}
                  {formatChange(percentage)}{quoteMeta?.freshness === "stale" || quoteMeta?.lastRefreshFailed ? " · STALE" : ""}
                </>}
        </div>
      </div>;
    })}
  </>;
}

function TradeModePanel({
  broker,
  exchange,
  quickEnabled,
  paperEnabled,
  theme,
  onPaperTradingChange,
  onQuickTradeChange,
}: {
  broker: Feed;
  exchange: string;
  quickEnabled: boolean;
  paperEnabled: boolean;
  theme: "light" | "dark";
  onPaperTradingChange: (enabled: boolean) => void;
  onQuickTradeChange: (enabled: boolean) => void;
}) {
  const [marketSession, setMarketSession] = useState(() => getClientMarketSession(exchange));
  const [message, setMessage] = useState(() => getClientMarketSession(exchange).message);
  const [gateError, setGateError] = useState("");
  const [savingMode, setSavingMode] = useState<"quick" | "paper" | null>(null);

  const applyPair = useCallback((quick: boolean, paper: boolean) => {
    const safeQuick = quick && !paper;
    const safePaper = paper && !quick;
    onQuickTradeChange(safeQuick);
    onPaperTradingChange(safePaper);
  }, [onQuickTradeChange, onPaperTradingChange]);

  // Trade modes are scoped to the signed-in user, broker and account on the server.
  useEffect(() => {
    let active = true;
    const loadGate = async () => {
      const controller = new AbortController();
      const timeout = window.setTimeout(() => controller.abort(), 8_000);
      try {
        const response = await fetch(`/api/execution/gate?broker=${encodeURIComponent(broker)}&accountKey=primary`, { credentials: "include", cache: "no-store", signal: controller.signal });
        const payload = await response.json().catch(() => ({}));
        if (!response.ok || payload?.success === false) throw new Error(payload?.message || `HTTP ${response.status}`);
        if (active) {
          applyPair(payload.quickEnabled === true, payload.paperEnabled === true);
          setGateError("");
        }
      } catch (error) {
        if (active) setGateError(controller.signal.aborted
          ? "Trade mode service did not respond. Check the backend, then retry."
          : error instanceof Error ? `Could not load saved trade mode: ${error.message}` : "Could not load saved trade mode.");
      } finally {
        window.clearTimeout(timeout);
      }
    };
    void loadGate();
    const timer = window.setInterval(() => void loadGate(), 30_000);
    return () => { active = false; window.clearInterval(timer); };
  }, [broker, applyPair]);

  useEffect(() => {
    const refreshSession = () => {
      const status = getClientMarketSession(exchange);
      setMarketSession(status);
      setMessage(status.message);
    };
    refreshSession();
    const timer = window.setInterval(refreshSession, 30_000);
    return () => window.clearInterval(timer);
  }, [exchange, applyPair]);

  const setMode = async (mode: "quick" | "paper") => {
    const status = getClientMarketSession(exchange);
    setMarketSession(status);
    const quick = mode === "quick" ? !quickEnabled : false;
    const paper = mode === "paper" ? !paperEnabled : false;
    const turningOn = mode === "quick" ? quick : paper;
    if (!status.isOpen && turningOn) {
      setMessage(status.message);
      return;
    }
    setMessage("Saving trade mode…");
    setGateError("");
    setSavingMode(mode);
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 8_000);
    try {
      const response = await fetch("/api/execution/gate", {
        method: "PATCH",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ broker, accountKey: "primary", mode, enabled: mode === "quick" ? quick : paper }),
        signal: controller.signal,
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || payload?.success === false) throw new Error(payload?.message || `HTTP ${response.status}`);
      applyPair(payload.quickEnabled === true, payload.paperEnabled === true);
      setMessage(quick ? "Quick Trade ON · live orders require explicit confirmation." :
        paper ? "Paper Trade ON · orders are simulated locally." : "Quick Trade and Paper Trade are OFF");
    } catch (error) {
      const detail = controller.signal.aborted
        ? "Trade mode service did not respond. Check the backend, then retry."
        : error instanceof Error ? error.message : "Could not save trade mode.";
      setGateError(detail);
      setMessage(detail);
    } finally {
      window.clearTimeout(timeout);
      setSavingMode(null);
    }
  };

  const renderToggle = (mode: "quick" | "paper", value: boolean) => {
    const accent = mode === "quick" ? "#16a34a" : "#0891b2";
    const disabled = savingMode !== null || (!marketSession.isOpen && !value);
    return (
      <button
        type="button"
        role="switch"
        aria-checked={value}
        aria-label={`${broker.toUpperCase()} ${mode === "quick" ? "Quick Trade live execution" : "Paper Trade simulation"}`}
        disabled={disabled}
        onClick={() => void setMode(mode)}
        title={disabled ? (savingMode ? "Saving trade mode…" : marketSession.message) : !marketSession.isOpen && value ? "Turn this mode OFF. Turning it ON is blocked outside market hours." : message}
        style={{ display: "inline-flex", alignItems: "center", gap: 7, width: 82, minWidth: 82, justifyContent: "center", padding: "4px 7px", border: "1px solid rgba(148,163,184,.25)", borderRadius: 8, background: value ? `${accent}22` : "rgba(100,116,139,.12)", color: value ? accent : theme === "light" ? "#102A56" : "#cbd5e1", fontSize: 9, lineHeight: "14px", fontWeight: 850, cursor: !disabled ? "pointer" : "not-allowed", opacity: disabled ? .55 : 1, whiteSpace: "nowrap" }}
      >
        <span aria-hidden="true" style={{ display: "inline-flex", alignItems: "center", width: 26, height: 15, padding: 2, borderRadius: 999, background: value ? accent : "#64748b", boxSizing: "border-box" }}>
          <span style={{ display: "block", width: 11, height: 11, borderRadius: "50%", background: "#fff", transform: value ? "translateX(11px)" : "translateX(0)", transition: "transform 120ms ease" }} />
        </span>
        {value ? "ON" : "OFF"}
      </button>
    );
  };

  return (
    <div className="aj-trade-gates-wrap" style={{ display: "flex", flexDirection: "column", gap: 6, width: 300, minWidth: 300, maxWidth: "100%" }}>
      <div className="aj-trade-gates-panel" style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gridTemplateRows: "repeat(2, 32px)", alignContent: "center", gap: 2, height: 76, boxSizing: "border-box", padding: "4px 12px", border: "1px solid rgba(148,163,184,.22)", borderRadius: 11, background: theme === "light" ? "#EFF6FF" : "rgba(2,6,23,.38)" }}>
      <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) 82px", alignItems: "center", columnGap: 8, minWidth: 0, minHeight: 30 }}>
        <span style={{ display: "inline-flex", alignItems: "center", gap: 7, fontSize: 12, fontWeight: 900, color: quickEnabled ? "#22c55e" : (theme === "light" ? "#102A56" : "#cbd5e1"), whiteSpace: "nowrap" }}><Plus size={14} /> Quick Trade</span>
        {renderToggle("quick", quickEnabled)}
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) 82px", alignItems: "center", columnGap: 8, minWidth: 0, minHeight: 30 }}>
        <span style={{ display: "inline-flex", alignItems: "center", gap: 7, fontSize: 12, fontWeight: 900, color: paperEnabled ? (theme === "light" ? "#102A56" : "#67e8f9") : (theme === "light" ? "#102A56" : "#cbd5e1"), whiteSpace: "nowrap" }}><Activity size={14} /> Paper Trade</span>
        {renderToggle("paper", paperEnabled)}
      </div>
      </div>
      <span role="status" aria-live="polite" style={{ gridColumn: "1 / -1", fontSize: 10, color: marketSession.isOpen ? (theme === "light" ? "#475569" : "#94a3b8") : "#f59e0b" }}>
        {gateError || marketSession.message}
      </span>
      {gateError && <span role="alert" style={{ gridColumn: "1 / -1", fontSize: 10, color: "#f87171" }}>{gateError}</span>}
    </div>
  );
}

function BrokerStatusIndicator({ broker, compact = false }: {
  broker: Feed;
  compact?: boolean;
}) {
  const [state, setState] = useState<{
    label: string;
    tone: "green" | "amber" | "red" | "gray";
  }>({ label: "Checking status…", tone: "gray" });

  useEffect(() => {
    let active = true;
    let inFlight = false;
    let controller: AbortController | null = null;

    async function refreshStatus() {
      if (!active || inFlight) return;

      inFlight = true;
      const requestController = new AbortController();
      controller = requestController;

      try {
        const response = await fetch(`/api/broker-readonly/${broker}`, {
          credentials: "include",
          cache: "no-store",
          signal: requestController.signal
        });

        const data = await response.json().catch(() => null) as {
          success?: boolean;
          code?: string;
          configured?: boolean;
          loggedIn?: boolean;
          hasToken?: boolean;
          status?: string;
          apiVerified?: boolean;
          verifiedAt?: string;
          stale?: boolean;
          cache?: { stale?: boolean; fetchedAt?: string; ageMs?: number; };
          account?: {
            availableBalance?: number | null;
            collateral?: number | null;
            utilizedMargin?: number | null;
            realizedPnl?: number | null;
            unrealizedPnl?: number | null;
            positionsPnlComplete?: boolean;
            positionCount?: number;
          };
        };

        if (!active) return;

        // Distinguish backend outages and missing configuration from
        // genuine broker authentication failures.
        if (data?.status === "server_unavailable" || response.status >= 500) {
          setState({ label: "Status unavailable", tone: "gray" });
        } else if (data?.configured === false) {
          setState({ label: "Not configured", tone: "red" });
        } else if (
          data?.status === "login_required" ||
          data?.loggedIn === false ||
          data?.hasToken === false ||
          response.status === 401 ||
          response.status === 403 ||
          data?.code === "BROKER_NOT_AUTHENTICATED"
        ) {
          setState({ label: "Login required", tone: "red" });
        } else if (
          !response.ok ||
          data?.success !== true ||
          data?.apiVerified !== true
        ) {
          setState({ label: "API verification failed", tone: "amber" });
        } else if (data.apiVerified === true && data.account) {
          const available = data.account.availableBalance;
          const pnl = data.account.unrealizedPnl;
          const stale = data.stale === true || data.cache?.stale === true;
          const moneyText = (value: number | null | undefined) =>
            typeof value === "number" && Number.isFinite(value)
              ? `₹${value.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`
              : "—";

          setState({
            label: stale
              ? compact ? "Connected · cached" : `Cached · Available ${moneyText(available)} · Open P&L ${moneyText(pnl)}`
              : compact ? "Connected" : `Connected · Available ${moneyText(available)} · Open P&L ${moneyText(pnl)}`,
            tone: stale ? "amber" : "green"
          });
        } else if (data.loggedIn === true || data.hasToken === true) {
          setState({ label: "Session present · API unverified", tone: "amber" });
        } else {
          setState({ label: "Status unavailable", tone: "gray" });
        }
      } catch {
        if (active && !requestController.signal.aborted) {
          setState({ label: "Status unavailable", tone: "gray" });
        }
      } finally {
        if (controller === requestController) controller = null;
        inFlight = false;
      }
    }

    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        void refreshStatus();
      }
    };

    void refreshStatus();
    const timer = window.setInterval(() => void refreshStatus(), 120000);

    // Re-check promptly when the user returns from the broker login window.
    window.addEventListener("focus", refreshStatus);
    document.addEventListener("visibilitychange", onVisibilityChange);

    return () => {
      active = false;
      window.clearInterval(timer);
      window.removeEventListener("focus", refreshStatus);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      controller?.abort();
    };
  }, [broker, compact]);

  const colors = {
    green: "#22c55e",
    amber: "#eab308",
    red: "#ef4444",
    gray: "#94a3b8"
  };
  const color = colors[state.tone];
  const canReconnect =
    broker === "aliceblue" ||
    ((broker === "zerodha" || broker === "fyers") &&
      (state.label === "Reconnect broker" || state.label === "Login required"));

  return (
    <span
      className="aj-broker-real-status"
      role={canReconnect ? "button" : "status"}
      tabIndex={canReconnect ? 0 : undefined}
      onClick={(event) => {
        if (!canReconnect) return;
        event.preventDefault();
        event.stopPropagation();
        openBrokerLoginWithRelay(broker, broker === "aliceblue" ? "/api/aliceblue/login?force=1" : broker === "zerodha" ? "/api/zerodha/login" : "/api/fyers/login");
      }}
      onKeyDown={(event) => {
        if (!canReconnect || (event.key !== "Enter" && event.key !== " ")) return;
        event.preventDefault();
        event.stopPropagation();
        openBrokerLoginWithRelay(broker, broker === "aliceblue" ? "/api/aliceblue/login?force=1" : broker === "zerodha" ? "/api/zerodha/login" : "/api/fyers/login");
      }}
      title={`${broker.toUpperCase()}: ${state.label}`}
      data-aj-reconnect="true"

      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 6,
        color,
        fontSize: compact ? 11 : 12,
        whiteSpace: "nowrap"
      }}
    >
      <span
        aria-hidden="true"
        style={{
          width: 7,
          height: 7,
          borderRadius: "50%",
          background: color,
          display: "inline-block",
          flexShrink: 0
        }}
      />
      {state.label}
    </span>
  );
}

export default function AjAlgoHomes() {
  const [
    algoInstitutionalDashboardEnabled,
    setAlgoInstitutionalDashboardEnabled
  ] = useState(true);
  const [marketAnalysisBusy, setMarketAnalysisBusy] = useState(false);
  const [marketAnalysisResult, setMarketAnalysisResult] = useState<MarketAnalysisPayload | null>(null);
  const [marketAnalysisError, setMarketAnalysisError] = useState("");
  const [marketAnalysisDiagnostics, setMarketAnalysisDiagnostics] = useState<MarketAnalysisDiagnostic[]>([]);
  const [showOffSessionAnalysisPrompt, setShowOffSessionAnalysisPrompt] = useState(false);
  const offSessionAnalysisModeRef = useRef<"PRE_MARKET" | "POST_MARKET" | null>(null);

  // trade setup generation from market analysis
  const [generateSetupBusy, setGenerateSetupBusy] = useState(false);
  const [generateSetupResult, setGenerateSetupResult] = useState<TradeSetupResult | null>(null);
  const [generateSetupError, setGenerateSetupError] = useState("");
  const [showTradeSetupForm, setShowTradeSetupForm] = useState(false);
  const [tradeSetupForm, setTradeSetupForm] = useState<TradeSetupFormState>(readTradeSetupForm);
  const [tradeRiskConfig, setTradeRiskConfig] = useState<Record<string, unknown> | null>(readStoredTradeRiskConfig);
  const [tradeSetupDiscovery, setTradeSetupDiscovery] = useState<TradeSetupDiscovery | null>(null);
  const [tradeSetupDiscoveryBusy, setTradeSetupDiscoveryBusy] = useState(false);
  const [tradeSetupDiscoveryError, setTradeSetupDiscoveryError] = useState("");
  const [tradeSetupInstrumentType, setTradeSetupInstrumentType] = useState<"EQUITY" | "OPTION">("OPTION");
  const [tradeSetupOptionSide, setTradeSetupOptionSide] = useState<OptionSide | null>(null);
  const [tradeSetupMoneyness, setTradeSetupMoneyness] = useState<OptionMoneyness>("ITM");
  const [tradeSetupSelectedRoot, setTradeSetupSelectedRoot] = useState("");
  const tradeSetupDiscoveryPendingRef = useRef(false);
  const tradeSetupDiscoveryTargetRef = useRef<{ feed: Feed; instrument: Instrument | null; chart: { chartSymbol: string; chartSpotPrice: number | null; chartSpotTimestamp: number | null; isOptionChart: boolean; }; } | null>(null);
  const tradeSetupDiscoveryAbortRef = useRef<AbortController | null>(null);
  const [proposalRows, setProposalRows] = useState<ProposalRecord[]>([]);
  const [proposalQueuePaused, setProposalQueuePaused] = useState(false);
  const [proposalQueueBusy, setProposalQueueBusy] = useState(false);
  const [proposalQueueMessage, setProposalQueueMessage] = useState("");
  const activeProposalSlots = proposalRows.filter((item) => ["PENDING_APPROVAL", "APPROVED", "EXECUTING", "EXECUTION_UNKNOWN"].includes(item.status)).length;

  const { theme: algoHomeTheme, toggleTheme: toggleAlgoHomeTheme } = useTheme();
  const [feed, setFeed] = useState<Feed>(() => getSelectedFeed("aliceblue"));

  // render only brokers granted by the authenticated session.

  const [ajAuthProfile, setAjAuthProfile] = useState<{
    id?: string;
    email?: string;
    role?: string;
    platformRole?: string | null;
    platform_role?: string | null;
    isPrimaryAdmin?: boolean;
    isSecondaryAdmin?: boolean;
    isTenantAdmin?: boolean;
    access?: { brokers?: Feed[]; features?: string[]; };
    tenantId?: string;
    tenantName?: string;
  } | null>(null);

  const [ajProfileLoading, setAjProfileLoading] = useState(true);
  const [ajProfileOpen, setAjProfileOpen] = useState(false);

  const ajProfileRoleLabel =
    ajAuthProfile?.isPrimaryAdmin === true ||
      ajAuthProfile?.platformRole === "primary_admin" ||
      ajAuthProfile?.platform_role === "primary_admin"
      ? "SuperAdmin"
      : ajAuthProfile?.platformRole === "secondary_admin" ||
        ajAuthProfile?.platform_role === "secondary_admin"
        ? "Admin"
        : ajAuthProfile?.role === "admin"
          ? "Admin"
          : ajAuthProfile?.role === "aiops_user"
            ? "AIOpsUser"
            : ajAuthProfile?.role || "user";

  useEffect(() => {
    let active = true;
    fetch("/api/auth/me", { credentials: "include", cache: "no-store" })
      .then(async response => {
        const data = await response.json();
        if (!response.ok || data.authenticated !== true || !data.user) {
          throw new Error("AJ session unavailable");
        }
        if (active) setAjAuthProfile(data.user);
      })
      .catch(() => { if (active) setAjAuthProfile(null); })
      .finally(() => { if (active) setAjProfileLoading(false); });
    return () => { active = false; };
  }, []);

  // render only brokers granted by the authenticated session.
  const isPlatformAdmin = Boolean(
    ajAuthProfile?.isPrimaryAdmin === true ||
    ajAuthProfile?.isSecondaryAdmin === true ||
    ajAuthProfile?.platformRole === "primary_admin" ||
    ajAuthProfile?.platform_role === "primary_admin" ||
    ajAuthProfile?.platformRole === "secondary_admin" ||
    ajAuthProfile?.platform_role === "secondary_admin" ||
    ajAuthProfile?.role === "admin" ||
    (typeof ajAuthProfile?.platformRole === "string" &&
      ["primary_admin", "secondary_admin"].includes(ajAuthProfile.platformRole)) ||
    (typeof ajAuthProfile?.platform_role === "string" &&
      ["primary_admin", "secondary_admin"].includes(ajAuthProfile.platform_role)),
  );

  const visibleBrokerTabs: Feed[] = (["aliceblue", "dhan", "fyers", "indstocks", "zerodha"] as Feed[])
    .filter((item) => {
      if (ajProfileLoading) return false;
      if (isPlatformAdmin) return true;
      return ajAuthProfile?.access?.brokers?.includes(item) === true;
    });

  const firstVisibleBroker = visibleBrokerTabs[0];
  const visibleBrokerTabsKey = visibleBrokerTabs.join("|");

  // Select the first alphabetically assigned broker once the AJ profile loads.
  // URL query parameters must not override this initial selection.
  const brokerInitializationRef = useRef(false);

  useEffect(() => {
    if (ajProfileLoading || brokerInitializationRef.current) return;
    if (!firstVisibleBroker) return;

    brokerInitializationRef.current = true;

	const persistedFeed = getSelectedFeed(firstVisibleBroker);
	const nextFeed = visibleBrokerTabs.includes(persistedFeed)
	? persistedFeed
	: firstVisibleBroker;

    // Defer the React state update outside the synchronous effect body.
    queueMicrotask(() => {
      setFeed(nextFeed);
    });

    setSelectedFeed(nextFeed, { replace: true });
    window.dispatchEvent(new CustomEvent("aj:broker-change", {
      detail: { broker: nextFeed, feed: nextFeed },
    }));
  }, [ajProfileLoading, firstVisibleBroker, visibleBrokerTabs]);

  // Browser Back/Forward may restore only a broker assigned to this user.
  useEffect(() => {
    const syncFeedFromNavigation = () => {
      const value = getSelectedFeed(firstVisibleBroker ?? "fyers");
      const allowedBrokers = visibleBrokerTabsKey
        ? visibleBrokerTabsKey.split("|")
        : [];

      if (allowedBrokers.includes(value)) {
        setFeed(value as Feed);
      }
    };

    window.addEventListener("popstate", syncFeedFromNavigation);
    window.addEventListener("aj:navigation-change", syncFeedFromNavigation);
    return () => {
      window.removeEventListener("popstate", syncFeedFromNavigation);
      window.removeEventListener("aj:navigation-change", syncFeedFromNavigation);
    };
  }, [visibleBrokerTabsKey, firstVisibleBroker]);

  const [showEmbeddedTerminal, setShowEmbeddedTerminal] =
    useState(false);

  const [sidebarCollapsed, setSidebarCollapsed] =
    useState(false);

  const [activityTab, setActivityTab] =
    useState<ActivityTab>("positions");

  // Shared date and mode filters for Orders, Trade Book and Order History.
  // Positions are a current-state snapshot, so only the mode filter applies there.
  const [historyDays, setHistoryDays] = useState(7);
  const [historyNow, setHistoryNow] = useState(0);
  useEffect(() => {
    const timer = window.setTimeout(() => setHistoryNow(Date.now()), 0);
    return () => window.clearTimeout(timer);
  }, []);
  const [activityModeFilter, setActivityModeFilter] = useState("ALL");

  const [indicatorSnapshots, setIndicatorSnapshots] = useState<{ ajIndicator: unknown; ajSpotSniper: unknown; signalTimestamp: number | null; chartSymbol: string; chartSpotPrice: number | null; chartSpotTimestamp: number | null; isOptionChart: boolean; }>({ ajIndicator: null, ajSpotSniper: null, signalTimestamp: null, chartSymbol: "", chartSpotPrice: null, chartSpotTimestamp: null, isOptionChart: false });
  const mentorEntries = useAJSpotMentorEntries();
  const [showIndicatorSettings, setShowIndicatorSettings] = useState<keyof ChartIndicators | null>(null);
  const [quantityLots, setQuantityLots] = useState(1);
  const [chartTimeframe, setChartTimeframe] = useState("1m");
  const [chartStyle, setChartStyle] = useState<ChartStyle>(() => {
    const supportedStyles: ChartStyle[] = [
      "bars", "candles", "hollow-candles", "line", "line-with-markers",
      "step-line", "area", "baseline",
    ];
    try {
      const saved = window.localStorage.getItem("aj-chart-style:aj-algo-home-chart");
      return supportedStyles.includes(saved as ChartStyle) ? saved as ChartStyle : "candles";
    } catch {
      return "candles";
    }
  });

  useEffect(() => {
    try {
      window.localStorage.setItem("aj-chart-style:aj-algo-home-chart", chartStyle);
    } catch {
      // Keep chart-style changes active for this page if storage is unavailable.
    }
  }, [chartStyle]);

  // These controls affect only the embedded AlgoHome ChartWindow.
  const [algoIndicators, setAlgoIndicators] = useState({
    ajindicator: true,
    ajspotsniper: true,
    ema921: true,
    supertrend: true,
    adx: false,
    rsi: true,
  });
  // Separate persisted color preferences for the embedded AlgoHome chart.
  const [algoCandleColors, setAlgoCandleColors] = useState(() => {
    const defaults = {
      upColor: "#26a69a",
      downColor: "#ef5350",
      borderUpColor: "#26a69a",
      borderDownColor: "#ef5350",
      wickUpColor: "#26a69a",
      wickDownColor: "#ef5350",
    };

    try {
      const raw = window.localStorage.getItem("aj-chart-candle-colors:aj-algo-home-chart");
      if (!raw) return defaults;
      const saved = JSON.parse(raw) as Record<string, unknown>;
      const readColor = (key: string, fallback: string) => {
        const value = saved[key];
        return typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value)
          ? value.toUpperCase()
          : fallback;
      };
      return {
        upColor: readColor("upColor", defaults.upColor),
        downColor: readColor("downColor", defaults.downColor),
        borderUpColor: readColor("borderUpColor", defaults.borderUpColor),
        borderDownColor: readColor("borderDownColor", defaults.borderDownColor),
        wickUpColor: readColor("wickUpColor", defaults.wickUpColor),
        wickDownColor: readColor("wickDownColor", defaults.wickDownColor),
      };
    } catch {
      return defaults;
    }
  });

  const [algoChartBackgroundColor, setAlgoChartBackgroundColor] = useState(() => {
    try {
      const saved = window.localStorage.getItem("aj-chart-background:aj-algo-home-chart");
      return saved && /^#[0-9a-f]{6}$/i.test(saved) ? saved.toUpperCase() : "#040428";
    } catch {
      return "#040428";
    }
  });

  const handleAlgoCandleColorsChange = (nextColors: typeof algoCandleColors) => {
    setAlgoCandleColors(nextColors);
    try {
      window.localStorage.setItem(
        "aj-chart-candle-colors:aj-algo-home-chart",
        JSON.stringify(nextColors)
      );
    } catch {
      // The current page remains interactive if browser storage is unavailable.
    }
  };

  const handleAlgoChartBackgroundChange = (nextColor: string) => {
    if (!/^#[0-9a-f]{6}$/i.test(nextColor)) return;
    const color = nextColor.toUpperCase();
    setAlgoChartBackgroundColor(color);
    try {
      window.localStorage.setItem("aj-chart-background:aj-algo-home-chart", color);
    } catch {
      // The current chart still updates if browser storage is unavailable.
    }
  };
  const [showAJSettings, setShowAJSettings] = useState(false);

  const [searchText, setSearchText] = useState("");

  useEffect(() => {
    let cancelled = false;
    const currentSearchText = String(searchText ?? "").trim();
    if (!currentSearchText) return;
    queueMicrotask(() => {
      if (cancelled) return;
      setMarketAnalysisDiagnostics(previous => {
        const last = previous[previous.length - 1];
        if (
          last?.stage === "symbol.search" &&
          String(last.details?.searchText ?? "") === currentSearchText
        ) return previous;

        return [...previous, {
          at: new Date().toISOString(),
          level: "info",
          stage: "symbol.search",
          message: "Symbol search text changed.",
          details: {
            searchText: currentSearchText.slice(0, 120),
            note: "Context only. Current Market Analysis preset evaluates NIFTY 50 sentiment.",
          },
        }].slice(-60);
      });
    });
    return () => { cancelled = true; };
  }, [searchText]);

  const [searchCategory, setSearchCategory] = useState<SymbolSearchCategory>("ALL");

  const [searchResults, setSearchResults] =
    useState<Instrument[]>(fallbackInstruments);

  const [selectedInstrument, setSelectedInstrument] =
    useState<Instrument | null>(DEFAULT_NIFTY_CHART_INSTRUMENT);

  const [brokerNextExpiry, setBrokerNextExpiry] = useState<string | null>(null);
  const [niftyNearestExpiry, setNiftyNearestExpiry] = useState<string | null>(null);

  useEffect(() => {
    const sourceName = String(
      selectedInstrument?.underlying || selectedInstrument?.symbol || selectedInstrument?.tradingSymbol || "NIFTY",
    ).toUpperCase().replace(/[^A-Z0-9]/g, "");
    const underlying = sourceName.includes("BANKEX") ? "BANKEX"
      : sourceName.includes("SENSEX") ? "SENSEX"
        : sourceName.includes("BANKNIFTY") || sourceName.includes("NIFTYBANK") ? "BANKNIFTY"
          : sourceName.includes("FINNIFTY") ? "FINNIFTY"
            : sourceName.includes("MIDCPNIFTY") ? "MIDCPNIFTY"
              : sourceName.includes("NIFTY") ? "NIFTY"
                : sourceName || "NIFTY";
    const controller = new AbortController();
    queueMicrotask(() => {
      if (!controller.signal.aborted) setBrokerNextExpiry(null);
    });
    const params = new URLSearchParams({ underlying });
    fetch(`${FEED_OPTION_EXPIRY_ENDPOINTS[feed]}?${params.toString()}`, {
      credentials: "include", cache: "no-store", headers: { Accept: "application/json" }, signal: controller.signal,
    }).then(async response => {
      const payload = await response.json().catch(() => null);
      if (!response.ok || payload?.success === false) return;
      const expiries = (Array.isArray(payload?.expiries) ? payload.expiries : [])
        .map((value: unknown) => ({ value, timestamp: expiryTimestamp(value, feed) }))
        .filter((item: { value: unknown; timestamp: number; }) => item.timestamp !== Number.MAX_SAFE_INTEGER)
        .sort((a: { timestamp: number; }, b: { timestamp: number; }) => a.timestamp - b.timestamp);
      if (!controller.signal.aborted) setBrokerNextExpiry(formatExpiry(expiries[0]?.value, feed));
    }).catch(() => {
      if (!controller.signal.aborted) setBrokerNextExpiry(null);
    });
    return () => controller.abort();
  }, [feed, selectedInstrument?.underlying, selectedInstrument?.symbol, selectedInstrument?.tradingSymbol]);

  useEffect(() => {
    const controller = new AbortController();
    queueMicrotask(() => {
      if (!controller.signal.aborted) setNiftyNearestExpiry(null);
    });
    const params = new URLSearchParams({ underlying: "NIFTY" });
    fetch(`${FEED_OPTION_EXPIRY_ENDPOINTS[feed]}?${params.toString()}`, {
      credentials: "include", cache: "no-store", headers: { Accept: "application/json" }, signal: controller.signal,
    }).then(async response => {
      const payload = await response.json().catch(() => null);
      if (!response.ok || payload?.success === false) return;
      const expiries = (Array.isArray(payload?.expiries) ? payload.expiries : [])
        .map((value: unknown) => ({ value, timestamp: expiryTimestamp(value, feed) }))
        .filter((item: { value: unknown; timestamp: number; }) => item.timestamp !== Number.MAX_SAFE_INTEGER)
        .sort((a: { timestamp: number; }, b: { timestamp: number; }) => a.timestamp - b.timestamp);
      if (!controller.signal.aborted) setNiftyNearestExpiry(formatExpiry(expiries[0]?.value, feed));
    }).catch(() => {
      if (!controller.signal.aborted) setNiftyNearestExpiry(null);
    });
    return () => controller.abort();
  }, [feed]);

  const [searching, setSearching] =
    useState(false);

  const [searchError, setSearchError] =
    useState("");

  const searchAbortRef =
    useRef<AbortController | null>(null);

  // read-only account snapshot state. No order APIs are called.
  const [executionSnapshot, setExecutionSnapshot] = useState<ExecutionSnapshot | null>(null);
  const [paperExecutionSnapshot, setPaperExecutionSnapshot] = useState<ExecutionSnapshot | null>(null);
  const [paperSnapshotError, setPaperSnapshotError] = useState("");
  const [paperSnapshotLoading, setPaperSnapshotLoading] = useState(true);
  const [positionActionBusy, setPositionActionBusy] = useState(false);
  const [positionActionMessage, setPositionActionMessage] = useState("");
  const [executionUiState, setExecutionUiState] = useState<ExecutionUiState>({
    loading: true,
    error: "",
    errorCode: "",
    lastAttemptAt: null,
  });
  const [executionRefreshVersion, setExecutionRefreshVersion] = useState(0);
  const [paperTradingEnabled, setPaperTradingEnabled] = useState(false);
  const [quickTradeEnabled, setExecutionGateEnabled] = useState(false);
  const brokerReadonlyAccount = useBrokerReadonlyAccount(feed);
  const handleQuickTradeStateChange = useCallback((enabled: boolean) => {
    setExecutionGateEnabled(enabled);
  }, []);
  const priorExecutionFeed = useRef<Feed>(feed);

  useEffect(() => {
    const refreshAfterChartOrder = (event: Event) => {
      const orderEvent = event as CustomEvent<{ broker?: string; }>;
      if (!orderEvent.detail?.broker || orderEvent.detail.broker.toLowerCase() === feed) {
        setExecutionRefreshVersion((value) => value + 1);
      }
    };
    window.addEventListener("aj:execution-order-updated", refreshAfterChartOrder);
    return () => window.removeEventListener("aj:execution-order-updated", refreshAfterChartOrder);
  }, [feed]);

  // Reports are independent of the execution switches. Broker records and the
  // Paper Trade ledger are fetched and displayed side by side at all times.
  const executionPnl = executionSnapshot?.data?.pnl;
  const brokerOrders = (executionSnapshot?.data?.orders ?? []).map((item) => ({
    ...item,
    reportMode: /^(AJQT-|CHART-QUICK-|AJ53-)/i.test(String(item.clientRequestId ?? "")) ? "QT" as const : "NORMAL" as const,
  }));
  const paperOrders = (paperExecutionSnapshot?.data?.orders ?? []).map((item) => ({
    ...item, reportMode: "PT" as const,
  }));
  const allExecutionOrders = [...brokerOrders, ...paperOrders].sort((a, b) => {
    const ta = Date.parse(String(a.orderTime ?? a.createdAt ?? ""));
    const tb = Date.parse(String(b.orderTime ?? b.createdAt ?? ""));
    return (Number.isFinite(tb) ? tb : 0) - (Number.isFinite(ta) ? ta : 0);
  });
  const orderModeByBrokerId = new Map<string, "QT" | "NORMAL">();
  for (const order of brokerOrders) {
    if (order.brokerOrderId) orderModeByBrokerId.set(String(order.brokerOrderId), order.reportMode);
  }
  const brokerTrades = (executionSnapshot?.data?.trades ?? []).map((trade) => ({
    ...trade,
    reportMode: orderModeByBrokerId.get(String(trade.brokerOrderId ?? "")) ?? "NORMAL" as const,
  }));
  const paperTrades = (paperExecutionSnapshot?.data?.trades ?? []).map((trade) => ({
    ...trade, reportMode: "PT" as const,
  }));
  const executionTrades = [...brokerTrades, ...paperTrades].sort((a, b) => {
    const ta = Date.parse(String(a.timestamp ?? ""));
    const tb = Date.parse(String(b.timestamp ?? ""));
    return (Number.isFinite(tb) ? tb : 0) - (Number.isFinite(ta) ? ta : 0);
  });
  const brokerPositions = (executionSnapshot?.data?.positions ?? []).map((item) => {
    const symbolKey = `${String(item.symbol ?? "").toUpperCase()}|${String(item.exchange ?? "").toUpperCase()}`;
    const related = brokerOrders.filter((order) =>
      `${String(order.symbol ?? "").toUpperCase()}|${String(order.exchange ?? "").toUpperCase()}` === symbolKey
    );
    const hasQuick = related.some((order) => order.reportMode === "QT");
    const hasNormal = related.some((order) => order.reportMode === "NORMAL");
    const reportMode = hasQuick && hasNormal ? "MIXED" as const : hasQuick ? "QT" as const : "NORMAL" as const;
    return { ...item, reportMode };
  });
  const paperPositions = (paperExecutionSnapshot?.data?.positions ?? []).map((item) => ({
    ...item, reportMode: "PT" as const,
  }));
  const positions: Position[] = [...brokerPositions, ...paperPositions]
    .filter((item) => Number(item.netQuantity) !== 0 && item.isOpen !== false)
    .map((item) => ({
      positionKey: item.positionKey,
      symbol: item.symbol || "—",
      exchange: String(item.exchange || "NSE"),
      side: item.netQuantity > 0 ? "BUY" : item.netQuantity < 0 ? "SELL" : "—",
      qty: Math.abs(item.netQuantity),
      avg: item.averagePrice,
      ltp: item.ltp ?? (item as ExecutionPositionRecord & { lastPrice?: number; }).lastPrice ?? null,
      pnl: item.brokerReportedPnl ?? item.estimatedOpenPnl ?? item.unrealizedPnl ?? null,
      reportMode: item.reportMode,
      strategy: item.reportMode === "PT" ? "Paper Trade" : item.reportMode === "QT" ? "Quick Trade" : item.reportMode === "MIXED" ? "Mixed broker activity" : "Normal broker activity",
      status: item.netQuantity === 0 ? "FLAT" : "OPEN",
    }));

  // Report and position actions are independent of the current entry-mode switches.
  // The row's own reportMode determines whether an exit is simulated or broker-routed.
  const openPositions = positions.filter((item) => item.status === "OPEN");
  const livePositions = openPositions;
  const unrealized = executionPnl?.brokerReportedPnlTotal ?? executionPnl?.estimatedOpenPnlTotal ?? null;
  const realizedPnl = executionPnl?.brokerReportedRealizedPnlTotal ?? executionPnl?.estimatedGrossRealizedPnlFromAvailableTrades ?? null;

  const terminalOrderStatuses = new Set(["FILLED", "CANCELLED", "REJECTED", "EXPIRED"]);
  const modeMatches = (mode: string | undefined) => activityModeFilter === "ALL" || mode === activityModeFilter;
  const timestampInRange = (value: unknown) => {
    if (!historyDays) return true;
    const timestamp = Date.parse(String(value ?? ""));
    return Number.isFinite(timestamp) && historyNow > 0 &&
      timestamp >= historyNow - historyDays * 86_400_000;
  };
  const filteredOrders = allExecutionOrders.filter((item) =>
    modeMatches(item.reportMode) && timestampInRange(item.orderTime ?? item.createdAt)
  );
  const openOrderRows = filteredOrders.filter((item) => !terminalOrderStatuses.has(String(item.status).toUpperCase()));
  const filteredHistoryOrders = filteredOrders;
  const filteredTrades = executionTrades.filter((item) =>
    modeMatches(item.reportMode) && timestampInRange(item.timestamp)
  );
  const filteredPositions = positions.filter((item) => modeMatches(item.reportMode));

  const groupByIstDate = <T extends { orderTime?: string | null; createdAt?: string | null; timestamp?: string | null; }>(items: T[], getTime: (item: T) => unknown) => {
    const groups = new Map<string, T[]>();
    for (const item of items) {
      const timestamp = Date.parse(String(getTime(item) ?? ""));
      const dateKey = Number.isFinite(timestamp)
        ? new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(timestamp))
        : "undated";
      const group = groups.get(dateKey) ?? [];
      group.push(item);
      groups.set(dateKey, group);
    }
    return [...groups.entries()].sort(([a], [b]) => b.localeCompare(a));
  };
  const groupedOrders = groupByIstDate(openOrderRows, (item) => item.orderTime ?? item.createdAt);
  const groupedHistory = groupByIstDate(filteredHistoryOrders, (item) => item.orderTime ?? item.createdAt);
  const groupedTrades = groupByIstDate(filteredTrades, (item) => item.timestamp);

  const accountDataEmptyMessage = executionUiState.error
    ? executionErrorMessage(executionUiState.errorCode, executionUiState.error)
    : executionUiState.loading
      ? "Loading broker account data…"
      : paperSnapshotError
        ? `Paper ledger unavailable: ${paperSnapshotError}`
        : "No records were returned for this broker account or Paper Trade ledger.";

  // Read-only poll. Failed refreshes preserve the last successful snapshot and
  // are explicitly reported as stale/error; failed requests never look like empty positions.
  useEffect(() => {
    let cancelled = false;
    let timer: number | undefined;
    let controller: AbortController | null = null;
    let requestTimeout: number | undefined;

    if (priorExecutionFeed.current !== feed) {
      setExecutionSnapshot(null);
      priorExecutionFeed.current = feed;
    }

    const pollSnapshot = async () => {
      const attemptedAt = new Date().toISOString();
      controller = new AbortController();
      let timedOut = false;
      requestTimeout = window.setTimeout(() => {
        timedOut = true;
        controller?.abort();
      }, 8_000);
      setExecutionUiState((previous) => ({
        ...previous,
        loading: true,
        error: "",
        errorCode: "",
        lastAttemptAt: attemptedAt,
      }));

      try {
        const response = await fetch(`/api/live-portfolio/snapshot?broker=${encodeURIComponent(feed)}`, {
          method: "GET",
          headers: { Accept: "application/json" },
          credentials: "include",
          signal: controller.signal,
        });
        const payload = await response.json().catch(() => null);
        if (!response.ok || payload?.success !== true || !payload?.data) {
          const error = new Error(payload?.message || `Execution API request failed (${response.status}).`) as Error & { code?: string; };
          error.code = String(payload?.code || `HTTP_${response.status}`);
          throw error;
        }
        if (payload?.broker && String(payload.broker).toLowerCase() !== feed) {
          throw new Error(`Broker snapshot mismatch: requested ${feed.toUpperCase()}, received ${String(payload.broker).toUpperCase()}.`);
        }
        if (!Array.isArray(payload.data.positions) || !Array.isArray(payload.data.orders) || !Array.isArray(payload.data.trades)) {
          throw new Error("Execution API response is missing normalized broker resources.");
        }
        if (!cancelled) {
          setExecutionSnapshot(payload as ExecutionSnapshot);
          setExecutionUiState({
            loading: false,
            error: payload.refresh?.hasErrors ? "One or more broker resources failed to refresh; displayed rows may be stale." : "",
            errorCode: payload.refresh?.hasErrors ? "PARTIAL_SYNC" : "",
            lastAttemptAt: attemptedAt,
          });
        }
      } catch (error) {
        if (cancelled) return;
        if (error instanceof DOMException && error.name === "AbortError" && !timedOut) return;
        const typed = error as Error & { code?: string; };
        setExecutionUiState({
          loading: false,
          error: timedOut
            ? "Broker account snapshot timed out after 8 seconds. The last successful snapshot is retained."
            : typed.message || "Unable to load broker account data.",
          errorCode: timedOut ? "SNAPSHOT_TIMEOUT" : typed.code || "EXECUTION_API_ERROR",
          lastAttemptAt: attemptedAt,
        });
      } finally {
        if (requestTimeout !== undefined) window.clearTimeout(requestTimeout);
        if (!cancelled) timer = window.setTimeout(pollSnapshot, 30000);
      }
    };

    void pollSnapshot();
    return () => {
      cancelled = true;
      if (timer !== undefined) window.clearTimeout(timer);
      if (requestTimeout !== undefined) window.clearTimeout(requestTimeout);
      controller?.abort();
    };
  }, [feed, executionRefreshVersion]);

  useEffect(() => {
    let stopped = false;
    let timer: number | undefined;
    let activeController: AbortController | null = null;
    queueMicrotask(() => {
      if (stopped) return;
      setPaperExecutionSnapshot(null);
      setPaperSnapshotError("");
      setPaperSnapshotLoading(true);
    });

    const refreshPaper = async () => {
      const controller = new AbortController();
      activeController = controller;
      let timedOut = false;
      const timeout = window.setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, 8_000);
      try {
        const response = await fetch(`/api/execution/paper/snapshot?broker=${encodeURIComponent(feed)}&accountKey=primary`, {
          credentials: "include", cache: "no-store", headers: { Accept: "application/json" },
          signal: controller.signal,
        });
        const payload = await response.json().catch(() => null);
        if (!response.ok || payload?.success !== true || !payload?.data) throw new Error(payload?.message || "Paper ledger snapshot unavailable.");
        if (!stopped) {
          setPaperExecutionSnapshot(payload as ExecutionSnapshot);
          setPaperSnapshotError("");
        }
      } catch (error) {
        if (!stopped && !(error instanceof DOMException && error.name === "AbortError" && !timedOut)) {
          setPaperSnapshotError(timedOut
            ? "Paper Trade ledger request timed out after 8 seconds."
            : error instanceof Error ? error.message : "Paper ledger snapshot unavailable.");
        }
      } finally {
        window.clearTimeout(timeout);
        if (!stopped) {
          setPaperSnapshotLoading(false);
          timer = window.setTimeout(refreshPaper, 60_000);
        }
      }
    };
    void refreshPaper();
    return () => {
      stopped = true;
      if (timer !== undefined) window.clearTimeout(timer);
      activeController?.abort();
    };
  }, [feed, executionRefreshVersion]);

  useEffect(() => {
    let stopped = false;
    let timer: number | undefined;
    const refresh = async () => {
      try {
        const response = await fetch(`/api/execution/proposals?broker=${encodeURIComponent(feed)}&accountKey=primary`, {
          credentials: "include", cache: "no-store", headers: { Accept: "application/json" },
        });
        const payload = await response.json().catch(() => null);
        if (!response.ok || payload?.success !== true) throw new Error(payload?.message || "Proposal queue is unavailable.");
        if (!stopped) {
          setProposalRows(Array.isArray(payload.proposals) ? payload.proposals : []);
          setProposalQueuePaused(payload.paused === true);
          setProposalQueueMessage("");
        }
      } catch (error) {
        if (!stopped) setProposalQueueMessage(error instanceof Error ? error.message : "Proposal queue is unavailable.");
      } finally {
        if (!stopped) timer = window.setTimeout(refresh, 60_000);
      }
    };
    void refresh();
    return () => { stopped = true; if (timer !== undefined) window.clearTimeout(timer); };
  }, [feed]);

  const refreshBrokerData = async () => {
    const attemptedAt = new Date().toISOString();
    const controller = new AbortController();
    let timedOut = false;
    const timeout = window.setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, 10_000);
    setExecutionUiState((previous) => ({ ...previous, loading: true, error: "", errorCode: "", lastAttemptAt: attemptedAt }));
    try {
      const response = await fetch("/api/live-portfolio/sync", {
        method: "POST", credentials: "include", cache: "no-store",
        headers: { Accept: "application/json", "Content-Type": "application/json" },
        body: JSON.stringify({ broker: feed, force: true }),
        signal: controller.signal,
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok || payload?.success !== true || !payload?.data) throw new Error(payload?.message || "Broker reconciliation failed.");
      setExecutionSnapshot(payload as ExecutionSnapshot);
      setExecutionUiState({ loading: false, error: payload.refresh?.hasErrors ? "One or more broker resources failed to refresh; displayed rows may be stale." : "", errorCode: payload.refresh?.hasErrors ? "PARTIAL_SYNC" : "", lastAttemptAt: attemptedAt });
    } catch (error) {
      const typed = error as Error & { code?: string; };
      setExecutionUiState({
        loading: false,
        error: timedOut ? "Broker reconciliation timed out after 10 seconds. The last successful snapshot is retained." : typed.message || "Broker reconciliation failed.",
        errorCode: timedOut ? "SYNC_TIMEOUT" : typed.code || "EXECUTION_API_ERROR",
        lastAttemptAt: attemptedAt,
      });
    } finally {
      window.clearTimeout(timeout);
    }
  };

  const refreshProposalQueue = async () => {
    const response = await fetch(`/api/execution/proposals?broker=${encodeURIComponent(feed)}&accountKey=primary`, {
      credentials: "include", cache: "no-store", headers: { Accept: "application/json" },
    });
    const payload = await response.json().catch(() => null);
    if (!response.ok || payload?.success !== true) throw new Error(payload?.message || "Proposal queue refresh failed.");
    setProposalRows(Array.isArray(payload.proposals) ? payload.proposals : []);
    setProposalQueuePaused(payload.paused === true);
  };

  const changeProposal = async (proposalId: string, action: "approve" | "reject" | "cancel" | "execute") => {
    const row = proposalRows.find((item) => item.id === proposalId);
    if (!row) return;
    if (action === "approve" && !window.confirm("Approve this proposal for the selected broker account? This does not place an order.")) return;
    const mode = paperTradingEnabled ? "paper" : quickTradeEnabled ? "quick" : "";
    if (action === "execute" && (!mode || !window.confirm(`Execute this approved proposal in ${mode === "quick" ? "Quick Trade (live)" : "Paper Trade (simulated)"}?`))) return;
    setProposalQueueBusy(true);
    setProposalQueueMessage("");
    try {
      const response = await fetch(`/api/execution/proposals/${encodeURIComponent(proposalId)}/${action}`, {
        method: "POST", credentials: "include", cache: "no-store",
        headers: { Accept: "application/json", "Content-Type": "application/json" },
        body: JSON.stringify({ broker: feed, accountKey: "primary", confirmApproval: action === "approve", confirmExecution: action === "execute", mode }),
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok || payload?.success !== true) throw new Error(payload?.message || payload?.error || `Proposal ${action} failed.`);
      setProposalQueueMessage(action === "execute" ? "Execution response received. Confirm the final state in the broker reconciliation panel." : `Proposal ${action}d.`);
      await refreshProposalQueue();
      if (action === "execute") { if (mode === "paper") setExecutionRefreshVersion((value) => value + 1); else await refreshBrokerData(); }
    } catch (error) {
      setProposalQueueMessage(error instanceof Error ? error.message : `Proposal ${action} failed.`);
    } finally { setProposalQueueBusy(false); }
  };

  const toggleProposalPause = async () => {
    setProposalQueueBusy(true);
    try {
      const response = await fetch("/api/execution/proposals/pause", {
        method: "PATCH", credentials: "include", cache: "no-store",
        headers: { Accept: "application/json", "Content-Type": "application/json" },
        body: JSON.stringify({ broker: feed, accountKey: "primary", paused: !proposalQueuePaused }),
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok || payload?.success !== true) throw new Error(payload?.message || "Unable to update execution pause.");
      setProposalQueuePaused(payload.paused === true);
      setProposalQueueMessage(payload.paused ? "Execution paused. Proposals remain available for review." : "Execution resumed.");
    } catch (error) { setProposalQueueMessage(error instanceof Error ? error.message : "Unable to update execution pause."); }
    finally { setProposalQueueBusy(false); }
  };

  const runApprovedQueue = async () => {
    const mode = paperTradingEnabled ? "paper" : quickTradeEnabled ? "quick" : "";
    if (!mode) { setProposalQueueMessage("Turn on Quick Trade or Paper Trade before executing approved proposals."); return; }
    if (!window.confirm(`Process approved proposals using ${mode === "quick" ? "Quick Trade (live)" : "Paper Trade (simulated)"}?`)) return;
    setProposalQueueBusy(true);
    try {
      const response = await fetch("/api/execution/proposals/execute-approved", {
        method: "POST", credentials: "include", cache: "no-store",
        headers: { Accept: "application/json", "Content-Type": "application/json" },
        body: JSON.stringify({ broker: feed, accountKey: "primary", mode, confirmExecution: true }),
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok || payload?.success !== true) throw new Error(payload?.message || "Approved queue did not execute.");
      const results = Array.isArray(payload.results) ? payload.results : [];
      setProposalQueueMessage(`Queue processed: ${results.filter((item: { status?: string; }) => item.status === "EXECUTED").length} executed; ${results.filter((item: { status?: string; }) => item.status !== "EXECUTED").length} held or requiring reconciliation.`);
      await refreshProposalQueue();
      if (mode === "paper") setExecutionRefreshVersion((value) => value + 1); else await refreshBrokerData();
    } catch (error) { setProposalQueueMessage(error instanceof Error ? error.message : "Approved queue did not execute."); }
    finally { setProposalQueueBusy(false); }
  };

  const exitPosition = async (position: Position) => {
    const mode = position.reportMode === "PT" ? "paper" : "quick";
    const session = getClientMarketSession(position.exchange);
    if (!session.isOpen) { setPositionActionMessage(session.message); return; }
    if (!window.confirm(`Exit ${position.symbol} · ${position.qty} units from the ${mode === "quick" ? "selected live broker account" : "paper simulation"}?`)) return;
    setPositionActionBusy(true); setPositionActionMessage("");
    try {
      const response = await fetch(`/api/execution/positions/${encodeURIComponent(position.positionKey)}/exit`, {
        method: "POST", credentials: "include", cache: "no-store",
        headers: { Accept: "application/json", "Content-Type": "application/json" },
        body: JSON.stringify({ broker: feed, accountKey: "primary", mode, confirmExit: true }),
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok || payload?.success !== true) throw new Error(payload?.message || "Position exit was not submitted.");
      setPositionActionMessage("Exit order acknowledged. The position remains open until reconciliation confirms it is flat.");
      if (mode === "paper") setExecutionRefreshVersion((value) => value + 1); else await refreshBrokerData();
    } catch (error) { setPositionActionMessage(error instanceof Error ? error.message : "Position exit failed."); }
    finally { setPositionActionBusy(false); }
  };

  const exitAllPositions = async () => {
    const brokerCount = openPositions.filter((position) => position.reportMode !== "PT").length;
    const paperCount = openPositions.filter((position) => position.reportMode === "PT").length;
    if (!openPositions.length) { setPositionActionMessage("There are no open positions in the selected broker and Paper Trade snapshots."); return; }
    const warning = [
      brokerCount ? `${brokerCount} broker position(s) will receive live market exit requests.` : "",
      paperCount ? `${paperCount} Paper Trade position(s) will receive simulated exits.` : "",
    ].filter(Boolean).join("\n");
    if (!window.confirm(`${warning}\n\nContinue?`)) return;
    setPositionActionBusy(true); setPositionActionMessage("");
    const outcomes: string[] = [];
    try {
      if (brokerCount > 0) {
        try {
          const response = await fetch("/api/execution/positions/exit-all", {
            method: "POST", credentials: "include", cache: "no-store",
            headers: { Accept: "application/json", "Content-Type": "application/json" },
            body: JSON.stringify({ broker: feed, accountKey: "primary", mode: "quick", confirmExitAll: true }),
          });
          const payload = await response.json().catch(() => null);
          if (!response.ok || payload?.success !== true) throw new Error(payload?.message || "Broker Exit All failed.");
          outcomes.push(`Broker exits processed: ${(payload.results || []).length}`);
        } catch (error) { outcomes.push(`Broker exits: ${error instanceof Error ? error.message : "failed"}`); }
      }
      if (paperCount > 0) {
        try {
          const response = await fetch("/api/execution/positions/exit-all", {
            method: "POST", credentials: "include", cache: "no-store",
            headers: { Accept: "application/json", "Content-Type": "application/json" },
            body: JSON.stringify({ broker: feed, accountKey: "primary", mode: "paper", confirmExitAll: true }),
          });
          const payload = await response.json().catch(() => null);
          if (!response.ok || payload?.success !== true) throw new Error(payload?.message || "Paper Exit All failed.");
          outcomes.push(`Paper exits processed: ${(payload.results || []).length}`);
          setExecutionRefreshVersion((value) => value + 1);
        } catch (error) { outcomes.push(`Paper exits: ${error instanceof Error ? error.message : "failed"}`); }
      }
      if (brokerCount > 0) await refreshBrokerData();
      setPositionActionMessage(outcomes.join(" · "));
    } finally { setPositionActionBusy(false); }
  };

  const mutateOrder = async (order: ExecutionOrderRecord, operation: "cancel" | "modify") => {
    const mode = order.reportMode === "PT" ? "paper" : "quick";
    const orderId = String(order.brokerOrderId || order.orderId || order.recordKey || "");
    if (!orderId) { setPositionActionMessage("This order has no provider order ID and cannot be changed safely."); return; }
    let changes: Record<string, number> = {};
    if (operation === "cancel") {
      if (!window.confirm(`Cancel order ${orderId} for ${order.symbol}?`)) return;
    } else {
      if (String(order.orderType || "").toUpperCase() !== "LIMIT") { setPositionActionMessage("Only LIMIT orders can be modified in this view."); return; }
      const quantity = window.prompt("New total order quantity", String(order.quantity));
      if (quantity === null) return;
      const limitPrice = window.prompt("New limit price (INR)", String(order.limitPrice ?? ""));
      if (limitPrice === null) return;
      if (!Number.isInteger(Number(quantity)) || Number(quantity) <= 0 || !Number.isFinite(Number(limitPrice)) || Number(limitPrice) <= 0) {
        setPositionActionMessage("Enter a positive whole quantity and a positive limit price."); return;
      }
      changes = { quantity: Number(quantity), limitPrice: Number(limitPrice) };
      if (!window.confirm(`Ask ${feed.toUpperCase()} to modify order ${orderId}? The response will be reconciled with the broker.`)) return;
    }
    setPositionActionBusy(true); setPositionActionMessage("");
    try {
      const response = await fetch(`/api/execution/orders/${encodeURIComponent(orderId)}${operation === "cancel" ? "/cancel" : ""}`, {
        method: operation === "cancel" ? "POST" : "PATCH", credentials: "include", cache: "no-store",
        headers: { Accept: "application/json", "Content-Type": "application/json" },
        body: JSON.stringify({ broker: feed, accountKey: "primary", mode, ...changes }),
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok || payload?.success !== true) throw new Error(payload?.message || `Order ${operation} failed.`);
      setPositionActionMessage(`Broker returned an ${operation} acknowledgement. Check the refreshed order status for final confirmation.`);
      if (mode === "paper") setExecutionRefreshVersion((value) => value + 1); else await refreshBrokerData();
    } catch (error) { setPositionActionMessage(error instanceof Error ? error.message : `Order ${operation} failed.`); }
    finally { setPositionActionBusy(false); }
  };

  // Broker-aware index/equity search plus each broker's native F&O route.
  useEffect(() => {
    let cancelled = false;
    const query = searchText.trim();

    // Do not re-run the catalogue search after an instrument has been selected.
    // This guard was present in the November 8 working search implementation.
    if (
      selectedInstrument &&
      query === instrumentLabel(selectedInstrument).trim()
    ) {
      searchAbortRef.current?.abort();
      queueMicrotask(() => {
        if (cancelled) return;
        setSearchResults([]);
        setSearchError("");
        setSearching(false);
      });
      return () => { cancelled = true; };
    }

    if (query.length < 2) {
      searchAbortRef.current?.abort();
      queueMicrotask(() => {
        if (cancelled) return;
        setSearchResults([]);
        setSearchError("");
        setSearching(false);
      });
      return () => { cancelled = true; };
    }

    const controller = new AbortController();
    searchAbortRef.current?.abort();
    searchAbortRef.current = controller;
    const timer = window.setTimeout(async () => {
      try {
        setSearching(true);
        setSearchError("");

        const instruments: Instrument[] = [];

        const derivativeQuery = parseDerivativeSearchQuery(query);
        const hasSpecificContract = Boolean(derivativeQuery.hasSpecificContract);
        const shouldSearchSymbols = searchCategory !== "F&O" && !hasSpecificContract;
        const shouldSearchOptions =
          searchCategory === "F&O" ||
          hasSpecificContract;

        if (searchCategory === "F&O" && !derivativeQuery.underlying) {
          throw new Error("Enter an underlying or option symbol to search F&O instruments.");
        }

        // Search the independent catalogues concurrently. A slow or unavailable
        // options endpoint must not erase valid equity/index results, and vice versa.
        const requests: Promise<{ kind: "symbols" | "options"; items: Instrument[]; }>[] = [];

        const fetchCatalogPayload = async (url: string, label: string) => {
          const catalogController = new AbortController();
          let timedOut = false;
          const timeout = window.setTimeout(() => {
            timedOut = true;
            catalogController.abort();
          }, 8_000);
          const abortFromSearch = () => catalogController.abort();
          if (controller.signal.aborted) catalogController.abort();
          else controller.signal.addEventListener("abort", abortFromSearch, { once: true });
          try {
            const response = await fetch(url, {
              method: "GET",
              credentials: "include",
              cache: "no-store",
              headers: { Accept: "application/json" },
              signal: catalogController.signal,
            });
            const payload = await response.json().catch(() => null);
            if (!response.ok || payload?.success === false) {
              throw new Error(payload?.error || payload?.message || `${label} failed (${response.status}).`);
            }
            return payload;
          } catch (error) {
            if (timedOut && !controller.signal.aborted) {
              throw new Error(
                `${label} timed out after 8 seconds. Check the broker catalogue service and retry.`,
                { cause: error },
              );
            }
            throw error;
          } finally {
            window.clearTimeout(timeout);
            controller.signal.removeEventListener("abort", abortFromSearch);
          }
        };

        if (shouldSearchSymbols) {
          const symbolParams = new URLSearchParams({
            q: hasSpecificContract && derivativeQuery.underlying ? derivativeQuery.underlying : query,
            limit: "100",
          });
          requests.push((async () => {
            const payload = await fetchCatalogPayload(
              FEED_SEARCH_ENDPOINTS[feed] + "?" + symbolParams.toString(),
              "Symbol search",
            );
            return {
              kind: "symbols" as const,
              items: extractSearchItems(payload)
                .map((item) => normalizeInstrument(item, feed))
                .filter((item): item is Instrument => item !== null),
            };
          })());
        }

        if (shouldSearchOptions && derivativeQuery.underlying) {
          // Ask supported broker routes for an exact strike when the user
          // entered one; the local filter remains authoritative. Prefix
          // strikes still use a broad chain because route strike filters are
          // exact-match only.
          const optionParams = new URLSearchParams({
            underlying: derivativeQuery.underlying,
            limit: "500",
          });
          if (derivativeQuery.strike && derivativeQuery.strikeMode === "exact") {
            optionParams.set("strike", derivativeQuery.strike);
          }
          if (derivativeQuery.expiry) optionParams.set("expiry", derivativeQuery.expiry);
          if (derivativeQuery.optionType) optionParams.set("type", derivativeQuery.optionType);

          requests.push((async () => {
            const payload = await fetchCatalogPayload(
              FEED_OPTION_SEARCH_ENDPOINTS[feed] + "?" + optionParams.toString(),
              "F&O search",
            );
            return {
              kind: "options" as const,
              items: extractSearchItems(payload)
                .map((item) => normalizeInstrument(item, feed))
                .filter((item): item is Instrument => item !== null),
            };
          })());
        }

        const settled = await Promise.allSettled(requests);
        // A newer keystroke, feed switch, or component cleanup can cancel both
        // requests. Cancellation is not a catalogue failure and must never be
        // shown as "The operation was aborted" in the search dropdown.
        if (controller.signal.aborted) return;

        const failures: string[] = [];
        for (const result of settled) {
          if (result.status === "fulfilled") {
            instruments.push(...result.value.items);
          } else {
            failures.push(result.reason instanceof Error ? result.reason.message : "Catalogue search failed.");
          }
        }

        if (instruments.length === 0 && failures.length > 0) {
          throw new Error(failures.join(" · "));
        }
        if (searchCategory === "F&O" && instruments.length === 0 && failures.length === 0) {
          throw new Error("No matching option contracts were found.");
        }

        // Keep partial catalogue results usable; only surface a hard error when
        // every requested catalogue failed. Details are written to browser console
        // and server route logs, not injected into the trading UI.
        if (failures.length > 0) {
          console.warn("[AlgoHome search] Partial catalogue response", { feed, query, failures });
        }

        const unique = new Map<string, Instrument>();

        const compactKey = (value: unknown) =>
          String(value ?? "").toUpperCase().replace(/^(NSE|BSE|NFO|BFO)[:_]/, "").replace(/[^A-Z0-9]/g, "");
        const canonicalIndexFor = (item: Instrument) =>
          !item.optionType ? canonicalIndexIdentity([
            item.displayName, item.symbol, item.tradingSymbol,
          ]) : null;

        // Collapse duplicate provider rows by user-facing instrument identity,
        // not by token. Preserve the selected provider token on the retained row.
        for (const item of instruments) {
          const exchangeKey = String(item.exchange ?? "").trim().toUpperCase();
          const category = instrumentSearchCategory(item);
          const canonicalIndex = category === "INDICES" ? canonicalIndexFor(item) : null;
          const key = item.optionType
            ? `${feed}|${exchangeKey}|OPT|${compactKey(item.underlying)}|${compactKey(item.expiry)}|${Number(item.strike)}|${String(item.optionType).toUpperCase()}`
            : canonicalIndex
              ? `${feed}|${exchangeKey}|INDEX|${canonicalIndex.root}`
              : `${feed}|${exchangeKey}|${category}|${compactKey(item.tradingSymbol || item.symbol || item.underlyingSymbol)}`;
          if (!unique.has(key)) unique.set(key, item);
        }

        const contractSearch = Boolean(
          hasSpecificContract || searchCategory === "F&O",
        );

        const normalizedQuery = query.toUpperCase();
        const canonicalQueryIndex = canonicalIndexIdentity([query]);
        const desiredStrike = derivativeQuery.strike
          ? Number(derivativeQuery.strike)
          : null;
        const desiredType = derivativeQuery.optionType;

        const expiryTimestamp = (item: Instrument): number => {
          const value = String(item.expiry ?? "").trim().toUpperCase();
          if (!value) return Number.MAX_SAFE_INTEGER;

          let match = value.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);

          if (match) {
            return Date.UTC(
              Number(match[1]),
              Number(match[2]) - 1,
              Number(match[3]),
            );
          }

          match = value.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})/);

          if (match) {
            return Date.UTC(
              Number(match[3]),
              Number(match[2]) - 1,
              Number(match[1]),
            );
          }

          match = value.match(
            /^(\d{1,2})\s*[- ]?\s*(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)\s*[- ]?\s*(\d{2,4})/
          );

          if (match) {
            const year = Number(match[3]);
            const normalizedYear = year < 100 ? 2000 + year : year;
            const month = [
              "JAN", "FEB", "MAR", "APR", "MAY", "JUN",
              "JUL", "AUG", "SEP", "OCT", "NOV", "DEC",
            ].indexOf(match[2]);

            if (month >= 0) {
              return Date.UTC(normalizedYear, month, Number(match[1]));
            }
          }

          const parsed = Date.parse(value);
          return Number.isFinite(parsed)
            ? parsed
            : Number.MAX_SAFE_INTEGER;
        };

        // Build the filtered result set before applying explicit-contract refinement.
        let results = [...unique.values()].filter((item) =>
          searchCategory === "ALL" ||
          instrumentSearchCategory(item) === searchCategory
        );

        if (hasSpecificContract) results = filterOptionResults([...unique.values()], derivativeQuery);

        // The broker option catalogues can include expired contracts before
        // current ones. Keep options with a verified, non-expired expiry only;
        // the comparator below then puts the nearest available expiry first.
        const indiaDateParts = new Intl.DateTimeFormat("en-CA", {
          timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit",
        }).formatToParts(new Date());
        const indiaToday = `${indiaDateParts.find((part) => part.type === "year")?.value}-${indiaDateParts.find((part) => part.type === "month")?.value}-${indiaDateParts.find((part) => part.type === "day")?.value}`;
        const upcomingExpiryFloor = Date.parse(`${indiaToday}T00:00:00Z`);
        results = results.filter((item) => {
          if (!/^(CE|PE)$/i.test(String(item.optionType ?? ""))) return true;
          const expiry = expiryTimestamp(item);
          return expiry >= upcomingExpiryFloor && expiry < Number.MAX_SAFE_INTEGER;
        });

        const strikeDistance = (item: Instrument) => {
          const value = Number(item.strike);
          if (!Number.isFinite(value)) return Number.MAX_SAFE_INTEGER;
          if (desiredStrike === null) return value;
          return Math.abs(value - desiredStrike);
        };

        const optionSideRank = (item: Instrument) => {
          const side = String(item.optionType ?? "").toUpperCase();
          if (!desiredType || side === desiredType) return 0;
          if (side === "CE" || side === "PE") return 1;
          return 2;
        };

        // IndStocks master dates may be displayed as MM/DD/YYYY.
        // Parse explicitly so November contracts cannot outrank October contracts.
        const ajIndstocksExpiryTimestamp = (item: Instrument): number => {
          const rawValue = String(item.expiry ?? "").trim().toUpperCase();

          if (rawValue) {
            // ISO: YYYY-MM-DD or YYYY-MM-DDTHH:mm:ss
            let match = rawValue.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
            if (match) {
              const y = Number(match[1]);
              const m = Number(match[2]);
              const d = Number(match[3]);
              if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
                return Date.UTC(y, m - 1, d);
              }
            }

            // Slash-separated IndStocks dates: MM/DD/YYYY is preferred.
            // If the first component exceeds 12, treat it as DD/MM/YYYY.
            match = rawValue.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
            if (match) {
              const first = Number(match[1]);
              const second = Number(match[2]);
              const year = Number(match[3]);

              let month;
              let day;

              if (first > 12 && second <= 12) {
                day = first;
                month = second;
              } else {
                month = first;
                day = second;
              }

              if (
                month >= 1 && month <= 12 &&
                day >= 1 && day <= 31
              ) {
                return Date.UTC(year, month - 1, day);
              }
            }

            // Textual dates such as 15-OCT-2026 or 15OCT2026.
            match = rawValue.match(
              /^(\d{1,2})\s*[- ]?\s*(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)\s*[- ]?\s*(\d{2,4})/
            );
            if (match) {
              const months = [
                "JAN", "FEB", "MAR", "APR", "MAY", "JUN",
                "JUL", "AUG", "SEP", "OCT", "NOV", "DEC",
              ];
              let year = Number(match[3]);
              if (year < 100) year += 2000;
              const month = months.indexOf(match[2]);
              if (month >= 0) {
                return Date.UTC(year, month, Number(match[1]));
              }
            }

            // Unix timestamps, if a broker adapter supplies one.
            if (/^\d{10,13}$/.test(rawValue)) {
              const number = Number(rawValue);
              return rawValue.length >= 13 ? number : number * 1000;
            }

            const parsed = Date.parse(rawValue);
            if (Number.isFinite(parsed)) return parsed;
          }

          // Fallback to a canonical label such as "SENSEX 15 OCT 74100 CE".
          const label = instrumentLabel(item).toUpperCase();
          const match = label.match(
            /\b(\d{1,2})\s*(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)\b/
          );

          if (match) {
            const months = [
              "JAN", "FEB", "MAR", "APR", "MAY", "JUN",
              "JUL", "AUG", "SEP", "OCT", "NOV", "DEC",
            ];
            const month = months.indexOf(match[2]);
            if (month >= 0) {
              return Date.UTC(new Date().getFullYear(), month, Number(match[1]));
            }
          }

          return Number.MAX_SAFE_INTEGER;
        };
        results.sort((a, b) => {
          // This override is deliberately limited to IndStocks option results.
          if (
            feed === "indstocks" &&
            (searchCategory === "F&O" || Boolean(derivativeQuery?.strike || derivativeQuery?.optionType)) &&
            instrumentSearchCategory(a) === "F&O" &&
            instrumentSearchCategory(b) === "F&O"
          ) {
            const expiryA = ajIndstocksExpiryTimestamp(a);
            const expiryB = ajIndstocksExpiryTimestamp(b);

            // For MCX, keep live/upcoming expiries ahead of expired contracts,
            // then order chronologically. Other IndStocks segments retain their
            // existing nearest-expiry ordering.
            const isMcxPair =
              String(a.exchange ?? "").toUpperCase() === "MCX" &&
              String(b.exchange ?? "").toUpperCase() === "MCX";
            if (isMcxPair) {
              const now = new Date();
              const todayUtc = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
              const futureA = expiryA >= todayUtc;
              const futureB = expiryB >= todayUtc;
              if (futureA !== futureB) return futureA ? -1 : 1;
            }

            // 1) Nearest expiry first.
            if (expiryA !== expiryB) return expiryA - expiryB;

            const desiredStrike = derivativeQuery?.strike != null &&
              Number.isFinite(Number(derivativeQuery.strike))
              ? Number(derivativeQuery.strike)
              : null;

            const strikeA = Number(a.strike);
            const strikeB = Number(b.strike);

            const distanceA = Number.isFinite(strikeA)
              ? (desiredStrike === null ? 0 : Math.abs(strikeA - desiredStrike))
              : Number.MAX_SAFE_INTEGER;

            const distanceB = Number.isFinite(strikeB)
              ? (desiredStrike === null ? 0 : Math.abs(strikeB - desiredStrike))
              : Number.MAX_SAFE_INTEGER;

            // 2) Exact/nearest strike first within the same expiry.
            if (distanceA !== distanceB) return distanceA - distanceB;

            // Keep lower and higher nearby strikes in stable ascending order.
            if (
              Number.isFinite(strikeA) &&
              Number.isFinite(strikeB) &&
              strikeA !== strikeB
            ) {
              return strikeA - strikeB;
            }

            // For the same strike, prefer the requested side but keep CE/PE together.
            const desiredType = String(derivativeQuery?.optionType ?? "").toUpperCase();
            const sideRank = (item: Instrument) => {
              const side = String(item.optionType ?? "").toUpperCase();
              if (!desiredType || side === desiredType) return 0;
              if (side === "CE" || side === "PE") return 1;
              return 2;
            };

            const sideDiff = sideRank(a) - sideRank(b);
            if (sideDiff !== 0) return sideDiff;
          }

          const kindA = instrumentSearchCategory(a);
          const kindB = instrumentSearchCategory(b);

          const categoryRank = (kind: string) => {
            if (contractSearch && kind === "F&O") return 0;
            if (kind === "INDICES") return 0;
            if (derivativeQuery.knownDerivativeUnderlying && kind === "F&O") return 1;
            if (kind === "STOCKS") return 1;
            if (kind === "F&O") return 2;
            return 3;
          };

          const categoryDiff = categoryRank(kindA) - categoryRank(kindB);
          if (categoryDiff !== 0) return categoryDiff;

          // On a bare canonical index query ("NIFTY", "SENSEX"), prefer
          // that exact index over related indexes such as NIFTY 100 or NIFTY IT.
          if (canonicalQueryIndex) {
            const indexRank = (item: Instrument) =>
              canonicalIndexFor(item)?.root === canonicalQueryIndex.root ? 0 : 1;
            const indexDiff = indexRank(a) - indexRank(b);
            if (indexDiff !== 0) return indexDiff;
          }

          if (contractSearch && kindA === "F&O" && kindB === "F&O") {
            // First show the nearest expiry, then the closest strike.
            const expiryDiff = expiryTimestamp(a) - expiryTimestamp(b);
            if (expiryDiff !== 0) return expiryDiff;

            const distanceDiff = strikeDistance(a) - strikeDistance(b);
            if (distanceDiff !== 0) return distanceDiff;

            const strikeA = Number(a.strike);
            const strikeB = Number(b.strike);

            // At equal distance, lower and higher strikes are grouped
            // consistently, with CE/PE together for the same strike.
            if (
              Number.isFinite(strikeA) &&
              Number.isFinite(strikeB) &&
              strikeA !== strikeB
            ) {
              return strikeA - strikeB;
            }

            const sideDiff = optionSideRank(a) - optionSideRank(b);
            if (sideDiff !== 0) return sideDiff;
          }

          const textRank = (item: Instrument) => {
            const clean = (value: unknown) =>
              String(value ?? "").toUpperCase().replace(/^(NSE|BSE|NFO|BFO)[:_]/, "").replace(/[-_](EQ|BE|BZ|SM|ST)$/i, "").trim();
            const root = clean(item.underlyingSymbol || item.underlying || item.symbol);
            const ticker = clean(item.tradingSymbol || item.symbol);
            const company = String(item.displayName ?? "").toUpperCase().replace(/[^A-Z0-9 ]/g, " ").replace(/\s+/g, " ").trim();
            const q = normalizedQuery.replace(/[^A-Z0-9]/g, "");

            // Exact underlying/ticker wins over any company-name substring.
            if (root.replace(/[^A-Z0-9]/g, "") === q || ticker.replace(/[^A-Z0-9]/g, "") === q) return 0;
            if (root.replace(/[^A-Z0-9]/g, "").startsWith(q)) return 1;
            if (ticker.replace(/[^A-Z0-9]/g, "").startsWith(q)) return 2;
            if (company.replace(/[^A-Z0-9]/g, "").startsWith(q)) return 3;
            if (company.split(" ").some((part) => part.startsWith(q))) return 4;
            if (company.replace(/[^A-Z0-9]/g, "").includes(q)) return 5;
            return 6;
          };

          return textRank(a) - textRank(b) ||
            instrumentLabel(a).localeCompare(instrumentLabel(b));
        });

        setSearchResults(results.slice(0, 80));
      } catch (error) {
        // Ignore intentional cancellation from typing, broker changes or unmount.
        if (controller.signal.aborted || (error instanceof DOMException && error.name === "AbortError")) return;
        setSearchResults([]);
        setSearchError(error instanceof Error ? error.message : "Unable to search broker instruments.");
      } finally {
        if (!controller.signal.aborted) setSearching(false);
      }
    }, 280);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [searchText, feed, selectedInstrument, searchCategory]);

  const selectedSymbol = String(searchText ?? "").trim().toUpperCase();

  const buildTradeSetupDiscovery = async (
    analysis: MarketAnalysisPayload,
    request: NonNullable<typeof tradeSetupDiscoveryTargetRef.current>,
  ): Promise<TradeSetupDiscovery> => {
    const instrument = request.instrument;
    const selectedIsOption = Boolean(instrument?.optionType && /^(CE|PE)$/i.test(String(instrument.optionType)));
    const index = instrument ? canonicalIndexIdentity([
      instrument.underlying, instrument.displayName, instrument.symbol, instrument.tradingSymbol,
    ].filter(Boolean)) : null;
    const rawRoot = instrument
      ? selectedIsOption
        ? instrument.underlying
        : instrument.underlying || instrument.tradingSymbol || instrument.symbol
      : "";
    const normalizedRoot = index?.root || brokerUnderlyingRoot(rawRoot);
    const specs = instrument
      ? [{
        root: normalizedRoot,
        displayName: index?.displayName || (selectedIsOption ? normalizedRoot : instrumentLabel(instrument)),
        isIndex: Boolean(index),
        spotInstrument: selectedIsOption ? null : instrument,
        chartInstrument: instrument,
      }]
      : [
        { root: "NIFTY", displayName: "NIFTY 50", isIndex: true, spotInstrument: null, chartInstrument: null },
        { root: "SENSEX", displayName: "SENSEX", isIndex: true, spotInstrument: null, chartInstrument: null },
      ];

    const controller = tradeSetupDiscoveryAbortRef.current ?? new AbortController();
    tradeSetupDiscoveryAbortRef.current = controller;
    const loadContracts = async (root: string, spot: number | null): Promise<Instrument[]> => {
      const params = new URLSearchParams({ underlying: root, limit: "500" });
      if (spot !== null && Number.isFinite(spot) && spot > 0) params.set("spot", String(spot));
      const response = await fetch(`${FEED_OPTION_SEARCH_ENDPOINTS[request.feed]}?${params.toString()}`, {
        credentials: "include", cache: "no-store", headers: { Accept: "application/json" }, signal: controller.signal,
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok || payload?.success === false) return [];
      return extractSearchItems(payload)
        .map((item) => normalizeInstrument(item, request.feed))
        .filter((item): item is Instrument => Boolean(item && /^(CE|PE)$/i.test(String(item.optionType ?? "")) && item.expiry && Number(item.strike) > 0));
    };

    const quotesForRoot: Record<string, string> = {
      NIFTY: "nifty", SENSEX: "sensex", BANKNIFTY: "banknifty", BANKEX: "bankex",
    };
    const candidates = await Promise.all(specs.map(async (spec): Promise<TradeSetupCandidate> => {
      let spotPrice: number | null = null;
      let spotAsOf: string | null = null;
      let spotAgeMinutes: number | null = null;
      let changePercent: number | null = null;
      const quote = spec.isIndex ? analysis.quotes?.[quotesForRoot[spec.root]] : undefined;
      if (quote?.available && Number(quote.price) > 0) {
        spotPrice = Number(quote.price);
        spotAsOf = quote.asOf;
        spotAgeMinutes = typeof quote.ageMinutes === "number" && Number.isFinite(quote.ageMinutes) ? quote.ageMinutes : null;
        if (spotAgeMinutes === null && spotAsOf) {
          const quoteTime = Date.parse(spotAsOf);
          if (Number.isFinite(quoteTime)) spotAgeMinutes = Math.max(0, (Date.now() - quoteTime) / 60_000);
        }
        changePercent = typeof quote.changePercent === "number" && Number.isFinite(quote.changePercent) ? quote.changePercent : null;
      } else if (!spec.isIndex && spec.spotInstrument && !selectedIsOption && !request.chart.isOptionChart) {
        const compact = (value: unknown) => String(value ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
        const chartSymbol = compact(request.chart.chartSymbol);
        const matchesChart = [spec.spotInstrument.symbol, spec.spotInstrument.tradingSymbol, spec.spotInstrument.displayName]
          .some((value) => {
            const target = compact(value);
            return Boolean(target && chartSymbol && (target === chartSymbol || chartSymbol.endsWith(target) || target.endsWith(chartSymbol)));
          });
        const timestamp = request.chart.chartSpotTimestamp;
        if (matchesChart && Number(request.chart.chartSpotPrice) > 0 && Number.isFinite(Number(timestamp))) {
          spotPrice = Number(request.chart.chartSpotPrice);
          spotAsOf = new Date(Number(timestamp)).toISOString();
          spotAgeMinutes = Math.max(0, (Date.now() - Number(timestamp)) / 60_000);
        }
      }
      const spotFresh = analysis.analysisMode !== "PRE_MARKET" && analysis.analysisMode !== "POST_MARKET" &&
        spotPrice !== null && spotAgeMinutes !== null && spotAgeMinutes >= 0 && spotAgeMinutes <= 15;
      let contracts: Instrument[] = [];
      try {
        contracts = await loadContracts(spec.root, spotPrice);
      } catch (error) {
        if (controller.signal.aborted) throw error;
      }
      const ranked = rankBrokerOptionContracts(contracts, spotFresh ? spotPrice : null, request.feed, spec.root);
      return {
        ...spec,
        spotPrice,
        spotAsOf,
        spotAgeMinutes,
        spotFresh,
        changePercent,
        expiry: ranked.expiry || (selectedIsOption ? instrument?.expiry ? String(instrument.expiry) : null : null),
        contracts: ranked.ranks,
      };
    }));

    const sentiment = analysis.sentiment;
    const rankedCandidates = [...candidates].sort((a, b) => {
      const aReadiness = Number(a.spotFresh) + Number(Boolean(a.expiry));
      const bReadiness = Number(b.spotFresh) + Number(Boolean(b.expiry));
      if (aReadiness !== bReadiness) return bReadiness - aReadiness;
      if (sentiment === "POSITIVE" || sentiment === "NEGATIVE") {
        const direction = sentiment === "POSITIVE" ? 1 : -1;
        const aMove = a.changePercent === null ? Number.NEGATIVE_INFINITY : a.changePercent * direction;
        const bMove = b.changePercent === null ? Number.NEGATIVE_INFINITY : b.changePercent * direction;
        if (aMove !== bMove) return bMove - aMove;
      }
      const aAge = a.spotAgeMinutes ?? Number.POSITIVE_INFINITY;
      const bAge = b.spotAgeMinutes ?? Number.POSITIVE_INFINITY;
      if (aAge !== bAge) return aAge - bAge;
      const aExpiry = a.expiry ? expiryTimestamp(a.expiry, request.feed) : Number.MAX_SAFE_INTEGER;
      const bExpiry = b.expiry ? expiryTimestamp(b.expiry, request.feed) : Number.MAX_SAFE_INTEGER;
      if (aExpiry !== bExpiry) return aExpiry - bExpiry;
      if (a.root === "NIFTY") return -1;
      if (b.root === "NIFTY") return 1;
      return 0;
    });
    const recommendedRoot = rankedCandidates[0]?.root ?? specs[0]?.root ?? "NIFTY";
    return {
      sentiment,
      reason: analysis.reason,
      provider: analysis.provider,
      analysisMode: analysis.analysisMode || "LIVE",
      candidates: rankedCandidates,
      recommendedRoot,
    };
  };

  useEffect(() => {
    if (!tradeSetupDiscoveryPendingRef.current || !marketAnalysisResult) return;
    tradeSetupDiscoveryPendingRef.current = false;
    const request = tradeSetupDiscoveryTargetRef.current;
    if (!request) {
      setTradeSetupDiscoveryBusy(false);
      setTradeSetupDiscoveryError("The selected broker or chart instrument changed. Start discovery again.");
      return;
    }
    void buildTradeSetupDiscovery(marketAnalysisResult, request).then((discovery) => {
      setTradeSetupDiscovery(discovery);
      const recommended = discovery.candidates.find((candidate) => candidate.root === discovery.recommendedRoot);
      setTradeSetupSelectedRoot(discovery.recommendedRoot);
      setTradeSetupInstrumentType(recommended?.isIndex || Boolean(request.instrument?.optionType) ? "OPTION" : "EQUITY");
      setTradeSetupOptionSide(request.instrument?.optionType && /^(CE|PE)$/i.test(String(request.instrument.optionType))
        ? String(request.instrument.optionType).toUpperCase() as OptionSide
        : discovery.sentiment === "POSITIVE" ? "CE" : discovery.sentiment === "NEGATIVE" ? "PE" : null);
      setTradeSetupMoneyness("ITM");
      setTradeSetupForm(readTradeSetupForm());
      setTradeSetupDiscoveryError("");
      setGenerateSetupError("");
      setShowTradeSetupForm(true);
    }).catch((error) => {
      if (tradeSetupDiscoveryAbortRef.current?.signal.aborted) return;
      setTradeSetupDiscoveryError(error instanceof Error ? error.message : "Could not load the selected broker's option contracts.");
    }).finally(() => {
      setTradeSetupDiscoveryBusy(false);
    });
  }, [marketAnalysisResult]);

  useEffect(() => {
    if (!tradeSetupDiscoveryPendingRef.current || !marketAnalysisError) return;
    tradeSetupDiscoveryPendingRef.current = false;
    setTradeSetupDiscoveryBusy(false);
    setTradeSetupDiscoveryError(marketAnalysisError);
  }, [marketAnalysisError]);

  const buildIndicatorSetupSignal = (source: TradeSetupSource): Record<string, unknown> | null => {
    if (source === "AI_SKILLS" || !selectedInstrument) return null;
    const isOption = Boolean(selectedInstrument.optionType && /^(CE|PE)$/i.test(String(selectedInstrument.optionType)));
    const exchange = executionExchange(selectedInstrument.exchange, isOption, selectedInstrument.underlying);
    const instrumentId = String(selectedInstrument.instrumentId || selectedInstrument.tokenIdentifier || selectedInstrument.securityId || selectedInstrument.fyToken || selectedInstrument.token || "").trim();
    const symbol = String(selectedInstrument.symbol || selectedInstrument.tradingSymbol || selectedSymbol).trim().toUpperCase();
    if (!symbol || !exchange) return null;

    const freshTime = (value: unknown): number | null => {
      if (typeof value === "string" && !/^\d+(\.\d+)?$/.test(value.trim())) {
        const parsed = Date.parse(value);
        return Number.isFinite(parsed) ? parsed : null;
      }
      const numeric = Number(value);
      if (!Number.isFinite(numeric) || numeric <= 0) return null;
      return numeric > 1e12 ? numeric : numeric * 1000;
    };
    const isFresh = (time: number | null) => time !== null && Date.now() - time >= -30_000 && Date.now() - time <= 120_000;
    const common = {
      symbol,
      exchange,
      underlying: selectedInstrument.underlying,
      expiry: selectedInstrument.expiry,
      strike: Number(selectedInstrument.strike),
      optionType: String(selectedInstrument.optionType || "").toUpperCase(),
      instrumentId: instrumentId || undefined,
      lotSize: Number.isFinite(Number(selectedInstrument.lotSize)) ? Number(selectedInstrument.lotSize) : undefined,
      tickSize: Number.isFinite(Number(selectedInstrument.tickSize)) ? Number(selectedInstrument.tickSize) : undefined,
    };

    if (source === "AJ_INDICATOR") {
      const snapshot = indicatorSnapshots.ajIndicator as Record<string, unknown> | null;
      const panel = (snapshot?.runtimePanel ?? snapshot?.decision ?? snapshot) as Record<string, unknown> | null;
      const timestamp = indicatorSnapshots.signalTimestamp;
      const state = String(panel?.engineState ?? "").toUpperCase();
      const entry = Number(panel?.entryPrice);
      const stopLoss = Number(panel?.stopLoss);
      const target = Number(panel?.tp1);
      if (!panel || !["CONFIRMED", "EXECUTED", "MANAGE"].includes(state) || String(panel.direction ?? "").toUpperCase() !== "LONG" || !isFresh(timestamp) ||
        ![entry, stopLoss, target].every((value) => Number.isFinite(value) && value > 0) ||
        !(stopLoss < entry && entry < target) || (isOption && !instrumentId)) return null;
      return {
        ...common,
        indicator: "AJIndicator",
        direction: "BUY",
        timestamp: new Date(timestamp as number).toISOString(),
        entry,
        stopLoss,
        target,
        signalId: `AJIndicator:${feed}:${instrumentId || symbol}:${timestamp}`,
      };
    }

    const result = indicatorSnapshots.ajSpotSniper as Record<string, unknown> | null;
    const sniper = (result?.sniper ?? result) as Record<string, unknown> | null;
    const trades = Array.isArray(sniper?.trades) ? sniper.trades as Array<Record<string, unknown>> : [];
    const openTrade = trades.find((trade) => trade.exit == null && isFresh(freshTime(trade.time)));
    if (!openTrade || !isOption || !instrumentId) return null;
    const timestamp = freshTime(openTrade.time);
    const entry = Number(openTrade.entry);
    const stopLoss = Number(openTrade.sl0);
    const target = Number(openTrade.t1);
    if (timestamp === null || ![entry, stopLoss, target].every((value) => Number.isFinite(value) && value > 0) || !(stopLoss < entry && entry < target)) return null;
    return {
      ...common,
      indicator: "AJSpotSniper",
      direction: "BUY",
      timestamp: new Date(timestamp).toISOString(),
      entry,
      stopLoss,
      target,
      signalId: `AJSpotSniper:${feed}:${instrumentId}:${timestamp}`,
    };
  };

  const selectedTradeSetupCandidate = tradeSetupDiscovery?.candidates.find((candidate) => candidate.root === tradeSetupSelectedRoot)
    ?? tradeSetupDiscovery?.candidates.find((candidate) => candidate.root === tradeSetupDiscovery.recommendedRoot)
    ?? null;
  const selectedProposalInstrument = selectedTradeSetupCandidate
    ? tradeSetupInstrumentType === "OPTION"
      ? (tradeSetupOptionSide ? selectedTradeSetupCandidate.contracts[tradeSetupOptionSide][tradeSetupMoneyness] : null)
      ?? (selectedTradeSetupCandidate.chartInstrument?.optionType ? selectedTradeSetupCandidate.chartInstrument : null)
      : selectedTradeSetupCandidate.spotInstrument
    : null;
  const selectedChartMatchesProposal = (() => {
    if (!selectedInstrument || !selectedProposalInstrument) return false;
    const clean = (value: unknown) => String(value ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
    const chartIsOption = Boolean(selectedInstrument.optionType && /^(CE|PE)$/i.test(String(selectedInstrument.optionType)));
    const proposalIsOption = Boolean(selectedProposalInstrument.optionType && /^(CE|PE)$/i.test(String(selectedProposalInstrument.optionType)));
    if (chartIsOption || proposalIsOption) {
      return chartIsOption && proposalIsOption &&
        clean(selectedInstrument.underlying) === clean(selectedProposalInstrument.underlying) &&
        clean(selectedInstrument.expiry) === clean(selectedProposalInstrument.expiry) &&
        Number(selectedInstrument.strike) === Number(selectedProposalInstrument.strike) &&
        clean(selectedInstrument.optionType) === clean(selectedProposalInstrument.optionType) &&
        clean(selectedInstrument.instrumentId || selectedInstrument.tokenIdentifier || selectedInstrument.securityId) ===
        clean(selectedProposalInstrument.instrumentId || selectedProposalInstrument.tokenIdentifier || selectedProposalInstrument.securityId);
    }
    return clean(selectedInstrument.symbol || selectedInstrument.tradingSymbol) ===
      clean(selectedProposalInstrument.symbol || selectedProposalInstrument.tradingSymbol) &&
      clean(selectedInstrument.exchange) === clean(selectedProposalInstrument.exchange);
  })();
  const indicatorSetupSignal = selectedChartMatchesProposal ? buildIndicatorSetupSignal(tradeSetupForm.source) : null;
  const indicatorSetupStatus = indicatorSetupSignal
    ? `Fresh ${String(indicatorSetupSignal.indicator)} BUY · Entry ${money(Number(indicatorSetupSignal.entry))} · SL ${money(Number(indicatorSetupSignal.stopLoss))} · Target ${money(Number(indicatorSetupSignal.target))}.`
    : !selectedChartMatchesProposal
      ? "To use indicator entry, stop-loss and target values, select that exact broker contract on the chart. An index signal cannot supply option-premium levels."
      : tradeSetupForm.source === "AJ_INDICATOR"
        ? "AJIndicator needs a fresh confirmed LONG/BUY setup with entry, stop-loss and target values."
        : "AJSpotSniper needs a fresh open option BUY trade with premium entry, stop-loss and target values.";

  // All risk and source inputs are collected in one form before this request.
  const handleGenerateTradeSetup = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (generateSetupBusy || !selectedTradeSetupCandidate) return;
    const submitter = (event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
    const submitAction = submitter?.value === "direct" ? "direct" : "queue";
    const executionMode = paperTradingEnabled ? "paper" : quickTradeEnabled ? "quick" : "";
    if (submitAction === "direct") {
      if (!executionMode) {
        setGenerateSetupError("Turn on Paper Trade or Quick Trade for this broker before placing an order. You can still save a proposal to the queue.");
        return;
      }
      const modeLabel = executionMode === "quick" ? "Quick Trade live" : "Paper Trade simulation";
      if (!window.confirm(`Place this ${selectedProposalInstrument ? instrumentLabel(selectedProposalInstrument) : "trade"} order using ${modeLabel}? The server will verify the trade mode, fresh broker quote, risk limits and market session before sending it.`)) return;
    }
    setGenerateSetupBusy(true);
    setGenerateSetupError("");
    setGenerateSetupResult(null);

    try {
      if (!selectedProposalInstrument) throw new Error("Choose a verified contract and trade direction before generating the proposal.");
      const explicitChartOption = Boolean(selectedTradeSetupCandidate.chartInstrument?.optionType && selectedChartMatchesProposal);
      if (tradeSetupInstrumentType === "OPTION" && (!tradeSetupOptionSide || (!selectedTradeSetupCandidate.spotFresh && !explicitChartOption))) {
        throw new Error("A fresh underlying quote and CE/PE direction are required to validate option moneyness. An exact option already selected on the chart can be submitted as selected.");
      }
      const setupSymbol = tradeSetupInstrumentType === "OPTION"
        ? selectedTradeSetupCandidate.displayName
        : String(selectedProposalInstrument.symbol || selectedProposalInstrument.tradingSymbol || selectedTradeSetupCandidate.displayName).trim().toUpperCase();
      const selectedExchange = executionExchange(selectedProposalInstrument.exchange, tradeSetupInstrumentType === "OPTION", selectedProposalInstrument.underlying) || (selectedTradeSetupCandidate.isIndex ? "NFO" : "NSE");
      const instrumentType = tradeSetupInstrumentType;
      const userConfig: Record<string, unknown> = {};
      const riskFields = ["budget", "max_loss_per_trade_inr", "cash_buffer_pct", "max_position_pct", "max_order_inr", "min_order_inr", "min_reward_risk"] as const;
      for (const key of riskFields) {
        const value = Number(tradeSetupForm[key]);
        if (!Number.isFinite(value) || value <= 0) throw new Error("Enter a positive value for every required risk limit.");
        userConfig[key] = value;
      }
      if (Number(userConfig.cash_buffer_pct) >= 100 || Number(userConfig.max_position_pct) > 100 ||
        Number(userConfig.min_order_inr) > Number(userConfig.max_order_inr) ||
        Number(userConfig.max_loss_per_trade_inr) > Number(userConfig.budget)) {
        throw new Error("Risk configuration is inconsistent. Check buffer, position size, order limits and maximum loss.");
      }
      if (instrumentType === "OPTION") {
        const optionStop = Number(tradeSetupForm.option_stop_loss_pct);
        if (!Number.isFinite(optionStop) || optionStop <= 0 || optionStop >= 100) throw new Error("Enter an option premium stop-loss above 0% and below 100%.");
        userConfig.option_stop_loss_pct = optionStop;
        userConfig.allow_options = true;
      } else {
        userConfig.allow_options = false;
      }
      userConfig.product = tradeSetupForm.product;
      if (tradeSetupForm.source !== "AI_SKILLS" && !indicatorSetupSignal) {
        throw new Error("The selected indicator does not have a fresh, complete BUY signal for this instrument.");
      }
      window.localStorage.setItem("aj.tradeSetupRisk.v1", JSON.stringify(userConfig));
      setTradeRiskConfig(userConfig);
      const response = await fetch("/api/trader/generate-setup", {
        method: "POST",
        credentials: "include",
        cache: "no-store",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({
          broker: feed,
          accountKey: "primary",
          source: tradeSetupForm.source === "AI_SKILLS" ? "AI_SKILLS" : "AJ_INDICATOR",
          marketDataProvider: feed,
          instrumentType,
          selectedSymbol: setupSymbol,
          exchange: selectedExchange,
          instrument: selectedProposalInstrument,
          userConfig,
          // Generation stores a proposal first. The direct path immediately
          // follows with approval, which fetches a fresh quote before execution.
          queueDraft: true,
          marketAnalysisResult: marketAnalysisResult || undefined,
          ...(indicatorSetupSignal ? { indicatorSignal: indicatorSetupSignal } : {}),
        }),
      });

      const payload = await response.json().catch(() => null);
      if (!response.ok || !payload?.success) {
        throw new Error(payload?.error || payload?.message || "Failed to generate trade setup.");
      }
      let finalResult = payload as TradeSetupResult;
      if (payload.status !== "PENDING_APPROVAL" || !payload.setupId) {
        if (submitAction === "direct") throw new Error("This setup is waiting for more valid market data, so no order was placed.");
        setGenerateSetupResult(finalResult);
        setShowTradeSetupForm(false);
        return;
      }

      if (submitAction === "direct") {
        const actionOptions = {
          method: "POST",
          credentials: "include" as const,
          cache: "no-store" as const,
          headers: { "Content-Type": "application/json", Accept: "application/json" },
        };
        const approvalResponse = await fetch(`/api/execution/proposals/${encodeURIComponent(payload.setupId)}/approve`, {
          ...actionOptions,
          body: JSON.stringify({ broker: feed, accountKey: "primary", confirmApproval: true }),
        });
        const approval = await approvalResponse.json().catch(() => null);
        if (!approvalResponse.ok || approval?.success !== true) {
          await refreshProposalQueue().catch(() => undefined);
          throw new Error(approval?.message || approval?.error || "Proposal was created, but its final checks did not pass; it remains in the queue for review.");
        }
        const executionResponse = await fetch(`/api/execution/proposals/${encodeURIComponent(payload.setupId)}/execute`, {
          ...actionOptions,
          body: JSON.stringify({ broker: feed, accountKey: "primary", confirmExecution: true, mode: executionMode }),
        });
        const execution = await executionResponse.json().catch(() => null);
        if (!executionResponse.ok || execution?.success !== true) {
          await refreshProposalQueue().catch(() => undefined);
          throw new Error(execution?.message || execution?.error || "The order was not confirmed. Check the proposal status before trying again.");
        }
        const submittedOrder = execution?.result?.order as Record<string, unknown> | undefined;
        const orderStatus = String(submittedOrder?.status ?? "ACCEPTED").toUpperCase();
        const filledQuantity = Number(submittedOrder?.filledQuantity ?? 0);
        const orderQuantity = Number(submittedOrder?.quantity ?? 0);
        setProposalQueueMessage(executionMode === "paper"
          ? orderStatus === "FILLED"
            ? `Paper order FILLED · ${filledQuantity}/${orderQuantity} units. Check Positions & Orders for details.`
            : `Paper order accepted · ${orderStatus}, filled ${filledQuantity}/${orderQuantity}. It will remain open until a fresh price makes it executable. Check Positions & Orders.`
          : `Quick Trade order submitted · ${orderStatus}. Check Positions & Orders for its broker status.`);
        finalResult = { ...finalResult, status: "EXECUTED", approval: { status: "EXECUTED", orderSubmitted: true } };
        if (executionMode === "paper") setExecutionRefreshVersion((value) => value + 1);
        else await refreshBrokerData().catch(() => undefined);
      } else if ((payload.tradeSetup as Record<string, unknown> | undefined)?.requiresFreshQuote === true) {
        setProposalQueueMessage("Proposal saved. The broker has no usable option quote right now; Review & approve will reprice and size it only after a fresh quote is available.");
      } else if (submitAction === "queue") {
        setProposalQueueMessage("Proposal saved to the review queue.");
      }
      setGenerateSetupResult(finalResult);
      await refreshProposalQueue().catch(() => undefined);
      setShowTradeSetupForm(false);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Trade setup generation failed.";
      setGenerateSetupError(message);
      setGenerateSetupResult(null);
    } finally {
      setGenerateSetupBusy(false);
    }
  };

  const handleFeed = (
    nextFeed: Feed,
  ) => {
    if (nextFeed === feed) return;
    tradeSetupDiscoveryAbortRef.current?.abort();
    tradeSetupDiscoveryAbortRef.current = null;
    tradeSetupDiscoveryPendingRef.current = false;
    setTradeSetupDiscoveryBusy(false);
    setTradeSetupDiscovery(null);
    setTradeSetupDiscoveryError("");
    setShowTradeSetupForm(false);
    setFeed(nextFeed);
    setExecutionSnapshot(null);
    setExecutionUiState({
      loading: true,
      error: "",
      errorCode: "",
      lastAttemptAt: null,
    });
    setSearchText("");
    setSearchCategory("ALL");
    setSearchResults([]);

    setGenerateSetupResult(null);
    setGenerateSetupError("");
    selectFeed(nextFeed);
  };

  const handleInstrumentSelect = (
    instrument: Instrument,
  ) => {
    searchAbortRef.current?.abort();
    setSearchResults([]);
    setSelectedInstrument(instrument);
    setSearchText(
      instrumentLabel(instrument),
    );
    setSearchResults([]);
  };

  const clearInstrument = () => {
    setSelectedInstrument(null);
    setSearchText("");
    setSearchResults([]);
  };

  const selectedLabel =
    selectedInstrument
      ? instrumentLabel(
        selectedInstrument,
      )
      : "No instrument selected";

  const ajIndicatorSnapshot = indicatorSnapshots.ajIndicator as { runtimePanel?: Record<string, unknown>; } | null;
  const ajSpotSniperSnapshot = indicatorSnapshots.ajSpotSniper as {
    runtimePanel?: Record<string, unknown>;
    spotDashboard?: { scope?: string; marketMood?: string; mentorAdvice?: string; bestCE?: string; bestPE?: string; timeframeRule?: string; spotPrice?: number; strikeStep?: number; expiry?: string | null; gate?: string; stats?: string; } | null;
  } | null;
  const ajPanel = ajIndicatorSnapshot?.runtimePanel ?? null;
  const sniperPanel = ajSpotSniperSnapshot?.runtimePanel ?? null;
  const homeMentorEntry = mentorEntries.find(entry => entry.chartId === "aj-algo-home-chart") ?? null;
  const newestMentorEntry = mentorEntries.reduce<typeof homeMentorEntry>((newest, entry) =>
    !newest || entry.updatedAt > newest.updatedAt ? entry : newest,
    homeMentorEntry,
  );
  const mentor = ajSpotSniperSnapshot?.spotDashboard ?? newestMentorEntry?.dashboard ?? null;
  const selectedUnderlying = String(selectedInstrument?.underlying || selectedInstrument?.symbol || selectedInstrument?.tradingSymbol || "NIFTY");
  const lotSize = optionLotSize(selectedUnderlying);
  const selectedIsOption = Boolean(selectedInstrument?.optionType && /^(CE|PE)$/i.test(selectedInstrument.optionType));
  const executionPreview = selectedIsOption ? sniperPanel : ajPanel;
  const lifecycleStates = new Set(["SCAN", "ARMED", "CONFIRMED", "EXECUTED", "MANAGE", "CLOSED"]);
  const rawLifecycle = String(ajPanel?.engineState ?? "SCAN").trim().toUpperCase().replaceAll(" ", "_");
  const lifecycleState = lifecycleStates.has(rawLifecycle) ? rawLifecycle : "SCAN";
  const entryConfirmed = ["CONFIRMED", "EXECUTED", "MANAGE", "CLOSED"].includes(lifecycleState);
  const mentorChoice = previewDirectionFrom(executionPreview?.direction) === "LONG"
    ? mentor?.bestCE
    : previewDirectionFrom(executionPreview?.direction) === "SHORT"
      ? mentor?.bestPE
      : null;
  const mentorStrike = typeof mentorChoice === "string" ? Number(mentorChoice.match(/[\d,]+(?:\.\d+)?/)?.[0]?.replaceAll(",", "")) : NaN;
  const previewStrike = selectedIsOption
    ? selectedInstrument?.strike ?? null
    : Number.isFinite(mentorStrike) ? mentorStrike : null;
  const mentorExpiry = mentor && "expiry" in mentor ? mentor.expiry : null;
  const previewExpirySource = selectedIsOption
    ? selectedInstrument?.expiry
    : mentorExpiry || brokerNextExpiry;
  const previewExpiry = formatExpiry(previewExpirySource, feed) || String(previewExpirySource || "—");
  const previewOptionType = selectedIsOption
    ? String(selectedInstrument?.optionType).toUpperCase()
    : previewDirectionFrom(executionPreview?.direction) === "LONG" ? "CE" : previewDirectionFrom(executionPreview?.direction) === "SHORT" ? "PE" : "—";
  const previewEntryStatus = entryConfirmed
    ? lifecycleState === "MANAGE" ? "MANAGED" : lifecycleState
    : "WAITING";
  const previewEntry = entryConfirmed ? ajPanel?.entryPrice : null;
  const previewStop = executionPreview?.stopLoss;
  const previewTargets = {
    tp1: executionPreview?.tp1,
    tp2: executionPreview?.tp2,
    tp3: executionPreview?.tp3,
    tp1Hit: executionPreview?.tp1Hit === true,
    tp2Hit: executionPreview?.tp2Hit === true,
    tp3Hit: executionPreview?.tp3Hit === true,
  };
  const optionQuantity = lotSize === null ? null : lotSize * quantityLots;
  useEffect(() => {
    let cancelled = false;
    queueMicrotask(() => {
      if (!cancelled) setQuantityLots(1);
    });
    return () => { cancelled = true; };
  }, [lotSize]);

  function previewDirectionFrom(value: unknown): "LONG" | "SHORT" | "NONE" {
    const direction = String(value ?? "").toUpperCase();
    return direction === "LONG" || direction === "BULLISH" ? "LONG" : direction === "SHORT" || direction === "BEARISH" ? "SHORT" : "NONE";
  }

  const rawDirection = String(executionPreview?.direction ?? "").toUpperCase();
  const previewDirection = previewDirectionFrom(rawDirection);
  const previewPrice = (value: unknown) => {
    const number = typeof value === "number" ? value : typeof value === "string" ? Number(value.replaceAll(",", "")) : NaN;
    return Number.isFinite(number) ? number.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : "—";
  };

  const indicatorControl = (
    key: keyof typeof algoIndicators,
    label: string,
    color: string,
    onSettings: () => void,
    shownAsActive = algoIndicators[key],
  ) => (
    <span className="aj-indicator" key={key}>
      <button
        type="button"
        aria-label={`Toggle ${label}`}
        aria-pressed={shownAsActive}
        onClick={() => setAlgoIndicators(current => ({ ...current, [key]: !current[key] }))}
        style={{ display: "inline-flex", alignItems: "center", gap: 6, padding: 0, border: 0, color: "inherit", background: "transparent", cursor: "pointer" }}
      >
        {shownAsActive ? <CheckCircle2 size={12} color={color} /> : <Circle size={12} color="#94a3b8" />}
        {label}
        <span style={{ color: shownAsActive ? color : "#94a3b8", fontSize: 9 }}>{shownAsActive ? "ON" : "OFF"}</span>
      </button>
      <button
        type="button"
        className="aj-indicator-settings"
        aria-label={`${label} settings`}
        title={`${label} settings`}
        onClick={onSettings}
      >
        <Settings2 size={12} />
      </button>
    </span>
  );

  return (
    <main className={`aj-home aj-theme-${algoHomeTheme}`}>
      {showAJSettings && (
        <Suspense fallback={<div role="status" style={{ padding: 16 }}>Loading indicator settings…</div>}>
          <LazyAJSettingsPanel
            chartId="aj-algo-home-chart"
            onClose={() => setShowAJSettings(false)}
          />
        </Suspense>
      )}
      {showIndicatorSettings && (
        <div style={{ position: "fixed", inset: 0, zIndex: 2147483000, display: "grid", placeItems: "center", background: "rgba(2,6,23,.68)" }} onMouseDown={event => { if (event.target === event.currentTarget) setShowIndicatorSettings(null); }}>
          <div style={{ maxWidth: "min(92vw, 520px)", border: "1px solid var(--border-primary)", borderRadius: 12, background: "var(--bg-panel)", boxShadow: "0 24px 70px rgba(0,0,0,.45)" }}>
            <Suspense fallback={<div role="status" style={{ padding: 16 }}>Loading settings…</div>}>
              <LazyIndicatorSettingsPanel chartId="aj-algo-home-chart" indicator={showIndicatorSettings} onClose={() => setShowIndicatorSettings(null)} />
            </Suspense>
          </div>
        </div>
      )}
      <style>{`
        .aj-home {
          min-height: 100vh;
          color: #e5edf8;
          background:
            radial-gradient(circle at 12% 0%, rgba(37,99,235,.18), transparent 28%),
            radial-gradient(circle at 90% 12%, rgba(124,58,237,.14), transparent 25%),
            #050816;
          font-family: Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
        }

        .aj-shell {
          width: min(1500px, calc(100% - 36px));
          margin: 0 auto;
        }

        .aj-topbar {
          position: sticky;
          top: 0;
          z-index: 10001; isolation: isolate;
          border-bottom: 1px solid rgba(148,163,184,.14);
          background: #050816;
          backdrop-filter: blur(18px);
        }

        .aj-topbar-inner {
          min-height: 76px;
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 22px;
        }

        .aj-brand {
          display: flex;
          align-items: center;
          gap: 12px;
          min-width: 220px;
        }

        .aj-brand-mark {
          width: 40px;
          height: 40px;
          border-radius: 12px;
          display: grid;
          place-items: center;
          font-weight: 900;
          color: white;
          background: linear-gradient(135deg,#2563eb,#7c3aed);
          box-shadow: 0 10px 30px rgba(37,99,235,.28);
        }

        .aj-brand-title {
          font-weight: 900;
          letter-spacing: -.02em;
        }

        .aj-brand-sub {
          margin-top: 2px;
          color: #71809a;
          font-size: 11px;
        }

        .aj-feed-tabs {
          display: flex;
          align-items: center;
          gap: 8px;
          flex: 1;
          justify-content: center;
        }

        .aj-feed-tab {
          min-width: 132px;
          border: 1px solid rgba(148,163,184,.16);
          border-radius: 12px;
          padding: 9px 14px;
          color: #91a0b8;
          background: rgba(15,23,42,.55);
          cursor: pointer;
          transition: .18s ease;
        }

        .aj-feed-tab:hover {
          border-color: rgba(96,165,250,.4);
          transform: translateY(-1px);
        }

        .aj-feed-tab.active {
          color: white;
          border-color: rgba(59,130,246,.7);
          background: linear-gradient(180deg, rgba(37,99,235,.28), rgba(37,99,235,.10));
          box-shadow: 0 8px 25px rgba(37,99,235,.14);
        }

        .aj-feed-name {
          font-weight: 850;
          font-size: 13px;
        }

        .aj-feed-status {
          margin-top: 4px;
          font-size: 10px;
        }

        .aj-live-dot {
          display: inline-block;
          width: 7px;
          height: 7px;
          border-radius: 50%;
          background: #22c55e;
          box-shadow: 0 0 0 4px rgba(34,197,94,.10);
          margin-right: 6px;
        }

        .aj-top-actions {
          display: flex;
          align-items: center;
          gap: 9px;
        }

        .aj-status {
          padding: 9px 12px;
          border: 1px solid rgba(34,197,94,.22);
          border-radius: 11px;
          color: #86efac;
          background: rgba(34,197,94,.07);
          font-size: 11px;
          font-weight: 750;
        }

        .aj-icon-button {
          width: 38px;
          height: 38px;
          border: 1px solid rgba(148,163,184,.15);
          border-radius: 11px;
          display: grid;
          place-items: center;
          color: #94a3b8;
          background: rgba(15,23,42,.55);
        }

        .aj-hero {
          display: grid;
          grid-template-columns: 1.25fr .75fr;
          gap: 18px;
          padding: 2px 0 10px;
          /* Keep Automated Execution and Current Signal equal-height. */
          align-items: stretch;
        }

        .aj-panel {
          border: 1px solid rgba(148,163,184,.13);
          border-radius: 18px;
          background: linear-gradient(145deg, rgba(15,23,42,.84), rgba(7,13,28,.88));
          box-shadow: 0 20px 50px rgba(0,0,0,.18);
        }

        .aj-hero-main {
          padding: 20px;
          overflow: hidden;
          position: relative;
        }

        .aj-wallet-balance {
          display: flex;
        }

        .aj-hero-heading-row {
          display: flex;
          align-items: flex-start;
          justify-content: space-between;
          gap: 22px;
          position: relative;
          z-index: 1;
          min-width: 0;
        }

        .aj-hero-copy {
          flex: 1 1 auto;
          min-width: 0;
        }

        .aj-hero-account-actions {
          flex: 0 0 360px;
          display: flex;
          justify-content: flex-end;
          align-items: flex-start;
          width: 360px;
          max-width: 42%;
          min-width: 0;
          margin-left: auto;
          position: relative;
          z-index: 2;
        }
        .aj-hero-account-actions > * { width: 100%; }
        @media (max-width: 900px) {
          .aj-hero-heading-row { flex-direction: column; }
          .aj-hero-account-actions {
            flex: 0 1 auto;
            width: 100%;
            max-width: 100%;
            margin-left: 0;
          }
        }

        .aj-hero-account-actions .aj-wallet-balance {
          display: flex !important;
          flex-wrap: nowrap;
          align-items: center;
          justify-content: flex-end;
          gap: 18px;
          margin: 0;
          padding: 12px 14px;
          border: 1px solid rgba(148,163,184,.20);
          border-radius: 11px;
          background: rgba(2,6,23,.38);
          position: relative;
          z-index: 2;
          white-space: nowrap;
        }

        .aj-wallet-item {
          display: flex;
          align-items: center;
          gap: 8px;
          min-width: 0;
          white-space: nowrap;
        }

        .aj-wallet-label {
          font-size: 12px;
          opacity: .85;
        }

        .aj-wallet-value {
          font-size: 14px;
          font-weight: 850;
        }

        @media (max-width: 1100px) {
          .aj-hero-heading-row {
            flex-wrap: wrap;
          }

          .aj-hero-account-actions {
            width: 100%;
            max-width: 100%;
            justify-content: flex-start;
          }

          .aj-hero-account-actions .aj-wallet-balance {
            flex-wrap: wrap;
            justify-content: flex-start;
          }
        }

        @media (max-width: 620px) {
          .aj-hero-account-actions .aj-wallet-balance {
            width: 100%;
            box-sizing: border-box;
            gap: 12px;
          }

          .aj-wallet-item {
            flex-wrap: wrap;
          }
        }

        .aj-hero-main:after {
          content: "";
          position: absolute;
          width: 300px;
          height: 300px;
          right: -150px;
          top: -150px;
          border-radius: 50%;
          background: rgba(59,130,246,.10);
          filter: blur(8px);
        }

        .aj-eyebrow {
          color: #60a5fa;
          font-size: 11px;
          font-weight: 750;
          letter-spacing: .13em;
          text-transform: uppercase;
        }

        .aj-h1 {
          margin: 5px 0 8px;
          max-width: 680px;
          font-size: clamp(30px, 4vw, 48px);
          line-height: 1.02;
          letter-spacing: -.045em;
        }

        .aj-muted {
          color: #7f8da6;
        }

        .aj-flow {
          display: flex;
          flex-wrap: wrap;
          align-items: center;
          gap: 8px;
          margin-top: 15px;
        }

        .aj-flow-step {
          display: flex;
          align-items: center;
          gap: 8px;
          padding: 10px 12px;
          border: 1px solid rgba(148,163,184,.12);
          border-radius: 11px;
          background: rgba(2,6,23,.35);
          color: #b8c5d8;
          font-size: 12px;
          font-weight: 700;
        }

        .aj-flow-number {
          width: 22px;
          height: 22px;
          display: grid;
          place-items: center;
          border-radius: 50%;
          color: white;
          background: #2563eb;
          font-size: 10px;
        }

        .aj-primary {
          border: 0;
          border-radius: 11px;
          padding: 12px 16px;
          color: white;
          background: linear-gradient(135deg,#2563eb,#4f46e5);
          font-weight: 800;
          cursor: pointer;
          box-shadow: 0 12px 30px rgba(37,99,235,.22);
        }

        .aj-secondary {
          border: 1px solid rgba(148,163,184,.17);
          border-radius: 11px;
          padding: 11px 14px;
          color: #cbd5e1;
          background: rgba(15,23,42,.65);
          font-weight: 750;
          cursor: pointer;
        }

        .aj-hero-side {
          padding: 22px;
        }

        .aj-side-title {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 12px;
          margin-bottom: 16px;
        }

        .aj-side-title h3 {
          margin: 0;
          font-size: 14px;
        }

        .aj-small-pill {
          border-radius: 999px;
          padding: 5px 9px;
          font-size: 10px;
          font-weight: 800;
          color: #86efac;
          background: rgba(34,197,94,.08);
          border: 1px solid rgba(34,197,94,.18);
        }

        .aj-signal-box {
          padding: 18px;
          border-radius: 15px;
          border: 1px solid rgba(96,165,250,.18);
          background: linear-gradient(145deg, rgba(37,99,235,.12), rgba(124,58,237,.07));
        }

        .aj-signal-row {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 10px;
          margin: 7px 0;
          font-size: 12px;
        }

        .aj-signal-value {
          color: white;
          font-weight: 800;
        }

        .aj-stats {
          display: grid;
          grid-template-columns: repeat(4,1fr);
          gap: 12px;
          margin: 0 0 18px;
        }

        .aj-stat {
          padding: 18px;
        }

        .aj-stat-label {
          color: #75839b;
          font-size: 10px;
          text-transform: uppercase;
          letter-spacing: .08em;
          font-weight: 800;
        }

        .aj-stat-value {
          margin-top: 7px;
          font-size: 22px;
          font-weight: 900;
          letter-spacing: -.025em;
        }

        .aj-stat-change {
          margin-top: 4px;
          color: #4ade80;
          font-size: 11px;
          font-weight: 750;
          display: flex;
          align-items: center;
          gap: 3px;
        }

        .aj-page-layout {
          display: grid;
          grid-template-columns: 184px minmax(0, 1fr);
          align-items: start;
          gap: 16px;
        }
        .aj-page-main {
          min-width: 0;
          width: 100%;
        }
        .aj-side-nav {
          position: sticky;
          top: 92px;
          min-width: 0;
          padding: 12px 9px;
          border: 1px solid rgba(96,165,250,.16);
          border-radius: 13px;
          background: rgba(5,12,29,.88);
        }
        .aj-side-nav-heading {
          padding: 8px 10px 12px;
          color: #64748b;
          font-size: 9px;
          font-weight: 850;
          letter-spacing: 1.5px;
        }
        .aj-side-nav-item {
          display: flex;
          align-items: center;
          gap: 10px;
          min-width: 0;
          padding: 10px;
          margin: 2px 0;
          border: 1px solid transparent;
          border-radius: 8px;
          color: #9aabc4;
          font-size: 11px;
          font-weight: 650;
          line-height: 1.3;
        }
        .aj-side-nav-link {
          text-decoration: none;
          cursor: pointer;
        }

        .aj-side-nav-item > span {
          display: inline-flex;
          flex: 0 0 17px;
          align-items: center;
          justify-content: center;
          color: #8298b9;
          font-size: 15px;
        }
        .aj-side-nav-item.is-current {
          border-color: rgba(96,165,250,.25);
          color: #e2edff;
          background: rgba(37,99,235,.17);
        }
        .aj-side-nav-item.is-current > span {
          color: #60a5fa;
        }
        .aj-targets-ladder .aj-target-name {
          display: inline-flex;
          align-items: center;
          gap: 7px;
          min-width: 0;
        }
        .aj-targets-ladder .aj-target-step {
          position: relative;
        }
        .aj-targets-ladder .aj-target-step::before {
          content: "↑";
          position: absolute;
          left: 8px;
          top: -12px;
          width: 16px;
          height: 17px;
          display: flex;
          align-items: center;
          justify-content: center;
          color: #7dd3a7;
          font-size: 15px;
          font-weight: 900;
          line-height: 1;
          pointer-events: none;
          z-index: 2;
        }
        .aj-target-check {
          display: inline-flex;
          flex: 0 0 16px;
          width: 16px;
          height: 16px;
          align-items: center;
          justify-content: center;
          border: 1px solid rgba(74,222,128,.7);
          border-radius: 50%;
          color: #4ade80;
          font-size: 10px;
          font-weight: 850;
          line-height: 1;
        }
        .aj-target-check.is-hit {
          border-color: #4ade80;
          color: #052e16;
          background: #4ade80;
        }
        @media (max-width: 900px) {
          .aj-page-layout {
            grid-template-columns: minmax(0, 1fr);
          }
          .aj-side-nav {
            position: static;
            display: grid;
            grid-template-columns: repeat(3, minmax(0, 1fr));
            gap: 3px;
          }
          .aj-side-nav-heading {
            grid-column: 1 / -1;
          }
        }
        @media (max-width: 620px) {
          .aj-side-nav {
            grid-template-columns: repeat(2, minmax(0, 1fr));
          }
          .aj-side-nav-item {
            padding: 8px 6px;
            gap: 6px;
            font-size: 10px;
          }
        }
        .aj-grid {
          display: grid;
          grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
          align-items: stretch;
          gap: 18px;
          margin-bottom: 18px;
        }

        .aj-chart-toolbar {
          display: grid;
          grid-template-columns: minmax(0, 1fr);
          gap: 7px;
          align-items: start;
          margin-bottom: 0;
          min-width: 0;
        }

        .aj-chart-toolbar-main {
          min-width: 0;
        }

        .aj-market-analysis-card > .aj-card-header { margin-bottom: 9px !important; }
        .aj-chart-toolbar .aj-search { margin-bottom: 0; min-width: 0; }
        .aj-search-topline {
          display: grid;
          grid-template-columns: minmax(0, 1fr) 45px 80px 45px;
          gap: 8px;
          align-items: center;
          min-width: 0;
        }
        .aj-search-topline .aj-search-input-wrap { height: 45px; min-height: 45px; box-sizing: border-box; }
        .aj-timeframe-icon {
          display: grid;
          width: 45px;
          height: 45px;
          box-sizing: border-box;
          place-items: center;
          border: 1px solid rgba(59,130,246,.4);
          border-radius: 50%;
          color: #8fc5ff;
          background: rgba(37,99,235,.14);
        }
        .aj-chart-toolbar .aj-indicator { padding: 5px 7px; font-size: 9px; }
        .aj-chart-toolbar .aj-indicator-settings {
          display: inline-flex;
          align-items: center;
          justify-content: center;
          padding: 0;
          border: 0;
          color: #94a3b8;
          background: transparent;
          cursor: pointer;
        }
        .aj-indicator-heading {
          display: flex;
          align-items: center;
          gap: 8px;
          margin: 1px 0 4px;
          color: #74839b;
          font-size: 9px;
          font-weight: 800;
          letter-spacing: 1px;
        }
        .aj-indicator-heading svg { color: #8db8f5; }
        .aj-chart-toolbar .aj-indicators {
          display: flex;
          flex-direction: column;
          align-items: center;
          gap: 6px;
          min-width: 0;
        }
        .aj-chart-toolbar .aj-indicator-row {
          display: flex;
          justify-content: center;
          align-items: center;
          gap: 8px;
          min-width: 0;
        }

        .aj-timeframe-wrap {
          position: relative;
          display: block;
          align-self: center;
          height: 45px;
          color: #74839b;
          font-size: 8px;
          font-weight: 800;
          min-width: 0;
        }
        .aj-timeframe-wrap > span {
          position: absolute;
          left: 0;
          bottom: calc(100% + 3px);
          white-space: nowrap;
        }

        .aj-timeframe-control {
          display: block;
          width: 100%;
          max-width: 80px;
          min-width: 0;
          height: 45px;
          min-height: 45px;
          padding: 0 9px;
          box-sizing: border-box;
          border: 1px solid rgba(96,165,250,.24);
          border-radius: 9px;
          color: #e2e8f0;
          background: #0b1424;
        }

        .aj-option-summary {
          display: grid;
          grid-template-columns: repeat(4, minmax(0, 1fr));
          gap: 7px;
          margin-bottom: 0;
        }

        .aj-execution-overview {
          display: grid;
          grid-template-columns: minmax(0, 1.8fr) minmax(230px, .85fr);
          gap: 10px;
          align-items: stretch;
          margin-bottom: 12px;
        }

        .aj-option-field {
          min-width: 0;
          padding: 7px;
          border: 1px solid rgba(148,163,184,.12);
          border-radius: 9px;
          background: rgba(2,6,23,.32);
        }

        .aj-option-field span {
          display: block;
          margin-bottom: 5px;
          color: #74839b;
          font-size: 8px;
          font-weight: 700;
          text-transform: uppercase;
        }

        .aj-option-field strong {
          display: block;
          white-space: nowrap;
          overflow-wrap: normal;
          color: #e7edf7;
          font-size: 10px;
          font-weight: 800;
        }

        .aj-mentor-preview {
          min-width: 0;
          margin: 0;
          padding: 10px;
          border: 1px solid rgba(96,165,250,.2);
          border-radius: 12px;
          background: linear-gradient(135deg, rgba(30,64,175,.12), rgba(2,6,23,.32));
        }

        .aj-mentor-preview-head,
        .aj-mentor-preview-meta,
        .aj-mentor-strikes {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 10px;
        }

        .aj-mentor-preview-head { justify-content: flex-start; margin-bottom: 7px; }
        .aj-mentor-title { color: #e7edf7; font-size: 12px; font-weight: 850; white-space: nowrap; }
        .aj-mentor-mood { color: #60a5fa; font-size: 9px; font-weight: 850; text-align: right; }
        .aj-mentor-advice { margin: 0 0 7px; color: #a9bbd5; font-size: 9px; line-height: 1.4; }
        .aj-mentor-strikes { align-items: stretch; }
        .aj-mentor-strike {
          flex: 1 1 0;
          min-width: 0;
          padding: 7px;
          border: 1px solid rgba(148,163,184,.13);
          border-radius: 9px;
          background: rgba(2,6,23,.34);
        }
        .aj-mentor-strike span { display: block; margin-bottom: 5px; color: #74839b; font-size: 8px; font-weight: 800; text-transform: uppercase; }
        .aj-mentor-strike strong { display: block; overflow-wrap: anywhere; color: #4ade80; font-size: 11px; font-weight: 850; }
        .aj-mentor-strike.put strong { color: #fb7185; }
        .aj-mentor-preview-meta { flex-wrap: wrap; justify-content: flex-start; margin-top: 7px; color: #8fa3bf; font-size: 8px; }
        .aj-mentor-preview-meta b { color: #dbe7f5; }
        .aj-mentor-detail-row { display: flex; justify-content: space-between; align-items: baseline; gap: 8px; margin-top: 7px; font-size: 9px; }
        .aj-mentor-detail-row span { color: #8fa3bf; flex: 0 0 auto; }
        .aj-mentor-detail-row strong { color: #e7edf7; text-align: right; white-space: nowrap; }

        .aj-quantity-control { display: grid; grid-template-columns: 24px 22px minmax(0, 1fr); grid-template-rows: 24px 24px auto; align-items: center; gap: 2px 4px; color: #e7edf7; }
        .aj-quantity-control button {
          display: inline-grid;
          width: 24px;
          height: 24px;
          place-items: center;
          padding: 0;
          border: 1px solid rgba(96,165,250,.3);
          border-radius: 6px;
          color: #bfdbfe;
          background: rgba(37,99,235,.13);
          cursor: pointer;
        }
        .aj-quantity-control button:disabled { opacity: .4; cursor: not-allowed; }
        .aj-quantity-control button:first-child { grid-column: 1; grid-row: 1; }
        .aj-quantity-control button:nth-of-type(2) { grid-column: 1; grid-row: 2; }
        .aj-quantity-control strong { grid-column: 2; grid-row: 1 / span 2; min-width: 13px; margin: 0 2px; color: #e7edf7; font-size: 11px; text-align: center; }
        .aj-quantity-control small { grid-column: 1 / -1; grid-row: 3; color: #74839b; font-size: 7px; line-height: 1.15; white-space: nowrap; }

        .aj-positive { color: #4ade80 !important; }
        .aj-pending { color: #fbbf24 !important; }

        .aj-option-actions {
          display: grid;
          grid-template-columns: 1.2fr .8fr 1fr;
          gap: 8px;
          margin: 10px 0 14px;
        }

        .aj-option-actions > button {
          min-width: 0;
          justify-content: center;
        }

        .aj-execution-lower-grid {
          display: grid;
          grid-template-columns: minmax(0, .95fr) minmax(0, 1.05fr);
          gap: 10px;
          align-items: stretch;
        }

        .aj-pipeline-card, .aj-targets-card {
          min-width: 0;
          padding: 12px;
          border: 1px solid rgba(96,165,250,.16);
          border-radius: 12px;
          background: rgba(2,6,23,.28);
        }

        .aj-pipeline-steps {
          display: grid;
          gap: 7px;
          margin-top: 11px;
        }

        .aj-pipeline-step {
          display: grid;
          grid-template-columns: 22px minmax(0, 1fr);
          gap: 5px 7px;
          align-items: center;
          padding: 9px 8px;
          border: 1px solid rgba(148,163,184,.12);
          border-radius: 8px;
          background: rgba(15,23,42,.56);
        }

        .aj-pipeline-number { color: #64748b; font-size: 9px; font-weight: 800; }
        .aj-pipeline-label { color: #cbd5e1; font-size: 10px; font-weight: 750; }
        .aj-pipeline-step strong { grid-column: 2; font-size: 9px; }

        .aj-targets-compact {
          grid-template-columns: minmax(0, 1fr);
          gap: 4px;
          margin-top: 7px;
        }

        .aj-targets-compact .aj-target {
          gap: 4px;
          padding: 6px 8px;
          min-height: 0;
          font-size: 9px;
          line-height: 1.15;
        }

        .aj-lifecycle-track {
          display: grid;
          grid-template-columns: repeat(5, minmax(0, 1fr));
          gap: 4px;
          margin-top: 6px;
        }
        .aj-lifecycle-stage {
          position: relative;
          display: flex;
          min-width: 0;
          flex-direction: column;
          align-items: center;
          gap: 4px;
          padding: 3px 2px;
          text-align: center;
          border: 1px solid rgba(148,163,184,.14);
          border-radius: 9px;
          background: rgba(15,23,42,.45);
        }
        .aj-lifecycle-stage:not(:last-child)::after {
          content: "→";
          position: absolute;
          top: 14px;
          right: -11px;
          z-index: 2;
          color: #64748b;
          font-size: 14px;
          font-weight: 800;
        }
        .aj-lifecycle-marker {
          display: flex;
          width: 22px;
          height: 22px;
          align-items: center;
          justify-content: center;
          border: 1px solid rgba(148,163,184,.35);
          border-radius: 50%;
          color: #94a3b8;
          background: rgba(15,23,42,.9);
          font-size: 13px;
          font-weight: 900;
        }
        .aj-lifecycle-marker.is-active {
          border-color: rgba(74,222,128,.65);
          color: #052e16;
          background: #4ade80;
        }
        .aj-lifecycle-label {
          color: #cbd5e1;
          font-size: 10px;
          font-weight: 750;
        }
        .aj-lifecycle-stage strong {
          color: #94a3b8;
          font-size: 9px;
          overflow-wrap: anywhere;
        }
        .aj-lifecycle-stage strong.is-active { color: #4ade80; }

        .aj-pipeline-steps {
          display: grid;
          grid-template-columns: repeat(4, minmax(0, 1fr));
          gap: 12px;
          margin-top: 11px;
        }
        .aj-pipeline-step {
          position: relative;
          display: flex;
          min-width: 0;
          flex-direction: column;
          align-items: center;
          gap: 7px;
          padding: 10px 4px;
          text-align: center;
          border: 1px solid rgba(148,163,184,.12);
          border-radius: 8px;
          background: rgba(15,23,42,.56);
        }
        .aj-pipeline-step:not(:last-child)::after {
          content: "→";
          position: absolute;
          top: 14px;
          right: -13px;
          z-index: 2;
          color: #60a5fa;
          font-size: 15px;
          font-weight: 900;
        }
        .aj-pipeline-number {
          display: flex;
          width: 25px;
          height: 25px;
          align-items: center;
          justify-content: center;
          border: 1px solid rgba(96,165,250,.5);
          border-radius: 50%;
          color: #93c5fd;
          background: rgba(30,58,138,.25);
          font-size: 11px;
          font-weight: 900;
        }
        .aj-pipeline-label {
          color: #cbd5e1;
          font-size: 10px;
          font-weight: 750;
          overflow-wrap: anywhere;
        }
        .aj-pipeline-step strong {
          font-size: 9px;
          overflow-wrap: anywhere;
        }
        .aj-pause-button {
          border-color: rgba(180,130,65,.55) !important;
          color: #f5deb3 !important;
          background: rgba(146,98,35,.25) !important;
        }
        .aj-pause-button:hover { background: rgba(146,98,35,.38) !important; }
        .aj-exit-button {
          border-color: rgba(248,113,113,.55) !important;
          color: #fecaca !important;
          background: rgba(153,27,27,.25) !important;
        }
        .aj-exit-button:hover { background: rgba(153,27,27,.4) !important; }

        @media (max-width: 600px) {
          .aj-lifecycle-track { gap: 4px; }
          .aj-lifecycle-stage { padding: 7px 2px; }
          .aj-lifecycle-stage:not(:last-child)::after { right: -7px; font-size: 11px; }
          .aj-lifecycle-label { font-size: 9px; }
          .aj-lifecycle-stage strong { font-size: 8px; }
          .aj-pipeline-steps { gap: 8px; }
          .aj-pipeline-step:not(:last-child)::after { right: -10px; }
        }

        @media (max-width: 900px) {
          .aj-execution-lower-grid { grid-template-columns: minmax(0, 1fr); }
          .aj-execution-overview { grid-template-columns: minmax(0, 1fr); }
          .aj-option-summary { grid-template-columns: repeat(2, minmax(0, 1fr)); }
        }

        @media (max-width: 600px) {
          .aj-chart-toolbar, .aj-option-actions { grid-template-columns: minmax(0, 1fr); }
        }
        @media (max-width: 650px) {
          .aj-search-topline {
            grid-template-columns: minmax(0, 1fr) 40px 80px 40px;
            gap: 5px;
          }
          .aj-search-topline .aj-search-input-wrap { height: 40px; min-height: 40px; }
          .aj-timeframe-icon { width: 40px; height: 40px; }
          .aj-timeframe-wrap { height: 40px; }
          .aj-timeframe-control { height: 40px; min-height: 40px; padding: 0 6px; }
          .aj-search-topline > div:last-child > button { width: 40px !important; min-width: 40px !important; height: 40px !important; }
          .aj-chart-toolbar .aj-indicator { padding: 4px 5px; font-size: 8px; }
          .aj-chart-toolbar .aj-indicators { gap: 5px; }
          .aj-chart-toolbar .aj-indicator-row { flex-wrap: wrap; gap: 5px; }
        }
        .aj-card {
          padding: 21px;
        }

        .aj-card-header {
          display: flex;
          align-items: flex-start;
          justify-content: space-between;
          gap: 15px;
          margin-bottom: 18px;
        }

        .aj-card-title {
          margin: 0;
          font-size: 15px;
          font-weight: 850;
        }

        .aj-card-subtitle {
          margin-top: 4px;
          color: #71809a;
          font-size: 11px;
        }

        .aj-strategy-state {
          display: inline-flex;
          align-items: center;
          gap: 7px;
          border-radius: 999px;
          padding: 6px 9px;
          font-size: 10px;
          font-weight: 850;
          color: #fbbf24;
          background: rgba(245,158,11,.08);
          border: 1px solid rgba(245,158,11,.17);
          white-space: nowrap;
        }

        .aj-indicators {
          display: flex;
          flex-wrap: wrap;
          gap: 7px;
        }

        .aj-indicator {
          display: inline-flex;
          align-items: center;
          gap: 6px;
          padding: 7px 9px;
          border: 1px solid rgba(148,163,184,.13);
          border-radius: 9px;
          color: #aebbd0;
          background: rgba(2,6,23,.32);
          font-size: 10px;
          font-weight: 750;
        }

        .aj-search {
          position: relative;
          margin-bottom: 15px;
        }

        .aj-search-input-wrap {
          display: flex;
          align-items: center;
          gap: 9px;
          min-height: 45px;
          padding: 0 13px;
          border: 1px solid rgba(96,165,250,.24);
          border-radius: 12px;
          background: rgba(2,6,23,.42);
        }

        .aj-search-input-wrap:focus-within {
          border-color: rgba(59,130,246,.65);
          box-shadow: 0 0 0 3px rgba(37,99,235,.08);
        }

        .aj-search-icon {
          color: #64748b;
          flex: 0 0 auto;
        }

        .aj-search-input {
          width: 100%;
          border: 0;
          outline: 0;
          color: #e5edf8;
          background: transparent;
          font-size: 12px;
        }

        .aj-search-input::placeholder {
          color: #56647a;
        }

        .aj-search-clear {
          border: 0;
          color: #64748b;
          background: transparent;
          cursor: pointer;
          padding: 3px;
          display: grid;
          place-items: center;
        }

        .aj-search-results {
          position: absolute;
          z-index: 30;
          left: 0;
          right: 0;
          top: 52px;
          max-height: 290px;
          overflow-y: auto;
          border: 1px solid rgba(96,165,250,.20);
          border-radius: 13px;
          background: rgba(7,13,28,.98);
          box-shadow: 0 25px 60px rgba(0,0,0,.42);
        }

        .aj-search-result {
          width: 100%;
          display: block;
          text-align: left;
          border: 0;
          border-bottom: 1px solid rgba(148,163,184,.07);
          padding: 12px 13px;
          color: #cbd5e1;
          background: transparent;
          cursor: pointer;
        }

        .aj-search-result:last-child {
          border-bottom: 0;
        }

        .aj-search-result:hover {
          background: rgba(37,99,235,.10);
        }

        .aj-result-symbol {
          color: white;
          font-size: 12px;
          font-weight: 850;
        }

        .aj-result-meta {
          margin-top: 4px;
          color: #68778f;
          font-size: 10px;
        }

        .aj-search-status {
          padding: 12px 13px;
          color: #68778f;
          font-size: 10px;
        }

        .aj-selected-instrument {
          display: grid;
          gap: 8px;
          padding: 14px;
          margin-bottom: 16px;
          border: 1px solid rgba(96,165,250,.18);
          border-radius: 13px;
          background: linear-gradient(145deg, rgba(37,99,235,.10), rgba(2,6,23,.25));
        }

        .aj-selected-top {
          display: flex;
          align-items: flex-start;
          justify-content: space-between;
          gap: 10px;
        }

        .aj-selected-symbol {
          color: white;
          font-size: 15px;
          font-weight: 900;
        }

        .aj-selected-meta {
          margin-top: 4px;
          color: #74839b;
          font-size: 10px;
        }

        .aj-selected-remove {
          border: 0;
          color: #64748b;
          background: transparent;
          cursor: pointer;
        }

        .aj-canonical-grid {
          display: grid;
          grid-template-columns: repeat(3, 1fr);
          gap: 7px;
          margin-top: 4px;
        }

        .aj-canonical-item {
          padding: 8px;
          border-radius: 8px;
          background: rgba(2,6,23,.34);
        }

        .aj-canonical-label {
          color: #58677e;
          font-size: 8px;
          text-transform: uppercase;
          font-weight: 800;
        }

        .aj-canonical-value {
          margin-top: 3px;
          color: #b8c5d8;
          font-size: 10px;
          font-weight: 750;
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
        }

        .aj-execution {
          display: grid;
          gap: 9px;
        }

        .aj-exec-row {
          display: grid;
          grid-template-columns: 1fr auto;
          gap: 12px;
          padding: 9px 0;
          border-bottom: 1px solid rgba(148,163,184,.08);
          font-size: 11px;
        }

        .aj-exec-row:last-child {
          border-bottom: 0;
        }

        .aj-exec-label {
          color: #74839b;
        }

        .aj-exec-value {
          color: #e7edf7;
          font-weight: 800;
          text-align: right;
        }

        .aj-targets {
          margin: 16px 0;
          display: grid;
          gap: 7px;
        }

        .aj-target {
          display: flex;
          align-items: center;
          justify-content: space-between;
          padding: 9px 10px;
          border-radius: 9px;
          font-size: 10px;
          font-weight: 750;
          background: rgba(2,6,23,.32);
          border: 1px solid rgba(148,163,184,.08);
        }

        .aj-target.hit {
          color: #86efac;
          border-color: rgba(34,197,94,.18);
        }

        .aj-target.wait {
          color: #aebbd0;
        }

        .aj-target.stop {
          color: #fca5a5;
        }

        .aj-action-row {
          display: flex;
          gap: 8px;
          flex-wrap: wrap;
        }

        .aj-activity {
          margin-bottom: 18px;
          overflow: hidden;
        }

        .aj-tabs {
          display: flex;
          gap: 4px;
          padding: 8px;
          border-bottom: 1px solid rgba(148,163,184,.09);
          background: rgba(2,6,23,.25);
        }

        .aj-tab {
          border: 0;
          border-radius: 9px;
          padding: 9px 13px;
          color: #71809a;
          background: transparent;
          font-size: 11px;
          font-weight: 800;
          cursor: pointer;
        }

        .aj-tab.active {
          color: white;
          background: rgba(59,130,246,.14);
        }

        .aj-table-wrap {
          overflow-x: auto;
        }

        .aj-table {
          width: 100%;
          border-collapse: collapse;
          min-width: 760px;
        }

        .aj-table th,
        .aj-table td {
          padding: 13px 15px;
          border-bottom: 1px solid rgba(148,163,184,.07);
          text-align: left;
          font-size: 11px;
        }

        .aj-table th {
          color: #61708a;
          font-size: 9px;
          text-transform: uppercase;
          letter-spacing: .08em;
        }

        .aj-table td {
          color: #b8c5d8;
        }

        .aj-positive {
          color: #4ade80 !important;
          font-weight: 850;
        }

        .aj-negative {
          color: #f87171 !important;
          font-weight: 850;
        }

        .aj-bottom-grid {
          margin-bottom: 30px;
        }

        .aj-performance {
          display: grid;
          grid-template-columns: repeat(6, minmax(125px, 1fr));
          gap: 9px;
          overflow-x: auto;
        }

        .aj-metric {
          padding: 13px;
          border: 1px solid rgba(148,163,184,.08);
          border-radius: 11px;
          background: rgba(2,6,23,.28);
        }

        .aj-metric span {
          display: block;
          color: #6e7c94;
          font-size: 9px;
          text-transform: uppercase;
          font-weight: 800;
        }

        .aj-metric strong {
          display: block;
          margin-top: 5px;
          font-size: 16px;
        }

        .aj-strategy-list {
          display: grid;
          grid-template-columns: repeat(3,1fr);
          gap: 10px;
        }

        .aj-strategy {
          padding: 15px;
          border: 1px solid rgba(148,163,184,.10);
          border-radius: 12px;
          background: rgba(2,6,23,.25);
        }

        .aj-strategy-name {
          font-size: 12px;
          font-weight: 850;
        }

        .aj-strategy-meta {
          margin-top: 5px;
          color: #71809a;
          font-size: 10px;
        }

        .aj-footer {
          padding: 10px 0 30px;
          color: #4f5d73;
          text-align: center;
          font-size: 10px;
        }

        @media (max-width: 1100px) {
          .aj-hero,
          .aj-grid,
          .aj-bottom-grid {
            grid-template-columns: 1fr;
          }

          .aj-stats {
            grid-template-columns: repeat(2,1fr);
          }

          .aj-strategy-list {
            grid-template-columns: 1fr;
          }

          .aj-topbar-inner {
            flex-wrap: wrap;
            padding: 10px 0;
          }

          .aj-feed-tabs {
            order: 3;
            width: 100%;
          }
        }

        @media (max-width: 620px) {
          .aj-shell {
            width: min(100% - 20px, 1500px);
          }

          .aj-stats {
            grid-template-columns: 1fr;
          }

          .aj-flow {
            flex-direction: column;
            align-items: stretch;
          }

          .aj-top-actions {
            width: 100%;
          }

          .aj-status {
            flex: 1;
          }

          .aj-canonical-grid {
            grid-template-columns: 1fr 1fr;
          }
        }
        /* AlgoHome-only light palette. Dark mode uses the original styles above. */
        .aj-home.aj-theme-light {
          color: #102A56 !important;
          background: #f3f6fa !important;
          --bg-modal: #ffffff;
          --bg-panel: #ffffff;
          --bg-panel-secondary: #f5f7fa;
          --bg-panel-tertiary: #e9eef5;
          --bg-input: #ffffff;
          --text-primary: #102A56;
          --text-secondary: #465467;
          --text-muted: #69778a;
          --text-heading: #172033;
          --text-inverse: #ffffff;
          --border-primary: #cbd5e1;
          --border-secondary: #dbe2ea;
          --border-subtle: #e7ecf2;
          --border-strong: #aab6c5;
          --accent-primary: #2962ff;
          --shadow-heavy: 0 18px 48px rgba(30, 41, 59, .18);
        }

        .aj-home.aj-theme-light .aj-topbar,
        .aj-home.aj-theme-light .aj-side-nav {
          color: #102A56;
          background: #ffffff;
          border-color: #d7e0ea;
        }

        .aj-home.aj-theme-light .aj-card,
        .aj-home.aj-theme-light .aj-panel,
        .aj-home.aj-theme-light .aj-stat-card {
          color: #102A56;
          background-color: #ffffff !important;
          border-color: #d7e0ea;
        }

        .aj-home.aj-theme-light .aj-card-title {
          color: #172033 !important;
        }

        .aj-home.aj-theme-light .aj-card-subtitle {
          color: #64748b !important;
        }

        .aj-home.aj-theme-light .aj-brand-title,
        .aj-home.aj-theme-light .aj-side-nav-heading,
        .aj-home.aj-theme-light .aj-side-nav-item,
        .aj-home.aj-theme-light .aj-status {
          color: #334155;
        }

        .aj-home.aj-theme-light .aj-brand-sub {
          color: #64748b;
        }

        .aj-home.aj-theme-light .aj-icon-button {
          color: #334155;
          background-color: #f8fafc;
          border-color: #cbd5e1;
        }

        .aj-home.aj-theme-light input,
        .aj-home.aj-theme-light select,
        .aj-home.aj-theme-light textarea {
          color: #102A56 !important;
          background-color: #ffffff !important;
          border-color: #cbd5e1 !important;
        }

        .aj-home.aj-theme-light input::placeholder,
        .aj-home.aj-theme-light textarea::placeholder {
          color: #8491a3 !important;
          opacity: 1;
        }

        .aj-home.aj-theme-light .aj-home-chart {
          color: #102A56 !important;
          background: #ffffff !important;
          border-color: #d7e0ea !important;
        }

        /* AJ FULL LIGHT THEME OVERRIDES
           Scoped exclusively to AlgoHome. Dark mode retains the original CSS. */

        .aj-home.aj-theme-light {
          color-scheme: light;
          color: #102A56 !important;
          background: #f3f6fa !important;
        }

        /* Main layout surfaces */
        .aj-home.aj-theme-light .aj-shell,
        .aj-home.aj-theme-light .aj-main,
        .aj-home.aj-theme-light .aj-content,
        .aj-home.aj-theme-light .aj-workspace,
        .aj-home.aj-theme-light .aj-dashboard,
        .aj-home.aj-theme-light .aj-hero,
        .aj-home.aj-theme-light .aj-stats,
        .aj-home.aj-theme-light .aj-grid {
          color: #102A56 !important;
        }
        /* AJ LIGHT PAGE CONTINUOUS BACKGROUND */
        .aj-home.aj-theme-light .aj-shell,
        .aj-home.aj-theme-light .aj-main,
        .aj-home.aj-theme-light .aj-content,
        .aj-home.aj-theme-light .aj-workspace,
        .aj-home.aj-theme-light .aj-dashboard,
        .aj-home.aj-theme-light .aj-grid {
          background-color: #f3f6fa !important;
        }

        /* Equal-height cards within the desktop two-column grid */
        .aj-home.aj-theme-light .aj-grid > .aj-panel {
          height: 100%;
          box-sizing: border-box;
        }

        .aj-home.aj-theme-light .aj-topbar,
        .aj-home.aj-theme-light .aj-side-nav,
        .aj-home.aj-theme-light .aj-panel,
        .aj-home.aj-theme-light .aj-card,
        .aj-home.aj-theme-light .aj-stat-card,
        .aj-home.aj-theme-light .aj-hero-main,
        .aj-home.aj-theme-light .aj-hero-side,
        .aj-home.aj-theme-light .aj-stat,
        .aj-home.aj-theme-light .aj-activity,
        .aj-home.aj-theme-light .aj-home-chart {
          color: #102A56 !important;
          background: #ffffff !important;
          border-color: #d7e0ea !important;
          box-shadow: 0 3px 12px rgba(30, 41, 59, .045);
        }

        /* Nested execution, signal, instrument and lifecycle panels */
        .aj-home.aj-theme-light .aj-signal-box,
        .aj-home.aj-theme-light .aj-option-summary,
        .aj-home.aj-theme-light .aj-option-field,
        .aj-home.aj-theme-light .aj-pipeline-card,
        .aj-home.aj-theme-light .aj-targets-card,
        .aj-home.aj-theme-light .aj-lifecycle-track,
        .aj-home.aj-theme-light .aj-lifecycle-stage,
        .aj-home.aj-theme-light .aj-search,
        .aj-home.aj-theme-light .aj-search-input-wrap,
        .aj-home.aj-theme-light .aj-selected-top,
        .aj-home.aj-theme-light .aj-selected-instrument,
        .aj-home.aj-theme-light .aj-canonical-item,
        .aj-home.aj-theme-light .aj-metric,
        .aj-home.aj-theme-light .aj-strategy-state,
        .aj-home.aj-theme-light .aj-target,
        .aj-home.aj-theme-light .aj-tab,
        .aj-home.aj-theme-light .aj-pipeline-step {
          color: #102A56 !important;
          background: #f8fafc !important;
          border-color: #dbe2ea !important;
        }

        /* Text defaults: counteract the many hard-coded dark-mode text colors. */
        .aj-home.aj-theme-light .aj-eyebrow,
        .aj-home.aj-theme-light .aj-muted,
        .aj-home.aj-theme-light .aj-card-subtitle,
        .aj-home.aj-theme-light .aj-stat-label,
        .aj-home.aj-theme-light .aj-side-title,
        .aj-home.aj-theme-light .aj-brand-sub,
        .aj-home.aj-theme-light .aj-side-nav-heading,
        .aj-home.aj-theme-light .aj-pipeline-number,
        .aj-home.aj-theme-light .aj-canonical-label,
        .aj-home.aj-theme-light .aj-metric span,
        .aj-home.aj-theme-light .aj-timeframe-wrap,
        .aj-home.aj-theme-light .aj-option-field span {
          color: #64748b !important;
        }

        .aj-home.aj-theme-light .aj-h1,
        .aj-home.aj-theme-light .aj-card-title,
        .aj-home.aj-theme-light .aj-stat-value,
        .aj-home.aj-theme-light .aj-signal-value,
        .aj-home.aj-theme-light .aj-pipeline-label,
        .aj-home.aj-theme-light .aj-brand-title,
        .aj-home.aj-theme-light .aj-side-nav-item,
        .aj-home.aj-theme-light .aj-lifecycle-stage strong,
        .aj-home.aj-theme-light .aj-option-field strong,
        .aj-home.aj-theme-light .aj-strategy-name,
        .aj-home.aj-theme-light .aj-metric strong {
          color: #102A56 !important;
        }

        .aj-home.aj-theme-light .aj-topbar *,
        .aj-home.aj-theme-light .aj-side-nav *,
        .aj-home.aj-theme-light .aj-card *,
        .aj-home.aj-theme-light .aj-panel * {
          text-shadow: none;
        }

        /* Search, timeframe, form fields and dropdowns */
        .aj-home.aj-theme-light input,
        .aj-home.aj-theme-light select,
        .aj-home.aj-theme-light textarea,
        .aj-home.aj-theme-light .aj-search-input,
        .aj-home.aj-theme-light .aj-timeframe-control {
          color: #102A56 !important;
          background: #ffffff !important;
          border-color: #cbd5e1 !important;
        }

        .aj-home.aj-theme-light input::placeholder,
        .aj-home.aj-theme-light textarea::placeholder {
          color: #8491a3 !important;
          opacity: 1;
        }

        /* Buttons and navigation */
        .aj-home.aj-theme-light .aj-icon-button {
          color: #334155 !important;
          background: #f8fafc !important;
          border-color: #cbd5e1 !important;
        }

        .aj-home.aj-theme-light .aj-side-nav-item {
          color: #475569 !important;
          background: transparent;
        }

        .aj-home.aj-theme-light .aj-side-nav-item.is-current {
          color: #1d4ed8 !important;
          background: #eff6ff !important;
          border-color: #bfdbfe !important;
        }

        .aj-home.aj-theme-light .aj-strategy-state,
        .aj-home.aj-theme-light .aj-small-pill {
          color: #475569 !important;
          background: #f1f5f9 !important;
          border-color: #cbd5e1 !important;
        }

        .aj-home.aj-theme-light .aj-mentor-preview {
          background: linear-gradient(135deg, #eff6ff, #ffffff) !important;
          border-color: #cbdcf1 !important;
        }
        .aj-home.aj-theme-light .aj-mentor-title,
        .aj-home.aj-theme-light .aj-mentor-strike strong,
        .aj-home.aj-theme-light .aj-quantity-control,
        .aj-home.aj-theme-light .aj-quantity-control strong,
        .aj-home.aj-theme-light .aj-mentor-preview-meta b {
          color: #102A56 !important;
        }
        .aj-home.aj-theme-light .aj-mentor-advice,
        .aj-home.aj-theme-light .aj-mentor-preview-meta,
        .aj-home.aj-theme-light .aj-mentor-strike span,
        .aj-home.aj-theme-light .aj-quantity-control small,
        .aj-home.aj-theme-light .aj-mentor-detail-row span {
          color: #64748b !important;
        }
        .aj-home.aj-theme-light .aj-mentor-detail-row strong { color: #102A56 !important; }
        .aj-home.aj-theme-light .aj-mentor-strike {
          background: #f8fafc !important;
          border-color: #dbe3ec !important;
        }
        .aj-home.aj-theme-light .aj-mentor-strike.put strong { color: #be123c !important; }
        .aj-home.aj-theme-light .aj-quantity-control button {
          color: #1d4ed8 !important;
          background: #eff6ff !important;
          border-color: #bfdbfe !important;
        }

        /* Preserve meaningful status colors and action-button semantics. */
        .aj-home.aj-theme-light .aj-positive,
        .aj-home.aj-theme-light .aj-target.hit,
        .aj-home.aj-theme-light .aj-target.hit *,
        .aj-home.aj-theme-light .aj-lifecycle-stage strong.is-active {
          color: #15803d !important;
        }

        .aj-home.aj-theme-light .aj-pending {
          color: #a16207 !important;
        }

        .aj-home.aj-theme-light .aj-negative {
          color: #b91c1c !important;
        }

        .aj-home.aj-theme-light .aj-target.hit {
          background: #f0fdf4 !important;
          border-color: #bbf7d0 !important;
        }

        .aj-home.aj-theme-light .aj-pause-button {
          color: #92400e !important;
          background: #fffbeb !important;
          border-color: #fcd34d !important;
        }

        .aj-home.aj-theme-light .aj-exit-button {
          color: #b91c1c !important;
          background: #fef2f2 !important;
          border-color: #fecaca !important;
        }

        .aj-home.aj-theme-light .aj-home-chart > div:first-child {
          color: #102A56 !important;
        }

        /* AJSettingsPanel and any dialogs rendered inside the page */
        .aj-home.aj-theme-light [role="dialog"],
        .aj-home.aj-theme-light .aj-modal,
        .aj-home.aj-theme-light .aj-settings-panel {
          color: #102A56 !important;
          background: #ffffff !important;
          border-color: #d7e0ea !important;
        }

/* AJ LIGHT THEME SECOND PASS: strategy, indicators and workflow */

.aj-home.aj-theme-light .aj-strategy-list {
  background: transparent !important;
}

.aj-home.aj-theme-light .aj-strategy {
  color: #102A56 !important;
  background: #ffffff !important;
  border: 1px solid #d7e4f2 !important;
  border-radius: 12px;
  box-shadow: 0 2px 7px rgba(37, 99, 235, .045);
}

.aj-home.aj-theme-light .aj-strategy:hover {
  background: #f5f9ff !important;
  border-color: #93c5fd !important;
}

.aj-home.aj-theme-light .aj-strategy-name {
  color: #1e293b !important;
}

.aj-home.aj-theme-light .aj-strategy-meta {
  color: #64748b !important;
}

.aj-home.aj-theme-light .aj-strategy [style*="color"] {
  color: #2563eb !important;
}

/* Indicator controls: blue-tinted pills on the light surface. */
.aj-home.aj-theme-light .aj-indicators {
  background: transparent !important;
}

.aj-home.aj-theme-light .aj-indicator {
  color: #334155 !important;
  background: #eff6ff !important;
  border: 1px solid #bfdbfe !important;
  border-radius: 8px;
}

.aj-home.aj-theme-light .aj-indicator button {
  color: #334155 !important;
  background: transparent !important;
}

.aj-home.aj-theme-light .aj-indicator-settings {
  color: #64748b !important;
}

.aj-home.aj-theme-light .aj-indicator button:focus-visible {
  outline: 2px solid #3b82f6;
  outline-offset: 2px;
}

/* Preserve recognizable ON/OFF colors while improving contrast. */
.aj-home.aj-theme-light .aj-indicator button span {
  font-weight: 800;
}

/* Four-step workflow: pale blue tiles with readable labels. */
.aj-home.aj-theme-light .aj-flow-step {
  color: #102A56 !important;
  background: #eff6ff !important;
  border: 1px solid #bfdbfe !important;
  border-radius: 10px;
}

.aj-home.aj-theme-light .aj-flow-number {
  color: #ffffff !important;
  background: #2563eb !important;
  border: 1px solid #2563eb !important;
  border-radius: 999px;
}

/* Signal lifecycle: pale blue stages and visible active marker. */
.aj-home.aj-theme-light .aj-lifecycle-track {
  background: #eff6ff !important;
  border-color: #bfdbfe !important;
}

.aj-home.aj-theme-light .aj-lifecycle-stage {
  background: #f8fbff !important;
  border-color: #dbeafe !important;
}

.aj-home.aj-theme-light .aj-lifecycle-label {
  color: #64748b !important;
}

.aj-home.aj-theme-light .aj-lifecycle-marker {
  color: #64748b !important;
  background: #e2e8f0 !important;
  border-color: #cbd5e1 !important;
}

.aj-home.aj-theme-light .aj-lifecycle-marker.is-active {
  color: #ffffff !important;
  background: #2563eb !important;
  border-color: #2563eb !important;
}

.aj-home.aj-theme-light .aj-lifecycle-stage strong.is-active {
  color: #15803d !important;
}

/* AJ LIGHT THEME CONTROLS INSERT */
.aj-home.aj-theme-light .aj-light-theme-action {
  color: #102A56 !important;
  background: #eff6ff !important;
  border: 1px solid #bfdbfe !important;
  box-shadow: none !important;
}

.aj-home.aj-theme-light .aj-light-theme-action:hover {
  color: #102A56 !important;
  background: #dbeafe !important;
  border-color: #93c5fd !important;
}

.aj-home.aj-theme-light .aj-light-theme-feed {
  color: #102A56 !important;
  background: #eff6ff !important;
  border-color: #bfdbfe !important;
  box-shadow: none !important;
}

.aj-home.aj-theme-light .aj-light-theme-feed:hover,
.aj-home.aj-theme-light .aj-light-theme-feed.active {
  color: #102A56 !important;
  background: #dbeafe !important;
  border-color: #93c5fd !important;
}

.aj-home.aj-theme-light .aj-feed-name,
.aj-home.aj-theme-light .aj-feed-status {
  color: #102A56 !important;
}

.aj-home.aj-theme-light .aj-light-theme-monitoring {
  color: #102A56 !important;
  background: #eff6ff !important;
  border: 1px solid #bfdbfe !important;
}

.aj-home.aj-theme-light .aj-light-theme-live-monitoring {
  color: #102A56 !important;
  background: #eff6ff !important;
  border: 1px solid #bfdbfe !important;
  border-radius: 999px !important;
  padding: 4px 10px !important;
  box-sizing: border-box;
}
        /*         /* Light-theme Positions / Orders / Order History tab bar */
        .aj-home.aj-theme-light .aj-tabs {
          color: #102A56 !important;
          background: #eff6ff !important;
          border-bottom: 1px solid #bfdbfe !important;
        }

        .aj-home.aj-theme-light .aj-tabs > button {
          color: #102A56 !important;
          background: transparent !important;
          border-color: transparent !important;
        }

        .aj-home.aj-theme-light .aj-tabs > button:hover {
          color: #102A56 !important;
          background: #dbeafe !important;
          border-color: #bfdbfe !important;
        }

        .aj-home.aj-theme-light .aj-tabs > button.active {
          color: #102A56 !important;
          background: #dbeafe !important;
          border-color: #93c5fd !important;
        }

        .aj-home.aj-theme-light .aj-light-theme-live-monitoring {
          color: #102A56 !important;
          background: #eff6ff !important;
          border-color: #bfdbfe !important;
        }
/* Strategy and workflow controls should retain visible focus. */
.aj-home.aj-theme-light .aj-strategy:focus-within {
  outline: 2px solid #93c5fd;
  outline-offset: 2px;
}

        /* AJ LIGHT THEME - Positions / Orders / Order History table text */
        .aj-home.aj-theme-light .aj-activity .aj-table th,
        .aj-home.aj-theme-light .aj-activity .aj-table td {
          color: #102A56 !important;
        }

        .aj-home.aj-theme-light .aj-activity .aj-table th {
          background: #eff6ff !important;
          border-color: #bfdbfe !important;
        }

        .aj-home.aj-theme-light .aj-activity .aj-table td {
          border-color: #dbeafe !important;
        }

        .aj-home.aj-theme-light .aj-activity .aj-table tbody tr:hover {
          background: #eff6ff !important;
        }


        .aj-home .aj-page-layout {
          grid-template-columns: 150px minmax(0, 1fr);
        }
        .aj-home .aj-side-nav {
          width: 100%;
          min-width: 0;
          box-sizing: border-box;
        }
        .aj-home .aj-side-nav-item {
          white-space: nowrap;
        }
        @media (max-width: 900px) {
          .aj-home .aj-page-layout {
            grid-template-columns: minmax(0, 1fr);
          }
          .aj-home .aj-side-nav-item {
            white-space: normal;
          }
        }

        .aj-home .aj-page-layout {
          grid-template-columns: 226px minmax(0, 1fr);
          column-gap: 20px;
        }

        .aj-home .aj-side-nav {
          width: 100%;
          min-width: 0;
          box-sizing: border-box;
        }

        .aj-home .aj-side-nav-item {
          display: grid;
          grid-template-columns: 24px minmax(0, 1fr);
          align-items: center;
          column-gap: 10px;
          width: 100%;
          min-height: 40px;
          box-sizing: border-box;
          white-space: nowrap;
          text-align: left;
          text-decoration: none;
          line-height: 1.25;
        }

        .aj-home .aj-side-nav-item > .aj-side-nav-icon {
          display: inline-flex;
          align-items: center;
          justify-content: center;
          width: 24px;
          min-width: 24px;
          height: 22px;
          margin: 0;
          padding: 0;
          box-sizing: border-box;
          line-height: 1;
          text-align: center;
          font-size: 16px;
          font-weight: 700;
          white-space: nowrap;
        }

        .aj-home .aj-side-nav-item:focus-visible {
          outline: 2px solid #60a5fa;
          outline-offset: 2px;
        }

        @media (max-width: 900px) {
          .aj-home .aj-page-layout {
            grid-template-columns: minmax(0, 1fr);
          }

          .aj-home .aj-side-nav-item {
            white-space: normal;
          }
        }

        .aj-home .aj-hero {
          grid-template-columns: minmax(0, 1fr);
          align-items: stretch;
        }
        .aj-home .aj-hero-main {
          width: 100%;
          min-width: 0;
          box-sizing: border-box;
        }
        .aj-home .aj-grid {
          grid-template-columns: repeat(2, minmax(0, 1fr));
          align-items: stretch;
        }
        .aj-home .aj-market-analysis-card {
          display: flex;
          flex-direction: column;
          align-self: stretch;
          height: 100%;
          min-height: 0;
          min-width: 0;
          box-sizing: border-box;
        }
        .aj-home .aj-market-analysis-card .aj-chart-toolbar {
          flex: 0 0 auto;
        }

        .aj-home .aj-market-analysis-card .aj-home-chart {
          display: flex;
          flex: 1 1 380px;
          flex-direction: column;
          min-height: 380px;
          min-width: 0;
          box-sizing: border-box;
        }
        .aj-home .aj-market-analysis-card .aj-home-chart > div {
          flex: 1 1 auto;
          height: 100% !important;
          min-height: 380px;
          min-width: 0;
          box-sizing: border-box;
        }
        .aj-home .aj-market-analysis-card > div:last-child {
          flex: 0 0 auto;
          margin-top: auto !important;
        }
        .aj-home .aj-execution-stack {
          display: flex;
          flex-direction: column;
          align-self: stretch;
          gap: 12px;
          min-width: 0;
          min-height: 0;
          height: 100%;
          box-sizing: border-box;
        }
        .aj-home .aj-execution-stack > .aj-panel {
          width: 100%;
          min-width: 0;
          margin-top: 0 !important;
          box-sizing: border-box;
        }
        .aj-home .aj-execution-stack > .aj-hero-side {
          flex: 0 0 auto;
          padding: 18px;
        }
        .aj-home .aj-execution-stack > .aj-option-execution-card {
          flex: 0 0 auto;
        }
        .aj-home .aj-execution-stack > .aj-signal-breakdown-card {
          flex: 0 0 auto;
          min-height: 0;
          height: auto;
          margin-top: 0 !important;
          padding: 16px;
        }
        .aj-home .aj-signal-breakdown-card > div[style*="grid"] {
          gap: 7px !important;
        }
        @media (max-width: 1100px) {
          .aj-home .aj-grid {
            grid-template-columns: minmax(0, 1fr);
          }
          .aj-home .aj-market-analysis-card {
            height: auto;
          }

        .aj-home .aj-market-analysis-card .aj-home-chart {
            flex: 0 0 auto;
            min-height: 0;
          }
          .aj-home .aj-market-analysis-card .aj-home-chart > div {
            height: 380px !important;
            min-height: 380px;
          }
          .aj-home .aj-execution-stack {
            height: auto;
          }
        }

        .aj-home .aj-sidebar-toggle {
          display: flex;
          align-items: center;
          justify-content: flex-end;
          width: 100%;
          min-height: 30px;
          margin: 0 0 6px;
          padding: 0 7px;
          border: 0;
          border-radius: 6px;
          background: transparent;
          color: #8298b9;
          font: inherit;
          cursor: pointer;
        }

        .aj-home .aj-sidebar-toggle:hover {
          background: rgba(96,165,250,.12);
          color: #60a5fa;
        }

        .aj-home .aj-sidebar-toggle > span {
          display: inline-flex;
          align-items: center;
          justify-content: center;
          width: 22px;
          height: 22px;
          border: 1px solid rgba(96,165,250,.24);
          border-radius: 6px;
          font-size: 21px;
          line-height: 1;
        }

        .aj-home .aj-sidebar-toggle:focus-visible {
          outline: 2px solid #60a5fa;
          outline-offset: 2px;
        }

        @media (min-width: 901px) {
          .aj-home .aj-page-layout.aj-sidebar-collapsed {
            grid-template-columns: 56px minmax(0, 1fr) !important;
            column-gap: 12px !important;
          }

          .aj-home .aj-page-layout.aj-sidebar-collapsed > .aj-side-nav {
            width: 56px !important;
            min-width: 0 !important;
            padding: 8px 5px !important;
            overflow: visible;
          }

          .aj-home .aj-sidebar-collapsed .aj-side-nav-heading {
            display: none !important;
          }

          .aj-home .aj-sidebar-collapsed .aj-side-nav-item {
            display: grid !important;
            grid-template-columns: 24px 0px !important;
            justify-content: center;
            column-gap: 0 !important;
            width: 100%;
            min-height: 40px;
            padding: 8px 3px !important;
            overflow: hidden;
            font-size: 0 !important;
            white-space: nowrap;
          }

          .aj-home .aj-sidebar-collapsed .aj-side-nav-item > .aj-side-nav-icon {
            display: inline-flex !important;
            align-items: center;
            justify-content: center;
            width: 24px !important;
            min-width: 24px !important;
            font-size: 15px !important;
          }

          .aj-home .aj-sidebar-collapsed .aj-sidebar-toggle {
            justify-content: center;
            padding: 0;
          }
        }

        .aj-home.aj-theme-light .aj-sidebar-toggle {
          color: #475569;
        }

        .aj-home.aj-theme-light .aj-sidebar-toggle:hover {
          background: #eff6ff;
          color: #1d4ed8;
        }

        .aj-home .aj-market-analysis-card .aj-home-chart {
          display: flex !important;
          flex: 0 0 auto !important;
          height: auto !important;
          min-height: 0 !important;
          max-height: none !important;
          min-width: 0 !important;
          box-sizing: border-box !important;
        }

        .aj-home .aj-market-analysis-card .aj-home-chart > div {
          flex: 0 0 280px !important;
          height: 280px !important;
          min-height: 280px !important;
          max-height: 280px !important;
          overflow: hidden !important;
          min-width: 0 !important;
          box-sizing: border-box !important;
        }

        .aj-home .aj-hero-account-actions {
          display: grid !important;
          grid-template-columns: minmax(0, 1.1fr) minmax(0, 1fr) !important;
          align-items: stretch !important;
          gap: 10px !important;
          width: min(100%, 680px) !important;
          max-width: min(52%, 680px) !important;
        }

        .aj-home .aj-hero-account-actions > .aj-trade-gates-wrap {
          height: auto !important;
          min-height: 0 !important;
        }

        .aj-home .aj-hero-account-actions > .aj-hero-wallet,
        .aj-home .aj-hero-account-actions > div {
          height: 76px !important;
          min-height: 76px !important;
          align-self: stretch !important;
          margin: 0 !important;
          box-sizing: border-box !important;
        }

        .aj-home .aj-hero-account-actions > .aj-hero-wallet {
          display: flex !important;
          flex-wrap: wrap !important;
          align-content: center !important;
          align-items: center !important;
          justify-content: flex-start !important;
          gap: 8px 12px !important;
          padding: 10px 12px !important;
          white-space: normal !important;
        }

        .aj-home .aj-grid {
          align-items: stretch !important;
        }

        .aj-home .aj-market-analysis-card {
          display: flex !important;
          flex-direction: column !important;
          align-self: stretch !important;
          height: 100% !important;
          min-height: 0 !important;
          min-width: 0 !important;
          box-sizing: border-box !important;
        }

        .aj-home .aj-market-analysis-card .aj-home-chart {
          display: flex !important;
          flex: 0 0 auto !important;
          flex-direction: column !important;
          height: auto !important;
          min-height: 0 !important;
          max-height: none !important;
          min-width: 0 !important;
          box-sizing: border-box !important;
        }

        .aj-home .aj-market-analysis-card .aj-home-chart > div {
          display: flex !important;
          flex: 0 0 520px !important;
          flex-direction: column !important;
          height: 520px !important;
          min-height: 520px !important;
          max-height: 520px !important;
          overflow: hidden !important;
          min-width: 0 !important;
          box-sizing: border-box !important;
        }

        .aj-home .aj-market-analysis-card > div:last-child {
          display: flex !important;
          flex: 1 1 auto !important;
          flex-direction: column !important;
          justify-content: center !important;
          margin-top: 10px !important;
          min-height: 0 !important;
        }

        .aj-home .aj-execution-stack {
          display: flex !important;
          flex-direction: column !important;
          align-self: stretch !important;
          height: 100% !important;
          min-height: 0 !important;
          min-width: 0 !important;
        }

        .aj-home .aj-execution-stack > .aj-option-execution-card {
          display: flex !important;
          flex: 1 1 auto !important;
          flex-direction: column !important;
          height: 100% !important;
          min-height: 0 !important;
          box-sizing: border-box !important;
        }

        .aj-market-stat-heading {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 10px;
          min-width: 0;
        }

        .aj-market-stat-heading .aj-stat-label {
          display: inline-flex;
          align-items: center;
          gap: 7px;
        }

        .aj-market-index-icon {
          display: inline-grid;
          place-items: center;
          width: 19px;
          height: 19px;
          flex: 0 0 19px;
          border-radius: 6px;
          font-size: 8px;
          font-weight: 900;
          line-height: 1;
          color: #93c5fd;
          background: rgba(59,130,246,.14);
          border: 1px solid rgba(96,165,250,.2);
        }

        .aj-market-index-icon.is-banknifty { color: #c4b5fd; background: rgba(139,92,246,.14); border-color: rgba(167,139,250,.2); }
        .aj-market-index-icon.is-sensex { color: #fcd34d; background: rgba(245,158,11,.12); border-color: rgba(251,191,36,.2); }
        .aj-market-index-icon.is-gift { color: #6ee7b7; background: rgba(16,185,129,.12); border-color: rgba(52,211,153,.2); }

        .aj-market-stat-icon {
          display: inline-flex;
          align-items: center;
          justify-content: center;
          flex-shrink: 0;
          width: 30px;
          height: 30px;
          border-radius: 9px;
          color: #94a3b8;
          background: rgba(59,130,246,.08);
        }

        .aj-market-stat-icon.is-positive {
          color: #34d399;
          background: rgba(16,185,129,.10);
        }

        .aj-market-stat-icon.is-negative {
          color: #fb7185;
          background: rgba(244,63,94,.10);
        }

        .aj-market-stat-icon.is-neutral {
          color: #94a3b8;
          background: rgba(148,163,184,.08);
        }

        .aj-market-analysis-direction {
          display: grid;
          grid-template-columns: minmax(175px, .9fr) minmax(0, 1.4fr);
          align-items: center;
          gap: 14px;
          margin-top: auto;
          padding: 14px;
          border: 1px solid rgba(96,165,250,.20);
          border-radius: 13px;
          background: rgba(2,6,23,.32);
          min-width: 0;
          box-sizing: border-box;
        }

        .aj-market-direction-main {
          min-width: 0;
        }

        .aj-market-direction-signal {
          display: flex;
          align-items: center;
          gap: 9px;
          margin-top: 8px;
          font-size: clamp(17px, 1.6vw, 25px);
          line-height: 1.2;
          font-weight: 900;
          overflow-wrap: anywhere;
        }

        .aj-market-direction-signal svg {
          flex-shrink: 0;
        }

        .aj-market-direction-details {
          display: flex;
          flex-direction: column;
          gap: 7px;
          min-width: 0;
          font-size: 11px;
        }

        .aj-market-direction-row {
          display: flex;
          align-items: flex-start;
          justify-content: space-between;
          gap: 10px;
        }

        .aj-market-direction-row > span {
          color: #94a3b8;
        }

        .aj-market-direction-row > strong {
          text-align: right;
        }

        .aj-market-direction-reason {
          color: #94a3b8;
          font-size: 10px;
          line-height: 1.45;
          overflow-wrap: anywhere;
        }

        .aj-market-direction-note {
          grid-column: 1 / -1;
          margin-top: -3px;
          color: #8190a8;
          font-size: 9px;
          line-height: 1.4;
        }

        /* balanced two-panel layout */
        .aj-home .aj-market-analysis-direction {
          display: grid !important;
          grid-template-columns: minmax(260px, .78fr) minmax(0, 1.22fr) !important;
          align-items: stretch !important;
          gap: 10px !important;
          margin-top: 12px !important;
          padding: 0 !important;
          border: 0 !important;
          background: transparent !important;
          min-width: 0 !important;
        }
        .aj-home .aj-market-direction-main,
        .aj-home .aj-market-direction-details {
          min-width: 0 !important;
          min-height: 190px !important;
          height: 100% !important;
          box-sizing: border-box !important;
          border: 1px solid rgba(59,130,246,.62) !important;
          border-radius: 17px !important;
          background: rgba(5,14,32,.78) !important;
          padding: 14px 16px !important;
        }
        .aj-home .aj-market-direction-main {
          display: flex !important;
          flex-direction: column !important;
          align-items: center !important;
          justify-content: center !important;
          gap: 12px !important;
          text-align: center !important;
        }
        .aj-home #aj-market-analysis-run {
          align-self: center !important;
          justify-content: center !important;
          min-height: 42px !important;
          padding: 8px 20px !important;
          font-size: 14px !important;
          white-space: nowrap !important;
        }
        .aj-home .aj-market-direction-main .aj-eyebrow {
          width: 100% !important;
          text-align: center !important;
          font-size: 12px !important;
          letter-spacing: .13em !important;
          color: #60c8ff !important;
        }
        .aj-home .aj-market-direction-signal {
          display: flex !important;
          align-items: center !important;
          justify-content: center !important;
          gap: 10px !important;
          width: 100% !important;
          margin: 0 !important;
          font-size: clamp(14px, 1.2vw, 19px) !important;
          line-height: 1.2 !important;
          white-space: nowrap !important;
          overflow-wrap: normal !important;
          text-align: center !important;
        }
        .aj-home .aj-market-direction-signal span { white-space: nowrap !important; }
        .aj-home .aj-market-direction-details {
          display: flex !important;
          flex-direction: column !important;
          justify-content: flex-start !important;
          gap: 12px !important;
          font-size: 13px !important;
          padding: 18px 20px !important;
        }
        .aj-home .aj-market-direction-row { font-size: 14px !important; }
        .aj-home .aj-market-direction-reason {
          font-size: 13px !important;
          line-height: 1.55 !important;
          overflow-wrap: anywhere !important;
        }
        .aj-home .aj-market-direction-note {
          margin-top: auto !important;
          font-size: 10px !important;
          line-height: 1.4 !important;
        }
        .aj-home.aj-theme-light .aj-market-direction-main,
        .aj-home.aj-theme-light .aj-market-direction-details {
          background: #eff6ff !important;
          border-color: #93c5fd !important;
        }
        @media (max-width: 760px) {
          .aj-home .aj-market-analysis-direction {
            grid-template-columns: minmax(0, 1fr) !important;
          }
          .aj-home .aj-market-direction-main,
          .aj-home .aj-market-direction-details {
            min-height: 160px !important;
          }
          .aj-home .aj-market-direction-signal { white-space: normal !important; }
          .aj-home .aj-market-direction-signal span { white-space: normal !important; }
        }

        @media (max-width: 1100px) {
          .aj-home .aj-grid {
            grid-template-columns: minmax(0, 1fr) !important;
          }

          .aj-home .aj-hero-heading-row {
            flex-wrap: wrap !important;
          }

          .aj-home .aj-hero-account-actions {
            width: 100% !important;
            max-width: 100% !important;
          }

          .aj-home .aj-market-analysis-card {
            height: auto !important;
          }
        }

        @media (max-width: 650px) {
          .aj-home .aj-hero-account-actions {
            grid-template-columns: minmax(0, 1fr) !important;
          }

          .aj-market-analysis-direction {
            grid-template-columns: minmax(0, 1fr);
          }
        }

        /* Extend the chart to the inside edges of the Market Analysis panel. */
        .aj-home .aj-market-analysis-card .aj-home-chart {
          position: relative !important;
          width: calc(100% + 32px) !important;
          max-width: none !important;
          margin-left: -16px !important;
          margin-right: -16px !important;
          box-sizing: border-box !important;
          min-width: 0 !important;
        }

        .aj-home .aj-market-analysis-card .aj-home-chart > div {
          width: 100% !important;
          max-width: 100% !important;
          min-width: 0 !important;
          box-sizing: border-box !important;
        }

        /* Compact the embedded AJ Institutional Dashboard's grid row. */
        .aj-home .aj-market-analysis-card .aj-home-chart
        [style*="grid-template-columns"] {
          width: 100% !important;
          max-width: 100% !important;
          min-width: 0 !important;
          box-sizing: border-box !important;
        }

        .aj-home .aj-market-analysis-card .aj-home-chart
        [style*="grid-template-columns"] > div {
          min-width: 0 !important;
          max-width: 100% !important;
          box-sizing: border-box !important;
          padding-left: 3px !important;
          padding-right: 3px !important;
          overflow: hidden !important;
        }

        .aj-home .aj-market-analysis-card .aj-home-chart
        [style*="grid-template-columns"] > div * {
          min-width: 0 !important;
          max-width: 100% !important;
          font-size: clamp(8px, .65vw, 10px) !important;
          line-height: 1.2 !important;
          white-space: normal !important;
          overflow-wrap: anywhere !important;
          word-break: normal !important;
          box-sizing: border-box !important;
        }

        /* Apply equivalent compact spacing if the dashboard uses a table. */
        .aj-home .aj-market-analysis-card .aj-home-chart table {
          width: 100% !important;
          max-width: 100% !important;
          table-layout: fixed !important;
          border-collapse: collapse !important;
        }

        .aj-home .aj-market-analysis-card .aj-home-chart th,
        .aj-home .aj-market-analysis-card .aj-home-chart td {
          min-width: 0 !important;
          padding: 4px 3px !important;
          font-size: clamp(8px, .65vw, 10px) !important;
          line-height: 1.2 !important;
          white-space: normal !important;
          overflow-wrap: anywhere !important;
          word-break: normal !important;
          box-sizing: border-box !important;
        }

        /* Make ANALYSIS UNAVAILABLE compact enough to stay on one line. */
        .aj-home .aj-market-direction-signal.is-unavailable {
          display: flex !important;
          align-items: center !important;
          gap: 6px !important;
          font-size: 13px !important;
          line-height: 1.25 !important;
          white-space: nowrap !important;
          overflow-wrap: normal !important;
          word-break: normal !important;
        }

        .aj-home .aj-market-direction-signal.is-unavailable svg {
          display: none !important;
        }

        @media (max-width: 1100px) {
          .aj-home .aj-market-analysis-card .aj-home-chart {
            width: 100% !important;
            margin-left: 0 !important;
            margin-right: 0 !important;
          }
        }

        @media (max-width: 650px) {
          .aj-home .aj-market-direction-signal.is-unavailable {
            font-size: 12px !important;
            white-space: normal !important;
          }
        }

        /* Keep the execution side wider and its summary values on one line. */
        @media (min-width: 1101px) {
          .aj-home .aj-grid {
            grid-template-columns: minmax(0, .9fr) minmax(0, 1.1fr) !important;
            gap: 14px !important;
          }
        }

        .aj-home .aj-option-execution-card {
          min-width: 0 !important;
          padding: 12px !important;
        }
        .aj-home .aj-option-execution-card .aj-card-header { margin-bottom: 10px !important; }
        .aj-home .aj-option-summary { gap: 6px !important; }
        .aj-home .aj-option-field { min-width: 0; padding: 5px !important; }
        .aj-home .aj-option-field span { white-space: nowrap; font-size: 6px !important; }
        .aj-home .aj-mentor-preview-meta > * { white-space: nowrap; }
.aj-topbar {
  position: sticky !important;
  top: 0 !important;
  z-index: 10001 !important;
  isolation: isolate;
  border-bottom: 1px solid #1d304b !important;
  background: linear-gradient(105deg,#050b17,#071326 58%,#071020) !important;
  backdrop-filter: none !important;
}
.aj-topbar .aj-topbar-inner {
  width: 100% !important;
  max-width: none !important;
  min-height: 94px !important;
  display: grid !important;
  grid-template-columns: minmax(245px,1.1fr) minmax(390px,1.5fr) auto !important;
  align-items: center !important;
  gap: 20px !important;
  padding: 12px 22px !important;
  box-sizing: border-box !important;
}
.aj-topbar .aj-brand { min-width: 0 !important; gap: 13px !important; }
.aj-topbar .aj-brand-mark {
  width: 48px !important; height: 48px !important; flex: 0 0 48px !important;
  border: 1px solid rgba(113,165,255,.4) !important; border-radius: 14px !important;
  background: linear-gradient(140deg,#0878ff,#3657f5 60%,#6b43f4) !important;
  box-shadow: 0 7px 24px rgba(16,91,245,.2) !important;
}
.aj-topbar .aj-brand-title { font-size: 17px !important; line-height: 1.1 !important; font-weight: 800 !important; letter-spacing: -.35px !important; }
.aj-topbar .aj-brand-sub { color: #91a8c7 !important; font-size: 11px !important; line-height: 1.25 !important; }
.aj-topbar .aj-feed-tabs { min-width: 0 !important; gap: 9px !important; }
.aj-topbar .aj-feed-tab {
  min-width: 104px !important; min-height: 58px !important; display: flex !important;
  flex-direction: column !important; align-items: center !important; justify-content: center !important;
  gap: 5px !important; padding: 8px 11px !important; border: 1px solid #1d304b !important;
  border-radius: 14px !important; background: rgba(8,24,45,.88) !important; color: #91a8c7 !important;
  box-shadow: none !important; transform: none !important;
}
.aj-topbar .aj-feed-tab.active {
  color: #f2f7ff !important; border-color: #286ee8 !important;
  background: linear-gradient(145deg,rgba(20,61,128,.55),rgba(8,24,45,.92)) !important;
  box-shadow: inset 0 0 0 1px rgba(39,111,242,.12) !important;
}
.aj-topbar .aj-feed-name { font-size: 11px !important; font-weight: 800 !important; }
.aj-topbar .aj-feed-status { margin-top: 0 !important; font-size: 10px !important; }
.aj-topbar .aj-top-actions { gap: 9px !important; }
.aj-topbar .aj-icon-button {
  width: 46px !important; height: 46px !important; border: 1px solid #1d304b !important;
  border-radius: 14px !important; color: #91a8c7 !important; background: rgba(8,24,45,.72) !important;
}
.aj-topbar .aj-icon-button[aria-label="Account profile"] {
  color: #fff !important;
  background: linear-gradient(140deg,#125ff3,#7544ef) !important;
  border-color: rgba(91,132,255,.55) !important;
}
/* Keep chart controls below the shared fixed/sticky header; hide the old page-level home shortcut if present. */
.aj-charts-workspace [aria-label="Back to AlgoHome"],
.aj-charts-workspace [title="Back to AlgoHome"],
.aj-charts-workspace .back-to-algohome,
.aj-charts-workspace .aj-back-to-home { display: none !important; }
@media (max-width: 1050px) {
  .aj-topbar .aj-topbar-inner { grid-template-columns: 1fr auto !important; }
  .aj-topbar .aj-feed-tabs { grid-column: 1 / -1; grid-row: 2; flex-wrap: wrap; }
  .aj-topbar .aj-top-actions { grid-column: 2; grid-row: 1; }
}
@media (max-width: 560px) {
  .aj-topbar .aj-topbar-inner { padding: 10px 12px !important; gap: 10px !important; }
  .aj-topbar .aj-brand-mark { width: 40px !important; height: 40px !important; flex-basis: 40px !important; }
  .aj-topbar .aj-feed-tab { min-width: 82px !important; }
  .aj-topbar .aj-icon-button { width: 38px !important; height: 38px !important; }
}
 */

  /* keep AlgoHome's existing live status/profile handlers, restyle its frame. */
  .aj-topbar {
    position: sticky !important;
    top: 0 !important;
    z-index: 10001 !important;
    isolation: isolate;
    border-bottom: 1px solid #1d304b !important;
    background: linear-gradient(105deg,#050b17,#071326 58%,#071020) !important;
    backdrop-filter: none !important;
  }
  .aj-topbar .aj-topbar-inner {
    width: 100% !important;
    max-width: none !important;
    min-height: 94px !important;
    display: grid !important;
    grid-template-columns: minmax(245px,1.1fr) minmax(390px,1.5fr) auto !important;
    align-items: center !important;
    gap: 20px !important;
    padding: 12px 22px !important;
    box-sizing: border-box !important;
  }
  .aj-topbar .aj-brand { min-width: 0 !important; gap: 13px !important; }
  .aj-topbar .aj-brand-mark {
    width: 48px !important; height: 48px !important; flex: 0 0 48px !important;
    border: 1px solid rgba(113,165,255,.4) !important; border-radius: 14px !important;
    background: linear-gradient(140deg,#0878ff,#3657f5 60%,#6b43f4) !important;
    box-shadow: 0 7px 24px rgba(16,91,245,.2) !important;
  }
  .aj-topbar .aj-brand-title { font-size: 17px !important; line-height: 1.1 !important; font-weight: 800 !important; letter-spacing: -.35px !important; }
  .aj-topbar .aj-brand-sub { color: #91a8c7 !important; font-size: 11px !important; line-height: 1.25 !important; }
  .aj-topbar .aj-feed-tabs { min-width: 0 !important; gap: 9px !important; }
  .aj-topbar .aj-feed-tab {
    min-width: 104px !important; min-height: 58px !important; display: flex !important;
    flex-direction: column !important; align-items: center !important; justify-content: center !important;
    gap: 5px !important; padding: 8px 11px !important; border: 1px solid #1d304b !important;
    border-radius: 14px !important; background: rgba(8,24,45,.88) !important; color: #91a8c7 !important;
    box-shadow: none !important; transform: none !important;
  }
  .aj-topbar .aj-feed-tab.active {
    color: #f2f7ff !important; border-color: #286ee8 !important;
    background: linear-gradient(145deg,rgba(20,61,128,.55),rgba(8,24,45,.92)) !important;
    box-shadow: inset 0 0 0 1px rgba(39,111,242,.12) !important;
  }
  .aj-topbar .aj-feed-name { font-size: 11px !important; font-weight: 800 !important; }
  .aj-topbar .aj-feed-status { margin-top: 0 !important; font-size: 10px !important; }
  .aj-topbar .aj-top-actions { gap: 9px !important; }
  .aj-topbar .aj-icon-button {
    width: 46px !important; height: 46px !important; border: 1px solid #1d304b !important;
    border-radius: 14px !important; color: #91a8c7 !important; background: rgba(8,24,45,.72) !important;
  }
  @media (max-width: 1050px) {
    .aj-topbar .aj-topbar-inner { grid-template-columns: 1fr auto !important; }
    .aj-topbar .aj-feed-tabs { grid-column: 1 / -1; grid-row: 2; flex-wrap: wrap; }
    .aj-topbar .aj-top-actions { grid-column: 2; grid-row: 1; }
  }
  @media (max-width: 560px) {
    .aj-topbar .aj-topbar-inner { padding: 10px 12px !important; gap: 10px !important; }
    .aj-topbar .aj-brand-mark { width: 40px !important; height: 40px !important; flex-basis: 40px !important; }
    .aj-topbar .aj-feed-tab { min-width: 82px !important; }
    .aj-topbar .aj-icon-button { width: 38px !important; height: 38px !important; }
  }

  .aj-live-signals-embedded-chart {
    position: relative;
    z-index: 0;
  }

  /* align AlgoHome top frame with shared master header */
  .aj-topbar {
    position: sticky !important;
    top: 0 !important;
    z-index: 10050 !important;
    background: linear-gradient(105deg,#050b17,#071326 58%,#071020) !important;
    border-bottom: 1px solid #1d304b !important;
    backdrop-filter: none !important;
  }
  .aj-topbar .aj-topbar-inner {
    width: 100% !important;
    max-width: none !important;
    min-height: 94px !important;
    display: grid !important;
    grid-template-columns: minmax(220px,1fr) minmax(390px,1.5fr) auto !important;
    gap: 20px !important;
    padding: 12px 22px !important;
  }
  .aj-topbar .aj-brand { min-width: 0 !important; gap: 13px !important; }
  .aj-topbar .aj-brand-mark {
    width: 48px !important; height: 48px !important; flex: 0 0 48px !important;
    display: grid !important; place-items: center !important; border-radius: 14px !important;
    background: linear-gradient(140deg,#0878ff,#3657f5 60%,#6b43f4) !important;
    border: 1px solid rgba(113,165,255,.4) !important; box-shadow: 0 7px 24px rgba(16,91,245,.2) !important;
  }
  .aj-topbar .aj-brand-title { color:#f2f7ff !important; font-size:17px !important; font-weight:800 !important; }
  .aj-topbar .aj-brand-sub { color:#91a8c7 !important; font-size:11px !important; }
  .aj-topbar .aj-feed-tabs { display:flex !important; justify-content:center !important; gap:9px !important; min-width:0 !important; }
  .aj-topbar .aj-feed-tab {
    min-width:104px !important; min-height:58px !important; display:grid !important;
    grid-template-columns:28px auto !important; grid-template-rows:1fr !important; align-items:center !important;
    justify-content:center !important; gap:8px !important; padding:8px 11px !important;
    color:#f2f7ff !important; background:rgba(8,24,45,.88) !important;
    border:1px solid #1d304b !important; border-radius:14px !important; text-align:left !important;
  }
  .aj-topbar .aj-feed-tab::before {
    grid-column:1; grid-row:1; width:28px; height:28px; display:grid; place-items:center;
    border-radius:8px; font-size:10px; font-weight:900; color:#fff; background:#112b4a;
    content:"";
  }
  .aj-topbar .aj-feed-tab[data-broker="fyers"]::before { content:"F"; font-size:17px; font-style:italic; background:#1775f8; }
  .aj-topbar .aj-feed-tab[data-broker="indstocks"]::before { content:"IND"; color:#31d59a; background:#102c2b; }
  .aj-topbar .aj-feed-tab[data-broker="dhan"]::before { content:"Dhan"; color:#22d3ee; background:#0e2a33; }
  /* AJ_BROKER_ORCHESTRATOR:5-brokers */ .aj-topbar .aj-feed-tabs:has(> :nth-child(5)) .aj-feed-tab { min-width:0 !important; padding-inline:7px !important; gap:6px !important; }
  .aj-topbar .aj-feed-tab[data-broker="aliceblue"]::before { content:"AB"; color:#8fc4ff; background:#152a48; }
  .aj-topbar .aj-feed-tab[data-broker="zerodha"]::before { content:"kite"; color:#ff9e49; background:#33251b; }
  .aj-topbar .aj-feed-tab .aj-feed-name { grid-column:2; grid-row:1; color:#f2f7ff !important; font-size:11px !important; font-weight:800 !important; }
  .aj-topbar .aj-feed-tab .aj-feed-status { grid-column:2; grid-row:1; align-self:end; margin-top:20px !important; color:#91a8c7 !important; font-size:10px !important; }
  .aj-topbar .aj-feed-tab.active { border-color:#286ee8 !important; background:linear-gradient(145deg,rgba(20,61,128,.55),rgba(8,24,45,.92)) !important; box-shadow:inset 0 0 0 1px rgba(39,111,242,.12) !important; }
  .aj-topbar .aj-top-actions { gap:8px !important; }
  .aj-topbar .aj-icon-button {
    width:43px !important; height:43px !important; display:grid !important; place-items:center !important;
    color:#c5d4ea !important; background:rgba(10,22,41,.85) !important;
    border:1px solid #1d304b !important; border-radius:12px !important;
  }
  @media(max-width:1180px) {
    .aj-topbar .aj-topbar-inner { grid-template-columns:minmax(210px,1fr) auto !important; }
    .aj-topbar .aj-feed-tabs { grid-column:1/-1 !important; grid-row:2 !important; justify-content:flex-start !important; flex-wrap:wrap !important; }
    .aj-topbar .aj-top-actions { grid-column:2 !important; grid-row:1 !important; }
  }
  @media(max-width:760px) {
    .aj-topbar .aj-topbar-inner { grid-template-columns:1fr !important; padding:12px !important; }
    .aj-topbar .aj-top-actions,.aj-topbar .aj-feed-tabs { grid-column:1 !important; grid-row:auto !important; }
    .aj-topbar .aj-feed-tabs { display:grid !important; grid-template-columns:repeat(2,minmax(0,1fr)) !important; }
    .aj-topbar .aj-feed-tab { min-width:0 !important; }
  }
  .aj-account-dashboard { width: 100%; box-sizing: border-box; }
  @media (max-width: 1000px) {
    .aj-account-dashboard { grid-template-columns: repeat(2, minmax(0, 1fr)) !important; }
  }
  @media (max-width: 560px) {
    .aj-account-dashboard { grid-template-columns: minmax(0, 1fr) !important; }

  .aj-home.aj-theme-light .aj-trade-gates-panel {
    background: #DDF4FD !important;
    border-color: #B9E7F8 !important;
    box-shadow: 0 3px 10px rgba(16, 42, 86, .06) !important;
  }

  .aj-home.aj-theme-light .aj-trade-gates-panel > div:first-child > div > span,
  .aj-home.aj-theme-light .aj-trade-gates-panel > div:nth-child(2) > span {
    color: #102A56 !important;
  }

  .aj-home.aj-theme-light .aj-trade-gates-panel > div > button[role="switch"] {
    background: #F0FAFE !important;
    color: #102A56 !important;
    border-color: #B9E7F8 !important;
  }

  .aj-home.aj-theme-light .aj-topbar .aj-icon-button[aria-label="Account profile"] {
    color: #102A56 !important;
    background: #FFFFFF !important;
    border: 1px solid #CBD5E1 !important;
    box-shadow: none !important;
  }

  .aj-home.aj-theme-light .aj-topbar .aj-icon-button[aria-label="Account profile"]:hover {
    background: #F0FAFE !important;
    border-color: #B9E7F8 !important;
  }

  .aj-home.aj-theme-light .aj-market-analysis-direction {
    background: #EFF6FF !important;
    background-color: #EFF6FF !important;
    border-color: #CFE3F8 !important;
    color: #102A56 !important;
    opacity: 1 !important;
  }

  .aj-home.aj-theme-light .aj-market-analysis-direction .aj-eyebrow,
  .aj-home.aj-theme-light .aj-market-analysis-direction .aj-market-direction-row,
  .aj-home.aj-theme-light .aj-market-analysis-direction .aj-market-direction-row span,
  .aj-home.aj-theme-light .aj-market-analysis-direction .aj-market-direction-details {
    color: #526987 !important;
  }

  .aj-home.aj-theme-light .aj-market-analysis-direction .aj-market-direction-signal {
    color: #102A56 !important;
  }

  .aj-home.aj-theme-light .aj-market-analysis-direction .aj-market-direction-signal.is-unavailable {
    color: #102A56 !important;
  }

  .aj-home.aj-theme-light .aj-market-analysis-direction,
  .aj-home.aj-theme-light .aj-market-analysis-direction * {
    color: #102A56 !important;
  }

  .aj-home.aj-theme-light .aj-market-analysis-direction {
    background: #EFF6FF !important;
    background-color: #EFF6FF !important;
    border-color: #CFE3F8 !important;
    opacity: 1 !important;
  }

  .aj-home.aj-theme-light .aj-market-analysis-direction .aj-market-direction-signal {
    color: #102A56 !important;
  }

        /* Only the analysis panels retain outlines; pipeline stages remain borderless and evenly sized. */
        .aj-home .aj-pipeline-card,
        .aj-home .aj-targets-card {
          border: 0 !important;
          outline: 0 !important;
          box-shadow: none !important;
          background: transparent !important;
          border-radius: 0 !important;
          padding: 12px 8px !important;
        }
        .aj-home .aj-execution-lower-grid {
          grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) !important;
          gap: 8px !important;
          align-items: stretch !important;
        }
        .aj-home .aj-pipeline-steps {
          display: grid !important;
          grid-template-columns: repeat(4, minmax(0, 1fr)) !important;
          gap: 7px !important;
          align-items: stretch !important;
        }
        .aj-home .aj-pipeline-step {
          min-width: 0 !important;
          width: 100% !important;
          box-sizing: border-box !important;
          padding: 8px 2px !important;
          gap: 6px !important;
        }
        .aj-home .aj-pipeline-label,
        .aj-home .aj-pipeline-step strong {
          display: block !important;
          width: 100% !important;
          min-width: 0 !important;
          max-width: 100% !important;
          white-space: nowrap !important;
          overflow: hidden !important;
          text-overflow: ellipsis !important;
          overflow-wrap: normal !important;
          word-break: normal !important;
          text-align: center !important;
          line-height: 1.2 !important;
        }
        .aj-home .aj-pipeline-label { font-size: 9px !important; }
        .aj-home .aj-pipeline-step strong { font-size: 8px !important; }
        @media (max-width: 760px) {
          .aj-home .aj-execution-lower-grid {
            grid-template-columns: minmax(0, 1fr) !important;
          }
        }

        .aj-home .aj-chart-toolbar {
          width: 100%;
          min-width: 0;
        }
        .aj-home .aj-instrument-search-label {
          margin: 0 0 5px 1px;
          color: #74839b;
          font-size: 8px;
          line-height: 1;
          font-weight: 800;
          letter-spacing: .02em;
          text-transform: uppercase;
        }
        .aj-home .aj-search-topline {
          grid-template-columns: minmax(0, calc(100% - 183px)) 42px 77px 42px !important;
          gap: 6px !important;
          align-items: center !important;
        }
        .aj-home .aj-search-topline .aj-search-input-wrap,
        .aj-home .aj-timeframe-icon,
        .aj-home .aj-timeframe-control,
        .aj-home .aj-timeframe-wrap {
          height: 42px !important;
          min-height: 42px !important;
          box-sizing: border-box !important;
        }
        .aj-home .aj-timeframe-icon { width: 42px !important; }
        .aj-home .aj-timeframe-wrap { width: 77px !important; }
        .aj-home .aj-timeframe-control { width: 77px !important; max-width: 77px !important; padding: 0 7px !important; }
        .aj-home .aj-search-topline > :last-child {
          width: 42px !important;
          height: 42px !important;
          min-width: 42px !important;
        }
        .aj-home .aj-search-categories {
          width: calc(100% - 183px) !important;
          max-width: calc(100% - 183px) !important;
          margin-top: 4px !important;
          padding-top: 0 !important;
          display: flex !important;
          flex-wrap: wrap !important;
          justify-content: center !important;
          align-items: center !important;
          gap: 6px !important;
        }
        .aj-home .aj-search-categories > button {
          padding: 7px 12px !important;
          min-height: 34px !important;
          white-space: nowrap !important;
        }
        .aj-home .aj-execution-lower-grid {
          grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) !important;
          gap: 6px !important;
          align-items: stretch !important;
        }
        .aj-home .aj-pipeline-card,
        .aj-home .aj-targets-card {
          min-width: 0 !important;
          padding: 10px 5px !important;
          border: 0 !important;
          outline: 0 !important;
          box-shadow: none !important;
          background: transparent !important;
        }
        .aj-home .aj-pipeline-steps {
          grid-template-columns: repeat(4, minmax(0, 1fr)) !important;
          gap: 4px !important;
        }
        .aj-home .aj-pipeline-step {
          min-width: 0 !important;
          padding: 7px 1px !important;
          gap: 5px !important;
        }
        .aj-home .aj-pipeline-step:not(:last-child)::after { right: -7px !important; font-size: 12px !important; }
        .aj-home .aj-pipeline-label,
        .aj-home .aj-pipeline-step strong {
          display: block !important;
          width: 100% !important;
          min-width: 0 !important;
          max-width: 100% !important;
          white-space: nowrap !important;
          overflow: hidden !important;
          text-overflow: clip !important;
          overflow-wrap: normal !important;
          word-break: normal !important;
          text-align: center !important;
          line-height: 1.2 !important;
        }
        .aj-home .aj-pipeline-label { font-size: 9px !important; }
        .aj-home .aj-pipeline-step strong { font-size: 7.5px !important; letter-spacing: -.02em !important; }
        .aj-home .aj-targets-compact .aj-target {
          display: grid !important;
          grid-template-columns: minmax(0, 1fr) auto !important;
          justify-content: initial !important;
          align-items: center !important;
          gap: 5px !important;
          padding: 6px 5px !important;
          min-width: 0 !important;
        }
        .aj-home .aj-targets-compact .aj-target > span:last-child {
          justify-self: end !important;
          white-space: nowrap !important;
          text-align: right !important;
        }
        .aj-home .aj-targets-compact .aj-target-name {
          min-width: 0 !important;
          white-space: nowrap !important;
        }
        .aj-home .aj-trade-setup-card {
          display: block !important;
          width: 100% !important;
          max-width: none !important;
          min-width: 0 !important;
          box-sizing: border-box !important;
          margin: 16px 0 0 !important;
          grid-column: 1 / -1 !important;
        }
        @media (max-width: 760px) {
          .aj-home .aj-search-topline { grid-template-columns: minmax(0, calc(100% - 173px)) 40px 74px 40px !important; gap: 5px !important; }
          .aj-home .aj-search-categories { width: calc(100% - 173px) !important; max-width: calc(100% - 173px) !important; }
          .aj-home .aj-execution-lower-grid { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) !important; }
          .aj-home .aj-pipeline-step strong { font-size: 7px !important; }
        }
        @media (max-width: 520px) {
          .aj-home .aj-execution-lower-grid { grid-template-columns: minmax(0, 1fr) !important; }
          .aj-home .aj-search-categories { width: 100% !important; max-width: 100% !important; justify-content: flex-start !important; }
        }

        .aj-home .aj-pipeline-card {
          display: flex !important;
          flex-direction: column !important;
          min-width: 0 !important;
          gap: 10px !important;
        }
        .aj-home .aj-lifecycle-inline {
          display: block !important;
          width: 100% !important;
          min-width: 0 !important;
          margin-top: 2px !important;
          padding-top: 9px !important;
          border-top: 1px solid rgba(96,165,250,.14) !important;
        }
        .aj-home .aj-lifecycle-inline .aj-lifecycle-track {
          display: grid !important;
          grid-template-columns: repeat(5, minmax(0, 1fr)) !important;
          gap: 5px !important;
        }
        .aj-home .aj-lifecycle-inline .aj-lifecycle-stage {
          min-width: 0 !important;
          padding: 7px 3px !important;
        }
        .aj-home .aj-signal-breakdown-card {
          display: block !important;
          width: 100% !important;
          max-width: none !important;
          min-width: 0 !important;
          box-sizing: border-box !important;
          margin: 12px 0 0 !important;
          grid-column: 1 / -1 !important;
        }
        .aj-home .aj-signal-breakdown-card > div[style*="grid"] {
          display: grid !important;
          grid-template-columns: repeat(4, minmax(0, 1fr)) !important;
          gap: 9px !important;
        }
        .aj-home [data-aj-market-analysis-technical-log="true"] {
          width: 100% !important;
          max-width: none !important;
          margin: 10px 0 0 !important;
        }
        @media (max-width: 760px) {
          .aj-home .aj-signal-breakdown-card > div[style*="grid"] {
            grid-template-columns: repeat(2, minmax(0, 1fr)) !important;
          }
        }

        /* one authoritative instrument toolbar */
        /* both headings use identical typography. */
        .aj-home .aj-toolbar-label {
          display: block !important;
          margin: 0 !important;
          padding: 0 !important;
          color: #74839b !important;
          font-family: inherit !important;
          font-size: 8px !important;
          line-height: 1 !important;
          font-weight: 800 !important;
          letter-spacing: .02em !important;
          text-transform: uppercase !important;
          white-space: nowrap !important;
        }
        .aj-home .aj-instrument-search-label {
          margin: 0 0 5px 1px !important;
        }
        .aj-home .aj-search-topline {
          display: grid !important;
          /* Search field takes the remaining toolbar width; the other controls stay fixed. */
          grid-template-columns: minmax(0, 1fr) 42px 74px 42px !important;
          column-gap: 6px !important;
          row-gap: 0 !important;
          align-items: center !important;
          justify-content: start !important;
          width: 100% !important;
          min-width: 0 !important;
        }
        .aj-home .aj-search-topline > .aj-search-input-wrap {
          width: 100% !important;
          min-width: 0 !important;
          height: 42px !important;
          min-height: 42px !important;
          max-height: 42px !important;
          box-sizing: border-box !important;
          align-self: center !important;
        }
        .aj-home .aj-search-topline > .aj-search-input-wrap .aj-search-input {
          height: 100% !important;
          min-height: 0 !important;
          box-sizing: border-box !important;
        }
        .aj-home .aj-search-topline > .aj-timeframe-icon {
          display: grid !important;
          place-items: center !important;
          width: 42px !important;
          min-width: 42px !important;
          max-width: 42px !important;
          height: 42px !important;
          min-height: 42px !important;
          max-height: 42px !important;
          box-sizing: border-box !important;
          align-self: center !important;
        }
        .aj-home .aj-search-topline > .aj-timeframe-wrap {
          display: block !important;
          position: relative !important;
          width: 74px !important;
          min-width: 74px !important;
          max-width: 74px !important;
          height: 42px !important;
          min-height: 42px !important;
          max-height: 42px !important;
          align-self: center !important;
          color: #74839b !important;
          font-size: 8px !important;
          line-height: 1 !important;
          font-weight: 800 !important;
          letter-spacing: .02em !important;
          text-transform: uppercase !important;
        }
        .aj-home .aj-search-topline > .aj-timeframe-wrap > span {
          position: absolute !important;
          left: 0 !important;
          bottom: calc(100% + 3px) !important;
          color: #74839b !important;
          font-size: 8px !important;
          line-height: 1 !important;
          font-weight: 800 !important;
          letter-spacing: .02em !important;
          text-transform: uppercase !important;
          white-space: nowrap !important;
        }
        .aj-home .aj-search-topline > .aj-timeframe-wrap > .aj-timeframe-control {
          display: block !important;
          width: 74px !important;
          min-width: 74px !important;
          max-width: 74px !important;
          height: 42px !important;
          min-height: 42px !important;
          max-height: 42px !important;
          box-sizing: border-box !important;
          padding: 0 7px !important;
        }
        .aj-home .aj-search-topline > :last-child {
          display: flex !important;
          align-items: center !important;
          justify-content: center !important;
          width: 42px !important;
          min-width: 42px !important;
          max-width: 42px !important;
          height: 42px !important;
          min-height: 42px !important;
          max-height: 42px !important;
          align-self: center !important;
          box-sizing: border-box !important;
          padding: 0 !important;
        }
        .aj-home .aj-search-topline > :last-child button,
        .aj-home .aj-search-topline > :last-child [role="button"] {
          display: grid !important;
          place-items: center !important;
          width: 42px !important;
          min-width: 42px !important;
          max-width: 42px !important;
          height: 42px !important;
          min-height: 42px !important;
          max-height: 42px !important;
          box-sizing: border-box !important;
          padding: 0 !important;
          margin: 0 !important;
        }
        .aj-home .aj-search-topline > :last-child svg {
          width: 18px !important;
          height: 18px !important;
          max-width: 18px !important;
          max-height: 18px !important;
        }
        .aj-home .aj-search-categories {
          display: flex !important;
          justify-content: center !important;
          align-items: center !important;
          flex-wrap: wrap !important;
          /* Match the first grid track exactly: search field only, excluding timer/timeframe/chart controls. */
          width: calc(100% - 176px) !important;
          max-width: calc(100% - 176px) !important;
          margin: 4px 0 0 0 !important;
          padding-top: 0 !important;
          gap: 6px !important;
        }
        .aj-home .aj-search-categories > button {
          white-space: nowrap !important;
        }
        @media (max-width: 760px) {
          .aj-home .aj-search-topline {
            grid-template-columns: minmax(0, 1fr) 38px 68px 38px !important;
            column-gap: 5px !important;
          }
          .aj-home .aj-search-topline > .aj-timeframe-icon,
          .aj-home .aj-search-topline > :last-child,
          .aj-home .aj-search-topline > :last-child button,
          .aj-home .aj-search-topline > :last-child [role="button"] {
            width: 38px !important;
            min-width: 38px !important;
            max-width: 38px !important;
            height: 42px !important;
            min-height: 42px !important;
            max-height: 42px !important;
          }
          .aj-home .aj-search-topline > .aj-timeframe-wrap,
          .aj-home .aj-search-topline > .aj-timeframe-wrap > .aj-timeframe-control {
            width: 68px !important;
            min-width: 68px !important;
            max-width: 68px !important;
          }
          .aj-home .aj-search-categories {
            /* Exact first grid track: search field only. */
            width: calc(100% - 159px) !important;
            max-width: calc(100% - 159px) !important;
            justify-content: center !important;
          }
        }
        @media (max-width: 420px) {
          .aj-home .aj-search-topline {
            grid-template-columns: minmax(0, 1fr) 34px 62px 34px !important;
            column-gap: 4px !important;
          }
          .aj-home .aj-search-topline > .aj-timeframe-icon,
          .aj-home .aj-search-topline > :last-child,
          .aj-home .aj-search-topline > :last-child button,
          .aj-home .aj-search-topline > :last-child [role="button"] {
            width: 34px !important;
            min-width: 34px !important;
            max-width: 34px !important;
          }
          .aj-home .aj-search-topline > .aj-timeframe-wrap,
          .aj-home .aj-search-topline > .aj-timeframe-wrap > .aj-timeframe-control {
            width: 62px !important;
            min-width: 62px !important;
            max-width: 62px !important;
          }
          .aj-home .aj-search-categories {
            /* Exact first grid track: search field only. */
            width: calc(100% - 142px) !important;
            max-width: calc(100% - 142px) !important;
            justify-content: center !important;
          }
        }

  }

  /* Keep the instrument and timeframe labels aligned outside the narrow-screen override. */
  .aj-home .aj-instrument-search-label.aj-toolbar-label,
  .aj-home .aj-timeframe-wrap > .aj-toolbar-label {
    display: block !important;
    color: #74839b !important;
    font-family: inherit !important;
    font-size: 8px !important;
    font-weight: 800 !important;
    line-height: 1 !important;
    letter-spacing: .02em !important;
    text-transform: uppercase !important;
    white-space: nowrap !important;
  }
  .aj-home .aj-instrument-search-label.aj-toolbar-label {
    margin: 0 0 5px 1px !important;
    padding: 0 !important;
  }
  .aj-home .aj-search-categories {
    display: flex !important;
    width: calc(100% - 194px) !important;
    max-width: calc(100% - 194px) !important;
    box-sizing: border-box !important;
    justify-content: center !important;
    align-items: center !important;
    flex-wrap: wrap !important;
    margin: 4px 0 0 !important;
    padding: 0 !important;
    gap: 6px !important;
  }
  @media (max-width: 650px) {
    .aj-home .aj-search-categories {
      width: calc(100% - 175px) !important;
      max-width: calc(100% - 175px) !important;
    }
  }
  @media (max-width: 560px) {
    .aj-home .aj-search-categories {
      width: calc(100% - 159px) !important;
      max-width: calc(100% - 159px) !important;
    }
  }
  @media (max-width: 420px) {
    .aj-home .aj-search-categories {
      width: calc(100% - 142px) !important;
      max-width: calc(100% - 142px) !important;
    }
  }

        /* Keep pipeline labels on one line and keep target text close to its status. */
        .aj-home .aj-execution-lower-grid {
          display: grid !important;
          grid-template-columns: minmax(0, 1.12fr) minmax(0, 0.88fr) !important;
          column-gap: 8px !important;
          align-items: stretch !important;
        }
        .aj-home .aj-pipeline-card,
        .aj-home .aj-targets-card {
          min-width: 0 !important;
          padding-left: 5px !important;
          padding-right: 5px !important;
        }
        .aj-home .aj-pipeline-steps {
          display: grid !important;
          grid-template-columns: repeat(4, minmax(0, 1fr)) !important;
          gap: 4px !important;
          min-width: 0 !important;
        }
        .aj-home .aj-pipeline-step {
          display: flex !important;
          flex-direction: column !important;
          align-items: center !important;
          justify-content: flex-start !important;
          min-width: 0 !important;
          padding: 7px 1px !important;
          gap: 5px !important;
        }
        .aj-home .aj-pipeline-step > .aj-pipeline-number {
          flex: 0 0 auto !important;
          white-space: nowrap !important;
          line-height: 1.1 !important;
        }
        .aj-home .aj-pipeline-step > .aj-pipeline-label,
        .aj-home .aj-pipeline-step > strong {
          display: block !important;
          flex: 0 0 auto !important;
          width: 100% !important;
          min-width: 0 !important;
          max-width: 100% !important;
          margin: 0 !important;
          white-space: nowrap !important;
          overflow: visible !important;
          text-overflow: clip !important;
          overflow-wrap: normal !important;
          word-break: keep-all !important;
          text-align: center !important;
          line-height: 1.15 !important;
        }
        .aj-home .aj-pipeline-step > .aj-pipeline-label {
          font-size: 8px !important;
          letter-spacing: -.025em !important;
        }
        .aj-home .aj-pipeline-step > strong {
          font-size: 7px !important;
          letter-spacing: -.035em !important;
        }
        .aj-home .aj-targets-compact .aj-target {
          display: grid !important;
          grid-template-columns: max-content max-content !important;
          justify-content: start !important;
          justify-items: start !important;
          align-items: center !important;
          column-gap: 12px !important;
          row-gap: 0 !important;
          padding: 6px 5px !important;
          min-width: 0 !important;
        }
        .aj-home .aj-targets-compact .aj-target > span:first-child,
        .aj-home .aj-targets-compact .aj-target-name {
          min-width: 0 !important;
          max-width: 100% !important;
          white-space: nowrap !important;
        }
        .aj-home .aj-targets-compact .aj-target > span:last-child {
          justify-self: start !important;
          white-space: nowrap !important;
          text-align: left !important;
          margin: 0 !important;
        }
        @media (max-width: 760px) {
          .aj-home .aj-execution-lower-grid {
            grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) !important;
            column-gap: 6px !important;
          }
          .aj-home .aj-pipeline-step > .aj-pipeline-label { font-size: 7.5px !important; }
          .aj-home .aj-pipeline-step > strong { font-size: 6.5px !important; }
          .aj-home .aj-targets-compact .aj-target { column-gap: 7px !important; }
        }
        @media (max-width: 520px) {
          .aj-home .aj-execution-lower-grid {
            grid-template-columns: minmax(0, 1fr) !important;
          }
        }

        /* match Signal Lifecycle text sizing */
        .aj-home .aj-pipeline-step > .aj-pipeline-label {
          font-size: 10px !important;
          letter-spacing: 0 !important;
        }
        .aj-home .aj-pipeline-step > strong {
          font-size: 9px !important;
          letter-spacing: 0 !important;
        }
        @media (max-width: 760px) {
          .aj-home .aj-pipeline-step > .aj-pipeline-label { font-size: 9px !important; }
          .aj-home .aj-pipeline-step > strong { font-size: 8px !important; }
        }

        /* Use consistent readable labels across pipeline and lifecycle stages. */
        .aj-home .aj-pipeline-step > .aj-pipeline-label,
        .aj-home .aj-lifecycle-stage > .aj-lifecycle-label {
          font-size: 12px !important;
          font-weight: 800 !important;
          line-height: 1.2 !important;
          letter-spacing: 0 !important;
        }
        .aj-home .aj-pipeline-step > strong,
        .aj-home .aj-lifecycle-stage > strong {
          font-size: 11px !important;
          font-weight: 800 !important;
          line-height: 1.2 !important;
          letter-spacing: 0 !important;
          white-space: nowrap !important;
          overflow-wrap: normal !important;
          word-break: keep-all !important;
        }
        @media (max-width: 760px) {
          .aj-home .aj-pipeline-step > .aj-pipeline-label,
          .aj-home .aj-lifecycle-stage > .aj-lifecycle-label { font-size: 11px !important; }
          .aj-home .aj-pipeline-step > strong,
          .aj-home .aj-lifecycle-stage > strong { font-size: 10px !important; }
        }

        .aj-home .aj-option-execution-card {
          min-width: 0 !important;
          padding: 10px !important;
        }
        .aj-home .aj-option-execution-card .aj-card-header {
          margin: 0 0 10px !important;
        }
        .aj-home .aj-execution-overview {
          display: grid !important;
          /* Give the Mentor nearly half of the usable row instead of 38%. */
          grid-template-columns: minmax(0, 1.18fr) minmax(0, 0.90fr) !important;
          gap: 8px !important;
          align-items: stretch !important;
          margin: 0 !important;
        }
        .aj-home .aj-option-summary {
          display: grid !important;
          grid-template-columns: repeat(4, minmax(0, 1fr)) !important;
          grid-template-rows: repeat(2, minmax(108px, 1fr)) !important;
          grid-auto-rows: minmax(108px, 1fr) !important;
          gap: 7px !important;
          align-items: stretch !important;
          min-width: 0 !important;
        }
        .aj-home .aj-option-field {
          box-sizing: border-box !important;
          width: 100% !important;
          min-width: 0 !important;
          min-height: 108px !important;
          height: 100% !important;
          padding: 6px 3px !important;
          display: flex !important;
          flex-direction: column !important;
          align-items: center !important;
          justify-content: center !important;
          text-align: center !important;
        }
        .aj-home .aj-option-field > span {
          display: block !important;
          width: 100% !important;
          margin: 0 0 9px !important;
          color: #8fcfff !important;
          font-size: 12px !important;
          line-height: 1.2 !important;
          font-weight: 800 !important;
          letter-spacing: 0 !important;
          white-space: nowrap !important;
          text-align: center !important;
          text-transform: uppercase !important;
        }
        .aj-home .aj-option-field > strong {
          display: block !important;
          max-width: 100% !important;
          font-size: 12px !important;
          line-height: 1.25 !important;
          font-weight: 800 !important;
          text-align: center !important;
          white-space: nowrap !important;
        }
        .aj-home .aj-option-field .aj-quantity-control {
          width: 100% !important;
          margin: 0 !important;
          display: grid !important;
          grid-template-columns: 24px auto 24px !important;
          grid-template-rows: 24px auto !important;
          align-items: center !important;
          justify-content: center !important;
          justify-items: center !important;
          gap: 3px 3px !important;
        }
        .aj-home .aj-option-field .aj-quantity-control button:first-child {
          grid-column: 1 !important;
          grid-row: 1 !important;
        }
        .aj-home .aj-option-field .aj-quantity-control strong {
          grid-column: 2 !important;
          grid-row: 1 !important;
          margin: 0 !important;
          font-size: 12px !important;
        }
        .aj-home .aj-option-field .aj-quantity-control button:nth-of-type(2) {
          grid-column: 3 !important;
          grid-row: 1 !important;
        }
        .aj-home .aj-option-field .aj-quantity-control small {
          grid-column: 1 / -1 !important;
          grid-row: 2 !important;
          font-size: 9px !important;
          text-align: center !important;
        }
        .aj-home .aj-mentor-preview {
          min-width: 0 !important;
          width: 100% !important;
          height: 100% !important;
          box-sizing: border-box !important;
          padding: 12px !important;
          display: flex !important;
          flex-direction: column !important;
          justify-content: flex-start !important;
        }
        .aj-home .aj-mentor-title {
          font-size: 17px !important;
          line-height: 1.2 !important;
        }
        .aj-home .aj-mentor-preview-head {
          margin-bottom: 10px !important;
        }
        .aj-home .aj-mentor-strikes {
          gap: 8px !important;
        }
        .aj-home .aj-mentor-strike {
          padding: 10px !important;
          text-align: center !important;
        }
        .aj-home .aj-mentor-strike span {
          font-size: 10px !important;
          line-height: 1.2 !important;
          margin-bottom: 7px !important;
        }
        .aj-home .aj-mentor-strike strong {
          font-size: 16px !important;
          line-height: 1.2 !important;
          white-space: nowrap !important;
        }
        .aj-home .aj-mentor-preview-meta {
          display: flex !important;
          flex-wrap: wrap !important;
          justify-content: flex-start !important;
          gap: 7px 12px !important;
          margin-top: 10px !important;
          font-size: 11px !important;
          line-height: 1.35 !important;
        }
        .aj-home .aj-mentor-preview-meta > * {
          white-space: nowrap !important;
        }
        .aj-home .aj-mentor-detail-row {
          gap: 8px !important;
          margin-top: 10px !important;
          font-size: 12px !important;
          line-height: 1.3 !important;
        }
        .aj-home .aj-mentor-detail-row strong {
          font-size: 12px !important;
          white-space: nowrap !important;
        }
        @media (max-width: 900px) {
          .aj-home .aj-execution-overview {
            grid-template-columns: minmax(0, 1fr) !important;
          }
          .aj-home .aj-option-summary {
            grid-template-columns: repeat(4, minmax(0, 1fr)) !important;
          }
        }
        @media (max-width: 560px) {
          .aj-home .aj-option-summary {
            grid-template-columns: repeat(2, minmax(0, 1fr)) !important;
            grid-template-rows: none !important;
          }
          .aj-home .aj-option-field {
            min-height: 96px !important;
          }
          .aj-home .aj-option-field > span {
            font-size: 11px !important;
          }
          .aj-home .aj-option-field > strong {
            font-size: 13px !important;
          }
          .aj-home .aj-mentor-title {
            font-size: 16px !important;
          }
        }

        /* Preserve the option tile grid while allowing long labels and expiry values to wrap. */
        .aj-home .aj-execution-overview {
          grid-template-columns: minmax(0, 1.22fr) minmax(0, 0.90fr) !important;
          column-gap: 8px !important;
          align-items: stretch !important;
        }
        .aj-home .aj-option-summary { min-width: 0 !important; gap: 7px !important; }
        .aj-home .aj-option-field {
          padding-left: 3px !important; padding-right: 3px !important;
          overflow: hidden !important;
        }
        .aj-home .aj-option-field > span {
          font-size: 12px !important; line-height: 1.2 !important;
          letter-spacing: -0.25px !important; white-space: normal !important;
          overflow-wrap: anywhere !important;
          transform: none !important; transform-origin: center;
        }
        .aj-home .aj-option-field > strong {
          max-width: 100% !important;
          font-size: 14px !important; line-height: 1.25 !important;
          white-space: normal !important; overflow-wrap: break-word !important;
        }
        .aj-home .aj-mentor-preview-meta { column-gap: 8px !important; row-gap: 5px !important; margin-top: 8px !important; }
        .aj-home .aj-mentor-detail-row {
          display: grid !important; grid-template-columns: minmax(0, 0.38fr) minmax(0, 0.62fr) !important;
          align-items: center !important; column-gap: 5px !important; margin-top: 8px !important;
        }
        .aj-home .aj-mentor-detail-row > span { min-width: 0 !important; white-space: nowrap !important; }
        .aj-home .aj-mentor-detail-row > strong {
          min-width: 0 !important; text-align: right !important; white-space: nowrap !important; font-size: 12px !important;
        }
        @media (max-width: 900px) {
          .aj-home .aj-execution-overview { grid-template-columns: minmax(0, 1fr) !important; column-gap: 8px !important; }
          .aj-home .aj-mentor-preview { left: 0 !important; width: 100% !important; }
        }

        /* Align values across option tiles by reserving a consistent label area. */
        .aj-home .aj-option-field {
          justify-content: flex-start !important;
          align-items: center !important;
          padding-top: 16px !important;
          padding-bottom: 8px !important;
        }
        .aj-home .aj-option-field > span {
          box-sizing: border-box !important;
          display: flex !important;
          align-items: center !important;
          justify-content: center !important;
          width: 100% !important;
          height: 30px !important;
          min-height: 30px !important;
          flex: 0 0 30px !important;
          margin: 0 0 7px !important;
          text-align: center !important;
          white-space: normal !important;
          overflow-wrap: normal !important;
          word-break: normal !important;
        }
        .aj-home .aj-option-field > strong {
          display: block !important;
          align-self: center !important;
          width: 100% !important;
          min-height: 18px !important;
          margin: 0 !important;
          text-align: center !important;
          line-height: 1.25 !important;
        }
        .aj-home .aj-option-field .aj-quantity-control {
          align-self: center !important;
          margin-top: 0 !important;
        }

        /* Keep the mentor preview layout isolated from the option execution tiles. */
        .aj-home .aj-mentor-preview.aj-spot-mentor-grid {
          display: flex !important;
          flex-direction: column !important;
          justify-content: flex-start !important;
          gap: 0 !important;
          overflow: hidden !important;
        }
        .aj-home .aj-spot-mentor-grid .aj-spot-mentor-grid-body {
          display: grid !important;
          grid-template-columns: minmax(0, 0.90fr) minmax(0, 1.10fr) !important;
          grid-template-rows: repeat(4, minmax(0, auto)) !important;
          column-gap: 6px !important;
          row-gap: 9px !important;
          align-items: start !important;
          min-width: 0 !important;
          width: 100% !important;
        }
        .aj-home .aj-spot-mentor-grid .aj-spot-mentor-cell {
          display: flex !important;
          flex-direction: column !important;
          justify-content: flex-start !important;
          align-items: flex-start !important;
          gap: 4px !important;
          min-width: 0 !important;
          margin: 0 !important;
          padding: 0 !important;
          border: 0 !important;
          border-radius: 0 !important;
          background: transparent !important;
          text-align: left !important;
        }
        .aj-home .aj-spot-mentor-grid .aj-spot-mentor-cell.right {
          align-items: flex-end !important;
          text-align: right !important;
        }
        .aj-home .aj-spot-mentor-grid .aj-spot-mentor-cell > span {
          display: block !important;
          min-width: 0 !important;
          color: #8fa3bf !important;
          font-size: 10px !important;
          font-weight: 800 !important;
          line-height: 1.2 !important;
          letter-spacing: .02em !important;
          text-transform: uppercase !important;
          white-space: normal !important;
        }
        /* Retain the effective V3 label sizing for each existing information group. */
        .aj-home .aj-spot-mentor-grid .aj-spot-mentor-cell.mood > span,
        .aj-home .aj-spot-mentor-grid .aj-spot-mentor-cell.advice > span {
          font-size: 12px !important;
        }
        .aj-home .aj-spot-mentor-grid .aj-spot-mentor-cell.metric > span,
        .aj-home .aj-spot-mentor-grid .aj-spot-mentor-cell.timeframe > span,
        .aj-home .aj-spot-mentor-grid .aj-spot-mentor-cell.expiry > span {
          font-size: 11px !important;
        }
        .aj-home .aj-spot-mentor-grid .aj-spot-mentor-cell > strong {
          display: block !important;
          min-width: 0 !important;
          max-width: 100% !important;
          color: #e7edf7 !important;
          font-size: 12px !important;
          font-weight: 800 !important;
          line-height: 1.3 !important;
          white-space: normal !important;
          overflow-wrap: anywhere !important;
          word-break: normal !important;
          text-align: inherit !important;
        }
        .aj-home .aj-spot-mentor-grid .aj-spot-mentor-cell.mood > strong {
          color: #60a5fa !important;
        }
        .aj-home .aj-spot-mentor-grid .aj-spot-mentor-cell.advice > strong {
          color: #a9bbd5 !important;
        }
        .aj-home .aj-spot-mentor-grid .aj-spot-mentor-cell.strike-ce > strong,
        .aj-home .aj-spot-mentor-grid .aj-spot-mentor-cell.strike-pe > strong {
          font-size: 16px !important;
          line-height: 1.2 !important;
        }
        .aj-home .aj-spot-mentor-grid .aj-spot-mentor-cell.strike-ce > strong {
          color: #4ade80 !important;
        }
        .aj-home .aj-spot-mentor-grid .aj-spot-mentor-cell.strike-pe > strong {
          color: #fb7185 !important;
        }
        .aj-home .aj-spot-mentor-grid .aj-spot-mentor-cell.metric > strong,
        .aj-home .aj-spot-mentor-grid .aj-spot-mentor-cell.timeframe > strong,
        .aj-home .aj-spot-mentor-grid .aj-spot-mentor-cell.expiry > strong {
          font-size: 11px !important;
        }
        .aj-home.aj-theme-light .aj-spot-mentor-grid .aj-spot-mentor-cell > span {
          color: #64748b !important;
        }
        .aj-home.aj-theme-light .aj-spot-mentor-grid .aj-spot-mentor-cell > strong {
          color: #102A56 !important;
        }
        .aj-home.aj-theme-light .aj-spot-mentor-grid .aj-spot-mentor-cell.mood > strong {
          color: #2563eb !important;
        }
        .aj-home.aj-theme-light .aj-spot-mentor-grid .aj-spot-mentor-cell.advice > strong {
          color: #475569 !important;
        }
        .aj-home.aj-theme-light .aj-spot-mentor-grid .aj-spot-mentor-cell.strike-ce > strong {
          color: #15803d !important;
        }
        .aj-home.aj-theme-light .aj-spot-mentor-grid .aj-spot-mentor-cell.strike-pe > strong {
          color: #be123c !important;
        }
        @media (max-width: 560px) {
          .aj-home .aj-spot-mentor-grid .aj-spot-mentor-grid-body {
            column-gap: 10px !important;
            row-gap: 8px !important;
          }
          .aj-home .aj-spot-mentor-grid .aj-spot-mentor-cell > span {
            font-size: 9px !important;
          }
          .aj-home .aj-spot-mentor-grid .aj-spot-mentor-cell.strike-ce > strong,
          .aj-home .aj-spot-mentor-grid .aj-spot-mentor-cell.strike-pe > strong {
            font-size: 14px !important;
          }
        }

        
        /* AJ SPOT MENTOR TABLE */

        /* Keep the mentor card in its original execution overview position. */
        .aj-home .aj-mentor-preview.aj-spot-mentor-grid {
          display: flex !important;
          flex-direction: column !important;
          width: 100% !important;
          min-width: 0 !important;
          padding: 0 !important;
          gap: 0 !important;
          overflow: hidden !important;
          border-radius: 10px !important;
        }

        /* Header: AJ Spot Mentor Advice*/
        .aj-home .aj-spot-mentor-grid .aj-mentor-preview-head {
          display: flex !important;
          flex-direction: row !important;
          justify-content: space-between !important;
          align-items: center !important;
          width: 100% !important;
          min-width: 0 !important;
          box-sizing: border-box !important;
          padding: 8px 10px !important;
          margin: 0 !important;
          gap: 6px !important;
          background: linear-gradient(90deg, #172554, #080d36) !important;
          border-bottom: 1px solid rgba(96, 165, 250, .35) !important;
        }

        .aj-home .aj-spot-mentor-grid .aj-mentor-title {
          font-size: 14px !important;
          line-height: 1.25 !important;
          white-space: nowrap !important;
        }

        .aj-home .aj-spot-mentor-grid .aj-mentor-symbol {
          color: #ffffff !important;
          font-size: 13px !important;
          font-weight: 900 !important;
          text-align: right !important;
          white-space: nowrap !important;
        }

        /* Two-column table: Label | Value */
        .aj-home .aj-spot-mentor-grid .aj-spot-mentor-grid-body {
          display: grid !important;
          grid-template-columns: minmax(0, 42%) minmax(0, 58%) !important;
          grid-template-rows: none !important;
          grid-auto-flow: row !important;
          grid-auto-rows: auto !important;
          column-gap: 0 !important;
          row-gap: 0 !important;
          align-items: stretch !important;
          width: 100% !important;
          min-width: 0 !important;
          padding: 0 !important;
          margin: 0 !important;
        }

        /* Existing data wrappers become transparent to the table grid.
           Their existing React data bindings remain untouched. */
        .aj-home .aj-spot-mentor-grid .aj-spot-mentor-cell {
          display: contents !important;
        }

        /* Left column: labels */
        .aj-home .aj-spot-mentor-grid .aj-spot-mentor-cell > span {
          display: flex !important;
          align-items: center !important;
          justify-content: flex-start !important;
          box-sizing: border-box !important;
          min-width: 0 !important;
          margin: 0 !important;
          padding: 6px 7px !important;
          color: #e2e8f0 !important;
          background: #26334b !important;
          border: 1px solid rgba(148, 163, 184, .22) !important;
          font-size: 10px !important;
          font-weight: 700 !important;
          line-height: 1.2 !important;
          letter-spacing: 0 !important;
          text-align: left !important;
          text-transform: none !important;
          white-space: nowrap !important;
          overflow: hidden !important;
        }

        /* Right column: values */
        .aj-home .aj-spot-mentor-grid .aj-spot-mentor-cell > strong {
          display: flex !important;
          align-items: center !important;
          justify-content: center !important;
          box-sizing: border-box !important;
          min-width: 0 !important;
          max-width: none !important;
          width: 100% !important;
          margin: 0 !important;
          padding: 6px 5px !important;
          color: #ffffff !important;
          background: #0b1b3c !important;
          border: 1px solid rgba(148, 163, 184, .22) !important;
          font-size: 11px !important;
          font-weight: 800 !important;
          line-height: 1.25 !important;
          text-align: center !important;
          white-space: normal !important;
          overflow-wrap: break-word !important;
          word-break: normal !important;
        }

        /* Market mood */
        .aj-home .aj-spot-mentor-grid .aj-spot-mentor-cell.mood > strong {
          color: #ffffff !important;
          background: #16a34a !important;
        }

        /* Mentor advice */
        .aj-home .aj-spot-mentor-grid .aj-spot-mentor-cell.advice > strong {
          color: #14532d !important;
          background: #86efac !important;
        }

        /* Best CE strike: light green */
        .aj-home .aj-spot-mentor-grid .aj-spot-mentor-cell.strike-ce > strong {
          color: #166534 !important;
          background: #bbf7d0 !important;
          font-size: 12px !important;
        }

        /* Best PE strike: light red */
        .aj-home .aj-spot-mentor-grid .aj-spot-mentor-cell.strike-pe > strong {
          color: #9f1239 !important;
          background: #fecdd3 !important;
          font-size: 12px !important;
        }

        /* Spot price */
        .aj-home .aj-spot-mentor-grid .aj-spot-mentor-cell.metric:not(.right) > strong {
          color: #ffffff !important;
          background: #2563eb !important;
        }

        /* Step */
        .aj-home .aj-spot-mentor-grid .aj-spot-mentor-cell.metric.right > strong {
          color: #ffffff !important;
          background: #7045e8 !important;
        }

        /* Expiry */
        .aj-home .aj-spot-mentor-grid .aj-spot-mentor-cell.expiry > strong {
          color: #ffffff !important;
          background: #0891b2 !important;
        }

        /* Zone timeframe: compact and readable */
        .aj-home .aj-spot-mentor-grid .aj-spot-mentor-cell.timeframe > span {
          font-size: 10px !important;
          white-space: normal !important;
        }

        .aj-home .aj-spot-mentor-grid .aj-spot-mentor-cell.timeframe > strong {
          color: #ffffff !important;
          background: #10244a !important;
          font-size: 10px !important;
          line-height: 1.25 !important;
          white-space: normal !important;
          overflow-wrap: anywhere !important;
        }

        /* Entry Status: EXECUTED must stay on one line */
        .aj-home .aj-option-summary > .aj-option-field:last-child > strong {
          display: block !important;
          width: 100% !important;
          max-width: 100% !important;
          min-width: 0 !important;
          padding-left: 0 !important;
          padding-right: 0 !important;
          font-size: 10px !important;
          line-height: 1.2 !important;
          letter-spacing: -0.4px !important;
          white-space: nowrap !important;
          overflow-wrap: normal !important;
          word-break: keep-all !important;
          flex-shrink: 0 !important;
        }

        
        /* AJ SPOT MENTOR VALUE */

        .aj-home .aj-spot-mentor-grid .aj-spot-mentor-cell > strong {
          justify-content: flex-start !important;
          text-align: left !important;
          padding-left: 9px !important;
          padding-right: 5px !important;
        }

        /* Keep CE and PE highlight backgrounds while left-aligning text. */
        .aj-home .aj-spot-mentor-grid .aj-spot-mentor-cell.strike-ce > strong {
          justify-content: flex-start !important;
          text-align: left !important;
          padding-left: 9px !important;
        }

        .aj-home .aj-spot-mentor-grid .aj-spot-mentor-cell.strike-pe > strong {
          justify-content: flex-start !important;
          text-align: left !important;
          padding-left: 9px !important;
        }

        
        /* AJ SPOT MENTOR COMPACT */

        .aj-home .aj-spot-mentor-grid {
          align-self: start !important;
          height: auto !important;
          min-height: 0 !important;
        }

        .aj-home .aj-spot-mentor-grid .aj-mentor-preview-head {
          padding: 6px 9px !important;
          min-height: 0 !important;
          margin: 0 !important;
        }

        .aj-home .aj-spot-mentor-grid .aj-spot-mentor-grid-body {
          grid-template-columns: minmax(0, 42%) minmax(0, 58%) !important;
          grid-auto-rows: auto !important;
          row-gap: 0 !important;
          column-gap: 0 !important;
          align-items: stretch !important;
        }

        /* Reduce vertical padding in every table row. */
        .aj-home .aj-spot-mentor-grid .aj-spot-mentor-cell > span {
          padding: 4px 6px !important;
          min-height: 0 !important;
          line-height: 1.15 !important;
          font-size: 10px !important;
        }

        .aj-home .aj-spot-mentor-grid .aj-spot-mentor-cell > strong {
          padding: 4px 7px !important;
          min-height: 0 !important;
          line-height: 1.2 !important;
          font-size: 10px !important;
          justify-content: flex-start !important;
          text-align: left !important;
        }

        /* Preserve CE and PE highlights and their left alignment. */
        .aj-home .aj-spot-mentor-grid .aj-spot-mentor-cell.strike-ce > strong {
          background: #bbf7d0 !important;
          color: #166534 !important;
          font-size: 11px !important;
          padding-left: 7px !important;
        }

        .aj-home .aj-spot-mentor-grid .aj-spot-mentor-cell.strike-pe > strong {
          background: #fecdd3 !important;
          color: #9f1239 !important;
          font-size: 11px !important;
          padding-left: 7px !important;
        }

        /* Keep timeframe readable without making its row unnecessarily tall. */
        .aj-home .aj-spot-mentor-grid .aj-spot-mentor-cell.timeframe > span {
          font-size: 9px !important;
          white-space: normal !important;
        }

        .aj-home .aj-spot-mentor-grid .aj-spot-mentor-cell.timeframe > strong {
          font-size: 9px !important;
          line-height: 1.2 !important;
          white-space: normal !important;
          overflow-wrap: anywhere !important;
          padding: 4px 7px !important;
        }

        /* Do not force the execution overview's left tiles to retain excess height. */
        .aj-home .aj-execution-overview {
          align-items: start !important;
        }

        .aj-home .aj-option-summary {
          align-self: start !important;
          grid-template-rows: repeat(2, minmax(108px, auto)) !important;
          grid-auto-rows: minmax(108px, auto) !important;
        }

        
        /* AJ SPOT MENTOR CENTERED */

        .aj-home .aj-spot-mentor-grid .aj-mentor-preview-head {
          display: flex !important;
          flex-direction: row !important;
          justify-content: center !important;
          align-items: center !important;
          width: 100% !important;
          box-sizing: border-box !important;
          padding: 7px 8px !important;
          margin: 0 !important;
          text-align: center !important;
        }

        .aj-home .aj-spot-mentor-grid .aj-mentor-title {
          display: block !important;
          width: 100% !important;
          text-align: center !important;
          font-size: 14px !important;
          font-weight: 900 !important;
          white-space: nowrap !important;
          margin: 0 !important;
        }

        /* Hide any obsolete symbol heading if present. */
        .aj-home .aj-spot-mentor-grid .aj-mentor-symbol {
          display: none !important;
        }

        /* Header spans the complete two-column table width. */
        .aj-home .aj-spot-mentor-grid .aj-spot-mentor-grid-body {
          width: 100% !important;
        }

        /* Keep long option dates readable inside their existing tile. */
        .aj-home .aj-option-field:nth-child(5) > strong {
          white-space: normal !important;
          overflow-wrap: normal !important;
          word-break: normal !important;
        }

        /* Keep the chart and option execution panels equal in width while preserving both chart axes. */
        .aj-home { --aj-chart-h: clamp(460px, calc(100vh - 300px), 640px); }

        @media (min-width: 1101px) {
          .aj-home .aj-grid {
            grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) !important;
            gap: 14px !important;
          }
        }

        .aj-home .aj-market-analysis-card,
        .aj-home .aj-execution-stack,
        .aj-home .aj-execution-stack > .aj-option-execution-card {
          min-width: 0 !important;
          max-width: 100% !important;
          box-sizing: border-box !important;
        }

        /* Chart wrapper: use the whole panel width, minimal side padding */
        .aj-home .aj-market-analysis-card .aj-home-chart {
          padding: 0 3px 6px !important;
          min-width: 0 !important;
          box-sizing: border-box !important;
        }

        /* Chart box: full width, viewport-fitted height so bottom time axis is visible */
        .aj-home .aj-market-analysis-card .aj-home-chart > div {
          width: 100% !important;
          max-width: 100% !important;
          min-width: 0 !important;
          height: var(--aj-chart-h) !important;
          min-height: 460px !important;
          max-height: none !important;
          flex: 0 0 auto !important;
          overflow: hidden !important;
          box-sizing: border-box !important;
        }

        @media (max-width: 1100px) {
          .aj-home { --aj-chart-h: 440px; }
        }

        /* Preserve the chart library table dimensions so price and time axes remain visible. */
        .aj-home .aj-market-analysis-card .aj-home-chart .tv-lightweight-charts table {
          width: 100% !important;
          max-width: none !important;
          table-layout: auto !important;
          border-collapse: separate !important;
          border-spacing: 0 !important;
        }
        .aj-home .aj-market-analysis-card .aj-home-chart .tv-lightweight-charts th,
        .aj-home .aj-market-analysis-card .aj-home-chart .tv-lightweight-charts td {
          padding: 0 !important;
          box-sizing: content-box !important;
          white-space: nowrap !important;
          overflow-wrap: normal !important;
          word-break: normal !important;
        }
        .aj-home .aj-market-analysis-card .aj-home-chart .tv-lightweight-charts {
          max-width: none !important;
        }
  `}

      </style>

      {/* ======================================================
          TOP BAR
          ====================================================== */}

      <header className="aj-topbar">
        <div className="aj-shell aj-topbar-inner">

          <div className="aj-brand">
            <div className="aj-brand-mark">
              AJ
            </div>

            <div>
              <div className="aj-brand-title">
                AJ Institutional AlgoHomes
              </div>

              <div className="aj-brand-sub">
                Trading Control Center
              </div>
            </div>
          </div>

          <div
            className="aj-feed-tabs"
            aria-label="Market feeds"
          >
            {visibleBrokerTabs.map((item) => (
              <button
                key={item}
                type="button"
                data-broker={item}
                className={`aj-feed-tab aj-light-theme-feed ${feed === item
                  ? "active"
                  : ""
                  }`}
                onClick={() =>
                  handleFeed(item)
                }
              >
                <div className="aj-feed-name">
                  {FEED_LABELS[item]}
                </div>

                <div className="aj-feed-status">
                  <BrokerStatusIndicator broker={item} compact />
                </div>
              </button>
            ))}
          </div>

          <div className="aj-top-actions">
            <button
              className="aj-icon-button"
              title="Notifications"
              aria-label="Open Messaging & Notifications"
              type="button"
              onClick={() => {
                navigateToPage("watchlist", { feed });
              }}
            >
              <Bell size={17} />
            </button>

            <button
              className="aj-icon-button aj-theme-toggle"
              title={algoHomeTheme === "dark" ? "Switch AlgoHome to light mode" : "Switch AlgoHome to dark mode"}
              aria-label={algoHomeTheme === "dark" ? "Switch AlgoHome to light mode" : "Switch AlgoHome to dark mode"}
              aria-pressed={algoHomeTheme === "light"}
              type="button"
              onClick={toggleAlgoHomeTheme}
            >
              {algoHomeTheme === "dark" ? <Moon size={17} /> : <Sun size={17} />}
            </button>
            <div style={{ position: "relative" }}>
              <button
                type="button"
                className="aj-icon-button"
                title="Account profile"
                aria-label="Account profile"
                aria-expanded={ajProfileOpen}
                onClick={() => setAjProfileOpen(open => !open)}
              >
                <CircleUserRound size={19} strokeWidth={2} />
              </button>
              {ajProfileOpen && createPortal((
                <div

                  role="dialog"
                  aria-label="Signed-in user profile"
                  style={{
                    position: "fixed", right: 24, top: 82, zIndex: 2147483000,
                    width: 270, maxWidth: "calc(100vw - 32px)", padding: 16,
                    border: "1px solid var(--border, #334155)", borderRadius: 12,
                    background: "var(--card, #111827)", color: "var(--foreground, #e5e7eb)",
                    boxShadow: "0 16px 40px #0006", overflowWrap: "anywhere"
                  }}
                >
                  <strong style={{ display: "block", marginBottom: 10 }}>Signed-in profile</strong>
                  <div style={{ fontSize: 12, opacity: .75 }}>Display name</div>
                  <div style={{ marginBottom: 8 }}>{ajAuthProfile?.email?.split("@")[0] || "AJ user"}</div>
                  <div style={{ fontSize: 12, opacity: .75 }}>Email</div>
                  <div style={{ marginBottom: 8 }}>{ajAuthProfile?.email || "Unavailable"}</div>
                  <div style={{ fontSize: 12, opacity: .75, marginTop: 8 }}>Tenant</div>
                  <div style={{ marginBottom: 8 }}>
                    {(ajAuthProfile as unknown as AjAuthProfileTenantFields)?.tenant_name ||
                      (ajAuthProfile as unknown as AjAuthProfileTenantFields)?.tenantName ||
                      (ajAuthProfile as unknown as AjAuthProfileTenantFields)?.tenant?.name ||
                      (ajAuthProfile as unknown as AjAuthProfileTenantFields)?.tenantMembership?.tenantName ||
                      "Unavailable"}
                  </div><div style={{ fontSize: 12, opacity: .75, marginTop: 8 }}>Role</div>
                  <div>{ajProfileRoleLabel}</div>
                </div>
              ), document.body)}
            </div>
            <button
              className="aj-icon-button"
              title="Sign out"
              aria-label="Sign out"
              type="button"
              onClick={() => {
                void fetch("/api/auth/logout", {
                  method: "POST",
                  credentials: "include",
                  headers: { "Content-Type": "application/json" }
                }).finally(() => {
                  clearNavigationState();
                  setNavigationUser(null);
                  window.location.assign("/");
                });
              }}
            >
              <LogOut size={17} />
            </button>
          </div>

        </div>
      </header>

      <div className={`aj-shell aj-page-layout${sidebarCollapsed ? " aj-sidebar-collapsed" : ""}`}>
        <aside
          className="aj-side-nav"
          aria-label="Main navigation"
          onClick={(event) => {
            // Delegate all internal sidebar links through the same history +
            // popstate flow used by the shared top sub-navigation.
            const target = event.target;
            if (!(target instanceof Element)) return;

            const link = target.closest<HTMLAnchorElement>("a.aj-side-nav-item");
            if (!link || link.target === "_blank" || link.hasAttribute("download")) return;

            const destination = new URL(link.href, window.location.href);
            if (destination.origin !== window.location.origin) return;

            event.preventDefault();
            navigateToPath(destination.pathname);
          }}
        >
          <button
            type="button"
            className="aj-sidebar-toggle"
            onClick={() => setSidebarCollapsed(value => !value)}
            aria-label={sidebarCollapsed ? "Expand navigation" : "Collapse navigation"}
            aria-expanded={!sidebarCollapsed}
            title={sidebarCollapsed ? "Expand navigation" : "Collapse navigation"}
          >
            <span aria-hidden="true">{sidebarCollapsed ? "›" : "‹"}</span>
          </button>
          <div className="aj-side-nav-heading">WORKSPACE</div>

          <a className={`aj-side-nav-item${showEmbeddedTerminal ? "" : " is-current"}`} href="/" style={{ textDecoration: "none" }}>
            <span className="aj-side-nav-icon">⌂</span>
            AlgoHome
          </a>

          <a
            className="aj-side-nav-item"
            href="/livecharts/"
            style={{ textDecoration: "none" }}
          >
            <span className="aj-side-nav-icon"><ChartNoAxesCombined size={18} aria-hidden="true" /></span>
            Live Charts &amp; Signals
          </a>

          <a className="aj-side-nav-item" href="/strategies/" style={{ textDecoration: "none" }}>
            <span className="aj-side-nav-icon"><TrendingUp size={18} aria-hidden="true" /></span>
            Strategies &amp; Builder
          </a>

          <a className="aj-side-nav-item" href="/positions/" style={{ textDecoration: "none" }}>
            <span className="aj-side-nav-icon"><BriefcaseBusiness size={18} aria-hidden="true" /></span>
            Positions &amp; Orders
          </a>

          <a className="aj-side-nav-item" href="/monitor/" style={{ textDecoration: "none" }}>
            <span className="aj-side-nav-icon"><Activity size={18} aria-hidden="true" /></span>
            Algo Monitor
          </a>

          <a className="aj-side-nav-item" href="/brokers/" style={{ textDecoration: "none" }}>
            <span className="aj-side-nav-icon"><Settings2 size={18} aria-hidden="true" /></span>
            Integrations &amp; Settings
          </a>

          <a className="aj-side-nav-item" href="/watchlist/" style={{ textDecoration: "none" }}>
            <span className="aj-side-nav-icon"><Bell size={18} aria-hidden="true" /></span>
            Messaging &amp; Notifications
          </a>

          <a className="aj-side-nav-item" href="/indicators/" style={{ textDecoration: "none" }}>
            <span className="aj-side-nav-icon"><SlidersHorizontal size={18} aria-hidden="true" /></span>
            Indicators
          </a>
        </aside>
        <div className="aj-page-main">

          {showEmbeddedTerminal ? (
            <section
              className="aj-panel"
              style={{
                width: "100%",
                minWidth: 0,
                overflow: "visible",
                padding: 12
              }}
            >
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  gap: 12,
                  marginBottom: 12,
                  flexWrap: "wrap"
                }}
              >
                <div>
                  <h2 className="aj-h1" style={{ fontSize: 20, margin: "3px 0" }}>
                    <div className="aj-eyebrow">{FEED_LABELS[feed]} : LIVE CHARTS & SIGNALS</div>
                  </h2>
                  <div className="aj-muted">
                  </div>
                </div>
                <TradeModePanel
                  broker={feed}
                  exchange={executionGateExchange(selectedInstrument)}
                  quickEnabled={quickTradeEnabled}
                  paperEnabled={paperTradingEnabled}
                  theme={algoHomeTheme}
                  onPaperTradingChange={setPaperTradingEnabled}
                  onQuickTradeChange={handleQuickTradeStateChange}
                />
                {!showEmbeddedTerminal && (
                  <button
                    type="button"
                    className="aj-side-nav-item aj-side-nav-link"
                    onClick={() => setShowEmbeddedTerminal(false)}
                    style={{
                      width: "auto",
                      background: "transparent",
                      cursor: "pointer",
                      font: "inherit",
                    }}
                  >
                    <span className="aj-side-nav-icon">←</span>
                    AlgoHome
                  </button>
                )}
              </div>
              <div
                className="aj-algohome-chart-viewport"
                style={{
                  position: "relative",
                  boxSizing: "border-box",
                  minWidth: 0,
                  width: "calc(100% + 32px)",
                  marginLeft: "-16px",
                  height: "max(560px, calc(100dvh - 150px))", minHeight: "560px", maxHeight: "none", overflow: "visible",
                }}
              >
                <div
                  style={{
                    width: "100%",
                    height: "100%",
                    minWidth: 0,
                    minHeight: 0,
                    maxHeight: "none",
                    boxSizing: "border-box",
                    display: "flex",
                    flexDirection: "column",
                    overflow: "hidden",
                  }}
                >
                  <Suspense fallback={<div role="status" style={{ width: "100%", height: "100%", display: "grid", placeItems: "center" }}>Loading terminal workspace…</div>}>
                    <LazyWorkspace8
                      key={feed}
                      lockedDatasource={FEED_DATASOURCES[feed]}
                      executionBroker={feed}
                      executionMode={paperTradingEnabled ? "paper" : quickTradeEnabled ? "quick" : null}
                      executionAccountKey="primary"
                      themeOverride={algoHomeTheme}
                    />
                  </Suspense>
                </div>
              </div>
            </section>
          ) : (
            <>
              {/* ====================================================
            HERO
            ==================================================== */}

              <section className="aj-hero">
                <div className="aj-panel aj-hero-main">
                  <div className="aj-hero-heading-row">
                    <div className="aj-hero-copy">
                      <h1 className="aj-h1">
                        Turn your indicator signal into a managed trade.
                      </h1>

                      <div className="aj-muted">
                        Your indicator remains the decision source.
                        AJ handles entry, option selection, position
                        monitoring, targets, stop-loss and exit.
                      </div>
                    </div>

                    <div className="aj-hero-account-actions">
                      <TradeModePanel
                        broker={feed}
                        exchange={executionGateExchange(selectedInstrument)}
                        quickEnabled={quickTradeEnabled}
                        paperEnabled={paperTradingEnabled}
                        theme={algoHomeTheme}
                        onPaperTradingChange={setPaperTradingEnabled}
                        onQuickTradeChange={handleQuickTradeStateChange}
                      />
                    </div>
                  </div>

                </div>

              </section>

              {}
              <section
                aria-label="Trading account dashboard"
                title={brokerReadonlyAccount.stale ? "Showing the last verified broker account snapshot from SQLite because the latest provider refresh failed." : "Broker account values are refreshed from the selected broker and cached locally."}
                className="aj-account-dashboard"
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(5, minmax(0, 1fr))",
                  gap: 10,
                  margin: "0 0 10px",
                  padding: 10,
                  border: algoHomeTheme === "light" ? "1px solid #D5E2F2" : "1px solid rgba(148,163,184,.18)",
                  borderRadius: 12,
                  background: algoHomeTheme === "light" ? "#EFF6FF" : "rgba(2,6,23,.55)",
                }}
              >
                {[
                  paperTradingEnabled
                    ? ["Paper Available", paperExecutionSnapshot?.data?.account?.availableBalance ?? null, paperExecutionSnapshot?.data?.account ? `Simulated · start ${money(Number(paperExecutionSnapshot.data.account.startingCapital ?? 0))}` : "Paper account loading"]
                    : ["Available Balance", brokerReadonlyAccount.apiVerified ? brokerReadonlyAccount.availableBalance : null, "Broker funds"],
                  ["Collateral", brokerReadonlyAccount.apiVerified ? brokerReadonlyAccount.collateral : null, "Broker-reported funds"],
                  ["Unrealized P&L", unrealized ?? (brokerReadonlyAccount.apiVerified ? brokerReadonlyAccount.unrealizedPnl : null), "Open positions"],
                  ["Realized P&L", brokerReadonlyAccount.apiVerified ? (brokerReadonlyAccount.realizedPnl ?? realizedPnl) : null, "Broker-reported / tradebook"],
                  ["Utilised Margin", brokerReadonlyAccount.apiVerified ? brokerReadonlyAccount.utilizedMargin : null, "Broker-reported funds"],
                ].map(([label, value, hint]) => (
                  <div key={String(label)} style={{ minWidth: 0, padding: "10px 12px", borderRadius: 9, background: algoHomeTheme === "light" ? "#EFF6FF" : "rgba(148,163,184,.07)" }}>
                    <div style={{ color: algoHomeTheme === "light" ? "#102A56" : "#94b8e8", fontSize: 11, fontWeight: 800, marginBottom: 8 }}>{String(label)}</div>
                    <div style={{ color: value === null || value === undefined || !Number.isFinite(Number(value)) ? (algoHomeTheme === "light" ? "#102A56" : "#cbd5e1") : Number(value) < 0 ? (algoHomeTheme === "light" ? "#DC2626" : "#f87171") : (algoHomeTheme === "light" ? "#102A56" : "#f8fafc"), fontSize: 20, fontWeight: 800, overflowWrap: "anywhere" }}>
                      {value === null || value === undefined || !Number.isFinite(Number(value)) ? "—" : money(Number(value))}
                    </div>
                    <div style={{ color: algoHomeTheme === "light" ? "#102A56" : "#64748b", fontSize: 10, fontWeight: 700, marginTop: 7 }}>
                      {String(hint)}
                      {String(label) === "Paper Available" && (
                        <button type="button" onClick={async () => {
                          const current = Number(paperExecutionSnapshot?.data?.account?.startingCapital ?? 50_000);
                          const entered = window.prompt("Simulated Paper starting capital (INR). This is virtual money, separate from broker funds.", String(current));
                          if (entered === null) return;
                          const startingCapital = Number(entered.replace(/,/g, "").trim());
                          if (!Number.isFinite(startingCapital) || startingCapital < 1) { setPaperSnapshotError("Enter a valid Paper starting capital greater than ₹0."); return; }
                          try {
                            const response = await fetch("/api/execution/paper/account/capital", {
                              method: "PUT", credentials: "include", headers: { "Content-Type": "application/json", Accept: "application/json" },
                              body: JSON.stringify({ broker: feed, accountKey: "primary", startingCapital }),
                            });
                            const payload = await response.json().catch(() => null);
                            if (!response.ok || payload?.success !== true) throw new Error(payload?.message || "Paper capital could not be changed.");
                            setPaperSnapshotError("");
                            setExecutionRefreshVersion((version) => version + 1);
                          } catch (error) {
                            setPaperSnapshotError(error instanceof Error ? error.message : "Paper capital could not be changed.");
                          }
                        }} title="Change simulated Paper starting funds when there are no open Paper positions or working orders" style={{ marginLeft: 7, border: 0, padding: 0, color: "#60a5fa", background: "transparent", fontSize: 10, fontWeight: 800, cursor: "pointer" }}>
                          Change
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </section>

              {/* ====================================================
            MARKET SNAPSHOT
            ==================================================== */}

              <section className="aj-stats">

                <BrokerLiveMarketCards broker={feed} />

              </section>

              {/* ====================================================
            PHASE 2 CORE AREA
            ==================================================== */}

              <section className="aj-grid">

                {/* ==================================================
              SIGNAL / INDICATOR STATUS
              ================================================== */}

                <div className="aj-panel aj-card aj-market-analysis-card">

                  <div className="aj-chart-toolbar">
                    {/* ================================================
                EXISTING BROKER SYMBOL SEARCH
                ================================================ */}

                    <div className="aj-search">
                      <div className="aj-instrument-search-label aj-toolbar-label">Instrument Search</div>
                      <div className="aj-search-topline">

                        <div className="aj-search-input-wrap">

                          <Search
                            size={16}
                            className="aj-search-icon"
                          />

                          <input
                            className="aj-search-input"
                            value={searchText}
                            onChange={(event) =>
                              setSearchText(
                                event.target.value,
                              )
                            }
                            placeholder={
                              `Search ${feed === "fyers"
                                ? "NIFTY / BANKNIFTY / RELIANCE..."
                                : "INDSTOCKS instruments..."
                              }`
                            }
                            autoComplete="off"
                          />

                          {searchText && (
                            <button
                              type="button"
                              className="aj-search-clear"
                              onClick={
                                clearInstrument
                              }
                              title="Clear"
                            >
                              <X size={14} />
                            </button>
                          )}

                        </div>

                        <div className="aj-timeframe-icon" aria-hidden="true" title="Chart timeframe">
                          <Clock3 size={19} />
                        </div>

                        <label className="aj-timeframe-wrap">
                          <span className="aj-toolbar-label">TIMEFRAME</span>
                          <select
                            className="aj-timeframe-control"
                            value={chartTimeframe}
                            onChange={(event) => setChartTimeframe(event.target.value)}
                            aria-label="Chart timeframe"
                          >
                            <option value="1m">1m</option>
                            <option value="3m">3m</option>
                            <option value="5m">5m</option>
                            <option value="10m">10m</option>
                            <option value="15m">15m</option>
                            <option value="30m">30m</option>
                            <option value="1h">1h</option>
                            <option value="1D">1D</option>
                          </select>
                        </label>
                        <ChartStyleSelector
                          compact
                          compactSize={42}
                          compactHeight={42}
                          value={chartStyle}
                          iconColor={algoHomeTheme === "light" ? "#1d4ed8" : "#8fc5ff"}
                          onChange={setChartStyle}
                        />
                      </div>


                      <div
                        className="aj-search-categories"
                        role="tablist"
                        aria-label="Instrument category"
                        style={{
                          display: "flex",
                          flexWrap: "wrap",
                          gap: 6,
                          padding: "4px 0 0",
                        }}
                      >
                        {([
                          { value: "ALL", label: "All" },
                          { value: "STOCKS", label: "Stocks" },
                          { value: "F&O", label: "F&O" },
                          { value: "INDICES", label: "Indices" },
                        ] as const).map(({ value, label }) => {
                          const active = searchCategory === value;
                          return (
                            <button
                              key={value}
                              type="button"
                              role="tab"
                              aria-selected={active}
                              onClick={() => {
                                setSelectedInstrument(null);
                                setSearchCategory(value);
                              }}
                              style={{
                                borderRadius: 18,
                                padding: "7px 14px",
                                border: active
                                  ? "1px solid #22c55e"
                                  : "1px solid rgba(148,163,184,.24)",
                                background: active
                                  ? "rgba(34,197,94,.12)"
                                  : "transparent",
                                color: active ? "#4ade80" : "inherit",
                                fontWeight: 700,
                                fontSize: 12,
                                cursor: "pointer",
                              }}
                            >
                              {label}
                            </button>
                          );
                        })}
                      </div>

                      {(searching ||
                        searchError ||
                        searchResults.length > 0) && (
                          <div className="aj-search-results">

                            {searching && (
                              <div className="aj-search-status">
                                Searching{" "}
                                {FEED_LABELS[feed]} instruments...
                              </div>
                            )}

                            {!searching &&
                              searchError && (
                                <div
                                  className="aj-search-status"
                                  style={{
                                    color: "#fca5a5",
                                  }}
                                >
                                  {searchError}
                                </div>
                              )}

                            {!searching &&
                              !searchError &&
                              searchResults.map(
                                (instrument, index) => (
                                  <button
                                    type="button"
                                    className="aj-search-result"
                                    key={`${instrument.symbol}-${index}`}
                                    onClick={() =>
                                      handleInstrumentSelect(
                                        instrument,
                                      )
                                    }
                                  >
                                    <div className="aj-result-symbol">
                                      {instrumentLabel(
                                        instrument,
                                      )}
                                    </div>

                                    <div className="aj-result-meta">
                                      {instrumentSecondaryLabel(
                                        instrument,
                                      ) ||
                                        instrument.displayName ||
                                        FEED_LABELS[
                                        feed
                                        ]}
                                    </div>
                                  </button>
                                ),
                              )}

                            {!searching &&
                              !searchError &&
                              searchText.trim()
                                .length >= 2 &&
                              searchResults.length === 0 && (
                                <div className="aj-search-status">
                                  No instrument found.
                                </div>
                              )}

                          </div>
                        )}

                    </div>

                    <div className="aj-indicator-heading">
                      <Layers3 size={20} aria-hidden="true" />
                      <span>INDICATORS</span>
                    </div>

                    <div className="aj-indicators">
                      <div className="aj-indicator-row">
                        {indicatorControl("ajspotsniper", "AJSpotSniper", "#4ade80", () => setShowIndicatorSettings("ajspotsniper"))}
                        {indicatorControl("ajindicator", "AJIndicator", "#4ade80", () => setShowAJSettings(true))}
                        {indicatorControl("supertrend", "SuperTrend", "#22c55e", () => setShowIndicatorSettings("supertrend"))}
                      </div>
                      <div className="aj-indicator-row">
                        {indicatorControl("adx", "ADX", "#f59e0b", () => setShowIndicatorSettings("adx"))}
                        {indicatorControl("ema921", "EMA 9/21", "#f59e0b", () => setShowIndicatorSettings("ema"))}
                        {indicatorControl("rsi", "RSI", "#f59e0b", () => setShowIndicatorSettings("rsi"))}
                      </div>
                    </div>
                  </div>
                  {/* ================================================
                EMBEDDED LIVE CHART
                Reuses the existing ChartWindow and selected
                canonical broker instrument.
                ================================================ */}
                  <div
                    className="aj-home-chart aj-live-signals-embedded-chart"
                    style={{
                      marginTop: 0, marginBottom: 18,
                      padding: 0,
                      borderRadius: 12,
                      border: "1px solid var(--border-primary)",
                      background: "var(--bg-panel)",
                      minWidth: 0,
                      overflow: "hidden",
                    }}
                  >

                    {selectedInstrument ? (
                      <div
                        style={{
                          height: 520, minHeight: 520, maxHeight: 520, flex: "0 0 520px", display: "flex", flexDirection: "column", width: "100%",
                          minWidth: 0,
                          overflow: "hidden",
                          borderRadius: 0,
                        }}
                      >
                        <Suspense fallback={<div role="status" style={{ width: "100%", height: 520, display: "grid", placeItems: "center" }}>Loading chart…</div>}>
                          <LazyChartWindow
                            chartId="aj-algo-home-chart"
                            themeOverride={algoHomeTheme}
                            symbol={
                              selectedInstrument.symbol ||
                              selectedInstrument.tradingSymbol ||
                              ""
                            }
                            displayName={selectedLabel}
                            datasource={FEED_DATASOURCES[feed]}
                            timeframe={chartTimeframe}
                            chartStyle={chartStyle}
                            indicators={{
                              ema: false,
                              ema9: algoIndicators.ema921,
                              ema21: algoIndicators.ema921,
                              vwap: true,
                              rsi: algoIndicators.rsi,
                              atr: false,
                              adx: algoIndicators.adx,
                              ajindicator: algoIndicators.ajindicator,
                              ajspotsniper: algoIndicators.ajspotsniper,
                              supertrend: algoIndicators.supertrend,
                            }}
                            exchange={selectedInstrument.exchange}
                            feedSource={feed}
                            underlying={selectedInstrument.underlying}
                            expiry={selectedInstrument.expiry}
                            strike={
                              typeof selectedInstrument.strike === "number"
                                ? selectedInstrument.strike
                                : Number(selectedInstrument.strike) || undefined
                            }
                            optionType={selectedInstrument.optionType}
                            signalPublisher={{
                              broker: feed,
                              accountKey: "primary",
                              exchange: executionExchange(selectedInstrument.exchange, Boolean(selectedInstrument.optionType), selectedInstrument.underlying),
                              brokerSymbol: String(selectedInstrument.tradingSymbol || selectedInstrument.symbol || ""),
                              instrumentId: String(selectedInstrument.instrumentId || selectedInstrument.tokenIdentifier || selectedInstrument.securityId || selectedInstrument.fyToken || selectedInstrument.token || ""),
                              lotSize: Number.isFinite(Number(selectedInstrument.lotSize)) ? Number(selectedInstrument.lotSize) : undefined,
                              tickSize: Number.isFinite(Number(selectedInstrument.tickSize)) ? Number(selectedInstrument.tickSize) : undefined,
                              userConfig: tradeRiskConfig || undefined,
                              manualProposalSubmission: true,
                              tradeMode: paperTradingEnabled ? "paper" : quickTradeEnabled ? "quick" : null,
                              product: tradeSetupForm.product,
                              tradable: !String(selectedInstrument.instrumentType || selectedInstrument.type || "").toUpperCase().includes("INDEX"),
                            }}
                            isActive={true}
                            onActivate={() => { }}

                            institutionalDashboardEnabled={algoInstitutionalDashboardEnabled}
                            onInstitutionalDashboardChange={setAlgoInstitutionalDashboardEnabled}

                            candleColors={algoCandleColors}

                            onCandleColorsChange={handleAlgoCandleColorsChange}

                            backgroundColor={algoHomeTheme === "light" ? "#ffffff" : algoChartBackgroundColor}

                            onBackgroundColorChange={handleAlgoChartBackgroundChange}
                            onIndicatorSnapshot={setIndicatorSnapshots}
                          />
                        </Suspense>
                      </div>
                    ) : (
                      <div
                        style={{
                          height: 520, minHeight: 520, maxHeight: 520, display: "flex",
                          alignItems: "center",
                          justifyContent: "center",
                          textAlign: "center",
                          padding: 20,
                          borderRadius: 9,
                          border: "1px dashed rgba(148,163,184,.20)",
                          color: "#8190a8",
                          fontSize: 11,
                          lineHeight: 1.7,
                        }}
                      >
                        Select an instrument using the broker search above.
                        <br />
                        The existing chart will load here.
                      </div>
                    )}
                  </div>

                </div>

                {/* ==================================================
              OPTION EXECUTION
              Instrument search and canonical metadata live here.
              ================================================== */}

                <div className="aj-execution-stack">

                  <div className="aj-panel aj-card aj-option-execution-card">

                    <div className="aj-card-header">

                      <div>
                        <h2 className="aj-card-title">
                          Option Executions
                        </h2>

                        <div className="aj-card-subtitle">
                          {FEED_LABELS[feed]} · Signal driven
                          execution plan
                        </div>
                      </div>

                      <Target
                        size={19}
                        color="#60a5fa"
                      />

                    </div>

                    <div className="aj-execution-overview">
                      <div className="aj-option-summary">
                        <div className="aj-option-field">
                          <span>Underlying</span>
                          <strong>{selectedUnderlying}</strong>
                        </div>
                        <div className="aj-option-field">
                          <span>Signal</span>
                          <strong className={previewDirection === "LONG" ? "aj-positive" : previewDirection === "SHORT" ? "aj-negative" : "aj-pending"}>
                            {previewDirection}
                          </strong>
                        </div>
                        <div className="aj-option-field">
                          <span>Option Type</span>
                          <strong>{previewOptionType === "CE" ? "CALL · CE" : previewOptionType === "PE" ? "PUT · PE" : "—"}</strong>
                        </div>
                        <div className="aj-option-field">
                          <span>Strike</span>
                          <strong>{previewStrike === null ? "—" : previewPrice(previewStrike)}</strong>
                        </div>
                        <div className="aj-option-field">
                          <span>Expiry</span>
                          <strong>{previewExpiry}</strong>
                        </div>
                        <div className="aj-option-field">
                          <span>Quantity</span>
                          <div className="aj-quantity-control" aria-label="Adjust lot count">
                            <button type="button" aria-label="Remove one lot" disabled={lotSize === null || quantityLots <= 1} onClick={() => setQuantityLots(value => Math.max(1, value - 1))}><Minus size={12} /></button>
                            <strong>{lotSize === null ? "—" : quantityLots}</strong>
                            <button type="button" aria-label="Add one lot" disabled={lotSize === null} onClick={() => setQuantityLots(value => value + 1)}><Plus size={12} /></button>
                            <small>{lotSize === null ? "lot size n/a" : quantityLots === 1 ? `1 lot = ${lotSize} qty` : `${quantityLots} lots = ${optionQuantity} qty`}</small>
                          </div>
                        </div>
                        <div className="aj-option-field">
                          <span>Entry</span>
                          <strong>{previewPrice(previewEntry)}</strong>
                        </div>
                        <div className="aj-option-field">
                          <span>Entry Status</span>
                          <strong className={entryConfirmed ? "aj-positive" : "aj-pending"}>
                            {previewEntryStatus}
                          </strong>
                        </div>
                      </div>

                      <section className="aj-mentor-preview aj-spot-mentor-grid" aria-label="AJ Spot Mentor preview">
                        <div className="aj-mentor-preview-head">
							<div className="aj-mentor-title">🧠 AJ Spot Mentor Advice</div>
						</div>

                        <div className="aj-spot-mentor-grid-body">
                          <div className="aj-spot-mentor-cell mood">
                            <span>Market Mood</span>
                            <strong>{mentor?.marketMood && mentor.marketMood !== "-" ? mentor.marketMood : "WAITING FOR MENTOR DATA"}</strong>
                          </div>
                          <div className="aj-spot-mentor-cell advice right">
                            <span>Mentor Advice</span>
                            <strong>{mentor?.mentorAdvice && mentor.mentorAdvice !== "-" ? mentor.mentorAdvice : "WAITING FOR BREAKOUT"}</strong>
                          </div>

                          <div className="aj-spot-mentor-cell strike-ce">
                            <span>Best CE Strike</span>
                            <strong>{mentor?.bestCE && mentor.bestCE !== "-" ? mentor.bestCE : "—"}</strong>
                          </div>
                          <div className="aj-spot-mentor-cell strike-pe right">
                            <span>Best PE Strike</span>
                            <strong>{mentor?.bestPE && mentor.bestPE !== "-" ? mentor.bestPE : "—"}</strong>
                          </div>

                          <div className="aj-spot-mentor-cell metric">
                            <span>Spot</span>
                            <strong>{mentor?.spotPrice ? previewPrice(mentor.spotPrice) : "—"}</strong>
                          </div>

                          <div className="aj-spot-mentor-cell expiry right">
                            <span>Expiry</span>
                            <strong>{previewExpiry}</strong>
                          </div>

                          <div className="aj-spot-mentor-cell timeframe">
                            <span>Zone Timeframe</span>
                            <strong>{mentor?.timeframeRule || "Mentor timeframe pending"}</strong>
                          </div>
                        </div>
                      </section>
                    </div>

                    {/* Execution actions are grouped with the setup generator below. */}

                    {}
                    {}
                    <div className="aj-market-analysis-direction" aria-live="polite">
                      <div className="aj-market-direction-main">
                        {<button
                          type="button"
                          aria-label="Run NIFTY 50 market sentiment analysis"
                          aria-busy={marketAnalysisBusy}
                          disabled={marketAnalysisBusy}
                          onClick={async () => {
                            if (marketAnalysisBusy) return;
                            const analysisMode = offSessionAnalysisModeRef.current;
                            let responseCode = "";
                            setMarketAnalysisBusy(true);
                            setMarketAnalysisError("");
                            setMarketAnalysisResult(null);

                            setMarketAnalysisDiagnostics([{
                              at: new Date().toISOString(),
                              level: "info",
                              stage: "client.request",
                              message: "Market Analysis button clicked.",
                              details: {
                                selectedSearchText: String(searchText ?? "").trim().slice(0, 120) || null,
                                preset: "NIFTY 50 Market Sentiment",
                              },
                            }]);

                            try {
                              let response = await fetch("/api/market-analysis/run", {
                                method: "POST",
                                credentials: "include",
                                cache: "no-store",
                                headers: {
                                  "Content-Type": "application/json",
                                  Accept: "application/json",
                                },
                                body: JSON.stringify({
                                  selectedSymbol: (selectedInstrument ? instrumentLabel(selectedInstrument) : "NIFTY 50").slice(0, 120),
                                  analysisMode,
                                  niftyNearestExpiry,
                                }),
                              });

                              let payload = await response.json().catch(() => null);
                              responseCode = String(payload?.code ?? "");

                              if (responseCode === "OFF_SESSION_ANALYSIS_REQUIRED") {
                                setShowOffSessionAnalysisPrompt(true);
                                setMarketAnalysisDiagnostics(previous => [...previous, {
                                  at: new Date().toISOString(),
                                  level: "info",
                                  stage: "market_data.off_session_choice_required",
                                  message: "The market is closed. Choose pre-market or post-market analysis to continue.",
                                  details: { endpoint: "/api/market-analysis/run" },
                                }].slice(-60));
                                return;
                              }

                              if (response.ok && payload?.requiresBrowserAI === true) {
                                const prepared = payload;
                                let rawOutput = "";
                                try {
                                  rawOutput = await puterChat(String(prepared.prompt || ""), String(prepared.model || "gpt-6-luna"));
                                } catch (puterError) {
                                  const message = puterError instanceof Error ? puterError.message : "Puter browser request failed.";
                                  response = await fetch("/api/market-analysis/puter-result", {
                                    method: "POST", credentials: "include", cache: "no-store",
                                    headers: { "Content-Type": "application/json", Accept: "application/json" },
                                    body: JSON.stringify({ analysisToken: prepared.analysisToken, error: message }),
                                  });
                                  payload = await response.json().catch(() => null);
                                }
                                if (rawOutput) {
                                  response = await fetch("/api/market-analysis/puter-result", {
                                    method: "POST", credentials: "include", cache: "no-store",
                                    headers: { "Content-Type": "application/json", Accept: "application/json" },
                                    body: JSON.stringify({ analysisToken: prepared.analysisToken, rawOutput }),
                                  });
                                  payload = await response.json().catch(() => null);
                                }
                              }

                              if (Array.isArray(payload?.diagnostics)) {
                                const responseProvider = typeof payload.provider === "string" ? payload.provider : "";
                                const responseModel = typeof payload.model === "string" ? payload.model : "";
                                const responseDiagnostics = (payload.diagnostics as MarketAnalysisDiagnostic[]).map(event =>
                                  event.stage === "analysis.completed"
                                    ? { ...event, details: { ...(event.details ?? {}), provider: event.details?.provider || responseProvider, model: event.details?.model || responseModel } }
                                    : event
                                );
                                setMarketAnalysisDiagnostics(previous => {
                                  const startEvent = previous.find(event => event.stage === "client.request");
                                  return [...(startEvent ? [startEvent] : []), ...responseDiagnostics];
                                });
                              }

                              if (!response.ok || !payload?.success) {
                                throw new Error(payload?.error || "Market analysis request failed.");
                              }

                              setMarketAnalysisResult(payload as MarketAnalysisPayload);
                            } catch (error) {
                              const message = error instanceof Error ? error.message : "Market analysis failed.";
                              if (responseCode === "OFF_SESSION_ANALYSIS_REQUIRED") return;
                              setMarketAnalysisResult(null);
                              setMarketAnalysisError(message);

                              setMarketAnalysisDiagnostics(previous => [...previous, {
                                at: new Date().toISOString(),
                                level: "error",
                                stage: "client.error",
                                message,
                                details: {
                                  selectedSearchText: String(searchText ?? "").trim().slice(0, 120) || null,
                                  endpoint: "/api/market-analysis/run",
                                },
                              }].slice(-60));
                            } finally {
                              setMarketAnalysisBusy(false);
                              if (responseCode !== "OFF_SESSION_ANALYSIS_REQUIRED") {
                                offSessionAnalysisModeRef.current = null;
                              }
                            }
                          }}
                          id="aj-market-analysis-run"
                          className="aj-card-title"
                          style={{
                            display: "inline-flex",
                            alignItems: "center",
                            gap: 8,
                            margin: 0,
                            padding: "10px 14px",
                            borderRadius: 9,
                            border: `1px solid ${algoHomeTheme === "light" ? "#2563eb" : "rgba(59,130,246,.55)"}`,
                            background: algoHomeTheme === "light" ? "#e8eef8" : "rgba(37,99,235,.16)",
                            color: algoHomeTheme === "light" ? "#1d4ed8" : "#bfdbfe",
                            fontSize: 14,
                            fontWeight: 800,
                            cursor: marketAnalysisBusy ? "wait" : "pointer",
                            opacity: marketAnalysisBusy ? 0.75 : 1,
                            fontFamily: "inherit"
                          }}
                        >
                          {marketAnalysisBusy ? "Analyzing market…" : <><TrendingUp size={16} /> Market Analysis</>}
                        </button>}
                        <div className="aj-eyebrow">MARKET ANALYSIS DIRECTION</div>
                        <div
                          className={`aj-market-direction-signal ${marketAnalysisError && !marketAnalysisResult && !marketAnalysisBusy ? "is-unavailable" : ""}`}
                          style={{
                            color: marketAnalysisResult?.sentiment === "POSITIVE"
                              ? "#16a34a"
                              : marketAnalysisResult?.sentiment === "NEGATIVE"
                                ? "#dc2626"
                                : algoHomeTheme === "light" ? "#102A56" : "#e2e8f0"
                          }}
                        >
                          {marketAnalysisBusy
                            ? <><Circle size={20} /><span>ANALYZING MARKET…</span></>
                            : marketAnalysisResult?.sentiment === "POSITIVE"
                              ? <><TrendingUp size={22} strokeWidth={2.5} /><span>BUY SIGNAL</span></>
                              : marketAnalysisResult?.sentiment === "NEGATIVE"
                                ? <><ArrowDownRight size={22} strokeWidth={2.5} /><span>SELL SIGNAL</span></>
                                : marketAnalysisResult
                                  ? <><Circle size={15} /><span>NEUTRAL · NO TRADE</span></>
                                  : <><Circle size={15} /><span>{marketAnalysisError ? "ANALYSIS UNAVAILABLE" : "WAITING FOR ANALYSIS"}</span></>}
                        </div>
                      </div>

                      <div className="aj-market-direction-details">
                        <div className="aj-market-direction-row">
                          <span>Direction</span>
                          <strong
                            style={{
                              color: marketAnalysisResult?.sentiment === "POSITIVE"
                                ? "#16a34a"
                                : marketAnalysisResult?.sentiment === "NEGATIVE"
                                  ? "#dc2626"
                                  : algoHomeTheme === "light" ? "#102A56" : "#e2e8f0"
                            }}
                          >
                            {marketAnalysisResult?.sentiment === "POSITIVE"
                              ? "BULLISH · CALL"
                              : marketAnalysisResult?.sentiment === "NEGATIVE"
                                ? "BEARISH · PUT"
                                : marketAnalysisResult
                                  ? "NEUTRAL"
                                  : "NOT AVAILABLE"}
                          </strong>
                        </div>
                        <div className="aj-market-direction-reason" style={{ color: algoHomeTheme === "light" ? "#102A56" : "#cbd5e1", opacity: 1 }}>
                          {marketAnalysisBusy
                            ? "Market analysis is running."
                            : marketAnalysisResult?.reason || marketAnalysisError || "Run Market Analysis to determine the final direction."}
                        </div>
                        <div className="aj-market-direction-note" style={{ color: algoHomeTheme === "light" ? "#526987" : "#8190a8", opacity: 1 }}>
                          This direction follows the real Market Analysis result. It does not submit an order.
                        </div>
                      </div>
                    </div>

                    <div className="aj-execution-lower-grid">
                      <div className="aj-pipeline-card">
                        <div className="aj-eyebrow">EXECUTION PIPELINE</div>
                        <div className="aj-pipeline-steps">
                          {[
                            ["01", "Signal", lifecycleState, "#4ade80"],
                            ["02", "Option", selectedIsOption ? selectedLabel : previewStrike !== null ? "Mentor strike" : "Waiting", selectedIsOption || previewStrike !== null ? "#4ade80" : "#94a3b8"],
                            ["03", "Order", paperTradingEnabled ? "Paper order" : quickTradeEnabled ? "Quick Trade" : "Disabled", paperTradingEnabled ? "#67e8f9" : quickTradeEnabled ? "#16a34a" : "#94a3b8"],
                            ["04", "Filled", paperTradingEnabled ? "Simulated" : quickTradeEnabled ? "Live mode" : "Disabled", paperTradingEnabled ? "#67e8f9" : quickTradeEnabled ? "#16a34a" : "#94a3b8"],
                          ].map(([step, label, value, color]) => (
                            <div className="aj-pipeline-step" key={String(step)}>
                              <span className="aj-pipeline-number">{step}</span>
                              <span className="aj-pipeline-label">{label}</span>
                              <strong
                                style={{
                                  color: String(color),
                                  ...(label === "Option" && selectedIsOption
                                    ? { maxWidth: "100%", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" as const }
                                    : {}),
                                }}
                                title={label === "Option" && selectedIsOption ? selectedLabel : undefined}
                              >{value}</strong>
                            </div>
                          ))}
                        </div>
                        <div className="aj-lifecycle-inline">
                          <div className="aj-eyebrow">SIGNAL LIFECYCLE</div>
                          <div className="aj-lifecycle-track">
                            {[
                              ["Signal", "DETECTED", true],
                              ["Entry", "WAITING", false],
                              ["Position", "PENDING", false],
                              ["Targets", "PENDING", false],
                              ["Exit", "PENDING", false],
                            ].map(([label, state, active]) => (
                              <div className="aj-lifecycle-stage" key={String(label)}>
                                <span className={`aj-lifecycle-marker ${active ? "is-active" : ""}`}>
                                  {active ? "✓" : "○"}
                                </span>
                                <span className="aj-lifecycle-label">{label}</span>
                                <strong className={active ? "is-active" : ""}>{state}</strong>
                              </div>
                            ))}
                          </div>
                        </div>
                      </div>

                      <div className="aj-targets-card">
                        <div className="aj-eyebrow">TARGETS & RISK</div>
                        <div className="aj-targets aj-targets-compact aj-targets-ladder">
                          <div className={`aj-target ${previewTargets.tp3Hit ? "hit" : "wait"}`}>
                            <span className="aj-target-name"><span className={`aj-target-check ${previewTargets.tp3Hit ? "is-hit" : ""}`}>✓</span>TP3 · {previewPrice(previewTargets.tp3)}</span><span>{previewTargets.tp3Hit ? "✓ HIT" : "WAITING"}</span>
                          </div>
                          <div className="aj-target wait aj-target-step">
                            <span className="aj-target-name"><span className={`aj-target-check ${previewTargets.tp2Hit ? "is-hit" : ""}`}>✓</span>TP2 · {previewPrice(previewTargets.tp2)}</span><span>{previewTargets.tp2Hit ? "✓ HIT" : "WAITING"}</span>
                          </div>
                          <div className={`aj-target ${previewTargets.tp1Hit ? "hit" : "wait"} aj-target-step`}>
                            <span className="aj-target-name"><span className={`aj-target-check ${previewTargets.tp1Hit ? "is-hit" : ""}`}>✓</span>TP1 · {previewPrice(previewTargets.tp1)}</span><span>{previewTargets.tp1Hit ? "✓ HIT" : "WAITING"}</span>
                          </div>
                          <div className="aj-target stop">
                            <span>Stop Loss · {previewPrice(previewStop)}</span><span>{previewStop !== null && previewStop !== undefined ? "INDICATOR LEVEL" : "—"}</span>
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Trade Setup Generator from Market Analysis */}

                </div>

              </section>

              {}
              {}
              <div
                className="aj-panel aj-card aj-signal-breakdown-card"
                style={{
                  minWidth: 0,

                  background: algoHomeTheme === "light" ? "#ffffff" : "rgba(9,15,29,.96)",
                  border: `1px solid ${algoHomeTheme === "light" ? "#dce4ef" : "rgba(96,165,250,.16)"}`,
                  color: algoHomeTheme === "light" ? "#172033" : "#e7edf7"
                }}
              >
                <div
                  style={{
                    display: "flex",
                    alignItems: "flex-start",
                    justifyContent: "space-between",
                    gap: 12,
                    flexWrap: "wrap",
                    marginBottom: 13
                  }}
                >
                  <h3 style={{ margin: 0, fontSize: 16, fontWeight: 850 }}>
                    Signal Breakdown
                  </h3>
                  <span
                    style={{
                      padding: "4px 8px",
                      borderRadius: 999,
                      fontSize: 9,
                      fontWeight: 850,
                      letterSpacing: ".06em",
                      color: algoHomeTheme === "light" ? "#64748b" : "#94a3b8",
                      background: algoHomeTheme === "light" ? "#f1f5f9" : "rgba(148,163,184,.10)",
                      border: `1px solid ${algoHomeTheme === "light" ? "#e2e8f0" : "rgba(148,163,184,.14)"}`
                    }}
                  >
                    {marketAnalysisBusy ? "ANALYZING" : marketAnalysisResult ? "AI RESULTS" : marketAnalysisError ? "DATA CHECK" : "READY TO ANALYZE"}
                  </span>
                  <p
                    style={{
                      flexBasis: "100%",
                      margin: "-4px 0 0",
                      color: algoHomeTheme === "light" ? "#64748b" : "#8190a8",
                      fontSize: 11,
                      lineHeight: 1.5
                    }}
                  >
                    {marketAnalysisError || (marketAnalysisResult ? marketAnalysisResult.reason + " · " + marketAnalysisResult.dataStatus : "Click Market Analysis to fetch a verified market snapshot and AI sentiment. No sample values are presented as analysis.")}
                  </p>
                </div>

                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "repeat(auto-fit, minmax(92px, 1fr))",
                    gap: 9
                  }}
                >
                  {(marketAnalysisResult?.breakdown ?? ([
                    { label: "AI SENTIMENT", value: "NOT ANALYSED", tone: "neutral" },
                    { label: "NIFTY 50", value: "No verified quote", tone: "plain" },
                    { label: "GLOBAL CUES", value: "Not analysed", tone: "plain" },
                    { label: "ASIAN CUES", value: "Not analysed", tone: "plain" },
                    { label: "CRUDE OIL", value: "Not analysed", tone: "plain" },
                    { label: "USD/INR", value: "Not analysed", tone: "plain" },
                    { label: "GAP ANALYSIS", value: "Not analysed", tone: "plain" },
                    { label: "DATA STATUS", value: "Awaiting analysis", tone: "plain" }
                  ] as const)).map((item) => (
                    <div
                      key={item.label}
                      title={`${item.label}: ${item.value}. Preview placeholder only.`}
                      style={{
                        minWidth: 0,
                        minHeight: 34,
                        padding: "6px 8px",
                        display: "flex",
                        flexDirection: "column",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: 6,
                        textAlign: "center",
                        borderRadius: 11,
                        background: algoHomeTheme === "light" ? "#f1f5f9" : "rgba(148,163,184,.08)",
                        border: `1px solid ${algoHomeTheme === "light" ? "#edf1f6" : "rgba(148,163,184,.06)"}`
                      }}
                    >
                      <span
                        style={{
                          fontSize: 9,
                          lineHeight: 1.3,
                          fontWeight: 850,
                          letterSpacing: ".035em",
                          color: algoHomeTheme === "light" ? "#64748b" : "#8493aa"
                        }}
                      >
                        {item.label}
                      </span>

                      <span
                        style={{
                          display: "inline-flex",
                          justifyContent: "center",
                          alignItems: "center",
                          maxWidth: "100%",
                          padding: item.tone === "plain" ? "0" : "5px 10px",
                          borderRadius: 999,
                          fontSize: 11,
                          fontWeight: item.tone === "plain" ? 500 : 750,
                          overflowWrap: "anywhere",
                          color: item.tone === "negative"
                            ? (algoHomeTheme === "light" ? "#dc2626" : "#f87171")
                            : (algoHomeTheme === "light" ? "#64748b" : "#aebbd0"),
                          background: item.tone === "negative"
                            ? (algoHomeTheme === "light" ? "#fff1f2" : "rgba(248,113,113,.09)")
                            : "transparent"
                        }}
                      >
                        {item.value}
                      </span>
                    </div>
                  ))}
                </div>

              </div>

              {}
              <section
                data-aj-market-analysis-technical-log="true"
                style={{
                  width: "100%",
                  minWidth: 0,
                  marginTop: 10,
                  border: "1px solid " + (algoHomeTheme === "light" ? "#d7e0ea" : "rgba(148,163,184,.18)"),
                  borderRadius: 10,
                  background: algoHomeTheme === "light" ? "#ffffff" : "#0b1220",
                  color: algoHomeTheme === "light" ? "#1f2937" : "#e5edf8",
                  overflow: "hidden",
                }}
              >
                <details>
                  <summary
                    style={{
                      cursor: "pointer",
                      padding: "9px 12px",
                      fontSize: 12,
                      fontWeight: 800,
                      color: algoHomeTheme === "light" ? "#334155" : "#cbd5e1",
                    }}
                  >
                    Technical Log · latest run · {marketAnalysisDiagnostics.length} events
                  </summary>

                  <div style={{ padding: "0 10px 10px" }}>
                    {marketAnalysisError && (
                      <div
                        role="alert"
                        style={{
                          padding: "7px 8px",
                          marginBottom: 6,
                          borderRadius: 6,
                          background: algoHomeTheme === "light" ? "#fef2f2" : "rgba(127,29,29,.2)",
                          color: algoHomeTheme === "light" ? "#991b1b" : "#fca5a5",
                          fontSize: 11,
                          overflowWrap: "anywhere",
                        }}
                      >
                        {marketAnalysisError}
                      </div>
                    )}

                    <pre
                      aria-live="polite"
                      style={{
                        margin: 0,
                        boxSizing: "border-box",
                        width: "100%",
                        maxHeight: 155,
                        minHeight: 52,
                        overflowY: "auto",
                        whiteSpace: "pre-wrap",
                        overflowWrap: "anywhere",
                        border: "1px solid " + (algoHomeTheme === "light" ? "#e2e8f0" : "rgba(148,163,184,.16)"),
                        borderRadius: 7,
                        padding: "9px 10px",
                        background: algoHomeTheme === "light" ? "#f8fafc" : "#050a14",
                        color: marketAnalysisError
                          ? (algoHomeTheme === "light" ? "#b91c1c" : "#fca5a5")
                          : (algoHomeTheme === "light" ? "#334155" : "#cbd5e1"),
                        fontFamily: "Consolas, ui-monospace, monospace",
                        fontSize: 11,
                        lineHeight: 1.65,
                      }}
                    >
                      {formatMarketAnalysisTechnicalLog(marketAnalysisDiagnostics) ||
                        "Waiting for current Market Analysis to complete. Click the button to start a new run."}
                    </pre>
                  </div>
                </details>
              </section>

              {}
              <div
                className="aj-panel aj-card aj-trade-setup-card"
                style={{
                  marginTop: 16,
                  padding: 16,
                  border: `1px solid ${algoHomeTheme === "light" ? "#dce4ef" : "rgba(96,165,250,.16)"}`,
                  borderRadius: 12,
                  background: algoHomeTheme === "light" ? "#f8fafc" : "rgba(9,15,29,.96)",
                  color: algoHomeTheme === "light" ? "#172033" : "#e7edf7"
                }}
              >
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, marginBottom: 12, flexWrap: "wrap" }}>
                  <h3 style={{ margin: 0, fontSize: 16, fontWeight: 850 }}>Trade Setup Generator</h3>
                  <span style={{ padding: "4px 8px", borderRadius: 999, fontSize: 9, fontWeight: 850, letterSpacing: ".06em", color: algoHomeTheme === "light" ? "#64748b" : "#94a3b8", background: algoHomeTheme === "light" ? "#f1f5f9" : "rgba(148,163,184,.10)", border: `1px solid ${algoHomeTheme === "light" ? "#e2e8f0" : "rgba(148,163,184,.14)"}` }}>
                    {tradeSetupDiscoveryBusy ? "ANALYZING" : generateSetupBusy ? "GENERATING" : generateSetupResult ? "PROPOSAL READY" : selectedInstrument ? `CHART · ${instrumentLabel(selectedInstrument)}` : "ANALYZE INDEX OPTIONS"}
                  </span>
                </div>

                <p style={{ margin: "0 0 12px", fontSize: 12, color: algoHomeTheme === "light" ? "#64748b" : "#94a3b8", lineHeight: 1.5 }}>
                  Enter your capital, choose a reward/risk target, then save a proposal or place an order using the enabled trade mode.
                </p>

                <div role="group" aria-label="Trade setup broker context" style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 10, flexWrap: "wrap", fontSize: 11 }}>
                  <span style={{ fontWeight: 700 }}>Market-data source</span>
                  <strong>{FEED_LABELS[feed]}</strong>
                </div>

                <div style={{ marginBottom: 10, padding: "9px 11px", borderRadius: 8, border: `1px solid ${algoHomeTheme === "light" ? "#dbe3ee" : "rgba(148,163,184,.18)"}`, fontSize: 11, color: algoHomeTheme === "light" ? "#475569" : "#cbd5e1" }}>
                  <strong style={{ marginRight: 6, color: algoHomeTheme === "light" ? "#172033" : "#e7edf7" }}>Chart instrument:</strong>
                  {selectedInstrument ? instrumentLabel(selectedInstrument) : "None selected — Generate Trade Setup will analyze the market and shortlist NIFTY 50 / SENSEX from this broker’s Option Chain (o)."}
                </div>
                {tradeSetupDiscovery && (
                  <div role="status" style={{ marginBottom: 10, fontSize: 11, color: algoHomeTheme === "light" ? "#475569" : "#cbd5e1" }}>
                    Market analysis: <strong>{tradeSetupDiscovery.sentiment}</strong> · Suggested underlying: <strong>{selectedTradeSetupCandidate?.displayName || tradeSetupDiscovery.recommendedRoot}</strong>
                    {selectedTradeSetupCandidate?.expiry ? ` · Nearest broker expiry: ${formatExpiry(selectedTradeSetupCandidate.expiry, feed) || selectedTradeSetupCandidate.expiry}` : " · No active option expiry found"}
                  </div>
                )}
                {tradeSetupDiscoveryError && <p role="alert" style={{ margin: "0 0 10px", color: "#ef4444", fontSize: 11 }}>{tradeSetupDiscoveryError}</p>}

                <div
                  className="aj-trade-setup-action-grid"
                  style={{
                    display: "grid",
                    gridTemplateColumns: "repeat(4, minmax(0, 1fr))",
                    gap: 10,
                    width: "100%",
                    marginBottom: 10,
                    alignItems: "stretch"
                  }}
                >
                  <button
                    type="button"
                    className="aj-primary"
                    onClick={() => {
                      if (marketAnalysisBusy || tradeSetupDiscoveryBusy || generateSetupBusy) return;
                      tradeSetupDiscoveryAbortRef.current?.abort();
                      tradeSetupDiscoveryAbortRef.current = new AbortController();
                      tradeSetupDiscoveryPendingRef.current = true;
                      tradeSetupDiscoveryTargetRef.current = {
                        feed,
                        instrument: selectedInstrument,
                        chart: {
                          chartSymbol: indicatorSnapshots.chartSymbol,
                          chartSpotPrice: indicatorSnapshots.chartSpotPrice,
                          chartSpotTimestamp: indicatorSnapshots.chartSpotTimestamp,
                          isOptionChart: indicatorSnapshots.isOptionChart,
                        },
                      };
                      setTradeSetupDiscoveryBusy(true);
                      setTradeSetupDiscoveryError("");
                      setTradeSetupDiscovery(null);
                      setGenerateSetupError("");
                      setMarketAnalysisError("");
                      setMarketAnalysisResult(null);
                      window.setTimeout(() => document.getElementById("aj-market-analysis-run")?.click(), 0);
                    }}
                    disabled={generateSetupBusy || marketAnalysisBusy || tradeSetupDiscoveryBusy}
                    id="aj-generate-trade-setup"
                    aria-busy={generateSetupBusy || marketAnalysisBusy || tradeSetupDiscoveryBusy}
                    style={{ width: "100%", minWidth: 0, height: 46, padding: "0 8px", display: "inline-flex", alignItems: "center", justifyContent: "center", gap: 7, whiteSpace: "nowrap", fontSize: 12, lineHeight: 1, boxSizing: "border-box" }}
                  >
                    {tradeSetupDiscoveryBusy || marketAnalysisBusy
                      ? <><span className="aj-spinner" style={{ width: 13, height: 13, borderWidth: 2, flex: "0 0 auto" }} />Analyzing market…</>
                      : generateSetupBusy
                        ? <><span className="aj-spinner" style={{ width: 13, height: 13, borderWidth: 2, flex: "0 0 auto" }} />Generating…</>
                        : <><Target size={14} style={{ flex: "0 0 auto" }} />Analyze & Generate Trade Setup</>}
                  </button>

                  <button
                    type="button"
                    className="aj-primary aj-light-theme-action"
                    disabled={proposalQueueBusy || !proposalRows.some((item) => item.status === "APPROVED") || (!paperTradingEnabled && !quickTradeEnabled)}
                    onClick={() => void runApprovedQueue()}
                    title="Process only explicitly approved proposals after confirmation."
                    style={{ width: "100%", minWidth: 0, height: 46, padding: "0 8px", display: "inline-flex", alignItems: "center", justifyContent: "center", gap: 7, whiteSpace: "nowrap", fontSize: 12, lineHeight: 1, boxSizing: "border-box" }}
                  >
                    <Bot size={14} style={{ flex: "0 0 auto" }} />{proposalQueueBusy ? "Working…" : "Run Approved Queue"}
                  </button>

                  <button
                    type="button"
                    className="aj-secondary aj-pause-button"
                    disabled={proposalQueueBusy}
                    onClick={() => void toggleProposalPause()}
                    aria-pressed={proposalQueuePaused}
                    title={proposalQueuePaused ? "Resume approved proposal execution." : "Pause execution; proposal generation and review remain available."}
                    style={{ width: "100%", minWidth: 0, height: 46, padding: "0 8px", display: "inline-flex", alignItems: "center", justifyContent: "center", gap: 7, whiteSpace: "nowrap", fontSize: 12, lineHeight: 1, boxSizing: "border-box" }}
                  >
                    <Pause size={14} style={{ flex: "0 0 auto" }} />{proposalQueuePaused ? "Resume" : "Pause"}
                  </button>

                  <button
                    type="button"
                    className="aj-secondary aj-exit-button"
                    disabled
                    style={{ width: "100%", minWidth: 0, height: 46, padding: "0 8px", display: "inline-flex", alignItems: "center", justifyContent: "center", gap: 7, whiteSpace: "nowrap", fontSize: 12, lineHeight: 1, boxSizing: "border-box" }}
                  >
                    <Square size={14} style={{ flex: "0 0 auto" }} />Exit / Close
                  </button>
                </div>

                {showTradeSetupForm && (
                  <div role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !generateSetupBusy) setShowTradeSetupForm(false); }} style={{ position: "fixed", inset: 0, zIndex: 1000, display: "grid", placeItems: "center", padding: 18, background: "rgba(2,6,23,.76)" }}>
                    <form role="dialog" aria-modal="true" aria-labelledby="trade-setup-form-title" onSubmit={handleGenerateTradeSetup} style={{ width: "min(760px, 100%)", maxHeight: "92vh", overflowY: "auto", padding: 20, borderRadius: 14, border: `1px solid ${algoHomeTheme === "light" ? "#cbd5e1" : "rgba(96,165,250,.30)"}`, background: algoHomeTheme === "light" ? "#ffffff" : "#0b1220", color: algoHomeTheme === "light" ? "#172033" : "#e7edf7", boxShadow: "0 24px 80px rgba(0,0,0,.45)" }}>
                      <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 12, marginBottom: 14 }}>
                        <div>
                          <h2 id="trade-setup-form-title" style={{ margin: 0, fontSize: 19 }}>Generate Trade Setup</h2>
                          <p style={{ margin: "6px 0 0", fontSize: 11, color: algoHomeTheme === "light" ? "#64748b" : "#94a3b8" }}>{FEED_LABELS[feed]} · primary account · {selectedTradeSetupCandidate?.displayName || "Index discovery"}</p>
                        </div>
                        <button type="button" className="aj-secondary" onClick={() => setShowTradeSetupForm(false)} disabled={generateSetupBusy} aria-label="Close trade setup form" style={{ minWidth: 34, height: 32, padding: 0 }}><X size={16} /></button>
                      </div>

                      {selectedTradeSetupCandidate && (
                        <section style={{ marginBottom: 15, padding: 12, borderRadius: 9, border: `1px solid ${algoHomeTheme === "light" ? "#dbe3ee" : "rgba(148,163,184,.2)"}`, background: algoHomeTheme === "light" ? "#f8fafc" : "rgba(15,23,42,.55)" }}>
                          {tradeSetupDiscovery && tradeSetupDiscovery.candidates.length > 1 && (
                            <fieldset style={{ border: 0, padding: 0, margin: "0 0 12px" }}>
                              <legend style={{ marginBottom: 7, fontSize: 11, fontWeight: 800 }}>Index shortlist · choose the underlying</legend>
                              <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 8 }}>
                                {tradeSetupDiscovery.candidates.map((candidate) => (
                                  <button key={candidate.root} type="button" className={candidate.root === selectedTradeSetupCandidate.root ? "aj-primary" : "aj-secondary"} onClick={() => { setTradeSetupSelectedRoot(candidate.root); setTradeSetupOptionSide(tradeSetupDiscovery.sentiment === "POSITIVE" ? "CE" : tradeSetupDiscovery.sentiment === "NEGATIVE" ? "PE" : null); setTradeSetupInstrumentType("OPTION"); }} style={{ minHeight: 46, padding: "6px 9px", textAlign: "left" }}>
                                    <strong style={{ display: "block", fontSize: 11 }}>{candidate.displayName}{candidate.root === tradeSetupDiscovery.recommendedRoot ? " · Suggested" : ""}</strong>
                                    <small style={{ fontSize: 9, opacity: .82 }}>{candidate.changePercent === null ? "Trend quote unavailable" : `${candidate.changePercent > 0 ? "+" : ""}${candidate.changePercent.toFixed(2)}%`} · {candidate.expiry ? `expiry ${formatExpiry(candidate.expiry, feed) || candidate.expiry}` : "no active expiry"}</small>
                                  </button>
                                ))}
                              </div>
                            </fieldset>
                          )}

                          <div style={{ display: "flex", flexWrap: "wrap", gap: "4px 14px", alignItems: "baseline", fontSize: 11 }}>
                            <strong style={{ fontSize: 13 }}>{selectedTradeSetupCandidate.displayName}</strong>
                            {selectedTradeSetupCandidate.spotPrice !== null && <span>Underlying {money(selectedTradeSetupCandidate.spotPrice)}</span>}
                            {selectedTradeSetupCandidate.spotFresh && <span style={{ color: "#16a34a" }}>Fresh quote</span>}
                            {selectedTradeSetupCandidate.spotFresh && selectedTradeSetupCandidate.spotAsOf && <small style={{ color: algoHomeTheme === "light" ? "#64748b" : "#94a3b8" }}>
                              As of {new Date(selectedTradeSetupCandidate.spotAsOf).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })}{selectedTradeSetupCandidate.spotAgeMinutes !== null ? ` · ${Math.floor(selectedTradeSetupCandidate.spotAgeMinutes)} min old` : ""}
                            </small>}
                            {selectedTradeSetupCandidate.expiry && <span>Nearest expiry: {formatExpiry(selectedTradeSetupCandidate.expiry, feed) || selectedTradeSetupCandidate.expiry}</span>}
                          </div>
                          <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: 8, marginTop: 9 }}>
                            <span style={{ fontSize: 10, color: algoHomeTheme === "light" ? "#64748b" : "#94a3b8" }}>Market status</span>
                            <strong style={{ display: "inline-flex", alignItems: "center", minHeight: 25, padding: "2px 9px", borderRadius: 999, fontSize: 13, letterSpacing: ".04em", color: tradeSetupDiscovery?.sentiment === "POSITIVE" ? "#22c55e" : tradeSetupDiscovery?.sentiment === "NEGATIVE" ? "#fb7185" : "#fbbf24", background: tradeSetupDiscovery?.sentiment === "POSITIVE" ? "rgba(34,197,94,.12)" : tradeSetupDiscovery?.sentiment === "NEGATIVE" ? "rgba(244,63,94,.12)" : "rgba(245,158,11,.13)", border: `1px solid ${tradeSetupDiscovery?.sentiment === "POSITIVE" ? "rgba(34,197,94,.32)" : tradeSetupDiscovery?.sentiment === "NEGATIVE" ? "rgba(244,63,94,.32)" : "rgba(245,158,11,.32)"}` }}>
                              {tradeSetupDiscovery?.sentiment === "POSITIVE" ? "BULLISH" : tradeSetupDiscovery?.sentiment === "NEGATIVE" ? "BEARISH" : "NEUTRAL"}
                            </strong>
                          </div>
                          <p style={{ margin: "5px 0 0", fontSize: 10, lineHeight: 1.45, color: algoHomeTheme === "light" ? "#64748b" : "#94a3b8" }}>
                            {tradeSetupDiscovery?.reason || "Market snapshot analysis completed."} {selectedTradeSetupCandidate.isIndex ? "The recommendation uses verified index quotes and this broker’s listed contracts." : "This sentiment is broad-market context; the selected stock price comes from its chart."}
                          </p>

                          {!selectedTradeSetupCandidate.isIndex && selectedTradeSetupCandidate.expiry && (
                            <fieldset style={{ border: 0, padding: 0, margin: "12px 0 0" }}>
                              <legend style={{ marginBottom: 7, fontSize: 11, fontWeight: 800 }}>Trade instrument</legend>
                              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                                {([["EQUITY", "Stock buying"], ["OPTION", "Stock options"]] as const).map(([value, label]) => (
                                  <label key={value} style={{ display: "inline-flex", alignItems: "center", gap: 6, padding: "7px 10px", borderRadius: 7, border: `1px solid ${tradeSetupInstrumentType === value ? "#3b82f6" : "rgba(148,163,184,.24)"}`, cursor: "pointer", fontSize: 10, fontWeight: 700 }}>
                                    <input type="radio" name="tradeSetupInstrumentType" checked={tradeSetupInstrumentType === value} onChange={() => setTradeSetupInstrumentType(value)} />{label}
                                  </label>
                                ))}
                              </div>
                            </fieldset>
                          )}

                          {tradeSetupInstrumentType === "OPTION" && (
                            <div style={{ marginTop: 12 }}>
                              <fieldset style={{ border: 0, padding: 0, margin: "0 0 10px" }}>
                                <legend style={{ marginBottom: 7, fontSize: 11, fontWeight: 800 }}>Option direction {tradeSetupDiscovery?.sentiment === "NEUTRAL" ? "· choose CE or PE" : `· AI trend suggests ${tradeSetupDiscovery?.sentiment === "POSITIVE" ? "CE" : "PE"}`}</legend>
                                <div style={{ display: "flex", gap: 8 }}>
                                  {(["CE", "PE"] as const).map((side) => (
                                    <label key={side} style={{ display: "inline-flex", alignItems: "center", gap: 6, padding: "7px 12px", borderRadius: 7, border: `1px solid ${tradeSetupOptionSide === side ? "#3b82f6" : "rgba(148,163,184,.24)"}`, cursor: "pointer", fontSize: 10, fontWeight: 800 }}>
                                      <input type="radio" name="tradeSetupOptionSide" checked={tradeSetupOptionSide === side} onChange={() => setTradeSetupOptionSide(side)} />{side === "CE" ? "Call (CE)" : "Put (PE)"}
                                    </label>
                                  ))}
                                </div>
                              </fieldset>
                              <fieldset style={{ border: 0, padding: 0, margin: 0 }}>
                                <legend style={{ marginBottom: 7, fontSize: 11, fontWeight: 800 }}>Strike preference · ITM selected by default</legend>
                                <div style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: 7 }}>
                                  {(["ITM", "ATM", "OTM"] as const).map((moneyness) => {
                                    const contract = tradeSetupOptionSide ? selectedTradeSetupCandidate.contracts[tradeSetupOptionSide][moneyness] : null;
                                    return (
                                      <button key={moneyness} type="button" className={tradeSetupMoneyness === moneyness ? "aj-primary" : "aj-secondary"} disabled={!contract} onClick={() => setTradeSetupMoneyness(moneyness)} style={{ minHeight: 54, padding: "6px 8px", display: "grid", gap: 3, textAlign: "left" }}>
                                        <strong style={{ fontSize: 10 }}>{moneyness}</strong>
                                        <small style={{ fontSize: 9, opacity: .82 }}>{contract ? instrumentLabel(contract) : !tradeSetupOptionSide ? "Choose CE or PE first" : (selectedTradeSetupCandidate.spotFresh ? "No listed strike" : "Need a fresh spot quote")}</small>
                                      </button>
                                    );
                                  })}
                                </div>
                              </fieldset>
                              {!selectedTradeSetupCandidate.expiry && <p role="status" style={{ margin: "8px 0 0", color: "#f59e0b", fontSize: 10 }}>This broker master returned no active option contracts for {selectedTradeSetupCandidate.displayName}.</p>}
                              {selectedTradeSetupCandidate.expiry && !selectedTradeSetupCandidate.spotFresh && <p role="status" style={{ margin: "8px 0 0", color: "#f59e0b", fontSize: 10 }}>{selectedChartMatchesProposal ? "The exact option selected on the chart can be proposed as selected; moneyness is not verified without a fresh underlying quote." : "Contracts are listed, but a quote no older than 15 minutes is required before ITM/ATM/OTM can be identified."}</p>}
                              {selectedTradeSetupCandidate.spotFresh && tradeSetupOptionSide && selectedProposalInstrument && <p style={{ margin: "8px 0 0", fontSize: 10, color: algoHomeTheme === "light" ? "#334155" : "#cbd5e1" }}>Selected contract: <strong>{instrumentLabel(selectedProposalInstrument)}</strong></p>}
                              {!selectedTradeSetupCandidate.spotFresh && selectedChartMatchesProposal && selectedProposalInstrument && <p style={{ margin: "8px 0 0", fontSize: 10, color: algoHomeTheme === "light" ? "#334155" : "#cbd5e1" }}>Chart-selected contract: <strong>{instrumentLabel(selectedProposalInstrument)}</strong></p>}
                            </div>
                          )}
                        </section>
                      )}

                      <fieldset style={{ border: 0, padding: 0, margin: "0 0 16px" }}>
                        <legend style={{ marginBottom: 8, fontSize: 12, fontWeight: 800 }}>Proposal source</legend>
                        <div style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: 8 }}>
                          {([
                            ["AI_SKILLS", "AI Skills", "Fresh market data and your configured trading skills"],
                            ["AJ_INDICATOR", "AJIndicator", "Use the current AJIndicator BUY setup"],
                            ["AJ_SPOT_SNIPER", "AJSpotSniper", "Use the current open Sniper BUY trade"],
                          ] as const).map(([source, label, description]) => (
                            <label key={source} style={{ display: "flex", gap: 8, alignItems: "flex-start", padding: 10, borderRadius: 9, border: `1px solid ${tradeSetupForm.source === source ? "#3b82f6" : (algoHomeTheme === "light" ? "#dbe3ee" : "rgba(148,163,184,.2)")}`, background: tradeSetupForm.source === source ? (algoHomeTheme === "light" ? "#eff6ff" : "rgba(59,130,246,.13)") : "transparent", cursor: "pointer" }}>
                              <input type="radio" name="tradeSetupSource" value={source} checked={tradeSetupForm.source === source} onChange={() => {
                                setTradeSetupForm((current) => ({ ...current, source }));
                                if (source === "AJ_INDICATOR") setAlgoIndicators((current) => ({ ...current, ajindicator: true }));
                                if (source === "AJ_SPOT_SNIPER") setAlgoIndicators((current) => ({ ...current, ajspotsniper: true }));
                              }} style={{ marginTop: 2, accentColor: "#3b82f6" }} />
                              <span><strong style={{ display: "block", fontSize: 11 }}>{label}</strong><small style={{ display: "block", marginTop: 4, color: algoHomeTheme === "light" ? "#64748b" : "#94a3b8", fontSize: 9, lineHeight: 1.4 }}>{description}</small></span>
                            </label>
                          ))}
                        </div>
                        {tradeSetupForm.source !== "AI_SKILLS" && <p role="status" style={{ margin: "8px 0 0", fontSize: 10, color: indicatorSetupSignal ? "#16a34a" : (algoHomeTheme === "light" ? "#b45309" : "#fbbf24") }}>
                          {indicatorSetupStatus}
                        </p>}
                      </fieldset>

                      <label style={{ display: "grid", gap: 6, marginBottom: 12, fontSize: 11, fontWeight: 800 }}>
                        Trading budget / capital (INR)
                        <input
                          required type="number" min="1" step="any" inputMode="decimal"
                          value={tradeSetupForm.budget}
                          onChange={(event) => {
                            const budget = event.target.value;
                            setTradeSetupForm((current) => ({ ...current, budget, ...deriveTradeSetupRiskValues(budget, current.min_reward_risk) }));
                          }}
                          placeholder="Example: 10000"
                          aria-label="Trading budget or capital in Indian rupees"
                          style={{ height: 42, boxSizing: "border-box", padding: "0 10px", border: "1px solid var(--border-primary)", borderRadius: 7, background: "var(--bg-panel-secondary)", color: "var(--text-primary)", fontSize: 14 }}
                        />
                      </label>

                      <fieldset style={{ border: 0, padding: 0, margin: "0 0 12px" }}>
                        <legend style={{ marginBottom: 7, fontSize: 11, fontWeight: 800 }}>Minimum reward for each ₹1 at risk</legend>
                        <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 8 }}>
                          {([["2", "1 : 2", "Balanced target"], ["3", "1 : 3", "Higher target"]] as const).map(([ratio, title, description]) => (
                            <label key={ratio} style={{ display: "flex", alignItems: "center", gap: 9, minHeight: 46, padding: "7px 10px", borderRadius: 8, border: `1px solid ${tradeSetupForm.min_reward_risk === ratio ? "#3b82f6" : (algoHomeTheme === "light" ? "#dbe3ee" : "rgba(148,163,184,.24)")}`, background: tradeSetupForm.min_reward_risk === ratio ? (algoHomeTheme === "light" ? "#eff6ff" : "rgba(59,130,246,.13)") : "transparent", cursor: "pointer" }}>
                              <input
                                type="radio" name="tradeSetupRewardRisk" value={ratio}
                                checked={tradeSetupForm.min_reward_risk === ratio}
                                onChange={() => setTradeSetupForm((current) => ({ ...current, ...deriveTradeSetupRiskValues(current.budget, ratio) }))}
                                style={{ accentColor: "#3b82f6" }}
                              />
                              <span><strong style={{ fontSize: 12 }}>{title}</strong><small style={{ display: "block", marginTop: 2, opacity: .75, fontSize: 9 }}>{description}</small></span>
                            </label>
                          ))}
                        </div>
                      </fieldset>
                      <div role="status" style={{ marginBottom: 12, padding: "8px 10px", borderRadius: 7, background: algoHomeTheme === "light" ? "#f8fafc" : "rgba(15,23,42,.55)", fontSize: 10, lineHeight: 1.5 }}>
                        Defaults from your capital: risk cap {money(Number(tradeSetupForm.max_loss_per_trade_inr))} per trade · cash reserve {tradeSetupForm.cash_buffer_pct}% · order cap {money(Number(tradeSetupForm.max_order_inr))} · target at least 1:{tradeSetupForm.min_reward_risk}.
                        <span style={{ display: "block", marginTop: 3, opacity: .75 }}>These are editable starting limits, not a return promise. A broker’s minimum lot or fresh quote may make a trade too large for this budget.</span>
                      </div>

                      <details style={{ marginBottom: 14, border: `1px solid ${algoHomeTheme === "light" ? "#dbe3ee" : "rgba(148,163,184,.2)"}`, borderRadius: 8, padding: "9px 10px" }}>
                        <summary style={{ cursor: "pointer", fontSize: 11, fontWeight: 800 }}>Adjust risk limits and order settings</summary>
                        <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 10, marginTop: 10 }}>
                          {TRADE_SETUP_RISK_FIELDS.map(([key, label, help]) => (
                            <label key={key} style={{ display: "grid", gap: 5, fontSize: 10, fontWeight: 700 }}>
                              <span style={{ display: "flex", alignItems: "center", gap: 5 }}>{label}<span title={help} aria-label={help} tabIndex={0} style={{ color: "#60a5fa", cursor: "help", fontSize: 12, lineHeight: 1 }}>ⓘ</span></span>
                              <input title={help} aria-label={`${label}. ${help}`} required type="number" min="0.01" step="any" value={tradeSetupForm[key]} onChange={(event) => setTradeSetupForm((current) => ({ ...current, [key]: event.target.value }))} style={{ height: 36, boxSizing: "border-box", padding: "0 9px", border: "1px solid var(--border-primary)", borderRadius: 6, background: "var(--bg-panel-secondary)", color: "var(--text-primary)" }} />
                            </label>
                          ))}
                          {tradeSetupInstrumentType === "OPTION" && <label style={{ display: "grid", gap: 5, fontSize: 10, fontWeight: 700 }}>
                            <span style={{ display: "flex", alignItems: "center", gap: 5 }}>Option premium stop-loss (%)<span title={TRADE_SETUP_OPTION_STOP_HELP} aria-label={TRADE_SETUP_OPTION_STOP_HELP} tabIndex={0} style={{ color: "#60a5fa", cursor: "help", fontSize: 12, lineHeight: 1 }}>ⓘ</span></span>
                            <input title={TRADE_SETUP_OPTION_STOP_HELP} aria-label={`Option premium stop-loss (%). ${TRADE_SETUP_OPTION_STOP_HELP}`} required type="number" min="0.01" max="99.99" step="any" value={tradeSetupForm.option_stop_loss_pct} onChange={(event) => setTradeSetupForm((current) => ({ ...current, option_stop_loss_pct: event.target.value }))} style={{ height: 36, boxSizing: "border-box", padding: "0 9px", border: "1px solid var(--border-primary)", borderRadius: 6, background: "var(--bg-panel-secondary)", color: "var(--text-primary)" }} />
                          </label>}
                          <label style={{ display: "grid", gap: 5, fontSize: 10, fontWeight: 700 }}>
                            <span style={{ display: "flex", alignItems: "center", gap: 5 }}>Product<span title={TRADE_SETUP_PRODUCT_HELP} aria-label={TRADE_SETUP_PRODUCT_HELP} tabIndex={0} style={{ color: "#60a5fa", cursor: "help", fontSize: 12, lineHeight: 1 }}>ⓘ</span></span>
                            <select title={TRADE_SETUP_PRODUCT_HELP} aria-label={`Product. ${TRADE_SETUP_PRODUCT_HELP}`} value={tradeSetupForm.product} onChange={(event) => setTradeSetupForm((current) => ({ ...current, product: event.target.value === "CNC" ? "CNC" : "MIS" }))} style={{ height: 36, padding: "0 9px", border: "1px solid var(--border-primary)", borderRadius: 6, background: "var(--bg-panel-secondary)", color: "var(--text-primary)" }}>
                              <option value="MIS">Intraday (MIS)</option><option value="CNC">Delivery (CNC)</option>
                            </select>
                          </label>
                        </div>
                      </details>

                      {activeProposalSlots >= 2 && <p role="status" style={{ margin: "12px 0 0", color: "#f59e0b", fontSize: 10 }}>Both proposal slots are in use. Cancel or finish a queued proposal before creating another one.</p>}
                      {generateSetupError && <p role="alert" style={{ margin: "12px 0 0", color: "#ef4444", fontSize: 11 }}>{generateSetupError}</p>}
                      <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 16 }}>
                        <button type="button" className="aj-secondary" onClick={() => setShowTradeSetupForm(false)} disabled={generateSetupBusy} style={{ minHeight: 38, padding: "0 14px" }}>Cancel</button>
                        <button type="submit" name="tradeSetupAction" value="queue" className="aj-secondary" disabled={generateSetupBusy || activeProposalSlots >= 2 || !selectedProposalInstrument || (tradeSetupInstrumentType === "OPTION" && ((!selectedTradeSetupCandidate?.spotFresh && !selectedChartMatchesProposal) || !tradeSetupOptionSide)) || (tradeSetupForm.source !== "AI_SKILLS" && !indicatorSetupSignal)} aria-busy={generateSetupBusy} style={{ minHeight: 38, padding: "0 14px" }}>
                          {generateSetupBusy ? "Working…" : "Save proposal to queue"}
                        </button>
                        <button type="submit" name="tradeSetupAction" value="direct" className="aj-primary" disabled={generateSetupBusy || activeProposalSlots >= 2 || (!paperTradingEnabled && !quickTradeEnabled) || !selectedProposalInstrument || (tradeSetupInstrumentType === "OPTION" && ((!selectedTradeSetupCandidate?.spotFresh && !selectedChartMatchesProposal) || !tradeSetupOptionSide)) || (tradeSetupForm.source !== "AI_SKILLS" && !indicatorSetupSignal)} aria-busy={generateSetupBusy} title={!paperTradingEnabled && !quickTradeEnabled ? "Turn on Paper Trade or Quick Trade to place an order. Saving to the proposal queue remains available." : "The server checks the enabled trade mode, fresh broker quote, risk limits and market session before placing the order."} style={{ minHeight: 38, padding: "0 16px" }}>
                          {generateSetupBusy ? "Working…" : paperTradingEnabled ? "Place order · Paper" : quickTradeEnabled ? "Place order · Quick Trade" : "Place order"}
                        </button>
                      </div>
                    </form>
                  </div>
                )}

                {(generateSetupError || generateSetupResult) && (
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, flexWrap: "wrap", marginBottom: 12 }}>
                    {generateSetupError && (
                      <span style={{ color: algoHomeTheme === "light" ? "#dc2626" : "#f87171", fontSize: 11, fontWeight: 600 }}>{generateSetupError}</span>
                    )}
                    {generateSetupResult && (
                      <button
                        type="button"
                        className="aj-secondary"
                        onClick={() => { setGenerateSetupResult(null); setGenerateSetupError(""); }}
                        style={{ minWidth: 88, height: 32, padding: "0 10px", whiteSpace: "nowrap" }}
                      >
                        <X size={13} style={{ marginRight: 5 }} />Clear
                      </button>
                    )}
                  </div>
                )}

                {generateSetupResult && (
                  <div style={{ marginTop: 10, padding: 14, borderRadius: 8, background: algoHomeTheme === "light" ? "#ffffff" : "rgba(148,163,184,.07)", border: `1px solid ${algoHomeTheme === "light" ? "#e2e8f0" : "rgba(148,163,184,.12)"}` }}>
                    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, flexWrap: "wrap", marginBottom: 10 }}>
                      <strong style={{ fontSize: 13, color: algoHomeTheme === "light" ? "#172033" : "#f8fafc" }}>
                        Trade Setup · {String(generateSetupResult.status || "RESULT").replace(/_/g, " ")}
                      </strong>
                      <span style={{ fontSize: 10, fontWeight: 800, color: generateSetupResult.approval?.orderSubmitted === false ? (algoHomeTheme === "light" ? "#166534" : "#86efac") : (algoHomeTheme === "light" ? "#64748b" : "#94a3b8") }}>
                        {generateSetupResult.approval?.orderSubmitted === false ? "SETUP READY FOR REVIEW" : "SETUP REVIEW"}
                      </span>
                    </div>
                    <pre style={{ margin: 0, padding: 12, borderRadius: 6, overflowX: "auto", whiteSpace: "pre-wrap", overflowWrap: "anywhere", maxHeight: 420, overflowY: "auto", background: algoHomeTheme === "light" ? "#f8fafc" : "rgba(2,6,23,.55)", color: algoHomeTheme === "light" ? "#334155" : "#cbd5e1", fontSize: 11, lineHeight: 1.6, fontFamily: "Consolas, ui-monospace, monospace" }}>
                      {JSON.stringify(generateSetupResult, null, 2)}
                    </pre>
                  </div>
                )}

                <section aria-label="Proposal review queue" style={{ marginTop: 12, padding: 12, borderRadius: 8, background: algoHomeTheme === "light" ? "#fff" : "rgba(2,6,23,.4)", border: `1px solid ${algoHomeTheme === "light" ? "#e2e8f0" : "rgba(148,163,184,.12)"}` }}>
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, flexWrap: "wrap", marginBottom: 8 }}>
                    <strong style={{ fontSize: 13 }}>Proposal review · {feed.toUpperCase()} · primary account</strong>
                    <span style={{ fontSize: 10, color: proposalQueuePaused ? "#d97706" : (algoHomeTheme === "light" ? "#64748b" : "#94a3b8") }}>{proposalQueuePaused ? "EXECUTION PAUSED" : `${proposalRows.filter((item) => ["PENDING_APPROVAL", "APPROVED", "EXECUTING", "EXECUTION_UNKNOWN"].includes(item.status)).length} active`}</span>
                  </div>
                  {proposalQueueMessage && <p role="status" style={{ margin: "4px 0 8px", fontSize: 11, color: proposalQueueMessage.toLowerCase().includes("fail") || proposalQueueMessage.toLowerCase().includes("unavailable") ? "#dc2626" : (algoHomeTheme === "light" ? "#475569" : "#cbd5e1") }}>{proposalQueueMessage}</p>}
                  {proposalRows.length === 0 ? <p style={{ margin: 0, fontSize: 11, color: algoHomeTheme === "light" ? "#64748b" : "#94a3b8" }}>{proposalQueueMessage || "No proposals are queued for this broker account."}</p> : <div style={{ display: "grid", gap: 8 }}>
                    {proposalRows.map((row) => <div key={row.id} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, flexWrap: "wrap", padding: "9px 10px", borderRadius: 7, background: algoHomeTheme === "light" ? "#f8fafc" : "rgba(15,23,42,.7)" }}>
                      <div style={{ minWidth: 150, flex: "1 1 240px" }}>
                        <strong style={{ fontSize: 11 }}>{String(row.proposal.symbol || "Signal")}</strong>
                        <div style={{ fontSize: 10, color: algoHomeTheme === "light" ? "#64748b" : "#94a3b8" }}>{row.source} · {row.status.replace(/_/g, " ")}{row.status === "PENDING_APPROVAL" && (row.proposal as Record<string, unknown>)?.requiresFreshQuote === true ? " · FRESH QUOTE NEEDED BEFORE APPROVAL" : ""}</div>
                      </div>
                      <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                        {row.status === "PENDING_APPROVAL" && <>
                          <button type="button" className="aj-primary" disabled={proposalQueueBusy} onClick={() => void changeProposal(row.id, "approve")} style={{ minHeight: 30, padding: "0 9px", fontSize: 10 }}>Review & approve</button>
                          <button type="button" className="aj-secondary" disabled={proposalQueueBusy} onClick={() => void changeProposal(row.id, "reject")} style={{ minHeight: 30, padding: "0 9px", fontSize: 10 }}>Reject</button>
                          <button type="button" className="aj-secondary" disabled={proposalQueueBusy} onClick={() => void changeProposal(row.id, "cancel")} style={{ minHeight: 30, padding: "0 9px", fontSize: 10 }}>Cancel</button>
                        </>}
                        {row.status === "APPROVED" && <button type="button" className="aj-primary" disabled={proposalQueueBusy || (!paperTradingEnabled && !quickTradeEnabled) || proposalQueuePaused} onClick={() => void changeProposal(row.id, "execute")} style={{ minHeight: 30, padding: "0 9px", fontSize: 10 }}>Execute · {paperTradingEnabled ? "Paper" : "Quick"}</button>}
                      </div>
                    </div>)}
                  </div>}
                </section>
              </div>

              {/* Duplicate Trade Setup Generator removed; primary generator remains below Market Analysis Direction. */}

              {/* ====================================================
            PERFORMANCE SUMMARY
            ==================================================== */}
              <section className="aj-panel aj-card" style={{ marginBottom: 18 }}>
                <div className="aj-card-header" style={{ marginBottom: 12 }}>
                  <div><h2 className="aj-card-title">Performance</h2><div className="aj-card-subtitle">Broker account figures · paper bot activity is shown in Bot Status</div></div>
                  <TrendingUp size={18} color="#60a5fa" />
                </div>
                <div className="aj-performance">
                  <div className="aj-metric"><span>Realized P&amp;L</span><strong className={realizedPnl === null ? "" : realizedPnl >= 0 ? "aj-positive" : "aj-negative"} title={executionPnl?.brokerReportedRealizedPnlTotal !== null && executionPnl?.brokerReportedRealizedPnlTotal !== undefined ? "Broker-reported realized P&L" : "Gross FIFO estimate from available trade-book rows; charges excluded; history may be intraday-only"}>{displayMoney(realizedPnl)}</strong></div>
                  <div className="aj-metric"><span>Unrealized P&amp;L</span><strong className={unrealized === null ? "" : unrealized >= 0 ? "aj-positive" : "aj-negative"}>{displayMoney(unrealized)}</strong></div>
                  <div className="aj-metric"><span>Active Positions</span><strong>{executionSnapshot || paperExecutionSnapshot ? openPositions.length : "—"}</strong></div>
                  <div className="aj-metric"><span>Available Trades</span><strong>{executionSnapshot || paperExecutionSnapshot ? executionTrades.length : "—"}</strong></div>
                  <div className="aj-metric"><span>Working Orders</span><strong>{executionSnapshot || paperExecutionSnapshot ? openOrderRows.length : "—"}</strong></div>
                  <div className="aj-metric"><span>Account</span><strong style={{ fontSize: 13 }}>{feed.toUpperCase()} · primary</strong></div>
                </div>
              </section>
              {/* ====================================================
            POSITIONS / ORDERS / HISTORY
            ==================================================== */}

              <section className="aj-panel aj-activity">

                <div className="aj-tabs">

                  {(
                    [
                      ["positions", "Positions"],
                      ["orders", "Orders"],
                      ["trades", "Trade Book"],
                      ["history", "Order History"],
                    ] as [
                      ActivityTab,
                      string,
                    ][]
                  ).map(
                    ([key, label]) => (
                      <button
                        type="button"
                        key={key}
                        className={`aj-tab ${activityTab === key
                          ? "active"
                          : ""
                          }`}
                        onClick={() =>
                          setActivityTab(key)
                        }
                      >
                        {label}
                      </button>
                    ),
                  )}

                  <div
                    className="aj-light-theme-live-monitoring"
                    style={{
                      marginLeft: "auto",
                      display: "flex",
                      alignItems: "center",
                      flexWrap: "wrap",
                      justifyContent: "flex-end",
                      gap: 8,
                      padding: "0 10px",
                      color: paperTradingEnabled
                        ? (algoHomeTheme === "light" ? "#0e7490" : "#67e8f9")
                        : executionUiState.error
                          ? (algoHomeTheme === "light" ? "#b45309" : "#fbbf24")
                          : (algoHomeTheme === "light" ? "#56647a" : "#94a3b8"),
                      fontSize: 10,
                    }}
                  >
                    <Clock3 size={12} />
                    {executionUiState.loading
                      ? "Refreshing broker account snapshot…"
                      : executionUiState.error
                        ? `${executionErrorMessage(executionUiState.errorCode, executionUiState.error)}${executionSnapshot ? ` · Last good snapshot ${executionTimestamp(executionSnapshot.returnedAt)}` : ""}`
                        : executionSnapshot
                          ? `Broker account · ${executionSnapshot.broker.toUpperCase()} · Updated ${executionTimestamp(executionSnapshot.returnedAt)} · Paper ledger included separately`
                          : "Broker account data unavailable"}
                    <button
                      type="button"
                      onClick={() => { void refreshBrokerData(); setExecutionRefreshVersion((value) => value + 1); }}
                      disabled={executionUiState.loading}
                      title="Refresh broker orders, trades, positions and P&L in either trading mode"
                      style={{
                        border: `1px solid ${algoHomeTheme === "light" ? "#cbd5e1" : "rgba(148,163,184,.25)"}`,
                        borderRadius: 7,
                        padding: "5px 8px",
                        background: "transparent",
                        color: "inherit",
                        cursor: executionUiState.loading ? "not-allowed" : "pointer",
                        opacity: executionUiState.loading ? .6 : 1,
                        fontSize: 10,
                        fontWeight: 750,
                      }}
                    >
                      Refresh
                    </button>
                  </div>

                </div>

                <div className="aj-table-wrap">

                  {activityTab === "positions" && (
                    <>
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap", marginBottom: 8 }}>
                        <span role="status" aria-live="polite" style={{ color: positionActionMessage.toLowerCase().includes("failed") ? "#dc2626" : (algoHomeTheme === "light" ? "#475569" : "#cbd5e1"), fontSize: 11 }}>
                          {positionActionMessage || "Broker Live Positions and Paper Trade Positions are shown together. Use Mode filters"}
                        </span>
                        <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                          <select value={activityModeFilter} onChange={(event) => setActivityModeFilter(event.target.value)} aria-label="Filter positions by mode" style={{ fontSize: 10, padding: "5px 7px", borderRadius: 7, background: "transparent", color: "inherit", border: `1px solid ${algoHomeTheme === "light" ? "#cbd5e1" : "rgba(148,163,184,.25)"}` }}>
                            <option value="ALL">All modes</option><option value="NORMAL">NORMAL</option><option value="QT">QT</option><option value="PT">PT</option><option value="MIXED">MIXED</option>
                          </select>
                          <button type="button" className="aj-secondary aj-exit-button" onClick={() => void exitAllPositions()} disabled={positionActionBusy || livePositions.length === 0} style={{ minHeight: 32, padding: "0 10px", fontSize: 10, fontWeight: 800 }}>
                            {positionActionBusy ? "Processing…" : `Exit All · ${livePositions.length}`}
                          </button>
                        </div>
                      </div>
                      <table className="aj-table">
                        <thead><tr><th>Symbol</th><th>Mode</th><th>Side</th><th>Qty</th><th>Avg Fill</th><th>LTP</th><th>Profit</th><th>Strategy</th><th>Status</th><th>Action</th></tr></thead>
                        <tbody>
                          {filteredPositions.length === 0 && (
                            <tr><td colSpan={10} style={{ padding: 24, textAlign: "center", color: algoHomeTheme === "light" ? "#64748b" : "#94a3b8" }}>
                              {executionUiState.loading && !executionSnapshot
                                ? "Loading broker positions…"
                                : paperSnapshotLoading && !paperExecutionSnapshot
                                  ? "Loading Paper Trade positions…"
                                  : paperSnapshotError && !executionSnapshot && !paperExecutionSnapshot
                                    ? `Account data unavailable: ${paperSnapshotError}`
                                    : accountDataEmptyMessage}
                            </td></tr>
                          )}
                          {filteredPositions.map((item) => {
                            const canExit = getClientMarketSession(item.exchange).isOpen;
                            return <tr key={`${item.reportMode}-${item.positionKey}`}>
                              <td style={{ color: "white", fontWeight: 800 }}>{item.symbol}</td>
                              <td><strong>{item.reportMode}</strong></td>
                              <td className={item.side === "BUY" ? "aj-positive" : item.side === "SELL" ? "aj-negative" : ""}>{item.side}</td>
                              <td>{item.qty}</td>
                              <td>{executionPrice(item.avg)}</td>
                              <td>{executionPrice(item.ltp)}</td>
                              <td className={item.pnl === null ? "" : item.pnl >= 0 ? "aj-positive" : "aj-negative"} title={item.pnl === null ? "P&L unavailable for this position" : "Broker-reported P&L or Paper Trade simulation estimate"}>{displayMoney(item.pnl)}</td>
                              <td>{item.strategy}</td>
                              <td>{item.status}</td>
                              <td><button type="button" className="aj-secondary aj-exit-button" onClick={() => void exitPosition(item)} disabled={positionActionBusy || !canExit} title={!canExit ? getClientMarketSession(item.exchange).message : `Exit ${item.reportMode} position`} style={{ minHeight: 28, padding: "0 8px", fontSize: 10 }}>Exit</button></td>
                            </tr>;
                          })}
                        </tbody>
                      </table>
                    </>
                  )}

                  {activityTab === "orders" && (
                    <div className="aj-order-history">
                      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", margin: "8px 0 14px" }}>
                        <strong style={{ fontSize: 12 }}>Show working orders</strong>
                        {[{ value: 1, label: "Today" }, { value: 7, label: "Last 7 days" }, { value: 30, label: "Last 30 days" }, { value: 0, label: "All history" }].map((option) => (
                          <button type="button" key={option.value} onClick={() => setHistoryDays(option.value)} aria-pressed={historyDays === option.value} className={`aj-tab ${historyDays === option.value ? "active" : ""}`}>{option.label}</button>
                        ))}
                        <select value={activityModeFilter} onChange={(event) => setActivityModeFilter(event.target.value)} aria-label="Filter orders by mode" style={{ fontSize: 10, padding: "5px 7px", borderRadius: 7, background: "transparent", color: "inherit", border: `1px solid ${algoHomeTheme === "light" ? "#cbd5e1" : "rgba(148,163,184,.25)"}` }}>
                          <option value="ALL">All modes</option><option value="NORMAL">NORMAL</option><option value="QT">QT</option><option value="PT">PT</option>
                        </select>
                        <span style={{ marginLeft: "auto", color: algoHomeTheme === "light" ? "#64748b" : "#94a3b8", fontSize: 11 }}>{openOrderRows.length} working orders · {feed.toUpperCase()}</span>
                      </div>
                      {groupedOrders.length === 0 ? (
                        <div style={{ padding: 24, textAlign: "center", color: algoHomeTheme === "light" ? "#64748b" : "#94a3b8" }}>{accountDataEmptyMessage}</div>
                      ) : groupedOrders.map(([dateKey, items], index) => {
                        const dateLabel = dateKey === "undated" ? "Date unavailable" : new Intl.DateTimeFormat("en-IN", { day: "2-digit", month: "short", year: "numeric", timeZone: "Asia/Kolkata" }).format(new Date(`${dateKey}T00:00:00+05:30`));
                        return <details key={dateKey} open={index === 0} style={{ border: `1px solid ${algoHomeTheme === "light" ? "#dbe3ed" : "rgba(148,163,184,.18)"}`, borderRadius: 9, marginBottom: 8, overflow: "hidden" }}>
                          <summary style={{ cursor: "pointer", padding: "11px 13px", fontWeight: 750, display: "flex", justifyContent: "space-between", gap: 12 }}><span>{dateLabel}</span><span style={{ color: algoHomeTheme === "light" ? "#64748b" : "#94a3b8", fontSize: 11 }}>{items.length} orders</span></summary>
                          <div style={{ overflowX: "auto" }}>
                            <table className="aj-table">
                              <thead><tr><th>Time</th><th>Symbol</th><th>Mode</th><th>Side</th><th>Qty</th><th>Price</th><th>Status</th><th>Actions</th></tr></thead>
                              <tbody>{items.map((item, rowIndex) => {
                                return <tr key={`${item.brokerOrderId || item.recordKey || item.symbol}-${item.orderTime || rowIndex}`}>
                                  <td>{executionTimestamp(item.orderTime)}</td><td style={{ fontWeight: 800 }}>{item.symbol || "—"}</td><td><strong>{item.reportMode}</strong></td>
                                  <td className={String(item.side).toUpperCase() === "BUY" ? "aj-positive" : "aj-negative"}>{item.side || "—"}</td>
                                  <td>{item.quantity ?? "—"} · filled {item.filledQuantity ?? 0}</td><td>{executionPrice(item.averageFillPrice ?? item.limitPrice)}</td>
                                  <td title={item.statusMessage || ""}>{item.statusMessage ? `${item.status || "UNKNOWN"} · ${item.statusMessage}` : item.status || "UNKNOWN"}</td>
                                  <td style={{ whiteSpace: "nowrap" }}>{!terminalOrderStatuses.has(String(item.status).toUpperCase()) && <>
                                    <button type="button" className="aj-secondary" disabled={positionActionBusy} onClick={() => void mutateOrder(item, "cancel")} style={{ minHeight: 27, padding: "0 7px", fontSize: 9 }}>Cancel</button>
                                    {String(item.orderType || "").toUpperCase() === "LIMIT" && <button type="button" className="aj-secondary" disabled={positionActionBusy} onClick={() => void mutateOrder(item, "modify")} style={{ minHeight: 27, padding: "0 7px", fontSize: 9, marginLeft: 4 }}>Modify</button>}
                                  </>}</td>
                                </tr>;
                              })}</tbody>
                            </table>
                          </div>
                        </details>;
                      })}
                    </div>
                  )}

                  {activityTab === "trades" && (
                    <div className="aj-order-history">
                      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", margin: "8px 0 14px" }}>
                        <strong style={{ fontSize: 12 }}>Show trade book</strong>
                        {[{ value: 1, label: "Today" }, { value: 7, label: "Last 7 days" }, { value: 30, label: "Last 30 days" }, { value: 0, label: "All history" }].map((option) => (
                          <button type="button" key={option.value} onClick={() => setHistoryDays(option.value)} aria-pressed={historyDays === option.value} className={`aj-tab ${historyDays === option.value ? "active" : ""}`}>{option.label}</button>
                        ))}
                        <select value={activityModeFilter} onChange={(event) => setActivityModeFilter(event.target.value)} aria-label="Filter trades by mode" style={{ fontSize: 10, padding: "5px 7px", borderRadius: 7, background: "transparent", color: "inherit", border: `1px solid ${algoHomeTheme === "light" ? "#cbd5e1" : "rgba(148,163,184,.25)"}` }}>
                          <option value="ALL">All modes</option><option value="NORMAL">NORMAL</option><option value="QT">QT</option><option value="PT">PT</option>
                        </select>
                        <span style={{ marginLeft: "auto", color: algoHomeTheme === "light" ? "#64748b" : "#94a3b8", fontSize: 11 }}>{filteredTrades.length} trades · {feed.toUpperCase()}</span>
                      </div>
                      {groupedTrades.length === 0 ? <div style={{ padding: 24, textAlign: "center", color: algoHomeTheme === "light" ? "#64748b" : "#94a3b8" }}>{accountDataEmptyMessage}</div> :
                        groupedTrades.map(([dateKey, items], index) => {
                          const dateLabel = dateKey === "undated" ? "Date unavailable" : new Intl.DateTimeFormat("en-IN", { day: "2-digit", month: "short", year: "numeric", timeZone: "Asia/Kolkata" }).format(new Date(`${dateKey}T00:00:00+05:30`));
                          return <details key={dateKey} open={index === 0} style={{ border: `1px solid ${algoHomeTheme === "light" ? "#dbe3ed" : "rgba(148,163,184,.18)"}`, borderRadius: 9, marginBottom: 8, overflow: "hidden" }}>
                            <summary style={{ cursor: "pointer", padding: "11px 13px", fontWeight: 750, display: "flex", justifyContent: "space-between", gap: 12 }}><span>{dateLabel}</span><span style={{ color: algoHomeTheme === "light" ? "#64748b" : "#94a3b8", fontSize: 11 }}>{items.length} trades</span></summary>
                            <div style={{ overflowX: "auto" }}><table className="aj-table">
                              <thead><tr><th>Time</th><th>Symbol</th><th>Mode</th><th>Side</th><th>Qty</th><th>Fill price</th></tr></thead>
                              <tbody>{items.map((trade) => <tr key={`${trade.tradeKey}-${trade.timestamp}`}>
                                <td>{executionTimestamp(trade.timestamp)}</td><td style={{ fontWeight: 800 }}>{trade.symbol || "—"}</td><td><strong>{trade.reportMode}</strong></td>
                                <td className={String(trade.side).toUpperCase() === "BUY" ? "aj-positive" : "aj-negative"}>{trade.side || "UNKNOWN"}</td><td>{trade.quantity}</td><td>{executionPrice(trade.price)}</td>
                              </tr>)}</tbody>
                            </table></div>
                          </details>;
                        })}
                    </div>
                  )}

                  {activityTab === "history" && (
                    <div className="aj-order-history">
                      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", margin: "8px 0 14px" }}>
                        <strong style={{ fontSize: 12 }}>Show order history</strong>
                        {[{ value: 1, label: "Today" }, { value: 7, label: "Last 7 days" }, { value: 30, label: "Last 30 days" }, { value: 0, label: "All history" }].map((option) => (
                          <button
                            type="button"
                            key={option.value}
                            onClick={() => setHistoryDays(option.value)}
                            aria-pressed={historyDays === option.value}
                            className={`aj-tab ${historyDays === option.value ? "active" : ""}`}
                          >
                            {option.label}
                          </button>
                        ))}
                        <select value={activityModeFilter} onChange={(event) => setActivityModeFilter(event.target.value)} aria-label="Filter order history by mode" style={{ fontSize: 10, padding: "5px 7px", borderRadius: 7, background: "transparent", color: "inherit", border: `1px solid ${algoHomeTheme === "light" ? "#cbd5e1" : "rgba(148,163,184,.25)"}` }}>
                          <option value="ALL">All modes</option><option value="NORMAL">NORMAL</option><option value="QT">QT</option><option value="PT">PT</option>
                        </select>
                        <span style={{ marginLeft: "auto", color: algoHomeTheme === "light" ? "#64748b" : "#94a3b8", fontSize: 11 }}>
                          {filteredHistoryOrders.length} orders · {feed.toUpperCase()}
                        </span>
                      </div>
                      {groupedHistory.length === 0 ? (
                        <div style={{ padding: 24, textAlign: "center", color: algoHomeTheme === "light" ? "#64748b" : "#94a3b8" }}>
                          {!executionSnapshot && !paperExecutionSnapshot
                            ? `No broker or Paper Trade records are currently available for ${feed.toUpperCase()}.`
                            : `No ${historyDays ? `orders in the selected ${historyDays === 1 ? "day" : `${historyDays}-day`} range` : "order history"} for ${feed.toUpperCase()} with the selected mode filter.`}
                        </div>
                      ) : groupedHistory.map(([dateKey, items], index) => {
                        const dateLabel = dateKey === "undated" ? "Date unavailable" : new Intl.DateTimeFormat("en-IN", {
                          day: "2-digit", month: "short", year: "numeric", timeZone: "Asia/Kolkata",
                        }).format(new Date(`${dateKey}T00:00:00+05:30`));
                        return (
                          <details key={dateKey} open={index === 0} style={{ border: `1px solid ${algoHomeTheme === "light" ? "#dbe3ed" : "rgba(148,163,184,.18)"}`, borderRadius: 9, marginBottom: 8, overflow: "hidden" }}>
                            <summary style={{ cursor: "pointer", padding: "11px 13px", fontWeight: 750, display: "flex", justifyContent: "space-between", gap: 12 }}>
                              <span>{dateLabel}</span>
                              <span style={{ color: algoHomeTheme === "light" ? "#64748b" : "#94a3b8", fontSize: 11 }}>{items.length} orders</span>
                            </summary>
                            <div style={{ overflowX: "auto" }}>
                              <table className="aj-table">
                                <thead><tr><th>Time</th><th>Symbol</th><th>Mode</th><th>Side</th><th>Qty</th><th>Filled</th><th>Status / lifecycle</th><th>Fill / limit price</th></tr></thead>
                                <tbody>{items.map((item, rowIndex) => (
                                  <tr key={`${item.brokerOrderId ?? item.symbol}-${item.orderTime ?? rowIndex}`}>
                                    <td>{executionTimestamp(item.orderTime)}</td>
                                    <td style={{ fontWeight: 800 }}>{item.symbol || "—"}</td>
                                    <td><strong>{item.reportMode}</strong></td>
                                    <td className={String(item.side).toUpperCase() === "BUY" ? "aj-positive" : String(item.side).toUpperCase() === "SELL" ? "aj-negative" : ""}>{item.side || "—"}</td>
                                    <td>{item.quantity ?? "—"}</td>
                                    <td>{item.filledQuantity ?? "—"}</td>
                                    <td title={item.statusMessage || ""}>{item.statusMessage ? `${item.status || "UNKNOWN"} · ${item.statusMessage}` : item.status || "UNKNOWN"}</td>
                                    <td>{executionPrice(item.averageFillPrice ?? item.limitPrice)}</td>
                                  </tr>
                                ))}</tbody>
                              </table>
                            </div>
                          </details>
                        );
                      })}
                    </div>
                  )}

                </div>

              </section>

              {/* ====================================================
            FULL-WIDTH STRATEGY LIBRARY
            ==================================================== */}
              <section style={{ marginBottom: 30 }}>
                <StrategyLibrary masterBrokers={[feed]} />
              </section>

              {showOffSessionAnalysisPrompt && (
                <div
                  role="presentation"
                  onMouseDown={event => { if (event.target === event.currentTarget) { setShowOffSessionAnalysisPrompt(false); if (tradeSetupDiscoveryPendingRef.current) { tradeSetupDiscoveryPendingRef.current = false; setTradeSetupDiscoveryBusy(false); setTradeSetupDiscoveryError("Market analysis was cancelled."); } } }}
                  style={{ position: "fixed", inset: 0, zIndex: 2147483000, display: "grid", placeItems: "center", padding: 20, background: "rgba(2,6,23,.72)" }}
                >
                  <section
                    role="dialog"
                    aria-modal="true"
                    aria-labelledby="aj-off-session-analysis-title"
                    className="aj-panel aj-card"
                    style={{ width: "min(460px, 100%)", padding: 22, border: "1px solid rgba(59,130,246,.55)", boxShadow: "0 24px 70px rgba(0,0,0,.45)" }}
                  >
                    <h2 id="aj-off-session-analysis-title" style={{ margin: "0 0 10px", fontSize: 18 }}>Market is closed</h2>
                    <p style={{ margin: "0 0 18px", color: "var(--text-secondary)", lineHeight: 1.55 }}>
                      Live market data is unavailable outside market hours or on a holiday. Choose the analysis you want to run using the latest verified market snapshot. Quote timestamps will be shown with the result.
                    </p>
                    <div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>
                      {([["PRE_MARKET", "Pre-market analysis"], ["POST_MARKET", "Post-market analysis"]] as const).map(([mode, label]) => (
                        <button
                          key={mode}
                          type="button"
                          className="aj-primary"
                          onClick={() => {
                            offSessionAnalysisModeRef.current = mode;
                            setShowOffSessionAnalysisPrompt(false);
                            setMarketAnalysisError("");
                            window.setTimeout(() => document.getElementById("aj-market-analysis-run")?.click(), 0);
                          }}
                          style={{ flex: "1 1 180px", justifyContent: "center" }}
                        >
                          {label}
                        </button>
                      ))}
                      <button type="button" className="aj-secondary" onClick={() => { setShowOffSessionAnalysisPrompt(false); if (tradeSetupDiscoveryPendingRef.current) { tradeSetupDiscoveryPendingRef.current = false; setTradeSetupDiscoveryBusy(false); setTradeSetupDiscoveryError("Market analysis was cancelled."); } }} style={{ flex: "1 1 100%", justifyContent: "center" }}>
                        Cancel
                      </button>
                    </div>
                  </section>
                </div>
              )}

              <div className="aj-footer">
                AJ Institutional AlgoHomes ·{" "}
                {FEED_LABELS[feed]} · Dashboard. Live orders are submitted by this AlgoHomes.
              </div>

            </>
          )}
        </div>
      </div>
    </main>
  );
}
