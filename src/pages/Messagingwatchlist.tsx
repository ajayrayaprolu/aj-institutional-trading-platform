// File : src/pages/Messagingwatchlist.tsx
import { useCallback, useEffect, useMemo, useState, type CSSProperties } from "react";
import { BellRing, Bot, Eye, EyeOff, MessageCircle, RefreshCw, Save, ShieldCheck, Trash2, Users, Activity } from "lucide-react";
import { useTheme } from "../theme/useTheme";
import WatchlistPanel from "../components/WatchlistPanel";
import AlertsPanel from "../components/AlertsPanel";
import { AiStrategySettingsPanel } from "./AlgoUtilityPages";
import { TelegramNotifier } from "../services/TelegramNotifier";
import RegistrationApprovalsPanel from "../components/RegistrationApprovalsPanel";

type KeyStatus = { configured?: boolean; saved?: boolean; source?: string };
type ConfigResponse = { success?: boolean; error?: string; keys?: Record<string, KeyStatus>; message?: string };

type RecipientTenant = { id: string; name: string };
type RecipientUser = { id: string; email: string; fullName?: string; tenant_id?: string; tenant_name?: string; role?: string };
type RecipientsResponse = {
  success?: boolean; error?: string; platformAdmin?: boolean; tenant?: RecipientTenant;
  recipients?: { tenants?: RecipientTenant[]; users?: RecipientUser[]; adminUserIds?: string[] };
};
type SendResult = { success?: boolean; error?: string; delivered?: number; messageId?: string };
type SentMessage = { id: string; sender_email?: string; sender_name?: string; audience_type: string; tenant_id?: string | null; title: string; message: string; recipient_count: number; created_at: number };
type SentResponse = { success?: boolean; error?: string; sent?: SentMessage[] };

