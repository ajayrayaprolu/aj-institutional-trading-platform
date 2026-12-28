/******************************************************************************
*
*  Purpose:
*  Workspace8 is the top-level AJ runtime workspace controller.
*
*  It is responsible for:
*
* • chart layout management
* • chart configuration
* • scanner UI activation
* • debug UI activation
* • global logging UI activation
* • connecting the Logging checkbox to AJLoggingGate
* • rendering the chart workspace
* • rendering optional right-side diagnostic panels
* •
* • It is not responsible for:
* •
* • pipeline scoring
* • context calculation
* • AI/SMC logic
* • execution authority
* • state-machine logic
* • pipeline telemetry generation
* • deciding whether individual engines should log
* • modifying AJPipelineTrace
* •
* • The architectural boundary is:
*
* Workspace8
*      │
*      ▼
* hartWindow
*     │
*     ├──────── RuntimeEngine
*     └──────── AJHost
*                 │
*                 ▼
*           AJIndicator
*                 │
*                 ▼
*        AJDecisionEngine
*                 │
*                 ▼
*       AJIndicatorResult
*                 │
*                 ▼
* hartEngine (renderer only)
*
*                   Workspace8
*                       │
*         ┌─────────────┼─────────────┐
*         │             │             │
*         ▼             ▼             ▼
*      Scanner        Debug         Logging
*    checkbox        checkbox      checkbox
*         │             │             │
*         ▼             ▼             ▼
*  ScannerPanel    DebugEngine   AJLoggingGate
*                                     │
*                                     ▼
*                            ┌────────┴────────┐
*                            │                 │
*                           OFF               ON
*                            │                 │
*                         no-op             Console
*
*                        AJ Runtime
*                            │
*                            ▼
*                   ┌─────────────────┐
*                   │  ContextEngine  │
*                   └────────┬────────┘
*                            │
*                            │ AJPipelineTrace.stage()
*                            ▼
*                   ┌─────────────────┐
*                   │   ScoreEngine   │
*                   └────────┬────────┘
*                            │
*                            │ AJPipelineTrace.update()
*                            ▼
*                   ┌─────────────────┐
*                   │    AI / SMC     │
*                   └────────┬────────┘
*                            │
*                            ▼
*                   ┌────────────────────┐
*                   │  AJPipelineTrace   │
*                   │                    │
*                   │ CURRENT CACHE      │
*                   │        +           │
*                   │ HISTORY            │
*                   └─────────┬──────────┘
*                             │
*               ┌─────────────┼─────────────┐
*               │             │             │
*               ▼             ▼             ▼
*            Debug        Dashboard       Chart
*            Panel
*****************************************************************************/
import { useState, useEffect, useRef } from "react";
import { ActiveChartStore } from "../store/ActiveChartStore";
import { AJDashboardAdapter } from "@/dashboard/AJDashboardAdapter";
import IndicatorSettingsPanel from "../components/IndicatorSettingsPanel";
import TerminalIndicatorSettingsPanel from "../components/TerminalIndicatorSettingsPanel";
import type { TerminalConfigurableIndicator } from "../store/TerminalIndicatorSettingsStore";
import SymbolSelector from "../components/SymbolSelector";
import DataSourceSelector from "../components/DataSourceSelector";
import TimeframeSelector from "../components/TimeframeSelector";
import ChartIndicatorMenu from "../components/ChartIndicatorMenu";
import ChartStyleSelector, { type ChartStyle } from "../components/ChartStyleSelector";
import AIActionsMenu from "../components/AIActionsMenu";
import ThemeToggle from "../components/ThemeToggle";
import ChartWindow from "../components/ChartWindow";
import ChartExecutionPanel from "../components/ChartExecutionPanel";
import type { ExecutionModeStatus } from "../core/useExecutionMode";
import OptionChainPanel from "../components/OptionChainPanel";
import ScannerPanel from "../components/ScannerPanel";
import WatchlistPanel from "../components/WatchlistPanel";
import AlertsPanel from "../components/AlertsPanel";
import ChartNavTools from "../components/ChartNavTools";
import { AlertStore } from "../store/AlertStore";
import { WatchlistStore } from "../store/WatchlistStore";
import AJDebugOverlay from "../indicators/AJIndicator/debug/AJDebugOverlay";
import AJAdvisoryPanel from "../indicators/AJIndicator/debug/AJAdvisoryPanel";
import AJSpotMentorDock from "../indicators/AJSpotSniper/AJSpotMentorDock";
import { useAJSpotMentorEntries } from "../indicators/AJSpotSniper/AJSpotMentorStore";
import { DebugEngine } from "../debug/DebugEngine";
import { WorkspaceStore } from "../store/WorkspaceStore";
import type { ChartConfig, ChartIndicators } from "../types/ChartConfig";

function orderExchange(value: unknown, isOption: boolean, underlying?: unknown): string {
  const raw = String(value ?? "").trim().toUpperCase();
  const allowed = new Set(["NSE", "NFO", "BSE", "BFO", "CDS", "BCD", "MCX"]);
  if (allowed.has(raw) && (!isOption || raw === "NFO" || raw === "BFO")) return raw;
  const compact = raw.replace(/[^A-Z]/g, "");
  if (compact.includes("BFO") || compact.includes("BSEFO")) return "BFO";
  if (compact.includes("NFO") || compact.includes("NSEFO")) return "NFO";
  if (compact.startsWith("BSE")) return isOption ? "BFO" : "BSE";
  if (compact.startsWith("NSE")) return isOption ? "NFO" : "NSE";
  if (compact.startsWith("MCX")) return "MCX";
  if (isOption) {
    const root = String(underlying ?? "").toUpperCase().replace(/[^A-Z]/g, "");
    return root.includes("SENSEX") || root.includes("BANKEX") ? "BFO" : "NFO";
  }
  return allowed.has(raw) ? raw : "";
}
import { AJLoggingGate } from "../indicators/AJIndicator/debug/AJLoggingGate";
import { marketSocket, reportMarketDiag, type MarketQuote } from "../websocket/MarketSocket";

const WATCHLIST_STORAGE_KEY = "ajWatchlists";

interface WatchlistItem {
  symbol: string;
  displayName?: string;
  exchange?: string;
  segment?: string;
  type?: string;
  feedSource?: string;
  yahooSymbol?: string | null;
  expiry?: string;
  strike?: number;
  optionType?: string;
  underlying?: string;
}

type Watchlists = WatchlistItem[][];

// TradingView-style workspace arrangements. Numeric IDs keep compatibility with
// WorkspaceStore's existing numeric `layout` field; 6 and 8 retain their
// previous meanings (3x2 and 4x2 respectively).
type LayoutCell = { gridColumn: string; gridRow: string; };
type ChartLayoutPreset = {
  id: number;
  label: string;
  chartCount: number;
  columns: number;
  rows: number;
  cells?: LayoutCell[];
};

const CHART_LAYOUT_PRESETS: ChartLayoutPreset[] = [
  { id: 1, label: "Single chart", chartCount: 1, columns: 1, rows: 1 },
  { id: 2, label: "Two side by side", chartCount: 2, columns: 2, rows: 1 },
  { id: 102, label: "Two stacked", chartCount: 2, columns: 1, rows: 2 },
  { id: 3, label: "Three columns", chartCount: 3, columns: 3, rows: 1 },
  { id: 103, label: "Three rows", chartCount: 3, columns: 1, rows: 3 },
  { id: 4, label: "Four equal charts", chartCount: 4, columns: 2, rows: 2 },
  {
    id: 104, label: "Large left + two right", chartCount: 3, columns: 2, rows: 2, cells: [
      { gridColumn: "1 / 2", gridRow: "1 / 3" },
      { gridColumn: "2 / 3", gridRow: "1 / 2" },
      { gridColumn: "2 / 3", gridRow: "2 / 3" }
    ]
  },
  {
    id: 105, label: "Large top + two bottom", chartCount: 3, columns: 2, rows: 2, cells: [
      { gridColumn: "1 / 3", gridRow: "1 / 2" },
      { gridColumn: "1 / 2", gridRow: "2 / 3" },
      { gridColumn: "2 / 3", gridRow: "2 / 3" }
    ]
  },
  { id: 6, label: "Six charts (3 × 2)", chartCount: 6, columns: 3, rows: 2 }
];

