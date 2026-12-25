//=============================
//  src/App.tsx
//=============================

import { offerBrokerCallbackRelay } from "./utils/brokerCallbackRelay";
import { lazy, Suspense, useCallback, useEffect, useState, type ReactNode } from "react";
import AjAlgoHomes from "./pages/AjAlgoHomes";

// AJ_LAZY_ROUTES_V1 — keep the default AlgoHome route eager; defer other pages.
const Terminal = lazy(() => import("./pages/Terminal"));
const LiveChartsSignalsPage = lazy(() => import("./pages/LiveChartsSignalsPage"));
const AlgoUtilityPages = lazy(() => import("./pages/AlgoUtilityPages"));
const BrokersIntegrationsPage = lazy(() => import("./pages/BrokersIntegrationsPage"));
const MessagingwatchlistPage = lazy(() => import("./pages/MessagingwatchlistPage"));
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

  let page: ReactNode = <AjAlgoHomes />;
  const requiredFeatureByPage: Record<string, string> = { livecharts: "terminal", backtest: "strategies", strategies: "strategies", positions: "positions", monitor: "monitor", brokers: "broker-config", watchlist: "messaging-config" };
  const requestedPage = params.get("page") || "";
  const requiredFeature = requiredFeatureByPage[requestedPage];
  if (authRole !== "admin" && requiredFeature && !allowedFeatures.includes(requiredFeature)) {
    return <main style={{ padding: 32 }}><h1>Access restricted</h1><p>This feature has not been assigned to your account.</p><a href="/">Return to AlgoHome</a></main>;
  }
  if (requestedPage === "livecharts") {
    page = <LiveChartsSignalsPage feed={feed} />;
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
      page = utilityPage === "brokers" ? <BrokersIntegrationsPage /> : utilityPage === "watchlist" ? <MessagingwatchlistPage /> : <AlgoUtilityPages page={utilityPage} />;
    }
  }

  // Shared shell is used only for workspace pages. AlgoHome retains its existing
  // working header, broker indicators, profile actions and navigation.
  const activeParam = params.get("page") || "";
  const activePage: AJWorkspacePage | null =
    activeParam === "livecharts" ? "charts" :
    activeParam === "backtest" || activeParam === "strategies" ? "strategies" :
    activeParam === "positions" ? "positions" :
    activeParam === "monitor" ? "monitor" :
    activeParam === "brokers" ? "brokers" :
    activeParam === "watchlist" ? "watchlist" :
    activeParam === "indicators" ? "indicators" : null;

  function navigateWorkspace(nextPage: Exclude<AJWorkspacePage, "home">) {
    const url = new URL(window.location.href);
    url.searchParams.set("feed", feed);
    if (nextPage === "admin") {
      url.pathname = "/admin/manage-users";
      url.searchParams.delete("page");
      url.searchParams.delete("terminal");
    } else if (nextPage === "charts") {
      url.searchParams.delete("page");
      url.searchParams.set("page", "livecharts");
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
  // AJ_ADMIN_ACCESS_ROUTE_V1 — use the same live broker cards as the workspace.
// AJ_ADMIN_ACCESS_ROUTE_V1 — actual account-management UI; adminaccess.html remains documentation.
  const adminPath = window.location.pathname.replace(/\/+$/, "") || "/";
  if (adminPath === "/admin" || adminPath === "/admin/manage" || adminPath === "/admin/manage-users") {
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
    if (adminPath === "/admin/manage-users") {
      return <Suspense fallback={<AJPageLoading />}><AdminAccessPage isPlatformAdmin={authRole === "admin"} isAIOpsUser={authPlatformRole === "aiops_user"} brokerCards={brokerCards} /></Suspense>;
    }
    return <Suspense fallback={<AJPageLoading />}><AdminAccessPage isPlatformAdmin={authRole === "admin"} isAIOpsUser={authPlatformRole === "aiops_user"} brokerCards={brokerCards} /></Suspense>;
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


  // AlgoHome uses the same shared master header in both themes.
  // Preserve existing AlgoHome content while hiding its legacy header.
  if (!activePage) {
    return (
      <div className="aj-workspace-shell aj-algohome-shared-header">
        <AJInstitutionalMasterHeader
          activePage="home"
          brokers={brokerCards}
          canManageUsers={authRole === "admin" || authTenantRole === "tenant_admin" || authPlatformRole === "aiops_user"}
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
        canManageUsers={authRole === "admin" || authTenantRole === "tenant_admin" || authPlatformRole === "aiops_user"}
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



