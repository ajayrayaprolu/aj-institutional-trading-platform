//===================================
// src/pages/Terminal.tsx
//==================================

import { useCallback, useEffect, useState } from "react";
import Workspace8 from "../layouts/Workspace8";
import AJInstitutionalMasterHeader, {
  type AJBrokerId,
  type AJBrokerState,
  type AJWorkspacePage,
} from "../components/AJInstitutionalMasterHeader";
import { useTheme } from "../theme/useTheme";
import { useExecutionModeStatus } from "../utils/useExecutionMode";

const BROKERS: Array<{ id: AJBrokerId; label: string }> = [
  { id: "fyers", label: "FYERS" },
  { id: "indstocks", label: "INDSTOCKS" },
  { id: "dhan", label: "DHAN" },
  { id: "aliceblue", label: "AliceBlue" },
  { id: "zerodha", label: "Zerodha" },
];

function navigateTo(page: Exclude<AJWorkspacePage, "home">) {
  const url = new URL(window.location.href);
  url.searchParams.set("feed", url.searchParams.get("feed") || "fyers");

  if (page === "charts") {
    url.searchParams.set("terminal", "1");
    url.searchParams.delete("page");
  } else {
    url.searchParams.set("page", page);
    url.searchParams.delete("terminal");
  }

  window.location.assign(url.toString());
}

export default function Terminal() {
  const { theme, toggleTheme } = useTheme();
  const [brokerStatus, setBrokerStatus] = useState<Partial<Record<AJBrokerId, boolean | undefined>>>({});

  const feed = (
    new URLSearchParams(window.location.search).get("feed") || "fyers"
  ).toLowerCase() as AJBrokerId;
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
    const url = new URL(window.location.href);
    url.searchParams.set("feed", id);
    window.location.assign(url.toString());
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
    const url = new URL(window.location.href);
    url.pathname = "/";
    url.searchParams.delete("page");
    url.searchParams.delete("terminal");
    url.searchParams.delete("terminals");
    url.searchParams.set("feed", url.searchParams.get("feed") || "fyers");
    window.location.assign(url.toString());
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
      const url = new URL(window.location.href);
      url.search = "";
      window.location.assign(url.toString());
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
