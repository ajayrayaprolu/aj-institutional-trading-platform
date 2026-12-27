import { callbackPlaceholder, loadCallbackDefaults } from "../utils/brokerCallbackRelay";
import { useEffect, useMemo, useState, type CSSProperties } from "react";
import {
  Activity,
  Bot,
  Check,
  CheckCircle2,
  ChevronDown,
  CircleAlert,
  Cloud,
  Code2,
  ExternalLink,
  KeyRound,
  RefreshCw,
  Save,
  ShieldCheck,
  Sparkles,
  WalletCards,
  X,
} from "lucide-react";
import { useTheme } from "../theme/ThemeContext";
import { connectPuterAccount, getPuterAuthStatus, signOutPuterAccount } from "../services/puterAI";
import CustomAIProvidersPanel from "../components/CustomAIProvidersPanel";

type ConfigKeyStatus = { configured?: boolean; saved?: boolean; source?: string; };
type ConfigResponse = {
  success?: boolean;
  error?: string;
  keys?: Record<string, ConfigKeyStatus>;
  scope?: string;
  assignedBrokers?: string[] | null;
  savedFiles?: string[];
  message?: string;
};

type FieldDefinition = { key: string; label: string; placeholder?: string; secret?: boolean; };

type IntegrationDefinition = {
  id: string;
  name: string;
  eyebrow: string;
  description: string;
  category: "broker" | "ai";
  accent: string;
  softAccent: string;
  fields: FieldDefinition[];
  Icon: typeof Activity;
  help?: string;
};

const integrations: IntegrationDefinition[] = [
  {
    id: "fyers", name: "FYERS", eyebrow: "BROKER", description: "Connect your FYERS trading account credentials.",
    category: "broker", accent: "#60a5fa", softAccent: "rgba(59,130,246,.16)", Icon: Activity,
    fields: [
      { key: "FYERS_APP_ID", label: "App ID", placeholder: "Enter your FYERS app ID" },
      { key: "FYERS_SECRET_KEY", label: "Secret key", placeholder: "Enter secret key", secret: true },
      { key: "FYERS_REDIRECT_URI", label: "Redirect URI", placeholder: "https://your-callback-url" },
      { key: "FYERS_PIN", label: "PIN", placeholder: "Enter PIN", secret: true },
    ],
  },
  {
    id: "indstocks", name: "INDstocks", eyebrow: "BROKER", description: "Configure client authentication for INDstocks.",
    category: "broker", accent: "#34d399", softAccent: "rgba(16,185,129,.15)", Icon: WalletCards,
    fields: [
      { key: "INDSTOCKS_CLIENT_ID", label: "Client ID", placeholder: "Enter client ID" },
      { key: "INDSTOCKS_MPIN", label: "MPIN", placeholder: "Enter MPIN", secret: true },
      { key: "INDSTOCKS_TOTP_SECRET", label: "TOTP secret", placeholder: "Enter TOTP secret", secret: true },
    ],
  },
  {
    id: "dhan", name: "Dhan", eyebrow: "BROKER", description: "Enter your Dhan client ID and access token (or PIN + TOTP secret for automatic daily login).",
    category: "broker", accent: "#22d3ee", softAccent: "rgba(34,211,238,.14)", Icon: WalletCards,
    fields: [
      { key: "DHAN_CLIENT_ID", label: "Client ID", placeholder: "Enter Dhan client ID" },
      { key: "DHAN_ACCESS_TOKEN", label: "Access token (24h)", placeholder: "Paste token from web.dhan.co", secret: true },
      { key: "DHAN_PIN", label: "PIN (optional, auto-login)", placeholder: "Enter Dhan PIN", secret: true },
      { key: "DHAN_TOTP_SECRET", label: "TOTP secret (optional)", placeholder: "Enter TOTP secret", secret: true },
    ],
  },
  {
    id: "aliceblue", name: "AliceBlue", eyebrow: "BROKER", description: "Set the AliceBlue app code and API credentials.",
    category: "broker", accent: "#93c5fd", softAccent: "rgba(96,165,250,.14)", Icon: Cloud,
    fields: [
      { key: "ALICEBLUE_APPCODE", label: "App code", placeholder: "Enter app code" },
      { key: "ALICEBLUE_API_SECRET", label: "API secret", placeholder: "Enter API secret", secret: true },
      { key: "ALICEBLUE_REDIRECT_URI", label: "Redirect URI", placeholder: "https://your-callback-url" },
    ],
  },
  {
    id: "zerodha", name: "Zerodha", eyebrow: "BROKER", description: "Configure Kite API credentials and callback URL.",
    category: "broker", accent: "#fb923c", softAccent: "rgba(249,115,22,.14)", Icon: WalletCards,
    fields: [
      { key: "ZERODHA_API_KEY", label: "API key", placeholder: "Enter API key" },
      { key: "ZERODHA_API_SECRET", label: "API secret", placeholder: "Enter API secret", secret: true },
      { key: "ZERODHA_CALLBACK_URL", label: "Callback URL", placeholder: "https://your-callback-url" },
    ],
  },
  {
    id: "delta", name: "Delta Exchange", eyebrow: "BROKER", description: "Configure API access for Delta Exchange.",
    category: "broker", accent: "#c4b5fd", softAccent: "rgba(139,92,246,.15)", Icon: Activity,
    fields: [
      { key: "DELTA_API_KEY", label: "API key", placeholder: "Enter API key" },
      { key: "DELTA_API_SECRET", label: "API secret", placeholder: "Enter API secret", secret: true },
    ],
  },
  {
    id: "gemini", name: "Google Gemini", eyebrow: "AI PROVIDER", description: "Use Gemini for supported AI-assisted workflows.",
    category: "ai", accent: "#67e8f9", softAccent: "rgba(6,182,212,.14)", Icon: Sparkles,
    fields: [{ key: "GEMINI_API_KEY", label: "API key", placeholder: "Enter Gemini API key", secret: true }],
  },
  {
    id: "openai", name: "OpenAI", eyebrow: "AI PROVIDER", description: "Configure the OpenAI API credential.",
    category: "ai", accent: "#86efac", softAccent: "rgba(34,197,94,.13)", Icon: Bot,
    fields: [{ key: "OPENAI_API_KEY", label: "API key", placeholder: "Enter OpenAI API key", secret: true }],
  },
  {
    id: "anthropic", name: "Anthropic Claude", eyebrow: "AI PROVIDER", description: "Configure the Anthropic API credential.",
    category: "ai", accent: "#fdba74", softAccent: "rgba(249,115,22,.13)", Icon: Code2,
    fields: [{ key: "ANTHROPIC_API_KEY", label: "API key", placeholder: "Enter Anthropic API key", secret: true }],
  },
];

