//=================================================================================================================================
// src/components/ChartNavTools.tsx
// AJ_NAV_TOOLS_V1 / AJ_MODE_SWITCHES_V1: wallet + positions/orders icons and the Paper / Quick switches for the Live Charts toolbar.
// Rendered (via a portal) into the master header's sub-navigation bar, right after the Indicators tab,
// using the master header icon look. If that bar is not on the page (or is hidden), everything stays inline
// in the chart toolbar exactly where this component is placed.
// `broker` is the broker of the SELECTED chart tile, so the switches and the wallet follow the chart.
//================================================================================================================
import { useEffect, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import ChartWalletMenu from "./ChartWalletMenu";
import ChartModeSwitches from "./ChartModeSwitches";
import { modeBrokerKey } from "../utils/modeBrokerKey";
import { useExecutionModeStatus } from "../utils/useExecutionMode";
import { setActiveChartBroker } from "../utils/activeChartBroker";

const SLOT_ID = "aj-nav-tools-slot";

function useNavToolsSlot(): HTMLElement | null {
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  useEffect(() => {
    let active = true;
    const find = () => {
      const element = document.getElementById(SLOT_ID);
      // A hidden nav (display:none) has no layout boxes: fall back to the toolbar in that case.
      const usable = element && element.getClientRects().length > 0 ? element : null;
      if (active) setSlot((previous) => (previous === usable ? previous : usable));
    };
    find();
    const timer = window.setInterval(find, 1000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, []);
  return slot;
}

export default function ChartNavTools({
  broker,
  lightTheme = false,
  positionsOpen,
  onTogglePositions,
  modeExchange,
  onInNavChange,
}: {
  broker: string;
  lightTheme?: boolean;
  /** Kept for compatibility with older callers; the selected broker's own status is read here. */
  paperEnabled?: boolean;
  positionsOpen: boolean;
  onTogglePositions: () => void;
  modeExchange?: string;
  onInNavChange?: (inNav: boolean) => void;
}) {
  const slot = useNavToolsSlot();
  const inNav = slot !== null;
  const modeBroker = modeBrokerKey(broker);
  const modeStatus = useExecutionModeStatus(modeBroker);

  // AJ_HEADER_FOLLOWS_CHART_V1: tell the master header which broker the selected chart uses
  useEffect(() => {
    setActiveChartBroker(modeBroker);
    return () => setActiveChartBroker("");
  }, [modeBroker]);
  const positionsTitle = positionsOpen ? "Close positions, orders, and history" : "Open positions, orders, and history";

  useEffect(() => {
    onInNavChange?.(inNav);
    return () => onInNavChange?.(false);
  }, [inNav, onInNavChange]);

  const toolbarStyle: CSSProperties = {
    width: 31,
    height: 31,
    minWidth: 31,
    padding: 0,
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    background: positionsOpen ? "var(--accent-bg)" : "transparent",
    border: positionsOpen ? "1px solid var(--success)" : "1px solid var(--border-primary)",
    borderRadius: 5,
    color: positionsOpen ? "var(--success-text)" : lightTheme ? "#102A56" : "var(--text-secondary)",
    cursor: "pointer",
    fontSize: 17,
    lineHeight: 1,
    flexShrink: 0,
  };
  const navStyle: CSSProperties = {
    width: 38,
    height: 38,
    padding: 0,
    color: lightTheme ? "#102A56" : undefined,
    borderColor: positionsOpen ? "#397ce9" : undefined,
    background: positionsOpen ? (lightTheme ? "#e9f1ff" : "rgba(19,51,93,.9)") : undefined,
  };

  const positionsButton = (
    <button
      type="button"
      title={positionsTitle}
      aria-label={positionsTitle}
      aria-pressed={positionsOpen}
      className={inNav ? "aj-master-icon" : undefined}
      onClick={onTogglePositions}
      style={inNav ? navStyle : toolbarStyle}
    >
      {inNav ? (
        <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <rect x="3" y="4" width="18" height="16" rx="2" />
          <path d="M3 9h18M3 14h18" />
        </svg>
      ) : (
        "\u25A4"
      )}
    </button>
  );

  const wallet = <ChartWalletMenu broker={broker} lightTheme={lightTheme} paperEnabled={modeStatus.paperEnabled} variant={inNav ? "nav" : "toolbar"} />;
  const switches = <ChartModeSwitches broker={broker} status={modeStatus} exchange={modeExchange} lightTheme={lightTheme} variant={inNav ? "nav" : "toolbar"} />;

  if (slot) {
    return createPortal(
      <span style={{ display: "inline-flex", alignItems: "center", gap: 8, marginLeft: 8 }}>
        {wallet}
        {positionsButton}
        {switches}
      </span>,
      slot,
    );
  }
  return (
    <>
      {wallet}
      {positionsButton}
      {switches}
    </>
  );
}
