//======================================================
// src/indicators/AJSpotSniper/AJSpotMentorDock.tsx
// AJ SPOT MENTOR dashboard for the right-side information panel
// (same column as Debug / AJ Advisory / Scanner / Alerts).
// Shows: market mood, mentor advice, best CE / PE strike,
// timeframe rule (+ spot gate and sniper stats on option charts).
// Follows the active chart; chips let you pin another chart.
//======================================================

import { useState } from "react";
import type { CSSProperties } from "react";
import { useAJSpotMentorEntries } from "./AJSpotMentorStore";

interface Props {
    activeChartId: string;
}

function moodColor(mood: string): string {
    if (mood.startsWith("BULLISH")) return "#00c853";
    if (mood.startsWith("BEARISH")) return "#ff5252";
    return "#ffab00";
}

const rowStyle: CSSProperties = {
    display: "flex",
    justifyContent: "space-between",
    alignItems: "flex-start",
    gap: 12,
    padding: "5px 14px",
    fontSize: 12
};

const labelStyle: CSSProperties = {
    color: "var(--text-secondary)",
    flexShrink: 0
};

const valueStyle: CSSProperties = {
    textAlign: "right",
    fontWeight: 600,
    color: "var(--text-primary)"
};

function Row({ label, value, color }: { label: string; value: string; color?: string }) {
    return (
        <div style={rowStyle}>
            <span style={labelStyle}>{label}</span>
            <span style={color ? { ...valueStyle, color } : valueStyle}>{value}</span>
        </div>
    );
}

export default function AJSpotMentorDock({ activeChartId }: Props) {

    const entries = useAJSpotMentorEntries();
    const [pinned, setPinned] = useState<string | null>(null);

    if (entries.length === 0) return null;

    const newest = [...entries].sort((a, b) => b.updatedAt - a.updatedAt)[0];
    const sel =
        (pinned ? entries.find(e => e.chartId === pinned) : undefined) ??
        entries.find(e => e.chartId === activeChartId) ??
        newest;

    if (!sel) return null;
    const d = sel.dashboard;

    return (
        <div
            style={{
                width: "100%",
                boxSizing: "border-box",
                background: "var(--bg-panel)",
                border: "1px solid var(--border-primary)",
                borderRadius: 8,
                marginTop: 10,
                flexShrink: 0,
                overflow: "hidden",
                fontFamily: "inherit"
            }}
        >
            <div
                style={{
                    padding: "10px 14px",
                    fontWeight: 700,
                    fontSize: 13,
                    color: "var(--text-heading)",
                    background: "var(--bg-panel-secondary)",
                    borderBottom: "1px solid var(--border-primary)",
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    gap: 8
                }}
            >
                <span>{"\uD83E\uDDE0"} AJ Spot Mentor</span>
                <span style={{ fontSize: 11, fontWeight: 500, color: "var(--text-secondary)" }}>
                    {sel.symbol} {"\u00B7"} {sel.timeframe}
                </span>
            </div>

            {entries.length > 1 && (
                <div style={{ display: "flex", flexWrap: "wrap", gap: 4, padding: "6px 14px 0" }}>
                    {entries.map(e => (
                        <button
                            key={e.chartId}
                            type="button"
                            onClick={() => setPinned(e.chartId === pinned ? null : e.chartId)}
                            style={{
                                cursor: "pointer",
                                fontSize: 10,
                                padding: "2px 6px",
                                borderRadius: 10,
                                border: "1px solid var(--border-primary)",
                                background: e.chartId === sel.chartId ? "var(--accent-bg)" : "transparent",
                                color: "var(--text-primary)"
                            }}
                        >
                            {e.symbol} {e.timeframe}
                        </button>
                    ))}
                </div>
            )}

            <div style={{ padding: "6px 0" }}>
                <Row label="Market Mood" value={d.marketMood} color={moodColor(d.marketMood)} />
                <Row label="Mentor Advice" value={d.mentorAdvice} />
                <Row label="Best CE Strike" value={d.bestCE} color="#00c853" />
                <Row label="Best PE Strike" value={d.bestPE} color="#ff5252" />
                <Row
                    label="Strikes from spot"
                    value={d.spotPrice > 0 ? `${d.spotPrice.toFixed(2)} \u00B7 step ${d.strikeStep}` : "-"}
                />
                <Row label="Timeframe Rule" value={d.timeframeRule} />
                {d.scope === "PREMIUM" && (
                    <>
                        <Row label="Spot Gate" value={d.gate} />
                        <Row label="Sniper" value={d.stats} />
                    </>
                )}
            </div>
        </div>
    );
}