function loadWatchlists(): Watchlists {
  try {
    const raw = localStorage.getItem(WATCHLIST_STORAGE_KEY);

    if (!raw) {
      return [[], [], [], []];
    }

    const parsed = JSON.parse(raw);

    if (
      Array.isArray(parsed) &&
      parsed.length === 4 &&
      parsed.every(Array.isArray)
    ) {
      return parsed;
    }
  } catch {
    // ignore
  }

  return [[], [], [], []];
}

function IconButton({
  icon,
  title,
  active = false,
  badge = 0,
  lightTheme = false,
  onClick
}: {
  icon: string;
  title: string;
  active?: boolean;
  badge?: number;
  lightTheme?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      aria-pressed={active}
      onClick={onClick}
      style={{
        width: 31,
        position: "relative", // AJ ALERTS: anchor for badge
        height: 31,
        minWidth: 31,
        padding: 0,
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        background: active ? "var(--accent-bg)" : "transparent",
        border: active
          ? "1px solid var(--success)"
          : "1px solid var(--border-primary)",
        borderRadius: 5,
        color: active ? "var(--success-text)" : lightTheme ? "#102A56" : "var(--text-secondary)",
        cursor: "pointer",
        fontSize: 17,
        lineHeight: 1,
        flexShrink: 0
      }}
    >
      {icon}
      {badge > 0 && (
        <span
          style={{
            position: "absolute",
            top: -4,
            right: -4,
            minWidth: 15,
            height: 15,
            padding: "0 3px",
            borderRadius: 8,
            background: "#e53935",
            color: "#ffffff",
            fontSize: 10,
            fontWeight: 700,
            lineHeight: "15px",
            textAlign: "center",
            boxSizing: "border-box",
            pointerEvents: "none"
          }}
        >
          {badge > 99 ? "99+" : badge}
        </span>
      )}
    </button>
  );
}

interface Workspace8Props {
  lockedDatasource?: string;
  executionBroker?: string;
  executionMode?: "quick" | "paper" | null;
  executionModeStatus?: ExecutionModeStatus;
  executionAccountKey?: string;
  themeOverride?: "dark" | "light";
  settingsOverlayTop?: number;
  showToolbarThemeToggle?: boolean;
}

