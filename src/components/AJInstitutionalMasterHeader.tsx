//==================================================
// src/components/AJInstitutionalMasterHeader.tsx
//==================================================

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import {
  Activity,
  Bell,
  Mail,
  BriefcaseBusiness,
  ChartNoAxesCombined,
  ChevronDown,
  CircleUserRound,
  Home,
  LogOut,
  Moon,
  Settings2,
  Star,
  Sun,
  Waves,
  ArrowLeftRight,
  RefreshCw,
  X,
} from "lucide-react";

import { MasterDataAlertSection, MasterDataAlertToasts, useMasterDataAlerts } from "./MasterDataAlerts"; // AJ_MASTER_DATA_ALERT_V2
import ajInstitutionalLogo from "../visuals/AJ_Institutional_AlgoHomes_Logo_Dark_706x91.png";
import ajInstitutionalLogoLight from "../visuals/AJ_Institutional_AlgoHomes_Logo_Light_706x91.png";
import fyersLogo from "../visuals/fyers.png";
import indstocksLogo from "../visuals/ind.png";
import aliceblueLogo from "../visuals/aliceblue.png";
import zerodhaLogo from "../visuals/kite.png";
import dhanLogo from "../visuals/dhan.png";
import "../theme/aj-institutional-master-header.css";

export type AJWorkspacePage =
  | "home"
  | "charts"
  | "strategies"
  | "positions"
  | "monitor"
  | "brokers"
  | "watchlist"
  | "indicators"
  | "admin";

export type AJBrokerId = "fyers" | "indstocks" | "aliceblue" | "zerodha" | "dhan";

const BROKER_DISPLAY_NAMES: Record<AJBrokerId, string> = {
  fyers: "Fyers",
  indstocks: "Indstocks",
  aliceblue: "Aliceblue",
  zerodha: "Zerodha",
  dhan: "Dhan",
};

const BROKER_LOGOS: Record<AJBrokerId, string> = {
  fyers: fyersLogo,
  indstocks: indstocksLogo,
  aliceblue: aliceblueLogo,
  zerodha: zerodhaLogo,
  dhan: dhanLogo,
};

export type AJBrokerState = {
  id: AJBrokerId;
  label: string;
  connected?: boolean;
  selected?: boolean;
  onSelect?: () => void;
  onReconnect?: () => void;
};

type AJProfile = {
  id?: string;
  name?: string;
  displayName?: string;
  full_name?: string | null;
  email?: string;
  role?: string;
  platformRole?: string | null;
  isPrimaryAdmin?: boolean;
  tenant_name?: string;
  tenantName?: string;
  tenant?: {
    name?: string;
  } | null;
  tenantMembership?: {
    tenantId?: string;
    tenantName?: string;
    role?: string;
    tenant?: {
      name?: string;
    } | null;
  } | null;
};

type Props = {
  activePage: AJWorkspacePage;
  brokers: AJBrokerState[];
  onNavigate: (page: Exclude<AJWorkspacePage, "home">) => void;
  onHome: () => void;
  onNotifications?: () => void;
  onToggleTheme?: () => void;
  theme?: "dark" | "light";
  onProfile?: () => void;
  onSignOut?: () => void;
  profileLabel?: string;
  showProfileControls?: boolean;
  canManageUsers?: boolean;
};

/**
 * Shared AJ Institutional header.
 * The profile popup uses the existing /api/auth/me session endpoint.
 */
