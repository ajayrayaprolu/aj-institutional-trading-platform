//======================================================
// src/indicators/AJSpotSniper/AJSpotSniperSettingsPanel.tsx
// One indicator, two independent parts (like the two SARMA indicators):
//   LEFT  card: SPOT & SMC MENTOR  - index chart   (own on/off switch)
//   RIGHT card: SMC SNIPER         - option chart  (own on/off switch)
// Everything is visible on one screen, grouped side by side. A part that is switched off is greyed out.
//======================================================

import { useSyncExternalStore } from "react";
import type { CSSProperties, ReactNode } from "react";
import { AJSpotSniperSettingsStore } from "./AJSpotSniperSettingsStore";
import SettingsPopupFrame from "../../components/SettingsPopupFrame";
import type { AJSpotSniperSettings } from "./AJSpotSniperTypes";

interface Props {
    chartId: string | number;
    onClose: () => void;
    overlayTop?: number;
}

type NumberKey = {
    [K in keyof AJSpotSniperSettings]: AJSpotSniperSettings[K] extends number ? K : never
}[keyof AJSpotSniperSettings];

type BoolKey = {
    [K in keyof AJSpotSniperSettings]: AJSpotSniperSettings[K] extends boolean ? K : never
}[keyof AJSpotSniperSettings];

const FONT = 11.5;

