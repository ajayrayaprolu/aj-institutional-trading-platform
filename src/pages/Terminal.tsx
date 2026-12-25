import { useCallback, useEffect, useState } from "react";
import Workspace8 from "../layouts/Workspace8";
import AJInstitutionalMasterHeader, {
  type AJBrokerId,
  type AJBrokerState,
  type AJWorkspacePage,
} from "../components/AJInstitutionalMasterHeader";
import { useTheme } from "../theme/useTheme";
import { useExecutionModeStatus } from "../utils/useExecutionMode";
import {
  clearNavigationState,
  getSelectedFeed,
  navigateToPage,
  navigateToWorkspacePage,
  setNavigationUser,
  setSelectedFeed,
} from "../core/navigation/navigationController";

const BROKERS: Array<{ id: AJBrokerId; label: string; }> = [
  { id: "fyers", label: "FYERS" },
  { id: "indstocks", label: "INDSTOCKS" },
  { id: "dhan", label: "DHAN" },
  { id: "aliceblue", label: "AliceBlue" },
  { id: "zerodha", label: "Zerodha" },
];

function navigateTo(page: Exclude<AJWorkspacePage, "home">) {
  navigateToWorkspacePage(page);
}

export default function Terminal() {
  const { theme, toggleTheme } = useTheme();
  const [brokerStatus, setBrokerStatus] = useState<Partial<Record<AJBrokerId, boolean | undefined>>>({});

  const feed = getSelectedFeed("fyers") as AJBrokerId;
  const executionModeStatus = useExecutionModeStatus(feed);

  useEffect(() => {
    let active = true;
    let inFlight = false;
    const refreshBrokerStatus = async () => {
      if (inFlight) return;
      inFlight = true;
      try {
        const statuses = await Promise.all(BROKERS.map(async ({ id }) => {
          try {
            const response = await fetch(`/api/broker-readonly/${id}`, { credentials: "include", cache: "no-store" });
            const data = await response.json().catch(() => null);
            if (response.ok && data?.success === true && data.apiVerified === true && data.account) return [id, true] as const;
            if (data?.configured === false || data?.status === "login_required" || data?.loggedIn === false || data?.hasToken === false || [401, 403].includes(response.status)) return [id, false] as const;
            return [id, undefined] as const;
          } catch {
            return [id, undefined] as const;
          }
        }));
        if (active) setBrokerStatus(Object.fromEntries(statuses));
      } finally {
        inFlight = false;
      }
    };
    void refreshBrokerStatus();
    const timer = window.setInterval(() => void refreshBrokerStatus(), 30_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, []);

  const selectFeed = useCallback((id: AJBrokerId) => {
    setSelectedFeed(id);
    window.dispatchEvent(new CustomEvent("aj:broker-change", {
      detail: { broker: id, feed: id },
    }));
  }, []);

  const brokers: AJBrokerState[] = BROKERS.map((broker) => ({
    ...broker,
    // Feed selection is not proof of an authenticated broker connection.
    connected: brokerStatus[broker.id],
    selected: broker.id === feed,
    onSelect:
      broker.id === feed ? undefined : () => selectFeed(broker.id),
  }));

  const goHome = () => {
    navigateToPage("home");
  };

  const signOut = async () => {
    try {
      await fetch("/api/auth/logout", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      });
    } finally {
      clearNavigationState();
      setNavigationUser(null);
      window.location.assign("/");
    }
  };

  return (
    <div
      className="aj-admin-terminal-page"
      style={{
        height: "100vh",
        minHeight: 0,
        display: "flex",
        flexDirection: "column",
        overflow: "hidden",
      }}
    >
      {/* Hide only the secondary workspace navigation on this page. */}
      <style>{`
        .aj-admin-terminal-page nav.aj-master-nav {
          display: none !important;
        }
      `}</style>

      {/* Preserve the complete top header and its controls. */}
      <AJInstitutionalMasterHeader
        activePage="charts"
        brokers={brokers}
        onNavigate={navigateTo}
        onHome={goHome}
        onToggleTheme={toggleTheme}
        theme={theme}
        onSignOut={() => void signOut()}
      />

      {/* Preserve the administrative terminal charts. */}
      <div
        className="aj-charts-workspace"
        style={{
          flex: "1 1 auto",
          minHeight: 0,
          minWidth: 0,
          overflow: "hidden",
        }}
      >
        <Workspace8 executionBroker={feed} executionMode={executionModeStatus.mode} executionModeStatus={executionModeStatus} themeOverride={theme} settingsOverlayTop={126} showToolbarThemeToggle={false} />
      </div>
    </div>
  );
}