export default function AJInstitutionalMasterHeader({
  activePage,
  brokers,
  onNavigate,
  onHome,
  onToggleTheme,
  theme = "dark",
  onProfile,
  onSignOut,
  profileLabel = "Profile",
  showProfileControls = true,
  canManageUsers = false,
}: Props) {
  const [profileOpen, setProfileOpen] = useState(false);
  const [profileLoading, setProfileLoading] = useState(true);
  const [profile, setProfile] = useState<AJProfile | null>(null);
  const [profileError, setProfileError] = useState(false);
  const [pendingRegistrationCount, setPendingRegistrationCount] = useState(0);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  // AJ_MASTER_DATA_ALERT_V1 BEGIN -- broker master-contract update alerts
  const masterData = useMasterDataAlerts(brokers.map((broker) => broker.id));
  // AJ_MASTER_DATA_ALERT_V2: alerts stay unread until the user presses "Mark as read" / "Mark all read"
  // AJ_MASTER_DATA_ALERT_V1 END
  const [unreadNotificationsCount, setUnreadNotificationsCount] = useState(0);
  const [notifications, setNotifications] = useState<Array<{id: string; type: string; title: string; message: string; data: unknown; read: boolean; createdAt: number}>>([]);

  useEffect(() => {
    let active = true;

    async function loadProfile() {
      try {
        const response = await fetch("/api/auth/me", {
          credentials: "include",
          cache: "no-store",
        });

        const data = await response.json();

        if (!response.ok || data.authenticated !== true || !data.user) {
          throw new Error("Unable to load the signed-in profile.");
        }

        if (active) {
          setProfile(data.user as AJProfile);
          setProfileError(false);
        }
      } catch {
        if (active) {
          setProfile(null);
          setProfileError(true);
        }
      } finally {
        if (active) {
          setProfileLoading(false);
        }
      }
    }

    void loadProfile();

    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!profileOpen) return;

    function handleEscape(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setProfileOpen(false);
      }
    }

    window.addEventListener("keydown", handleEscape);

    return () => {
      window.removeEventListener("keydown", handleEscape);
    };
  }, [profileOpen]);

  const navItems = [
    { id: "charts", label: "Live Charts & Signals", Icon: ChartNoAxesCombined },
    { id: "strategies", label: "Strategies & Builder", Icon: Settings2 },
    { id: "positions", label: "Positions & Orders", Icon: BriefcaseBusiness },
    { id: "monitor", label: "Algo Monitor", Icon: Activity },
    { id: "brokers", label: "Integrations & Settings", Icon: ArrowLeftRight },
    { id: "watchlist", label: "Messaging & Notifications", Icon: Star },
    { id: "indicators", label: "Indicators", Icon: Waves },
    { id: "admin", label: "Admin Access", Icon: Settings2 },
  ] as const;

  const order: AJBrokerId[] = [
    "fyers",
    "indstocks",
    "aliceblue",
    "zerodha",
    "dhan",
  ];

  const orderedBrokers = order
    .map((id) => brokers.find((broker) => broker.id === id))
    .filter((broker): broker is AJBrokerState => Boolean(broker));

  const displayName =
    profile?.displayName ||
    profile?.name ||
    profile?.full_name ||
    profile?.email?.split("@")[0] ||
    "AJ user";

  const email = profile?.email || "Unavailable";

  const tenantName =
    profile?.tenantMembership?.tenantName ||
    profile?.tenantMembership?.tenant?.name ||
    profile?.tenantName ||
    profile?.tenant_name ||
    profile?.tenant?.name ||
    "Unavailable";

  // Platform roles take precedence over tenant membership roles in the profile.
  // Display labels only; backend authorization continues to use canonical role IDs.
  const role =
    (profile?.platformRole === "primary_admin" || profile?.isPrimaryAdmin === true)
      ? "SuperAdmin"
      : profile?.platformRole === "secondary_admin"
        ? "Admin"
        : profile?.tenantMembership?.role === "tenant_admin"
          ? "Tenant Admin"
          : profile?.tenantMembership?.role === "tenant_user"
            ? "User"
            : profile?.platformRole === "aiops_user"
          ? "AIOpsUser"
          : profile?.role || profile?.platformRole || "user";

  useEffect(() => {
    const canReview = Boolean(profile?.platformRole === "primary_admin" ||
      profile?.platformRole === "secondary_admin" ||
      profile?.tenantMembership?.role === "tenant_admin" ||
      profile?.platformRole === "aiops_user");
    if (!canReview) {
      let active = true;
      void Promise.resolve().then(() => {
        if (active) setPendingRegistrationCount(0);
      });
      return () => { active = false; };
    }
    let active = true;
    const refreshPendingCount = async () => {
      try {
        const response = await fetch("/api/auth/registration-requests", {
          credentials: "include", cache: "no-store", headers: { Accept: "application/json" }
        });
        const data = await response.json();
        if (active && response.ok && data?.success && Array.isArray(data.requests)) {
          setPendingRegistrationCount(data.requests.length);
        }
      } catch { /* The bell remains usable if the count endpoint is temporarily unavailable. */ }
    };
    void refreshPendingCount();
    const timer = window.setInterval(refreshPendingCount, 30000);
    window.addEventListener("focus", refreshPendingCount);
    return () => {
      active = false;
      window.clearInterval(timer);
      window.removeEventListener("focus", refreshPendingCount);
    };
  }, [profile]);

  // Poll for unread notifications count
  useEffect(() => {
    const canReceiveNotifications = Boolean(profile?.platformRole === "primary_admin" ||
      profile?.platformRole === "secondary_admin" ||
      profile?.tenantMembership?.role === "tenant_admin" ||
      profile?.platformRole === "aiops_user");
    if (!canReceiveNotifications) {
      let active = true;
      void Promise.resolve().then(() => {
        if (active) setUnreadNotificationsCount(0);
      });
      return () => { active = false; };
    }
    let active = true;
    const refreshNotifications = async () => {
      try {
        const response = await fetch("/api/auth/notifications?unread=true", {
          credentials: "include", cache: "no-store", headers: { Accept: "application/json" }
        });
        const data = await response.json();
        if (active && response.ok && data?.success && Array.isArray(data.notifications)) {
          setUnreadNotificationsCount(data.notifications.length);
        }
      } catch { /* Silent failure for notifications */ }
    };
    void refreshNotifications();
    const timer = window.setInterval(refreshNotifications, 30000);
    window.addEventListener("focus", refreshNotifications);
    return () => {
      active = false;
      window.clearInterval(timer);
      window.removeEventListener("focus", refreshNotifications);
    };
  }, [profile]);

  // Fetch notifications when dropdown opens
  useEffect(() => {
    if (!notificationsOpen) return;
    let active = true;
    const loadNotifications = async () => {
      try {
        const response = await fetch("/api/auth/notifications", {
          credentials: "include", cache: "no-store", headers: { Accept: "application/json" }
        });
        const data = await response.json();
        if (active && response.ok && data?.success && Array.isArray(data.notifications)) {
          setNotifications(data.notifications);
        }
      } catch { /* Silent failure */ }
    };
    void loadNotifications();
    return () => { active = false; };
  }, [notificationsOpen]);

  return (
    <header
      className={`aj-master-frame ${
        theme === "light" ? "aj-master-frame--light" : ""
      }`}
    >
      <div className="aj-master-topline">
        <button
          className="aj-master-brand"
          type="button"
          onClick={onHome}
          aria-label="AJ Institutional AlgoHomes"
          title="Go to AlgoHome"
        >
          <img
            className="aj-master-brand-image"
            src={theme === "light" ? ajInstitutionalLogoLight : ajInstitutionalLogo}
            alt="AJ Institutional AlgoHomes — Trading Control Center"
            width={706}
            height={91}
            draggable={false}
            style={{
              display: "block",
              width: "auto",
              height: 56,
              maxHeight: 56,
              maxWidth: "min(440px, 38vw)",
              objectFit: "contain",
              flex: "0 1 auto",
            }}
          />
        </button>

        <div className="aj-master-brokers" aria-label="Broker connections">
          {orderedBrokers.map((broker) => (
            <div
              key={broker.id}
              className={`aj-master-broker ${
                broker.selected ? "is-selected" : ""
              }`}
              style={{ justifyContent: "space-between", gap: 8, minWidth: 0, flex: "1 1 0" }}
            >
              <button
                type="button"
                onClick={broker.onSelect}
                disabled={!broker.onSelect}
                aria-label={`${broker.label}: ${
                  broker.connected === true
                    ? "connected"
                    : broker.connected === false
                      ? "disconnected"
                      : "connection status unknown"
                }`}
                title={
                  broker.onSelect
                    ? `Switch feed to ${broker.label}`
                    : broker.label
                }
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "flex-start",
                  flex: "1 1 auto",
                  minWidth: 0,
                  gap: 7,
                  padding: 0,
                  border: 0,
                  background: "transparent",
                  color: "inherit",
                  textAlign: "left",
                  cursor: broker.onSelect ? "pointer" : "default",
                  opacity: 1,
                }}
              >
                <img
                  className="aj-master-broker-mark"
                  src={BROKER_LOGOS[broker.id]}
                  alt=""
                  aria-hidden="true"
                  draggable={false}
                  style={{
                    display: "block",
                    width: 28,
                    height: 28,
                    flex: "0 0 28px",
                    borderRadius: "50%",
                    objectFit: "contain",
                    background: "transparent",
                  }}
                />

                <span className="aj-master-broker-copy">
                  <strong>{BROKER_DISPLAY_NAMES[broker.id]}</strong>
                  <small className="aj-master-broker-status">
                    {broker.connected === true
                      ? "Connected"
                      : broker.connected === false
                        ? "Disconnected"
                        : "Unknown"}
                  </small>
                </span>

                {broker.selected && (
                  <ChevronDown
                    size={13}
                    className="aj-master-broker-chevron"
                  />
                )}
              </button>

              {broker.onReconnect && (
                <button
                  type="button"
                  onClick={broker.onReconnect}
                  aria-label={`Reconnect ${broker.label}`}
                  title={`Reconnect ${broker.label} using its existing login flow`}
                  className={`aj-master-broker-refresh ${
                    broker.connected === true
                      ? "is-connected"
                      : broker.connected === false
                        ? "is-disconnected"
                        : "is-unknown"
                  }`}
                >
                  <span className="aj-master-broker-refresh-glyph" aria-hidden="true">
                    <RefreshCw size={14} />
                    <span className="aj-master-broker-refresh-status" />
                  </span>
                </button>
              )}
            </div>
          ))}
        </div>

        <div className="aj-master-actions">
          {activePage !== "home" && (
            <button
              className="aj-master-home"
              type="button"
              onClick={onHome}
            >
              <Home size={16} strokeWidth={2.2} />
              <span>AlgoHome</span>
            </button>
          )}

          {/* Notifications dropdown */}
          <MasterDataAlertToasts brokerIds={brokers.map((broker) => broker.id)} onOpen={() => setNotificationsOpen(true)} />
          <div style={{ position: "relative" }}>
            <button
              className="aj-master-icon"
              type="button"
              onClick={() => setNotificationsOpen(!notificationsOpen)}
              title="Notifications"
              aria-label="Notifications"
              aria-expanded={notificationsOpen}
              aria-haspopup="dialog"
            >
              <Bell size={18} />
              {(pendingRegistrationCount + unreadNotificationsCount + masterData.unreadCount) > 0
                ? <span aria-label={`${pendingRegistrationCount + unreadNotificationsCount + masterData.unreadCount} unread notifications`} style={{ position: "absolute", top: 2, right: 1, minWidth: 16, height: 16, padding: "0 4px", display: "grid", placeItems: "center", borderRadius: 99, background: "#dc2626", color: "#fff", fontSize: 9, fontWeight: 900, lineHeight: 1 }}>{(pendingRegistrationCount + unreadNotificationsCount + masterData.unreadCount) > 99 ? "99+" : (pendingRegistrationCount + unreadNotificationsCount + masterData.unreadCount)}</span>
                : <i className="aj-master-notification-dot" /> }
            </button>

            {notificationsOpen &&
              createPortal(
                <>
                  <button
                    type="button"
                    aria-label="Close notifications"
                    onClick={() => setNotificationsOpen(false)}
                    style={{
                      position: "fixed",
                      inset: 0,
                      zIndex: 20000,
                      border: 0,
                      padding: 0,
                      margin: 0,
                      background: "transparent",
                      cursor: "default",
                    }}
                  />
                  <section
                    role="dialog"
                    aria-label="Notifications"
                    aria-modal="true"
                    style={{
                      position: "fixed",
                      top: 76,
                      right: 20,
                      zIndex: 20001,
                      width: 420,
                      maxWidth: "calc(100vw - 24px)",
                      maxHeight: 480,
                      boxSizing: "border-box",
                      padding: 0,
                      border: "1px solid var(--chart-border)",
                      borderRadius: 14,
                      background: "var(--bg-dropdown)",
                      color: "var(--text-heading)",
                      boxShadow: "0 18px 55px #0009",
                      fontFamily: "inherit",
                      overflowWrap: "anywhere",
                      display: "flex",
                      flexDirection: "column",
                    }}
                  >
                    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, padding: "16px 20px", borderBottom: "1px solid var(--chart-border)" }}>
                      <div style={{ fontSize: 16, fontWeight: 750 }}>Notifications</div>
                      <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                        <button
                          type="button"
                          onClick={() => {
                            setNotificationsOpen(false);
                            onNavigate("watchlist");
                          }}
                          style={{
                            padding: "6px 12px",
                            borderRadius: 8,
                            border: "1px solid var(--chart-border)",
                            background: "var(--bg-panel)",
                            color: "var(--text-heading)",
                            fontSize: 12,
                            cursor: "pointer",
                            whiteSpace: "nowrap"
                          }}
                          title="Messaging & Notifications"
                        >
                          <Mail size={16} /> Messages
                        </button>
                      </div>
                      <div style={{ display: "flex", gap: 8 }}>
                        <button
                          type="button"
                          onClick={async () => {
                            try {
                              masterData.markAllRead(); // AJ_MASTER_DATA_ALERT_V2
                              await fetch("/api/auth/notifications/read-all", { method: "PATCH", credentials: "include" });
                              setUnreadNotificationsCount(0);
                              setNotifications(prev => prev.map(n => ({ ...n, read: true })));
                            } catch { /* Best-effort notification refresh; keep the current UI state. */ }
                          }}
                          style={{ padding: "6px 12px", borderRadius: 8, border: "1px solid var(--chart-border)", background: "var(--bg-panel)", color: "var(--text-heading)", fontSize: 12, cursor: "pointer" }}
                        >
                          Mark all read
                        </button>
                        <button
                          type="button"
                          onClick={() => setNotificationsOpen(false)}
                          aria-label="Close notifications"
                          style={{ display: "grid", placeItems: "center", width: 32, height: 32, flexShrink: 0, border: "1px solid var(--chart-border)", borderRadius: 8, background: "var(--bg-panel)", color: "var(--text-heading)", cursor: "pointer" }}
                        >
                          <X size={16} />
                        </button>
                      </div>
                    </div>
                    <div style={{ flex: 1, overflow: "auto", padding: 8 }}>
                      <MasterDataAlertSection alerts={masterData.alerts} />
                      {notifications.length === 0 && masterData.alerts.length > 0 ? null : notifications.length === 0 ? (
                        <div style={{ padding: 32, textAlign: "center", color: "var(--text-muted)", fontSize: 13 }}>
                          No notifications yet
                        </div>
                      ) : (
                        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                          {notifications.map(n => (
                            <article
                              key={n.id}
                              style={{
                                padding: 12,
                                border: n.read ? "1px solid var(--chart-border)" : "1px solid #3b82f6",
                                borderRadius: 10,
                                background: n.read ? "var(--bg-panel)" : (theme === "light" ? "#eef5ff" : "rgba(14,30,56,.9)"),
                                display: "grid",
                                gap: 6,
                              }}
                            >
                              <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                                <strong style={{ fontSize: 13 }}>{n.title}</strong>
                                <span style={{ fontSize: 10, color: "var(--text-muted)", whiteSpace: "nowrap" }}>
                                  {new Date(n.createdAt).toLocaleString()}
                                </span>
                              </div>
                              <p style={{ margin: 0, fontSize: 12, color: "var(--text-heading)", lineHeight: 1.5 }}>{n.message}</p>
                              {!n.read && (
                                <button
                                  type="button"
                                  onClick={async () => {
                                    try {
                                      await fetch(`/api/auth/notifications/${encodeURIComponent(n.id)}/read`, { method: "PATCH", credentials: "include" });
                                      setNotifications(prev => prev.map(x => x.id === n.id ? { ...x, read: true } : x));
                                      setUnreadNotificationsCount(prev => Math.max(0, prev - 1));
                                    } catch { /* Best-effort notification refresh; keep the current UI state. */ }
                                  }}
                                  style={{ alignSelf: "flex-start", padding: "4px 10px", borderRadius: 6, border: 0, background: theme === "light" ? "#dbeafe" : "#1e3a5f", color: theme === "light" ? "#1d4ed8" : "#93c5fd", fontSize: 11, cursor: "pointer" }}
                                >
                                  Mark as read
                                </button>
                              )}
                            </article>
                          ))}
                        </div>
                      )}
                    </div>
                  </section>
                </>,
                document.body
              )}
          </div>

          <button
            className="aj-master-icon"
            type="button"
            onClick={onToggleTheme}
            title="Toggle theme"
            aria-label="Toggle theme"
          >
            {theme === "light" ? <Sun size={18} /> : <Moon size={18} />}
          </button>

          {showProfileControls && (
            <>
              <button
                className="aj-master-icon aj-master-avatar"
                type="button"
                onClick={() => {
                  setProfileOpen((open) => !open);
                  onProfile?.();
                }}
                title={profileLabel}
                aria-label={profileLabel}
                aria-expanded={profileOpen}
                aria-haspopup="dialog"
              >
                <CircleUserRound size={19} />
              </button>

              <button
                className="aj-master-icon"
                type="button"
                onClick={onSignOut}
                title="Sign out"
                aria-label="Sign out"
              >
                <LogOut size={18} />
              </button>
            </>
          )}
        </div>
      </div>

      {activePage !== "home" && (
        <nav
          className="aj-master-nav"
          aria-label="AJ Institutional workspace"
        >
          {navItems.filter((item) => item.id !== "admin" || canManageUsers).map(({ id, label, Icon }) => (
            <button
              key={id}
              type="button"
              className={`aj-master-nav-item ${
                activePage === id ? "is-active" : ""
              }`}
              onClick={() => onNavigate(id)}
              aria-current={activePage === id ? "page" : undefined}
            >
              <Icon size={16} strokeWidth={2} />
              <span>{label}</span>
            </button>
          ))}
          {/* AJ_NAV_TOOLS_V1: Live Charts wallet + positions icons render here */}
          <span id="aj-nav-tools-slot" style={{ display: "inline-flex", alignItems: "center", alignSelf: "center", flexShrink: 0 }} />
        </nav>
      )}

      {showProfileControls && profileOpen &&
        createPortal(
          <>
            <button
              type="button"
              aria-label="Close profile popup"
              onClick={() => setProfileOpen(false)}
              style={{
                position: "fixed",
                inset: 0,
                zIndex: 20000,
                border: 0,
                padding: 0,
                margin: 0,
                background: "transparent",
                cursor: "default",
              }}
            />

            <section
              role="dialog"
              aria-label="Signed-in profile"
              aria-modal="true"
              style={{
                position: "fixed",
                top: 76,
                right: 20,
                zIndex: 20001,
                width: 320,
                maxWidth: "calc(100vw - 24px)",
                boxSizing: "border-box",
                padding: 20,
                border: "1px solid var(--chart-border)",
                borderRadius: 14,
                background: "var(--bg-dropdown)",
                color: "var(--text-heading)",
                boxShadow: "0 18px 55px #0009",
                fontFamily: "inherit",
                overflowWrap: "anywhere",
              }}
            >
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 12,
                  marginBottom: 18,
                }}
              >
                <div>
                  <div style={{ fontSize: 16, fontWeight: 750 }}>
                    Signed-in profile
                  </div>
                  <div
                    style={{
                      marginTop: 4,
                      fontSize: 12,
                      color: "var(--text-muted)",
                    }}
                  >
                    Your account details
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => setProfileOpen(false)}
                  aria-label="Close profile"
                  style={{
                    display: "grid",
                    placeItems: "center",
                    width: 32,
                    height: 32,
                    flexShrink: 0,
                    border: "1px solid var(--chart-border)",
                    borderRadius: 8,
                    background: "var(--bg-panel)",
                    color: "var(--text-heading)",
                    cursor: "pointer",
                  }}
                >
                  <X size={16} />
                </button>
              </div>

              {profileLoading ? (
                <div style={{ color: "var(--text-muted)", fontSize: 13 }}>
                  Loading account details…
                </div>
              ) : profileError ? (
                <div
                  role="status"
                  style={{
                    color: "#b91c1c",
                    fontSize: 13,
                    lineHeight: 1.6,
                  }}
                >
                  Unable to load your account details. Please refresh the page
                  and try again.
                </div>
              ) : (
                <>
                  <div style={{ marginBottom: 16 }}>
                    <div style={profileLabelStyle}>DISPLAY NAME</div>
                    <div style={profileValueStyle}>{displayName}</div>
                  </div>

                  <div style={{ marginBottom: 16 }}>
                    <div style={profileLabelStyle}>EMAIL ADDRESS</div>
                    <div style={profileValueStyle}>{email}</div>
                  </div>

                  <div style={{ marginBottom: 16 }}>
                    <div style={profileLabelStyle}>TENANT / TENANT GROUP</div>
                    <div style={profileValueStyle}>{tenantName}</div>
                  </div>

                  <div>
                    <div style={profileLabelStyle}>ROLE</div>
                    <div style={profileValueStyle}>{role}</div>
                  </div>
                  {(role === "SuperAdmin" || role === "Admin") && (
                    <div style={{ marginBottom: 16, marginTop: 8 }}>
                      <a
                        href="/admin/manage-users"
                        style={{
                          ...profileValueStyle,
                          fontSize: 16,
                          fontWeight: 750,
                          color: "var(--text-heading)",
                          textDecoration: "none",
                        }}
                        title="Manage Users & Access"
                      >
                        Manage Users & Access
                      </a>
                    </div>
                  )}
                </>
              )}
            </section>
          </>,
          document.body
        )}
    </header>
  );
}

const profileLabelStyle: React.CSSProperties = {
  fontSize: 11,
  color: "var(--text-muted)",
  marginBottom: 5,
  letterSpacing: "0.06em",
};

const profileValueStyle: React.CSSProperties = {
  fontSize: 13,
  lineHeight: 1.5,
  fontWeight: 550,
};

