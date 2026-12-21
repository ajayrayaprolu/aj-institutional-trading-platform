//=================================================================================================================
// src/components/ChartModeSwitches.tsx
// AJ_MODE_SWITCHES_V1: Paper / Quick switches for the broker of the SELECTED chart tile.
// Same API and rules as the switches on AlgoHome: PATCH /api/execution/gate, one mode at a time, turning a mode ON
// is blocked outside market hours, turning Quick ON asks for confirmation.
//===================================================================================================================
import { useEffect, useRef, useState } from "react";
import { getClientMarketSession } from "../utils/MarketSession";
import type { ExecutionModeStatus } from "../utils/useExecutionMode";
import { modeBrokerKey } from "../utils/modeBrokerKey";

export default function ChartModeSwitches({
  broker,
  status,
  exchange = "NSE",
  lightTheme = false,
  variant = "toolbar",
}: {
  broker: string;
  status: ExecutionModeStatus;
  exchange?: string;
  lightTheme?: boolean;
  variant?: "toolbar" | "nav";
}) {
  const key = modeBrokerKey(broker);
  const isNav = variant === "nav";
  const [saving, setSaving] = useState<"quick" | "paper" | null>(null);
  const [note, setNote] = useState("");
  const [notePos, setNotePos] = useState({ top: 0, left: 8 });
  const wrapRef = useRef<HTMLSpanElement | null>(null);
  const noteTimer = useRef<number | null>(null);

  useEffect(() => () => {
    if (noteTimer.current !== null) window.clearTimeout(noteTimer.current);
  }, []);

  if (!key) return null;

  const session = getClientMarketSession(exchange);

  const flash = (text: string) => {
    const rect = wrapRef.current?.getBoundingClientRect();
    if (rect) setNotePos({ top: rect.bottom + 6, left: Math.max(8, Math.min(rect.left, window.innerWidth - 340)) });
    setNote(text);
    if (noteTimer.current !== null) window.clearTimeout(noteTimer.current);
    noteTimer.current = window.setTimeout(() => setNote(""), 4500);
  };

  const setMode = async (mode: "quick" | "paper") => {
    if (saving !== null) return;
    const quick = mode === "quick" ? !status.quickEnabled : false;
    const paper = mode === "paper" ? !status.paperEnabled : false;
    const turningOn = mode === "quick" ? quick : paper;
    const sessionNow = getClientMarketSession(exchange);
    if (!sessionNow.isOpen && turningOn) {
      flash(sessionNow.message);
      return;
    }
    if (mode === "quick" && quick) {
      const label = key.toUpperCase();
      if (!window.confirm(`Turn ON Quick Trade for ${label}?\n\nBuy / Sell on ${label} charts will send REAL orders to your broker (each order still asks for confirmation).`)) return;
    }
    setSaving(mode);
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 8_000);
    try {
      const response = await fetch("/api/execution/gate", {
        method: "PATCH",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ broker: key, accountKey: "primary", mode, enabled: mode === "quick" ? quick : paper }),
        signal: controller.signal,
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || payload?.success === false) throw new Error(payload?.message || `HTTP ${response.status}`);
      window.dispatchEvent(new CustomEvent("aj:execution-mode-changed", { detail: { broker: key } }));
      flash(quick ? `${key.toUpperCase()} · Quick Trade ON · live orders require explicit confirmation.`
        : paper ? `${key.toUpperCase()} · Paper Trade ON · orders are simulated locally.`
        : `${key.toUpperCase()} · Quick Trade and Paper Trade are OFF`);
    } catch (error) {
      flash(controller.signal.aborted
        ? "Trade mode service did not respond. Check the backend, then retry."
        : error instanceof Error ? error.message : "Could not save trade mode.");
    } finally {
      window.clearTimeout(timeout);
      setSaving(null);
    }
  };

  const renderSwitch = (mode: "quick" | "paper") => {
    const value = mode === "quick" ? status.quickEnabled : status.paperEnabled;
    const accent = mode === "quick" ? "#16a34a" : "#0891b2";
    const unavailable = !status.available && !status.loading;
    const disabled = saving !== null || status.loading || unavailable || (!session.isOpen && !value);
    const label = mode === "quick" ? "Quick" : "Paper";
    const title = unavailable ? "Trade mode is unavailable for this broker."
      : saving ? "Saving trade mode…"
      : !session.isOpen && !value ? session.message
      : mode === "quick" ? `${key.toUpperCase()} Quick Trade: ${value ? "ON (live orders)" : "OFF"}`
      : `${key.toUpperCase()} Paper Trade: ${value ? "ON (simulated)" : "OFF"}`;
    return (
      <button
        type="button"
        role="switch"
        aria-checked={value}
        aria-label={`${key.toUpperCase()} ${mode === "quick" ? "Quick Trade live execution" : "Paper Trade simulation"}`}
        disabled={disabled}
        onClick={() => void setMode(mode)}
        title={title}
        style={{
          display: "inline-flex", alignItems: "center", gap: 6, height: isNav ? 38 : 28, padding: "0 8px",
          border: "1px solid rgba(148,163,184,.25)", borderRadius: isNav ? 12 : 7,
          background: value ? `${accent}22` : "rgba(100,116,139,.12)",
          color: value ? accent : lightTheme ? "#102A56" : "var(--text-secondary, #94a3b8)",
          fontSize: 10, fontWeight: 800, cursor: disabled ? "not-allowed" : "pointer", opacity: disabled && !value ? 0.55 : 1,
          flex: "0 0 auto", whiteSpace: "nowrap",
        }}
      >
        <span aria-hidden="true" style={{ display: "inline-flex", alignItems: "center", width: 26, height: 15, padding: 2, borderRadius: 999, background: value ? accent : "#64748b", boxSizing: "border-box" }}>
          <span style={{ display: "block", width: 11, height: 11, borderRadius: "50%", background: "#fff", transform: value ? "translateX(11px)" : "translateX(0)", transition: "transform 120ms ease" }} />
        </span>
        {label}
      </button>
    );
  };

  return (
    <span ref={wrapRef} style={{ display: "inline-flex", alignItems: "center", gap: 6, flex: "0 0 auto" }}>
      <span
        title={`Paper / Quick switches for the selected chart's broker: ${key.toUpperCase()}`}
        style={{ fontSize: 9, fontWeight: 800, letterSpacing: 0.4, color: lightTheme ? "#102A56" : "var(--text-secondary, #94a3b8)" }}
      >
        {key.toUpperCase()}
      </span>
      {renderSwitch("quick")}
      {renderSwitch("paper")}
      {note && (
        <div
          role="status"
          style={{
            position: "fixed", top: notePos.top, left: notePos.left, zIndex: 20002, maxWidth: 320, padding: "8px 10px", borderRadius: 10,
            background: "#0b1424", border: "1px solid #263b58", color: "#e8eef9", fontSize: 11, lineHeight: 1.4, boxShadow: "0 18px 55px #0009",
          }}
        >
          {note}
        </div>
      )}
    </span>
  );
}
