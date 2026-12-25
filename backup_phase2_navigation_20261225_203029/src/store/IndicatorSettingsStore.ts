// File : src/store/IndicatorSettingsStore.ts
import { EMA_DEFAULT_SETTINGS } from "../indicators/EMA";

export interface IndicatorSettings {
  ema: { fastPeriod: number; slowPeriod: number; volumeSmaPeriod: number; showSignalLabels: boolean };
  vwap: { showBands: boolean; bandMultiplier: number };
  rsi: { period: number; overbought: number; oversold: number };
  adx: { period: number; strongTrend: number; weakTrend: number };
  supertrend: { period: number; multiplier: number };
}

export const DEFAULT_INDICATOR_SETTINGS: IndicatorSettings = {
  ema: { ...EMA_DEFAULT_SETTINGS },
  vwap: { showBands: true, bandMultiplier: 2 },
  // RSI(9), 75/25 is the cited 5-minute day-trading profile.
  rsi: { period: 9, overbought: 75, oversold: 25 },
  adx: { period: 7, strongTrend: 25, weakTrend: 20 },
  supertrend: { period: 7, multiplier: 2.5 },
};

const STORAGE_KEY = "aj-indicator-settings-v1";
let current: IndicatorSettings = load();
const listeners = new Set<() => void>();

function bounded(value: unknown, fallback: number, min: number, max: number, integer = true): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  const clamped = Math.max(min, Math.min(max, n));
  return integer ? Math.round(clamped) : clamped;
}

function load(): IndicatorSettings {
  try {
    if (typeof window === "undefined") return DEFAULT_INDICATOR_SETTINGS;
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_INDICATOR_SETTINGS;
    const value = JSON.parse(raw) as Partial<IndicatorSettings>;
    return {
      ema: {
        fastPeriod: bounded(value.ema?.fastPeriod, EMA_DEFAULT_SETTINGS.fastPeriod, 2, 500),
        slowPeriod: bounded(value.ema?.slowPeriod, EMA_DEFAULT_SETTINGS.slowPeriod, 2, 500),
        volumeSmaPeriod: bounded(value.ema?.volumeSmaPeriod, EMA_DEFAULT_SETTINGS.volumeSmaPeriod, 2, 500),
        showSignalLabels: typeof value.ema?.showSignalLabels === "boolean" ? value.ema.showSignalLabels : EMA_DEFAULT_SETTINGS.showSignalLabels,
      },
      vwap: {
        showBands: typeof value.vwap?.showBands === "boolean" ? value.vwap.showBands : true,
        bandMultiplier: bounded(value.vwap?.bandMultiplier, 2, 0.1, 5, false),
      },
      rsi: {
        period: bounded(value.rsi?.period, 9, 2, 100),
        overbought: bounded(value.rsi?.overbought, 75, 51, 99),
        oversold: bounded(value.rsi?.oversold, 25, 1, 49),
      },
      adx: {
        period: bounded(value.adx?.period, 7, 2, 100),
        strongTrend: bounded(value.adx?.strongTrend, 25, 1, 99),
        weakTrend: bounded(value.adx?.weakTrend, 20, 1, 98),
      },
      supertrend: {
        period: bounded(value.supertrend?.period, 7, 2, 100),
        multiplier: bounded(value.supertrend?.multiplier, 2.5, 0.1, 20, false),
      },
    };
  } catch {
    return DEFAULT_INDICATOR_SETTINGS;
  }
}

export const IndicatorSettingsStore = {
  getSnapshot: () => current,
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  update<K extends keyof IndicatorSettings>(key: K, value: Partial<IndicatorSettings[K]>) {
    current = { ...current, [key]: { ...current[key], ...value } };
    try { window.localStorage.setItem(STORAGE_KEY, JSON.stringify(current)); } catch { /* memory state remains usable */ }
    listeners.forEach(listener => listener());
  },
};
