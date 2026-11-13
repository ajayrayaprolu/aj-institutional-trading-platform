import { useSyncExternalStore } from "react";
import { IndicatorSettingsStore } from "../../store/IndicatorSettingsStore";

interface Props { onClose: () => void; }

export default function SuperTrendSettings({ onClose }: Props) {
  const settings = useSyncExternalStore(IndicatorSettingsStore.subscribe, IndicatorSettingsStore.getSnapshot, IndicatorSettingsStore.getSnapshot).supertrend;
  const field: React.CSSProperties = { width: 82, padding: "7px 9px", borderRadius: 7, border: "1px solid var(--border-primary)", background: "var(--bg-panel)", color: "var(--text-primary)" };
  return <section style={{ minWidth: 260, padding: 16, color: "var(--text-primary)" }}>
    <strong>SUPERTREND SETTINGS</strong>
    <p style={{ margin: "8px 0 14px", color: "var(--text-secondary)", fontSize: 12 }}>1–5 minute starting profile: ATR period 7 and multiplier 2.5. Adjust to your chart timeframe.</p>
    <label style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, margin: "10px 0", fontSize: 13 }}>ATR period<input style={field} type="number" min={2} max={100} value={settings.period} onChange={event => IndicatorSettingsStore.update("supertrend", { period: Number(event.target.value) })} /></label>
    <label style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, margin: "10px 0", fontSize: 13 }}>Multiplier<input style={field} type="number" min={0.1} max={20} step={0.1} value={settings.multiplier} onChange={event => IndicatorSettingsStore.update("supertrend", { multiplier: Number(event.target.value) })} /></label>
    <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 14 }}><button type="button" onClick={onClose}>Close</button></div>
  </section>;
}
