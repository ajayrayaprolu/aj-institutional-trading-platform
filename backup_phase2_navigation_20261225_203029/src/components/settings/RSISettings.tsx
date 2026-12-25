// File : src/components/settings/RSISettings.tsx
import { useSyncExternalStore } from "react";
import { IndicatorSettingsStore } from "../../store/IndicatorSettingsStore";

interface Props { onClose: () => void; }

export default function RSISettings({ onClose }: Props) {
  const settings = useSyncExternalStore(IndicatorSettingsStore.subscribe, IndicatorSettingsStore.getSnapshot, IndicatorSettingsStore.getSnapshot).rsi;
  const field: React.CSSProperties = { width: 82, padding: "7px 9px", borderRadius: 7, border: "1px solid var(--border-primary)", background: "var(--bg-panel)", color: "var(--text-primary)" };
  return <section style={{ minWidth: 260, padding: 16, color: "var(--text-primary)" }}>
    <strong>RSI SETTINGS</strong>
    <p style={{ margin: "8px 0 14px", color: "var(--text-secondary)", fontSize: 12 }}>Saved across AlgoHome and chart terminals. 5-minute day-trading preset: RSI 9, 75/25.</p>
    {[ ["Period", "period", 2, 100], ["Overbought", "overbought", 51, 99], ["Oversold", "oversold", 1, 49] ].map(([label, key, min, max]) => <label key={String(key)} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, margin: "10px 0", fontSize: 13 }}>
      {label}<input style={field} type="number" min={Number(min)} max={Number(max)} value={settings[key as keyof typeof settings]} onChange={event => IndicatorSettingsStore.update("rsi", { [key]: Number(event.target.value) })} />
    </label>)}
    <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 14 }}><button type="button" onClick={onClose}>Close</button></div>
  </section>;
}
