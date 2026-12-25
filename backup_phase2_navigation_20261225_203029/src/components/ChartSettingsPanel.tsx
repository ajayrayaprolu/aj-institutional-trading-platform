//======================================
// src/components/ChartSettingsPanel.tsx
// Per-chart candle color settings
//======================================

import { useState } from "react";
import type { CandleColors } from "../types/ChartConfig";

const DEFAULT_CANDLE_COLORS: CandleColors = {
  upColor: "#26a69a",
  downColor: "#ef5350",
  borderUpColor: "#26a69a",
  borderDownColor: "#ef5350",
  wickUpColor: "#26a69a",
  wickDownColor: "#ef5350"
};

const DEFAULT_CHART_BACKGROUND = "#040428";

const DEFAULT_CHART_TIMEZONE = "Asia/Kolkata";

const SUPPORTED_TIMEZONES: { value: string; label: string }[] = [
  { value: "Asia/Kolkata", label: "(UTC+05:30) Kolkata / IST" },
  { value: "Etc/UTC", label: "(UTC+00:00) UTC" },
  { value: "Asia/Dubai", label: "(UTC+04:00) Dubai" },
  { value: "Asia/Singapore", label: "(UTC+08:00) Singapore" },
  { value: "Asia/Hong_Kong", label: "(UTC+08:00) Hong Kong" },
  { value: "Asia/Tokyo", label: "(UTC+09:00) Tokyo" },
  { value: "Europe/London", label: "(UTC+00:00/+01:00) London" },
  { value: "America/New_York", label: "(UTC-05:00/-04:00) New York" }
];

interface Props {
  institutionalDashboardEnabled?: boolean;
  onInstitutionalDashboardChange?: (enabled: boolean) => void;
  colors?: CandleColors;
  onChange: (colors: CandleColors) => void;
  timezone?: string;
  onTimezoneChange?: (timezone: string) => void;
  backgroundColor?: string;
  defaultBackgroundColor?: string;
  onBackgroundColorChange?: (color: string) => void;
  onBackgroundReset?: () => void;
  targetConfirmationEnabled?: boolean;
  onTargetConfirmationChange?: (enabled: boolean) => void;
  slExecutionMode?: "positional" | "mental";
  onSlExecutionModeChange?: (mode: "positional" | "mental") => void;
  trailingEnabled?: boolean;
  trailingAvailable?: boolean;
  onTrailingChange?: (enabled: boolean) => void;
  targetLotCount?: number;
  targetLotAllocation?: { tp1: number; tp2: number; tp3: number };
  onTargetLotAllocationChange?: (key: "tp1" | "tp2" | "tp3", value: number) => void;
  onSaveTargetLotAllocation?: () => void;
  targetLotAllocationLocked?: boolean;
  completedTargetNumbers?: number[];
  onClose: () => void;
}

function ColorRow({
  label,
  upValue,
  downValue,
  onUpChange,
  onDownChange
}: {
  label: string;
  upValue: string;
  downValue: string;
  onUpChange: (v: string) => void;
  onDownChange: (v: string) => void;
}) {
  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        padding: "8px 0",
        borderBottom: "1px solid var(--border-secondary)"
      }}
    >
      <span
        style={{
          fontSize: 13,
          fontWeight: 600,
          color: "var(--text-primary)"
        }}
      >
        {label}
      </span>

      <div style={{ display: "flex", gap: 8 }}>
        <input
          type="color"
          value={upValue}
          onChange={(e) => onUpChange(e.target.value)}
          title="Up color"
          style={{
            width: 32,
            height: 26,
            border: "1px solid var(--border-primary)",
            borderRadius: 4,
            cursor: "pointer",
            background: "none",
            padding: 0
          }}
        />
        <input
          type="color"
          value={downValue}
          onChange={(e) => onDownChange(e.target.value)}
          title="Down color"
          style={{
            width: 32,
            height: 26,
            border: "1px solid var(--border-primary)",
            borderRadius: 4,
            cursor: "pointer",
            background: "none",
            padding: 0
          }}
        />
      </div>
    </div>
  );
}

