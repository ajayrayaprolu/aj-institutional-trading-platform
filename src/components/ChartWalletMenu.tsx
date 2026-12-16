//==================================================================
// src/components/ChartWalletMenu.tsx
// AJ_WALLET_ICON_V1 / AJ_NAV_TOOLS_V1: wallet icon. Hover/focus/tap shows broker wallet balance and P&L.
// Read-only: uses the existing /api/broker-readonly/:broker account route. No order APIs.
// variant "nav" = styled like the master header icon buttons (bell/theme/profile) for the sub-navigation bar.
//==================================================================
import { useCallback, useEffect, useRef, useState } from "react";

type WalletState = {
  status: "loading" | "ready" | "unavailable";
  balance: number | null;
  unrealized: number | null;
  realized: number | null;
  utilizedMargin: number | null;
  stale: boolean;
  fetchedAt: number | null;
};

const EMPTY_STATE: WalletState = {
  status: "loading",
  balance: null,
  unrealized: null,
  realized: null,
  utilizedMargin: null,
  stale: false,
  fetchedAt: null,
};

const REFRESH_MS = 120_000;
const HOVER_REFRESH_MIN_MS = 20_000;

const asRecord = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" ? (value as Record<string, unknown>) : {};

const asNumber = (value: unknown): number | null =>
  typeof value === "number" && Number.isFinite(value) ? value : null;

const inr = (value: number | null, signed = false): string => {
  if (value === null) return "\u2014";
  const text = Math.abs(value).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const sign = value < 0 ? "-" : signed && value > 0 ? "+" : "";
  return `${sign}\u20B9${text}`;
};

