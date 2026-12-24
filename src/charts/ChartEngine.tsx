/**************************************************************************************************
// 
// - File: src\charts\ChartEngine.tsx
// -
// - Purpose:
// - Pure rendering layer for the AJ v2 chart.
// -
// - Responsibility:
// - Render candles, selected overlays, AJ markers, price lines, institutional zones, and dashboard.
// -
// - AJ v2 Flow:
// - ChartWindow → RuntimeEngine → AJHost → hostResult → ChartEngine.
// -
// - ChartEngine receives:
// - candles, indicators, chartId, timeframe, and hostResult.
// -
// - ChartEngine uses:
// - OverlayManager for EMA/VWAP calculations and InstitutionalZonePrimitive for zone rendering.
// -
// - AJ Institutional rendering occurs only when:
// - indicators.ajindicator === true.
// -
// - ChartEngine DOES NOT:
// - Execute AJHost, RuntimeEngine, AJIndicator, trading logic, state machine, or business decisions.
// -
// - Final Rule:
// - AJ Engines decide → RuntimeEngine processes → AJHost adapts → ChartWindow orchestrates → ChartEngine renders.
// /**************************************************************************************************
// 
// - AJ v2 ARCHITECTURE:
// -
// - ChartWindow
// -      │
// -      ├── Candle Lifecycle
// -      ├── RuntimeContext
// -      │
// -      ▼
// - RuntimeEngine
// -      │
// -      ▼
// - RuntimeResult
// -      │
// -      ▼
// - AJHost
// -      │
// -      ▼
// - AJIndicator
// -      │
// -      ▼
// - AJDecisionEngine
// -      │
// -      ├── Context
// -      ├── Market State
// -      ├── Order Flow
// -      ├── Market Structure
// -      ├── Liquidity
// -      ├── Order Block
// -      ├── Trend
// -      ├── Price Action
// -      ├── Momentum
// -      ├── Volatility
// -      ├── Multi-Timeframe
// -      ├── Risk
// -      ├── Confidence
// -      ├── Authority
// -      ├── State Machine
// -      └── Execution
// -      │
// -      ▼
// - AJIndicatorResult
// -      │
// -      ▼
// - AJHost Output
// -      │
// -      ▼
// - ChartEngine
// -      │
// -      ├── Candles
// -      ├── EMA / VWAP
// -      ├── Markers
// -      ├── Entry / SL / TP
// -      ├── Demand / Supply
// -      ├── FVG / Liquidity
// -      └── Institutional Dashboard
// -      │
// -      ▼
// - Lightweight Charts
// -
// - AJ v2 OWNERSHIP:
// - Market Data
// - ChartWindow → Runtime Lifecycle & Orchestration
// - RuntimeEngine → Runtime Processing
// - AJIndicator → Public AJ Facade
// - AJDecisionEngine → Institutional Pipeline
// - AJ Engines → Business Logic
// - AJRuntimeParameters → Runtime Thresholds
// - AJHost → AJ Runtime/Renderer Adapter
// - ChartEngine → Visualization Only
// -
// - FINAL RULE:
// - Engines decide → Runtime processes → AJHost adapts → ChartWindow orchestrates
// - → ChartEngine renders → Lightweight Charts displays.
// 
//**************************************************************************************************/

import {
    useCallback,
    useEffect,
    useMemo,
    useRef,
    useState,
    useSyncExternalStore,
    type PointerEvent as ReactPointerEvent
} from "react";

import {
    createChart,
    CandlestickSeries,
    BarSeries,
    LineSeries,
    AreaSeries,
    BaselineSeries,
    createSeriesMarkers,
    ColorType,
    LineType
} from "lightweight-charts";

import type {
    IChartApi,
    ISeriesApi,

    IPriceLine,
    UTCTimestamp,
    Time,
    LineWidth,
    ISeriesMarkersPluginApi
} from "lightweight-charts";

import type { Candle } from "../types/Candle";
import type { ChartIndicators } from "../types/ChartConfig";
import type { ChartStyle } from "../components/ChartStyleSelector";
import { OverlayManager } from "./OverlayManager";
import { IndicatorSettingsStore } from "../store/IndicatorSettingsStore";
import { TerminalIndicatorSettingsStore } from "../store/TerminalIndicatorSettingsStore";
import { InstitutionalZonePrimitive } from "./primitives/InstitutionalZonePrimitive";
import { TradeLevelRenderer } from "./TradeLevelRenderer";
import { MENTAL_SL_AUTO_EXIT_LIVE, MENTAL_SL_REQUIRED_CLOSES, buildMentalSlView, clearMentalSlState, evaluateMentalSl, loadMentalSlState, logMentalSlEvent, playDangerBell, saveMentalSlState } from "./MentalSlGuard";
import type { MentalSlState, MentalSlView, SlExecutionMode } from "./MentalSlGuard";
import { TradeLevelSegmentsPrimitive } from "../indicators/AJSpotSniper/TradeLevelSegmentsPrimitive";
import { getMarketStateFor } from "../core/MarketCalendar";
import { ActiveChartStore } from "../store/ActiveChartStore";
import { DebugEngine } from "../debug/DebugEngine";
import { AJDashboardAdapter } from "@/dashboard/AJDashboardAdapter";
import { DashboardFormatter } from "@/dashboard/DashboardFormatter";
import { AJLoggingGate } from "@/indicators/AJIndicator/debug/AJLoggingGate";
import { RuntimeParameters } from "@/runtime/config/RuntimeParameters";
import { useTheme } from "@/theme/ThemeContext";
import ChartSettingsPanel from "../components/ChartSettingsPanel";
import { useCatalogIndicators } from "./useCatalogIndicators";
import { AlertStore } from "../store/AlertStore";
import ChartQuickTradePanel, { type ChartPriceOrderRequest } from "../components/ChartQuickTradePanel";
import { TelegramNotifier } from "../services/TelegramNotifier";
import type { HostResult } from "@/indicators/AJIndicator/hosts/AJHost";
import type { AJVisualMarker, AJVisualZone } from "@/indicators/AJIndicator/AJTypes";
import type { SeriesDefinition, SeriesMarker, SeriesOptionsMap, SeriesType } from "lightweight-charts";

type ChartLinePointInput = { time: unknown; value: unknown };
type NormalizedLinePoint = { time: UTCTimestamp; value: number };
type NormalizedCandlePoint = { time: UTCTimestamp; open: number; high: number; low: number; close: number };
type ChartExecutionMarker = AJVisualMarker & { action?: string };
type RenderedChartMarker = SeriesMarker<Time>;
export type ChartHostResult = HostResult & {
    orderBlocks?: AJVisualZone[];
    tradeLevels?: Parameters<TradeLevelSegmentsPrimitive["update"]>[0];
};

type InstitutionalZoneRenderInput = Parameters<InstitutionalZonePrimitive["update"]>[0][number];

function withRequiredZoneIds(
    zones: AJVisualZone[],
    fallbackType: InstitutionalZoneRenderInput["type"]
): InstitutionalZoneRenderInput[] {
    // The primitive requires complete geometry and a zone color. Incomplete
    // visual payloads are omitted; no timestamps, prices, or colors are invented.
    const renderableZones = zones.filter(
        (zone): zone is AJVisualZone & {
            from: number;
            to: number;
            high: number;
            low: number;
            color: string;
        } =>
            typeof zone.from === "number" && Number.isFinite(zone.from) &&
            typeof zone.to === "number" && Number.isFinite(zone.to) &&
            typeof zone.high === "number" && Number.isFinite(zone.high) &&
            typeof zone.low === "number" && Number.isFinite(zone.low) &&
            typeof zone.color === "string" && zone.color.trim().length > 0
    );

    return renderableZones.map((zone, index) => ({
        ...zone,
        from: zone.from as UTCTimestamp,
        to: zone.to as UTCTimestamp,
        high: zone.high,
        low: zone.low,
        color: zone.color,
        id: zone.id ?? `${fallbackType}-${index}`,
        type: (zone.type ?? fallbackType) as InstitutionalZoneRenderInput["type"]
    }));
}

function chartSeriesForStyle(style: ChartStyle) {
    if (style === "bars") return BarSeries;
    if (style === "line" || style === "line-with-markers" || style === "step-line") return LineSeries;
    if (style === "area") return AreaSeries;
    if (style === "baseline") return BaselineSeries;
    return CandlestickSeries;
}

function chartSeriesOptionsBase(
    style: ChartStyle,
    colors: { upColor: string; downColor: string; borderUpColor: string; borderDownColor: string; wickUpColor: string; wickDownColor: string },
    background: string
): Record<string, unknown> {
    if (style === "bars") {
        return { upColor: colors.upColor, downColor: colors.downColor, openVisible: true, thinBars: true };
    }
    if (style === "hollow-candles") {
        return {
            upColor: background,
            downColor: colors.downColor,
            borderUpColor: colors.borderUpColor,
            borderDownColor: colors.borderDownColor,
            wickUpColor: colors.wickUpColor,
            wickDownColor: colors.wickDownColor
        };
    }
    if (style === "line" || style === "line-with-markers" || style === "step-line") {
        return {
            color: colors.upColor,
            lineWidth: 2,
            pointMarkersVisible: style === "line-with-markers",
            lineType: style === "step-line" ? LineType.WithSteps : LineType.Simple
        };
    }
    if (style === "area") {
        return {
            lineColor: colors.upColor,
            topColor: `${colors.upColor}55`,
            bottomColor: `${colors.upColor}05`,
            lineWidth: 2
        };
    }
    if (style === "baseline") {
        return {
            baseValue: { type: "price", price: 0 },
            topFillColor1: `${colors.upColor}55`,
            topFillColor2: `${colors.upColor}08`,
            topLineColor: colors.upColor,
            bottomFillColor1: `${colors.downColor}08`,
            bottomFillColor2: `${colors.downColor}55`,
            bottomLineColor: colors.downColor,
            lineWidth: 2
        };
    }
    return {
        upColor: colors.upColor,
        downColor: colors.downColor,
        borderUpColor: colors.borderUpColor,
        borderDownColor: colors.borderDownColor,
        wickUpColor: colors.wickUpColor,
        wickDownColor: colors.wickDownColor
    };
}

// Option premiums (and the spot index) are never negative - clamp the chart's own
// computed autoscale range so the Y-axis never dips below 0, without touching the
// upper bound (that stays exactly what lightweight-charts would have picked anyway).
function noNegativeAutoscale(
    original: () => { priceRange: { minValue: number; maxValue: number } } | null
): { priceRange: { minValue: number; maxValue: number } } | null {
    const res = original();
    if (!res || !res.priceRange) return res;
    if (res.priceRange.minValue >= 0) return res;
    return { ...res, priceRange: { ...res.priceRange, minValue: 0 } };
}

function chartSeriesOptions(
    style: ChartStyle,
    colors: { upColor: string; downColor: string; borderUpColor: string; borderDownColor: string; wickUpColor: string; wickDownColor: string },
    background: string
): Record<string, unknown> {
    return {
        ...chartSeriesOptionsBase(style, colors, background),
        autoscaleInfoProvider: noNegativeAutoscale
    };
}

//========================================================
const CHART_THEME_COLORS: Record<"dark" | "light", {
    background: string;
    text: string;
    grid: string;
    border: string;
}> = {
    dark: {
        background: "#0b0b0b",
        text: "#bdbdbd",
        grid: "#202020",
        border: "#2b2b2b"
    },
    light: {
        background: "#ffffff",
        text: "#4f5963",
        grid: "#e4e8ec",
        border: "#c7cdd4"
    }
};

//======================================================
// CHART LINE-DATA NORMALIZER
//
// All LineSeries data must be:
// - valid
// - unique by timestamp
// - ascending by timestamp
//
// Candle data has its own normalizer below. Overlay
// series must also be normalized because they are built
// from the raw candle array.
//======================================================

function normalizeLineData(
    points: readonly ChartLinePointInput[]
): NormalizedLinePoint[] {

    const toEpochSeconds = (
        raw: unknown
    ): number | null => {

        if (raw == null) {
            return null;
        }

        const num =
            typeof raw === "number"
                ? raw
                : Number(raw);

        if (Number.isFinite(num)) {
            return num > 1e12
                ? Math.floor(num / 1000)
                : Math.floor(num);
        }

        if (typeof raw === "string") {

            const parsed =
                Date.parse(raw);

            if (Number.isFinite(parsed)) {
                return Math.floor(
                    parsed / 1000
                );
            }

        }

        return null;

    };

    const normalized =
        points
            .map((point) => {

                const time =
                    toEpochSeconds(
                        point?.time
                    );

                const value =
                    Number(point?.value);

                if (
                    time == null ||
                    !Number.isFinite(value)
                ) {
                    return null;
                }

                return [
                    time,
                    {
                        time:
                            time as UTCTimestamp,
                        value
                    }
                ] as const;

            })
            .filter(
                (
                    entry
                ): entry is readonly [
                    number,
                    NormalizedLinePoint
                ] =>
                    entry !== null
            );

    return Array.from(
        new Map(normalized)
            .values()
    ).sort(
        (a, b) =>
            Number(a.time) -
            Number(b.time)
    );

}

//======================================================
// ZONE TOOLTIP TEXT
//
// Plain-English explanation shown on hover only - never
// drawn on the canvas, so it never clutters the chart.
//======================================================

function getZoneTooltip(zone: AJVisualZone): string {

    const label =
        (zone.label ?? "").toLowerCase();

    const isBear =
        label.includes("bear");

    switch (zone.type) {

        case "fvg":
            return isBear
                ? "Bearish Fair Value Gap - price left an imbalance here. It may pull back up to fill this gap before continuing lower."
                : "Bullish Fair Value Gap - price left an imbalance here. It may pull back down to fill this gap before continuing higher.";

        case "orderBlock":
            return isBear
                ? "Resistance Order Block (Bearish OB) - Supply zone. The last up-candle before a strong down-move; sellers likely entered here, and price may react lower on a retest."
                : "Support Order Block (Bullish OB) - Demand zone. The last down-candle before a strong up-move; buyers likely entered here, and price may react higher on a retest.";

        case "liquidity":
            return "Liquidity zone - stop-losses are likely clustered here. Expect a sharp wick to sweep this level before the real move starts.";

        case "demand":
            return "Demand zone - buyers stepped in here before. Watch for a bounce if price returns to this area.";

        case "supply":
            return "Supply zone - sellers stepped in here before. Watch for a rejection if price returns to this area.";

        case "target":
            return "Target zone - the projected take-profit area for the current trade plan.";

        case "neutral":
            return "Neutral zone - recent trading range with no clear directional edge.";

        default:
            return zone.label ?? "Institutional zone";

    }

}

//======================================================
// Renderer Input
//======================================================

export interface ChartEngineProps {

    chartId:string;
    chartStyle: ChartStyle;
    administrativeTerminal?: boolean;
    themeOverride?: "dark" | "light";
    candles:Candle[];
    symbol:string;
    timeframe:string;
    indicators:ChartIndicators;
    hostResult: ChartHostResult | null;

    // canonical market identity (set by ChartWindow) used by the session gate
    marketSymbol?: string;
    marketExchange?: string;

    candleColors?: {
        upColor: string;
        downColor: string;
        borderUpColor: string;
        borderDownColor: string;
        wickUpColor: string;
        wickDownColor: string;
    };

    onCandleColorsChange?: (colors: {
        upColor: string;
        downColor: string;
        borderUpColor: string;
        borderDownColor: string;
        wickUpColor: string;
        wickDownColor: string;
    }) => void;

    backgroundColor?: string;
    onBackgroundColorChange?: (color: string) => void;
    onBackgroundReset?: () => void;

    chartTimezone?: string;

    onChartTimezoneChange?: (timezone: string) => void;
    institutionalDashboardEnabled?: boolean;
    onInstitutionalDashboardChange?: (enabled: boolean) => void;
    quickTrade?: {
        symbol: string; datasource: string; exchange?: string; underlying?: string; expiry?: string;
        brokerSymbol?: string; instrumentId?: string; lotSize?: number; tickSize?: number; accountKey?: string;
        tradeMode?: "quick" | "paper" | null; product?: string; tradable?: boolean;
        strike?: number; optionType?: string; isOptionChart: boolean; premiumPrice?: number;
        signalPlan?: { direction: string; state: string; entry: number; stopLoss: number; tp1: number; tp2: number; tp3: number; timestamp: number; maxAgeMs: number } | null;
        onPositionChange?: (position: { positionKey: string; netQuantity: number; averagePrice?: number; mode: "quick" | "paper"; lotSize?: number; initialQuantity?: number; hitTargets?: number[]; stopLoss?: number | null; tp1?: number | null; tp2?: number | null; tp3?: number | null; stopLossArmed?: boolean; tp1Armed?: boolean; tp2Armed?: boolean; tp3Armed?: boolean; trailingDistance?: number | null } | null) => void;
    };
}


//======================================================