export default function ChartSettingsPanel({
  colors,
  onChange,
  timezone,
  onTimezoneChange,
  backgroundColor,
  defaultBackgroundColor,
  onBackgroundColorChange,
  onBackgroundReset,
  targetConfirmationEnabled = true,
  onTargetConfirmationChange,
  slExecutionMode = "positional",
  onSlExecutionModeChange,
  trailingEnabled = false,
  trailingAvailable = false,
  onTrailingChange,
  
  institutionalDashboardEnabled = true,
  onInstitutionalDashboardChange,onClose
}: Props) {

  const current: CandleColors = colors ?? DEFAULT_CANDLE_COLORS;
  const currentTimezone: string = timezone ?? DEFAULT_CHART_TIMEZONE;
  const resetBackgroundColor = defaultBackgroundColor ?? DEFAULT_CHART_BACKGROUND;
  const currentBackgroundColor = backgroundColor ?? resetBackgroundColor;
  // AJ_TP_ALLOCATION_UI_RESTORE_V1
  const [targetWeights, setTargetWeights] = useState(() => {
    try {
      const raw = window.localStorage.getItem("aj-paper-tp-allocation-weights");
      const parsed = raw ? JSON.parse(raw) : null;
      return {
        tp1: Number.isInteger(parsed?.tp1) && parsed.tp1 >= 1 ? parsed.tp1 : 2,
        tp2: Number.isInteger(parsed?.tp2) && parsed.tp2 >= 1 ? parsed.tp2 : 1,
        tp3: Number.isInteger(parsed?.tp3) && parsed.tp3 >= 1 ? parsed.tp3 : 1
      };
    } catch {
      return { tp1: 2, tp2: 1, tp3: 1 };
    }
  });
  const [weightsSaved, setWeightsSaved] = useState(false);
  const saveTargetWeights = () => {
    try {
      if ([targetWeights.tp1, targetWeights.tp2, targetWeights.tp3].some((value) => !Number.isInteger(value) || value < 1)) {
        setWeightsSaved(false);
        return;
      }
      window.localStorage.setItem("aj-paper-tp-allocation-weights", JSON.stringify(targetWeights));
      // AJ_TP_ALLOCATION_PREFERENCES_EVENT_V1
      window.dispatchEvent(new CustomEvent("aj:tp-allocation-preferences-updated", { detail: targetWeights }));
      setWeightsSaved(true);
    } catch {
      setWeightsSaved(false);
    }
  };


  function update(partial: Partial<CandleColors>) {
    onChange({ ...current, ...partial });
  }

  return (
    <div
      style={{
        position: "absolute",
        bottom: 40,
        right: 8,
        width: 320,
        background: "var(--bg-modal)",
        border: "1px solid var(--border-primary)",
        borderRadius: 6,
        boxShadow: "var(--shadow-heavy)",
        zIndex: 9999,
        display: "flex",
        flexDirection: "column",
        maxHeight: "calc(100% - 48px)",
        overflow: "hidden"
      }}
      onClick={(e) => e.stopPropagation()}
    >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          padding: "10px 12px",
          borderBottom: "1px solid var(--border-primary)",
          background: "var(--bg-panel)"
        }}
      >
        <span style={{ fontSize: 13, fontWeight: 700, color: "var(--text-heading)" }}>
          Chart Settings
        </span>
        <button
          onClick={onClose}
          style={{
            background: "transparent",
            border: "none",
            color: "var(--text-muted)",
            cursor: "pointer",
            fontSize: 16
          }}
        >
          ✕
        </button>
      </div>

      <div style={{ padding: "6px 12px", overflowY: "auto", flex: "1 1 auto", minHeight: 0, overscrollBehavior: "contain" }}>
        <div data-aj-patch="AJ_GLOBAL_INSTITUTIONAL_DASHBOARD_TOGGLE_V2" style={{ padding: "9px 0", borderBottom: "1px solid var(--border-secondary)" }}>
          <label style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, cursor: "pointer", color: "var(--text-primary)", fontSize: 12, fontWeight: 600 }}>
            <span>
              AJ Institutional Dashboard
              <span style={{ display: "block", color: "var(--text-muted)", fontSize: 10, fontWeight: 400, marginTop: 3 }}>Show compatible indicator signals below this chart</span>
            </span>
            <input type="checkbox" checked={institutionalDashboardEnabled} onChange={(event) => onInstitutionalDashboardChange?.(event.target.checked)} aria-label="AJ Institutional Dashboard" />
          </label>
        </div>        <div style={{ fontSize: 10, fontWeight: 700, color: "var(--text-muted)", textTransform: "uppercase", letterSpacing: "0.05em", padding: "6px 0 2px" }}>Execution Protection</div>
        <div data-aj-patch="AJ_TP_ALLOCATION_UI_RESTORE_V1" style={{ padding: "8px 0", borderBottom: "1px solid var(--border-secondary)" }}>
          <div style={{ fontSize: 12, fontWeight: 600, color: "var(--text-primary)", marginBottom: 3 }}>Target allocation preferences</div>
          <div style={{ fontSize: 10, color: "var(--text-muted)", marginBottom: 7 }}>Default 2:1:1. Adjust the relative lot weights; actual integer lot quantities are calculated for each position.</div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: 8 }}>
            {(["tp1", "tp2", "tp3"] as const).map((key) => (
              <label key={key} htmlFor={`aj-${key}-weight`} style={{ display: "flex", flexDirection: "column", gap: 4, minWidth: 0, fontSize: 11, color: "var(--text-primary)", fontWeight: 600 }}>
                {key.toUpperCase()}
                <input id={`aj-${key}-weight`} type="number" min={1} max={100} step={1} value={targetWeights[key]} onChange={(event) => { setTargetWeights((current) => ({ ...current, [key]: Math.min(100, Math.max(1, Math.trunc(Number(event.target.value) || 1))) })); setWeightsSaved(false); }} style={{ boxSizing: "border-box", width: "100%", minWidth: 0, padding: "7px 9px", border: "1px solid var(--border-primary)", borderRadius: 18, background: "var(--bg-panel)", color: "var(--text-primary)", fontSize: 12 }} />
              </label>
            ))}
          </div>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, marginTop: 8 }}>
            <span style={{ fontSize: 11, color: "var(--text-primary)", fontWeight: 600 }}>Allocation ratio</span>
            <span style={{ fontSize: 16, color: "#008037", fontWeight: 700, fontVariantNumeric: "tabular-nums" }}>{targetWeights.tp1} : {targetWeights.tp2} : {targetWeights.tp3}</span>
          </div>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "flex-end", gap: 8, marginTop: 8 }}>
            {weightsSaved && <span style={{ fontSize: 10, color: "#16a34a", fontWeight: 600 }}>Saved</span>}
            <button type="button" onClick={saveTargetWeights} disabled={targetWeights.tp1 + targetWeights.tp2 + targetWeights.tp3 <= 0} style={{ border: "1px solid var(--border-primary)", borderRadius: 5, padding: "6px 12px", background: "#14532d", color: "#bbf7d0", cursor: "pointer", fontSize: 11, fontWeight: 700 }}>Save preferences</button>
          </div>
        </div>