export default function Workspace8({
  lockedDatasource,
  executionBroker,
  executionMode,
  executionModeStatus,
  executionAccountKey = "primary",
  themeOverride,
  settingsOverlayTop,
  showToolbarThemeToggle = true
}: Workspace8Props = {}) {
  const savedWorkspace = WorkspaceStore.load();

  const defaultIndicators: ChartIndicators = {
    ema: true,
    vwap: true,
    rsi: false,
    atr: false,
    adx: false,
    ajindicator: false
  };

  const defaultCharts: ChartConfig[] = [
    {
      id: 1,
      symbol: "NIFTY",
      timeframe: "1m",
      datasource: "Yahoo",
      chartStyle: "candles",
      indicators: { ...defaultIndicators }
    },

    {
      id: 2,
      symbol: "BANKNIFTY",
      timeframe: "1m",
      datasource: "Yahoo",
      chartStyle: "candles",
      indicators: { ...defaultIndicators }
    },

    {
      id: 3,
      symbol: "BTCUSDT",
      timeframe: "1m",
      datasource: "Yahoo",
      chartStyle: "candles",
      indicators: { ...defaultIndicators }
    },

    {
      id: 4,
      symbol: "ETHUSDT",
      timeframe: "1m",
      datasource: "Yahoo",
      chartStyle: "candles",
      indicators: { ...defaultIndicators }
    },

    {
      id: 5,
      symbol: "SENSEX",
      timeframe: "1m",
      datasource: "Yahoo",
      chartStyle: "candles",
      indicators: { ...defaultIndicators }
    },

    {
      id: 6,
      symbol: "USDINR",
      timeframe: "1m",
      datasource: "Yahoo",
      chartStyle: "candles",
      indicators: { ...defaultIndicators }
    },

    {
      id: 7,
      symbol: "XAUUSD",
      timeframe: "1m",
      datasource: "Yahoo",
      chartStyle: "candles",
      indicators: { ...defaultIndicators }
    },

    {
      id: 8,
      symbol: "RELIANCE",
      timeframe: "1m",
      datasource: "Yahoo",
      chartStyle: "candles",
      indicators: { ...defaultIndicators }
    }
  ];

  const [layout, setLayout] = useState(() => {
    const savedLayout = savedWorkspace?.layout;
    // Older workspaces may have persisted layouts larger than the supported
    // six-chart maximum. Fall back to the six-chart preset.
    return CHART_LAYOUT_PRESETS.some(preset => preset.id === savedLayout)
      ? savedLayout!
      : 6;
  });

  // proportions are isolated by layout preset and persisted in AJ_WORKSPACE.
  const [chartLayoutSizes, setChartLayoutSizes] = useState<Record<number, { columns: number[]; rows: number[]; }>>(
    () => savedWorkspace?.chartLayoutSizes ?? {}
  );
  const chartGridRef = useRef<HTMLDivElement | null>(null);
  const resizeDragRef = useRef<{
    axis: "columns" | "rows";
    boundary: number;
    startCoordinate: number;
    startSizes: number[];
    availablePixels: number;
  } | null>(null);

  function beginChartTrackResize(
    event: React.PointerEvent<HTMLDivElement>,
    axis: "columns" | "rows",
    boundary: number,
    trackCount: number
  ) {
    if (expandedChartId !== null || trackCount < 2) return;
    const grid = chartGridRef.current;
    if (!grid) return;
    event.preventDefault();
    event.stopPropagation();
    const rect = grid.getBoundingClientRect();
    const availablePixels = axis === "columns" ? rect.width : rect.height;
    if (availablePixels <= 0) return;
    const current = chartLayoutSizes[layout] ?? {
      columns: Array(gridColumns).fill(1 / gridColumns),
      rows: Array(gridRows).fill(1 / gridRows)
    };
    const startSizes = (axis === "columns" ? current.columns : current.rows).slice(0, trackCount);
    const normalized = startSizes.length === trackCount && startSizes.every(value => Number.isFinite(value) && value > 0)
      ? startSizes.map(value => value / startSizes.reduce((sum, item) => sum + item, 0))
      : Array(trackCount).fill(1 / trackCount);
    resizeDragRef.current = {
      axis,
      boundary,
      startCoordinate: axis === "columns" ? event.clientX : event.clientY,
      startSizes: normalized,
      availablePixels
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function moveChartTrackResize(event: React.PointerEvent<HTMLDivElement>) {
    const drag = resizeDragRef.current;
    if (!drag) return;
    event.preventDefault();
    const coordinate = drag.axis === "columns" ? event.clientX : event.clientY;
    const delta = (coordinate - drag.startCoordinate) / drag.availablePixels;
    const leftStart = drag.startSizes.slice(0, drag.boundary).reduce((sum, value) => sum + value, 0);
    const rightStart = drag.startSizes.slice(drag.boundary).reduce((sum, value) => sum + value, 0);
    const minTrack = 0.12;
    const nextLeft = Math.max(minTrack, Math.min(1 - minTrack, leftStart + delta));
    const leftScale = nextLeft / leftStart;
    const rightScale = (1 - nextLeft) / rightStart;
    const next = drag.startSizes.map((value, index) =>
      index < drag.boundary ? value * leftScale : value * rightScale
    );
    setChartLayoutSizes(previous => {
      const current = previous[layout] ?? {
        columns: Array(gridColumns).fill(1 / gridColumns),
        rows: Array(gridRows).fill(1 / gridRows)
      };
      return {
        ...previous,
        [layout]: {
          ...current,
          [drag.axis]: next
        }
      };
    });
  }

  function endChartTrackResize(event: React.PointerEvent<HTMLDivElement>) {
    if (!resizeDragRef.current) return;
    resizeDragRef.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  }
  const [showLayoutPicker, setShowLayoutPicker] = useState(false);
  const [executionPanelOpen, setExecutionPanelOpen] = useState(false);

  const [charts, setCharts] = useState<ChartConfig[]>(() => {
    const initialCharts =
      savedWorkspace?.charts ?? defaultCharts;

    // Older terminal workspaces persisted their theme defaults as explicit
    // colors. Clear those values so each chart follows the active theme again.
    const legacyThemeDefaults = new Set([
      "#FFFFFF",
      "#FFF",
      "#040428",
      "#040426"
    ]);
    const themeAwareCharts = initialCharts.map(chart => ({
      ...chart,
      backgroundColor: chart.backgroundColor &&
        legacyThemeDefaults.has(chart.backgroundColor.toUpperCase())
        ? undefined
        : chart.backgroundColor
    }));
    // restore this feed's dashboard visibility only.
    if (lockedDatasource) {
      try {
        const feedKey = `AJ_ALGOHOME_DASHBOARD_${String(lockedDatasource).trim().toLowerCase().replace(/[^a-z0-9_-]/g, "_")}`;
        const savedDashboard = JSON.parse(window.localStorage.getItem(feedKey) || "null");
        if (savedDashboard && typeof savedDashboard === "object" && !Array.isArray(savedDashboard)) {
          themeAwareCharts.forEach(chart => {
            const savedValue = savedDashboard[String(chart.id)];
            if (typeof savedValue === "boolean") {
              chart.institutionalDashboardEnabled = savedValue;
            }
          });
        }
      } catch {
        // Ignore malformed or unavailable optional presentation preferences.
      }
    }

    if (!lockedDatasource) {
      return themeAwareCharts;
    }

    return themeAwareCharts.map(chart => ({
      ...chart,
      datasource: lockedDatasource
    }));
  });

  const [modeSwitchesInNav, setModeSwitchesInNav] = useState(false);
  const [activeChartId, setActiveChartId] =
    useState<number>(
      savedWorkspace?.charts?.[0]?.id ??
      defaultCharts[0].id
    );

  const activeChart =
    charts.find(chart => chart.id === activeChartId) ??
    charts[0];

  const [
    showIndicatorSettings,
    setShowIndicatorSettings
  ] = useState(false);

  const [
    selectedIndicator,
    setSelectedIndicator
  ] = useState<keyof ChartIndicators>("ajindicator");

  const [
    expandedChartId,
    setExpandedChartId
  ] = useState<number | null>(null);

  const [
    scannerEnabled,
    setScannerEnabled
  ] = useState(false);

  const [
    mentorEnabled,
    setMentorEnabled
  ] = useState(false);

  const mentorEntries = useAJSpotMentorEntries();
  const mentorAvailable = mentorEntries.length > 0;
  const mentorVisible = mentorAvailable && mentorEnabled;

  const [
    watchlistEnabled,
    setWatchlistEnabled
  ] = useState(false);
  const [
    rightPanelCollapsed,
    setRightPanelCollapsed
  ] = useState(false);

  const [optionsChainOpen, setOptionsChainOpen] = useState(false);

  const [underlyingQuote, setUnderlyingQuote] = useState<{ key: string; price: number; timestamp: number; } | null>(null);

  const rawUnderlying = String(activeChart?.underlying || activeChart?.symbol || "")
    .trim().toUpperCase().replace(/^(?:BSE|NSE|NFO|BFO|MCX|FYERS|ALICEBLUE|INDSTOCKS|ZERODHA|DHAN)\s*:/, "").replace(/-EQ$/i, "").replace(/\s+/g, " ").trim();
  // A chart may hold the company name as its symbol; quotes and option chains need the NSE symbol.
  const [symbolByName, setSymbolByName] = useState<Record<string, string>>({});
  useEffect(() => {
    if (!rawUnderlying.includes(" ")) return;
    const tidy = (v: unknown) => String(v ?? "").toUpperCase().replace(/\s+/g, " ").trim();
    fetch(`/api/fyers/symbols/search?q=${encodeURIComponent(rawUnderlying)}&limit=30`, { credentials: "include" })
      .then((r) => r.json())
      .then((p) => {
        const hit = (p?.results ?? []).find((x: { companyName?: string }) => tidy(x.companyName) === rawUnderlying);
        if (hit?.symbol) setSymbolByName((old) => ({ ...old, [rawUnderlying]: String(hit.symbol).toUpperCase() }));
      })
      .catch(() => {});
  }, [rawUnderlying]);
  const activeUnderlying = symbolByName[rawUnderlying] || rawUnderlying;
  const quoteProvider = String(activeChart?.datasource || "").trim().toLowerCase();
  // No account selector exists in the current workspace UI. Keep the established
  // primary account as the explicit backwards-compatible selection; MarketSocket
  // and the backend carry and authenticate this selector end-to-end.
  const quoteAccountKey = "primary";
  // An option chart commonly carries NFO/BFO as its contract exchange.
  // The underlying index itself must be resolved on its cash/index exchange.
  const chartExchange = String(activeChart?.exchange || "").trim().toUpperCase();
  const quoteExchange = ["NSE", "BSE", "MCX"].includes(chartExchange)
    ? chartExchange
    : (["SENSEX", "BANKEX"].includes(activeUnderlying) ? "BSE" : "NSE");
  const chartSymbolForQuote = String(activeChart?.symbol ?? "").trim().toUpperCase();
  const chartOptionMarker = [
    activeChart?.optionType,
    activeChart?.displayName
  ].map(value => String(value ?? "")).join(" ").toUpperCase();
  const quoteSymbol = quoteExchange === "MCX" &&
    /^MCX_\d+$/.test(chartSymbolForQuote) &&
    !/\b(?:CE|PE|OPT|OPTION)\b/.test(chartOptionMarker)
    ? chartSymbolForQuote
    : activeUnderlying;
  const quoteKey = `${activeChart?.id ?? ""}:${quoteProvider}:${quoteAccountKey}:${quoteExchange}:${quoteSymbol}`;

  useEffect(() => {
    if (!activeChart || !activeUnderlying || !["fyers", "aliceblue", "indstocks", "zerodha", "dhan"].includes(quoteProvider)) {
      reportMarketDiag("WORKSPACE_UNDERLYING_SUBSCRIBE_SKIPPED", { reason: !activeChart ? "no_chart" : !activeUnderlying ? "no_underlying" : "provider_not_broker", provider: quoteProvider, underlying: activeUnderlying }, 30000);
      return;
    }
    const requestId = `workspace-underlying-${activeChart.id}`;
    const onQuote = (quote: MarketQuote) => {
      if (quote.provider !== quoteProvider || String(quote.accountKey || "primary") !== quoteAccountKey || quote.verified !== true || !Number.isFinite(quote.ltp) || quote.ltp <= 0) {
        reportMarketDiag("FRONTEND_QUOTE_REJECTED", { requestId, reason: quote.provider !== quoteProvider ? "provider_mismatch" : String(quote.accountKey || "primary") !== quoteAccountKey ? "account_mismatch" : quote.verified !== true ? "not_verified" : "bad_ltp", expectedProvider: quoteProvider, gotProvider: String(quote.provider), expectedAccountKey: quoteAccountKey, gotAccountKey: String(quote.accountKey || "primary"), ltp: Number(quote.ltp) }, 15000);
        return;
      }
      reportMarketDiag("WORKSPACE_UNDERLYING_PRICE_UPDATED", { requestId, provider: quoteProvider, underlying: activeUnderlying, exchange: quoteExchange, ltp: quote.ltp }, 60000);
      setUnderlyingQuote({ key: quoteKey, price: quote.ltp, timestamp: quote.timestamp });
    };
    reportMarketDiag("WORKSPACE_UNDERLYING_SUBSCRIBE", { requestId, provider: quoteProvider, underlying: activeUnderlying, quoteSymbol, exchange: quoteExchange, chartSymbol: String(activeChart?.symbol ?? ""), chartUnderlying: String(activeChart?.underlying ?? ""), chartExchange, chartDatasource: String(activeChart?.datasource ?? "") }, 5000);
    marketSocket.subscribe({ requestId, provider: quoteProvider, symbol: quoteSymbol, exchange: quoteExchange, accountKey: quoteAccountKey }, onQuote);
    return () => { marketSocket.unsubscribe(requestId); };
  }, [quoteKey, quoteProvider, quoteAccountKey, quoteExchange, activeUnderlying, activeChart, chartExchange, quoteSymbol]);

  // consolidated refinement: this effect runs after React commits the quote state.
  useEffect(() => {
    if (underlyingQuote?.key !== quoteKey || !Number.isFinite(underlyingQuote?.price) || underlyingQuote.price <= 0) return;
    reportMarketDiag("WORKSPACE_UNDERLYING_PRICE_COMMITTED", { requestId: "workspace-underlying-1", provider: quoteProvider, underlying: activeUnderlying, exchange: quoteExchange, ltp: underlyingQuote.price }, 60000);
  }, [underlyingQuote, quoteKey, quoteProvider, activeUnderlying, quoteExchange]);

  useEffect(() => {
    if (!optionsChainOpen) return;
    reportMarketDiag("WORKSPACE_OPTIONS_PANEL_STATE", { broker: String(activeChart?.datasource ?? ""), underlying: activeUnderlying, hasUnderlyingPrice: underlyingQuote?.key === quoteKey, state: String(underlyingQuote?.key === quoteKey) }, 10000);
  }, [optionsChainOpen, quoteKey, underlyingQuote, activeChart?.datasource, activeUnderlying]);

  const [
    debugEnabled,
    setDebugEnabled
  ] = useState(
    DebugEngine.isEnabled()
  );

  const [
    loggingEnabled,
    setLoggingEnabled
  ] = useState(
    AJLoggingGate.isEnabled()
  );

  const [
    ,
    setWatchlists
  ] = useState<Watchlists>(
    loadWatchlists
  );

  useEffect(() => {
    const exists = charts.some(
      chart => chart.id === activeChartId
    );

    if (!exists && charts.length > 0) {
      activateChart(charts[0].id);
    }
  }, [charts, activeChartId]);

  useEffect(() => {
    if (activeChart) {
      activateChart(activeChart.id);
    }
  }, [activeChart]);

  useEffect(() => {
    if (lockedDatasource) {
      return;
    }

    WorkspaceStore.save({
      layout,
      charts,
      chartLayoutSizes
    });
  }, [layout, charts, chartLayoutSizes, lockedDatasource]);

  useEffect(() => {
    function onWatchlistUpdate(event: Event) {
      const customEvent =
        event as CustomEvent<Watchlists>;

      if (Array.isArray(customEvent.detail)) {
        setWatchlists(
          customEvent.detail
        );
      }
    }

    window.addEventListener(
      "aj:watchlist:update",
      onWatchlistUpdate
    );

    return () => {
      window.removeEventListener(
        "aj:watchlist:update",
        onWatchlistUpdate
      );
    };
  }, []);

  const [
    alertsEnabled,
    setAlertsEnabled
  ] = useState(false);

  const [
    alertUnread,
    setAlertUnread
  ] = useState(
    AlertStore.getUnreadCount()
  );

  useEffect(() => {
    const update = () => {
      setAlertUnread(
        AlertStore.getUnreadCount()
      );
    };

    update();

    return AlertStore.subscribe(update);
  }, []);
  function activateChart(id: number) {
    setActiveChartId(id);

    const chartId = String(id);

    ActiveChartStore.setActiveChart(chartId);
    DebugEngine.setActiveChart(chartId);
    AJDashboardAdapter.setActiveChart(chartId);
  }

  function updateChartIndicators(
    id: number,
    indicators: ChartIndicators
  ) {
    setCharts(prev =>
      prev.map(chart =>
        chart.id === id
          ? {
            ...chart,
            indicators
          }
          : chart
      )
    );
  }

  function updateSymbol(
    id: number,
    symbol: string,
    yahooSymbol?: string,
    displayName?: string,
    optionMetadata?: {
      exchange?: string;
      feedSource?: string;
      segment?: string;
      underlying?: string;
      expiry?: string;
      strike?: number;
      optionType?: string;
      instrumentId?: string;
      tokenIdentifier?: string;
      brokerSymbol?: string;
      lotSize?: number;
      tickSize?: number;
      instrumentType?: string;
    }
  ) {
    setCharts(prev =>
      prev.map(chart =>
        chart.id === id
          ? {
            ...chart,
            symbol,
            yahooSymbol,
            displayName,

            exchange: optionMetadata?.exchange,
            feedSource: optionMetadata?.feedSource,
            segment: optionMetadata?.segment,

            underlying: optionMetadata?.underlying,
            expiry: optionMetadata?.expiry,
            strike: optionMetadata?.strike,
            optionType: optionMetadata?.optionType,
            instrumentId: optionMetadata?.instrumentId,
            tokenIdentifier: optionMetadata?.tokenIdentifier,
            brokerSymbol: optionMetadata?.brokerSymbol,
            lotSize: optionMetadata?.lotSize,
            tickSize: optionMetadata?.tickSize,
            instrumentType: optionMetadata?.instrumentType,
          }
          : chart
      )
    );
  }

  function updateTimeframe(
    id: number,
    timeframe: string
  ) {
    setCharts(prev =>
      prev.map(chart =>
        chart.id === id
          ? {
            ...chart,
            timeframe
          }
          : chart
      )
    );
  }

  function updateDatasource(
    id: number,
    datasource: string
  ) {
    if (lockedDatasource) {
      return;
    }

    setCharts(prev =>
      prev.map(chart =>
        chart.id === id
          ? {
            ...chart,
            datasource
          }
          : chart
      )
    );
  }

  // UPDATE CHART STYLE

  function updateChartStyle(
    id: number,
    chartStyle: ChartStyle
  ) {

    setCharts(prev =>
      prev.map(chart =>
        chart.id === id
          ? {
            ...chart,
            chartStyle
          }
          : chart
      )
    );

  }

  // UPDATE CANDLE COLORS

  // AlgoHome uses lockedDatasource and must not write the shared AJ_WORKSPACE.
  // Keep this preference feed-local and keep React state updater functions pure.
  function updateInstitutionalDashboard(id: number, enabled: boolean) {
    const next = charts.map(chart =>
      chart.id === id ? { ...chart, institutionalDashboardEnabled: enabled } : chart
    );

    setCharts(next);

    if (lockedDatasource) {
      try {
        const feedKey = `AJ_ALGOHOME_DASHBOARD_${String(lockedDatasource).trim().toLowerCase().replace(/[^a-z0-9_-]/g, "_")}`;
        const saved: Record<string, boolean> = {};
        next.forEach(chart => {
          if (typeof chart.institutionalDashboardEnabled === "boolean") {
            saved[String(chart.id)] = chart.institutionalDashboardEnabled;
          }
        });
        window.localStorage.setItem(feedKey, JSON.stringify(saved));
      } catch {
        // The live checkbox remains functional if browser storage is unavailable.
      }
    }
  }
  function updateChartBackground(id: number, backgroundColor: string | undefined) {
    setCharts(prev =>
      prev.map(chart =>
        chart.id === id
          ? {
            ...chart,
            backgroundColor
          }
          : chart
      )
    );
  }
  function updateCandleColors(
    id: number,
    candleColors: NonNullable<ChartConfig["candleColors"]>
  ) {

    setCharts(prev =>
      prev.map(chart =>
        chart.id === id
          ? {
            ...chart,
            candleColors
          }
          : chart
      )
    );

  }

  function scannerOpenSymbol(symbol: string) {
    if (!activeChart) {
      return;
    }

    updateSymbol(
      activeChart.id,
      symbol
    );
  }

  function watchlistOpenSymbol(
    item: WatchlistItem | string
  ) {
    if (!activeChart) {
      return;
    }

    if (typeof item === "string") {
      updateSymbol(
        activeChart.id,
        item,
        undefined,
        item
      );
      return;
    }

    updateSymbol(
      activeChart.id,
      item.symbol,
      item.yahooSymbol ?? undefined,
      item.displayName || item.symbol,
      {
        exchange: item.exchange,
        segment: item.segment,
        feedSource: item.feedSource,
        underlying: item.underlying,
        expiry: item.expiry,
        strike: item.strike,
        optionType: item.optionType
      }
    );
  }

  function optionFocusOpenSymbol(metadata: {
    optionSymbol: string;
    underlying: string;
    expiry: string;
    strike: number;
    optionType: "CE" | "PE" | "";
  }) {
    if (!activeChart) {
      return;
    }

    const MONTH_ABBR = [
      "JAN", "FEB", "MAR", "APR", "MAY", "JUN",
      "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"
    ];

    const rawExpiry =
      String(metadata.expiry ?? "")
        .trim()
        .toUpperCase();

    let displayExpiry = rawExpiry;

    // ISO: 2026-09-29 -> 29SEP
    const isoMatch =
      /^(\d{4})-(\d{2})-(\d{2})$/.exec(rawExpiry);

    if (isoMatch) {
      displayExpiry =
        `${isoMatch[3]}${MONTH_ABBR[Number(isoMatch[2]) - 1]}`;
    } else {

      // always zero-pad the day (06OCT, not 6OCT) so the
      // backend instrument lookup matches on every feed.
      const pad = (n: string) => String(Number(n)).padStart(2, "0");

      // IndStocks/Fyers style:
      // 29 SEP 2026 -> 29SEP
      const spacedMatch =
        /^(\d{1,2})\s+([A-Z]{3})(?:\s+\d{4})?$/.exec(rawExpiry);

      if (spacedMatch) {
        displayExpiry =
          `${pad(spacedMatch[1])}${spacedMatch[2]}`;
      } else {

        // Already canonical:
        // 6OCT -> 06OCT, 29SEP -> 29SEP
        const compactMatch =
          /^(\d{1,2})([A-Z]{3})$/.exec(rawExpiry);

        if (compactMatch) {
          displayExpiry =
            `${pad(compactMatch[1])}${compactMatch[2]}`;
        }
      }
    }

    // Canonical application option format:
    //   ADANI 29SEP 3000PE
    //   SBIN 29SEP 1000CE
    //   SENSEX 24SEP 74900PE
    // IMPORTANT:
    // There is NO space between strike and CE/PE.
    const canonicalSymbol =
      `${metadata.underlying} ${displayExpiry} ${metadata.strike}${metadata.optionType}`;

    updateSymbol(
      activeChart.id,
      canonicalSymbol,
      undefined,
      canonicalSymbol,
      {
        underlying: metadata.underlying,
        expiry: metadata.expiry,
        strike: metadata.strike,
        optionType: metadata.optionType
      }
    );
  }

  function toggleExpand(id: number) {
    setExpandedChartId(
      previous =>
        previous === id
          ? null
          : id
    );
  }

  function addToWatchlist(
    item: WatchlistItem,
    tabIndex: number
  ) {
    if (
      tabIndex < 0 ||
      tabIndex > 3 ||
      !item.symbol
    ) {
      return;
    }

    const normalized =
      item.symbol
        .trim()
        .toUpperCase();

    // WatchlistPanel reads exclusively from the WatchlistStore
    // singleton (src/store/WatchlistStore.ts) - it does NOT read
    // this component's local state or its own localStorage writes.
    // Writing here through the real store is what actually makes
    // an added symbol show up in the panel.

    WatchlistStore.add(tabIndex, {
      ...item,
      symbol: normalized,
      displayName: item.displayName || normalized,
      exchange: item.exchange ?? "",
      type: item.type ?? "",
      feedSource: item.feedSource ?? "",
      yahooSymbol: item.yahooSymbol ?? undefined
    });

    setWatchlistEnabled(true);
  }

  const activeLayout =
    CHART_LAYOUT_PRESETS.find(preset => preset.id === layout) ??
    CHART_LAYOUT_PRESETS.find(preset => preset.id === 6)!;

  const gridColumns = activeLayout.columns;
  const gridRows = activeLayout.rows;
  const visibleCharts = expandedChartId === null
    ? charts.slice(0, activeLayout.chartCount)
    : charts.filter(chart => chart.id === expandedChartId);

  return (
    <div
      className={
        themeOverride
          ? `aj-embedded-workspace aj-embedded-theme-${themeOverride}`
          : undefined
      }
      style={{
        width: "100%",
        maxWidth: "100%",
        height: "100%",
        position: "relative",
        overflow: "hidden",
        display: "flex",
        flexDirection: "column",
        background: themeOverride
          ? (themeOverride === "light" ? "#eef1f4" : "#040428")
          : "var(--bg-app)",
        color: themeOverride
          ? (themeOverride === "light" ? "#15191d" : "#ffffff")
          : undefined
      }}
    >
      {themeOverride && (
        <style>{`
          .aj-embedded-workspace.aj-embedded-theme-light {
            --bg-app: #eef1f4;
            --bg-panel: #ffffff;
            --bg-panel-secondary: #f4f6f8;
            --bg-panel-tertiary: #e9edf1;
            --bg-toolbar: #ffffff;
            --bg-chart-header: #f7f8fa;
            --text-primary: #15191d;
            --text-secondary: #3f4750;
            --text-muted: #737d87;
            --border-primary: #c5ccd4;
            --border-secondary: #d5dbe1;
            --accent-primary: #2962ff;
            color-scheme: light;
          }
          .aj-embedded-workspace.aj-embedded-theme-dark {
            --bg-app: var(--dark-surface-color);
            --bg-panel: var(--dark-surface-color);
            --bg-panel-secondary: var(--dark-surface-color);
            --bg-panel-tertiary: var(--dark-surface-color);
            --bg-toolbar: var(--dark-surface-color);
            --bg-chart-header: var(--dark-surface-color);
            --text-primary: #ffffff;
            --text-secondary: #d0d0d0;
            --text-muted: #8d8d8d;
            --border-primary: #3b3b3b;
            --border-secondary: #26313a;
            --accent-primary: #2962ff;
            color-scheme: dark;
          }
        `}</style>
      )}
      {/*================================================
					GLOBAL CHART TOOLBAR
		================================================*/}

      <div
        style={{
          height: 42,
          minHeight: 42,
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
          padding: "0 8px",
          background: "var(--bg-toolbar)",
          borderBottom: "1px solid var(--border-primary)",
          overflow: "visible",
          position: "relative",
          zIndex: 10000
        }}
      >
        {/*================================================
		              ACTIVE CHART CONTROLS
		================================================*/}

        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 5,
            minWidth: 0,
            flex: 1
          }}
        >
          {activeChart && (
            <>
              <SymbolSelector
                value={activeChart.symbol}
                displayName={activeChart.displayName}
                datasource={activeChart.datasource}
                onChange={(
                  symbol,
                  yahooSymbol,
                  displayName,
                  optionMetadata
                ) =>
                  updateSymbol(
                    activeChart.id,
                    symbol,
                    yahooSymbol,
                    displayName,
                    optionMetadata
                  )
                }
                onAddToWatchlist={(
                  result,
                  tabIndex
                ) =>
                  addToWatchlist(
                    result,
                    tabIndex
                  )
                }
              />

              <span
                title={`${activeChart.datasource} feed`}
                style={{
                  fontSize: 12,
                  lineHeight: 1,
                  flexShrink: 0
                }}
              >
                🟢
              </span>

              <DataSourceSelector
                datasource={
                  lockedDatasource ?? activeChart.datasource
                }
                disabled={Boolean(lockedDatasource)}
                onChange={datasource =>
                  updateDatasource(
                    activeChart.id,
                    datasource
                  )
                }
              />

              <TimeframeSelector
                value={
                  activeChart.timeframe
                }
                onChange={timeframe =>
                  updateTimeframe(
                    activeChart.id,
                    timeframe
                  )
                }
              />

              <ChartStyleSelector
                compact
                value={activeChart.chartStyle ?? "candles"}
                onChange={style => updateChartStyle(activeChart.id, style)}
              />

              <ChartIndicatorMenu
                indicators={
                  activeChart.indicators
                }
                onChange={indicators =>
                  updateChartIndicators(
                    activeChart.id,
                    indicators
                  )
                }
                onSettings={indicator => {

                  setSelectedIndicator(
                    indicator
                  );

                  setShowIndicatorSettings(
                    true
                  );

                }}
              />

              {showToolbarThemeToggle && <ThemeToggle />}
              <div style={{ display: "flex", alignItems: "center", gap: 1, flexShrink: 0 }}>
                {/*===================
                                                EXPAND CHART
				======================*/}

                <button
                  type="button"
                  onClick={() =>
                    toggleExpand(
                      activeChart.id
                    )
                  }
                  title={
                    expandedChartId ===
                      activeChart.id
                      ? "Restore chart"
                      : "Expand chart"
                  }
                  aria-label={
                    expandedChartId ===
                      activeChart.id
                      ? "Restore chart"
                      : "Expand chart"
                  }
                  style={{
                    width: 32,
                    height: 32,
                    minWidth: 32,
                    padding: 0,

                    background:
                      "transparent",

                    border:
                      "1px solid transparent",

                    borderRadius: 4,

                    color:
                      "var(--text-primary)",

                    cursor:
                      "pointer",

                    fontSize: 22,

                    fontWeight: 900,

                    lineHeight: 1,

                    display:
                      "inline-flex",

                    alignItems:
                      "center",

                    justifyContent:
                      "center",

                    flexShrink: 0,

                    opacity: 1,

                    textShadow:
                      "0 0 1px #ffffff, 0 0 2px rgba(255,255,255,0.45)",

                    WebkitFontSmoothing:
                      "antialiased"
                  }}
                >
                  {
                    expandedChartId ===
                      activeChart.id
                      ? "🗗"
                      : "⛶"
                  }
                </button>
                <AIActionsMenu />
              </div>
            </>
          )}
        </div>

        {/*================================================
			          GLOBAL ICON TOOLBAR
		================================================*/}

        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 3,
            flexShrink: 0,
            color: "var(--text-primary)",
            opacity: 1
          }}
        >

          {/*----------------------------------------------
              CHART LAYOUT
          ----------------------------------------------*/}

          <div style={{ position: "relative", flexShrink: 0 }}>
            <IconButton
              lightTheme={themeOverride === "light"}
              icon="▦"
              title={`Choose chart layout: ${activeLayout.label}`}
              active={showLayoutPicker}
              onClick={() => setShowLayoutPicker(value => !value)}
            />

            {showLayoutPicker && (
              <>
                <button
                  type="button"
                  aria-label="Close chart layout picker"
                  onClick={() => setShowLayoutPicker(false)}
                  style={{ position: "fixed", inset: 0, zIndex: 9998, border: 0, padding: 0, background: "transparent", cursor: "default" }}
                />
                <div
                  role="dialog"
                  aria-label="Choose chart window layout"
                  style={{
                    position: "absolute", top: 38, right: 0, zIndex: 10001,
                    width: 360, maxWidth: "min(92vw, 360px)", padding: 12,
                    display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: 9,
                    background: "var(--bg-panel, #071329)", color: "var(--text-primary, #fff)",
                    border: "1px solid var(--border-primary, #26364d)", borderRadius: 9,
                    boxShadow: "0 12px 32px rgba(0,0,0,.45)"
                  }}
                >
                  <div style={{ gridColumn: "1 / -1", fontSize: 12, fontWeight: 700, padding: "1px 2px 5px" }}>
                    Select chart window layout
                  </div>
                  {CHART_LAYOUT_PRESETS.map(preset => (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => { setLayout(preset.id); setExpandedChartId(null); setShowLayoutPicker(false); }}
                      aria-pressed={layout === preset.id}
                      title={preset.label}
                      style={{
                        minWidth: 0, padding: 7, display: "flex", flexDirection: "column", alignItems: "center", gap: 6,
                        border: layout === preset.id ? "1px solid #3b82f6" : "1px solid var(--border-primary, #35445a)",
                        borderRadius: 6, background: layout === preset.id ? "rgba(59,130,246,.16)" : "transparent",
                        color: "inherit", cursor: "pointer"
                      }}
                    >
                      <span style={{ width: 76, height: 48, display: "grid", gridTemplateColumns: `repeat(${preset.columns}, minmax(0, 1fr))`, gridTemplateRows: `repeat(${preset.rows}, minmax(0, 1fr))`, gap: 2, padding: 2, boxSizing: "border-box", border: "1px solid #7b8798", borderRadius: 3, background: "rgba(127,140,160,.08)" }}>
                        {Array.from({ length: preset.chartCount }, (_, index) => {
                          const cell = preset.cells?.[index];
                          return <span key={index} style={{ minWidth: 0, minHeight: 0, gridColumn: cell?.gridColumn, gridRow: cell?.gridRow, border: "1px solid #9aa8bb", borderRadius: 1, background: layout === preset.id ? "rgba(59,130,246,.35)" : "rgba(148,163,184,.18)" }} />;
                        })}
                      </span>
                      <span style={{ fontSize: 10, lineHeight: 1.2, textAlign: "center" }}>{preset.label}</span>
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>

          {executionBroker && (
            <div
              role="status"
              aria-label="Trade mode status"
              title={executionModeStatus?.available === false
                ? "Trade mode status unavailable. Check the connection to the trade mode service."
                : `Paper Trade ${executionModeStatus?.paperEnabled ? "ON" : "OFF"}; Quick Trade ${executionModeStatus?.quickEnabled ? "ON" : "OFF"}. Change these controls on AlgoHome.`}
              style={{
                display: modeSwitchesInNav ? "none" : undefined, flexShrink: 0, marginLeft: 8, padding: "5px 8px", borderRadius: 7,
                border: "1px solid var(--border-primary, #35445a)",
                background: "var(--bg-panel-secondary, #101a2b)",
                color: executionModeStatus?.available === false ? "#f59e0b" : executionMode ? "#22c55e" : "var(--text-secondary, #94a3b8)",
                fontSize: 10, fontWeight: 700, whiteSpace: "nowrap",
              }}
            >
              {executionModeStatus?.loading ? "Trade modes …" : executionModeStatus?.available === false
                ? "Trade modes unavailable"
                : `${String(executionBroker ?? "").toUpperCase()} · Paper ${executionModeStatus?.paperEnabled ? "ON" : "OFF"} · Quick ${executionModeStatus?.quickEnabled ? "ON" : "OFF"}`}
            </div>
          )}

          <IconButton
            lightTheme={themeOverride === "light"}
            icon="⛓"
            title={optionsChainOpen ? "Close options chain" : "Open options chain"}
            active={optionsChainOpen}
            onClick={() => setOptionsChainOpen(value => !value)}
          />

          {/*----------------------------------------------
              AJ SPOT MENTOR
              (only while a chart has AJ-SPOT+SNIPER on)
          ----------------------------------------------*/}

          {mentorAvailable && (
            <IconButton
              lightTheme={themeOverride === "light"}
              icon={"\uD83E\uDDE0"}
              title={
                mentorEnabled
                  ? "Hide AJ Spot Mentor"
                  : "Show AJ Spot Mentor"
              }
              active={mentorEnabled}
              onClick={() =>
                setMentorEnabled(
                  value =>
                    !value
                )
              }
            />
          )}

          {/*----------------------------------------------
              SCANNER
          ----------------------------------------------*/}

          <IconButton
            lightTheme={themeOverride === "light"}
            icon="⌕"
            title={
              scannerEnabled
                ? "Disable scanner"
                : "Enable scanner"
            }
            active={
              scannerEnabled
            }
            onClick={() =>
              setScannerEnabled(
                value =>
                  !value
              )
            }
          />

          {/*----------------------------------------------
              DEBUG
          ----------------------------------------------*/}

          <IconButton
            lightTheme={themeOverride === "light"}
            icon="🐞"
            title={
              debugEnabled
                ? "Disable debug"
                : "Enable debug"
            }
            active={
              debugEnabled
            }
            onClick={() => {

              const next =
                !debugEnabled;

              setDebugEnabled(
                next
              );

              DebugEngine.setEnabled(
                next
              );

            }}
          />

          {/*----------------------------------------------
              LOGGING
          ----------------------------------------------*/}

          <IconButton
            lightTheme={themeOverride === "light"}
            icon="≋"
            title={
              loggingEnabled
                ? "Disable logging"
                : "Enable logging"
            }
            active={
              loggingEnabled
            }
            onClick={() => {

              const next =
                AJLoggingGate.toggle();

              setLoggingEnabled(
                next
              );

            }}
          />

          {/*----------------------------------------------
              WATCHLIST
          ----------------------------------------------*/}

          <IconButton
            lightTheme={themeOverride === "light"}
            icon="★"
            title={
              watchlistEnabled
                ? "Hide watchlist"
                : "Show watchlist"
            }
            active={
              watchlistEnabled
            }
            onClick={() =>
              setWatchlistEnabled(
                value =>
                  !value
              )
            }
          />

          {/*----------------------------------------------
              ALERTS
          ----------------------------------------------*/}

          <IconButton
            lightTheme={themeOverride === "light"}
            icon={"\uD83D\uDD14"}
            title={
              alertsEnabled
                ? "Hide alerts"
                : "Show alerts"
            }
            active={
              alertsEnabled
            }
            badge={
              alertUnread
            }
            onClick={() =>
              setAlertsEnabled(
                value =>
                  !value
              )
            }
          />

          {/* wallet + positions icons live in the sub-navigation bar (inline here only when that bar is not shown) */}
          {executionBroker && (
            <ChartNavTools
              broker={String(activeChart?.datasource ?? "").trim().toLowerCase().replace(/[^a-z]/g, "") || String(executionBroker)}
              onInNavChange={setModeSwitchesInNav}
              lightTheme={themeOverride === "light"}
              paperEnabled={executionModeStatus?.paperEnabled === true}
              positionsOpen={executionPanelOpen}
              onTogglePositions={() => {
                setExecutionPanelOpen(value => !value);
                setRightPanelCollapsed(false);
              }}
            />
          )}

        </div>

      </div>

      {/*================================================
							WORKSPACE
		================================================*/}

      <div
        style={{
          flex: 1,
          display: "flex",
          overflow: "hidden",
          minHeight: 0
        }}
      >
        {/*================================================
							CHART AREA
		================================================*/}

        <div
          ref={chartGridRef}
          style={{
            flex: 1,
            minWidth: 0,
            minHeight: 0,
            width: 0,
            position: "relative",
            display: "grid",
            gridTemplateColumns:
              expandedChartId === null
                ? (chartLayoutSizes[layout]?.columns?.length === gridColumns
                  ? chartLayoutSizes[layout].columns.map(value => `${value}fr`).join(" ")
                  : `repeat(${gridColumns}, minmax(0,1fr))`)
                : "1fr",
            gridTemplateRows:
              expandedChartId === null
                ? (chartLayoutSizes[layout]?.rows?.length === gridRows
                  ? chartLayoutSizes[layout].rows.map(value => `${value}fr`).join(" ")
                  : `repeat(${gridRows}, minmax(0,1fr))`)
                : "1fr",
            gap: 3,
            overflow: "hidden",
            alignItems: "stretch",
            justifyItems: "stretch"
          }}
        >
          {visibleCharts.map((chart, chartIndex) => (
            <div
              key={chart.id}
              style={{
                minWidth: 0, minHeight: 0, width: "100%", height: "100%", overflow: "hidden",
                ...(expandedChartId === null ? (activeLayout.cells?.[chartIndex] ?? {}) : {})
              }}
            >
              <ChartWindow
                key={chart.id}
                administrativeTerminal
                chartId={String(
                  chart.id
                )}
                symbol={chart.symbol}
                displayName={chart.displayName}
                yahooSymbol={chart.yahooSymbol}
                datasource={chart.datasource}
                timeframe={chart.timeframe}
                themeOverride={themeOverride}
                indicators={chart.indicators}
                chartStyle={chart.chartStyle ?? "candles"}
                exchange={chart.exchange}
                feedSource={chart.feedSource}
                underlying={chart.underlying}
                expiry={chart.expiry}
                strike={chart.strike}
                optionType={chart.optionType}
                signalPublisher={executionBroker ? {
                  broker: String(chart.datasource || executionBroker).trim().toLowerCase(),
                  accountKey: executionAccountKey,
                  exchange: orderExchange(chart.exchange, Boolean(chart.optionType), chart.underlying),
                  brokerSymbol: chart.brokerSymbol || chart.symbol,
                  instrumentId: chart.instrumentId || chart.tokenIdentifier,
                  lotSize: chart.lotSize,
                  tickSize: chart.tickSize,
                  manualProposalSubmission: true,
                  tradeMode: executionMode ?? null,
                  product: "MIS",
                  tradable: !String(chart.instrumentType || "").toUpperCase().includes("INDEX"),
                } : undefined}
                isActive={
                  activeChartId === chart.id
                }
                onActivate={() =>
                  activateChart(
                    chart.id
                  )
                }
                candleColors={chart.candleColors}
                onCandleColorsChange={colors =>
                  updateCandleColors(
                    chart.id,
                    colors
                  )
                }

                backgroundColor={chart.backgroundColor}

                onBackgroundColorChange={color => updateChartBackground(chart.id, color)}
                onBackgroundReset={() => updateChartBackground(chart.id, undefined)}
                institutionalDashboardEnabled={chart.institutionalDashboardEnabled !== false}
                onInstitutionalDashboardChange={enabled => updateInstitutionalDashboard(chart.id, enabled)}
              />
            </div>
          ))}
          {/* draggable track splitters; no chart/trading handlers are modified. */}
          {expandedChartId === null && Array.from({ length: Math.max(0, gridColumns - 1) }, (_, index) => {
            const sizes = chartLayoutSizes[layout]?.columns;
            const normalized = sizes?.length === gridColumns
              ? sizes.map(value => value / sizes.reduce((sum, item) => sum + item, 0))
              : Array(gridColumns).fill(1 / gridColumns);
            const position = normalized.slice(0, index + 1).reduce((sum, value) => sum + value, 0) * 100;
            return (
              <div
                key={`column-splitter-${layout}-${index}`}
                role="separator"
                aria-orientation="vertical"
                aria-label={`Resize chart columns ${index + 1} and ${index + 2}`}
                onPointerDown={event => beginChartTrackResize(event, "columns", index + 1, gridColumns)}
                onPointerMove={moveChartTrackResize}
                onPointerUp={endChartTrackResize}
                onPointerCancel={endChartTrackResize}
                style={{
                  position: "absolute", zIndex: 50, top: 0, bottom: 0,
                  left: `calc(${position}% - 5px)`, width: 10,
                  cursor: "col-resize", touchAction: "none",
                  background: "transparent"
                }}
              >
                <div style={{ position: "absolute", left: 4, top: "35%", bottom: "35%", width: 2, borderRadius: 2, background: "var(--border-color, rgba(130,150,180,.55))" }} />
              </div>
            );
          })}
          {expandedChartId === null && Array.from({ length: Math.max(0, gridRows - 1) }, (_, index) => {
            const sizes = chartLayoutSizes[layout]?.rows;
            const normalized = sizes?.length === gridRows
              ? sizes.map(value => value / sizes.reduce((sum, item) => sum + item, 0))
              : Array(gridRows).fill(1 / gridRows);
            const position = normalized.slice(0, index + 1).reduce((sum, value) => sum + value, 0) * 100;
            return (
              <div
                key={`row-splitter-${layout}-${index}`}
                role="separator"
                aria-orientation="horizontal"
                aria-label={`Resize chart rows ${index + 1} and ${index + 2}`}
                onPointerDown={event => beginChartTrackResize(event, "rows", index + 1, gridRows)}
                onPointerMove={moveChartTrackResize}
                onPointerUp={endChartTrackResize}
                onPointerCancel={endChartTrackResize}
                style={{
                  position: "absolute", zIndex: 50, left: 0, right: 0,
                  top: `calc(${position}% - 5px)`, height: 10,
                  cursor: "row-resize", touchAction: "none",
                  background: "transparent"
                }}
              >
                <div style={{ position: "absolute", top: 4, left: "35%", right: "35%", height: 2, borderRadius: 2, background: "var(--border-color, rgba(130,150,180,.55))" }} />
              </div>
            );
          })}
        </div>

        {activeChart && showIndicatorSettings && (
          ["ema", "vwap", "supertrend", "rsi", "atr", "adx"].includes(selectedIndicator) ? (
            <TerminalIndicatorSettingsPanel
              chartId={String(activeChart.id)}
              indicator={selectedIndicator as TerminalConfigurableIndicator}
              onClose={() => setShowIndicatorSettings(false)}
            />
          ) : (
            <IndicatorSettingsPanel
              chartId={String(activeChart.id)}
              indicator={selectedIndicator}
              onClose={() => setShowIndicatorSettings(false)}
              overlayTop={settingsOverlayTop}
            />
          )
        )}

        {/*================================================
				RIGHT INFORMATION PANEL
		================================================*/}

        {(executionPanelOpen || scannerEnabled ||
          debugEnabled ||
          watchlistEnabled ||
          alertsEnabled ||
          mentorVisible) && (
            <div
              style={{
                width: rightPanelCollapsed ? 28 : executionPanelOpen ? "min(350px, 52vw)" : 380,
                minWidth: rightPanelCollapsed ? 28 : executionPanelOpen ? "min(350px, 52vw)" : 380,
                flexShrink: 0,
                height: "100%",
                maxHeight: "100%",
                minHeight: 0,
                overflow: "hidden",
                display: "flex",
                flexDirection: "column",
                borderLeft: "1px solid var(--border-primary)",
                background: "var(--bg-panel)"
              }}
            >
              <button
                type="button"
                onClick={() => setRightPanelCollapsed(value => !value)}
                title={rightPanelCollapsed ? "Expand right panel" : "Collapse right panel"}
                aria-label={rightPanelCollapsed ? "Expand right panel" : "Collapse right panel"}
                aria-expanded={!rightPanelCollapsed}
                style={{
                  flex: "0 0 36px",
                  width: 28,
                  minHeight: 36,
                  padding: 0,
                  border: 0,
                  borderBottom: "1px solid var(--border-primary)",
                  background: "var(--bg-panel)",
                  color: "var(--text-primary)",
                  cursor: "pointer",
                  fontSize: 20,
                  fontWeight: 700
                }}
              >
                {rightPanelCollapsed ? "›" : "‹"}
              </button>

              {!rightPanelCollapsed && (
                <div style={{ flex: 1, minHeight: 0, minWidth: 0, overflowY: "auto", overflowX: "hidden", display: "flex", flexDirection: "column", alignItems: "stretch", gap: 8 }}>
                  {debugEnabled && (
                    <div style={{ flex: "0 0 auto", minWidth: 0 }}>
                      <AJDebugOverlay />
                      <AJAdvisoryPanel
                        onOptionFocus={optionFocusOpenSymbol}
                      />
                    </div>
                  )}

                  {executionPanelOpen && (
                    <div
                      style={{
                        // Fixed flex basis allows the shared right-panel scroller
                        // to calculate combined height when other panels are open.
                        flex: "0 0 min(42vh, 400px)",
                        minHeight: 260,
                        minWidth: 0
                      }}
                    >
                      <ChartExecutionPanel
                        broker={String(activeChart?.datasource || executionBroker || "").trim().toLowerCase()}
                        accountKey={executionAccountKey}
                        onClose={() => setExecutionPanelOpen(false)}
                      />
                    </div>
                  )}

                  {alertsEnabled && (
                    <div
                      style={{
                        // Keep Alerts directly below Positions and prevent it
                        // from collapsing; the parent owns vertical scrolling.
                        flex: "0 0 min(38vh, 340px)",
                        minHeight: 220,
                        minWidth: 0,
                        overflow: "hidden"
                      }}
                    >
                      <AlertsPanel />
                    </div>
                  )}

                  {mentorVisible && (
                    <div style={{ flex: "0 0 auto", minWidth: 0 }}>
                      <AJSpotMentorDock
                        activeChartId={String(activeChartId)}
                      />
                    </div>
                  )}

                  {scannerEnabled && (
                    <div style={{ flex: "0 0 auto", minWidth: 0 }}>
                      <ScannerPanel
                        onSelectSymbol={scannerOpenSymbol}
                      />
                    </div>
                  )}

                  {watchlistEnabled && (
                    <div style={{ flex: "0 0 auto", minWidth: 0 }}>
                      <WatchlistPanel
                        onSelectSymbol={watchlistOpenSymbol}
                      />
                    </div>
                  )}

                </div>
              )}
            </div>
          )}
      </div>

      {optionsChainOpen && activeChart && (
        <OptionChainPanel
          broker={activeChart.datasource}
          underlyingPrice={underlyingQuote?.key === quoteKey ? underlyingQuote.price : undefined}
          underlying={activeUnderlying}
          expiry={activeChart.expiry}
          selectedStrike={activeChart.strike}
          selectedType={activeChart.optionType}
          onClose={() => setOptionsChainOpen(false)}
          onSelect={contract => {
            updateSymbol(
              activeChart.id,
              contract.symbol,
              undefined,
              contract.displayName || contract.tradingSymbol || contract.symbol,
              {
                exchange: contract.exchange,
                feedSource: activeChart.datasource,
                segment: contract.segment,
                underlying: contract.underlying,
                expiry: contract.expiry,
                strike: contract.strike,
                optionType: contract.optionType
              }
            );
          }}
        />
      )}
    </div>
  );
}
