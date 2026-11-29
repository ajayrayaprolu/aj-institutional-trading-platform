//==================================================
// src/components/AJInstitutionalMasterHeader.tsx
//==================================================

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import {
  Activity,
  Bell,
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

import ajInstitutionalLogo from "../visuals/AJ_Institutional_AlgoHomes_Logo_706x91.png";
import "../theme/aj-institutional-master-header.css";

export type AJWorkspacePage =
  | "home"
  | "charts"
  | "strategies"
  | "positions"
  | "monitor"
  | "brokers"
  | "watchlist"
  | "indicators";

export type AJBrokerId = "fyers" | "indstocks" | "aliceblue" | "zerodha";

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
  onNotifications,
  onToggleTheme,
  theme = "dark",
  onProfile,
  onSignOut,
  profileLabel = "Profile",
}: Props) {
  const [profileOpen, setProfileOpen] = useState(false);
  const [profileLoading, setProfileLoading] = useState(true);
  const [profile, setProfile] = useState<AJProfile | null>(null);
  const [profileError, setProfileError] = useState(false);
  const [pendingRegistrationCount, setPendingRegistrationCount] = useState(0);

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
  ] as const;

  const order: AJBrokerId[] = [
    "fyers",
    "indstocks",
    "aliceblue",
    "zerodha",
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
      profile?.tenantMembership?.role === "tenant_admin");
    if (!canReview) {
      setPendingRegistrationCount(0);
      return;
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
            src={ajInstitutionalLogo}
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
              style={{ display: "flex", alignItems: "stretch", gap: 4, minWidth: 0 }}
            >
            <button
              type="button"
              className={`aj-master-broker ${
                broker.selected ? "is-selected" : ""
              }`}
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
            >
              <span
                className={`aj-master-broker-mark aj-mark-${broker.id}`}
                aria-hidden="true"
              >
                {broker.id === "fyers"
                  ? "F"
                  : broker.id === "indstocks"
                    ? "IND"
                    : broker.id === "aliceblue"
                      ? "AB"
                      : "kite"}
              </span>

              <span className="aj-master-broker-copy">
                <strong>{broker.label}</strong>
                <small>
                  <i
                    className={
                      broker.connected === true
                        ? "is-connected"
                        : broker.connected === false
                          ? "is-disconnected"
                          : "is-unknown"
                    }
                  />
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
                style={{
                  display: "grid",
                  placeItems: "center",
                  alignSelf: "center",
                  flex: "0 0 30px",
                  width: 30,
                  height: 30,
                  padding: 0,
                  border: "1px solid #34445d",
                  borderRadius: 7,
                  background: "transparent",
                  color: "inherit",
                  cursor: "pointer",
                }}
              >
                <RefreshCw size={14} />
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

          <button
            className="aj-master-icon"
            type="button"
            onClick={() => {
              // Open the in-app registration inbox when the parent provides a handler.
              // Other pages retain the existing Messaging & Notifications navigation.
              if (onNotifications) onNotifications();
              else onNavigate("watchlist");
            }}
            title="Open Messaging & Notifications"
            aria-label="Open Messaging & Notifications"
          >
            <Bell size={18} />
            {pendingRegistrationCount > 0
              ? <span aria-label={`${pendingRegistrationCount} pending registration requests`} style={{ position: "absolute", top: 2, right: 1, minWidth: 16, height: 16, padding: "0 4px", display: "grid", placeItems: "center", borderRadius: 99, background: "#dc2626", color: "#fff", fontSize: 9, fontWeight: 900, lineHeight: 1 }}>{pendingRegistrationCount > 99 ? "99+" : pendingRegistrationCount}</span>
              : <i className="aj-master-notification-dot" /> }
          </button>

          <button
            className="aj-master-icon"
            type="button"
            onClick={onToggleTheme}
            title="Toggle theme"
            aria-label="Toggle theme"
          >
            {theme === "light" ? <Sun size={18} /> : <Moon size={18} />}
          </button>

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
        </div>
      </div>

      {activePage !== "home" && (
        <nav
          className="aj-master-nav"
          aria-label="AJ Institutional workspace"
        >
          {navItems.map(({ id, label, Icon }) => (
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
        </nav>
      )}

      {profileOpen &&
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
                border: "1px solid #263b58",
                borderRadius: 14,
                background: "#0b1424",
                color: "#e8eef9",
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
                      color: "#91a8c7",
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
                    border: "1px solid #263b58",
                    borderRadius: 8,
                    background: "#101e32",
                    color: "#cbd5e1",
                    cursor: "pointer",
                  }}
                >
                  <X size={16} />
                </button>
              </div>

              {profileLoading ? (
                <div style={{ color: "#91a8c7", fontSize: 13 }}>
                  Loading account details…
                </div>
              ) : profileError ? (
                <div
                  role="status"
                  style={{
                    color: "#fca5a5",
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
  color: "#91a8c7",
  marginBottom: 5,
  letterSpacing: "0.06em",
};

const profileValueStyle: React.CSSProperties = {
  fontSize: 13,
  lineHeight: 1.5,
  fontWeight: 550,
};