<div data-aj-patch="AJ_CHART_RISK_DRAG_TRAILING_V1" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, padding: "8px 0", borderBottom: "1px solid var(--border-secondary)" }}>
          <div><div style={{ fontSize: 12, fontWeight: 600, color: "var(--text-primary)" }}>Trailing SL</div><div style={{ fontSize: 10, color: "var(--text-muted)" }}>Automatically move the armed SL pill to the indicator suggested trailing price</div></div>
          <button type="button" disabled={!trailingAvailable} aria-pressed={trailingEnabled} onClick={() => onTrailingChange?.(!trailingEnabled)} title={trailingAvailable ? "Enable or disable indicator-driven trailing SL" : "Toggle is available at all times; trailing activates when an armed Paper SL exists"} style={{ border: "1px solid var(--border-primary)", borderRadius: 4, padding: "4px 9px", background: trailingEnabled ? "#14532d" : "#7f1d1d", color: trailingEnabled ? "#bbf7d0" : "#fecaca", opacity: trailingAvailable ? 1 : 0.5, cursor: trailingAvailable ? "pointer" : "not-allowed", fontSize: 11, fontWeight: 700 }}>{trailingEnabled ? "ON" : "OFF"}</button>
        </div>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, padding: "8px 0", borderBottom: "1px solid var(--border-secondary)" }}>
          <div><div style={{ fontSize: 12, fontWeight: 600, color: "var(--text-primary)" }}>Target Confirmation</div><div style={{ fontSize: 10, color: "var(--text-muted)" }}>Ask before arming a dragged TP/SL</div></div>
          <button type="button" aria-pressed={targetConfirmationEnabled} onClick={() => onTargetConfirmationChange?.(!targetConfirmationEnabled)} style={{ border: "1px solid var(--border-primary)", borderRadius: 4, padding: "4px 9px", background: targetConfirmationEnabled ? "var(--bg-panel)" : "#14532d", color: targetConfirmationEnabled ? "var(--text-primary)" : "#bbf7d0", cursor: "pointer", fontSize: 11, fontWeight: 700 }}>{targetConfirmationEnabled ? "ON" : "OFF"}</button>
        </div>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, padding: "8px 0", borderBottom: "1px solid var(--border-secondary)" }}>
          <div><div style={{ fontSize: 12, fontWeight: 600, color: "var(--text-primary)" }}>SL Psychology</div><div style={{ fontSize: 10, color: "var(--text-muted)" }}>Mental: if you do not place the SL pill, the indicator SL is watched on candle closes (1st close warns, 2nd close exits). A placed SL pill always works as a normal SL.</div></div>
          <div style={{ display: "flex", gap: 4 }}>
            <button type="button" aria-pressed={slExecutionMode === "positional"} onClick={() => onSlExecutionModeChange?.("positional")} style={{ border: "1px solid var(--border-primary)", borderRadius: 4, padding: "4px 6px", background: slExecutionMode === "positional" ? "#14532d" : "var(--bg-panel)", color: slExecutionMode === "positional" ? "#bbf7d0" : "var(--text-primary)", cursor: "pointer", fontSize: 10, fontWeight: 700 }}>Positional</button>
            <button type="button" aria-pressed={slExecutionMode === "mental"} onClick={() => onSlExecutionModeChange?.("mental")} style={{ border: "1px solid var(--border-primary)", borderRadius: 4, padding: "4px 6px", background: slExecutionMode === "mental" ? "#14532d" : "var(--bg-panel)", color: slExecutionMode === "mental" ? "#bbf7d0" : "var(--text-primary)", cursor: "pointer", fontSize: 10, fontWeight: 700 }}>Mental</button>
          </div>
        </div>

        <div
          style={{
            fontSize: 10,
            fontWeight: 700,
            color: "var(--text-muted)",
            textTransform: "uppercase",
            letterSpacing: "0.05em",
            padding: "6px 0 2px"
          }}
        >
          Candles
        </div>

        <ColorRow
          label="Body"
          upValue={current.upColor}
          downValue={current.downColor}
          onUpChange={(v) => update({ upColor: v })}
          onDownChange={(v) => update({ downColor: v })}
        />

        <ColorRow
          label="Borders"
          upValue={current.borderUpColor}
          downValue={current.borderDownColor}
          onUpChange={(v) => update({ borderUpColor: v })}
          onDownChange={(v) => update({ borderDownColor: v })}
        />

        <ColorRow
          label="Wick"
          upValue={current.wickUpColor}
          downValue={current.wickDownColor}
          onUpChange={(v) => update({ wickUpColor: v })}
          onDownChange={(v) => update({ wickDownColor: v })}
        />

        {/* AJ_CHART_BACKGROUND_PICKER_V3 */}
        <div
          className="aj-chart-background-row"
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 12,
            padding: "8px 0",
            borderBottom: "1px solid var(--border-secondary)"
          }}
        >
          <span style={{
            fontSize: 13,
            fontWeight: 600,
            color: "var(--text-primary)"
          }}>
            Background
          </span>

          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <input
              type="color"
              value={currentBackgroundColor}
              onChange={(e) => onBackgroundColorChange?.(e.target.value)}
              title="Chart background color"
              aria-label="Chart background color"
              style={{
                width: 38,
                height: 28,
                border: "1px solid var(--border-primary)",
                borderRadius: 4,
                cursor: "pointer",
                background: "none",
                padding: 0
              }}
            />
            <span style={{
              fontSize: 10,
              fontWeight: 700,
              color: "var(--text-muted)",
              fontFamily: "monospace"
            }}>
              {currentBackgroundColor.toUpperCase()}
            </span>
          </div>
        </div>

        <div
          style={{
            fontSize: 10,
            fontWeight: 700,
            color: "var(--text-muted)",
            textTransform: "uppercase",
            letterSpacing: "0.05em",
            padding: "10px 0 2px"
          }}
        >
          Time Zone
        </div>

        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            padding: "8px 0",
            borderBottom: "1px solid var(--border-secondary)"
          }}
        >
          <span
            style={{
              fontSize: 13,
              fontWeight: 600,
              color: "var(--text-primary)"
            }}
          >
            Chart time zone
          </span>

          <select
            value={currentTimezone}
            onChange={(e) => onTimezoneChange?.(e.target.value)}
            style={{
              flex: "0 0 auto",
              maxWidth: 170,
              background: "var(--bg-panel-secondary)",
              color: "var(--text-primary)",
              border: "1px solid var(--border-primary)",
              borderRadius: 4,
              padding: "4px 6px",
              fontSize: 12,
              cursor: "pointer"
            }}
          >
            {SUPPORTED_TIMEZONES.map((tz) => (
              <option key={tz.value} value={tz.value}>
                {tz.label}
              </option>
            ))}
          </select>
        </div>

        <div style={{ padding: "10px 0" }}>
          <button
            onClick={() => {
              onChange(DEFAULT_CANDLE_COLORS);
              if (onBackgroundReset) onBackgroundReset();
              else onBackgroundColorChange?.(resetBackgroundColor);
            }}
            style={{
              width: "100%",
              padding: "7px 0",
              background: "var(--bg-panel-secondary)",
              color: "var(--text-primary)",
              border: "1px solid var(--border-primary)",
              borderRadius: 4,
              cursor: "pointer",
              fontSize: 12,
              fontWeight: 600
            }}
          >
            Reset to Defaults
          </button>
        </div>
      </div>
    </div>
  );
}
