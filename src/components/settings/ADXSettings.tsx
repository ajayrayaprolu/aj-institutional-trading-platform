import { useSyncExternalStore } from "react";
import { IndicatorSettingsStore } from "../../store/IndicatorSettingsStore";

interface Props { onClose: () => void; }

export default function ADXSettings({ onClose }: Props) {
  const settings = useSyncExternalStore(IndicatorSettingsStore.subscribe, IndicatorSettingsStore.getSnapshot, IndicatorSettingsStore.getSnapshot).adx;
  const field: React.CSSProperties = { width: 82, padding: "7px 9px", borderRadius: 7, border: "1px solid var(--border-primary)", background: "var(--bg-panel)", color: "var(--text-primary)" };
  return <section style={{ minWidth: 260, padding: 16, color: "var(--text-primary)" }}>
    <strong>ADX SETTINGS</strong>
    <p style={{ margin: "8px 0 14px", color: "var(--text-secondary)", fontSize: 12 }}>5-minute starting profile: period 7, strong-trend line 25. ADX period also sets DI length in this implementation.</p>
    {[ ["Period", "period", 2, 100], ["Strong trend", "strongTrend", 1, 99], ["Weak trend", "weakTrend", 1, 98] ].map(([label, key, min, max]) => <label key={String(key)} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, margin: "10px 0", fontSize: 13 }}>
      {label}<input style={field} type="number" min={Number(min)} max={Number(max)} value={settings[key as keyof typeof settings]} onChange={event => IndicatorSettingsStore.update("adx", { [key]: Number(event.target.value) })} />
    </label>)}
    <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 14 }}><button type="button" onClick={onClose}>Close</button></div>
  </section>;
}