const cardStyle = (on: boolean): CSSProperties => ({
    border: `1px solid ${on ? "var(--accent, #2f81f7)" : "var(--border-secondary)"}`,
    borderRadius: 8,
    padding: 10,
    background: "var(--bg-secondary, rgba(255,255,255,0.02))",
    display: "flex",
    flexDirection: "column",
    gap: 8,
    minWidth: 0
});
const groupTitle: CSSProperties = {
    fontSize: 10.5, fontWeight: 700, letterSpacing: 0.6, opacity: 0.65, margin: "0 0 5px", textTransform: "uppercase"
};
const grid = (cols: number): CSSProperties => ({
    display: "grid", gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`, gap: "6px 12px"
});
const numWrap: CSSProperties = { display: "flex", flexDirection: "column", gap: 2, fontSize: 11, minWidth: 0 };
const numInput: CSSProperties = {
    width: "100%", boxSizing: "border-box", padding: "3px 6px", fontSize: FONT,
    background: "var(--bg-input, transparent)", color: "var(--text-primary)",
    border: "1px solid var(--border-secondary)", borderRadius: 4
};
const chkRow: CSSProperties = { display: "flex", alignItems: "center", gap: 6, fontSize: FONT, cursor: "pointer", minWidth: 0 };

export default function AJSpotSniperSettingsPanel({
    chartId,
    onClose,
    overlayTop = 166
}: Props) {

    const s = useSyncExternalStore(
        (cb) => AJSpotSniperSettingsStore.subscribe(cb),
        () => AJSpotSniperSettingsStore.get(chartId)
    );

    const Num = (key: NumberKey, label: string, step = 1): ReactNode => (
        <label key={key} style={numWrap}>
            <span style={{ opacity: 0.85, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }} title={label}>{label}</span>
            <input
                type="number"
                step={step}
                value={s[key]}
                style={numInput}
                onChange={(e) => {
                    const v = Number(e.target.value);
                    if (Number.isFinite(v)) AJSpotSniperSettingsStore.set(chartId, { [key]: v });
                }}
            />
        </label>
    );

    const Chk = (key: BoolKey, label: string): ReactNode => (
        <label key={key} style={chkRow}>
            <input
                type="checkbox"
                checked={s[key]}
                onChange={(e) => AJSpotSniperSettingsStore.set(chartId, { [key]: e.target.checked })}
            />
            <span>{label}</span>
        </label>
    );

    const Group = (title: string, children: ReactNode): ReactNode => (
        <div>
            <div style={groupTitle}>{title}</div>
            {children}
        </div>
    );

    const Master = (key: BoolKey, title: string, subtitle: string): ReactNode => (
        <label style={{ display: "flex", alignItems: "center", gap: 10, cursor: "pointer" }}>
            <input
                type="checkbox"
                checked={s[key]}
                style={{ width: 18, height: 18 }}
                onChange={(e) => AJSpotSniperSettingsStore.set(chartId, { [key]: e.target.checked })}
            />
            <span style={{ display: "flex", flexDirection: "column" }}>
                <b style={{ fontSize: 13 }}>{title}</b>
                <span style={{ fontSize: 11, opacity: 0.65 }}>{subtitle}</span>
            </span>
        </label>
    );

    const body = (on: boolean): CSSProperties => ({
        display: "flex", flexDirection: "column", gap: 8,
        opacity: on ? 1 : 0.4, pointerEvents: on ? "auto" : "none"
    });

    return (
        <SettingsPopupFrame
            title="AJ Spot SMC + Sniper"
            subtitle="Spot & SMC Mentor (index chart) + SMC Sniper (option chart) - switch each part on or off"
            top={overlayTop}
            width={1120}
            onClose={onClose}
            onReset={() => AJSpotSniperSettingsStore.reset(chartId)}
        >
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(380px, 1fr))", gap: 10, alignItems: "start" }}>

                {/* ------------------------------ INDEX CHART ------------------------------ */}
                <div style={cardStyle(s.enableSpotMentor)}>
                    {Master("enableSpotMentor", "SPOT & SMC MENTOR", "Index chart: zones, no-trade zone, dashboard + mentor dock")}
                    <div style={body(s.enableSpotMentor)}>
                        {Group("Swing & no-trade zone", (
                            <div style={grid(3)}>
                                {Num("swingLeft", "Swing Left")}
                                {Num("swingRight", "Swing Right")}
                                {Num("zoneMaxAgeBars", "Zone Age (Max Bars)")}
                                {Num("ntzGap", "NTZ Gap (Base Pts)")}
                                {Num("ntzOffset", "NTZ Offset (Pts)")}
                                {Num("ntzMaxWidth", "NTZ Width (Max Pts)")}
                                {Num("ntzDisplayBars", "NTZ Range (Bars)")}
                            </div>
                        ))}
                        {Group("Display", (
                            <div style={grid(2)}>
                                {Chk("showSMCZones", "Show SMC Zones")}
                                {Chk("showMentorDashboard", "Show Mentor Dashboard")}
                            </div>
                        ))}
                    </div>
                </div>

                {/* ------------------------------ OPTION CHART ------------------------------ */}
                <div style={cardStyle(s.enableSniper)}>
                    {Master("enableSniper", "SMC SNIPER", "Option premium chart (3m): entries, SL, T1-T3, trailing")}
                    <div style={body(s.enableSniper)}>
                        {Group("Entry rules", (
                            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                                <div style={grid(2)}>
                                    {Chk("optionBuyerMode", "Option Buyer Mode (no SELL)")}
                                    {Chk("waitForTargetSL", "Wait for Target/SL")}
                                    {Chk("requireAboveAvgVolume", "Above Average Volume")}
                                    {Chk("requireAboveVWAP", "Price Above VWAP")}
                                </div>
                                <div style={grid(3)}>
                                    {Num("obDisplacement", "OB Displacement", 0.1)}
                                    {Num("cooldownBars", "Cooldown Bars")}
                                </div>
                            </div>
                        ))}
                        {Group("Stop-loss, targets & trailing", (
                            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                                <div style={grid(3)}>
                                    {Num("minTargetPoints", "Min Target Pts")}
                                    {Num("niftyMaxSLCap", "Nifty Max SL")}
                                    {Num("sensexMaxSLCap", "Sensex Max SL")}
                                </div>
                                <div style={grid(3)}>
                                    {Chk("useTrailingSL", "Use Trailing SL")}
                                    {Num("trailingATRMult", "Trailing ATR Mult", 0.1)}
                                </div>
                            </div>
                        ))}
                        {Group("Re-entry (AJ extension) & display", (
                            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                                <div style={grid(2)}>
                                    {Chk("enableReEntry", "Enable Re-Entry (pullback)")}
                                    {Chk("showFVGOB", "Show FVG / OB Zones")}
                                </div>
                                <div style={grid(3)}>
                                    {Num("maxReEntries", "Max Re-Entries")}
                                    {Num("reEntryCooldownBars", "Re-Entry Cooldown")}
                                    {Num("reEntryWindowBars", "Re-Entry Window")}
                                </div>
                            </div>
                        ))}
                    </div>
                </div>
            </div>
        </SettingsPopupFrame>
    );
}
