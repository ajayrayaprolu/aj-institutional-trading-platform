//=============================
//  src/App.tsx
//=============================

import { offerBrokerCallbackRelay } from "./utils/brokerCallbackRelay";
import { lazy, Suspense, useCallback, useEffect, useState, type ReactNode } from "react";
import AlgoHome from "./pages/AlgoHome";

// AJ_LAZY_ROUTES_V1 — keep the default AlgoHome route eager; defer other pages.
const Terminal = lazy(() => import("./pages/Terminal"));
const LiveChartsSignals = lazy(() => import("./pages/LiveChartsSignals"));
const AlgoUtilityPages = lazy(() => import("./pages/AlgoUtilityPages"));
const BrokersIntegrations = lazy(() => import("./pages/BrokersIntegrations"));
const Messagingwatchlist = lazy(() => import("./pages/Messagingwatchlist"));
const AlgoMonitorPage = lazy(() => import("./pages/AlgoMonitorPage"));
const PositionsOrdersPage = lazy(() => import("./pages/PositionsOrdersPage"));
const StrategiesBuilderPage = lazy(() => import("./pages/StrategiesBuilderPage"));
const BacktestLabPage = lazy(() => import("./pages/BacktestLabPage"));
const AJLocalLogin = lazy(() => import("./auth/AJLocalLogin"));
const AdminAccessPage = lazy(() => import("./pages/AdminAccessPage"));
const OpenAlgoChartTestPage = lazy(() => import("./pages/OpenAlgoChartTestPage"));

const AJPageLoading = () => (
  <main role="status" aria-live="polite" style={{ minHeight: "45vh", display: "grid", placeItems: "center", color: "inherit" }}>
    Loading workspace…
  </main>
);
import { UserRound, LogOut } from "lucide-react";
import AJInstitutionalMasterHeader, { type AJBrokerState, type AJWorkspacePage } from "./components/AJInstitutionalMasterHeader";
// AJ_HEADER_FOLLOWS_CHART_V1: Live Charts page highlights the broker of the selected chart
import AJChartAwareHeader from "./components/AJChartAwareHeader";
import { useTheme } from "./theme/ThemeContext";

type AuthState = "checking" | "signed-out" | "signed-in";
type Broker = "fyers" | "indstocks" | "aliceblue" | "zerodha" | "dhan";

const BROKERS: { id: Broker; name: string; description: string }[] = [
  { id: "fyers", name: "FYERS", description: "Broker connection must be verified" },
  { id: "indstocks", name: "INDSTOCKS", description: "Broker connection must be verified" },
  { id: "dhan", name: "DHAN", description: "Broker connection must be verified" },
  { id: "aliceblue", name: "AliceBlue", description: "Broker connection must be verified" },
  { id: "zerodha", name: "Zerodha", description: "Broker connection must be verified" }
];

