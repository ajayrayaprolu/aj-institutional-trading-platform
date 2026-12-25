// File : src/components/settings/EMASettings.tsx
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

export default function EMASettings({ onClose }: Props) {
  const settings = useSyncExternalStore(IndicatorSettingsStore.subscribe, IndicatorSettingsStore.getSnapshot, IndicatorSettingsStore.getSnapshot).ema;
  const numberField = (label: string, key: "fastPeriod" | "slowPeriod" | "volumeSmaPeriod", min: number, max: number) => (
    <label key={key} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, margin: "10px 0", fontSize: 13 }}>
      {label}
      <input type="number" min={min} max={max} value={settings[key]} style={field} onChange={event => {
        const next = Number(event.target.value);
        if (Number.isFinite(next)) IndicatorSettingsStore.update("ema", { [key]: Math.max(min, Math.min(max, next)) });
      }} />
    </label>
  );
  return <section style={{ minWidth: 280, padding: 16, color: "var(--text-primary)" }}>
    <strong>EMA 9/21 SETTINGS</strong>
    {numberField("Fast EMA 9 length", "fastPeriod", 2, 500)}
    {numberField("Slow EMA 21 length", "slowPeriod", 2, 500)}
    {numberField("Volume SMA length", "volumeSmaPeriod", 2, 500)}
    <label style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, margin: "10px 0", fontSize: 13 }}>
      Show signal labels
      <input type="checkbox" checked={settings.showSignalLabels} onChange={event => IndicatorSettingsStore.update("ema", { showSignalLabels: event.target.checked })} />
    </label>
    <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 14 }}><button type="button" onClick={onClose}>Close</button></div>
  </section>;
}