export default function ChartEngine({

    chartId,
    chartStyle,
    administrativeTerminal = false,
    themeOverride,
    candles,
    timeframe,
    indicators,
    hostResult,
    candleColors,
    onCandleColorsChange,
    backgroundColor,
    onBackgroundColorChange,
    onBackgroundReset,
    chartTimezone,
    onChartTimezoneChange,
    
    institutionalDashboardEnabled = true,
    onInstitutionalDashboardChange,symbol,
    marketSymbol,
    marketExchange,
    quickTrade

}: ChartEngineProps) {

    const indicatorSettings = useSyncExternalStore(
        IndicatorSettingsStore.subscribe,
        IndicatorSettingsStore.getSnapshot,
        IndicatorSettingsStore.getSnapshot
    );
    const terminalIndicatorSettings = useSyncExternalStore(
        listener => TerminalIndicatorSettingsStore.subscribe(chartId, listener),
        () => TerminalIndicatorSettingsStore.getSnapshot(chartId),
        () => TerminalIndicatorSettingsStore.getSnapshot(chartId)
    );
    const activeEmaSettings = administrativeTerminal ? terminalIndicatorSettings.ema : indicatorSettings.ema;
    const activeVwapSettings = administrativeTerminal ? terminalIndicatorSettings.vwap : indicatorSettings.vwap;
    const activeSupertrendSettings = administrativeTerminal ? terminalIndicatorSettings.supertrend : indicatorSettings.supertrend;
    const activeRsiSettings = administrativeTerminal ? terminalIndicatorSettings.rsi : indicatorSettings.rsi;
    const activeAtrPeriod = administrativeTerminal ? terminalIndicatorSettings.atr.period : 14;
    const activeAdxSettings = administrativeTerminal ? terminalIndicatorSettings.adx : indicatorSettings.adx;
	
	//--------------------------------------------------
    // CANDLE COUNTDOWN
    //--------------------------------------------------

    const [countdown, setCountdown] =
        useState("00:00");

    // MARKET SESSION GATE: label replaces the countdown while the market is closed
    const [marketLabel, setMarketLabel] =
        useState<string | null>(null);

    const marketOpenRef =
        useRef(true);

    const { theme } =
        useTheme();

    const [showChartSettings, setShowChartSettings] =
        useState(false);

    // AJ_PER_CHART_BACKGROUND_V1
    // Background state is owned by this ChartWindow/ChartConfig, never page-global.
    const activeChartTheme = themeOverride ?? theme;
    const defaultChartBackground =
        chartId === "aj-algo-home-chart" && activeChartTheme === "dark"
            ? "#071120"
            : activeChartTheme === "dark"
                ? (administrativeTerminal ? "#040426" : "#040428")
                : "#ffffff";
    const resolvedChartBackground =
        typeof backgroundColor === "string" && /^#[0-9a-f]{6}$/i.test(backgroundColor)
            ? backgroundColor.toUpperCase()
            : defaultChartBackground;

    const handleChartBackgroundChange = (nextColor: string) => {
        if (!/^#[0-9a-f]{6}$/i.test(nextColor)) return;
        onBackgroundColorChange?.(nextColor.toUpperCase());
    };
    const resolvedCandleColors = useMemo(
        () => candleColors ?? (
            chartId === "aj-algo-home-chart"
                ? {
                    upColor: "#10b981",
                    downColor: "#fb5366",
                    borderUpColor: "#10b981",
                    borderDownColor: "#fb5366",
                    wickUpColor: "#10b981",
                    wickDownColor: "#fb5366"
                }
                : {
                    upColor: "#26a69a",
                    downColor: "#ef5350",
                    borderUpColor: "#26a69a",
                    borderDownColor: "#ef5350",
                    wickUpColor: "#26a69a",
                    wickDownColor: "#ef5350"
                }
        ),
        [candleColors, chartId]
    );

    const resolvedChartTimezone =
        chartTimezone ?? "Asia/Kolkata";
    //--------------------------------------------------
    // ALERTS (refs only - no re-render on mouse move)
    //--------------------------------------------------

    const alertBtnRef =
        useRef<HTMLButtonElement | null>(null);

    const alertHoverPriceRef =
        useRef<number | null>(null);

    const alertBtnHoveredRef =
        useRef(false);

    const alertHideTimerRef =
        useRef<number | undefined>(undefined);

    const alertLinesRef =
        useRef<Map<string, IPriceLine>>(new Map());

    // AJ_PRICE_AXIS_ORDER_MENU_V1
    const manualPriceLinesRef =
        useRef<IPriceLine[]>([]);

    const [priceActionMenu, setPriceActionMenu] =
        useState<{ price: number; y: number } | null>(null);

    const [priceOrderRequest, setPriceOrderRequest] =
        useState<ChartPriceOrderRequest | null>(null);

    const fmtAlertPrice =
        (p: number) => p >= 100 ? p.toFixed(2) : p.toFixed(4);

    const priceActionButtonStyle = {
        width: "100%",
        padding: "6px 8px",
        border: "1px solid var(--border-primary)",
        borderRadius: 4,
        background: "var(--bg-panel-secondary)",
        color: "var(--text-primary)",
        textAlign: "left" as const,
        fontSize: 11,
        fontWeight: 650,
        cursor: "pointer"
    };

    const [alertCount, setAlertCount] =
        useState(0);

    const [hoverTooltip, setHoverTooltip] =
        useState<{ x: number; y: number; text: string } | null>(null);

    const zonesForHoverRef =
        useRef<AJVisualZone[]>([]);

    //--------------------------------------------------
    // CHART
    //--------------------------------------------------

    const chartRef =
        useRef<HTMLDivElement>(null);

    const chart =
        useRef<IChartApi | null>(null);

    useEffect(() => {
        const color = resolvedChartBackground;




        if (chartRef.current) {
            chartRef.current.style.backgroundColor = color;
        }

        const activeChart = chart.current;
        if (!activeChart) return;

        activeChart.applyOptions({
            layout: {
                background: {
                    type: ColorType.Solid,
                    color
                }
            }
        });
    }, [resolvedChartBackground]);

    //--------------------------------------------------
    // SERIES
    //--------------------------------------------------

    const candleSeries =
        useRef<ISeriesApi<SeriesType> | null>(null);

    const [executionPosition, setExecutionPosition] = useState<{ positionKey: string; netQuantity: number; averagePrice?: number; mode: "quick" | "paper"; lotSize?: number; initialQuantity?: number; hitTargets?: number[]; stopLoss?: number | null; tp1?: number | null; tp2?: number | null; tp3?: number | null; stopLossArmed?: boolean; tp1Armed?: boolean; tp2Armed?: boolean; tp3Armed?: boolean; trailingDistance?: number | null; tp1Lots?: number; tp2Lots?: number; tp3Lots?: number; targetAllocationMode?: "WEIGHTED" | "CUSTOM" } | null>(null);
    const executionEntryLine = useRef<IPriceLine | null>(null);
    const executionRiskLines = useRef<Map<string, IPriceLine>>(new Map());
    const [executionRiskDrag, setExecutionRiskDrag] = useState<{ key: "stopLoss" | "tp1" | "tp2" | "tp3"; price: number } | null>(null);
    const [executionRiskPending, setExecutionRiskPending] = useState<{ key: "stopLoss" | "tp1" | "tp2" | "tp3"; price: number } | null>(null);
    const [executionRiskError, setExecutionRiskError] = useState("");
    // Per-chart execution preferences. Defaults preserve current execution behaviour.
    const [targetConfirmationEnabled, setTargetConfirmationEnabled] = useState(true);
    const [slExecutionMode, setSlExecutionModeState] = useState<SlExecutionMode>(() => {
        try { return window.localStorage.getItem("aj-sl-execution-mode") === "mental" ? "mental" : "positional"; } catch { return "positional"; }
    });
    const setSlExecutionMode = useCallback((next: SlExecutionMode | ((current: SlExecutionMode) => SlExecutionMode)) => {
        setSlExecutionModeState((current) => {
            const resolved = typeof next === "function" ? next(current) : next;
            try { window.localStorage.setItem("aj-sl-execution-mode", resolved); } catch { /* storage unavailable: mode still applies this session */ }
            return resolved;
        });
    }, []);
    const [, setRiskOverlayPulse] = useState(0);
    const paperLotSize = Math.max(1, Math.trunc(Number(quickTrade?.lotSize) || 1));
    const paperLotCount = Math.max(1, Math.ceil(Math.abs(Number(executionPosition?.netQuantity) || 0) / (quickTrade?.isOptionChart ? paperLotSize : 1)));
    const completedPaperTargets = useMemo(
        () => new Set((executionPosition?.hitTargets ?? []).map(Number)),
        [executionPosition?.hitTargets]
    );
    // AJ_TP_ALLOCATION_MANUAL_PILL_CONTROLS_V1
    const [targetAllocationWeights, setTargetAllocationWeights] = useState(() => {
        try {
            const saved = JSON.parse(window.localStorage.getItem("aj-paper-tp-allocation-weights") || "null");
            return {
                tp1: Number.isInteger(saved?.tp1) && saved.tp1 >= 1 ? saved.tp1 : 2,
                tp2: Number.isInteger(saved?.tp2) && saved.tp2 >= 1 ? saved.tp2 : 1,
                tp3: Number.isInteger(saved?.tp3) && saved.tp3 >= 1 ? saved.tp3 : 1,
            };
        } catch {
            return { tp1: 2, tp2: 1, tp3: 1 };
        }
    });
    useEffect(() => {
        const apply = (event: Event) => {
            const detail = (event as CustomEvent).detail;
            if (!detail || [detail.tp1, detail.tp2, detail.tp3].some((value) => !Number.isInteger(value) || value < 1)) return;
            setTargetAllocationWeights({ tp1: detail.tp1, tp2: detail.tp2, tp3: detail.tp3 });
        };
        window.addEventListener("aj:tp-allocation-preferences-updated", apply);
        return () => window.removeEventListener("aj:tp-allocation-preferences-updated", apply);
    }, []);
    const defaultPaperAllocation = useCallback((total: number) => {
        const active = [1, 2, 3].filter((target) => !completedPaperTargets.has(target));
        const eligible = active.slice(0, Math.max(0, Math.min(active.length, total)));
        const values = [0, 0, 0];
        if (!eligible.length) return { tp1: 0, tp2: 0, tp3: 0 };
        const weightValues = [targetAllocationWeights.tp1, targetAllocationWeights.tp2, targetAllocationWeights.tp3];
        const weightTotal = eligible.reduce((sum, target) => sum + weightValues[target - 1], 0);
        const exact = eligible.map((target) => (total * weightValues[target - 1]) / weightTotal);
        const floors = exact.map(Math.floor);
        eligible.forEach((target, index) => { values[target - 1] = floors[index]; });
        let remaining = total - floors.reduce((sum, value) => sum + value, 0);
        const order = eligible.map((target, index) => ({ target, remainder: exact[index] - floors[index] }))
            .sort((a, b) => b.remainder - a.remainder || a.target - b.target);
        for (let index = 0; remaining > 0; index++, remaining--) values[order[index % order.length].target - 1] += 1;
        for (const target of eligible) {
            if (values[target - 1] >= 1) continue;
            const donor = eligible.slice().sort((a, b) => values[b - 1] - values[a - 1] || b - a).find((candidate) => values[candidate - 1] > 1);
            if (donor !== undefined) { values[donor - 1] -= 1; values[target - 1] += 1; }
        }
        return { tp1: values[0], tp2: values[1], tp3: values[2] };
    }, [completedPaperTargets, targetAllocationWeights.tp1, targetAllocationWeights.tp2, targetAllocationWeights.tp3]);
    const fallbackTargetAllocation = defaultPaperAllocation(paperLotCount);
    const [targetLotAllocation, setTargetLotAllocation] = useState(fallbackTargetAllocation);
    useEffect(() => {
        const fallback = defaultPaperAllocation(paperLotCount);
        const persisted = {
            tp1: Number.isInteger(executionPosition?.tp1Lots) ? Number(executionPosition?.tp1Lots) : fallback.tp1,
            tp2: Number.isInteger(executionPosition?.tp2Lots) ? Number(executionPosition?.tp2Lots) : fallback.tp2,
            tp3: Number.isInteger(executionPosition?.tp3Lots) ? Number(executionPosition?.tp3Lots) : fallback.tp3,
        };
        const completed = completedPaperTargets;
        const sum = persisted.tp1 + persisted.tp2 + persisted.tp3;
        const nextAllocation =
            [1,2,3].some((target) => completed.has(target) && persisted[`tp${target}` as "tp1"|"tp2"|"tp3"] !== 0) || sum !== paperLotCount
                ? fallback : persisted;
        const resetTimer = window.setTimeout(() => setTargetLotAllocation(nextAllocation), 0);
        return () => window.clearTimeout(resetTimer);
    }, [executionPosition?.positionKey, executionPosition?.initialQuantity, executionPosition?.netQuantity, executionPosition?.tp1Lots, executionPosition?.tp2Lots, executionPosition?.tp3Lots, paperLotSize, paperLotCount, completedPaperTargets, defaultPaperAllocation]);


    useEffect(() => {
        const series = candleSeries.current;
        const riskLinesForEffect = executionRiskLines.current;
        if (!series) return;
        if (executionEntryLine.current) {
            try { series.removePriceLine(executionEntryLine.current); } catch { /* chart may be disposing */ }
            executionEntryLine.current = null;
        }
        riskLinesForEffect.forEach((line) => { try { series.removePriceLine(line); } catch { /* chart may be disposing */ } });
        riskLinesForEffect.clear();
        const price = Number(executionPosition?.averagePrice);
        // Paper fills use compact draggable tags below. Drawing another full
        // entry/SL/TP set here duplicates indicator levels and obscures them.
        // Keep the existing reference line for Quick mode, which has no Paper
        // protection controls attached to it.
        if (executionPosition?.mode === "quick" && Number.isFinite(price) && price > 0) {
            const isLong = executionPosition.netQuantity > 0;
            executionEntryLine.current = series.createPriceLine({
                price,
                color: isLong ? "#22c55e" : "#ef4444",
                lineWidth: 2,
                lineStyle: 0,
                axisLabelVisible: true,
                title: `${executionPosition.mode.toUpperCase()} ${isLong ? "BUY" : "SELL"} ENTRY`,
            });
        }
        // Paper SL/TP are editable through their price tags, not duplicate
        // chart-wide price lines. This leaves indicator target levels visible.
        return () => {
            if (executionEntryLine.current) {
                try { candleSeries.current?.removePriceLine(executionEntryLine.current); } catch { /* chart may be disposing */ }
                executionEntryLine.current = null;
            }
            riskLinesForEffect.forEach((line) => { try { candleSeries.current?.removePriceLine(line); } catch { /* chart may be disposing */ } });
            riskLinesForEffect.clear();
        };
    }, [executionPosition, candles.length, symbol]);

    useEffect(() => {
        if (executionPosition?.mode !== "paper" || !executionPosition?.positionKey) return;
        const timer = window.setInterval(() => setRiskOverlayPulse((value) => value + 1), 250);
        return () => window.clearInterval(timer);
    }, [executionPosition?.positionKey, executionPosition?.mode]);

    const startExecutionRiskDrag = (event: ReactPointerEvent<HTMLButtonElement>, key: "stopLoss" | "tp1" | "tp2" | "tp3") => {
        if (!quickTrade || executionPosition?.mode !== "paper" || !executionPosition.positionKey || !chartRef.current || !candleSeries.current) return;
        event.preventDefault();
        event.stopPropagation();
        setExecutionRiskPending(null);
        const dragElement = event.currentTarget;
        const pointerId = event.pointerId;
        try { dragElement.setPointerCapture(pointerId); } catch { /* browser may already own capture */ }
        let finished = false;
        const updateFromPointer = (pointer: PointerEvent) => {
            const bounds = chartRef.current?.getBoundingClientRect();
            if (!bounds) return;
            const next = Number(candleSeries.current?.coordinateToPrice(pointer.clientY - bounds.top));
            if (Number.isFinite(next) && next > 0) setExecutionRiskDrag({ key, price: next });
        };
        const cleanup = () => {
            window.removeEventListener("pointermove", onMove);
            window.removeEventListener("pointerup", onUp);
            window.removeEventListener("pointercancel", onCancel);
            try { if (dragElement.hasPointerCapture(pointerId)) dragElement.releasePointerCapture(pointerId); } catch { /* capture may already be released */ }
        };
        const onMove = (pointer: PointerEvent) => {
            if (!finished) updateFromPointer(pointer);
        };
        const onCancel = () => {
            if (finished) return;
            finished = true;
            cleanup();
            setExecutionRiskDrag(null);
        };
        const onUp = (pointer: PointerEvent) => {
            if (finished) return;
            finished = true;
            updateFromPointer(pointer);
            cleanup();
            const bounds = chartRef.current?.getBoundingClientRect();
            const finalPrice = bounds ? Number(candleSeries.current?.coordinateToPrice(pointer.clientY - bounds.top)) : NaN;
            setExecutionRiskDrag(null);
            if (!Number.isFinite(finalPrice) || finalPrice <= 0) return;
            const tick = Number(quickTrade.tickSize) > 0 ? Number(quickTrade.tickSize) : 0.05;
            const snappedPrice = Math.round(finalPrice / tick) * tick;
            if (!targetConfirmationEnabled) {
                const armedField = `${key}Armed`;
                void savePaperRisk({ [key]: snappedPrice, [armedField]: true });
            } else {
                setExecutionRiskPending({ key, price: snappedPrice });
            }
        };
        window.addEventListener("pointermove", onMove);
        window.addEventListener("pointerup", onUp);
        window.addEventListener("pointercancel", onCancel, { once: true });
        updateFromPointer(event.nativeEvent);
    };

    const savePaperRisk = useCallback(async (risk: Record<string, number | boolean | null | { tp1: number; tp2: number; tp3: number }>) => {
        if (!quickTrade || executionPosition?.mode !== "paper" || !executionPosition?.positionKey) return false;
        try {
            const response = await fetch(`/api/execution/paper/positions/${encodeURIComponent(executionPosition.positionKey)}/risk`, {
                method: "PATCH", credentials: "include", headers: { "Content-Type": "application/json", Accept: "application/json" },
                    body: JSON.stringify({ broker: quickTrade.datasource.toLowerCase(), accountKey: quickTrade.accountKey || "primary", risk: { ...risk, lotSize: paperLotSize } }),
            });
            const payload = await response.json().catch(() => null);
            if (!response.ok || payload?.success !== true) throw new Error(payload?.message || "Paper protection could not be updated.");
            setExecutionPosition((current) => current ? { ...current, ...(payload?.position ?? {}), ...risk } : current);
            setExecutionRiskError("");
            window.dispatchEvent(new CustomEvent("aj:execution-order-updated", { detail: { broker: quickTrade.datasource.toLowerCase(), mode: "paper" } }));
            return true;
        } catch (cause) {
            setExecutionRiskError(cause instanceof Error ? cause.message : "Paper protection could not be updated.");
            return false;
        }
    }, [quickTrade, executionPosition?.mode, executionPosition?.positionKey, paperLotSize]);

    const confirmPaperRisk = async () => {
        if (!executionRiskPending || !executionPosition) return;
        const { key, price } = executionRiskPending;
        const armedField = `${key}Armed`;
        const ok = await savePaperRisk({ [key]: price, [armedField]: true });
        if (ok) setExecutionRiskPending(null);
    };

    const resetPaperRisk = async (key: "stopLoss" | "tp1" | "tp2" | "tp3") => {
        const entry = Number(executionPosition?.averagePrice);
        if (!Number.isFinite(entry) || entry <= 0) return;
        const armedField = `${key}Armed`;
        const ok = await savePaperRisk({ [key]: entry, [armedField]: false });
        if (ok) setExecutionRiskPending(null);
    };

// AJ_CHART_RISK_DRAG_TRAILING_V1
// AJ_PAPER_TP_ALLOCATION_TRAILING_FIX_V1
    // AJ_INDICATOR_TRAILING_SL_PAPER_V3
    // AJ_INDICATOR_TRAILING_SL_TOGGLE_ALWAYS_V1
    const [indicatorTrailingEnabled, setIndicatorTrailingEnabled] = useState(false);
    const lastIndicatorTrailKey = useRef("");
    const setPaperTrailing = (enabled: boolean) => {
        // The setting is always user-controllable, even without an active position.
        setIndicatorTrailingEnabled(enabled);
        setExecutionRiskError("");
        if (!enabled) {
            lastIndicatorTrailKey.current = "";
            if (executionPosition?.mode === "paper") {
                void savePaperRisk({ trailingDistance: null });
            }
            return;
        }
        // If a Paper position exists, disable the legacy distance-based trail.
        // The indicator-driven effect will wait until an SL is armed.
        if (executionPosition?.mode === "paper") {
            void savePaperRisk({ trailingDistance: null });
        }
    };

    useEffect(() => {
        if (!indicatorTrailingEnabled || executionPosition?.mode !== "paper" || !executionPosition?.positionKey) return;
        if (executionPosition.stopLossArmed !== true) return;
        const suggested = Number(hostResult?.runtimePanel?.trailingStop);
        const currentStop = Number(executionPosition.stopLoss);
        const quantity = Number(executionPosition.netQuantity);
        if (![suggested, currentStop, quantity].every(Number.isFinite) ||
            suggested <= 0 || currentStop <= 0 || quantity === 0) return;

        const isLong = quantity > 0;
        const improves = isLong ? suggested > currentStop : suggested < currentStop;
        if (!improves) return;

        const positionKey = String(executionPosition.positionKey);
        const applyKey = `${positionKey}:${suggested}`;
        if (lastIndicatorTrailKey.current === applyKey) return;
        lastIndicatorTrailKey.current = applyKey;

        void savePaperRisk({
            stopLoss: suggested,
            stopLossArmed: true,
            trailingDistance: null
        }).then((ok) => {
            if (!ok && lastIndicatorTrailKey.current === applyKey) lastIndicatorTrailKey.current = "";
        });
    }, [
        indicatorTrailingEnabled,
        savePaperRisk,
        executionPosition?.positionKey,
        executionPosition?.mode,
        executionPosition?.netQuantity,
        executionPosition?.stopLoss,
        executionPosition?.stopLossArmed,
        hostResult?.runtimePanel?.trailingStop
    ]);
    const saveTargetLotAllocation = () => {
        if (!executionPosition || executionPosition.mode !== "paper") return;
        const values = [targetLotAllocation.tp1, targetLotAllocation.tp2, targetLotAllocation.tp3];
        const completed = completedPaperTargets;
        if (values.some((value) => !Number.isInteger(value) || value < 0) || values.reduce((a,b) => a+b,0) !== paperLotCount ||
            [1,2,3].some((target) => completed.has(target) && values[target - 1] !== 0)) {
            setExecutionRiskError(`Allocate exactly ${paperLotCount} remaining lot(s) to uncompleted targets only.`);
            return;
        }
        void savePaperRisk({ tp1Lots: values[0], tp2Lots: values[1], tp3Lots: values[2] });
    };
    // AJ_TP_ALLOCATION_WEIGHTED_REFRESH_V2
    const weightedAllocationAppliedRef = useRef<string>("");
    useEffect(() => {
        if (executionPosition?.mode !== "paper" || !executionPosition?.positionKey) return;
        // Existing integer tp*Lots values may be stale legacy defaults. Apply the
        // saved ratio once for this position unless the user explicitly customized it.
        if (executionPosition.targetAllocationMode === "CUSTOM") return;
        const signature = `${executionPosition.positionKey}|${targetAllocationWeights.tp1}:${targetAllocationWeights.tp2}:${targetAllocationWeights.tp3}`;
        if (weightedAllocationAppliedRef.current === signature) return;
        let cancelled = false;
        void savePaperRisk({ tpAllocationWeights: {
            tp1: targetAllocationWeights.tp1,
            tp2: targetAllocationWeights.tp2,
            tp3: targetAllocationWeights.tp3
        } }).then((ok) => {
            if (ok && !cancelled) weightedAllocationAppliedRef.current = signature;
        });
        return () => { cancelled = true; };
    }, [savePaperRisk, executionPosition?.positionKey, executionPosition?.mode, executionPosition?.targetAllocationMode, targetAllocationWeights.tp1, targetAllocationWeights.tp2, targetAllocationWeights.tp3]);

    // AJ_MENTAL_SL_GUARD_V1
    // Mental SL: the indicator SL is watched on CLOSED candles (wicks ignored).
    // 1st close beyond = danger bell + banner, 2nd consecutive close beyond = forced exit.
    // Auto-exit is Paper-only unless MENTAL_SL_AUTO_EXIT_LIVE is set to true in MentalSlGuard.ts.
    const mentalSlStateRef = useRef<MentalSlState | null>(null);
    const mentalSlExitStarted = useRef("");
    const mentalSlLineRef = useRef<IPriceLine | null>(null);
    const [mentalSlView, setMentalSlView] = useState<MentalSlView | null>(null);

	// Display the Mental SL view only while a position is active,
	// but preserve the exited/failed alert until the user dismisses it.
	const mentalSlPositionActive =
		slExecutionMode === "mental" &&
		!!executionPosition?.positionKey &&
		Number.isFinite(Number(executionPosition?.netQuantity)) &&
		Number(executionPosition?.netQuantity) !== 0;
	
	const mentalSlDisplayView =
		mentalSlPositionActive ||
		(slExecutionMode === "mental" &&
			(mentalSlView?.phase === "exited" || mentalSlView?.phase === "exit_failed"))
			? mentalSlView
			: null;

    const mentalSlExit = useCallback(async (): Promise<boolean> => {
        if (!quickTrade || !executionPosition?.positionKey) return false;
        const broker = quickTrade.datasource.toLowerCase();
        try {
            const response = await fetch(`/api/execution/positions/${encodeURIComponent(String(executionPosition.positionKey))}/exit`, {
                method: "POST", credentials: "include", cache: "no-store",
                headers: { Accept: "application/json", "Content-Type": "application/json" },
                body: JSON.stringify({ broker, accountKey: quickTrade.accountKey || "primary", mode: executionPosition.mode, confirmExit: true }),
            });
            const payload = await response.json().catch(() => null);
            if (!response.ok || payload?.success !== true) throw new Error(payload?.message || "Mental SL exit was not submitted.");
            window.dispatchEvent(new CustomEvent("aj:execution-order-updated", { detail: { broker, mode: executionPosition.mode } }));
            return true;
        } catch (cause) {
            setExecutionRiskError(cause instanceof Error ? cause.message : "Mental SL exit failed.");
            return false;
        }
    }, [quickTrade, executionPosition?.positionKey, executionPosition?.mode]);

    const runMentalSlExit = useCallback(async () => {
        const current = mentalSlStateRef.current;
        if (!current) return;
        mentalSlExitStarted.current = current.positionKey;
        const ok = await mentalSlExit();
        const next: MentalSlState = { ...current, phase: ok ? "exited" : "exit_failed" };
        mentalSlStateRef.current = next;
        saveMentalSlState(next);
        logMentalSlEvent({ t: Date.now(), positionKey: next.positionKey, symbol, mode: String(executionPosition?.mode ?? ""), event: ok ? "exit_ok" : "exit_failed", level: next.level, close: 0 });
        if (!ok) { mentalSlExitStarted.current = ""; playDangerBell("exit"); }
        setMentalSlView(buildMentalSlView(next, MENTAL_SL_REQUIRED_CLOSES));
    }, [mentalSlExit, symbol, executionPosition?.mode]);

    useEffect(() => {
        const position = executionPosition;
        const quantity = Number(position?.netQuantity);
        // An armed SL pill is a normal SL order: the Mental guard stands down for that trade.
        const active = slExecutionMode === "mental" && !!position?.positionKey && Number.isFinite(quantity) && quantity !== 0 && position?.stopLossArmed !== true;
		if (!active || !position) {
			if (mentalSlStateRef.current) clearMentalSlState(mentalSlStateRef.current.positionKey);
			mentalSlStateRef.current = null;
			mentalSlExitStarted.current = "";
			return;
		}

        const positionKey = String(position.positionKey);
        const previous = mentalSlStateRef.current && mentalSlStateRef.current.positionKey === positionKey
            ? mentalSlStateRef.current
            : loadMentalSlState(positionKey);
        const autoExit = position.mode === "paper" || MENTAL_SL_AUTO_EXIT_LIVE;
        const result = evaluateMentalSl({
            state: previous,
            positionKey,
            netQuantity: quantity,
            averagePrice: Number(position.averagePrice),
            indicatorStop: Number(hostResult?.runtimePanel?.stopLoss),
            trailingStop: indicatorTrailingEnabled ? Number(hostResult?.runtimePanel?.trailingStop) : Number.NaN,
            candles: candles as unknown as ReadonlyArray<{ time: unknown; close: unknown }>,
            requiredCloses: MENTAL_SL_REQUIRED_CLOSES,
            autoExit,
        });

        mentalSlStateRef.current = result.state;
        if (result.state && (result.events.length > 0 || !previous
            || previous.lastEvaluatedTime !== result.state.lastEvaluatedTime || previous.level !== result.state.level)) {
            saveMentalSlState(result.state);
        }
        for (const event of result.events) {
            logMentalSlEvent({ t: Date.now(), positionKey, symbol, mode: String(position.mode), event, level: result.state?.level ?? 0, close: Number.isFinite(result.eventClose) ? result.eventClose : 0 });
        }
        if (result.events.includes("exit")) playDangerBell("exit");
        else if (result.events.includes("warning")) playDangerBell("warning");

        const nextView = buildMentalSlView(result.state, MENTAL_SL_REQUIRED_CLOSES);
        setMentalSlView((current) => (current && current.phase === nextView.phase && current.level === nextView.level
            && current.closesBeyond === nextView.closesBeyond && current.text === nextView.text ? current : nextView));

        if (result.events.includes("exit") && autoExit && mentalSlExitStarted.current !== positionKey) void runMentalSlExit();
    }, [
		slExecutionMode,
		executionPosition,
		candles,
		symbol,
		hostResult?.runtimePanel?.stopLoss,
		hostResult?.runtimePanel?.trailingStop,
		indicatorTrailingEnabled,
        executionPosition?.stopLossArmed,
        runMentalSlExit
	]);

	// Dashed amber "MENTAL SL" line on the chart at the watched level.
	useEffect(() => {
		const series = candleSeries.current;
	
		if (mentalSlLineRef.current && series) {
			try {
				series.removePriceLine(mentalSlLineRef.current);
			} catch {
				// Chart was rebuilt.
			}
		}
	
		mentalSlLineRef.current = null;
	
		if (
			!series ||
			!mentalSlDisplayView ||
			mentalSlDisplayView.phase === "waiting" ||
			mentalSlDisplayView.phase === "exited" ||
			!(mentalSlDisplayView.level > 0)
		) {
			return;
		}
	
		mentalSlLineRef.current = series.createPriceLine({
			price: mentalSlDisplayView.level,
			color: "#f59e0b",
			lineWidth: 2,
			lineStyle: 2,
			axisLabelVisible: true,
			title: "MENTAL SL",
		});
	}, [mentalSlDisplayView, candles.length]);

    const adjustPaperTargetAllocation = async (key: "tp1" | "tp2" | "tp3", direction: -1 | 1) => {
        if (!executionPosition || executionPosition.mode !== "paper" || completedPaperTargets.has(Number(key.slice(2)))) return;
        const next = { ...targetLotAllocation };
        const index = Number(key.slice(2)) - 1;
        if (direction > 0) {
            const donors = [0, 1, 2].filter((candidate) => candidate !== index && !completedPaperTargets.has(candidate + 1))
                .sort((a, b) => next[b === 0 ? "tp1" : b === 1 ? "tp2" : "tp3"] - next[a === 0 ? "tp1" : a === 1 ? "tp2" : "tp3"] || b - a);
            const donor = donors.find((candidate) => next[candidate === 0 ? "tp1" : candidate === 1 ? "tp2" : "tp3"] > 1);
            if (donor === undefined) { setExecutionRiskError("No spare lot is available to increase this target."); return; }
            const donorKey = (["tp1", "tp2", "tp3"] as const)[donor];
            next[donorKey] -= 1;
            next[key] += 1;
        } else {
            if (next[key] <= 1) { setExecutionRiskError("Each active target must retain at least one lot."); return; }
            const receiver = ([1, 2, 3].map((target) => target - 1).find((candidate) => candidate !== index && !completedPaperTargets.has(candidate + 1) && candidate > index)
                ?? [0, 1, 2].find((candidate) => candidate !== index && !completedPaperTargets.has(candidate + 1)));
            if (receiver === undefined) return;
            next[key] -= 1;
            next[(["tp1", "tp2", "tp3"] as const)[receiver]] += 1;
        }
        const values = [next.tp1, next.tp2, next.tp3];
        if (values.reduce((sum, value) => sum + value, 0) !== paperLotCount) return;
        const ok = await savePaperRisk({ tp1Lots: values[0], tp2Lots: values[1], tp3Lots: values[2] });
        if (ok) setTargetLotAllocation(next);
    };

    const paperRiskHandles = executionPosition?.mode === "paper" ? ([
        { key: "stopLoss" as const, price: executionRiskDrag?.key === "stopLoss" ? executionRiskDrag.price : (Number(executionPosition.stopLoss) > 0 ? executionPosition.stopLoss : executionPosition.averagePrice), title: Number(executionPosition.trailingDistance) > 0 ? "TRAILING SL" : "STOP LOSS", color: "#fb3152" },
        { key: "tp1" as const, price: executionRiskDrag?.key === "tp1" ? executionRiskDrag.price : (Number(executionPosition.tp1) > 0 ? executionPosition.tp1 : executionPosition.averagePrice), title: paperLotCount <= 1 ? "TAKE PROFIT" : "TARGET 1", color: "#22c55e" },
        { key: "tp2" as const, price: executionRiskDrag?.key === "tp2" ? executionRiskDrag.price : (Number(executionPosition.tp2) > 0 ? executionPosition.tp2 : executionPosition.averagePrice), title: "TARGET 2", color: "#16a34a" },
        { key: "tp3" as const, price: executionRiskDrag?.key === "tp3" ? executionRiskDrag.price : (Number(executionPosition.tp3) > 0 ? executionPosition.tp3 : executionPosition.averagePrice), title: "TARGET 3", color: "#15803d" },
    ].map((level, index) => ({ ...level, lane: index, y: Number(candleSeries.current?.priceToCoordinate(Number(level.price))) }))
      .filter((level) => {
          if (level.key.startsWith("tp") && completedPaperTargets.has(Number(level.key.slice(2)))) return false;
          if (completedPaperTargets.size === 0 && level.key === "tp2" && paperLotCount < 2) return false;
          if (completedPaperTargets.size === 0 && level.key === "tp3" && paperLotCount < 3) return false;
          if (level.key.startsWith("tp") && Number(targetLotAllocation[level.key as "tp1" | "tp2" | "tp3"] ?? 0) <= 0) return false;
          return Number.isFinite(level.price) && Number(level.price) > 0 && Number.isFinite(level.y) && level.y >= 0 && level.y <= (chartRef.current?.clientHeight ?? 0);
      })) : [];
    const paperEntryY = executionPosition?.mode === "paper"
        ? Number(candleSeries.current?.priceToCoordinate(Number(executionPosition.averagePrice)))
        : NaN;
    const paperEntry = Number(executionPosition?.averagePrice);
    const paperMark = Number(quickTrade?.premiumPrice);
    const paperQuantity = Math.abs(Number(executionPosition?.netQuantity) || 0);
    const paperIsLong = Number(executionPosition?.netQuantity) >= 0;
    const paperPositionProfitable = paperIsLong
        ? paperMark >= paperEntry
        : paperMark <= paperEntry;
    const paperEntryBorderColor = Number.isFinite(paperMark) && paperMark > 0 && Number.isFinite(paperEntry) && paperEntry > 0
        ? paperPositionProfitable ? "#22c55e" : "#ef4444"
        : "#22c55e";
    const paperCurrentDifference = paperIsLong ? paperMark - paperEntry : paperEntry - paperMark;
    const paperUnrealizedPnl = paperCurrentDifference * paperQuantity;
    const paperEntryTooltip = [
        `${paperIsLong ? "BUY" : "SELL"} ENTRY: ₹${Number.isFinite(paperEntry) ? paperEntry.toFixed(2) : "—"}`,
        `P&L: ${Number.isFinite(paperUnrealizedPnl) ? (paperUnrealizedPnl >= 0 ? "+" : "−") + "₹" + Math.abs(paperUnrealizedPnl).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : "—"}`
    ].join("\n");

    const markerPlugin =
        useRef<ISeriesMarkersPluginApi<Time> | null>(null);

    // AJ_CANDLE_COLOR_LIVE_APPLY_V1
    // Changing a setting updates the existing candlestick series immediately.
    useEffect(() => {
        const series = candleSeries.current;
        if (!series) return;

        series.applyOptions(chartSeriesOptions(chartStyle, resolvedCandleColors, resolvedChartBackground));
    }, [
        resolvedCandleColors,
        chartStyle,
        resolvedChartBackground
    ]);

    const ema9Series = useRef<ISeriesApi<"Line"> | null>(null);
    const ema21Series = useRef<ISeriesApi<"Line"> | null>(null);

    const vwapSeries =
        useRef<ISeriesApi<"Line"> | null>(null);
    const vwapUpperBandSeries = useRef<ISeriesApi<"Line"> | null>(null);
    const vwapLowerBandSeries = useRef<ISeriesApi<"Line"> | null>(null);

    const superTrendSeries = useRef<ISeriesApi<"Line"> | null>(null);

    const rsiSeries =
        useRef<ISeriesApi<"Line"> | null>(null);
    const rsiUpperLine = useRef<IPriceLine | null>(null);
    const rsiLowerLine = useRef<IPriceLine | null>(null);

    const atrSeries =
        useRef<ISeriesApi<"Line"> | null>(null);

    const adxSeries =
        useRef<ISeriesApi<"Line"> | null>(null);
    const adxStrongLine = useRef<IPriceLine | null>(null);
    const adxWeakLine = useRef<IPriceLine | null>(null);

    //--------------------------------------------------
    // PRICE LINE CACHE
    //--------------------------------------------------

    const nativePriceLines =
        useRef<IPriceLine[]>([]);

    //--------------------------------------------------
    // DIFF CACHE
    //--------------------------------------------------

    const previousPriceLines =
        useRef("");

    const previousDemand =
        useRef("");

    const previousSupply =
        useRef("");

    const previousTarget =
        useRef("");

    const previousNeutral =
        useRef("");

    const previousFVG =
        useRef("");

    const previousLiquidity =
        useRef("");

    const previousOrderBlock =
        useRef("");

    //--------------------------------------------------
    // INITIAL VIEW ONLY
    //--------------------------------------------------

    const initialFitDone =
        useRef(false);

    const hasChartDataRef =
        useRef(false);
	
    //--------------------------------------------------
    // INSTITUTIONAL PRIMITIVES
    //--------------------------------------------------

    const demandPrimitive =
        useRef<InstitutionalZonePrimitive | null>(null);

    const supplyPrimitive =
        useRef<InstitutionalZonePrimitive | null>(null);

    const targetPrimitive =
        useRef<InstitutionalZonePrimitive | null>(null);

    const neutralPrimitive =
        useRef<InstitutionalZonePrimitive | null>(null);

    const tradeLevelPrimitive =
        useRef<TradeLevelSegmentsPrimitive | null>(null);

    const fvgPrimitive =
        useRef<InstitutionalZonePrimitive | null>(null);

    const liquidityPrimitive =
        useRef<InstitutionalZonePrimitive | null>(null);

    const orderBlockPrimitive =
        useRef<InstitutionalZonePrimitive | null>(null);
//--------------------------------------------------
    // HOST PAYLOAD
    //--------------------------------------------------
    
    const markers = useMemo(
        () => (hostResult?.markers ?? []) as unknown as ChartExecutionMarker[],
        [hostResult?.markers]
    );
    
    //--------------------------------------------------
    // REMOVE UNUSED VALUES
    //--------------------------------------------------
    
    // stats and signals are intentionally not required by
    // the renderer. Rendering is driven by markers,
    // price lines and runtime panel only.
    
    //--------------------------------------------------
    // TRADE LEVELS
    // ENTRY / SL / TP Renderer
    //--------------------------------------------------

    const priceLines = useMemo(
        () => indicators.ajindicator
            ? TradeLevelRenderer.build({
                entryPrice: hostResult?.runtimePanel?.entryPrice ?? undefined,
                stopLoss: hostResult?.runtimePanel?.stopLoss ?? undefined,
                tp1: hostResult?.runtimePanel?.tp1 ?? undefined,
                tp2: hostResult?.runtimePanel?.tp2 ?? undefined,
                tp3: hostResult?.runtimePanel?.tp3 ?? undefined,
                executionAllowed:
                    hostResult?.runtimePanel?.executionAllowed,
                engineState:
                    hostResult?.runtimePanel?.engineState,

                // TRADE-MGMT forward: hit flags, trailing SL, re-entry
                tp1Hit: hostResult?.runtimePanel?.tp1Hit,
                tp2Hit: hostResult?.runtimePanel?.tp2Hit,
                tp3Hit: hostResult?.runtimePanel?.tp3Hit,
                stopLossHit: hostResult?.runtimePanel?.stopLossHit,
                trailingActive: hostResult?.runtimePanel?.trailingActive,
                trailingStop: hostResult?.runtimePanel?.trailingStop,
                trailingMode: hostResult?.runtimePanel?.trailingMode,
                reEntryPrice: hostResult?.runtimePanel?.reEntryPrice,
                reEntryStopLoss: hostResult?.runtimePanel?.reEntryStopLoss,

                // RR flag forward
                showRRPosition: hostResult?.runtimePanel?.showRRPosition
            }).levels
            : [],
        [indicators.ajindicator, hostResult?.runtimePanel]
    );

    //--------------------------------------------------
    // ZONE DECLUTTER
    //
    // Keep only the single most recent, still-unmitigated
    // zone per category. A zone counts as mitigated once
    // the latest close has traded through its range -
    // at that point it has already done its job and just
    // adds visual noise if left on screen.
    //--------------------------------------------------

    const latestClose =
        candles.length > 0
            ? Number(candles[candles.length - 1].close)
            : null;
    // AJ_ALGOHOME_SUBPANE_LABEL_ALIGN_V6
    // RSI / ADX share the price axis with the main pane. Pad their price labels to the
    // same character count as the main price label so all label boxes have equal width.
    const mainLabelCharsRef = useRef<number>(8);
    mainLabelCharsRef.current =
        latestClose != null && Number.isFinite(latestClose)
            ? Math.abs(latestClose).toFixed(2).length
            : 8;

    const alignSubPaneLabel = (value: number): string => {
        const text = Number(value).toFixed(2);
        return text.padStart(mainLabelCharsRef.current, "\u2007");
    };

    const isMitigated = useCallback((zone: AJVisualZone): boolean => {

        if (
            latestClose == null ||
            !Number.isFinite(latestClose)
        ) {
            return false;
        }

        const high = Number(zone.high);
        const low = Number(zone.low);
        return Number.isFinite(high) && Number.isFinite(low) &&
            latestClose <= high && latestClose >= low;
    }, [latestClose]);

    const latestUnmitigated = useCallback((zones: AJVisualZone[]): AJVisualZone[] => {

        const valid =
            zones.filter(
                (z: AJVisualZone) =>
                    z &&
                    z.low != null &&
                    z.high != null &&
                    !isMitigated(z)
            );

        // AJ FIX: show last 2 zones per type (user prefers less clutter).
        return valid.slice(-2);
    }, [isMitigated]);
	
    //--------------------------------------------------
    // SMC ZONES
    //
    // RV-28
    // showZones was set on RuntimeParameters.forChart(chartId) by
    // AJSettingsBridge.apply(), but ChartEngine never read it — the
    // checkbox was fully wired up to a value nothing consumed. Read
    // it live here so toggling the setting actually shows/hides
    // zones.
    //--------------------------------------------------

    const zonesEnabled =
        (indicators.ajindicator && RuntimeParameters.forChart(chartId).showZones) ||
        !!indicators.ajspotsniper;

    const demandZones = useMemo(
        () => zonesEnabled ? latestUnmitigated(hostResult?.demandZones ?? []) : [],
        [zonesEnabled, hostResult?.demandZones, latestUnmitigated]
    );
    const supplyZones = useMemo(
        () => zonesEnabled ? latestUnmitigated(hostResult?.supplyZones ?? []) : [],
        [zonesEnabled, hostResult?.supplyZones, latestUnmitigated]
    );
    const targetZones = useMemo(
        () => zonesEnabled ? hostResult?.targetZones ?? [] : [],
        [zonesEnabled, hostResult?.targetZones]
    );
    const neutralZones = useMemo(
        () => zonesEnabled ? hostResult?.neutralZones ?? [] : [],
        [zonesEnabled, hostResult?.neutralZones]
    );
    const fvgZones = useMemo(
        () => zonesEnabled ? latestUnmitigated(hostResult?.fvgZones ?? []) : [],
        [zonesEnabled, hostResult?.fvgZones, latestUnmitigated]
    );
    const liquidityZones = useMemo(
        () => zonesEnabled ? latestUnmitigated(hostResult?.liquidityZones ?? []) : [],
        [zonesEnabled, hostResult?.liquidityZones, latestUnmitigated]
    );

	const orderBlockZones = useMemo(
		() => zonesEnabled
			? latestUnmitigated(
				(
					hostResult?.orderBlockZones ??
					hostResult?.orderBlocks ??
					[]
				)
					.filter(
						(z: AJVisualZone) =>
							z &&
							z.low != null &&
							z.high != null
					)
					.map(
						(z: AJVisualZone) => ({
							...z,
							type: "orderBlock"
						})
					)
			)
			: [],
		[zonesEnabled, hostResult?.orderBlockZones, hostResult?.orderBlocks, latestUnmitigated]
	);

    useEffect(() => {

        zonesForHoverRef.current = [
            ...demandZones,
            ...supplyZones,
            ...fvgZones,
            ...liquidityZones,
            ...orderBlockZones
        ];

    }, [
        demandZones,
        supplyZones,
        fvgZones,
        liquidityZones,
        orderBlockZones
    ]);

    // Global dashboard data source: any compatible indicator/strategy may publish runtimePanel.
    const runtimePanel = hostResult?.runtimePanel ?? null;

    const dashboardView =
        runtimePanel
            ? DashboardFormatter.format(runtimePanel)
            : null;

    const isActive =
    
        ActiveChartStore.getActiveChart()
        ===
        chartId;

    //--------------------------------------------------
    // ACTIVE CHART OWNER
    //--------------------------------------------------
    
    const activateChart = () => {
    
        ActiveChartStore.setActiveChart(
            chartId
        );
    
        DebugEngine.setActiveChart(
            chartId
        );
    
        AJDashboardAdapter.setActiveChart(
            chartId
        );
    
        //--------------------------------------------------
        // Immediately refresh debug/dashboard ownership
        //--------------------------------------------------
    
        if (runtimePanel) {
    
            DebugEngine.update(
    
                chartId,
    
                runtimePanel
    
            );
    
        }
    
    };

    //--------------------------------------------------
    // CREATE CHART
    //--------------------------------------------------

    useEffect(() => {

        if (!chartRef.current) {
            return;
        }

        const chartColors =
            CHART_THEME_COLORS[themeOverride ?? theme];

        const isAlgoHomeChart = chartId === "aj-algo-home-chart";
        const chartBg = resolvedChartBackground;
        const chartText = isAlgoHomeChart && (themeOverride ?? theme) === "dark"
            ? "#8393ac"
            : chartColors.text;
        const chartGrid = isAlgoHomeChart && (themeOverride ?? theme) === "dark"
            ? "#243247"
            : chartColors.grid;
        const chartBorder = isAlgoHomeChart && (themeOverride ?? theme) === "dark"
            ? "#243247"
            : chartColors.border;

        chart.current =
            createChart(
                chartRef.current,
                {

                    width:
                        chartRef.current.clientWidth,

                    height:
                        chartRef.current.clientHeight,


                    // AJ_ALGOHOME_PRICE_SCALE_INITIAL_OPTIONS_V2
                    // Restrict the layout change to the embedded AlgoHome chart.
                    ...(chartId === "aj-algo-home-chart"
                        ? {
                            leftPriceScale: {
                                visible: false,
                                minimumWidth: 0,
                                borderVisible: false
                            },
                            rightPriceScale: {
                                minimumWidth: 0 /* AJ_ALGOHOME_AXIS_AUTOWIDTH_V5 */
                            }
                        }
                        : {}),
                    layout: {
                        attributionLogo: false,

                        background: {

                            color: chartBg

                        },

                        textColor: chartText

                    },

                    grid: {

                        vertLines: {

                            color: chartGrid

                        },

                        horzLines: {

                            color: chartGrid

                        }

                    },

                    rightPriceScale: {
                            borderColor: chartBorder,
                            ...(chartId === "aj-algo-home-chart" ? { minimumWidth: 0 /* AJ_ALGOHOME_AXIS_AUTOWIDTH_V5 */ } : {})
                        },

                    timeScale: {
                        borderColor:chartBorder,
                        timeVisible:true,
                        secondsVisible:false,
                        rightOffset:8,
                        fixLeftEdge:false,
                        fixRightEdge:false,
                        lockVisibleTimeRangeOnResize:true,

                        tickMarkFormatter:(time:number)=>{

                            return new Intl.DateTimeFormat(

                                "en-IN",

                                {

                                    timeZone:resolvedChartTimezone,

                                    hour:"2-digit",

                                    minute:"2-digit",

                                    hour12:false

                                }

                            ).format(

                                new Date(time*1000)

                            );

                        }
                    },

                    localization:{

                        locale:"en-IN",

                        timeFormatter:(time:number)=>{

                            return new Intl.DateTimeFormat(

                                "en-IN",

                                {

                                    timeZone:resolvedChartTimezone,

                                    year:"numeric",

                                    month:"2-digit",

                                    day:"2-digit",

                                    hour:"2-digit",

                                    minute:"2-digit",

                                    hour12:false

                                }

                            ).format(

                                new Date(time*1000)

                            );

                        }

                    }

                }

            );
			
        chart.current.subscribeClick(() => {
        
            activateChart();
        
        });
        
        //--------------------------------------------------
        // Crosshair movement must never change
        // active chart ownership.
        //--------------------------------------------------

        // AJ_ALGOHOME_PRICE_SCALE_RUNTIME_ENFORCE_V2
        // Reapply only to this chart and force a pane-layout recalculation.
        if (
            chartId === "aj-algo-home-chart" &&
            chart.current &&
            chartRef.current
        ) {
            chart.current.applyOptions({
                leftPriceScale: {
                    visible: false,
                    minimumWidth: 0,
                    borderVisible: false
                },
                rightPriceScale: {
                    minimumWidth: 0 /* AJ_ALGOHOME_AXIS_AUTOWIDTH_V5 */
                }
            });

            const chartWidth = chartRef.current.clientWidth;
            const chartHeight = chartRef.current.clientHeight;
            if (chartWidth > 0 && chartHeight > 0) {
                chart.current.resize(chartWidth, chartHeight);
            }
        }
chart.current.subscribeCrosshairMove((param) => {

            if (
                !param.point ||
                !candleSeries.current ||
                !chart.current
            ) {
                setHoverTooltip(null);
                return;
            }

            const price =
                candleSeries.current.coordinateToPrice(
                    param.point.y
                );

            const time =
                param.time;

            if (
                price == null ||
                time == null
            ) {
                setHoverTooltip(null);
                return;
            }

            const t =
                Number(time);

            const hovered =
                zonesForHoverRef.current.find(
                    (zone: AJVisualZone) => {

                        const from =
                            Number(zone.from);

                        const to =
                            Number(zone.to);

                        return (
                            t >= Math.min(from, to) &&
                            t <= Math.max(from, to) &&
                            zone.high != null &&
                            zone.low != null &&
                            price <= zone.high &&
                            price >= zone.low
                        );

                    }
                );

            setHoverTooltip(
                hovered
                    ? {
                        x: param.point.x,
                        y: param.point.y,
                        text: getZoneTooltip(hovered)
                    }
                    : null
            );

        });
        
                candleSeries.current = chart.current.addSeries(
                    chartSeriesForStyle(chartStyle) as unknown as SeriesDefinition<SeriesType>,
                    chartSeriesOptions(chartStyle, resolvedCandleColors, resolvedChartBackground) as unknown as SeriesOptionsMap[SeriesType]
                ) as ISeriesApi<SeriesType>;
        
        // Initial fit is deferred until candle data and usable dimensions are available.

        //--------------------------------------------------
        // OVERLAY SERIES
        // Only visual indicators
        //
        // EMA  -> line
        // VWAP -> line
        //
        // AJ Institutional is NOT a line indicator.
        // AJ renders:
        // markers
        // trade levels
        // zones
        // dashboard
        //--------------------------------------------------

        ema9Series.current = chart.current.addSeries(LineSeries, {
            color: "#38bdf8",
            lineWidth: 2
        });

        ema21Series.current = chart.current.addSeries(LineSeries, {
            color: "#c084fc",
            lineWidth: 2
        });


        vwapSeries.current =
            chart.current.addSeries(
                LineSeries,
                {
                    color:"#ffaa00",
                    lineWidth:2
                }
            );

        vwapUpperBandSeries.current = chart.current.addSeries(LineSeries, {
            color: "rgba(255,170,0,0.48)",
            lineWidth: 1,
            lineStyle: 2,
            lastValueVisible: false,
            priceLineVisible: false,
        });
        vwapLowerBandSeries.current = chart.current.addSeries(LineSeries, {
            color: "rgba(255,170,0,0.48)",
            lineWidth: 1,
            lineStyle: 2,
            lastValueVisible: false,
            priceLineVisible: false,
        });


        superTrendSeries.current = chart.current.addSeries(LineSeries, {
            color: "#22c55e",
            lineWidth: 2,
            lastValueVisible: true,
            priceLineVisible: false
        });
        rsiSeries.current = null;


        atrSeries.current =
            null;


        adxSeries.current =
            null;

        //--------------------------------------------------
        // INSTITUTIONAL PRIMITIVES
        //--------------------------------------------------

        demandPrimitive.current =
            new InstitutionalZonePrimitive(
                chart.current,
                candleSeries.current
            );

        supplyPrimitive.current =
            new InstitutionalZonePrimitive(
                chart.current,
                candleSeries.current
            );

        targetPrimitive.current =
            new InstitutionalZonePrimitive(
                chart.current,
                candleSeries.current
            );

        neutralPrimitive.current =
            new InstitutionalZonePrimitive(
                chart.current,
                candleSeries.current
            );

        tradeLevelPrimitive.current =
            new TradeLevelSegmentsPrimitive(
                chart.current,
                candleSeries.current
            );

        fvgPrimitive.current =
            new InstitutionalZonePrimitive(
                chart.current,
                candleSeries.current
            );

        liquidityPrimitive.current =
            new InstitutionalZonePrimitive(
                chart.current,
                candleSeries.current
            );

        orderBlockPrimitive.current =
            new InstitutionalZonePrimitive(
                chart.current,
                candleSeries.current
            );

        //--------------------------------------------------
        // AUTO RESIZE
        //--------------------------------------------------

        const resizeObserver =
            new ResizeObserver(() => {

                if (
                    !chart.current ||
                    !chartRef.current
                ) {
                    return;
                }

                const width = chartRef.current.clientWidth;
                const height = chartRef.current.clientHeight;

                if (width <= 0 || height <= 0) {
                    return;
                }

                chart.current.resize(width, height);

                if (
                    hasChartDataRef.current &&
                    !initialFitDone.current
                ) {
                    chart.current.timeScale().fitContent();
                    initialFitDone.current = true;
                }

            });

        resizeObserver.observe(
            chartRef.current
        );

        //--------------------------------------------------
        // CLEANUP
        //--------------------------------------------------

        return () => {
        
            resizeObserver.disconnect();
             
            //--------------------------------------------------
            // REMOVE PRICE LINES
            //--------------------------------------------------
        
            nativePriceLines.current.forEach(

                line => {

                    candleSeries.current
                        ?.removePriceLine(line);

                }

            );

            nativePriceLines.current = [];

            markerPlugin.current?.detach();
            markerPlugin.current = null;

            //--------------------------------------------------
            // DESTROY INSTITUTIONAL PRIMITIVES
            //--------------------------------------------------

            demandPrimitive.current?.destroy();
            supplyPrimitive.current?.destroy();
            targetPrimitive.current?.destroy();
            neutralPrimitive.current?.destroy();
            tradeLevelPrimitive.current?.destroy();
            fvgPrimitive.current?.destroy();
            liquidityPrimitive.current?.destroy();
            orderBlockPrimitive.current?.destroy();

            demandPrimitive.current = null;
            supplyPrimitive.current = null;
            targetPrimitive.current = null;
            neutralPrimitive.current = null;
            tradeLevelPrimitive.current = null;
            fvgPrimitive.current = null;
            liquidityPrimitive.current = null;
            orderBlockPrimitive.current = null;

            rsiSeries.current = null;

            manualPriceLinesRef.current = [];
            chart.current?.remove();

            chart.current = null;

        };

        // This effect owns the chart instance lifecycle and intentionally runs once.
        // Live chart options are synchronized by dedicated effects.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    //--------------------------------------------------
    // SYNC TIMEZONE
    //
    // The CREATE CHART effect above only runs once on
    // mount, so switching the timezone from the settings
    // panel afterwards needs its own effect that updates
    // the live chart instead of tearing it down.
    //--------------------------------------------------

    useEffect(() => {

        if (!chart.current) {
            return;
        }

        chart.current.applyOptions({

            timeScale: {

                tickMarkFormatter:(time:number)=>{

                    return new Intl.DateTimeFormat(

                        "en-IN",

                        {

                            timeZone:resolvedChartTimezone,

                            hour:"2-digit",

                            minute:"2-digit",

                            hour12:false

                        }

                    ).format(

                        new Date(time*1000)

                    );

                }

            },

            localization:{

                timeFormatter:(time:number)=>{

                    return new Intl.DateTimeFormat(

                        "en-IN",

                        {

                            timeZone:resolvedChartTimezone,

                            year:"numeric",

                            month:"2-digit",

                            day:"2-digit",

                            hour:"2-digit",

                            minute:"2-digit",

                            hour12:false

                        }

                    ).format(

                        new Date(time*1000)

                    );

                }

            }

        });

    }, [resolvedChartTimezone]);
    //--------------------------------------------------
    // ALERTS: hover price axis to add / delete
    //
    // "+ Alert @ price" shows ONLY while the mouse is on the price
    // bar (right axis). Moving into the chart pane hides it, so it
    // never follows the mouse across the chart. Next to an existing
    // alert the button becomes "Delete alert". Double-clicking an
    // alert line also deletes it.
    //--------------------------------------------------

    useEffect(() => {

        const el = chartRef.current;

        if (!el) {
            return;
        }

        const hideButton = () => {

            window.clearTimeout(alertHideTimerRef.current);

            if (alertBtnRef.current) {
                alertBtnRef.current.style.display = "none";
            }

        };

        const scheduleHide = () => {

            window.clearTimeout(alertHideTimerRef.current);

            alertHideTimerRef.current =
                window.setTimeout(() => {

                    if (!alertBtnHoveredRef.current) {
                        hideButton();
                    }

                }, 350);

        };

        const toChartPoint = (e: MouseEvent) => {

            const rect = el.getBoundingClientRect();

            return {
                x: e.clientX - rect.left - el.clientLeft,
                y: e.clientY - rect.top - el.clientTop
            };

        };

        const axisWidth = (): number => {

            try {

                const w =
                    chart.current?.priceScale("right").width();

                return w && w > 0 ? w : 70;

            } catch {

                return 70;

            }

        };

        const showButton = (
            mode: "add" | "delete",
            y: number,
            label: string,
            price: number | null,
            alertId: string
        ) => {

            const btn = alertBtnRef.current;

            if (!btn) {
                return;
            }

            window.clearTimeout(alertHideTimerRef.current);

            btn.dataset.mode = mode;
            btn.dataset.alertId = alertId;
            alertHoverPriceRef.current = price;

            btn.textContent = label;
            btn.style.right = (axisWidth() + 6) + "px";
            btn.style.top = Math.max(0, y - 11) + "px";
            btn.style.display = "block";

        };

        const alertNear = (y: number) => {

            const series = candleSeries.current;

            if (!series) {
                return undefined;
            }

            return AlertStore.getActive(symbol).find((a) => {

                const ay = series.priceToCoordinate(a.price);

                return ay != null && Math.abs(Number(ay) - y) <= 9;

            });

        };

        const onMouseMove = (e: MouseEvent) => {

            const series = candleSeries.current;
            const btn = alertBtnRef.current;

            if (!series || !btn) {
                return;
            }

            // mouse is on the button itself: keep it where it is
            if (btn.contains(e.target as Node)) {
                return;
            }

            const pt = toChartPoint(e);

            const onAxis =
                pt.x >= el.clientWidth - axisWidth() &&
                pt.x <= el.clientWidth;

            if (!onAxis) {
                scheduleHide();
                return;
            }

            const near = alertNear(pt.y);

            if (near) {

                showButton(
                    "delete",
                    Number(series.priceToCoordinate(near.price)),
                    "\u2715 Delete alert @ " + fmtAlertPrice(near.price),
                    null,
                    near.id
                );

                return;
            }

            const price = series.coordinateToPrice(pt.y);

            if (price == null) {
                scheduleHide();
                return;
            }

            showButton(
                "add",
                pt.y,
                "+ Actions @ " + fmtAlertPrice(Number(price)),
                Number(price),
                ""
            );

        };

        const onDoubleClick = (e: MouseEvent) => {

            const pt = toChartPoint(e);

            const hit = alertNear(pt.y);

            if (!hit) {
                return;
            }

            // keep the chart's own double-click (resize + fit) from firing
            e.stopPropagation();

            AlertStore.remove(hit.id);

            hideButton();

        };

        el.addEventListener("mousemove", onMouseMove);
        el.addEventListener("mouseleave", scheduleHide);
        el.addEventListener("dblclick", onDoubleClick);

        return () => {

            window.clearTimeout(alertHideTimerRef.current);

            el.removeEventListener("mousemove", onMouseMove);
            el.removeEventListener("mouseleave", scheduleHide);
            el.removeEventListener("dblclick", onDoubleClick);

        };

    }, [symbol]);

    //--------------------------------------------------
    // ALERTS: count for the clear-all button
    //--------------------------------------------------

    useEffect(() => {

        const update = () => {
            setAlertCount(AlertStore.getActive(symbol).length);
        };

        update();

        return AlertStore.subscribe(update);

    }, [symbol]);

    //--------------------------------------------------
    // ALERTS: sync price lines
    //--------------------------------------------------

    useEffect(() => {

        const alertLinesForEffect = alertLinesRef.current;
        const sync = () => {

            const series = candleSeries.current;

            if (!series) {
                return;
            }

            const wanted =
                new Map(
                    AlertStore.getActive(symbol).map(a => [a.id, a] as const)
                );

            alertLinesForEffect.forEach((line, id) => {
                if (!wanted.has(id)) {
                    try {
                        series.removePriceLine(line);
                    } catch {
                        // series already disposed
                    }
                    alertLinesForEffect.delete(id);
                }
            });

            wanted.forEach((alert, id) => {
                if (!alertLinesForEffect.has(id)) {
                    alertLinesForEffect.set(
                        id,
                        series.createPriceLine({
                            price: alert.price,
                            color: "#ffb300",
                            lineWidth: 1,
                            lineStyle: 2,
                            axisLabelVisible: true,
                            title: "ALERT"
                        })
                    );
                }
            });

        };

        sync();

        const unsubscribe = AlertStore.subscribe(sync);

        return () => {

            unsubscribe();

            alertLinesForEffect.forEach((line) => {
                try {
                    candleSeries.current?.removePriceLine(line);
                } catch {
                    // series already disposed
                }
            });

            alertLinesForEffect.clear();

        };

    }, [symbol]);

    //--------------------------------------------------
    // ALERTS: fire when the last close crosses an alert
    //--------------------------------------------------

    useEffect(() => {

        if (
            latestClose == null ||
            !Number.isFinite(latestClose)
        ) {
            return;
        }

        AlertStore.getActive(symbol).forEach((a) => {

            const crossed =
                a.direction === "above"
                    ? latestClose >= a.price
                    : latestClose <= a.price;

            if (crossed) {
                AlertStore.trigger(a.id, latestClose);
            }

        });

    }, [latestClose, symbol]);
    //--------------------------------------------------
    // TELEGRAM: trade-suggested / target-hit messages
    // (option charts only - TelegramNotifier ignores the rest)
    //
    // Fed by BOTH indicators. AJ Indicator and AJ Spot+Sniper each emit
    // the same runtimePanel contract (entryPrice / stopLoss / tp1-3 /
    // engineState), so the same call serves both - only the `source`
    // differs, which namespaces their sent-state so they never suppress
    // each other on the same option contract.
    //--------------------------------------------------

    useEffect(() => {

        const tgSource = indicators.ajindicator
            ? "ajindicator"
            : indicators.ajspotsniper
                ? "ajspotsniper"
                : null;

        if (!tgSource) {
            return;
        }

        const panel = hostResult?.runtimePanel;

        const last =
            candles.length > 0
                ? candles[candles.length - 1]
                : null;

        TelegramNotifier.onTick({
            symbol,
            source: tgSource,
            entry: Number(panel?.entryPrice),
            stopLoss: Number(panel?.stopLoss),
            tps: [
                Number(panel?.tp1),
                Number(panel?.tp2),
                Number(panel?.tp3)
            ],
            // "trade given" = the engine's lifecycle reached EXECUTED (the same moment
            // as the BUY marker). NOT executionAllowed: that is already true while the
            // engine is only ARMED / CONFIRMED.
            executionAllowed:
                panel?.engineState === "EXECUTED" ||
                panel?.engineState === "MANAGE",
            price: latestClose,
            high: last ? Number(last.high) : null,
            low: last ? Number(last.low) : null
        });

    }, [hostResult, candles, latestClose, symbol, indicators.ajindicator, indicators.ajspotsniper]);

    //--------------------------------------------------
    // DRAW CANDLES
    //--------------------------------------------------

    useEffect(() => {

        if (
            !candleSeries.current ||
            candles.length === 0
        ) {
            return;
        }

        //--------------------------------------------------
        // NORMALIZE TIME
        //
        // Feeds occasionally return time as a string, an
        // ISO date, or milliseconds instead of seconds.
        // Number(c.time) silently produces NaN for those,
        // which does not throw here but corrupts the sort
        // order and crashes lightweight-charts' setData()
        // assertion later, unmounting the whole chart tree.
        //--------------------------------------------------

        const toEpochSeconds = (raw: unknown): number | null => {

            if (raw == null) {
                return null;
            }

            const num =
                typeof raw === "number"
                    ? raw
                    : Number(raw);

            if (Number.isFinite(num)) {
                return num > 1e12
                    ? Math.floor(num / 1000)
                    : Math.floor(num);
            }

            if (typeof raw === "string") {
                const parsed = Date.parse(raw);
                if (Number.isFinite(parsed)) {
                    return Math.floor(parsed / 1000);
                }
            }

            return null;

        };

        const chartCandles = Array.from(
            new Map(
                candles
                    .map(c => {
                        const time = toEpochSeconds(c.time);
                        return time == null
                            ? null
                            : [
                                time,
                                {
                                    time: time as UTCTimestamp,
                                    open: Number(c.open),
                                    high: Number(c.high),
                                    low: Number(c.low),
                                    close: Number(c.close)
                                }
                            ] as const;
                    })
                    .filter(
                        (entry): entry is readonly [number, NormalizedCandlePoint] =>
                            entry !== null &&
                            Number.isFinite(entry[1].open) &&
                            Number.isFinite(entry[1].high) &&
                            Number.isFinite(entry[1].low) &&
                            Number.isFinite(entry[1].close)
                    )
            ).values()
        ).sort(
            (a, b) => Number(a.time) - Number(b.time)
        );

        if (chartCandles.length === 0) {
            return;
        }

        console.log(
            "[ChartEngine] setData",
            {
                count: chartCandles.length,
                first: chartCandles[0],
                last: chartCandles[chartCandles.length - 1]
            }
        );

        if (chartStyle === "line" || chartStyle === "line-with-markers" || chartStyle === "step-line" || chartStyle === "area" || chartStyle === "baseline") {
            const closePoints = chartCandles.map(candle => ({ time: candle.time, value: candle.close }));
            if (chartStyle === "baseline" && closePoints.length > 0) {
                candleSeries.current.applyOptions({ baseValue: { type: "price", price: closePoints[0].value } });
            }
            candleSeries.current.setData(closePoints);
        } else {
            candleSeries.current.setData(chartCandles);
        }

        hasChartDataRef.current = true;

        if (
            !initialFitDone.current &&
            chart.current &&
            chartRef.current
        ) {
            const width = chartRef.current.clientWidth;
            const height = chartRef.current.clientHeight;

            if (width > 0 && height > 0) {
                chart.current.resize(width, height);
                chart.current.timeScale().fitContent();
                initialFitDone.current = true;
            }
        }

    }, [candles, chartStyle]);

    //--------------------------------------------------
    // DRAW EMA
    //--------------------------------------------------

	useEffect(() => {
	
		if (!ema9Series.current)
			return;
		const showEma9 = administrativeTerminal ? indicators.ema : indicators.ema9;
	
		ema9Series.current.setData(
	
			showEma9
				? normalizeLineData(
					OverlayManager
						.buildEMA(candles, activeEmaSettings.fastPeriod)
				)
				: []
	
		);
	
	}, [
	
		candles,
	
		indicators.ema,
		indicators.ema9,
		administrativeTerminal,
		activeEmaSettings.fastPeriod
	
	]);

    //--------------------------------------------------
    // DRAW EMA 21
    //--------------------------------------------------
    useEffect(() => {
        if (!ema21Series.current) return;

        const showEma21 = administrativeTerminal ? indicators.ema : indicators.ema21;
        ema21Series.current.setData(
            showEma21
                ? normalizeLineData(OverlayManager.buildEMA(candles, activeEmaSettings.slowPeriod))
                : []
        );
    }, [candles, indicators.ema, indicators.ema21, administrativeTerminal, activeEmaSettings.slowPeriod]);
	
    //--------------------------------------------------
    // DRAW VWAP
    //--------------------------------------------------

	useEffect(() => {
	
		if (!vwapSeries.current)
			return;
	
		vwapSeries.current.setData(
	
			indicators.vwap
				? normalizeLineData(
					OverlayManager
						.buildVWAP(candles)
				)
				: []
	
		);
	
		if (vwapUpperBandSeries.current && vwapLowerBandSeries.current) {
			const bands = OverlayManager.buildVWAPBands(candles, activeVwapSettings.bandMultiplier);
			const enabled = indicators.vwap && activeVwapSettings.showBands;
			vwapUpperBandSeries.current.setData(enabled ? normalizeLineData(bands.upper) : []);
			vwapLowerBandSeries.current.setData(enabled ? normalizeLineData(bands.lower) : []);
		}

	}, [
	
		candles,
	
		indicators.vwap,
		activeVwapSettings.showBands,
		activeVwapSettings.bandMultiplier
	
	]);

    //--------------------------------------------------
    // DRAW SUPERTREND
    //--------------------------------------------------
    useEffect(() => {
        if (!superTrendSeries.current) return;

        superTrendSeries.current.setData(
            indicators.supertrend
                ? normalizeLineData(OverlayManager.buildSuperTrend(
                    candles,
                    activeSupertrendSettings.period,
                    activeSupertrendSettings.multiplier
                ))
                : []
        );
    }, [candles, indicators.supertrend, activeSupertrendSettings.period, activeSupertrendSettings.multiplier]);
	
	//--------------------------------------------------
    // DRAW RSI
    //--------------------------------------------------
    useEffect(() => {
        const activeChart = chart.current;
        if (!activeChart) return;

        if (!indicators.rsi) {
            if (rsiSeries.current) {
                const paneIndex = rsiSeries.current.getPane().paneIndex();
                if (rsiUpperLine.current) rsiSeries.current.removePriceLine(rsiUpperLine.current);
                if (rsiLowerLine.current) rsiSeries.current.removePriceLine(rsiLowerLine.current);
                rsiUpperLine.current = null;
                rsiLowerLine.current = null;
                activeChart.removeSeries(rsiSeries.current);
                rsiSeries.current = null;

                if (paneIndex > 0 && activeChart.panes().length > 1) {
                    activeChart.removePane(paneIndex);
                }
            }
            return;
        }

        if (!rsiSeries.current) {
            const pane = activeChart.addPane(true);
            pane.setHeight(100);

            const paneIndex = activeChart.panes().length - 1;

            rsiSeries.current = activeChart.addSeries(
                LineSeries,
                {
                    color: "#f59e0b",
                    lineWidth: 2,
                    lastValueVisible: true,
                    priceFormat: {
                        type: "custom",
                        minMove: 0.01,
                        formatter: (value: number) => alignSubPaneLabel(value),
                    },
                    priceLineVisible: false,
                    autoscaleInfoProvider: () => ({
                        priceRange: {
                            minValue: 0,
                            maxValue: 100,
                        },
                    }),
                },
                paneIndex
            );

        }

        if (rsiUpperLine.current) rsiSeries.current.removePriceLine(rsiUpperLine.current);
        if (rsiLowerLine.current) rsiSeries.current.removePriceLine(rsiLowerLine.current);
        rsiUpperLine.current = rsiSeries.current.createPriceLine({
                price: activeRsiSettings.overbought,
                color: "#ef4444",
                lineWidth: 1,
                lineStyle: 2,
                axisLabelVisible: true,
                title: String(activeRsiSettings.overbought),
            });

        rsiLowerLine.current = rsiSeries.current.createPriceLine({
                price: activeRsiSettings.oversold,
                color: "#22c55e",
                lineWidth: 1,
                lineStyle: 2,
                axisLabelVisible: true,
                title: String(activeRsiSettings.oversold),
            });

        rsiSeries.current.setData(
            normalizeLineData(OverlayManager.buildRSI(candles, activeRsiSettings.period, administrativeTerminal))
        );
    }, [candles, indicators.rsi, activeRsiSettings.period, activeRsiSettings.overbought, activeRsiSettings.oversold, administrativeTerminal]);

    //--------------------------------------------------
	// DRAW ATR
    //--------------------------------------------------

	useEffect(() => {
	
		if (!atrSeries.current)
			return;
	
		atrSeries.current.setData(
	
			indicators.atr
				? normalizeLineData(
					OverlayManager
						.buildATR(candles, activeAtrPeriod)
				)
				: []
	
		);
	
	}, [
	
		candles,
	
		indicators.atr
		,
		activeAtrPeriod
	
	]);
	
    //--------------------------------------------------
    // DRAW ADX
    //--------------------------------------------------
    useEffect(() => {
        const activeChart = chart.current;
        if (!activeChart) return;

        if (!indicators.adx) {
            if (adxSeries.current) {
                const paneIndex = adxSeries.current.getPane().paneIndex();
                if (adxStrongLine.current) adxSeries.current.removePriceLine(adxStrongLine.current);
                if (adxWeakLine.current) adxSeries.current.removePriceLine(adxWeakLine.current);
                adxStrongLine.current = null;
                adxWeakLine.current = null;
                activeChart.removeSeries(adxSeries.current);
                adxSeries.current = null;

                if (paneIndex > 0 && activeChart.panes().length > 1) {
                    activeChart.removePane(paneIndex);
                }
            }
            return;
        }

        if (!adxSeries.current) {
            const pane = activeChart.addPane(true);
            pane.setHeight(100);

            const paneIndex = activeChart.panes().length - 1;

            adxSeries.current = activeChart.addSeries(
                LineSeries,
                {
                    color: "#a78bfa",
                    lineWidth: 2,
                    lastValueVisible: true,
                    priceFormat: {
                        type: "custom",
                        minMove: 0.01,
                        formatter: (value: number) => alignSubPaneLabel(value),
                    },
                    priceLineVisible: false,
                    autoscaleInfoProvider: () => ({
                        priceRange: {
                            minValue: 0,
                            maxValue: 100,
                        },
                    }),
                },
                paneIndex
            );

        }

        if (adxStrongLine.current) adxSeries.current.removePriceLine(adxStrongLine.current);
        if (adxWeakLine.current) adxSeries.current.removePriceLine(adxWeakLine.current);
        adxStrongLine.current = adxSeries.current.createPriceLine({
                price: activeAdxSettings.strongTrend,
                color: "#f59e0b",
                lineWidth: 1,
                lineStyle: 2,
                axisLabelVisible: true,
                title: String(activeAdxSettings.strongTrend),
            });
        adxWeakLine.current = adxSeries.current.createPriceLine({
                price: activeAdxSettings.weakTrend,
                color: "#64748b",
                lineWidth: 1,
                lineStyle: 2,
                axisLabelVisible: true,
                title: String(activeAdxSettings.weakTrend),
            });

        adxSeries.current.setData(
            normalizeLineData(OverlayManager.buildADX(candles, activeAdxSettings.period))
        );
    }, [candles, indicators.adx, activeAdxSettings.period, activeAdxSettings.strongTrend, activeAdxSettings.weakTrend]);
	
	useCatalogIndicators(chart, candles, chartId, symbol, quickTrade?.datasource);

    //--------------------------------------------------
    // APPLY MARKERS
    //--------------------------------------------------
    
	useEffect(() => {
	
		if (!candleSeries.current)
			return;
	
		//--------------------------------------------------
		// AJ BUY / SELL EXECUTION MARKERS
		//
		// AJSignalBuilder already produces the canonical
		// Lightweight Charts marker contract:
		//
		// time
		// position
		// shape
		// color
		// text
		//--------------------------------------------------
	
		const executionMarkers: RenderedChartMarker[] =
			(indicators.ajindicator || indicators.ajspotsniper ? (markers ?? []) : [])
				.filter((marker: ChartExecutionMarker) =>
					marker &&
					Number.isFinite(Number(marker.time)) &&
					(
						marker.action === "BUY" ||
						marker.action === "SELL" ||
						marker.text === "BUY" ||
						marker.text === "SELL" ||
						marker.shape === "arrowUp" ||
						marker.shape === "arrowDown"
					)
				)
				.map((marker: ChartExecutionMarker): RenderedChartMarker => ({
	
					time:
						Number(marker.time) as UTCTimestamp,
	
					position:
						marker.position === "aboveBar"
							? "aboveBar"
							: "belowBar",
	
					shape:
						marker.shape === "arrowDown"
							? "arrowDown"
							: "arrowUp",
	
					color:
						marker.color ??
						(
							marker.shape === "arrowDown"
								? "#ff4444"
								: "#00C853"
						),
	
					text:
						marker.text ??
						(
							marker.action === "SELL"
								? "SELL"
								: "BUY"
						)
	
				}));

		const showEmaSignals = activeEmaSettings.showSignalLabels && (
			administrativeTerminal
				? indicators.ema
				: Boolean(indicators.ema9 && indicators.ema21)
		);
		const emaSignalMarkers: RenderedChartMarker[] = [];
		if (showEmaSignals) {
			const fastLine = OverlayManager.buildEMA(candles, activeEmaSettings.fastPeriod);
			const slowLine = OverlayManager.buildEMA(candles, activeEmaSettings.slowPeriod);
			const fastByTime = new Map(fastLine.map(point => [Number(point.time), point.value]));
			const slowByTime = new Map(slowLine.map(point => [Number(point.time), point.value]));
			let previousRelation: number | null = null;
			for (let index = 0; index < candles.length; index++) {
				const time = Number(candles[index].time);
				const fast = fastByTime.get(time);
				const slow = slowByTime.get(time);
				if (fast === undefined || slow === undefined) continue;
				const relation = fast > slow ? 1 : fast < slow ? -1 : 0;
				const crossed = previousRelation !== null && relation !== previousRelation && relation !== 0;
				previousRelation = relation;
				if (!crossed) continue;
				const volume = candles[index].volume;
				if (volume !== undefined) {
					const windowStart = Math.max(0, index - activeEmaSettings.volumeSmaPeriod + 1);
					const volumes = candles.slice(windowStart, index + 1).map(candle => candle.volume ?? 0);
					const volumeSma = volumes.reduce((sum, value) => sum + value, 0) / volumes.length;
					if (volumeSma > 0 && volume < volumeSma) continue;
				}
				const isBuy = relation > 0;
				emaSignalMarkers.push({
					time: time as UTCTimestamp,
					position: isBuy ? "belowBar" : "aboveBar",
					shape: isBuy ? "arrowUp" : "arrowDown",
					color: isBuy ? "#22c55e" : "#ef4444",
					text: isBuy ? "EMA BUY" : "EMA SELL",
				});
			}
		}
	
		//--------------------------------------------------
		// REMOVE DUPLICATES
		//--------------------------------------------------
	
		const uniqueMarkers: RenderedChartMarker[] =
			[...executionMarkers, ...emaSignalMarkers].filter(
				(
					marker: RenderedChartMarker,
					index: number,
					array: RenderedChartMarker[]
				) =>
					index ===
					array.findIndex(
						(m: RenderedChartMarker) =>
							Number(m.time) === Number(marker.time) &&
							m.position === marker.position &&
							m.shape === marker.shape &&
							m.text === marker.text
					)
			);
	
		//--------------------------------------------------
		// RENDER
		// Always apply the current set, including an empty set. The marker
		// plugin belongs to the candle series, so a component-level diff cache
		// can otherwise leave old signals on a recreated or refreshed series.
		//--------------------------------------------------
	
            if (!markerPlugin.current) {
                markerPlugin.current = createSeriesMarkers(
                    candleSeries.current,
                    uniqueMarkers
                );
            } else {
                markerPlugin.current.setMarkers(uniqueMarkers);
            }
	
	}, [
	
		markers,
		candles,
		indicators.ajindicator,
		indicators.ajspotsniper,
		indicators.ema,
		indicators.ema9,
		indicators.ema21,
		administrativeTerminal,
		activeEmaSettings.fastPeriod,
		activeEmaSettings.slowPeriod,
		activeEmaSettings.volumeSmaPeriod,
		activeEmaSettings.showSignalLabels
	
	]);

    //--------------------------------------------------
    // APPLY PRICE LINES
    //--------------------------------------------------

    useEffect(() => {

        if (!candleSeries.current)
            return;

        const state = JSON.stringify(priceLines);

        if (state === previousPriceLines.current)
            return;

        previousPriceLines.current = state;

        nativePriceLines.current.forEach(

            line => {
                candleSeries.current
                    ?.removePriceLine(line);
            }
        );

        nativePriceLines.current = [];
        priceLines.forEach((line) => {

            const nativeLine =

                candleSeries.current!.createPriceLine({
                    price:
                        line.price,
                    color:
                        line.color,
                    title:
                        line.title,
                    lineWidth:
                        Math.min(4, Math.max(1, Math.round(line.lineWidth ?? 2))) as LineWidth,

                    //--------------------------------------------------
                    // TRADINGVIEW STYLE
                    //--------------------------------------------------

                    lineStyle:
                        line.lineStyle === "solid"
                            ? 0
                            : line.lineStyle === "dotted"
                                ? 1
                                : line.lineStyle === "dashed"
                                    ? 2
                                    : line.id === "ENTRY"
                                        ? 0
                                        : 2,

                    //--------------------------------------------------
                    // SHOW PRICE LABEL LIKE TRADINGVIEW
                    //--------------------------------------------------

                    axisLabelVisible:
                        true
                });

            nativePriceLines.current.push(
                nativeLine
            );
        });

    }, [
        priceLines
    ]);

    //--------------------------------------------------
    // DEMAND
    //--------------------------------------------------

	useEffect(() => {
	
		const state =
			JSON.stringify(demandZones);
	
		if (state === previousDemand.current)
			return;
	
		previousDemand.current = state;
	
		if (!zonesEnabled) {
			demandPrimitive.current?.update([]);
			return;
		}
	
		demandPrimitive.current?.update(
			withRequiredZoneIds(demandZones.filter(
				(z: AJVisualZone) =>
					z &&
					z.low != null &&
					z.high != null
			), "demand")
		);
	
	}, [
		demandZones,
		zonesEnabled
	]);

    //--------------------------------------------------
    // SUPPLY
    //--------------------------------------------------

    useEffect(() => {

        const state =
            JSON.stringify(supplyZones);

        if (state === previousSupply.current)
            return;

        previousSupply.current = state;

        supplyPrimitive.current?.update(
            withRequiredZoneIds(supplyZones.filter(
                (z: AJVisualZone) =>
                    z &&
                    z.low!=null &&
                    z.high!=null
            ), "supply")
        );

	}, [
		supplyZones,
		zonesEnabled
	]);

    //--------------------------------------------------
    // TARGET
    //--------------------------------------------------

    useEffect(() => {

        const state =
            JSON.stringify(targetZones);

        if (state === previousTarget.current)
            return;

        previousTarget.current = state;

        targetPrimitive.current?.update(
            withRequiredZoneIds(targetZones, "target")

        );

	}, [
		targetZones,
		zonesEnabled
	]);

    //--------------------------------------------------
    // NEUTRAL
    //--------------------------------------------------

    useEffect(() => {

        const state =
            JSON.stringify(neutralZones);

        if (state === previousNeutral.current)
            return;

        previousNeutral.current = state;

        neutralPrimitive.current?.update(
            withRequiredZoneIds(neutralZones, "neutral")

        );

	}, [
		neutralZones,
		zonesEnabled
	]);

    //--------------------------------------------------
    // AJ-SPOT+SNIPER TRADE LEVELS (anchored segments + tags)
    //--------------------------------------------------

    useEffect(() => {

        tradeLevelPrimitive.current?.update(
            zonesEnabled
                ? (hostResult?.tradeLevels ?? [])
                : []
        );

    }, [hostResult, zonesEnabled]);

    //--------------------------------------------------
    // FVG
    //--------------------------------------------------

    useEffect(() => {

        const state =
            JSON.stringify(fvgZones);

        if (state === previousFVG.current)
            return;

        previousFVG.current = state;

        fvgPrimitive.current?.update(
            withRequiredZoneIds(fvgZones.filter(
                (z: AJVisualZone) =>
                    z &&
                    z.low!=null &&
                    z.high!=null
            ), "fvg")
        );

	}, [
		fvgZones,
		zonesEnabled
	]);
	
    //--------------------------------------------------
    // LIQUIDITY
    //--------------------------------------------------

    useEffect(() => {

        const state =
            JSON.stringify(liquidityZones);

        if (state === previousLiquidity.current)
            return;

        previousLiquidity.current = state;

        liquidityPrimitive.current?.update(
            withRequiredZoneIds(liquidityZones.filter(
                (z: AJVisualZone) =>
                    z &&
                    z.low!=null &&
                    z.high!=null
            ), "liquidity")
        );
		
	}, [
		liquidityZones,
		zonesEnabled
	]);

    //--------------------------------------------------
    // ORDER BLOCK
    //--------------------------------------------------

	useEffect(() => {
	
		if (!orderBlockPrimitive.current) {
			return;
		}
	
		const state =
			JSON.stringify(orderBlockZones);
	
		if (state === previousOrderBlock.current) {
			return;
		}
	
		previousOrderBlock.current = state;
	
		orderBlockPrimitive.current.update(
			zonesEnabled
				? withRequiredZoneIds(orderBlockZones.filter(
					(z: AJVisualZone) =>
						z &&
						Number.isFinite(Number(z.low)) &&
						Number.isFinite(Number(z.high)) &&
						Number.isFinite(Number(z.from)) &&
						Number.isFinite(Number(z.to))
				), "orderBlock")
				: []
		);
	
	}, [
		orderBlockZones,
		zonesEnabled
	]);

    //--------------------------------------------------
    // COUNTDOWN TIMER
    //--------------------------------------------------

    useEffect(() => {

        const tfMap:
            Record<string, number> = {

            "1m": 60,
            "3m": 180,
            "5m": 300,
            "15m": 900,
            "30m": 1800,
            "1h": 3600,
            "4h": 14400,
            "1d": 86400

        };


        const seconds =
            tfMap[timeframe] ?? 60;


        function update() {

            const now =
                Math.floor(
                    Date.now() / 1000
                );


            const start =
                Math.floor(
                    now / seconds
                ) * seconds;


            const left =
                start +
                seconds -
                now;

            // MARKET SESSION GATE: do not tick while the market is closed
            if (!marketOpenRef.current) {
                return;
            }


            setCountdown(

                String(
                    Math.floor(left / 60)
                )
                .padStart(2,"0")

                +

                ":"

                +

                String(
                    left % 60
                )
                .padStart(2,"0")

            );

        }


        update();


        const timer =
            setInterval(
                update,
                1000
            );


        return () =>
            clearInterval(timer);


    }, [timeframe]);

    //--------------------------------------------------
    // MARKET SESSION GATE
    // NSE / MCX / US / forex / gold-crude / crypto aware.
    // Unknown symbols are never gated.
    //--------------------------------------------------

    useEffect(() => {

        const evaluateMarket = () => {

            const state =
                getMarketStateFor(marketSymbol ?? symbol, marketExchange);

            marketOpenRef.current =
                state.open;

            setMarketLabel(
                state.open
                    ? null
                    : state.label
            );
        };

        evaluateMarket();

        const marketTimer =
            setInterval(
                evaluateMarket,
                5000
            );

        return () =>
            clearInterval(marketTimer);

    }, [symbol, marketSymbol, marketExchange]);
	
	//--------------------------------------------------
    // DEBUG
    //--------------------------------------------------

    useEffect(() => {

        if (
            !import.meta.env.DEV
        ) {
            return;
        }

        AJLoggingGate.log(
            "[ChartEngine] hostResult",
            hostResult
        );

    }, [

        hostResult

    ]);

    //--------------------------------------------------
    // APPLY CANDLE COLOR CHANGES LIVE
    //--------------------------------------------------

    useEffect(() => {

        if (!candleSeries.current) {
            return;
        }

        candleSeries.current.applyOptions(chartSeriesOptions(chartStyle, resolvedCandleColors, resolvedChartBackground));

    }, [
        resolvedCandleColors,
        chartStyle,
        resolvedChartBackground
    ]);
	
    //--------------------------------------------------
    // RE-APPLY THEME COLORS ON TOGGLE
    //--------------------------------------------------

    useEffect(() => {

        if (!chart.current) {
            return;
        }

        const chartColors =
            CHART_THEME_COLORS[themeOverride ?? theme];

        const isAlgoHomeChart = chartId === "aj-algo-home-chart";
        const chartBg = resolvedChartBackground;
        const chartText = isAlgoHomeChart && (themeOverride ?? theme) === "dark"
            ? "#8393ac"
            : chartColors.text;
        const chartGrid = isAlgoHomeChart && (themeOverride ?? theme) === "dark"
            ? "#243247"
            : chartColors.grid;
        const chartBorder = isAlgoHomeChart && (themeOverride ?? theme) === "dark"
            ? "#243247"
            : chartColors.border;

        chart.current.applyOptions({

            layout: {
                background: { color: chartBg },
                textColor: chartText
            },

            grid: {
                vertLines: { color: chartGrid },
                horzLines: { color: chartGrid }
            },

            rightPriceScale: {
                borderColor: chartBorder
            },

            timeScale: {
                borderColor: chartBorder
            }

        });

    }, [theme, themeOverride, resolvedChartBackground, chartId]);

    // AJ_ALGOHOME_CANVAS_FILL_SYNC_V3
    // The embedded AlgoHome chart can keep a stale canvas size after its panel is
    // re-laid out, leaving an empty strip between the price axis and the window
    // border. Detect that exact symptom and re-sync the chart to its container.
    useEffect(() => {

        if (chartId !== "aj-algo-home-chart") {
            return;
        }

        let attempts = 0;

        const sync = () => {

            const el = chartRef.current;
            const c = chart.current;

            if (!el || !c) {
                return;
            }

            const w = el.clientWidth;
            const h = el.clientHeight;

            if (w <= 0 || h <= 0) {
                return;
            }

            const canvases = Array.from(el.querySelectorAll("canvas"));

            if (canvases.length === 0) {
                return;
            }

            const innerRight =
                el.getBoundingClientRect().right - el.clientLeft;

            const canvasRight = Math.max(
                ...canvases.map(cv => cv.getBoundingClientRect().right)
            );

            const gap = innerRight - canvasRight;

            if (gap > 1 && gap < 160 && attempts < 20) {
                attempts += 1;
                c.resize(w, h);
            } else if (gap <= 1) {
                attempts = 0;
            }

        };

        const observer = new ResizeObserver(sync);

        if (chartRef.current) {
            observer.observe(chartRef.current);

            if (chartRef.current.parentElement) {
                observer.observe(chartRef.current.parentElement);
            }
        }

        const timer = window.setInterval(sync, 700);
        window.addEventListener("resize", sync);
        sync();

        return () => {
            observer.disconnect();
            window.clearInterval(timer);
            window.removeEventListener("resize", sync);
        };

    }, [chartId, chartStyle]);
    // AJ_ALGOHOME_AXIS_FLUSH_AUTO_V4
    // Measure the gap between the right-most chart canvas and the chart window edge,
    // then extend the chart box to the right by exactly that gap (negative marginRight).
    useEffect(() => {

        if (chartId !== "aj-algo-home-chart") {
            return;
        }

        const box = chartRef.current;

        let attempts = 0;
        let lastAdjust = 0;

        const align = () => {

            const el = chartRef.current;
            const host = el?.parentElement;

            if (!el || !host) {
                return;
            }

            const canvases = Array.from(el.querySelectorAll("canvas"));

            if (canvases.length === 0) {
                return;
            }

            if (Date.now() - lastAdjust < 400) {
                return;
            }

            const canvasRight = Math.max(
                ...canvases.map(cv => cv.getBoundingClientRect().right)
            );

            const gap = host.getBoundingClientRect().right - canvasRight;
            const current = parseFloat(el.style.marginRight) || 0;

            if (gap > 1 && gap < 120 && attempts < 10) {
                el.style.marginRight = (current - gap) + "px";
                attempts += 1;
                lastAdjust = Date.now();
            } else if (gap < -1 && current < 0) {
                el.style.marginRight = Math.min(0, current - gap) + "px";
                lastAdjust = Date.now();
            } else if (Math.abs(gap) <= 1) {
                attempts = 0;
            }

        };

        const observer = new ResizeObserver(align);

        if (box?.parentElement) {
            observer.observe(box.parentElement);
        }

        const timer = window.setInterval(align, 500);
        window.addEventListener("resize", align);

        return () => {
            observer.disconnect();
            window.clearInterval(timer);
            window.removeEventListener("resize", align);
        };

    }, [chartId, chartStyle]);
    //--------------------------------------------------
    // RENDER
    //--------------------------------------------------

    return (
        <div
            className="chart-engine"
            style={{
                width: "100%",
                height: "100%",
                display: "flex",
                flexDirection: "column"
            }}
        >

            {/*==================================================
                CHART
            ==================================================*/}

            <div
                ref={chartRef}
            
                tabIndex={0}
            
                onClick={activateChart}
            
                onMouseDown={activateChart}
            
                onFocus={activateChart}

                //--------------------------------------------------
                // RIGHT CLICK RESET
                //--------------------------------------------------

                onContextMenu={(e)=>{

                    e.preventDefault();

                    chart.current
                        ?.timeScale()
                        .fitContent();

                    initialFitDone.current = true;

                }}


                //--------------------------------------------------
                // DOUBLE CLICK RESET + RESIZE
                //--------------------------------------------------

                onDoubleClick={()=>{

                    if (
                        !chart.current ||
                        !chartRef.current
                    ) {
                        return;
                    }

                    chart.current.resize(
                        chartRef.current.clientWidth,
                        chartRef.current.clientHeight
                    );

                    chart.current
                        .timeScale()
                        .fitContent();

                    initialFitDone.current = true;

                }}


                style={{
                
                    flex:1,
                    position:"relative",
                    minWidth:0,
                    minHeight:0,
                    overflow:"hidden",
                    cursor:"crosshair",
                    border:
                        chartId === "aj-algo-home-chart"
                            ? "2px solid transparent"
                            : isActive
                                ? "2px solid #00ff88"
                                : "2px solid transparent",
                    borderRadius:4,
                    transition:"border .15s",
                    /* AJ_ALGOHOME_LEFT_GUTTER_VISUAL_SHIFT_V1 */
                    ...(chartId === "aj-algo-home-chart"
                        ? {
                            /* AJ_ALGOHOME_RIGHT_AXIS_FLUSH_V2 */ width: "auto",
                            marginLeft: -60
                        }
                        : {}),
                }}
            >

                {/*==================================================
                    COUNTDOWN TIMER
                ==================================================*/}

                <div
                    style={{
                        position:"absolute",
                        top:4,
                        right:4,
                        background:
                            "var(--bg-panel)",
                        color:
                            "var(--success-text)",
                        padding:
                            "4px 8px",
                        borderRadius:4,
                        fontSize:12,
                        fontWeight:700,
                        pointerEvents:"none",
                        zIndex:999,
                        border: "1px solid var(--border-primary)",
                        boxShadow: "var(--shadow)"
                    }}
                >
                    {marketLabel ?? countdown}
                </div>
{executionRiskPending && executionPosition?.mode === "paper" && (
                    <div style={{ position: "absolute", top: 38, left: 8, zIndex: 1003, display: "flex", alignItems: "center", gap: 5, padding: "4px 6px", borderRadius: 5, border: "1px solid #16a34a", background: "var(--bg-panel)", color: "var(--text-primary)", fontSize: 9 }}>
                        <span>{executionRiskPending.key.toUpperCase()} ₹{executionRiskPending.price.toFixed(2)}</span>
                        <button type="button" onClick={() => void confirmPaperRisk()} style={{ border: 0, borderRadius: 3, padding: "3px 6px", background: "#15803d", color: "#fff", fontWeight: 800, cursor: "pointer" }}>Confirm</button>
                        <button type="button" onClick={() => setExecutionRiskPending(null)} style={{ border: "1px solid var(--border-primary)", borderRadius: 3, padding: "3px 6px", background: "var(--bg-panel)", color: "var(--text-primary)", cursor: "pointer" }}>Cancel</button>
                    </div>
                )}
                {executionPosition?.mode === "paper" && Number.isFinite(paperEntryY) && paperEntryY >= 0 && paperEntryY <= (chartRef.current?.clientHeight ?? 0) && (
                    <span title={paperEntryTooltip}
                        style={{ position: "absolute", top: paperEntryY, right: 54 + 4 * 116, transform: "translateY(-50%)", zIndex: 1000, padding: "3px 7px", borderRadius: 5, border: `1px solid ${paperEntryBorderColor}`, background: "#052e16", color: "#86efac", fontSize: 10, lineHeight: "14px", fontWeight: 800, whiteSpace: "nowrap", pointerEvents: "auto", cursor: "default", boxShadow: "var(--shadow)" }}>
                        {Number(executionPosition.netQuantity) >= 0 ? "BUY" : "SELL"}
                    </span>
                )}
                {/* AJ_INDEPENDENT_TP_PRICE_ANCHOR_V1: each pill follows its own target price coordinate. */}
                {paperRiskHandles.map((level) => {
                    const isLong = Number(executionPosition?.netQuantity) > 0;
                    const isStop = level.key === "stopLoss";
                    const arrow = (isLong !== isStop) ? "↑" : "↓";
                    const entryPremium = Number(executionPosition?.averagePrice);
                    const exitPremium = Number(level.price);
                    const quantity = Math.abs(Number(executionPosition?.netQuantity) || 0);
                    const priceDifference = isLong ? exitPremium - entryPremium : entryPremium - exitPremium;
                    const estimatedPnl = priceDifference * quantity;
                    const riskLabel = isStop ? "SL" : `${level.key.toUpperCase()} +${Number(targetLotAllocation[level.key as "tp1" | "tp2" | "tp3"] ?? 0)}L`;
                    const pnlLabel = estimatedPnl >= 0 ? "Profit" : "Loss";
                    const riskTooltip = `${riskLabel}: ₹${Number(level.price).toFixed(2)}\n${pnlLabel}: ${estimatedPnl >= 0 ? "+" : "−"}₹${Math.abs(estimatedPnl).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
                    const armedField = `${level.key}Armed` as "stopLossArmed" | "tp1Armed" | "tp2Armed" | "tp3Armed";
                    const armed = executionPosition?.[armedField] === true;
                    const pendingPrice = executionRiskPending?.key === level.key ? executionRiskPending.price : null;
                    const pillPrice = executionRiskDrag?.key === level.key ? executionRiskDrag.price : pendingPrice ?? Number(level.price);
                    const pillY = Number(candleSeries.current?.priceToCoordinate(pillPrice));
                    return <div key={level.key} style={{ position: "absolute", top: Number.isFinite(pillY) ? pillY : level.y, right: 54 + level.lane * 116, transform: "translateY(-50%)", zIndex: 1001, display: "flex", alignItems: "center", gap: 2 }}>
                        <button type="button" onPointerDown={(event) => startExecutionRiskDrag(event, level.key)}
                            title={riskTooltip}
                            style={{ cursor: executionRiskDrag?.key === level.key ? "grabbing" : "grab", touchAction: "none", width: 74, minWidth: 74, boxSizing: "border-box", display: "inline-flex", alignItems: "center", justifyContent: "center", padding: "3px 4px", borderRadius: 5, border: `1px solid ${level.color}`, background: "var(--bg-panel)", color: level.color, fontSize: 10, lineHeight: "14px", fontWeight: 800, whiteSpace: "nowrap", boxShadow: "var(--shadow)", opacity: executionRiskDrag?.key === level.key ? 1 : 0.96 }}>
                            {riskLabel} {arrow}{armed ? " ✓" : ""}
                        </button>
                        {!isStop && <div style={{ display: "flex", flexDirection: "column", gap: 1 }}>
                            <button type="button" aria-label={`Increase ${level.key} allocation`} title={`Add one lot to ${level.key.toUpperCase()}`} onPointerDown={(event) => event.stopPropagation()} onClick={(event) => { event.stopPropagation(); void adjustPaperTargetAllocation(level.key as "tp1" | "tp2" | "tp3", 1); }} style={{ width: 16, height: 13, padding: 0, border: "1px solid #475569", borderRadius: 3, background: "var(--bg-panel)", color: "#cbd5e1", fontSize: 9, lineHeight: "11px", cursor: "pointer" }}>▲</button>
                            <button type="button" aria-label={`Decrease ${level.key} allocation`} title={`Remove one lot from ${level.key.toUpperCase()}`} onPointerDown={(event) => event.stopPropagation()} onClick={(event) => { event.stopPropagation(); void adjustPaperTargetAllocation(level.key as "tp1" | "tp2" | "tp3", -1); }} style={{ width: 16, height: 13, padding: 0, border: "1px solid #475569", borderRadius: 3, background: "var(--bg-panel)", color: "#cbd5e1", fontSize: 9, lineHeight: "11px", cursor: "pointer" }}>▼</button>
                        </div>}
                        <button type="button" aria-label={`Reset ${level.key} to entry`} title={`Reset ${level.key} to entry`} onPointerDown={(event) => event.stopPropagation()} onClick={(event) => { event.stopPropagation(); void resetPaperRisk(level.key); }}
                            style={{ padding: "1px 4px", borderRadius: 4, border: "1px solid #64748b", background: "var(--bg-panel)", color: "#cbd5e1", fontSize: 10, fontWeight: 800, cursor: "pointer" }}>×</button>
                    </div>;
                })}
                {(executionRiskDrag || executionRiskPending) && (() => {
                    const preview = executionRiskDrag ?? executionRiskPending;
                    const previewY = preview ? candleSeries.current?.priceToCoordinate(preview.price) : null;
                    if (!preview || previewY == null) return null;
                    const previewColor = preview.key === "stopLoss" ? "#ef4444" : "#22c55e";
                    return <div aria-live="polite" style={{ position: "absolute", left: 0, right: 0, top: previewY, zIndex: 1000, pointerEvents: "none", borderTop: `1px dashed ${previewColor}` }}>
                        <span style={{ position: "absolute", right: 58, top: -19, padding: "2px 6px", borderRadius: 3, background: "var(--bg-panel)", border: `1px solid ${previewColor}`, color: previewColor, fontSize: 10, fontWeight: 800, whiteSpace: "nowrap" }}>
                            {preview.key.toUpperCase()} ₹{preview.price.toFixed(2)} {executionRiskPending ? "— confirm" : "— release to set"}
                        </span>
                    </div>;
                })()}
                {executionRiskError && executionPosition?.mode === "paper" && (
                    <div role="alert" style={{ position: "absolute", left: 8, bottom: 38, zIndex: 1002, maxWidth: "75%", padding: "5px 8px", borderRadius: 4, border: "1px solid #7f1d1d", background: "#450a0a", color: "#fecaca", fontSize: 10 }}>
                        {executionRiskError}
                    </div>
                )}

				{/*==================================================
                    CHART SETTINGS BUTTON
                ==================================================*/}

                <button
                    onClick={(e) => {
                        e.stopPropagation();
                        setShowChartSettings(v => !v);
                    }}
                    title="Chart settings"
                    style={{
                        position: "absolute",
                        bottom: 8,
                        right: 8,
                        width: 26,
                        height: 26,
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        background: "var(--bg-panel)",
                        color: "var(--text-secondary)",
                        border: "1px solid var(--border-primary)",
                        borderRadius: 4,
                        cursor: "pointer",
                        fontSize: 14,
                        zIndex: 999,
                        boxShadow: "var(--shadow)"
                    }}
                >
                    ⚙
                </button>

                {slExecutionMode === "mental" && mentalSlDisplayView && (() => {
                    const phase = mentalSlDisplayView.phase;
                    const alarm = phase === "warned" || phase === "exit_due" || phase === "exiting" || phase === "exited" || phase === "exit_failed";
                    const pulse = phase === "warned" || phase === "exit_due" || phase === "exit_failed";
                    const canExit = phase === "warned" || phase === "exit_due" || phase === "exit_failed";
                    const canDismiss = phase === "exited" || phase === "exit_failed";
                    return (
                        <div
                            role="alert"
                            style={{
                                position: "absolute", top: 8, left: "50%", transform: "translateX(-50%)", zIndex: 1200,
                                maxWidth: "92%", display: "flex", alignItems: "center", gap: 10, pointerEvents: alarm ? "auto" : "none",
                                padding: alarm ? "10px 16px" : "4px 10px", borderRadius: 8,
                                background: alarm ? "#b91c1c" : "rgba(245, 158, 11, 0.16)",
                                color: alarm ? "#ffffff" : "#f59e0b",
                                border: alarm ? "2px solid #fecaca" : "1px solid #f59e0b",
                                fontSize: alarm ? 14 : 11, fontWeight: alarm ? 800 : 600,
                                boxShadow: alarm ? "0 0 18px rgba(239, 68, 68, 0.75)" : "none",
                                animation: pulse ? "ajMentalSlPulse 0.9s ease-in-out infinite" : undefined,
                            }}
                        >
                            <style>{"@keyframes ajMentalSlPulse{0%,100%{opacity:1}50%{opacity:.6}}"}</style>
                            {alarm && <span style={{ fontSize: 18 }}>{"\u26A0"}</span>}
                            <span>{mentalSlDisplayView.text}</span>
                            {canExit && (
                                <button
                                    type="button"
                                    onClick={() => { void runMentalSlExit(); }}
                                    style={{ padding: "4px 12px", borderRadius: 6, border: "1px solid #ffffff", background: "#ffffff", color: "#b91c1c", fontWeight: 800, cursor: "pointer" }}
                                >
                                    {phase === "exit_failed" ? "RETRY EXIT" : "EXIT NOW"}
                                </button>
                            )}
                            {canDismiss && (
                                <button
                                    type="button"
                                    onClick={() => setMentalSlView(null)}
                                    style={{ padding: "4px 10px", borderRadius: 6, border: "1px solid #fecaca", background: "transparent", color: "#ffffff", fontWeight: 700, cursor: "pointer" }}
                                >
                                    OK
                                </button>
                            )}
                        </div>
                    );
                })()}
                {showChartSettings && (
                    <ChartSettingsPanel
                        colors={resolvedCandleColors}
                        onChange={(nextColors) => onCandleColorsChange?.(nextColors)}
                        timezone={resolvedChartTimezone}
                        onTimezoneChange={(tz) => {
                            onChartTimezoneChange?.(tz);
                        }}
                        targetConfirmationEnabled={targetConfirmationEnabled}
                        onTargetConfirmationChange={setTargetConfirmationEnabled}
                        slExecutionMode={slExecutionMode}
                        onSlExecutionModeChange={setSlExecutionMode}
                        trailingEnabled={indicatorTrailingEnabled}
                        trailingAvailable={true}
                        
                        institutionalDashboardEnabled={institutionalDashboardEnabled}
                        onInstitutionalDashboardChange={onInstitutionalDashboardChange}onTrailingChange={setPaperTrailing}
                        targetLotCount={paperLotCount}
                        targetLotAllocation={targetLotAllocation}
                        onTargetLotAllocationChange={(key, value) => setTargetLotAllocation((current) => ({ ...current, [key]: value }))}
                        onSaveTargetLotAllocation={saveTargetLotAllocation}
                        targetLotAllocationLocked={false}
                        completedTargetNumbers={executionPosition?.hitTargets ?? []}
                        onClose={() => setShowChartSettings(false)}
                    
                    backgroundColor={resolvedChartBackground}
                    defaultBackgroundColor={defaultChartBackground}
                    onBackgroundColorChange={handleChartBackgroundChange}
                    onBackgroundReset={administrativeTerminal ? onBackgroundReset : undefined}/>
                )}
				
                {/*==================================================
                    ADD / DELETE ALERT BUTTON (price axis only)
                ==================================================*/}

                <button
                    ref={alertBtnRef}
                    onMouseEnter={() => {
                        alertBtnHoveredRef.current = true;
                    }}
                    onMouseLeave={() => {
                        alertBtnHoveredRef.current = false;
                        if (alertBtnRef.current) {
                            alertBtnRef.current.style.display = "none";
                        }
                    }}
                    onMouseDown={(e) => e.stopPropagation()}
                    onClick={(e) => {

                        e.stopPropagation();

                        const btn = e.currentTarget;

                        alertBtnHoveredRef.current = false;

                        if (btn.dataset.mode === "delete") {

                            if (btn.dataset.alertId) {
                                AlertStore.remove(btn.dataset.alertId);
                            }

                            btn.style.display = "none";

                            return;
                        }

                        const price = alertHoverPriceRef.current;

                        if (price == null || !Number.isFinite(price)) {
                            return;
                        }

                        const y = Number.parseFloat(btn.style.top) || 8;
                        setPriceActionMenu({ price, y });
                        btn.style.display = "none";

                    }}
                    style={{
                        position: "absolute",
                        right: 70,
                        top: 0,
                        display: "none",
                        zIndex: 999,
                        padding: "3px 8px",
                        fontSize: 11,
                        fontWeight: 700,
                        background: "var(--bg-panel)",
                        color: "var(--warning-text)",
                        border: "1px solid var(--border-primary)",
                        borderRadius: 4,
                        cursor: "pointer",
                        boxShadow: "var(--shadow)",
                        whiteSpace: "nowrap"
                    }}
                />

                {/* AJ_PRICE_AXIS_ORDER_MENU_V1 */}
                {priceActionMenu && (
                    <div
                        role="menu"
                        aria-label={`Price actions at ${fmtAlertPrice(priceActionMenu.price)}`}
                        onMouseDown={(event) => event.stopPropagation()}
                        onClick={(event) => event.stopPropagation()}
                        style={{
                            position: "absolute",
                            right: 76,
                            top: Math.min(
                                Math.max(8, priceActionMenu.y),
                                Math.max(8, (chartRef.current?.clientHeight ?? 300) - 230)
                            ),
                            zIndex: 1005,
                            minWidth: 330,
                            display: "flex",
                            flexDirection: "column",
                            gap: 3,
                            padding: 6,
                            border: "1px solid var(--border-primary)",
                            borderRadius: 6,
                            background: "var(--bg-panel)",
                            color: "var(--text-primary)",
                            boxShadow: "var(--shadow)"
                        }}
                    >
                        <div style={{ padding: "3px 6px 6px", fontSize: 10, fontWeight: 800, color: "var(--text-secondary)" }}>
                            PRICE ₹{fmtAlertPrice(priceActionMenu.price)}
                        </div>
                        {(() => {
                            const m = String(symbol || "").match(/^(.+?)\s*(\d{1,2})\s*([A-Za-z]{3})\s*(\d+(?:\.\d+)?)\s*(CE|PE)$/i);
                            const label = m
                                ? `${m[1].trim()} ${m[2]} ${m[3][0].toUpperCase()}${m[3].slice(1).toLowerCase()} ${m[4]} ${m[5].toUpperCase()}`
                                : String(symbol || "");
                            const lot = Number(quickTrade?.lotSize);
                            const qty = Number.isInteger(lot) && lot > 0 ? `${lot} ` : "";
                            const px = fmtAlertPrice(priceActionMenu.price);
                            const off = !quickTrade || quickTrade.tradable === false;
                            return (["BUY", "SELL"] as const).map((side) => (
                                <button key={side} type="button" role="menuitem" disabled={off}
                                    onClick={() => {
                                        if (off) return;
                                        setPriceOrderRequest({ side, orderType: "LIMIT", price: priceActionMenu.price, label: side === "BUY" ? "Buy Limit" : "Sell Limit" });
                                        setPriceActionMenu(null);
                                    }}
                                    style={{ ...priceActionButtonStyle, whiteSpace: "nowrap", color: side === "BUY" ? "#22c55e" : "#ef4444" }}>
                                    {`${side === "BUY" ? "Buy" : "Sell"} ${qty}${label} @ ${px} limit`}
                                </button>
                            ));
                        })()}
                        <div style={{ height: 1, margin: "3px 0", background: "var(--border-primary)" }} />
                        <button type="button" role="menuitem" onClick={() => {
                            const series = candleSeries.current;
                            if (series) {
                                const line = series.createPriceLine({
                                    price: priceActionMenu.price,
                                    color: "#60a5fa",
                                    lineWidth: 1,
                                    lineStyle: 2,
                                    axisLabelVisible: true,
                                    title: "Manual"
                                });
                                manualPriceLinesRef.current.push(line);
                            }
                            setPriceActionMenu(null);
                        }} style={priceActionButtonStyle}>Draw horizontal line</button>
                        <button type="button" role="menuitem" onClick={() => {
                            AlertStore.add({
                                symbol,
                                chartId,
                                timeframe,
                                price: priceActionMenu.price,
                                direction: latestClose != null && priceActionMenu.price < latestClose ? "below" : "above"
                            });
                            setPriceActionMenu(null);
                        }} style={priceActionButtonStyle}>Create Alert</button>
                        <button type="button" onClick={() => setPriceActionMenu(null)} style={{ ...priceActionButtonStyle, color: "var(--text-secondary)" }}>Close</button>
                    </div>
                )}

                {alertCount > 0 && (
                    <button
                        onClick={(e) => {

                            e.stopPropagation();

                            if (
                                window.confirm(
                                    "Delete all " + alertCount + " alert(s) on " + symbol + "?"
                                )
                            ) {
                                AlertStore.getActive(symbol).forEach((a) => {
                                    AlertStore.remove(a.id);
                                });
                            }

                        }}
                        onMouseDown={(e) => e.stopPropagation()}
                        title="Delete all alerts on this symbol"
                        style={{
                            position: "absolute",
                            bottom: 8,
                            right: 40,
                            height: 26,
                            padding: "0 8px",
                            display: "flex",
                            alignItems: "center",
                            gap: 4,
                            background: "var(--bg-panel)",
                            color: "var(--warning-text)",
                            border: "1px solid var(--border-primary)",
                            borderRadius: 4,
                            cursor: "pointer",
                            fontSize: 12,
                            fontWeight: 700,
                            zIndex: 999,
                            boxShadow: "var(--shadow)"
                        }}
                    >
                        {"\uD83D\uDDD1"} {alertCount}
                    </button>
                )}
                {hoverTooltip && (

                    <div
                        style={{
                            position: "absolute",
                            left: hoverTooltip.x + 14,
                            top: hoverTooltip.y + 14,
                            maxWidth: 260,
                            background: "var(--bg-panel)",
                            color: "var(--text-primary)",
                            border: "1px solid var(--border-primary)",
                            borderRadius: 6,
                            padding: "8px 10px",
                            fontSize: 12,
                            lineHeight: 1.4,
                            pointerEvents: "none",
                            zIndex: 1000,
                            boxShadow: "var(--shadow)"
                        }}
                    >
                        {hoverTooltip.text}
                    </div>

                )}

            </div>

            {quickTrade && quickTrade.tradable !== false && (
                <ChartQuickTradePanel
                    symbol={quickTrade.symbol}
                    datasource={quickTrade.datasource}
                    exchange={quickTrade.exchange}
                    brokerSymbol={quickTrade.brokerSymbol}
                    instrumentId={quickTrade.instrumentId}
                    lotSize={quickTrade.lotSize}
                    tickSize={quickTrade.tickSize}
                    accountKey={quickTrade.accountKey}
                    mode={quickTrade.tradeMode ?? null}
                    product={quickTrade.product}
                    tradable={quickTrade.tradable}
                    underlying={quickTrade.underlying}
                    expiry={quickTrade.expiry}
                    strike={quickTrade.strike}
                    optionType={quickTrade.optionType}
                    isOptionChart={quickTrade.isOptionChart}
                    premiumPrice={quickTrade.premiumPrice}
                    priceOrderRequest={priceOrderRequest}
                    onPriceOrderRequestHandled={() => setPriceOrderRequest(null)}
                    onPositionChange={setExecutionPosition}
                />
            )}

            {/*==================================================
                RUNTIME PANEL
            ==================================================*/}

            {institutionalDashboardEnabled && runtimePanel && (

                    <div
                        style={{
                            flex: "0 0 82px",
                            /* AJ_DASHBOARD_VISIBLE_HEIGHT_V1 */
                            background:
                                "var(--bg-panel)",
                            border:
                                "1px solid var(--border-secondary)",
                            borderRadius:
                                6,
                            margin:
                                4,
                            overflow:
                                "hidden",
                            color:
                                "var(--text-primary)",
                            fontSize:
                                11
                        }}
                    >
                        {/*==========================================
                            DASHBOARD TITLE
                        ==========================================*/}

                        <div
                            style={{
								
                                height: 22,
                                display: "flex",
                                alignItems: "center",
                                paddingLeft: 8,
                                fontWeight: 600,
                                color: "var(--success-text)",
                                background: "var(--bg-panel-secondary)",
                                borderBottom: "1px solid var(--border-secondary)"
                            }}
                        >
                            AJ Institutional Dashboard
						
                        </div>
                        
                        {/*==========================================
                            HEADER ROW
                        ==========================================*/}
                        
                        <div
                            style={{
                                display:"grid",
                                gridTemplateColumns:
                                    "1fr 1fr 1.8fr 1fr 1fr 1fr 1fr 1fr 1fr 1fr",
                                height:25,
                                borderBottom:
                                    "1px solid var(--border-secondary)",
                                textAlign:"center"
                            }}
                        >
                        
                            {
                                [
                                    "POSITION",
                                    "DIRECTION",
                                    "OPTION",
                                    "ENTRY",
                                    "SL",
                                    "TP1",
                                    "TP2",
                                    "TP3",
                                    "RE-ENTRY",
                                    "RE-ENTRY SL"
                                ].map(
                        
                                    h=>(
                        
                                        <div
                                            key={h}
                                            style={{
                                                borderRight:"1px solid var(--border-secondary)",
                                                display:"flex",
                                                alignItems:"center",
                                                justifyContent:"center",
                                                fontWeight:400,
                                                color:"var(--text-muted)"
                                            }}
                                        >
                                            {h}
                                        </div>
                        
                                    )
                        
                                )
                            }
                        
                        </div>

                        {/*==========================================
                            VALUE ROW
                        ==========================================*/}
                        
                        <div
                            style={{
                                display:"grid",
                                gridTemplateColumns:
                                    "1fr 1fr 1.8fr 1fr 1fr 1fr 1fr 1fr 1fr 1fr",
                                height:35,
                                alignItems:"center",
                                textAlign:"center",
                                fontWeight:400
                            }}
                        >
                            <div style={{color:"var(--success-text)", fontWeight:700}}>
                                {dashboardView?.position ?? "—"}
                            </div>

                            <div style={{color:"var(--success-text)", fontWeight:700}}>
                                {dashboardView?.direction ?? "—"}
                            </div>

                            <div
                                style={{
                                    color:"var(--warning-text)",
                                    fontWeight:700,
                                    whiteSpace:"normal",
                                    wordBreak:"break-word",
                                    fontSize:10,
                                    lineHeight:"14px"
                                }}
                            >
                                {dashboardView?.option ?? "—"}
                            </div>
                            <div style={{color:"var(--success-text)", fontWeight:700}}>
                                {dashboardView?.entry ?? 0}
                            </div>
                            <div style={{color:"var(--danger-text)", fontWeight:700}}>
                                {dashboardView?.stop ?? 0}
                            </div>

                            <div style={{color:"var(--success-text)", fontWeight:700}}>
                                {dashboardView?.tp1 ?? 0}
                            </div>

                            <div style={{color:"var(--success-text)", fontWeight:700}}>
                                {dashboardView?.tp2 ?? 0}
                            </div>

                            <div style={{color:"var(--success-text)", fontWeight:700}}>
                                {dashboardView?.tp3 ?? 0}
                            </div>

                            <div style={{color:"var(--success-text)", fontWeight:700}}>
                                {dashboardView?.reEntry ?? 0}
                            </div>

                            <div style={{color:"var(--danger-text)", fontWeight:700}}>
                                {dashboardView?.reEntrySL ?? 0}
                            </div>
                        
                        </div>

                    </div>

                )
            }

        </div>

    );

}

