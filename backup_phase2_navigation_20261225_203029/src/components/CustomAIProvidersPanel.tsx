//==================================================
// File : src\components\CustomAIProvidersPanel.tsx
//===================================================
import { useEffect, useState, type FormEvent } from "react";
import { useTheme } from "../theme/ThemeContext";

type Protocol =
  | "openai-chat"
  | "openai-responses"
  | "anthropic-messages"
  | "gemini-generate-content"
  | "ollama-chat";

type AuthType = "none" | "bearer" | "api-key" | "anthropic-api-key";

type Model = {
  id: string;
  name: string;
  providerId?: string;
  connectionId?: string;
  protocol?: Protocol;
  enabled?: boolean;
};

type Connection = {
  id: string;
  name: string;
  endpoint: string;
  protocol: Protocol;
  authType: AuthType;
  enabled: boolean;
  defaultModel?: string;
  models: Model[];
  credentialConfigured: boolean;
  allowPrivateNetwork?: boolean;
  lastTestStatus?: string;
};

const protocols: Array<{ value: Protocol; label: string }> = [
  { value: "openai-chat", label: "OpenAI-compatible Chat Completions" },
  { value: "openai-responses", label: "OpenAI Responses API" },
  { value: "anthropic-messages", label: "Anthropic Messages API" },
  { value: "gemini-generate-content", label: "Google Gemini API" },
  { value: "ollama-chat", label: "Ollama Chat API" },
];

const authTypes: Array<{ value: AuthType; label: string }> = [
  { value: "none", label: "No authentication" },
  { value: "bearer", label: "Bearer token" },
  { value: "api-key", label: "API key (provider header)" },
  { value: "anthropic-api-key", label: "Anthropic API key" },
];

function getPanelStyles(light: boolean) {
  const palette = light
    ? {
        panel: "#ffffff",
        card: "#ffffff",
        field: "#f8fafc",
        border: "#dbe4f0",
        text: "#14233b",
        muted: "#52647d",
        button: "#f1f5f9",
        accent: "#0878f9",
        badge: "#eff6ff",
        badgeText: "#1d4ed8",
        success: "#047857",
        warning: "#b45309",
        danger: "#b91c1c",
        error: "#b91c1c",
        notice: "#047857",
      }
    : {
        panel: "var(--aj-panel, #0b1426)",
        card: "#0b1426",
        field: "#071426",
        border: "#29415f",
        text: "#e6f0ff",
        muted: "#9fb2cc",
        button: "#10243c",
        accent: "#60a5fa",
        badge: "#172f4d",
        badgeText: "#bfdbfe",
        success: "#6ee7b7",
        warning: "#fbbf24",
        danger: "#fca5a5",
        error: "#ff8993",
        notice: "#54e0b3",
      };

  return {
    palette,
    panel: {
      border: `1px solid ${light ? palette.border : "var(--aj-border, #263b57)"}`,
      borderRadius: 14,
      padding: 16,
      background: palette.panel,
      color: light ? palette.text : "var(--aj-text, #e6f0ff)",
    } satisfies React.CSSProperties,
    card: {
      border: `1px solid ${palette.border}`,
      borderRadius: 11,
      padding: 13,
      minWidth: 0,
      background: palette.card,
      color: palette.text,
    } satisfies React.CSSProperties,
    field: {
      width: "100%",
      minWidth: 0,
      boxSizing: "border-box",
      border: `1px solid ${palette.border}`,
      borderRadius: 8,
      padding: "10px 11px",
      background: palette.field,
      color: palette.text,
      font: "inherit",
      fontSize: 12,
      colorScheme: light ? "light" : "dark",
    } satisfies React.CSSProperties,
    button: {
      border: `1px solid ${palette.border}`,
      borderRadius: 8,
      padding: "9px 12px",
      background: palette.button,
      color: palette.text,
      cursor: "pointer",
      fontWeight: 700,
      fontSize: 12,
    } satisfies React.CSSProperties,
    divider: palette.border,
  };
}