function BroadcastPanel() {
  const { theme } = useTheme();
  const light = theme === "light";
  const c = useMemo(() => ({
    panel: light ? "#ffffff" : "linear-gradient(145deg, rgba(15,25,45,.94), rgba(8,14,28,.96))",
    solid: light ? "#ffffff" : "#0b1426",
    border: light ? "#dbe4f0" : "rgba(123,151,190,.19)",
    text: light ? "#14233b" : "#edf4ff",
    muted: light ? "#64748b" : "#91a5c4",
    field: light ? "#f8fafc" : "rgba(3,10,23,.66)",
    blue: light ? "#1d4ed8" : "#7db3ff",
    green: light ? "#047857" : "#6ee7b7",
    red: light ? "#b91c1c" : "#fca5a5",
  }), [light]);
  const panel: CSSProperties = { minWidth: 0, border: `1px solid ${c.border}`, borderRadius: 18, padding: 20, background: c.panel, boxShadow: light ? "0 10px 28px rgba(20,45,85,.055)" : "0 18px 45px rgba(0,0,0,.17)" };
  const button: CSSProperties = { display: "inline-flex", alignItems: "center", justifyContent: "center", gap: 8, minHeight: 38, padding: "9px 13px", borderRadius: 10, border: `1px solid ${c.border}`, background: c.solid, color: c.text, fontSize: 12, fontWeight: 750, cursor: "pointer" };
  const field: CSSProperties = { width: "100%", minWidth: 0, minHeight: 42, boxSizing: "border-box", padding: "10px 12px", borderRadius: 10, border: `1px solid ${c.border}`, background: c.field, color: c.text, font: "inherit", fontSize: 12, outlineColor: c.blue };
  const fieldLabel: CSSProperties = { display: "grid", gap: 7, color: c.muted, fontSize: 12, fontWeight: 750 };

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [platformAdmin, setPlatformAdmin] = useState(false);
  const [tenant, setTenant] = useState<RecipientTenant | null>(null);
  const [tenants, setTenants] = useState<RecipientTenant[]>([]);
  const [users, setUsers] = useState<RecipientUser[]>([]);
  const [sent, setSent] = useState<SentMessage[]>([]);
  const [audience, setAudience] = useState<"all" | "tenant_admins" | "tenant_users" | "specific">("all");
  const [tenantId, setTenantId] = useState("");
  const [selectedUserIds, setSelectedUserIds] = useState<string[]>([]);
  const [userQuery, setUserQuery] = useState("");
  const [title, setTitle] = useState("");
  const [message, setMessage] = useState("");
  const [sending, setSending] = useState(false);
  const [result, setResult] = useState("");

  const loadRecipients = useCallback(async () => {
    setLoading(true); setError("");
    try {
      const response = await fetch("/api/auth/messages/recipients", { credentials: "include", cache: "no-store", headers: { Accept: "application/json" } });
      const data = await response.json().catch(() => null) as RecipientsResponse | null;
      if (!response.ok || !data?.success) throw new Error(data?.error || `Unable to load recipients (HTTP ${response.status}).`);
      setPlatformAdmin(Boolean(data.platformAdmin));
      setTenant(data.tenant || null);
      const t = data.recipients?.tenants || [];
      setTenants(t);
      setUsers(data.recipients?.users || []);
      if (data.platformAdmin) { setAudience("all"); }
      else { setAudience("tenant_users"); setTenantId(data.tenant?.id || ""); }
      if (data.platformAdmin && t.length && !tenantId) setTenantId(t[0].id);
    } catch (e) { setError(e instanceof Error ? e.message : "Unable to load recipients."); }
    finally { setLoading(false); }
  }, [tenantId]);
  const loadSent = useCallback(async () => {
    try {
      const response = await fetch("/api/auth/messages/sent", { credentials: "include", cache: "no-store", headers: { Accept: "application/json" } });
      const data = await response.json().catch(() => null) as SentResponse | null;
      if (response.ok && data?.success) setSent(data.sent || []);
    } catch { /* non-fatal */ }
  }, []);
  useEffect(() => { void Promise.resolve().then(loadRecipients); void Promise.resolve().then(loadSent); }, [loadRecipients, loadSent]);

  const userLookup = useMemo(() => { const m = new Map<string, RecipientUser>(); for (const u of users) m.set(u.id, u); return m; }, [users]);
  const filteredUsers = useMemo(() => {
    const q = userQuery.trim().toLowerCase();
    const pool = tenantId && platformAdmin ? users.filter((u) => u.tenant_id === tenantId) : users;
    if (!q) return pool;
    return pool.filter((u) => (u.email || "").toLowerCase().includes(q) || (u.fullName || "").toLowerCase().includes(q));
  }, [users, userQuery, tenantId, platformAdmin]);

  function toggleUser(id: string) {
    setSelectedUserIds((prev) => prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]);
  }

  const audienceLabel = (() => {
    if (audience === "all") return "All users (platform-wide)";
    if (audience === "tenant_admins") return `Tenant admins${tenantId ? ` · ${tenants.find((t) => t.id === tenantId)?.name || tenantId}` : ""}`;
    if (audience === "tenant_users") return `Tenant users${tenantId ? ` · ${tenants.find((t) => t.id === tenantId)?.name || tenantId}` : ""}`;
    return `Specific users (${selectedUserIds.length} selected)`;
  })();

  async function sendMessage() {
    setError(""); setNotice(""); setResult("");
    if (!title.trim()) { setError("Enter a title."); return; }
    if (!message.trim()) { setError("Enter a message body."); return; }
    if (audience === "specific" && selectedUserIds.length === 0) { setError("Select at least one recipient."); return; }
    if ((audience === "tenant_admins" || audience === "tenant_users") && !tenantId) { setError("Select a tenant."); return; }
    if (!window.confirm(`Send this message to: ${audienceLabel}?\n\nTitle: ${title}\n\nThis cannot be recalled after sending.`)) return;
    setSending(true);
    try {
      const isDirect = audience === "specific";
      const endpoint = isDirect ? "/api/auth/messages/direct" : "/api/auth/messages/broadcast";
      const body = isDirect
        ? { title: title.trim(), message: message.trim(), userIds: selectedUserIds }
        : { title: title.trim(), message: message.trim(), audience, tenantId: platformAdmin ? tenantId || undefined : undefined };
      const response = await fetch(endpoint, { method: "POST", credentials: "include", headers: { "Content-Type": "application/json", Accept: "application/json" }, body: JSON.stringify(body) });
      const data = await response.json().catch(() => null) as SendResult | null;
      if (!response.ok || !data?.success) throw new Error(data?.error || `Unable to send message (HTTP ${response.status}).`);
      setResult(`Delivered to ${data.delivered ?? 0} recipient(s).`);
      setTitle(""); setMessage(""); setSelectedUserIds([]);
      void loadSent();
    } catch (e) { setError(e instanceof Error ? e.message : "Unable to send message."); }
    finally { setSending(false); }
  }

  const audienceOptions = platformAdmin
    ? [["all", "All users"], ["tenant_admins", "Tenant admins"], ["tenant_users", "Tenant users"], ["specific", "Specific users"]] as const
    : [["tenant_admins", "Tenant admins"], ["tenant_users", "Tenant users"], ["specific", "Specific users"]] as const;

  return <div style={{ display: "grid", gap: 16 }}>
    <section style={panel}>
      <div style={{ display: "flex", gap: 12, alignItems: "flex-start", marginBottom: 16 }}>
        <div style={{ width: 44, height: 44, display: "grid", placeItems: "center", borderRadius: 13, background: "rgba(59,130,246,.14)", color: c.blue, border: `1px solid ${c.border}`, flexShrink: 0 }}><MessageCircle size={20} /></div>
        <div><h2 style={{ margin: "0 0 4px", fontSize: 19 }}>Broadcast &amp; Direct Messages</h2><p style={{ margin: 0, color: c.muted, fontSize: 12, lineHeight: 1.6 }}>Send an announcement to everyone, a tenant, or specific users. Each recipient sees it in their notification bell.</p></div>
        <div style={{ marginLeft: "auto", display: "flex", gap: 8 }}><button type="button" style={button} onClick={() => { void loadRecipients(); void loadSent(); }} disabled={loading}><RefreshCw size={14} /> Refresh</button></div>
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 260px), 1fr))", gap: 14, marginBottom: 16 }}>
        <label style={fieldLabel}>Audience
          <select style={{ ...field, cursor: "pointer" }} value={audience} onChange={(e) => setAudience(e.target.value as typeof audience)}>
            {audienceOptions.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        {platformAdmin && (audience === "tenant_admins" || audience === "tenant_users") && (
          <label style={fieldLabel}>Tenant
            <select style={{ ...field, cursor: "pointer" }} value={tenantId} onChange={(e) => setTenantId(e.target.value)}>
              <option value="">Select a tenant…</option>
              {tenants.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
          </label>
        )}
        {!platformAdmin && tenant && (
          <div style={fieldLabel}>Tenant<div style={{ ...field, display: "flex", alignItems: "center", color: c.text }}>{tenant.name}</div></div>
        )}
      </div>

      <label style={fieldLabel}>Title
        <input style={field} value={title} onChange={(e) => setTitle(e.target.value)} maxLength={180} placeholder="e.g. Scheduled maintenance tonight" />
      </label>
      <label style={{ ...fieldLabel, marginTop: 12 }}>Message
        <textarea style={{ ...field, minHeight: 120, resize: "vertical", lineHeight: 1.6 }} value={message} onChange={(e) => setMessage(e.target.value)} maxLength={4000} placeholder="Write your message…" />
      </label>

      {audience === "specific" && <div style={{ marginTop: 14 }}>
        <label style={fieldLabel}>Recipients ({selectedUserIds.length} selected)
          <input style={field} value={userQuery} onChange={(e) => setUserQuery(e.target.value)} placeholder="Search by email or name…" />
        </label>
        <div style={{ maxHeight: 220, overflowY: "auto", marginTop: 8, border: `1px solid ${c.border}`, borderRadius: 10, background: c.field }}>
          {filteredUsers.length === 0 && <div style={{ padding: 14, color: c.muted, fontSize: 12 }}>{loading ? "Loading…" : "No matching users."}</div>}
          {filteredUsers.map((u) => {
            const checked = selectedUserIds.includes(u.id);
            return <label key={u.id} style={{ display: "flex", alignItems: "center", gap: 10, padding: "9px 12px", borderBottom: `1px solid ${c.border}`, cursor: "pointer", fontSize: 12 }}>
              <input type="checkbox" checked={checked} onChange={() => toggleUser(u.id)} />
              <span style={{ minWidth: 0, color: c.text, fontWeight: 650, overflow: "hidden", textOverflow: "ellipsis" }}>{u.fullName || u.email}</span>
              <span style={{ color: c.muted, fontSize: 11, marginLeft: "auto", whiteSpace: "nowrap" }}>{u.email}{platformAdmin && u.tenant_name ? ` · ${u.tenant_name}` : ""}</span>
            </label>;
          })}
        </div>
        {selectedUserIds.length > 0 && <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: 8 }}>
          {selectedUserIds.map((id) => { const u = userLookup.get(id); return <span key={id} style={{ display: "inline-flex", alignItems: "center", gap: 6, border: `1px solid ${c.border}`, borderRadius: 99, padding: "4px 9px", fontSize: 11, color: c.text, background: c.solid }}>{u?.fullName || u?.email || id}<button type="button" onClick={() => toggleUser(id)} style={{ border: 0, background: "transparent", color: c.muted, cursor: "pointer", padding: 0, fontSize: 12 }} aria-label="Remove recipient">✕</button></span>; })}
        </div>}
      </div>}

      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap", marginTop: 16, paddingTop: 14, borderTop: `1px solid ${c.border}` }}>
        <span style={{ color: c.muted, fontSize: 11 }}>Sending to: <strong style={{ color: c.text }}>{audienceLabel}</strong></span>
        <button type="button" style={{ ...button, background: "#3b82f6", color: "#fff", borderColor: "#3b82f6" }} onClick={() => void sendMessage()} disabled={sending || loading}><Users size={14} /> {sending ? "Sending…" : "Send message"}</button>
      </div>
      {error && <p role="alert" style={{ color: c.red, fontSize: 12, marginBottom: 0 }}>{error}</p>}
      {result && <p role="status" style={{ color: c.green, fontSize: 12, marginBottom: 0 }}>{result}</p>}
      {notice && <p role="status" style={{ color: c.muted, fontSize: 12, marginBottom: 0 }}>{notice}</p>}
    </section>

    <section style={panel}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12, gap: 10 }}>
        <h2 style={{ margin: 0, fontSize: 17 }}>Recent sent messages</h2>
        <button type="button" style={button} onClick={() => void loadSent()}><RefreshCw size={13} /> Refresh</button>
      </div>
      {sent.length === 0 && <div style={{ textAlign: "center", padding: 30, border: `2px dashed ${c.border}`, borderRadius: 12, color: c.muted, fontSize: 12 }}>No messages sent yet.</div>}
      <div style={{ display: "grid", gap: 10 }}>
        {sent.map((m) => <div key={m.id} style={{ border: `1px solid ${c.border}`, borderRadius: 12, padding: 13, background: c.solid }}>
          <div style={{ display: "flex", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
            <strong style={{ fontSize: 13, color: c.text }}>{m.title}</strong>
            <span style={{ color: c.muted, fontSize: 11 }}>{new Date(m.created_at).toLocaleString()} · {m.recipient_count} recipient(s)</span>
          </div>
          <div style={{ color: c.muted, fontSize: 11, margin: "4px 0 8px" }}>{m.audience_type}{m.sender_email ? ` · from ${m.sender_name || m.sender_email}` : ""}</div>
          <div style={{ color: c.text, fontSize: 12, lineHeight: 1.6, whiteSpace: "pre-wrap" }}>{m.message}</div>
        </div>)}
      </div>
    </section>
  </div>;
}

export default function Messagingwatchlist() {
  const { theme } = useTheme();
  const light = theme === "light";
  const [statuses, setStatuses] = useState<Record<string, KeyStatus>>({});
  const [token, setToken] = useState("");
  const [chatId, setChatId] = useState("");
  const [showToken, setShowToken] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [selectedSymbol, setSelectedSymbol] = useState("");
  const [activeSection, setActiveSection] = useState<"telegram" | "alerts" | "ai" | "approvals" | "broadcast">(
    new URLSearchParams(window.location.search).get("approvals") === "1" ? "approvals" : new URLSearchParams(window.location.search).get("section") === "broadcast" ? "broadcast" : "telegram"
  );

  const c = useMemo(() => ({
    page: light ? "#f3f6fc" : "#050a16",
    panel: light ? "#ffffff" : "linear-gradient(145deg, rgba(15,25,45,.94), rgba(8,14,28,.96))",
    solid: light ? "#ffffff" : "#0b1426",
    border: light ? "#dbe4f0" : "rgba(123,151,190,.19)",
    text: light ? "#14233b" : "#edf4ff",
    muted: light ? "#64748b" : "#91a5c4",
    field: light ? "#f8fafc" : "rgba(3,10,23,.66)",
    blue: light ? "#1d4ed8" : "#7db3ff",
    green: light ? "#047857" : "#6ee7b7",
    red: light ? "#b91c1c" : "#fca5a5",
  }), [light]);

  const panel: CSSProperties = { minWidth: 0, border: `1px solid ${c.border}`, borderRadius: 18, padding: 20, background: c.panel, boxShadow: light ? "0 10px 28px rgba(20,45,85,.055)" : "0 18px 45px rgba(0,0,0,.17)" };
  const button: CSSProperties = { display: "inline-flex", alignItems: "center", justifyContent: "center", gap: 8, minHeight: 38, padding: "9px 13px", borderRadius: 10, border: `1px solid ${c.border}`, background: c.solid, color: c.text, fontSize: 12, fontWeight: 750, cursor: "pointer" };
  const field: CSSProperties = { width: "100%", minWidth: 0, minHeight: 42, boxSizing: "border-box", padding: "10px 12px", borderRadius: 10, border: `1px solid ${c.border}`, background: c.field, color: c.text, font: "inherit", fontSize: 12, outlineColor: c.blue };

  const loadStatus = useCallback(async () => {
    setLoading(true); setError("");
    try {
      const response = await fetch("/api/config/brokers", { credentials: "include", cache: "no-store", headers: { Accept: "application/json" } });
      const data = await response.json().catch(() => null) as ConfigResponse | null;
      if (!response.ok || !data?.success) throw new Error(data?.error || `Unable to load Telegram configuration (HTTP ${response.status}).`);
      setStatuses(data.keys || {});
    } catch (e) { setError(e instanceof Error ? e.message : "Unable to load Telegram configuration."); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { void Promise.resolve().then(loadStatus); }, [loadStatus]);

  async function saveTelegram() {
    const values: Record<string, string> = {};
    if (token.trim()) values.TELEGRAM_BOT_TOKEN = token.trim();
    if (chatId.trim()) values.TELEGRAM_CHAT_ID = chatId.trim();
    if (!Object.keys(values).length) { setError("Enter a bot token or chat ID. Blank fields keep existing saved values."); setNotice(""); return; }
    setSaving(true); setError(""); setNotice(""); setTestResult("");
    try {
      const response = await fetch("/api/config/brokers", { method: "PUT", credentials: "include", headers: { "Content-Type": "application/json", Accept: "application/json" }, body: JSON.stringify({ values }) });
      const data = await response.json().catch(() => null) as ConfigResponse | null;
      if (!response.ok || !data?.success) throw new Error(data?.error || `Unable to save Telegram settings (HTTP ${response.status}).`);
      setStatuses(data.keys || {}); setToken(""); setChatId("");
      setNotice("Telegram configuration saved. Secret values remain hidden; saving does not by itself prove the bot is online.");
    } catch (e) { setError(e instanceof Error ? e.message : "Unable to save Telegram configuration."); }
    finally { setSaving(false); }
  }

  async function clearTelegram() {
    if (!statuses.TELEGRAM_BOT_TOKEN?.configured && !statuses.TELEGRAM_CHAT_ID?.configured) { setNotice("No saved Telegram credentials to clear."); setError(""); return; }
    if (!window.confirm("Clear this account's saved Telegram bot token and chat ID? This will not modify .env or other integrations.")) return;
    setSaving(true); setError(""); setNotice("");
    try {
      const response = await fetch("/api/config/brokers", { method: "DELETE", credentials: "include", headers: { "Content-Type": "application/json", Accept: "application/json" }, body: JSON.stringify({ keys: ["TELEGRAM_BOT_TOKEN", "TELEGRAM_CHAT_ID"] }) });
      const data = await response.json().catch(() => null) as ConfigResponse | null;
      if (!response.ok || !data?.success) throw new Error(data?.error || `Unable to clear Telegram settings (HTTP ${response.status}).`);
      setStatuses(data.keys || {}); setToken(""); setChatId(""); setNotice("Saved Telegram credentials cleared. Environment variables and other integrations were not changed.");
    } catch (e) { setError(e instanceof Error ? e.message : "Unable to clear Telegram configuration."); }
    finally { setSaving(false); }
  }

  async function testTelegram() {
    setTesting(true); setTestResult("Testing existing Telegram notifier…"); setError("");
    try {
      // One test per indicator so the connected channel shows which source works.
      const indicator = await TelegramNotifier.testDetailed("ajindicator");
      const sniper = await TelegramNotifier.testDetailed("ajspotsniper");
      setTestResult("Indicator: " + indicator + " | Spot+Sniper: " + sniper);
    }
    catch (e) { setTestResult(""); setError(e instanceof Error ? e.message : "Telegram test failed."); }
    finally { setTesting(false); }
  }

  const telegramConfigured = Boolean(statuses.TELEGRAM_BOT_TOKEN?.configured);
  const configuredFields = [statuses.TELEGRAM_BOT_TOKEN?.configured, statuses.TELEGRAM_CHAT_ID?.configured].filter(Boolean).length;
  const fieldLabel: CSSProperties = { display: "grid", gap: 7, color: c.muted, fontSize: 12, fontWeight: 750 };

  return <main style={{ minHeight: "calc(100vh - 145px)", padding: "clamp(16px, 2.4vw, 30px)", color: c.text, background: `radial-gradient(circle at 10% 0%, ${light ? "rgba(59,130,246,.07)" : "rgba(37,99,235,.16)"}, transparent 28%), radial-gradient(circle at 92% 8%, ${light ? "rgba(124,58,237,.05)" : "rgba(124,58,237,.11)"}, transparent 25%), ${c.page}`, fontFamily: 'Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif' }}>
    <div style={{ maxWidth: 1480, margin: "0 auto" }}>
      <header style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 18, flexWrap: "wrap", marginBottom: 22 }}>
        <div style={{ minWidth: 240, flex: "1 1 420px" }}>
          <div style={{ color: c.blue, fontSize: 10, fontWeight: 900, letterSpacing: ".16em" }}>AJ INSTITUTIONAL / MESSAGING</div>
          <h1 style={{ margin: "10px 0 8px", fontSize: "clamp(27px, 3vw, 38px)", letterSpacing: "-.045em", lineHeight: 1.12, fontWeight: 850 }}>Messaging &amp; Notifications</h1>
          <p style={{ margin: 0, maxWidth: 800, color: c.muted, fontSize: 13, lineHeight: 1.7 }}>Manage Telegram delivery, existing alerts and watchlists, and AI market-analysis prompt templates.</p>
        </div>
      </header>

      <nav aria-label="Messaging settings sections" style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 16, padding: 5, border: `1px solid ${c.border}`, borderRadius: 13, background: c.solid }}>
        {[
          { id: "telegram" as const, label: "Telegram Bots", icon: <MessageCircle size={15} /> },
          { id: "alerts" as const, label: "Alerts & WatchList", icon: <BellRing size={15} /> },
          { id: "ai" as const, label: "AI - Market Analysis", icon: <Bot size={15} /> },
          { id: "approvals" as const, label: "Registration Approvals", icon: <Users size={15} /> },
          { id: "broadcast" as const, label: "Broadcast & Direct Messages", icon: <MessageCircle size={15} /> },
        ].map((tab) => {
          const selected = activeSection === tab.id;
          return <button key={tab.id} type="button" aria-pressed={selected} onClick={() => setActiveSection(tab.id)} style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", gap: 8, minHeight: 40, padding: "10px 15px", borderRadius: 10, border: `1px solid ${selected ? (light ? "#2563eb" : "rgba(59,130,246,.65)") : c.border}`, background: selected ? (light ? "#eaf2ff" : "rgba(37,99,235,.20)") : "transparent", color: selected ? (light ? "#1d4ed8" : "#8dbdff") : c.muted, fontSize: 12, fontWeight: 800, cursor: "pointer", whiteSpace: "nowrap" }}>{tab.icon}{tab.label}</button>;
        })}
      </nav>

      {activeSection === "telegram" && <>
      <section style={{ ...panel, padding: 16, marginBottom: 16 }}>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 180px), 1fr))", gap: 12 }}>
          {[
            { label: "TELEGRAM BOT TOKEN", value: loading ? "—" : telegramConfigured ? "Configured" : "Not configured", note: "Saved status only", Icon: Bot, color: telegramConfigured ? c.green : c.muted },
            { label: "TELEGRAM FIELDS", value: loading ? "—" : `${configuredFields}/2`, note: "Token and chat ID", Icon: ShieldCheck, color: "#60a5fa" },
            { label: "ALERT WORKSPACE", value: "Ready", note: "Existing alert store reused", Icon: BellRing, color: "#a78bfa" },
          ].map((item) => <div key={item.label} style={{ display: "flex", alignItems: "center", gap: 12, padding: "8px 10px", minWidth: 0 }}><div style={{ width: 42, height: 42, display: "grid", placeItems: "center", borderRadius: 12, color: item.color, background: `${item.color}18`, border: `1px solid ${item.color}35`, flexShrink: 0 }}><item.Icon size={18} /></div><div style={{ minWidth: 0 }}><div style={{ color: c.muted, fontSize: 9, fontWeight: 900, letterSpacing: ".1em" }}>{item.label}</div><div style={{ fontSize: 18, fontWeight: 850 }}>{item.value}</div><div style={{ color: c.muted, fontSize: 10 }}>{item.note}</div></div></div>)}
        </div>
      </section>

      <section style={{ ...panel, marginBottom: 16 }}>
        <div style={{ display: "flex", justifyContent: "space-between", gap: 14, alignItems: "flex-start", flexWrap: "wrap", marginBottom: 18 }}>
          <div style={{ display: "flex", gap: 12, alignItems: "flex-start" }}><div style={{ width: 44, height: 44, display: "grid", placeItems: "center", borderRadius: 13, background: "rgba(14,165,233,.13)", color: "#38bdf8", border: "1px solid rgba(14,165,233,.25)" }}><MessageCircle size={21} /></div><div><h2 style={{ margin: "0 0 6px", fontSize: 19 }}>Telegram Bot Configuration</h2><p style={{ margin: 0, color: c.muted, fontSize: 12, lineHeight: 1.65 }}>Configure credentials for this account. Secrets are never returned by the configuration API.</p></div></div>
          <span style={{ display: "inline-flex", alignItems: "center", gap: 6, border: `1px solid ${telegramConfigured ? "rgba(52,211,153,.28)" : c.border}`, borderRadius: 99, padding: "7px 10px", color: telegramConfigured ? c.green : c.muted, fontSize: 11, fontWeight: 800 }}><span style={{ width: 7, height: 7, borderRadius: 99, background: telegramConfigured ? "#34d399" : "#94a3b8" }} />{loading ? "Checking…" : telegramConfigured ? "Token configured" : "Bot not configured"}</span>
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 290px), 1fr))", gap: 14 }}>
          <div style={{ border: `1px solid ${c.border}`, borderRadius: 13, padding: 15, background: c.solid, minWidth: 0 }}>
            <h3 style={{ margin: "0 0 7px", fontSize: 13 }}>🔑 Bot token</h3><p style={{ margin: "0 0 14px", color: c.muted, fontSize: 11, lineHeight: 1.6 }}>Create a bot with @BotFather. Existing token values are hidden and are not prefilled.</p>
            <label style={fieldLabel}>Bot token
              <div style={{ display: "flex", gap: 7 }}><input style={field} type={showToken ? "text" : "password"} autoComplete="new-password" spellCheck={false} value={token} onChange={(e) => setToken(e.target.value)} placeholder={statuses.TELEGRAM_BOT_TOKEN?.configured ? "Configured — leave blank to keep" : "123456789:AA…"} /><button type="button" style={{ ...button, minWidth: 44, padding: 8 }} title={showToken ? "Hide token" : "Show token"} aria-label={showToken ? "Hide token" : "Show token"} onClick={() => setShowToken(v => !v)}>{showToken ? <EyeOff size={15} /> : <Eye size={15} />}</button></div>
            </label>
            <p style={{ margin: "8px 0 0", color: c.muted, fontSize: 10 }}>{statuses.TELEGRAM_BOT_TOKEN?.configured ? `Already configured (${statuses.TELEGRAM_BOT_TOKEN.source || "saved configuration"}); value hidden` : "Not configured for this account"}</p>
          </div>
          <div style={{ border: `1px solid ${c.border}`, borderRadius: 13, padding: 15, background: c.solid, minWidth: 0 }}>
            <h3 style={{ margin: "0 0 7px", fontSize: 13 }}>⚙ Settings</h3><p style={{ margin: "0 0 14px", color: c.muted, fontSize: 11, lineHeight: 1.6 }}>Set the destination chat or channel ID for notifications. Linking a Telegram user's chat may require a separate bot-link flow.</p>
            <label style={fieldLabel}>Chat ID
              <input style={field} value={chatId} onChange={(e) => setChatId(e.target.value)} placeholder={statuses.TELEGRAM_CHAT_ID?.configured ? "Configured — leave blank to keep" : "Enter chat or channel ID"} />
            </label>
            <p style={{ margin: "8px 0 0", color: c.muted, fontSize: 10 }}>{statuses.TELEGRAM_CHAT_ID?.configured ? `Already configured (${statuses.TELEGRAM_CHAT_ID.source || "saved configuration"}); value hidden` : "Not configured for this account"}</p>
          </div>
        </div>
        <div style={{ display: "flex", justifyContent: "flex-end", flexWrap: "wrap", gap: 8, marginTop: 16 }}>
          <button type="button" style={button} onClick={() => void loadStatus()} disabled={loading || saving}><RefreshCw size={14} /> Refresh status</button>
          <button type="button" style={{ ...button, color: c.red }} onClick={() => void clearTelegram()} disabled={loading || saving || (!statuses.TELEGRAM_BOT_TOKEN?.configured && !statuses.TELEGRAM_CHAT_ID?.configured)}><Trash2 size={14} /> Clear saved keys</button>
          <button type="button" style={{ ...button, background: "#3b82f6", color: "#fff", borderColor: "#3b82f6" }} onClick={() => void saveTelegram()} disabled={loading || saving}><Save size={14} /> {saving ? "Saving…" : "Save configuration"}</button>
        </div>
        {error && <p role="alert" style={{ color: c.red, fontSize: 12, marginBottom: 0 }}>{error}</p>}
        {notice && <p role="status" style={{ color: c.green, fontSize: 12, marginBottom: 0 }}>{notice}</p>}
        <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap", marginTop: 13, paddingTop: 13, borderTop: `1px solid ${c.border}` }}><button type="button" style={button} onClick={() => void testTelegram()} disabled={testing}><Activity size={14} /> {testing ? "Testing…" : "Test existing Telegram notifier"}</button>{testResult && <span role="status" style={{ color: c.muted, fontSize: 11 }}>{testResult}</span>}</div>
        <div style={{ marginTop: 15, padding: 13, borderRadius: 11, background: light ? "#f1f5f9" : "rgba(15,23,42,.52)", color: c.muted, fontSize: 11, lineHeight: 1.7 }}><strong style={{ color: c.text }}>Quick setup</strong><ol style={{ margin: "7px 0 0", paddingLeft: 19 }}><li>Open <strong>@BotFather</strong> in Telegram and create a bot with <code>/newbot</code>.</li><li>Paste the token and optionally enter a destination chat ID, then save.</li><li>Use the test button to test the existing AJ Telegram notifier. A saved token alone does not prove the bot is online.</li></ol></div>
      </section>

      </>}

      {activeSection === "alerts" && <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 360px), 1fr))", gap: 16, alignItems: "start", marginBottom: 16 }}>
        <section style={panel}><div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 12, flexWrap: "wrap", marginBottom: 12 }}><div><h2 style={{ margin: "0 0 6px", fontSize: 19 }}>Saved Watch Lists</h2><p style={{ margin: 0, color: c.muted, fontSize: 12 }}>Existing WatchlistPanel / WatchlistStore is reused.</p></div><span style={{ color: c.muted, border: `1px solid ${c.border}`, borderRadius: 99, padding: "5px 8px", fontSize: 10 }}>EXISTING STORE</span></div><WatchlistPanel onSelectSymbol={(item) => { const value = item as unknown as Record<string, unknown>; setSelectedSymbol(String(value.tradingSymbol ?? value.symbol ?? value.displayName ?? value.name ?? "Selected watchlist item")); }} />{selectedSymbol && <p role="status" style={{ color: c.muted, fontSize: 12 }}>Selected item: <strong>{selectedSymbol}</strong>. Use the existing Charts workspace to open it.</p>}</section>
        <section style={panel}><div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 8 }}><BellRing size={20} color="#34d399" /><h2 style={{ margin: 0, fontSize: 19 }}>Alerts &amp; Notifications</h2></div><p style={{ margin: "0 0 14px", color: c.muted, fontSize: 12, lineHeight: 1.65 }}>Existing active and triggered alert controls are reused below. Telegram trade-alert toggle and test behavior remain owned by AlertsPanel.</p><AlertsPanel /></section>
      </div>}

      {activeSection === "approvals" && <RegistrationApprovalsPanel />}

      {activeSection === "broadcast" && <BroadcastPanel />}

      {activeSection === "ai" && <section style={{ ...panel, marginBottom: 16 }}><div style={{ display: "flex", gap: 12, alignItems: "center", marginBottom: 14 }}><div style={{ width: 42, height: 42, display: "grid", placeItems: "center", borderRadius: 12, background: "rgba(167,139,250,.15)", color: "#a78bfa" }}><Bot size={20} /></div><div><h2 style={{ margin: "0 0 4px", fontSize: 20 }}>AI Market Analysis &amp; Prompt Templates</h2><p style={{ margin: 0, color: c.muted, fontSize: 12, lineHeight: 1.6 }}>Choose the AI provider, maintain prompt templates, and edit or reset market-analysis instructions.</p></div></div><AiStrategySettingsPanel light={light} panel={panel} border={c.border} muted={c.muted} button={button} /></section>}
      {activeSection === "telegram" && <footer style={{ color: c.muted, fontSize: 11, lineHeight: 1.7, padding: "4px 2px" }}><Users size={13} style={{ verticalAlign: "-2px", marginRight: 6 }} />Telegram credentials use the existing account-scoped configuration API. AI prompt persistence continues to use the existing market-analysis endpoint; its tenant isolation depends on that backend route's storage implementation.</footer>}
    </div>
  </main>;
}