/* AJ_BROKER_ACCESS_UI_V1 */
function BrokerSelection({ onLogout, allowedBrokers, isAdmin, isTenantAdmin, isAIOpsUser }: { onLogout: () => void; allowedBrokers: Broker[]; isAdmin: boolean; isTenantAdmin: boolean; isAIOpsUser: boolean }) {
  const [selected, setSelected] = useState<Broker | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [loginEmail, setLoginEmail] = useState("");

  useEffect(() => {
    let active = true;

    fetch("/api/auth/me", {
      credentials: "include",
      cache: "no-store",
    })
      .then((response) => response.json())
      .then((session) => {
        if (active && session.authenticated) {
          setLoginEmail(session.user?.email ?? "");
        }
      })
      .catch(() => {});

    return () => {
      active = false;
    };
  }, []);

  const availableBrokers = isAdmin ? BROKERS : BROKERS.filter((broker) => allowedBrokers.includes(broker.id));

  async function openWorkspace() {
    if (!selected || busy) return;
    setBusy(true);
    setMessage("");

    try {
      const response = await fetch("/api/auth/me", {
        credentials: "include",
        cache: "no-store"
      });
      const session = await response.json() as { authenticated?: boolean; user?: { role?: string; access?: { brokers?: Broker[] } } };
      if (!response.ok || !session.authenticated) {
        onLogout();
        return;
      }

      const sessionAllowed = session.user?.role === "admin" || (session.user?.access?.brokers ?? []).includes(selected);
      if (!sessionAllowed) { setMessage("This broker is not assigned to your account."); return; }
      // This is a UI selection only. It does not establish broker connectivity.
      const url = new URL(window.location.href);
      const requestedPage = url.searchParams.get("page");
      url.searchParams.delete("page");
      url.searchParams.delete("terminal");
      // Preserve an explicitly requested Backtest Lab destination across broker selection.
      if (requestedPage === "backtest") {
        url.searchParams.set("page", "backtest");
      }
      url.searchParams.set("feed", selected);
      window.history.replaceState({}, "", url.toString());
      window.dispatchEvent(new PopStateEvent("popstate"));
    } catch {
      setMessage("Could not verify your AJ session. Check the backend connection.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="aj-broker-shell">
      <section className="aj-broker-card">
        <header className="aj-broker-head">
          <div className="aj-broker-logo">AJ</div>
          <div>
            <h1>Choose your broker</h1>
            <p>Select the account context for your workspace.</p>
          </div>
        </header>

        <div className="aj-broker-select-wrap">
          {/* AJ_BROKER_DROPDOWN_V1 */}
          <label className="aj-broker-select-label" htmlFor="aj-broker-select">
            Select broker
          </label>
          <select
            id="aj-broker-select"
            className="aj-broker-select"
            value={selected ?? ""}
            onChange={(event) => {
              const value = event.target.value;
              setSelected(
                BROKERS.some((broker) => broker.id === value)
                  ? value as Broker
                  : null
              );
              setMessage("");
            }}
            disabled={busy}
          >
            <option value="">Choose a broker...</option>
            {availableBrokers.map((broker) => (
              <option key={broker.id} value={broker.id}>
                {broker.name}
              </option>
            ))}
          </select>
          <p className="aj-broker-select-hint">
            Choose one broker to open its workspace. Selection alone does not
            confirm configuration or authentication.
          </p>
        </div>

        {message && <p className="aj-broker-message" role="status">{message}</p>}

        <button
          className="aj-broker-continue"
          type="button"
          disabled={!selected || busy}
          onClick={openWorkspace}
        >
          {busy ? "Verifying session.." : "Open workspace"}
        </button>
        {(isAdmin || isTenantAdmin || isAIOpsUser) && <a href="/admin/manage" style={{ display: "block", marginTop: 14, textAlign: "center", color: "#93c5fd" }}>Manage users and broker access</a>}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            gap: 12,
            marginTop: 14,
          }}
        >
          <span
            title={loginEmail || "Signed-in profile"}
            aria-label={loginEmail || "Signed-in profile"}
            style={{
              width: 36,
              height: 36,
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              border: "1px solid #293449",
              borderRadius: 10,
              color: "#aab8d2",
            }}
          >
            <UserRound size={19} />
          </span>

          <span
            title={loginEmail || "Signed-in profile"}
            style={{ color: "#94a3b8", fontSize: 12 }}
          >
            {loginEmail || "Signed-in user"}
          </span>

          <button
            className="aj-broker-logout aj-icon-button"
            type="button"
            onClick={onLogout}
            title="Sign out"
            aria-label="Sign out"
            style={{
              width: 40,
              height: 40,
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              margin: 0,
              padding: 0,
              border: "1px solid #293449",
              borderRadius: 10,
              background: "transparent",
              color: "#aab8d2",
              cursor: "pointer",
            }}
          >
            <LogOut size={17} />
          </button>
        </div>
        <p className="aj-broker-note">
          Selection does not mean the broker is connected. Connection status will only
          change after account-specific authentication and data checks succeed.
        </p>
      </section>

      <style>{`
        .aj-broker-shell {
          min-height:100vh; display:grid; place-items:center; padding:24px;
          box-sizing:border-box; background:var(--background,#0b1020);
          color:var(--foreground,#eef2ff); font-family:inherit;
        }
        .aj-broker-card {
          box-sizing:border-box; width:min(100%,650px); padding:30px;
          border:1px solid var(--border,#29344a); border-radius:18px;
          background:var(--card,#111a2b); box-shadow:0 24px 70px #0003;
        }
        .aj-broker-head {display:flex; align-items:center; gap:14px; margin-bottom:24px}
        .aj-broker-logo {
          display:grid; place-items:center; width:48px; height:48px;
          border-radius:12px; background:#3349a8; color:#fff; font-weight:800; font-size:20px;
        }
        .aj-broker-head h1 {margin:0; font-size:24px}
        .aj-broker-head p {margin:7px 0 0; color:#94a3b8; font-size:13px}
        .aj-broker-select-wrap {display:grid; gap:10px}
        .aj-broker-select-label {font-size:13px; font-weight:700}
        .aj-broker-select {
          box-sizing:border-box; width:100%; min-height:48px; padding:12px 14px;
          border:1px solid var(--border,#29344a); border-radius:10px;
          background:var(--background,#0b1020); color:inherit;
          font:inherit; cursor:pointer;
        }
        .aj-broker-select:focus {
          outline:2px solid #7185ff; outline-offset:2px;
        }
        .aj-broker-select-hint {margin:2px 0 0; color:#94a3b8; font-size:12px; line-height:1.6}
        .aj-broker-option {
          display:flex; align-items:center; gap:12px; width:100%; text-align:left;
          padding:15px; border:1px solid var(--border,#29344a); border-radius:11px;
          background:transparent; color:inherit; cursor:pointer;
        }
        .aj-broker-option.selected {border-color:#7185ff; background:#4059c71a}
        .aj-broker-radio {color:#9eafff; font-size:18px}
        .aj-broker-copy {display:grid; gap:5px; flex:1}
        .aj-broker-copy small {color:#94a3b8; font-size:12px}
        .aj-broker-status {font-size:11px; color:#d8b979; white-space:nowrap}
        .aj-broker-continue {
          width:100%; min-height:46px; margin-top:20px; border:0; border-radius:9px;
          background:#4059c7; color:white; font-weight:700; cursor:pointer;
        }
        .aj-broker-continue:disabled {opacity:1; background:#4059c7; color:#fff; cursor:not-allowed}
        .aj-broker-continue:not(:disabled):hover {background:#00539C; color:#fff}
        .aj-broker-logout {
          display:block; margin:14px auto 0; border:0; background:transparent;
          color:#aab8d2; cursor:pointer; padding:6px;
        }
        .aj-broker-note,.aj-broker-message {font-size:12px; line-height:1.6; color:#94a3b8}
        .aj-broker-note {margin:20px 0 0; padding-top:14px; border-top:1px solid var(--border,#29344a)}
        .aj-broker-message {color:#f5d38b}
        @media(max-width:480px) {
          .aj-broker-card {padding:20px}
          .aj-broker-status {font-size:10px}
        }
      `}</style>
    </main>
  );
}