const blankForm = {
  name: "",
  endpoint: "",
  protocol: "openai-chat" as Protocol,
  authType: "bearer" as AuthType,
  apiKey: "",
  defaultModel: "",
  enabled: true,
  allowPrivateNetwork: false,
};

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    ...init,
    credentials: "include",
    cache: "no-store",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
      ...(init?.headers || {}),
    },
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data?.error || data?.message || `AI provider request failed (${response.status}).`);
  }
  return data as T;
}

export default function CustomAIProvidersPanel() {
  const { theme } = useTheme();
  const light = theme === "light";
  const styles = getPanelStyles(light);
  const { palette } = styles;
  const [connections, setConnections] = useState<Connection[]>([]);
  const [form, setForm] = useState(blankForm);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [testingId, setTestingId] = useState<string | null>(null);
  const [discoveringId, setDiscoveringId] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    try {
      const data = await api<{ connections?: Connection[] }>("/api/ai-providers");
      setConnections(Array.isArray(data.connections) ? data.connections : []);
      setError("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unable to load custom AI connections.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
  let active = true;

  void Promise.resolve().then(async () => {
    if (!active) return;
    await load();
  });

  return () => {
    active = false;
  };
}, []);

  function edit(connection: Connection) {
    setEditingId(connection.id);
    setForm({
      name: connection.name || "",
      endpoint: connection.endpoint || "",
      protocol: connection.protocol,
      authType: connection.authType,
      apiKey: "",
      defaultModel: connection.defaultModel || "",
      enabled: connection.enabled !== false,
      allowPrivateNetwork: Boolean(connection.allowPrivateNetwork),
    });
    setError("");
    setNotice("Editing connection. Leave the credential field blank to keep the existing credential.");
  }

  function resetForm() {
    setEditingId(null);
    setForm(blankForm);
    setError("");
    setNotice("");
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (busy) return;

    setBusy(true);
    setError("");
    setNotice("");

    try {
      const payload = {
        name: form.name.trim(),
        endpoint: form.endpoint.trim(),
        protocol: form.protocol,
        authType: form.authType,
        defaultModel: form.defaultModel.trim(),
        enabled: form.enabled,
        allowPrivateNetwork: form.allowPrivateNetwork,
      };

      const saved = await api<unknown>(
        editingId
          ? `/api/ai-providers/connections/${encodeURIComponent(editingId)}`
          : "/api/ai-providers/connections",
        {
          method: editingId ? "PUT" : "POST",
          body: JSON.stringify(payload),
        },
      );

	  const savedRecord =
	  saved !== null && typeof saved === "object"
		  ? saved as Record<string, unknown>
		  : {};
	  
	  const nestedConnection =
	  savedRecord.connection !== null && typeof savedRecord.connection === "object"
		  ? savedRecord.connection as Record<string, unknown>
		  : savedRecord.data !== null && typeof savedRecord.data === "object"
		  ? savedRecord.data as Record<string, unknown>
		  : savedRecord;
	  
	  const id =
	  typeof nestedConnection.id === "string"
		  ? nestedConnection.id
		  : editingId || "";

      if (!id) {
        throw new Error("The server saved the connection but did not return its connection ID.");
      }

      if (form.authType !== "none" && form.apiKey.trim()) {
        await api(`/api/ai-providers/credentials/${encodeURIComponent(id)}`, {
          method: "PUT",
          body: JSON.stringify({ apiKey: form.apiKey.trim() }),
        });
      }

      setNotice("Connection saved. Credentials are stored separately by the server.");
      setEditingId(null);
      setForm(blankForm);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unable to save the AI connection.");
    } finally {
      setBusy(false);
    }
  }

  async function test(connection: Connection) {
    setTestingId(connection.id);
    setError("");
    setNotice("");
    try {
      const result = await api<{ success?: boolean; message?: string }>(
        `/api/ai-providers/connections/${encodeURIComponent(connection.id)}/test`,
        { method: "POST", body: "{}" },
      );
      setNotice(result.message || (result.success ? "Connection test succeeded." : "Connection test completed."));
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Connection test failed.");
    } finally {
      setTestingId(null);
    }
  }

  async function discover(connection: Connection) {
    setDiscoveringId(connection.id);
    setError("");
    setNotice("");
    try {
      const result = await api<{ models?: Model[] }>(
        `/api/ai-providers/connections/${encodeURIComponent(connection.id)}/models`,
        { method: "POST", body: "{}" },
      );
      setNotice(`Model discovery completed: ${(result.models || []).length} model(s) found.`);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Model discovery failed.");
    } finally {
      setDiscoveringId(null);
    }
  }

  async function remove(connection: Connection) {
    if (!window.confirm(`Delete custom AI connection "${connection.name}" and its saved credential?`)) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await api(`/api/ai-providers/connections/${encodeURIComponent(connection.id)}`, {
        method: "DELETE",
      });
      if (editingId === connection.id) resetForm();
      setNotice(`${connection.name} was deleted.`);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unable to delete the connection.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section style={{ ...styles.panel, marginBottom: 18 }}>
      <header style={{ display: "flex", justifyContent: "space-between", gap: 12, flexWrap: "wrap", alignItems: "center" }}>
        <div>
          <div style={{ color: palette.accent, fontSize: 10, fontWeight: 900, letterSpacing: 1.2 }}>CUSTOM AI GATEWAY</div>
          <h2 style={{ margin: "5px 0", fontSize: 22 }}>Custom AI Provider Connections</h2>
          <p style={{ margin: 0, color: palette.muted, fontSize: 12, lineHeight: 1.6 }}>
            Add OpenAI-compatible gateways, Anthropic-compatible services, Gemini endpoints and Ollama.
            Credentials are stored separately and are never returned to the browser.
          </p>
        </div>
        <button type="button" style={styles.button} onClick={() => void load()} disabled={loading || busy}>
          {loading ? "Refreshing…" : "Refresh"}
        </button>
      </header>

      {error && <p role="alert" style={{ color: palette.error, fontSize: 12 }}>{error}</p>}
      {notice && (
        <p
          role="status"
          style={{
            color: notice === "Connection saved. Credentials are stored separately by the server."
              ? (light ? "#000000" : "#54e0b3")
              : palette.notice,
            fontSize: 12,
            fontWeight: 400
          }}
        >
          {notice}
        </p>
      )}

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(min(100%,300px),1fr))", gap: 12, marginTop: 16 }}>
        {connections.map(connection => (
          <article key={connection.id} style={{ ...styles.card }}>
            <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
              <strong style={{ overflowWrap: "anywhere" }}>{connection.name}</strong>
              <span style={{ color: connection.enabled ? palette.success : palette.warning, fontSize: 10, fontWeight: 800 }}>
                {connection.enabled ? "ENABLED" : "DISABLED"}
              </span>
            </div>
            <div style={{ color: palette.muted, fontSize: 11, lineHeight: 1.6, marginTop: 7, overflowWrap: "anywhere" }}>
              {connection.endpoint}<br />
              {protocols.find(p => p.value === connection.protocol)?.label || connection.protocol}<br />
              {connection.models?.length || 0} discovered model(s) · {connection.credentialConfigured ? "Credential configured" : connection.authType === "none" ? "No credential required" : "Credential missing"}
            </div>
            {connection.models?.length > 0 && (
              <div style={{ display: "flex", flexWrap: "wrap", gap: 5, marginTop: 8 }}>
                {connection.models.slice(0, 8).map(model => (
                  <span key={model.id} style={{ border: `1px solid ${palette.border}`, borderRadius: 6, padding: "3px 6px", fontSize: 10, color: palette.badgeText, background: palette.badge }}>
                    {model.name}
                  </span>
                ))}
              </div>
            )}
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 12 }}>
              <button type="button" style={styles.button} disabled={busy || testingId === connection.id} onClick={() => void test(connection)}>
                {testingId === connection.id ? "Testing…" : "Test"}
              </button>
              <button type="button" style={styles.button} disabled={busy || discoveringId === connection.id} onClick={() => void discover(connection)}>
                {discoveringId === connection.id ? "Discovering…" : "Discover models"}
              </button>
              <button type="button" style={styles.button} disabled={busy} onClick={() => edit(connection)}>Edit</button>
              <button type="button" style={{ ...styles.button, color: palette.danger }} disabled={busy} onClick={() => void remove(connection)}>Delete</button>
            </div>
          </article>
        ))}
        {!loading && connections.length === 0 && (
          <p style={{ color: palette.muted, fontSize: 12 }}>No custom AI connections have been added yet.</p>
        )}
      </div>

      <form onSubmit={save} style={{ borderTop: `1px solid ${styles.divider}`, marginTop: 18, paddingTop: 16 }}>
        <h3 style={{ margin: "0 0 12px", fontSize: 15 }}>{editingId ? "Edit AI connection" : "Add AI connection"}</h3>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(min(100%,220px),1fr))", gap: 10 }}>
          <label style={{ display: "grid", gap: 5, fontSize: 11 }}>Connection name
            <input required maxLength={100} style={styles.field} value={form.name} onChange={e => setForm(p => ({ ...p, name: e.target.value }))} placeholder="My local Ollama / LiteLLM gateway" />
          </label>
          <label style={{ display: "grid", gap: 5, fontSize: 11 }}>Base endpoint URL
            <input required type="url" style={styles.field} value={form.endpoint} onChange={e => setForm(p => ({ ...p, endpoint: e.target.value }))} placeholder="http://127.0.0.1:11434" />
          </label>
          <label style={{ display: "grid", gap: 5, fontSize: 11 }}>Protocol
            <select style={styles.field} value={form.protocol} onChange={e => setForm(p => ({ ...p, protocol: e.target.value as Protocol }))}>
              {protocols.map(p => <option key={p.value} value={p.value}>{p.label}</option>)}
            </select>
          </label>
          <label style={{ display: "grid", gap: 5, fontSize: 11 }}>Authentication
            <select style={styles.field} value={form.authType} onChange={e => setForm(p => ({ ...p, authType: e.target.value as AuthType }))}>
              {authTypes.map(a => <option key={a.value} value={a.value}>{a.label}</option>)}
            </select>
          </label>
          <label style={{ display: "grid", gap: 5, fontSize: 11 }}>Default model (optional)
            <input style={styles.field} value={form.defaultModel} onChange={e => setForm(p => ({ ...p, defaultModel: e.target.value }))} placeholder="Model ID" />
          </label>
          {form.authType !== "none" && (
            <label style={{ display: "grid", gap: 5, fontSize: 11 }}>API credential {editingId ? "(blank keeps existing)" : ""}
              <input style={styles.field} type="password" autoComplete="new-password" value={form.apiKey} onChange={e => setForm(p => ({ ...p, apiKey: e.target.value }))} placeholder={editingId ? "Leave blank to retain saved credential" : "Enter API key or token"} />
            </label>
          )}
        </div>

        <div style={{ display: "flex", gap: 16, flexWrap: "wrap", marginTop: 13, fontSize: 11 }}>
          <label style={{ display: "flex", gap: 7, alignItems: "center" }}>
            <input type="checkbox" checked={form.enabled} onChange={e => setForm(p => ({ ...p, enabled: e.target.checked }))} />
            Enable this connection
          </label>
          <label style={{ display: "flex", gap: 7, alignItems: "center" }}>
            <input type="checkbox" checked={form.allowPrivateNetwork} onChange={e => setForm(p => ({ ...p, allowPrivateNetwork: e.target.checked }))} />
            Allow private/local network endpoint
          </label>
        </div>
        <p style={{ color: palette.muted, fontSize: 10, lineHeight: 1.5 }}>
          Private-network access is an explicit opt-in for local gateways. Cloud metadata destinations must remain blocked by the server regardless of this setting. Do not enable it for an endpoint you do not control.
        </p>
        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, flexWrap: "wrap" }}>
          {editingId && <button type="button" style={styles.button} onClick={resetForm} disabled={busy}>Cancel edit</button>}
          <button type="submit" style={{ ...styles.button, background: palette.accent, borderColor: palette.accent, color: "#ffffff" }} disabled={busy}>
            {busy ? "Saving…" : editingId ? "Save connection" : "Add connection"}
          </button>
        </div>
      </form>
    </section>
  );
}

