// File : src/components/settings/VWAPSettings.tsx
import { useSyncExternalStore } from "react";
import { IndicatorSettingsStore } from "../../store/IndicatorSettingsStore";

interface Props { onClose: () => void }

const field: React.CSSProperties = {
  width: 88,
  padding: "7px 9px",
  borderRadius: 7,
  border: "1px solid var(--border-primary)",
  background: "var(--bg-panel)",
  color: "var(--text-primary)",
};

export default function VWAPSettings({ onClose }: Props) {
  const settings = useSyncExternalStore(IndicatorSettingsStore.subscribe, IndicatorSettingsStore.getSnapshot, IndicatorSettingsStore.getSnapshot).vwap;
  return <section style={{ minWidth: 280, padding: 16, color: "var(--text-primary)" }}>
    <strong>VWAP SETTINGS</strong>
    <p style={{ margin: "8px 0 14px", color: "var(--text-secondary)", fontSize: 12 }}>Standard VWAP resets at each IST session open. Momentum intraday setup uses ±2 standard-deviation bands.</p>
    <label style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, margin: "10px 0", fontSize: 13 }}>
      Show deviation bands
      <input type="checkbox" checked={settings.showBands} onChange={event => IndicatorSettingsStore.update("vwap", { showBands: event.target.checked })} />
    </label>
    <label style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, margin: "10px 0", fontSize: 13 }}>
      Band multiplier
      <input type="number" min={0.1} max={5} step={0.1} value={settings.bandMultiplier} style={field} onChange={event => {
        const next = Number(event.target.value);
        if (Number.isFinite(next)) IndicatorSettingsStore.update("vwap", { bandMultiplier: Math.max(0.1, Math.min(5, next)) });
      }} />
    </label>
    <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 14 }}><button type="button" onClick={onClose}>Close</button></div>
  </section>;
}