function App() {
  const { theme, toggleTheme } = useTheme();
  const [authState, setAuthState] = useState<AuthState>("checking");
  const [authRole, setAuthRole] = useState<string | null>(null);
  const [authTenantRole, setAuthTenantRole] = useState<string | null>(null);
  const [authPlatformRole, setAuthPlatformRole] = useState<string | null>(null);
  const [ajWelcomeBack, setAjWelcomeBack] = useState(false); // AJ_WELCOME_BACK_LOGOUT_V4
  const [allowedBrokers, setAllowedBrokers] = useState<Broker[]>([]);
  const [allowedFeatures, setAllowedFeatures] = useState<string[]>([]);
  const [brokerConnectionStatus, setBrokerConnectionStatus] = useState<Partial<Record<Broker, boolean>>>({});
  // AJ_GLOBAL_HEADER_PATCH_V1: client-side URL changes; preserve the App/header instance.
  const [, setAjRouteRevision] = useState(0);
  useEffect(() => {
    const onAjPopState = () => setAjRouteRevision((revision) => revision + 1);
    window.addEventListener("popstate", onAjPopState);
    return () => window.removeEventListener("popstate", onAjPopState);
  }, []);

  // Verify only brokers assigned to this authenticated user.
  // Platform admins with role "admin" retain the existing full-catalogue behavior.
  useEffect(() => {
    if (authState !== "signed-in") {
      // Broker status is only rendered for signed-in sessions. Logout clears
      // it explicitly, avoiding a synchronous state update from this effect.
      return;
    }

    let active = true;
    let inFlight = false;

    const refreshBrokerStatuses = async () => {
      if (inFlight) return;
      inFlight = true;

      try {
        const brokersToCheck = authRole === "admin"
          ? BROKERS
          : BROKERS.filter(({ id }) => allowedBrokers.includes(id));

        const results = await Promise.all(brokersToCheck.map(async ({ id: broker }) => {
          try {
            const response = await fetch(`/api/broker-readonly/${broker}`, {
              credentials: "include",
              cache: "no-store",
            });

            const data = await response.json().catch(() => null) as {
              success?: boolean;
              code?: string;
              configured?: boolean;
              loggedIn?: boolean;
              hasToken?: boolean;
              status?: string;
              apiVerified?: boolean;
              account?: Record<string, unknown> | null;
            } | null;

            if (response.ok && data?.success === true &&
                data.apiVerified === true && data.account) {
              return [broker, true] as const;
            }

            if (data?.configured === false || data?.status === "login_required" ||
                data?.loggedIn === false || data?.hasToken === false ||
                response.status === 401 || response.status === 403 ||
                data?.code === "BROKER_NOT_AUTHENTICATED" ||
                data?.code === "BROKER_SCOPE_REQUIRED") {
              return [broker, false] as const;
            }

            return [broker, undefined] as const;
          } catch {
            return [broker, undefined] as const;
          }
        }));

        if (!active) return;

        setBrokerConnectionStatus(() => {
          const next: Partial<Record<Broker, boolean>> = {};
          for (const [broker, connected] of results) {
            if (typeof connected === "boolean") next[broker] = connected;
          }
          return next;
        });
      } finally {
        inFlight = false;
      }
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") void refreshBrokerStatuses();
    };

    void refreshBrokerStatuses();
    const timer = window.setInterval(() => void refreshBrokerStatuses(), 30000);
    window.addEventListener("focus", refreshBrokerStatuses);
    document.addEventListener("visibilitychange", onVisibilityChange);

    return () => {
      active = false;
      window.clearInterval(timer);
      window.removeEventListener("focus", refreshBrokerStatuses);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [authState, authRole, allowedBrokers]);

  const checkSession = useCallback(async () => {
    try {
      const response = await fetch("/api/auth/me", {
        credentials: "include",
        cache: "no-store"
      });
      const session = await response.json() as {
        authenticated?: boolean;
        user?: {
          role?: string;
          access?: { brokers?: Broker[]; features?: string[] };
          tenantMembership?: { tenantId?: string; tenantName?: string; role?: string } | null;
          platformRole?: string | null;
        };
      };
      const authenticated = response.ok && session.authenticated === true;
      setAuthRole(authenticated ? session.user?.role ?? null : null);
      setAuthTenantRole(authenticated ? session.user?.tenantMembership?.role ?? null : null);
      setAuthPlatformRole(authenticated ? session.user?.platformRole ?? null : null);
      setAllowedBrokers(authenticated ? session.user?.access?.brokers ?? [] : []);
      setAllowedFeatures(authenticated ? session.user?.access?.features ?? [] : []);
      setAuthState(authenticated ? "signed-in" : "signed-out");
    } catch {
      setAuthState((current) => current === "signed-in" ? "signed-in" : "checking");
    }
  }, []);

  useEffect(() => {
    // Defer the initial session check out of the effect's synchronous body.
    const timer = window.setTimeout(() => { void checkSession(); }, 0);
    return () => window.clearTimeout(timer);
  }, [checkSession]);

  const logout = useCallback(async () => {
    try {
      await fetch("/api/auth/logout", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: "{}"
      });
    } finally {
      setAuthState("signed-out");
      setAuthRole(null);
      setAuthTenantRole(null);
      setAuthPlatformRole(null);
      setAjWelcomeBack(true);
      setAllowedBrokers([]);
      setAllowedFeatures([]);
      setBrokerConnectionStatus({});
      const url = new URL(window.location.href);
      url.search = "";
      window.history.replaceState({}, "", url.toString());
    }
  }, []);

  if (authState === "checking") {
    return <main style={{ minHeight: "100vh", display: "grid", placeItems: "center" }}>
      Checking AJ sessions..
    </main>;
  }

  if (authState === "signed-out") {
    return (
      <div className="aj-workspace-shell">
        <Suspense fallback={<AJPageLoading />}><AJLocalLogin onAuthenticated={() => void checkSession()} welcomeBack={ajWelcomeBack} /></Suspense>
      </div>
    );
  }

  // AJ_ADMIN_ACCESS_ROUTE_V1 — actual account-management UI; adminaccess.html remains documentation.
  const adminPath = window.location.pathname.replace(/\/+$/, "") || "/";
  if (adminPath === "/admin" || adminPath === "/admin/manage") {
    if (authRole !== "admin" && authTenantRole !== "tenant_admin" && authPlatformRole !== "aiops_user") {
      return (
        <main style={{ minHeight: "100vh", display: "grid", placeItems: "center", padding: 24 }}>
          <section>
            <h1>Administrator access required</h1>
            <p>Sign in with a platform administrator or an active Tenant Admin account to manage tenant users.</p>
            <a href="/">Return to AJ sign in</a>
          </section>
        </main>
      );
    }
    return <Suspense fallback={<AJPageLoading />}><AdminAccessPage isPlatformAdmin={authRole === "admin"} isAIOpsUser={authPlatformRole === "aiops_user"} /></Suspense>;
  }

  const openAlgoTestParams = new URLSearchParams(window.location.search);
  if (openAlgoTestParams.get("page") === "openalgo-test") {
    if (authRole !== "admin") {
      return (
        <main style={{ minHeight: "100vh", display: "grid", placeItems: "center", padding: 24 }}>
          <section>
            <h1>Administrator access required</h1>
            <p>The OpenAlgo evaluation page is restricted to platform administrators.</p>
            <a href="/">Return to AJ Institutional</a>
          </section>
        </main>
      );
    }
    return <Suspense fallback={<AJPageLoading />}><OpenAlgoChartTestPage /></Suspense>;
  }

  const params = new URLSearchParams(window.location.search);
  const currentPath = window.location.pathname.replace(/\/+$/, "") || "/";
  if (currentPath === "/admin") { window.location.replace("/"); return null; }
  const feed = (params.get("feed") || "").toLowerCase();
  const pathname = window.location.pathname.replace(/\/+$/, "") || "/";
  const isAdminTerminal =
    pathname === "/terminals" || params.has("terminals");

  if (isAdminTerminal) {
    if (authRole !== "admin") {
      return (
        <main style={{
          minHeight: "100vh",
          display: "grid",
          placeItems: "center",
          padding: 24,
          background: "#0b1020",
          color: "#e2e8f0",
          fontFamily: "inherit"
        }}>
          <section style={{
            maxWidth: 520,
            padding: 28,
            border: "1px solid #334155",
            borderRadius: 16,
            background: "#111827"
          }}>
            <h1>Administrator access required</h1>
            <p>Your signed-in account does not have the administrator role.</p>
            <a href="/" style={{ color: "#93c5fd" }}>Return to AlgoHome</a>
          </section>
        </main>
      );
    }

    return <Suspense fallback={<AJPageLoading />}><Terminal /></Suspense>;
  }

  const validBroker = BROKERS.some((broker) => broker.id === feed);

  if (!validBroker || (authRole !== "admin" && !allowedBrokers.includes(feed as Broker))) {
    return (
      <div className="aj-workspace-shell aj-broker-selection-shared-header">
        <AJInstitutionalMasterHeader
          activePage="home"
          brokers={[]}
          onNavigate={() => {}}
          onHome={() => {}}
          onToggleTheme={toggleTheme}
          theme={theme}
          onSignOut={() => void logout()}
          profileLabel="Account"
        />
        <BrokerSelection onLogout={() => void logout()} allowedBrokers={allowedBrokers} isAdmin={authRole === "admin"} isTenantAdmin={authTenantRole === "tenant_admin"} isAIOpsUser={authPlatformRole === "aiops_user"} />
      </div>
    );
  }

  let page: ReactNode = <AlgoHome />;
  const requiredFeatureByPage: Record<string, string> = { backtest: "strategies", strategies: "strategies", positions: "positions", monitor: "monitor", brokers: "broker-config", watchlist: "messaging-config" };
  const requestedPage = params.get("page") || "";
  const requiredFeature = params.get("terminal") === "1" ? "terminal" : requiredFeatureByPage[requestedPage];
  if (authRole !== "admin" && requiredFeature && !allowedFeatures.includes(requiredFeature)) {
    return <main style={{ padding: 32 }}><h1>Access restricted</h1><p>This feature has not been assigned to your account.</p><a href="/">Return to broker selection</a></main>;
  }
  if (params.get("terminal") === "1") {
    page = <LiveChartsSignals feed={feed} />;
  } else if (params.get("page") === "backtest") {
    page = <BacktestLabPage />;
  } else if (params.get("page") === "strategies") {
    page = <StrategiesBuilderPage />;
  } else if (params.get("page") === "positions") {
    page = <PositionsOrdersPage />;
  } else if (params.get("page") === "monitor") {
    page = <AlgoMonitorPage />;
  } else {
    const utilityPage = params.get("page");
    if (
      utilityPage === "brokers" ||
      utilityPage === "watchlist" ||
      utilityPage === "indicators"
    ) {
      page = utilityPage === "brokers" ? <BrokersIntegrations /> : utilityPage === "watchlist" ? <Messagingwatchlist /> : <AlgoUtilityPages page={utilityPage} />;
    }
  }

  // Shared shell is used only for workspace pages. AlgoHome retains its existing
  // working header, broker indicators, profile actions and navigation.
  const activeParam = params.get("page") || "";
  const activePage: AJWorkspacePage | null =
    params.get("terminal") === "1" ? "charts" :
    activeParam === "backtest" || activeParam === "strategies" ? "strategies" :
    activeParam === "positions" ? "positions" :
    activeParam === "monitor" ? "monitor" :
    activeParam === "brokers" ? "brokers" :
    activeParam === "watchlist" ? "watchlist" :
    activeParam === "indicators" ? "indicators" : null;

  function navigateWorkspace(nextPage: Exclude<AJWorkspacePage, "home">) {
    const url = new URL(window.location.href);
    url.searchParams.set("feed", feed);
    if (nextPage === "charts") {
      url.searchParams.delete("page");
      url.searchParams.set("terminal", "1");
    } else {
      url.searchParams.delete("terminal");
      url.searchParams.set("page", nextPage);
    }
    window.history.pushState({}, "", url.toString()); window.dispatchEvent(new PopStateEvent("popstate"));
  }

  function navigateHome() {
    // Always return to the canonical app root, discarding stale workspace routes.
    // Preserve the currently selected broker without changing authentication state.
    const url = new URL("/", window.location.origin);
    url.searchParams.set("feed", feed);
    window.history.pushState({}, "", url.toString()); window.dispatchEvent(new PopStateEvent("popstate"));
  }

  async function verifyBrokerAfterReconnect(nextFeed: Broker) {
    try {
      const response = await fetch(`/api/broker-readonly/${encodeURIComponent(nextFeed)}`, {
        credentials: "include",
        cache: "no-store",
        headers: { Accept: "application/json" },
      });
      const result = await response.json().catch(() => null) as {
        success?: boolean;
        apiVerified?: boolean;
        account?: unknown;
      } | null;
      const verified = response.ok && result?.success === true &&
        result.apiVerified === true && Boolean(result.account);

      setBrokerConnectionStatus((previous) => ({ ...previous, [nextFeed]: verified }));
      if (!verified) {
        window.alert(
          `${nextFeed.toUpperCase()} authorization was attempted, but its read-only broker API could not be verified. The header will not show it as connected. Check the broker response and try again.`
        );
      }
    } catch {
      setBrokerConnectionStatus((previous) => ({ ...previous, [nextFeed]: false }));
      window.alert(
        `Unable to verify ${nextFeed.toUpperCase()} after reconnect. Its connection status remains unverified.`
      );
    }
  }

  function startBrokerLoginPopup(nextFeed: Broker, loginPath: string) {
    const popup = window.open(
      loginPath,
      `aj-broker-auth-${nextFeed}`,
      "popup=yes,width=560,height=780,resizable=yes,scrollbars=yes"
    );

    if (!popup) {
      window.alert("The broker login popup was blocked. Allow popups for this site and try again.");
      return;
    }

    offerBrokerCallbackRelay(nextFeed, popup);

    let finalized = false;
    const authHandles: {
      closePoll?: number;
      timeout?: number;
      onMessage: (event: MessageEvent) => void;
    } = { onMessage: () => undefined };

    const cleanup = () => {
      window.removeEventListener("message", authHandles.onMessage);
      if (authHandles.closePoll !== undefined) window.clearInterval(authHandles.closePoll);
      if (authHandles.timeout !== undefined) window.clearTimeout(authHandles.timeout);
    };

    const verify = async () => {
      if (finalized) return;
      finalized = true;
      cleanup();
      await verifyBrokerAfterReconnect(nextFeed);
    };

    authHandles.onMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      const message = event.data as {
        type?: string;
        provider?: string;
        status?: string;
        message?: string;
      } | null;

      if (message?.type !== "AJ_BROKER_AUTH" || message.provider !== nextFeed) return;

      if (message.status === "error") {
        if (finalized) return;
        finalized = true;
        cleanup();
        window.alert(message.message || `${nextFeed.toUpperCase()} authorization failed. Check the broker login window and try again.`);
        return;
      }

      if (message.status === "success") void verify();
    };

    window.addEventListener("message", authHandles.onMessage);

    // The callback pages close the popup after success. This also covers
    // browsers/providers that complete login without delivering postMessage.
    authHandles.closePoll = window.setInterval(() => {
      if (popup.closed) void verify();
    }, 500);

    authHandles.timeout = window.setTimeout(() => {
      if (finalized) return;
      finalized = true;
      cleanup();
      window.alert(`${nextFeed.toUpperCase()} authorization has not completed yet. The existing connection status was not changed.`);
    }, 5 * 60 * 1000);
  }

  async function reconnectIndstocks() {
    try {
      // Never delete/replace a token when the user's scoped credentials are
      // missing. The refresh endpoint is destructive to the old cached session
      // before it can know whether fresh credentials will be accepted.
      const statusResponse = await fetch("/api/indstocks/status", {
        credentials: "include",
        cache: "no-store",
        headers: { Accept: "application/json" },
      });
      const status = await statusResponse.json().catch(() => null) as {
        configured?: boolean;
        status?: string;
      } | null;

      if (!statusResponse.ok || !status) {
        window.alert("Unable to read INDSTOCKS configuration for the current account. No refresh was attempted.");
        return;
      }

      if (status.configured !== true) {
        setBrokerConnectionStatus((previous) => ({ ...previous, indstocks: false }));
        window.alert("INDSTOCKS credentials are not configured for this account. Open Integrations & Settings or contact your tenant administrator before reconnecting.");
        return;
      }

      const refreshResponse = await fetch("/api/indstocks/refresh", {
        method: "POST",
        credentials: "include",
        cache: "no-store",
        headers: { Accept: "application/json" },
      });
      const refresh = await refreshResponse.json().catch(() => null) as {
        success?: boolean;
        message?: string;
      } | null;

      if (!refreshResponse.ok || refresh?.success !== true) {
        setBrokerConnectionStatus((previous) => ({ ...previous, indstocks: false }));
        window.alert(refresh?.message || "INDSTOCKS could not issue a fresh token for the current account. Check its saved credentials and retry.");
        return;
      }

      // A fresh token is not itself proof that the required provider APIs work.
      await verifyBrokerAfterReconnect("indstocks");
    } catch {
      setBrokerConnectionStatus((previous) => ({ ...previous, indstocks: false }));
      window.alert("INDSTOCKS reconnect failed before API verification. Check the backend diagnostics and retry.");
    }
  }

  async function reconnectDhan() {
    try {
      // Never delete/replace a token when the user's scoped credentials are
      // missing. The refresh endpoint is destructive to the old cached session
      // before it can know whether fresh credentials will be accepted.
      const statusResponse = await fetch("/api/dhan/status", {
        credentials: "include",
        cache: "no-store",
        headers: { Accept: "application/json" },
      });
      const status = await statusResponse.json().catch(() => null) as {
        configured?: boolean;
        status?: string;
      } | null;

      if (!statusResponse.ok || !status) {
        window.alert("Unable to read DHAN configuration for the current account. No refresh was attempted.");
        return;
      }

      if (status.configured !== true) {
        setBrokerConnectionStatus((previous) => ({ ...previous, dhan: false }));
        window.alert("DHAN credentials are not configured for this account. Open Integrations & Settings or contact your tenant administrator before reconnecting.");
        return;
      }

      const refreshResponse = await fetch("/api/dhan/refresh", {
        method: "POST",
        credentials: "include",
        cache: "no-store",
        headers: { Accept: "application/json" },
      });
      const refresh = await refreshResponse.json().catch(() => null) as {
        success?: boolean;
        message?: string;
      } | null;

      if (!refreshResponse.ok || refresh?.success !== true) {
        setBrokerConnectionStatus((previous) => ({ ...previous, dhan: false }));
        window.alert(refresh?.message || "DHAN could not issue a fresh token for the current account. Check its saved credentials and retry.");
        return;
      }

      // A fresh token is not itself proof that the required provider APIs work.
      await verifyBrokerAfterReconnect("dhan");
    } catch {
      setBrokerConnectionStatus((previous) => ({ ...previous, dhan: false }));
      window.alert("DHAN reconnect failed before API verification. Check the backend diagnostics and retry.");
    }
  }

  async function brokerNeedsConfiguration(broker: Broker): Promise<boolean> {
    try {
      const response = await fetch(`/api/${broker}/status`, {
        credentials: "include",
        cache: "no-store",
        headers: { Accept: "application/json" },
      });
      const body = await response.json().catch(() => null) as { configured?: boolean; status?: string } | null;
      return Boolean(body && (body.configured === false || body.status === "credentials_not_configured"));
    } catch {
      return false;
    }
  }

  function reconnectBroker(nextFeed: Broker, alreadyConfirmed = false) {
    void (async () => {
      if (await brokerNeedsConfiguration(nextFeed)) {
        const notConfigured = `${nextFeed.toUpperCase()} credentials are not configured for your account.`;
        if (authRole === "admin" || allowedFeatures.includes("broker-config")) {
          if (window.confirm(`${notConfigured}\n\nOpen Integrations & Settings?`)) {
            window.history.pushState({}, "", `/?page=brokers&feed=${encodeURIComponent(nextFeed)}`); window.dispatchEvent(new PopStateEvent("popstate"));
          }
        } else {
          window.alert(`${notConfigured} Contact your tenant administrator to configure the broker.`);
        }
        return;
      }
      reconnectBrokerConfigured(nextFeed, alreadyConfirmed);
    })();
  }

  function reconnectBrokerConfigured(nextFeed: Broker, alreadyConfirmed = false) {
    if (authRole !== "admin" && !allowedBrokers.includes(nextFeed)) {
      window.alert(`${nextFeed.toUpperCase()} is not assigned to your account. Contact your tenant administrator.`);
      return;
    }

    const message = (nextFeed === "indstocks" || nextFeed === "dhan")
      ? `Regenerate the ${nextFeed.toUpperCase()} access token for the current signed-in account, then verify the broker API?`
      : `Start the existing ${nextFeed.toUpperCase()} login flow for the current signed-in account?`;

    if (!alreadyConfirmed && !window.confirm(message)) return;

    if (nextFeed === "indstocks") {
      void reconnectIndstocks();
      return;
    } else if (nextFeed === "dhan") {
      void reconnectDhan();
      return;
    }

    const loginPaths: Partial<Record<Broker, string>> = {
      fyers: "/api/fyers/login",
      aliceblue: "/api/aliceblue/login?force=1",
      zerodha: "/api/zerodha/login",
    };
    const loginPath = loginPaths[nextFeed];

    if (!loginPath) {
      window.alert(
        `${nextFeed.toUpperCase()} does not have a confirmed interactive reconnect route in this application. Open Integrations & Settings or contact your tenant administrator.`
      );
      return;
    }

    // These callback handlers use window.opener/postMessage and are designed
    // for a popup. Navigating the app tab directly leaves the user on callback HTML.
    startBrokerLoginPopup(nextFeed, loginPath);
  }


  async function selectBroker(nextFeed: Broker) {
    if (authRole !== "admin" && !allowedBrokers.includes(nextFeed)) {
      window.alert(`${nextFeed.toUpperCase()} is not assigned to your account. Contact your tenant administrator.`);
      return;
    }

    const settingsUrl = `/?page=brokers&feed=${encodeURIComponent(nextFeed)}`;
    const canManageBrokerConfig =
      authRole === "admin" || allowedFeatures.includes("broker-config");

    const statusPaths: Partial<Record<Broker, string>> = {
      fyers: "/api/fyers/status",
      indstocks: "/api/indstocks/status",
      dhan: "/api/dhan/status",
      aliceblue: "/api/aliceblue/status",
      zerodha: "/api/zerodha/status",
    };

    const loginPaths: Partial<Record<Broker, string>> = {
      fyers: "/api/fyers/login",
      aliceblue: "/api/aliceblue/login?force=1",
      zerodha: "/api/zerodha/login",
    };

    const statusPath = statusPaths[nextFeed];

    if (!statusPath) {
      window.alert(`No verified status endpoint is configured for ${nextFeed.toUpperCase()}. The feed was not switched.`);
      return;
    }

    try {
      const verifyResponse = await fetch(
        `/api/broker-readonly/${encodeURIComponent(nextFeed)}`,
        {
          credentials: "include",
          cache: "no-store",
          headers: { Accept: "application/json" },
        }
      );

      const verification = await verifyResponse.json().catch(() => null) as {
        success?: boolean;
        apiVerified?: boolean;
        account?: unknown;
      } | null;

      if (
        verifyResponse.ok &&
        verification?.success === true &&
        verification.apiVerified === true &&
        verification.account
      ) {
        const url = new URL(window.location.href);
        url.searchParams.set("feed", nextFeed);
        window.history.pushState({}, "", url.toString()); window.dispatchEvent(new PopStateEvent("popstate"));
        return;
      }

      const statusResponse = await fetch(statusPath, {
        credentials: "include",
        cache: "no-store",
        headers: { Accept: "application/json" },
      });

      const status = await statusResponse.json().catch(() => null) as {
        configured?: boolean;
        loggedIn?: boolean;
        status?: string;
        message?: string;
      } | null;

      if (statusResponse.status === 401 || statusResponse.status === 403) {
        window.alert(
          `${nextFeed.toUpperCase()} access was denied or its session scope is unavailable. Check your broker assignment and account permissions.`
        );
        return;
      }

      // Zerodha's current backend bundle exposes /api/zerodha/login but has
      // no GET /api/zerodha/status route. Do not strand reconnect on that 404:
      // start the existing scoped OAuth popup, then verify via broker-readonly.
      if (statusResponse.status === 404 && loginPaths[nextFeed]) {
        if (window.confirm(
          `${nextFeed.toUpperCase()} status endpoint is unavailable, so its session cannot be inspected. Start the existing broker login flow and verify the API afterward?`
        )) {
          startBrokerLoginPopup(nextFeed, loginPaths[nextFeed]!);
        }
        return;
      }

      if (!statusResponse.ok || !status) {
        window.alert(
          `Unable to determine ${nextFeed.toUpperCase()} configuration or login status. The feed was not switched. Please retry.`
        );
        return;
      }

      if (
        status.configured === false ||
        status.status === "credentials_not_configured"
      ) {
        const message =
          `${nextFeed.toUpperCase()} credentials are not configured for the applicable account.`;

        if (canManageBrokerConfig) {
          if (window.confirm(`${message}\n\nOpen Integrations & Settings?`)) {
            window.history.pushState({}, "", settingsUrl); window.dispatchEvent(new PopStateEvent("popstate"));
          }
        } else {
          window.alert(`${message} Contact your tenant administrator to configure the broker.`);
        }
        return;
      }

      if (status.loggedIn !== true && status.status !== "connected") {
        const loginPath = loginPaths[nextFeed];

        if (nextFeed === "indstocks") {
          if (window.confirm("INDSTOCKS is configured but needs a fresh token. Reconnect this account and verify its API?")) {
            void reconnectBroker(nextFeed, true);
          }
        } else if (nextFeed === "dhan") {
          if (window.confirm("DHAN is configured but needs a fresh token. Reconnect this account and verify its API?")) {
            void reconnectBroker(nextFeed, true);
          }
        } else if (loginPath) {
          if (
            window.confirm(
              `${nextFeed.toUpperCase()} is configured but requires login. Start its existing broker login flow now?`
            )
          ) {
            startBrokerLoginPopup(nextFeed, loginPath);
          }
        } else {
          window.alert(
            `${nextFeed.toUpperCase()} requires session attention, but no existing login route is configured here.`
          );

          if (
            canManageBrokerConfig &&
            window.confirm("Open Integrations & Settings?")
          ) {
            window.history.pushState({}, "", settingsUrl); window.dispatchEvent(new PopStateEvent("popstate"));
          }
        }
        return;
      }

      if (window.confirm(
        `${nextFeed.toUpperCase()} has a session, but its API could not be verified. The feed was not switched. Start a reconnect attempt now?`
      )) {
        reconnectBroker(nextFeed, true);
      }
    } catch {
      window.alert(
        `Unable to check ${nextFeed.toUpperCase()} right now. The feed was not switched. Please retry.`
      );
    }
  }

  // Only platform admins see the full broker catalogue.
  // Tenant users and tenant admins see only their assigned brokers.
  const visibleBrokers = authRole === "admin"
    ? BROKERS
    : BROKERS.filter((broker) => allowedBrokers.includes(broker.id));

  const brokerCards: AJBrokerState[] = visibleBrokers.map((broker) => ({
    id: broker.id,
    label: broker.name,
    // Connection status must be verified independently of assignment.
    connected: brokerConnectionStatus[broker.id],
    selected: broker.id === feed,
    onSelect: () => selectBroker(broker.id),
    onReconnect: () => reconnectBroker(broker.id),
  }));

  // AlgoHome uses the same shared master header in both themes.
  // Preserve existing AlgoHome content while hiding its legacy header.
  if (!activePage) {
    return (
      <div className="aj-workspace-shell aj-algohome-shared-header">
        <AJInstitutionalMasterHeader
          activePage="home"
          brokers={brokerCards}
          onNavigate={navigateWorkspace}
          onHome={navigateHome}
          onToggleTheme={toggleTheme}
          theme={theme}
          onSignOut={() => void logout()}
          profileLabel="Account"
        />
        <style>{`.aj-algohome-shared-header .aj-topbar { display: none !important; }`}</style>
        <Suspense fallback={<AJPageLoading />}>{page}</Suspense>
      </div>
    );
  }

  return (
    <div className="aj-workspace-shell aj-workspace-shared-header">
      <AJChartAwareHeader
        activePage={activePage}
        brokers={brokerCards}
        onNavigate={navigateWorkspace}
        onHome={navigateHome}
        onToggleTheme={toggleTheme}
        theme={theme}
        onNotifications={() => {
          navigateWorkspace("watchlist");
          const url = new URL(window.location.href);
          url.searchParams.set("approvals", "1");
          window.history.replaceState({}, "", url.toString());
          window.dispatchEvent(new PopStateEvent("popstate"));
        }}
        onProfile={() => { /* Account management remains in the existing account UI. */ }}
        onSignOut={() => void logout()}
        profileLabel="Account"
      />
      <Suspense fallback={<AJPageLoading />}>{page}</Suspense>
    </div>
  );
}

export default App;


