// File : src/store/TerminalIndicatorSettingsStore.ts
import type { ChartIndicators } from "../types/ChartConfig";
import { EMA_DEFAULT_SETTINGS } from "../indicators/EMA";

export type TerminalConfigurableIndicator = Exclude<keyof ChartIndicators, "ajindicator" | "ajspotsniper" | "ema9" | "ema21" | "ema50">;

export interface TerminalIndicatorSettings {
  ema: { fastPeriod: number; slowPeriod: number; volumeSmaPeriod: number; showSignalLabels: boolean };
  vwap: { showBands: boolean; bandMultiplier: number };
  supertrend: { period: number; multiplier: number };
  rsi: { period: number; overbought: number; oversold: number };
  atr: { period: number };
  adx: { period: number; strongTrend: number; weakTrend: number };
}

export const DEFAULT_TERMINAL_INDICATOR_SETTINGS: TerminalIndicatorSettings = {
  ema: { ...EMA_DEFAULT_SETTINGS },
  vwap: { showBands: true, bandMultiplier: 2 },
  supertrend: { period: 7, multiplier: 2.5 },
  rsi: { period: 9, overbought: 75, oversold: 25 },
  atr: { period: 14 },
  adx: { period: 7, strongTrend: 25, weakTrend: 20 },
};

const STORAGE_KEY = "aj-admin-terminal-indicator-settings-v1";
const snapshots = new Map<string, TerminalIndicatorSettings>();
const listeners = new Map<string, Set<() => void>>();

function readSettings(chartId: string): TerminalIndicatorSettings {
  try {
    if (typeof window === "undefined") return DEFAULT_TERMINAL_INDICATOR_SETTINGS;
    const saved = JSON.parse(window.localStorage.getItem(STORAGE_KEY) || "{}") as Record<string, Partial<TerminalIndicatorSettings>>;
    const value = saved[chartId];
    return {
      ema: { ...DEFAULT_TERMINAL_INDICATOR_SETTINGS.ema, ...value?.ema },
      vwap: { ...DEFAULT_TERMINAL_INDICATOR_SETTINGS.vwap, ...value?.vwap },
      supertrend: { ...DEFAULT_TERMINAL_INDICATOR_SETTINGS.supertrend, ...value?.supertrend },
      rsi: { ...DEFAULT_TERMINAL_INDICATOR_SETTINGS.rsi, ...value?.rsi },
      atr: { ...DEFAULT_TERMINAL_INDICATOR_SETTINGS.atr, ...value?.atr },
      adx: { ...DEFAULT_TERMINAL_INDICATOR_SETTINGS.adx, ...value?.adx },
    };
  } catch {
    return DEFAULT_TERMINAL_INDICATOR_SETTINGS;
  }
}

export const TerminalIndicatorSettingsStore = {
  getSnapshot(chartId: string): TerminalIndicatorSettings {
    if (!snapshots.has(chartId)) snapshots.set(chartId, readSettings(chartId));
    return snapshots.get(chartId)!;
  },
  subscribe(chartId: string, listener: () => void) {
    const chartListeners = listeners.get(chartId) ?? new Set<() => void>();
    chartListeners.add(listener);
    listeners.set(chartId, chartListeners);
    return () => {
      chartListeners.delete(listener);
      if (chartListeners.size === 0) listeners.delete(chartId);
    };
  },
  update<K extends keyof TerminalIndicatorSettings>(chartId: string, key: K, patch: Partial<TerminalIndicatorSettings[K]>) {
    const next = { ...this.getSnapshot(chartId), [key]: { ...this.getSnapshot(chartId)[key], ...patch } } as TerminalIndicatorSettings;
    snapshots.set(chartId, next);
    try {
      const stored = JSON.parse(window.localStorage.getItem(STORAGE_KEY) || "{}") as Record<string, TerminalIndicatorSettings>;
      stored[chartId] = next;
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(stored));
    } catch {
      // Current in-memory settings remain usable if browser storage is unavailable.
    }
    listeners.get(chartId)?.forEach(listener => listener());
  },
};
