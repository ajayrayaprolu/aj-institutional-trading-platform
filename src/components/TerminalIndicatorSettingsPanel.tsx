// File : src/components/TerminalIndicatorSettingsPanel.tsx
//================================================
// src/components/AJInstitutionalMasterHeader.tsx
//================================================
import { useSyncExternalStore } from "react";
import type { ChartIndicators } from "../types/ChartConfig";
import { TerminalIndicatorSettingsStore, type TerminalConfigurableIndicator } from "../store/TerminalIndicatorSettingsStore";

interface Props {
  chartId: string;
  indicator: TerminalConfigurableIndicator;
  onClose: () => void;
}

const titles: Record<TerminalConfigurableIndicator, string> = {
  ema: "EMA",
  vwap: "VWAP",
  supertrend: "SuperTrend",
  rsi: "RSI",
  atr: "ATR",
  adx: "ADX",
};

const fieldStyle: React.CSSProperties = {
  width: 100,
  boxSizing: "border-box",
  padding: "7px 9px",
  border: "1px solid var(--border-primary)",
  borderRadius: 6,
  color: "var(--text-primary)",
  background: "var(--bg-panel)",
};

export default function TerminalIndicatorSettingsPanel({ chartId, indicator, onClose }: Props) {
  const settings = useSyncExternalStore(
    listener => TerminalIndicatorSettingsStore.subscribe(chartId, listener),
    () => TerminalIndicatorSettingsStore.getSnapshot(chartId),
    () => TerminalIndicatorSettingsStore.getSnapshot(chartId),
  );
  const numberField = (label: string, value: number, min: number, max: number, update: (next: number) => void, step = 1) => (
    <label key={label} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 14, padding: "7px 0", color: "var(--text-primary)", fontSize: 13 }}>
      {label}
      <input type="number" min={min} max={max} step={step} value={value} style={fieldStyle} onChange={event => {
        const next = Number(event.target.value);
        if (Number.isFinite(next)) update(Math.min(max, Math.max(min, next)));
      }} />
    </label>
  );

  const body = (() => {
    switch (indicator as ChartIndicators[keyof ChartIndicators] & TerminalConfigurableIndicator) {
      case "ema":
        return <>
          {numberField("Fast EMA length", settings.ema.fastPeriod, 2, 500, fastPeriod => TerminalIndicatorSettingsStore.update(chartId, "ema", { fastPeriod }))}
          {numberField("Slow EMA length", settings.ema.slowPeriod, 2, 500, slowPeriod => TerminalIndicatorSettingsStore.update(chartId, "ema", { slowPeriod }))}
          {numberField("Volume SMA length", settings.ema.volumeSmaPeriod, 2, 500, volumeSmaPeriod => TerminalIndicatorSettingsStore.update(chartId, "ema", { volumeSmaPeriod }))}
          <label style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 14, padding: "7px 0", color: "var(--text-primary)", fontSize: 13 }}>
            Show signal labels
            <input type="checkbox" checked={settings.ema.showSignalLabels} onChange={event => TerminalIndicatorSettingsStore.update(chartId, "ema", { showSignalLabels: event.target.checked })} />
          </label>
        </>;
      case "vwap":
        return <>
          <p style={{ margin: "0 0 6px", fontSize: 12, color: "var(--text-secondary)" }}>Standard VWAP resets at each IST session open.</p>
          <label style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 14, padding: "7px 0", color: "var(--text-primary)", fontSize: 13 }}>
            Show deviation bands
            <input type="checkbox" checked={settings.vwap.showBands} onChange={event => TerminalIndicatorSettingsStore.update(chartId, "vwap", { showBands: event.target.checked })} />
          </label>
          {numberField("Band multiplier", settings.vwap.bandMultiplier, 0.1, 5, bandMultiplier => TerminalIndicatorSettingsStore.update(chartId, "vwap", { bandMultiplier }), 0.1)}
        </>;
      case "supertrend":
        return <>
          {numberField("ATR period", settings.supertrend.period, 2, 100, period => TerminalIndicatorSettingsStore.update(chartId, "supertrend", { period }))}
          {numberField("Multiplier", settings.supertrend.multiplier, 0.1, 20, multiplier => TerminalIndicatorSettingsStore.update(chartId, "supertrend", { multiplier }), 0.1)}
        </>;
      case "rsi":
        return <>
          {numberField("Period", settings.rsi.period, 2, 100, period => TerminalIndicatorSettingsStore.update(chartId, "rsi", { period }))}
          {numberField("Overbought", settings.rsi.overbought, 51, 99, overbought => TerminalIndicatorSettingsStore.update(chartId, "rsi", { overbought }))}
          {numberField("Oversold", settings.rsi.oversold, 1, 49, oversold => TerminalIndicatorSettingsStore.update(chartId, "rsi", { oversold }))}
        </>;
      case "atr":
        return numberField("Period", settings.atr.period, 2, 100, period => TerminalIndicatorSettingsStore.update(chartId, "atr", { period }));
      case "adx":
        return <>
          {numberField("Period", settings.adx.period, 2, 100, period => TerminalIndicatorSettingsStore.update(chartId, "adx", { period }))}
          {numberField("Strong trend", settings.adx.strongTrend, 1, 99, strongTrend => TerminalIndicatorSettingsStore.update(chartId, "adx", { strongTrend }))}
          {numberField("Weak trend", settings.adx.weakTrend, 1, 98, weakTrend => TerminalIndicatorSettingsStore.update(chartId, "adx", { weakTrend }))}
        </>;
      default:
        return null;
    }
  })();

  return <section role="dialog" aria-label={`${titles[indicator]} settings`} style={{ minWidth: 285, padding: 16, border: "1px solid var(--border-primary)", borderRadius: 10, background: "var(--bg-panel)", color: "var(--text-primary)", boxShadow: "var(--shadow-heavy)" }}>
    <strong>{titles[indicator]} SETTINGS</strong>
    <p style={{ margin: "7px 0 12px", fontSize: 11, lineHeight: 1.5, color: "var(--text-secondary)" }}>Settings are saved for this administrative terminal chart.</p>
    {body}
    <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 12 }}><button type="button" onClick={onClose}>Close</button></div>
  </section>;
}