export default function ChartWalletMenu({
  broker,
  lightTheme = false,
  paperEnabled = false,
  variant = "toolbar",
}: {
  broker: string;
  lightTheme?: boolean;
  paperEnabled?: boolean;
  variant?: "toolbar" | "nav";
}) {
  const isNav = variant === "nav";
  const normalized = String(broker || "").trim().toLowerCase();
  const [open, setOpen] = useState(false);
  const [wallet, setWallet] = useState<WalletState>(EMPTY_STATE);
  const [position, setPosition] = useState({ top: 0, right: 8 });
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const closeTimer = useRef<number | null>(null);
  const inFlight = useRef(false);
  const lastFetch = useRef(0);
  const mounted = useRef(true);

  const ui = isNav
    ? { panelBg: "#0b1424", panelBorder: "1px solid #263b58", radius: 14, text: "#e8eef9", muted: "#91a8c7", shadow: "0 18px 55px #0009" }
    : {
        panelBg: "var(--bg-panel-secondary, #101a2b)",
        panelBorder: "1px solid var(--border-primary, #35445a)",
        radius: 8,
        text: "var(--text-primary, #e2e8f0)",
        muted: "var(--text-secondary, #94a3b8)",
        shadow: "0 8px 24px rgba(0,0,0,.35)",
      };

  const pnlColor = (value: number | null): string =>
    value === null || value === 0 ? ui.text : value > 0 ? "#22c55e" : "#ef4444";

  const refresh = useCallback(async (force: boolean) => {
    if (!normalized || inFlight.current) return;
    if (!force && Date.now() - lastFetch.current < HOVER_REFRESH_MIN_MS) return;
    inFlight.current = true;
    try {
      const response = await fetch(`/api/broker-readonly/${encodeURIComponent(normalized)}`, {
        credentials: "include",
        cache: "no-store",
        headers: { Accept: "application/json" },
      });
      const payload = asRecord(await response.json().catch(() => null));
      if (!mounted.current) return;
      lastFetch.current = Date.now();
      if (!response.ok || payload.success !== true || payload.apiVerified !== true) {
        setWallet({ ...EMPTY_STATE, status: "unavailable" });
        return;
      }
      const account = asRecord(payload.account);
      const cache = asRecord(payload.cache);
      const fetchedAt = typeof cache.fetchedAt === "string" ? Date.parse(cache.fetchedAt) : NaN;
      setWallet({
        status: "ready",
        balance: asNumber(account.availableBalance),
        unrealized: asNumber(account.unrealizedPnl),
        realized: asNumber(account.realizedPnl),
        utilizedMargin: asNumber(account.utilizedMargin),
        stale: payload.stale === true || cache.stale === true,
        fetchedAt: Number.isFinite(fetchedAt) ? fetchedAt : Date.now(),
      });
    } catch {
      if (mounted.current) setWallet({ ...EMPTY_STATE, status: "unavailable" });
    } finally {
      inFlight.current = false;
    }
  }, [normalized]);

  useEffect(() => {
      mounted.current = true;
      lastFetch.current = 0;
  
      queueMicrotask(() => {
          if (mounted.current) {
              setWallet(EMPTY_STATE);
          }
      });
  
      // Run the initial refresh asynchronously, outside the effect's
      // synchronous execution.
      const initialRefresh = window.setTimeout(() => {
          if (mounted.current) {
              void refresh(true);
          }
      }, 0);
  
      const timer = window.setInterval(() => {
          if (mounted.current) {
              void refresh(true);
          }
      }, REFRESH_MS);
  
      return () => {
          mounted.current = false;
          window.clearTimeout(initialRefresh);
          window.clearInterval(timer);
  
          if (closeTimer.current !== null) {
              window.clearTimeout(closeTimer.current);
              closeTimer.current = null;
          }
      };
  }, [normalized, refresh]);

  const cancelClose = () => {
    if (closeTimer.current !== null) {
      window.clearTimeout(closeTimer.current);
      closeTimer.current = null;
    }
  };
  const openMenu = () => {
    cancelClose();
    const rect = buttonRef.current?.getBoundingClientRect();
    if (rect) setPosition({ top: rect.bottom + 6, right: Math.max(8, window.innerWidth - rect.right) });
    setOpen(true);
    void refresh(false);
  };
  const scheduleClose = () => {
    cancelClose();
    closeTimer.current = window.setTimeout(() => setOpen(false), 150);
  };

  const pnlParts = [wallet.realized, wallet.unrealized].filter((value): value is number => value !== null);
  const totalPnl = pnlParts.length ? pnlParts.reduce((sum, value) => sum + value, 0) : null;
  const brokerLabel = normalized.toUpperCase();

  const row = (label: string, value: string, color?: string) => (
    <div style={{ display: "flex", justifyContent: "space-between", gap: 18, fontSize: 11, lineHeight: 1.6 }}>
      <span style={{ color: ui.muted }}>{label}</span>
      <span style={{ fontWeight: 700, color: color ?? ui.text }}>{value}</span>
    </div>
  );

  const navOpenBackground = lightTheme ? "#e9f1ff" : "rgba(19,51,93,.9)";

  return (
    <span
      style={{ position: "relative", display: "inline-flex", flexShrink: 0 }}
      onMouseEnter={openMenu}
      onMouseLeave={scheduleClose}
    >
      <button
        ref={buttonRef}
        type="button"
        aria-label="Wallet and P&L"
        aria-expanded={open}
        className={isNav ? "aj-master-icon" : undefined}
        onFocus={openMenu}
        onBlur={scheduleClose}
        onClick={() => (open ? setOpen(false) : openMenu())}
        style={
          isNav
            ? {
                width: 38,
                height: 38,
                padding: 0,
                color: lightTheme ? "#102A56" : undefined,
                borderColor: open ? "#397ce9" : undefined,
                background: open ? navOpenBackground : undefined,
              }
            : {
                width: 31,
                height: 31,
                minWidth: 31,
                padding: 0,
                display: "inline-flex",
                alignItems: "center",
                justifyContent: "center",
                background: "transparent",
                border: open ? "1px solid var(--success)" : "1px solid var(--border-primary)",
                borderRadius: 5,
                color: lightTheme ? "#102A56" : "var(--text-secondary)",
                cursor: "pointer",
                flexShrink: 0,
              }
        }
      >
        <svg
          width={isNav ? 19 : 17}
          height={isNav ? 19 : 17}
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth={isNav ? 2 : 1.8}
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M19 7V4a1 1 0 0 0-1-1H5a2 2 0 0 0 0 4h15a1 1 0 0 1 1 1v4h-3a2 2 0 0 0 0 4h3a1 1 0 0 0 1-1v-2a1 1 0 0 0-1-1" />
          <path d="M3 5v14a2 2 0 0 0 2 2h15a1 1 0 0 0 1-1v-4" />
        </svg>
      </button>
      {open && (
        <div
          role="status"
          aria-label="Wallet and P&L"
          onMouseEnter={cancelClose}
          onMouseLeave={scheduleClose}
          style={{
            position: "fixed",
            top: position.top,
            right: position.right,
            zIndex: 20002,
            minWidth: 230,
            padding: "10px 12px",
            borderRadius: ui.radius,
            background: ui.panelBg,
            border: ui.panelBorder,
            boxShadow: ui.shadow,
            color: ui.text,
          }}
        >
          <div style={{ fontSize: 10, fontWeight: 800, letterSpacing: 0.4, color: ui.muted, marginBottom: 6 }}>
            WALLET · {brokerLabel}
          </div>
          {wallet.status === "loading" && <div style={{ fontSize: 11 }}>Loading wallet…</div>}
          {wallet.status === "unavailable" && (
            <div style={{ fontSize: 11, color: "#f59e0b" }}>
              Wallet unavailable. Connect {brokerLabel} in the header bar and try again.
            </div>
          )}
          {wallet.status === "ready" && (
            <>
              <div style={{ fontSize: 18, fontWeight: 800, marginBottom: 6 }}>{inr(wallet.balance)}</div>
              {row("Total P&L", inr(totalPnl, true), pnlColor(totalPnl))}
              {row("Unrealized", inr(wallet.unrealized, true), pnlColor(wallet.unrealized))}
              {row("Realized", inr(wallet.realized, true), pnlColor(wallet.realized))}
              {wallet.utilizedMargin !== null && row("Used margin", inr(wallet.utilizedMargin))}
              <div style={{ marginTop: 6, fontSize: 9, color: ui.muted }}>
                {wallet.fetchedAt ? `Updated ${new Date(wallet.fetchedAt).toLocaleTimeString("en-IN")}` : ""}
                {wallet.stale ? " · cached" : ""}
              </div>
            </>
          )}
          {paperEnabled && (
            <div style={{ marginTop: 6, fontSize: 9, color: "#f59e0b" }}>
              Paper Trade is ON. These are your real broker funds, not the paper account.
            </div>
          )}
        </div>
      )}
    </span>
  );
}