const categoryLabels = [
  { id: "all", label: "All integrations" },
  { id: "broker", label: "Brokers" },
  { id: "ai", label: "AI providers" },
] as const;

export default function BrokersIntegrationsPage() {
  const [providerRoutingConnections, setProviderRoutingConnections] = useState<
    Array<{
      id: string;
      name: string;
      enabled: boolean;
      protocol: string;
      models: Array<{ id: string; name?: string; enabled?: boolean; }>;
    }>
  >([]);
  const [providerSources, setProviderSources] = useState<
    Partial<Record<"openai" | "anthropic" | "gemini", { sourceId: string; model: string; }>>
  >({});
  const [providerRoutingBusy, setProviderRoutingBusy] = useState(false);
  const [providerRoutingStatus, setProviderRoutingStatus] = useState("");
  const [defaultSource, setDefaultSource] = useState("");

  const supportsGatewayAutoRouting = (protocol?: string) =>
    protocol === "openai-chat" || protocol === "openai-responses";

  useEffect(() => {
    let active = true;

    fetch("/api/ai-providers", {
      credentials: "include",
      cache: "no-store",
      headers: { Accept: "application/json" },
    })
      .then(async (response) => {
        const data = await response.json().catch(() => ({}));
        if (!response.ok) {
          throw new Error(data?.error || "Unable to load AI provider routing.");
        }
        return data;
      })
      .then((data) => {
        if (!active) return;

        const connections = Array.isArray(data.connections)
          ? data.connections.filter(
            (item: unknown): item is Record<string, unknown> & { enabled: true; } =>
              typeof item === "object" &&
              item !== null &&
              "enabled" in item &&
              item.enabled === true
          )
          : [];

        setProviderRoutingConnections(connections);
        setProviderSources(
          data.providerSources &&
            typeof data.providerSources === "object" &&
            !Array.isArray(data.providerSources)
            ? data.providerSources
            : {}
        );
        setDefaultSource(
          typeof data.defaultSource === "string" ? data.defaultSource : ""
        );
      })
      .catch((error) => {
        if (active) {
          setProviderRoutingStatus(
            error instanceof Error ? error.message : "Unable to load provider routing."
          );
        }
      });

    return () => {
      active = false;
    };
  }, []);

  function updateProviderMapping(
    providerId: "openai" | "anthropic" | "gemini",
    mapping: { sourceId: string; model: string; } | null
  ) {
    setProviderSources((current) => {
      const next = { ...current };
      if (mapping) next[providerId] = mapping;
      else delete next[providerId];
      return next;
    });
  }

  async function saveProviderRouting() {
    setProviderRoutingBusy(true);
    setProviderRoutingStatus("");

    try {
      const response = await fetch("/api/ai-providers/settings", {
        method: "PUT",
        credentials: "include",
        cache: "no-store",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({
          defaultSource,
          providerSources,
        }),
      });

      const data = await response.json().catch(() => ({}));

      if (!response.ok) {
        throw new Error(
          typeof data?.error === "string"
            ? data.error
            : `Unable to save provider routing (HTTP ${response.status}).`
        );
      }

      setProviderRoutingStatus("Provider-specific AI gateway routing saved.");
    } catch (error) {
      setProviderRoutingStatus(
        error instanceof Error ? error.message : "Unable to save provider routing."
      );
    } finally {
      setProviderRoutingBusy(false);
    }
  }

  const [, setCallbackHintTick] = useState(0);
  useEffect(() => { void loadCallbackDefaults().then(() => setCallbackHintTick((n) => n + 1)); }, []);
  const { theme } = useTheme();
  const light = theme === "light";
  const [statuses, setStatuses] = useState<Record<string, ConfigKeyStatus>>({});
  // undefined = not loaded yet (brokers hidden), null = all brokers (platform admin), array = assigned brokers only.
  const [assignedBrokers, setAssignedBrokers] = useState<string[] | null | undefined>(undefined);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [filter, setFilter] = useState<(typeof categoryLabels)[number]["id"]>("all");
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [savedId, setSavedId] = useState<string | null>(null);
  useEffect(() => {
    if (!savedId) return;

    const timeout = window.setTimeout(() => {
      setSavedId(null);
    }, 2200);

    return () => window.clearTimeout(timeout);
  }, [savedId]);
  const [error, setError] = useState("");

  const [puterConnected, setPuterConnected] = useState(false);
  const [puterChecking, setPuterChecking] = useState(true);
  const [puterConnecting, setPuterConnecting] = useState(false);
  const [puterDisconnecting, setPuterDisconnecting] = useState(false);
  // This is only a user-confirmed website-session indicator, not provider API authorization.
  const [websiteLoginStatus, setWebsiteLoginStatus] = useState<Record<"chatgpt" | "claude", boolean>>({ chatgpt: false, claude: false });
  const [websiteLoginBusy, setWebsiteLoginBusy] = useState<"chatgpt" | "claude" | null>(null);

  const colors = useMemo(() => ({
    page: light ? "#f3f6fc" : "#050a16",
    panel: light ? "#ffffff" : "linear-gradient(145deg, rgba(15,25,45,.94), rgba(8,14,28,.96))",
    panelSolid: light ? "#ffffff" : "#0b1426",
    border: light ? "#dbe4f0" : "rgba(123,151,190,.19)",
    text: light ? "#14233b" : "#edf4ff",
    muted: light ? "#64748b" : "#91a5c4",
    field: light ? "#f8fafc" : "rgba(3,10,23,.66)",
    blue: light ? "#1d4ed8" : "#7db3ff",
    blueSoft: light ? "#eaf2ff" : "rgba(37,99,235,.15)",
    shadow: light ? "0 10px 28px rgba(20,45,85,.055)" : "0 18px 45px rgba(0,0,0,.17)",
  }), [light]);

  const styles = useMemo(() => {
    const panel: CSSProperties = {
      border: `1px solid ${colors.border}`, borderRadius: 18, background: colors.panel,
      boxShadow: colors.shadow, minWidth: 0,
    };
    const button: CSSProperties = {
      display: "inline-flex", alignItems: "center", justifyContent: "center", gap: 8,
      minHeight: 38, padding: "9px 13px", borderRadius: 10, border: `1px solid ${colors.border}`,
      background: colors.panelSolid, color: colors.text, fontSize: 12, fontWeight: 750, cursor: "pointer",
    };
    const field: CSSProperties = {
      width: "100%", minWidth: 0, minHeight: 40, padding: "10px 12px", borderRadius: 10,
      border: `1px solid ${colors.border}`, background: colors.field, color: colors.text,
      font: "inherit", fontSize: 12, outlineColor: colors.blue,
    };
    return { panel, button, field };
  }, [colors]);

  async function loadStatus(showRefreshing = false) {
    if (showRefreshing) setRefreshing(true);
    else setLoading(true);
    setError("");
    try {
      const response = await fetch("/api/config/brokers", {
        credentials: "include", cache: "no-store", headers: { Accept: "application/json" },
      });
      const data = await response.json().catch(() => null) as ConfigResponse | null;
      if (!response.ok || !data?.success) throw new Error(data?.error || `Unable to load integration status (HTTP ${response.status}).`);
      setStatuses(data.keys || {});
      setAssignedBrokers(data.scope === "user" ? (Array.isArray(data.assignedBrokers) ? data.assignedBrokers.map((value) => String(value).toLowerCase()) : []) : null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unable to load integration status.");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }

  useEffect(() => {
    const timer = window.setTimeout(() => { void loadStatus(); }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  // Read the actual Puter SDK sign-in state on page load.
  // This is the current browser account status shown on this user's Integrations page.
  useEffect(() => { void refreshPuterStatus(); }, []);

  async function connectPuter() {
    if (puterConnecting || puterDisconnecting) return;
    setPuterConnecting(true);
    setError("");

    try {
      await connectPuterAccount();
      // The SDK status is the source of truth; do not OR it with the sign-in result.
      const signedIn = await getPuterAuthStatus();
      setPuterConnected(signedIn);
      if (!signedIn) throw new Error("Puter sign-in window completed, but this AJ Institutional origin still reports signed out. Check the popup result and browser privacy settings, then retry.");

    } catch (e) {
      setPuterConnected(false);
      setError(e instanceof Error ? e.message : "Unable to connect the Puter account.");
    } finally {
      setPuterConnecting(false);
      setPuterChecking(false);
    }
  }

  async function disconnectPuter() {
    if (puterDisconnecting || puterConnecting) return;
    setPuterDisconnecting(true);
    setError("");

    try {
      await signOutPuterAccount();
      const signedIn = await getPuterAuthStatus();
      setPuterConnected(signedIn);
      if (signedIn) throw new Error("Puter sign-out was called, but the SDK still reports signed in.");

    } catch (e) {
      setError(e instanceof Error ? e.message : "Unable to sign out of Puter.");
      // Re-read state on error so the badge never pretends sign-out succeeded.
      try { setPuterConnected(await getPuterAuthStatus()); }
      catch { setPuterConnected(false); }
    } finally {
      setPuterDisconnecting(false);
    }
  }

  async function refreshPuterStatus() {
    setPuterChecking(true);
    setError("");
    try {
      const signedIn = await getPuterAuthStatus();
      setPuterConnected(signedIn);
    } catch (e) {
      setPuterConnected(false);
      setError(e instanceof Error ? e.message : "Unable to refresh Puter account status.");
    } finally {
      setPuterChecking(false);
    }
  }

  async function saveIntegration(integration: IntegrationDefinition) {
    if (savingId) return;
    const values = Object.fromEntries(
      integration.fields
        .map((field) => [field.key, (drafts[field.key] || "").trim()] as const)
        .filter(([, value]) => value.length > 0),
    );
    if (!Object.keys(values).length) {
      setError("Enter at least one value in this integration before saving. Blank fields keep existing credentials.");

      return;
    }

    setSavingId(integration.id);
    setError("");

    try {
      const response = await fetch("/api/config/brokers", {
        method: "PUT", credentials: "include",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ values }),
      });
      const data = await response.json().catch(() => null) as ConfigResponse | null;
      if (!response.ok || !data?.success) throw new Error(data?.error || `Unable to save ${integration.name} configuration.`);
      setDrafts((previous) => {
        const next = { ...previous };
        integration.fields.forEach((field) => { delete next[field.key]; });
        return next;
      });
      setStatuses(data.keys || {});
      setSavedId(integration.id);
    } catch (e) {
      setError(e instanceof Error ? e.message : `Unable to save ${integration.name} configuration.`);
    } finally {
      setSavingId(null);
    }
  }

  async function deleteIntegration(integration: IntegrationDefinition) {
    if (savingId) return;
    const configured = integration.fields.some((field) => statuses[field.key]?.configured);
    if (!configured) {

      setError("");
      return;
    }
    if (!window.confirm(`Delete saved credentials for ${integration.name}? This only clears this account's saved configuration.`)) return;
    setSavingId(integration.id);
    setError("");

    try {
      const response = await fetch("/api/config/brokers", {
        method: "DELETE",
        credentials: "include",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ keys: integration.fields.map((field) => field.key) }),
      });
      const data = await response.json().catch(() => null) as ConfigResponse | null;
      if (!response.ok || !data?.success) throw new Error(data?.error || `Unable to clear ${integration.name} credentials.`);
      setStatuses(data.keys || {});
      setDrafts((previous) => {
        const next = { ...previous };
        integration.fields.forEach((field) => { delete next[field.key]; });
        return next;
      });
      setExpandedId(null);

    } catch (e) {
      setError(e instanceof Error ? e.message : `Unable to clear ${integration.name} credentials.`);
    } finally {
      setSavingId(null);
    }
  }

  function statusFor(integration: IntegrationDefinition) {
    const configuredCount = integration.fields.filter((field) => statuses[field.key]?.configured).length;
    if (!configuredCount) return { label: loading ? "Checking" : "Not configured", tone: "neutral" as const, count: 0 };
    if (configuredCount === integration.fields.length) return { label: "Saved", tone: "good" as const, count: configuredCount };
    return { label: "Partially configured", tone: "partial" as const, count: configuredCount };
  }

  const availableIntegrations = integrations.filter((item) => item.category !== "broker" || (assignedBrokers !== undefined && (assignedBrokers === null || assignedBrokers.includes(item.id))));
  const visible = availableIntegrations.filter((item) => filter === "all" || item.category === filter);
  const configuredTotal = availableIntegrations.filter((item) => item.fields.every((field) => statuses[field.key]?.configured)).length;
  const configuredKeys = Object.values(statuses).filter((item) => item.configured).length;

  const pill = (tone: "neutral" | "good" | "partial"): CSSProperties => ({
    display: "inline-flex", alignItems: "center", gap: 6, borderRadius: 999, padding: "6px 9px",
    fontSize: 10, fontWeight: 800, letterSpacing: ".02em", whiteSpace: "nowrap",
    color: tone === "good" ? (light ? "#047857" : "#6ee7b7") : tone === "partial" ? (light ? "#92400e" : "#fcd34d") : colors.muted,
    border: `1px solid ${tone === "good" ? (light ? "#a7f3d0" : "rgba(52,211,153,.25)") : tone === "partial" ? (light ? "#fde68a" : "rgba(251,191,36,.25)") : colors.border}`,
    background: tone === "good" ? (light ? "#ecfdf5" : "rgba(16,185,129,.09)") : tone === "partial" ? (light ? "#fffbeb" : "rgba(245,158,11,.09)") : (light ? "#f8fafc" : "rgba(148,163,184,.06)"),
  });

  return (
    <main style={{
      minHeight: "calc(100vh - 145px)", padding: "0 22px 24px",
      color: colors.text, background: `radial-gradient(circle at 10% 0%, ${light ? "rgba(59,130,246,.07)" : "rgba(37,99,235,.16)"}, transparent 28%), radial-gradient(circle at 92% 8%, ${light ? "rgba(124,58,237,.05)" : "rgba(124,58,237,.11)"}, transparent 25%), ${colors.page}`,
      fontFamily: 'Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
    }}>
      <div style={{ maxWidth: 1480, margin: "0 auto" }}>
        <header style={{ display: "flex", justifyContent: "flex-start", alignItems: "flex-start", gap: 18, flexWrap: "wrap", marginBottom: 12 }}>
          <div style={{ minWidth: 240, flex: "1 1 420px" }}>
            <h1 style={{ margin: "10px 0 8px", fontSize: "clamp(27px, 3vw, 38px)", letterSpacing: "-.045em", lineHeight: 1.12, fontWeight: 850 }}>
              Integrations &amp; Settings
            </h1>
            <p style={{ margin: 0, maxWidth: 800, color: colors.muted, fontSize: 13, lineHeight: 1.7 }}>
              Manage broker credentials and AI-provider API keys from one secure workspace. Telegram bot setup and AI prompt templates are available under Messaging &amp; Notifications.
            </p>
          </div>
        </header>

        <section style={{ ...styles.panel, padding: 18, marginBottom: 18 }}>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 190px), 1fr))", gap: 12 }}>
            {[
              { label: "INTEGRATIONS", value: String(availableIntegrations.length), note: "Available connectors", Icon: KeyRound, color: "#60a5fa" },
              { label: "FULLY CONFIGURED", value: String(configuredTotal), note: "All fields configured", Icon: CheckCircle2, color: "#34d399" },
              { label: "CONFIGURED KEYS", value: String(configuredKeys), note: "Values never displayed", Icon: ShieldCheck, color: "#a78bfa" },
            ].map((metric) => (
              <div key={metric.label} style={{ display: "flex", alignItems: "center", gap: 13, minWidth: 0, padding: "8px 10px" }}>
                <div style={{ width: 43, height: 43, flex: "0 0 43px", display: "grid", placeItems: "center", borderRadius: 13, color: metric.color, background: `${metric.color}18`, border: `1px solid ${metric.color}35` }}>
                  <metric.Icon size={19} />
                </div>
                <div style={{ minWidth: 0 }}>
                  <div style={{ color: colors.muted, fontSize: 9, fontWeight: 900, letterSpacing: ".12em" }}>{metric.label}</div>
                  <div style={{ fontSize: 25, fontWeight: 850, letterSpacing: "-.04em", lineHeight: 1.25 }}>{loading ? "—" : metric.value}</div>
                  <div style={{ color: colors.muted, fontSize: 10 }}>{metric.note}</div>
                </div>
              </div>
            ))}
          </div>
        </section>

        <nav aria-label="Filter integrations" style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 16, alignItems: "center" }}>
          {categoryLabels.map((item) => {
            const active = filter === item.id;
            return <button key={item.id} type="button" onClick={() => setFilter(item.id)} style={{
              ...styles.button, minHeight: 36, padding: "8px 13px",
              background: active ? colors.blueSoft : colors.panelSolid,
              borderColor: active ? (light ? "#93c5fd" : "rgba(96,165,250,.5)") : colors.border,
              color: active ? colors.blue : colors.muted,
            }}>{item.label}</button>;
          })}
          <button type="button" onClick={() => void loadStatus(true)} disabled={loading || refreshing} style={{
            ...styles.button, minHeight: 36, padding: "8px 13px",
            background: colors.panelSolid,
            borderColor: colors.border,
            color: colors.muted,
          }}>
            <RefreshCw size={14} style={{ animation: refreshing ? "aj-integrations-spin 1s linear infinite" : undefined }} />
            {refreshing ? "Refreshing…" : "Refresh status"}
          </button>
        </nav>

        {error && <div role="alert" style={{ display: "flex", alignItems: "flex-start", gap: 9, padding: "13px 15px", marginBottom: 14, borderRadius: 12, border: "1px solid rgba(248,113,113,.38)", background: light ? "#fff1f2" : "rgba(127,29,29,.18)", color: light ? "#b91c1c" : "#fca5a5", fontSize: 12, lineHeight: 1.6 }}>
          <CircleAlert size={17} style={{ flex: "0 0 auto", marginTop: 1 }} /><span>{error}</span><button type="button" aria-label="Dismiss error" onClick={() => setError("")} style={{ marginLeft: "auto", border: 0, background: "transparent", color: "inherit", cursor: "pointer" }}><X size={15} /></button>
        </div>}

        {filter === "ai" && <section aria-labelledby="ai-account-connections-title" style={{ ...styles.panel, padding: 20, marginBottom: 18 }}>
          <div style={{ margin: "0 0 18px", padding: "0 4px" }}>
            <h2 id="ai-account-connections-title" style={{ margin: "0 0 7px", fontSize: 24, fontWeight: 850, letterSpacing: "-.035em" }}>AI Account Connections</h2>
            <p style={{ margin: 0, color: colors.muted, fontSize: 13, lineHeight: 1.7 }}>Connect your AI accounts in one place. Account sign-in is separate from API key configuration.</p>
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 280px), 1fr))", gap: 12, alignItems: "stretch" }}>
            {[
              { id: "chatgpt", name: "ChatGPT", subtitle: "ChatGPT website session", description: "Sign in using the popup. When it closes, confirm whether sign-in succeeded. This records your confirmation only; it does not authorize AJ to send AI requests through your ChatGPT subscription.", accent: "#2dd4bf", soft: "rgba(13,148,136,.18)", Icon: Bot, status: websiteLoginStatus.chatgpt ? "Connected" : "Not connected" },
              { id: "claude", name: "Claude", subtitle: "Claude website session", description: "Sign in using the popup. When it closes, confirm whether sign-in succeeded. This records your confirmation only; it does not authorize AJ to send AI requests through your Claude subscription.", accent: "#fb923c", soft: "rgba(234,88,12,.18)", Icon: Sparkles, status: websiteLoginStatus.claude ? "Connected" : "Not connected" },
            ].map((account) => <article key={account.id} style={{ border: `1px solid ${colors.border}`, borderRadius: 17, padding: 14, background: colors.panelSolid, minWidth: 0, display: "flex", flexDirection: "column", height: "100%", boxSizing: "border-box" }}>
              <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 10 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0 }}>
                  <div style={{ width: 54, height: 54, flex: "0 0 54px", display: "grid", placeItems: "center", borderRadius: 16, color: account.accent, background: account.soft, border: `1px solid ${account.accent}75` }}>{account.id === "chatgpt" ? <svg width="34" height="34" viewBox="0 0 40 40" role="img" aria-label="OpenAI logo" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M20 5.5a8 8 0 0 1 7.1 4.3l2.5 4.3a8 8 0 0 1 0 8l-2.5 4.3a8 8 0 0 1-7.1 4.3 8 8 0 0 1-7.1-4.3l-2.5-4.3a8 8 0 0 1 0-8l2.5-4.3A8 8 0 0 1 20 5.5Z" /><path d="m16 8 8 4.6v9.1l-8 4.6-8-4.6v-9.1L16 8Zm8 4.6 8-4.6M24 21.7l8 4.6M16 26.3v8.2M8 12.6 1.5 8.9M8 21.7 1.5 25.4M16 8l-4-2.3" transform="translate(4 1) scale(.8)" /></svg> : <account.Icon size={34} strokeWidth={1.8} />}</div>
                  <div style={{ minWidth: 0 }}><h3 style={{ margin: "0 0 7px", fontSize: 19, lineHeight: 1.2 }}>{account.name}</h3><p style={{ margin: 0, color: colors.muted, fontSize: 12, lineHeight: 1.55 }}>{account.subtitle}</p></div>
                </div>
                <span style={{ display: "inline-flex", alignItems: "center", gap: 7, borderRadius: 999, padding: "8px 11px", fontSize: 11, fontWeight: 800, whiteSpace: "nowrap", color: account.status === "Connected" ? (light ? "#047857" : "#6ee7b7") : (light ? "#b91c1c" : "#f87171"), background: account.status === "Connected" ? (light ? "#ecfdf5" : "rgba(6,95,70,.2)") : (light ? "#fff1f2" : "rgba(127,29,29,.16)"), border: `1px solid ${account.status === "Connected" ? (light ? "#a7f3d0" : "rgba(52,211,153,.3)") : (light ? "#fecdd3" : "rgba(248,113,113,.2)")}` }}><span style={{ width: 8, height: 8, borderRadius: 99, background: account.status === "Connected" ? "#34d399" : "#f87171" }} />{account.status}</span>
              </div>
              <p style={{ color: colors.muted, fontSize: 13, lineHeight: 1.65, margin: "12px 0", flex: 1, minHeight: 58 }}>{account.description}</p>
              <div style={{ borderTop: `1px solid ${colors.border}`, paddingTop: 12, marginTop: "auto" }}>
                <button type="button" disabled={websiteLoginBusy === account.id} onClick={() => {
                  const id = account.id as "chatgpt" | "claude";
                  const url = id === "chatgpt" ? "https://chatgpt.com/" : "https://claude.ai/";
                  const name = id === "chatgpt" ? "aj-chatgpt-account-login" : "aj-claude-account-login";
                  const popup = window.open(url, name, "popup=yes,width=520,height=760,resizable=yes,scrollbars=yes");
                  if (!popup) { setError("The login popup was blocked. Allow popups for this site and try again."); return; }
                  setWebsiteLoginBusy(id);

                  const poll = window.setInterval(() => {
                    if (popup.closed) {
                      window.clearInterval(poll);
                      setWebsiteLoginBusy(null);
                      const confirmed = window.confirm(`Did you successfully sign in to ${account.name} in the popup?`);
                      if (confirmed) {
                        setWebsiteLoginStatus(previous => ({ ...previous, [id]: true }));

                      } else {
                        setWebsiteLoginStatus(previous => ({ ...previous, [id]: false }));

                      }
                    }
                  }, 500);
                }} style={{ ...styles.button, width: "100%", minHeight: 44, background: "linear-gradient(110deg, #1677f9, #2474f5)", borderColor: "#2474f5", color: "#fff", fontSize: 13, justifyContent: "center", opacity: websiteLoginBusy === account.id ? .65 : 1 }}><ExternalLink size={16} />{websiteLoginBusy === account.id ? "Waiting for login window…" : websiteLoginStatus[account.id as "chatgpt" | "claude"] ? "Reconnect account" : "Account Login"}</button>
                <p style={{ margin: "8px 0 0", color: colors.muted, fontSize: 10, lineHeight: 1.45 }}>Connected means you confirmed the website sign-in. AJ AI requests still require a supported authorization flow or a configured API key.</p>
              </div>
            </article>)}
            <article style={{ border: `1px solid ${colors.border}`, borderRadius: 17, padding: 14, background: colors.panelSolid, minWidth: 0, display: "flex", flexDirection: "column", height: "100%", boxSizing: "border-box" }}>
              <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 10 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0 }}>
                  <div style={{ width: 54, height: 54, flex: "0 0 54px", display: "grid", placeItems: "center", borderRadius: 16, color: "#67e8f9", background: "rgba(8,145,178,.18)", border: "1px solid rgba(34,211,238,.55)" }}><Cloud size={35} strokeWidth={1.8} /></div>
                  <div style={{ minWidth: 0 }}><h3 style={{ margin: "0 0 7px", fontSize: 19, lineHeight: 1.2 }}>Puter.com</h3><p style={{ margin: 0, color: colors.muted, fontSize: 12, lineHeight: 1.55 }}>Connect your Puter account for this app origin</p></div>
                </div>
                <span style={{ display: "inline-flex", alignItems: "center", gap: 7, borderRadius: 999, padding: "8px 11px", fontSize: 11, fontWeight: 800, whiteSpace: "nowrap", color: puterConnected ? (light ? "#047857" : "#6ee7b7") : colors.muted, background: puterConnected ? (light ? "#ecfdf5" : "rgba(6,95,70,.2)") : (light ? "#f8fafc" : "rgba(148,163,184,.06)"), border: `1px solid ${puterConnected ? (light ? "#a7f3d0" : "rgba(52,211,153,.3)") : colors.border}` }}><span style={{ width: 8, height: 8, borderRadius: 99, background: puterConnected ? "#34d399" : "#94a3b8" }} />{puterChecking ? "Checking…" : puterConnected ? "Signed in" : "Not signed in"}</span>
              </div>
              <p style={{ color: colors.muted, fontSize: 13, lineHeight: 1.55, margin: "10px 0 8px", flex: "0 0 auto", minHeight: 0 }}>Status is checked with Puter.js for this AJ Institutional origin. Signing out on puter.com in another tab may not clear this app-origin session; use Sign out here. This badge confirms sign-in only, not a successful AI request.</p>
              <div style={{ display: "flex", alignItems: "stretch", gap: 8, borderTop: `1px solid ${colors.border}`, paddingTop: 9, marginTop: 0, flexWrap: "nowrap", minWidth: 0 }}>
                <button type="button" onClick={() => void connectPuter()} disabled={puterConnecting || puterDisconnecting} style={{ ...styles.button, flex: "1 1 0", minWidth: 0, whiteSpace: "nowrap", minHeight: 44, padding: "8px 9px", background: "linear-gradient(110deg, #1677f9, #2474f5)", borderColor: "#2474f5", color: "#fff", fontSize: 13, opacity: (puterConnecting || puterDisconnecting) ? .7 : 1 }}><ExternalLink size={14} />{puterConnecting ? "Connecting…" : puterConnected ? "Manage / Switch" : "Account Login"}</button>
                {puterConnected && <button type="button" onClick={() => void disconnectPuter()} disabled={puterDisconnecting || puterConnecting} style={{ ...styles.button, flex: "0 0 82px", minWidth: 0, whiteSpace: "nowrap", minHeight: 40, padding: "8px 7px", fontSize: 10, opacity: puterDisconnecting ? .7 : 1 }}>{puterDisconnecting ? "Signing out…" : "Sign out"}</button>}
                <button type="button" onClick={() => void refreshPuterStatus()} disabled={puterChecking || puterConnecting || puterDisconnecting} style={{ ...styles.button, flex: "0 0 108px", minWidth: 0, whiteSpace: "nowrap", minHeight: 40, padding: "8px 7px", fontSize: 10 }}><RefreshCw size={13} style={{ animation: puterChecking ? "aj-integrations-spin 1s linear infinite" : undefined }} />Refresh status</button>
              </div>
            </article>
          </div>
          <footer style={{ display: "flex", alignItems: "flex-start", gap: 10, marginTop: 18, padding: "14px 16px", borderRadius: 13, border: `1px solid ${colors.border}`, background: light ? "rgba(255,255,255,.7)" : "rgba(15,23,42,.35)", color: colors.muted, fontSize: 12, lineHeight: 1.7 }}><ShieldCheck size={19} color={colors.blue} style={{ flex: "0 0 auto", marginTop: 1 }} /><span><strong style={{ color: colors.text }}>Security note:</strong> AJ Institutional does not collect or store account passwords. Manage account sign-in here and configure API credentials separately.</span></footer>
        </section>}

        {filter !== "broker" && <section style={{ margin: "16px 0", padding: 16, border: "1px solid var(--border, #29415f)", borderRadius: 12 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
            <div>
              <h3 style={{ margin: "0 0 5px" }}>Provider-specific AI gateway routing</h3>
              <p style={{ margin: 0, fontSize: 12, opacity: 0.75 }}>
                Select Native API Key or an enabled custom gateway independently for each provider.
              </p>
            </div>
            <button type="button" onClick={() => void saveProviderRouting()} disabled={providerRoutingBusy}
              style={{ padding: "9px 14px", borderRadius: 8, cursor: providerRoutingBusy ? "wait" : "pointer" }}>
              {providerRoutingBusy ? "Saving…" : "Save provider routing"}
            </button>
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(230px, 1fr))", gap: 12, marginTop: 14 }}>
            {(["openai", "anthropic", "gemini"] as const).map((providerId) => {
              const mapping = providerSources[providerId];
              const connection = providerRoutingConnections.find((item) => item.id === mapping?.sourceId);
              const enabledModels = (connection?.models || []).filter((item) => item.enabled !== false);
              const mode = mapping ? "gateway" : "native";

              return (
                <div key={providerId} style={{ border: "1px solid var(--border, #29415f)", borderRadius: 9, padding: 12, minWidth: 0 }}>
                  <strong style={{ display: "block", marginBottom: 9 }}>
                    {providerId === "openai" ? "OpenAI" : providerId === "anthropic" ? "Anthropic" : "Gemini"}
                  </strong>

                  <label style={{ display: "block", fontSize: 12, marginBottom: 5 }}>Connection mode</label>
                  <select
                    value={mode}
                    onChange={(event) => {
                      if (event.target.value === "native") {
                        updateProviderMapping(providerId, null);
                        return;
                      }

                      const firstConnection = providerRoutingConnections[0];
                      const firstModel = firstConnection?.models?.find((item) => item.enabled !== false);
                      if (!firstConnection || !firstModel) {
                        setProviderRoutingStatus("Enable a custom gateway and discover at least one enabled model first.");
                        return;
                      }

                      updateProviderMapping(providerId, {
                        sourceId: firstConnection.id,
                        model: firstModel.id,
                      });
                    }}
                    style={{ width: "100%", padding: 8, marginBottom: 9 }}
                  >
                    <option value="native">Native API Key</option>
                    <option value="gateway">Custom AI Gateway</option>
                  </select>

                  {mode === "gateway" && (
                    <>
                      <label style={{ display: "block", fontSize: 12, marginBottom: 5 }}>Gateway connection</label>
                      <select
                        value={mapping?.sourceId || ""}
                        onChange={(event) => {
                          const selected = providerRoutingConnections.find((item) => item.id === event.target.value);
                          const firstModel = selected?.models?.find((item) => item.enabled !== false);
                          updateProviderMapping(providerId, selected && firstModel
                            ? { sourceId: selected.id, model: firstModel.id }
                            : null);
                        }}
                        style={{ width: "100%", padding: 8, marginBottom: 9 }}
                      >
                        {providerRoutingConnections.map((item) => (
                          <option key={item.id} value={item.id}>{item.name}</option>
                        ))}
                      </select>

                      <label style={{ display: "block", fontSize: 12, marginBottom: 5 }}>Enabled model</label>
                      <select
                        value={mapping?.model || ""}
                        onChange={(event) => {
                          if (mapping) updateProviderMapping(providerId, { ...mapping, model: event.target.value });
                        }}
                        style={{ width: "100%", padding: 8 }}
                        disabled={!connection || (enabledModels.length === 0 && !supportsGatewayAutoRouting(connection?.protocol))}
                      >
                        {supportsGatewayAutoRouting(connection?.protocol) && (
                          <option value="auto">Auto (gateway routes to an available model)</option>
                        )}
                        {enabledModels.map((item) => (
                          <option key={item.id} value={item.id}>{item.name || item.id}</option>
                        ))}
                      </select>

                      {(!connection || (enabledModels.length === 0 && !supportsGatewayAutoRouting(connection?.protocol))) && (
                        <p style={{ fontSize: 11, color: "#d97706" }}>
                          Select an enabled gateway with a discovered model or OpenAI-compatible Auto routing.
                        </p>
                      )}
                    </>
                  )}

                  <p style={{ fontSize: 11, opacity: 0.7, marginBottom: 0 }}>
                    {mode === "native" ? "Uses the existing provider API-key configuration." : "Uses the selected gateway credential stored server-side."}
                  </p>
                </div>
              );
            })}
          </div>

          {providerRoutingStatus && (
            <p
              role="status"
              style={{
                marginBottom: 0,
                marginTop: 10,
                fontSize: 12,
                color: providerRoutingStatus === "Provider-specific AI gateway routing saved."
                  ? (light ? "#000000" : "#54e0b3")
                  : undefined,
                fontWeight: 400
              }}
            >
              {providerRoutingStatus}
            </p>
          )}
        </section>}
        <CustomAIProvidersPanel />
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 315px), 1fr))", gap: 15, alignItems: "start" }}>
          {visible.map((item) => {
            const status = statusFor(item);
            const expanded = expandedId === item.id;
            const Icon = item.Icon;
            return (
              <article id={`integration-${item.id}`} key={item.id} style={{
                ...styles.panel, overflow: "hidden", transition: "border-color .18s ease, transform .18s ease",
                borderColor: expanded ? `${item.accent}75` : colors.border,
              }}>
                <div style={{ padding: 17 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 10 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 12, minWidth: 0 }}>
                      <div style={{ width: 47, height: 47, flex: "0 0 47px", display: "grid", placeItems: "center", borderRadius: 14, color: item.accent, background: item.softAccent, border: `1px solid ${item.accent}38` }}>
                        <Icon size={22} strokeWidth={1.8} />
                      </div>
                      <div style={{ minWidth: 0 }}>
                        <div style={{ color: colors.muted, fontSize: 9, fontWeight: 900, letterSpacing: ".13em", marginBottom: 4 }}>{item.eyebrow}</div>
                        <h2 style={{ margin: 0, fontSize: 17, lineHeight: 1.25, letterSpacing: "-.02em" }}>{item.name}</h2>
                      </div>
                    </div>
                    <span style={pill(status.tone)}>{status.tone === "good" && <Check size={11} />}{status.label}</span>
                  </div>
                  <p style={{ minHeight: 39, color: colors.muted, fontSize: 12, lineHeight: 1.65, margin: "14px 0 13px" }}>{item.description}</p>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, paddingTop: 12, borderTop: `1px solid ${colors.border}` }}>
                    <span style={{ color: colors.muted, fontSize: 10 }}>{status.count}/{item.fields.length} fields configured</span>
                    <button type="button" style={{
                      ...styles.button, minHeight: 34, padding: "7px 11px",
                      background: expanded ? (light ? "#f1f5f9" : "rgba(148,163,184,.1)") : colors.blueSoft,
                      borderColor: expanded ? colors.border : (light ? "#bfdbfe" : "rgba(96,165,250,.32)"),
                      color: expanded ? colors.text : colors.blue,
                    }} onClick={() => { setError(""); setExpandedId(expanded ? null : item.id); }}>
                      {expanded ? "Close" : "Configure"} <ChevronDown size={14} style={{ transform: expanded ? "rotate(180deg)" : undefined, transition: "transform .18s ease" }} />
                    </button>
                  </div>
                </div>

                {expanded && <div style={{ padding: 17, borderTop: `1px solid ${colors.border}`, background: light ? "#f8fafc" : "rgba(3,9,20,.34)" }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 7, color: colors.muted, fontSize: 10, lineHeight: 1.6, marginBottom: 14 }}>
                    <ShieldCheck size={14} color="#34d399" /> Saved values are masked. Leave a field blank to retain its current value.
                  </div>
                  <div style={{ display: "grid", gridTemplateColumns: "1fr", gap: 12 }}>
                    {item.fields.map((field) => (
                      <label key={field.key} style={{ display: "grid", gap: 6, color: colors.text, fontSize: 11, fontWeight: 750 }}>
                        <span style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                          {field.label}
                          {statuses[field.key]?.configured && <span style={{ color: light ? "#047857" : "#6ee7b7", fontSize: 9, fontWeight: 800 }}>SAVED · HIDDEN</span>}
                        </span>
                        <input
                          style={styles.field}
                          type={field.secret ? "password" : "text"}
                          autoComplete="new-password"
                          spellCheck={false}
                          value={drafts[field.key] || ""}
                          placeholder={statuses[field.key]?.configured ? "Saved — leave blank to keep" : (callbackPlaceholder(field.key) || field.placeholder || "Enter value")}
                          onChange={(event) => setDrafts((previous) => ({ ...previous, [field.key]: event.target.value }))}
                        />
                        {statuses[field.key]?.configured && <span style={{ color: colors.muted, fontSize: 10, fontWeight: 500 }}>{statuses[field.key]?.source || "Saved on server"}</span>}
                      </label>
                    ))}
                  </div>
                  <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, flexWrap: "wrap", marginTop: 16 }}>
                    <button type="button" style={styles.button} onClick={() => {
                      setDrafts((previous) => {
                        const next = { ...previous };
                        item.fields.forEach((field) => { delete next[field.key]; });
                        return next;
                      });
                    }} disabled={savingId === item.id}>Clear draft</button>
                    <button
                      type="button"
                      style={{
                        ...styles.button,
                        background: item.accent,
                        color: "#07111f",
                        borderColor: item.accent,
                        opacity: savingId === item.id ? .7 : 1,
                      }}
                      onClick={() => void saveIntegration(item)}
                      disabled={savingId !== null || loading}
                    >
                      <Save size={14} /> {savingId === item.id ? "Saving…" : "Save configuration"}
                    </button>
                    {savedId === item.id && (
                      <span
                        role="status"
                        style={{
                          display: "inline-flex",
                          alignItems: "center",
                          gap: 5,
                          color: light ? "#047857" : "#6ee7b7",
                          fontSize: 11,
                          fontWeight: 800,
                          whiteSpace: "nowrap",
                        }}
                      >
                        <CheckCircle2 size={14} /> Saved
                      </span>
                    )}
                    <button type="button" style={{ ...styles.button, color: light ? "#b91c1c" : "#fca5a5" }} onClick={() => void deleteIntegration(item)} disabled={savingId !== null || loading || !item.fields.some((field) => statuses[field.key]?.configured)}>
                      <X size={14} /> Clear saved keys
                    </button>
                  </div>
                </div>}
              </article>
            );
          })}
        </div>

        {!visible.length && <div style={{ ...styles.panel, padding: 30, textAlign: "center", color: colors.muted }}>No integrations in this category.</div>}

        <footer style={{ display: "flex", alignItems: "flex-start", gap: 9, marginTop: 19, padding: "14px 15px", borderRadius: 12, border: `1px solid ${colors.border}`, background: light ? "rgba(255,255,255,.7)" : "rgba(15,23,42,.35)", color: colors.muted, fontSize: 11, lineHeight: 1.7 }}>
          <ShieldCheck size={16} style={{ flex: "0 0 auto", marginTop: 1 }} />
          <span><strong style={{ color: colors.text }}>Security note:</strong> this page only saves configuration through the existing server endpoint. It does not initiate broker login, prove live connectivity, enable order execution, or display stored secrets. A configured status means a value exists in server configuration or the environment; it is not a live connection test.</span>
        </footer>
      </div>
      <style>{`@keyframes aj-integrations-spin { to { transform: rotate(360deg); } } @media (prefers-reduced-motion: reduce) { * { animation-duration: .01ms !important; transition-duration: .01ms !important; } }`}</style>
    </main>
  );
}
