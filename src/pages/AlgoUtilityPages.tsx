// File : src/pages/AlgoUtilityPages.tsx
// AJ_UTILITY_PAGES_V1
// Shared-theme prototypes for Brokers, Watch List and Indicators.
// Uses existing WatchlistPanel / AlertsPanel. No new broker or candle engine.
import { useMemo, useState, type CSSProperties, useEffect } from "react";
import { getPuterAuthStatus, PUTER_AI_MODELS } from "../services/puterAI";
import { useTheme } from "../theme/useTheme";
import WatchlistPanel from "../components/WatchlistPanel";
import AlertsPanel from "../components/AlertsPanel";

type UtilityPage = "brokers" | "watchlist" | "indicators";

type IndicatorItem = {
  name: string;
  category: string;
  source: string;
  description: string;
};

const indicatorItems: IndicatorItem[] = [
  { name: "AJIndicator", category: "AJ Core", source: "AJIndicator module", description: "Existing AJ signal and indicator pipeline." },
  { name: "EMA", category: "Trend", source: "ChartEngine / IndicatorManager", description: "Exponential moving average overlay." },
  { name: "EMA 21", category: "Trend", source: "ChartEngine", description: "Existing 21-period moving-average series." },
  { name: "EMA 50", category: "Trend", source: "ChartEngine", description: "Existing 50-period moving-average series." },
  { name: "VWAP", category: "Volume / Price", source: "IndicatorManager / ChartEngine", description: "Volume-weighted average price." },
  { name: "RSI", category: "Momentum", source: "IndicatorManager / ChartEngine", description: "Relative strength oscillator with its separate pane." },
  { name: "ATR", category: "Volatility", source: "IndicatorManager", description: "Average true range for volatility analysis." },
  { name: "ADX", category: "Trend Strength", source: "IndicatorManager / ChartEngine", description: "Average directional index for trend strength." },
  { name: "SuperTrend", category: "Trend", source: "SuperTrend.ts", description: "ATR-based trend overlay." },
  { name: "CVD", category: "Volume Flow", source: "IndicatorManager reference", description: "Cumulative volume delta analysis." },
  { name: "BOS", category: "Market Structure", source: "IndicatorManager reference", description: "Break of structure." },
  { name: "CHOCH", category: "Market Structure", source: "IndicatorManager reference", description: "Change of character." },
  { name: "Liquidity Sweep", category: "Liquidity", source: "IndicatorManager reference", description: "Liquidity sweep detection." },
  { name: "FVG", category: "Market Structure", source: "IndicatorManager reference", description: "Fair value gap detection." },
];


// AJ_AI_STRATEGY_SETTINGS_PANEL_V1
type AiPromptPreset = {
  id: string;
  label: string;
  defaultLabel?: string;
  description: string;
  prompt: string;
  defaultPrompt?: string;
  isCustomized?: boolean;
  isCustom?: boolean;
};

const ADD_NEW_PROMPT_OPTION = "__add_new_prompt__";

export function AiStrategySettingsPanel({ light, panel, border, muted, button }: {
  light: boolean;
  panel: CSSProperties;
  border: string;
  muted: string;
  button: CSSProperties;
}) {
  const [presets, setPresets] = useState<AiPromptPreset[]>([]);
  const [selectedId, setSelectedId] = useState("market_sentiment");
  const [draftLabel, setDraftLabel] = useState("");
  const [draft, setDraft] = useState("");
  const [provider, setProvider] = useState("auto");
  const [providers, setProviders] = useState<Record<string, boolean>>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [editing, setEditing] = useState(false);
  const [creatingPrompt, setCreatingPrompt] = useState(false);
  const [previousSelectedId, setPreviousSelectedId] = useState("market_sentiment");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [puterModel, setPuterModel] = useState("gpt-6-luna");
  const [puterStatus, setPuterStatus] = useState("Not checked");
  const [puterAuthBusy, setPuterAuthBusy] = useState(false);

  const inputStyle: CSSProperties = {
    width: "100%",
    boxSizing: "border-box",
    padding: "10px 12px",
    borderRadius: 9,
    border: `1px solid ${border}`,
    color: light ? "#0f172a" : "#e2e8f0",
    background: light ? "#fff" : "rgba(15,23,42,.55)",
    font: "inherit",
    fontSize: 13,
  };

  async function load() {
    setLoading(true);
    setError("");
    try {
      const response = await fetch("/api/market-analysis/config", {
        credentials: "include",
        cache: "no-store",
        headers: { Accept: "application/json" },
      });
      const data = await response.json().catch(() => null);
      if (!response.ok || !data?.success) {
        throw new Error(data?.error || "Unable to load AI strategy settings.");
      }

      const loadedPresets = Array.isArray(data.presets) ? data.presets : [];
      setPresets(loadedPresets);
      setProvider(typeof data.provider === "string" ? data.provider : "auto");
      setPuterModel(typeof data.puterModel === "string" ? data.puterModel : "gpt-6-luna");
      setProviders(data.providers || {});
      const savedPromptId = typeof data.selectedPromptId === "string" && loadedPresets.some((item: AiPromptPreset) => item.id === data.selectedPromptId)
        ? data.selectedPromptId
        : "market_sentiment";
      const selected = loadedPresets.find((item: AiPromptPreset) => item.id === savedPromptId)
        || loadedPresets.find((item: AiPromptPreset) => item.id === "market_sentiment");
      if (selected) {
        setSelectedId(selected.id);
        setDraftLabel(selected.label || "");
        setDraft(selected.prompt || selected.defaultPrompt || "");
      }
      setEditing(false);
      setCreatingPrompt(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unable to load AI strategy settings.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { void Promise.resolve().then(load); }, []);

  useEffect(() => {
    let active = true;
    if (provider !== "puter") return () => { active = false; };
    void getPuterAuthStatus().then((signedIn) => {
      if (active) setPuterStatus(signedIn ? "Connected" : "Sign-in required");
    }).catch(() => {
      if (active) setPuterStatus("SDK unavailable");
    });
    return () => { active = false; };
  }, [provider]);


  function choosePreset(id: string) {
    if (id === ADD_NEW_PROMPT_OPTION) {
      setPreviousSelectedId(selectedId);
      setSelectedId(ADD_NEW_PROMPT_OPTION);
      setDraftLabel("");
      setDraft("");
      setNotice("");
      setError("");
      setCreatingPrompt(true);
      setEditing(true);
      return;
    }
    setSelectedId(id);
    setNotice("");
    setError("");
    setEditing(false);

    const selected = presets.find((item) => item.id === id);
    setDraftLabel(selected?.label || "");
    setDraft(selected?.prompt || selected?.defaultPrompt || "");
    setCreatingPrompt(false);
  }

  function cancelPromptEdit() {
    if (creatingPrompt) {
      const restoreId = previousSelectedId;
      setCreatingPrompt(false);
      choosePreset(restoreId);
      return;
    }
    const selected = presets.find((item) => item.id === selectedId);
    setDraftLabel(selected?.label || "");
    setDraft(selected?.prompt || selected?.defaultPrompt || "");
    setEditing(false);
  }

  async function deleteSelectedPrompt() {
    if (saving || loading || editing || !selectedPreset?.isCustom) return;
    if (!window.confirm(`Delete the prompt “${selectedPreset.label}”? This cannot be undone.`)) return;

    setSaving(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch("/api/market-analysis/config", {
        method: "PUT",
        credentials: "include",
        cache: "no-store",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({
          provider,
          puterModel,
          selectedPromptId: selectedId,
          deletePromptId: selectedId,
        }),
      });
      const data = await response.json().catch(() => null);
      if (!response.ok || !data?.success) {
        throw new Error(data?.error || "Unable to delete the custom prompt.");
      }

      const updatedPresets = Array.isArray(data.presets) ? data.presets : [];
      setPresets(updatedPresets);
      setProviders(data.providers || providers);
      setProvider(data.provider || provider);
      const nextId = typeof data.selectedPromptId === "string" && updatedPresets.some((item: AiPromptPreset) => item.id === data.selectedPromptId)
        ? data.selectedPromptId
        : updatedPresets.find((item: AiPromptPreset) => item.id === "market_sentiment")?.id || updatedPresets[0]?.id || "";
      const nextPreset = updatedPresets.find((item: AiPromptPreset) => item.id === nextId);
      setSelectedId(nextId);
      setDraftLabel(nextPreset?.label || "");
      setDraft(nextPreset?.prompt || nextPreset?.defaultPrompt || "");
      setEditing(false);
      setCreatingPrompt(false);
      setNotice("Custom prompt deleted.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unable to delete the custom prompt.");
    } finally {
      setSaving(false);
    }
  }

  // AJ_AI_PROMPT_EDIT_RESET_V1
  async function resetSelectedPrompt() {
    if (saving || !selectedId) return;

    setSaving(true);
    setError("");
    setNotice("");

    try {
      const response = await fetch("/api/market-analysis/config", {
        method: "PUT",
        credentials: "include",
        cache: "no-store",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({
          provider,
          puterModel,
          selectedPromptId: selectedId,
          resetPromptIds: [selectedId],
        }),
      });

      const data = await response.json().catch(() => null);

      if (!response.ok || !data?.success) {
        throw new Error(
          data?.error ||
          `Reset failed (HTTP ${response.status}). The server returned an unsuccessful response.`
        );
      }

      const updatedPresets = Array.isArray(data.presets) ? data.presets : [];
      setPresets(updatedPresets);
      setProviders(data.providers || providers);
      setProvider(data.provider || provider);

      const restored = updatedPresets.find(
        (item: AiPromptPreset) => item.id === selectedId
      );

      setDraft(restored?.prompt || restored?.defaultPrompt || "");
      setDraftLabel(restored?.label || "");
      setEditing(false);
      setNotice("Built-in default prompt restored on the server.");
    } catch (error) {
      setError(error instanceof Error ? error.message : "Unable to reset the prompt.");
    } finally {
      setSaving(false);
    }
  }

  async function save() {
    if (saving || !selectedId) return;
    setSaving(true);
    setError("");
    setNotice("");

    try {
      const response = await fetch("/api/market-analysis/config", {
        method: "PUT",
        credentials: "include",
        cache: "no-store",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({
          provider,
          puterModel,
          selectedPromptId: selectedId,
          ...(editing && creatingPrompt
            ? { createPrompt: { label: draftLabel.trim(), prompt: draft } }
            : editing && selectedPreset?.isCustom
              ? { updatePrompt: { id: selectedId, label: draftLabel.trim(), prompt: draft } }
              : editing
                ? { promptOverrides: { [selectedId]: draft }, promptLabels: { [selectedId]: draftLabel.trim() } }
                : {}),
        }),
      });

      const data = await response.json().catch(() => null);
      if (!response.ok || !data?.success) {
        throw new Error(data?.error || "Unable to save AI strategy settings.");
      }

      const updatedPresets = Array.isArray(data.presets) ? data.presets : presets;
      setPresets(updatedPresets);
      setProviders(data.providers || providers);
      setProvider(data.provider || provider);
      if (editing) {
        const savedId = typeof data.selectedPromptId === "string" ? data.selectedPromptId : selectedId;
        const savedPrompt = updatedPresets.find((item: AiPromptPreset) => item.id === savedId);
        setSelectedId(savedId);
        setDraftLabel(savedPrompt?.label || draftLabel.trim());
        setDraft(savedPrompt?.prompt || draft);
      }
      setEditing(false);
      setCreatingPrompt(false);
      setNotice(
        editing
          ? creatingPrompt ? "New prompt added to the Prompt template list." : "Prompt label and text saved on the server."
          : "AI provider settings saved on the server."
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unable to save AI strategy settings.");
    } finally {
      setSaving(false);
    }
  }

  const selectedPreset = presets.find((item) => item.id === selectedId);
  const canSavePrompt = !editing || (draftLabel.trim().length > 0 && draftLabel.trim().length <= 80 && draft.trim().length > 0 && draft.length <= 60000);

  return (
    <section
      style={{
        ...panel,
        padding: 18,
        display: "grid",
        gap: 14,
      }}
      data-aj-ai-strategy-settings="true"
    >
      <div>
        <h2 style={{ margin: "0 0 7px", fontSize: 18 }}>Advanced: AI &amp; Strategies</h2>
        <p style={{ margin: 0, color: muted, fontSize: 12, lineHeight: 1.6 }}>
          Choose an AI provider, add prompt templates, or edit prompt text and labels. Provider keys remain server-side and are never returned to this page.
        </p>
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 270px), 1fr))", gap: 12 }}>
        <label style={{ display: "grid", gap: 7, color: muted, fontSize: 12, fontWeight: 700 }}>
          AI provider
          <select
            style={inputStyle}
            value={provider}
            onChange={(event) => setProvider(event.target.value)}
            disabled={loading || saving}
          >
            <option value="auto">Auto — first configured provider</option>
            <option value="gemini">Gemini</option>
            <option value="openai">OpenAI</option>
            <option value="anthropic">Anthropic / Claude</option>
            <option value="puter">Puter.js — browser sign-in, no API key</option>
          </select>
        </label>

        <label style={{ display: "grid", gap: 7, color: muted, fontSize: 12, fontWeight: 700 }}>
          Prompt template
          <select
            style={inputStyle}
            value={creatingPrompt ? ADD_NEW_PROMPT_OPTION : selectedId}
            onChange={(event) => choosePreset(event.target.value)}
            disabled={loading || saving}
          >
            {presets.map((item) => (
              <option key={item.id} value={item.id}>{item.label}</option>
            ))}
            <option value={ADD_NEW_PROMPT_OPTION}>＋ Add new prompt…</option>
          </select>
        </label>
      </div>

      {/* AJ_PUTER_AI_SETTINGS_V1 */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 270px), 1fr))", gap: 12 }}>
        <div style={{ display: "grid", alignContent: "start", gap: 8, padding: 12, border: `1px solid ${border}`, borderRadius: 10 }}>
          <div style={{ fontSize: 12, fontWeight: 800, color: muted }}>Puter account authentication</div>
          <div style={{ fontSize: 11, lineHeight: 1.6, color: muted }}>Puter account sign-in is managed in Integrations & Settings. This page only displays the current browser-session status.</div>
          <div role="status" style={{ fontSize: 12, color: puterStatus === "Connected" ? (light ? "#047857" : "#86efac") : muted }}>Puter status: {puterStatus === "Connected" ? "Signed in on this browser" : puterStatus === "Sign-in required" ? "Not signed in" : puterStatus}</div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <button type="button" style={button} disabled={puterAuthBusy || loading || saving} onClick={async () => {
              setPuterAuthBusy(true);
              try { setPuterStatus((await getPuterAuthStatus()) ? "Connected" : "Sign-in required"); }
              catch (e) { setPuterStatus("Unavailable"); setError(e instanceof Error ? e.message : "Unable to check Puter status."); }
              finally { setPuterAuthBusy(false); }
            }}>{puterAuthBusy ? "Checking…" : "Refresh status"}</button>
            <span style={{ fontSize: 11, color: muted, alignSelf: "center" }}>Manage account login in Integrations &amp; Settings.</span>
          </div>
        </div>
        <label style={{ display: "grid", alignContent: "start", gap: 7, color: muted, fontSize: 12, fontWeight: 700 }}>
          Puter model
          <select style={inputStyle} value={puterModel} onChange={(event) => setPuterModel(event.target.value)} disabled={loading || saving}>
            {PUTER_AI_MODELS.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
          </select>
          <span style={{ fontSize: 11, lineHeight: 1.5, fontWeight: 400 }}>Availability depends on Puter and the selected model. GPT-6 Luna was successful in your browser test. Save AI settings to keep this model selection.</span>
        </label>
      </div>

      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 12, fontSize: 11, color: muted }}>
        <span>Gemini: {providers.gemini ? "Key configured" : "No key detected"}</span>
        <span>OpenAI: {providers.openai ? "Key configured" : "No key detected"}</span>
        <span>Anthropic: {providers.anthropic ? "Key configured" : "No key detected"}</span>
      </div>

      {(selectedPreset || creatingPrompt) && (
        <div style={{ display: "grid", gap: 5 }}>
          <p style={{ margin: 0, fontSize: 12, color: muted }}>{creatingPrompt ? "Create a prompt template that will be saved in this list." : selectedPreset?.description}</p>
          <p style={{ margin: 0, fontSize: 11, color: muted }}>
            {creatingPrompt
              ? "Enter a label and paste or write the prompt, then save it."
              : selectedPreset?.isCustomized
              ? "A custom prompt is saved. Reset to default restores the built-in prompt."
              : "Built-in default prompt selected."}
            {!editing
              ? " Click Edit prompt to unlock the text."
              : " Editing is enabled. Save prompt & settings to persist changes."}
          </p>
        </div>
      )}

      <label style={{ display: "grid", gap: 7, fontSize: 12, color: muted, fontWeight: 700 }}>
        Prompt label
        <input
          value={draftLabel}
          onChange={(event) => setDraftLabel(event.target.value)}
          disabled={!editing || loading || saving}
          maxLength={80}
          placeholder="For example: Strict Intraday Index Options"
          style={inputStyle}
        />
      </label>

      <label style={{ display: "grid", gap: 7, fontSize: 12, color: muted, fontWeight: 700 }}>
        Editable prompt
        <textarea
          rows={16}
          spellCheck={false}
          autoComplete="off"
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          disabled={!editing || loading || saving}
          style={{
            ...inputStyle,
            resize: "vertical",
            lineHeight: 1.55,
            fontFamily: "ui-monospace, SFMono-Regular, Consolas, monospace",
            fontWeight: 400,
          }}
        />
      </label>

      <p style={{ margin: 0, fontSize: 11, lineHeight: 1.6, color: muted }}>
        AlgoHome's Market Analysis button runs the selected prompt against the available verified market snapshot. Built-in portfolio and options prompts may request data that is not currently supplied. Prompt analysis does not execute orders.
      </p>

      {error && (
        <div role="alert" style={{ color: light ? "#b91c1c" : "#fca5a5", fontSize: 12 }}>{error}</div>
      )}
      {notice && (
        <div role="status" style={{ color: light ? "#047857" : "#86efac", fontSize: 12 }}>{notice}</div>
      )}

      <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "flex-end", gap: 8 }}>
        <button
          type="button"
          style={button}
          onClick={() => {
            setError("");
            setNotice("");

            if (editing) {
              cancelPromptEdit();
            } else {
              setEditing(true);
            }
          }}
          disabled={loading || saving || (!selectedPreset && !creatingPrompt)}
        >
          {editing ? creatingPrompt ? "Cancel new prompt" : "Cancel edit" : "Edit prompt"}
        </button>

        <button
          type="button"
          style={button}
          onClick={() => void resetSelectedPrompt()}
          disabled={loading || saving || !selectedPreset || selectedPreset.isCustom || creatingPrompt}
        >
          Reset to default
        </button>

        {selectedPreset?.isCustom && (
          <button
            type="button"
            style={{ ...button, borderColor: light ? "#fecaca" : "#7f1d1d", color: light ? "#b91c1c" : "#fca5a5" }}
            onClick={() => void deleteSelectedPrompt()}
            disabled={loading || saving || editing}
          >
            Delete prompt
          </button>
        )}

        <button type="button" style={button} onClick={() => void load()} disabled={loading || saving}>
          Refresh AI status
        </button>

        <button
          type="button"
          style={button}
          onClick={() => void save()}
          disabled={loading || saving || (!presets.length && !creatingPrompt) || !canSavePrompt}
        >
          {saving ? "Saving…" : editing ? "Save prompt & settings" : "Save AI settings"}
        </button>
      </div>
    </section>
  );
}

// AJ_BROKER_CONFIG_UI_V1
function BrokerConfigurationPanel({ light, panel, border, muted, button, setNotice }: {
  light: boolean;
  panel: CSSProperties;
  border: string;
  muted: string;
  button: CSSProperties;
  setNotice: (message: string) => void;
}) {
  const groups = [
    { title: "FYERS", keys: [["FYERS_APP_ID", "App ID"], ["FYERS_SECRET_KEY", "Secret key"], ["FYERS_REDIRECT_URI", "Redirect URI"], ["FYERS_PIN", "PIN"]] },
    { title: "INDSTOCKS", keys: [["INDSTOCKS_CLIENT_ID", "Client ID"], ["INDSTOCKS_MPIN", "MPIN"], ["INDSTOCKS_TOTP_SECRET", "TOTP secret"]] },
    { title: "DHAN", keys: [["DHAN_CLIENT_ID", "Client ID"], ["DHAN_ACCESS_TOKEN", "Access token (24h)"], ["DHAN_PIN", "PIN (optional, auto-login)"], ["DHAN_TOTP_SECRET", "TOTP secret (optional)"]] },
    { title: "AliceBlue", keys: [["ALICEBLUE_APPCODE", "App code"], ["ALICEBLUE_API_SECRET", "API secret"], ["ALICEBLUE_REDIRECT_URI", "Redirect URI"]] },
    { title: "Zerodha", keys: [["ZERODHA_API_KEY", "API key"], ["ZERODHA_API_SECRET", "API secret"], ["ZERODHA_CALLBACK_URL", "Callback URL"]] },
    { title: "Delta Exchange", keys: [["DELTA_API_KEY", "API key"], ["DELTA_API_SECRET", "API secret"]] },
    { title: "AI providers", keys: [["GEMINI_API_KEY", "Gemini API key"], ["OPENAI_API_KEY", "OpenAI API key"], ["ANTHROPIC_API_KEY", "Claude / Anthropic API key"]] },
    { title: "Telegram", keys: [["TELEGRAM_BOT_TOKEN", "Bot token"], ["TELEGRAM_CHAT_ID", "Chat ID"]] }
  ] as { title: string; keys: string[][] }[];

  const [values, setValues] = useState<Record<string, string>>({});
  const [configured, setConfigured] = useState<Record<string, { configured: boolean; source: string }>>({});
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  async function load() {
    setLoading(true);
    setError("");
    try {
      const response = await fetch("/api/config/brokers", { credentials: "include", cache: "no-store" });
      const data = await response.json().catch(() => ({
      success: false,
      error: `Server returned a non-JSON response (HTTP ${response.status}). Check the backend route, authentication, and proxy.`,
    }));
      if (!response.ok || !data?.success) throw new Error(data.error || "Unable to load configuration.");
      setConfigured(data.keys || {});
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unable to load configuration.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { void Promise.resolve().then(load); }, []);

  async function save() {
    if (busy) return;
    const changes = Object.fromEntries(Object.entries(values).filter(([, value]) => value.trim()));
    if (!Object.keys(changes).length) {
      setError("Enter at least one value. Empty fields preserve existing settings.");
      return;
    }
    // Save directly; only a successful verified backend write shows success.

    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/config/brokers", {
        method: "PUT",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ values: changes })
      });
      const data = await response.json().catch(() => ({
      success: false,
      error: `Server returned a non-JSON response (HTTP ${response.status}). Check the backend route, authentication, and proxy.`,
    }));
      if (!response.ok || !data?.success) throw new Error(data.error || "Save failed.");
      setValues({});
      await load();
      // AJ_INTEGRATION_CONFIG_SAVE_NOTICE_V1
      const savedFiles = Array.isArray(data.savedFiles) ? data.savedFiles : [];
      setNotice(
        "Saved in " +
        (savedFiles.length ? savedFiles.join(" and ") : "server configuration") +
        ". A previous file was backed up when present. .env unchanged; no backend restart required."
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "Save failed.");
    } finally {
      setBusy(false);
    }
  }

  const inputStyle: CSSProperties = {
    width: "100%", boxSizing: "border-box", padding: "11px 12px",
    borderRadius: 9, border: `1px solid ${border}`,
    background: light ? "#fff" : "rgba(15,23,42,.45)",
    color: light ? "#0f172a" : "#e2e8f0", font: "inherit", fontSize: 13
  };

  return (
    <div style={{ display: "grid", gap: 18 }}>
      <section style={{ ...panel, padding: 18 }}>
        <h2 style={{ margin: "0 0 8px", fontSize: 18 }}>Broker & API configuration</h2>
        <p style={{ color: muted, fontSize: 13, lineHeight: 1.6, margin: "0 0 12px" }}>
          Credentials are saved server-side. This form does not edit the live .env, initiate broker logins, or enable order execution.
          Existing environment values are detected without revealing their contents.
        </p>
        <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
          <span style={{ color: muted, fontSize: 12 }}>{loading ? "Loading key status…" : "Key status loaded"}</span>
          <button type="button" style={button} onClick={() => void load()} disabled={loading}>Refresh status</button>
        </div>
      </section>

      {groups.map(group => (
        <section key={group.title} style={{ ...panel, padding: 18 }}>
          <h2 style={{ margin: "0 0 16px", fontSize: 17 }}>{group.title}</h2>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 280px), 1fr))", gap: 14 }}>
            {group.keys.map(([key, label]) => (
              <label key={key} style={{ display: "grid", gap: 7, fontSize: 12, fontWeight: 700, color: muted }}>
                {label}
                <input
                  style={inputStyle}
                  type="password"
                  autoComplete="new-password"
                  spellCheck={false}
                  placeholder={configured[key]?.configured ? "Configured — leave blank to keep" : "Enter value"}
                  value={values[key] || ""}
                  onChange={event => setValues(previous => ({ ...previous, [key]: event.target.value }))}
                />
                <span style={{ fontSize: 10, fontWeight: 600 }}>
                  {configured[key]?.configured
                    ? `Already configured (${configured[key].source}); value hidden`
                    : "Not configured"}
                </span>
              </label>
            ))}
          </div>
        </section>
      ))}

      {error && <div role="alert" style={{ ...panel, borderColor: "#ef4444", color: light ? "#b91c1c" : "#fca5a5" }}>{error}</div>}
      <section style={{ ...panel, padding: 18, display: "flex", justifyContent: "flex-end", gap: 10, flexWrap: "wrap" }}>
        <button type="button" style={button} onClick={() => setValues({})} disabled={busy}>Clear form</button>
        <button type="button" style={{ ...button, opacity: busy ? .65 : 1 }} onClick={() => void save()} disabled={busy || loading}>
          {busy ? "Saving…" : "Save configuration"}
        </button>
      </section>
      {/* AJ_AI_STRATEGY_SETTINGS_MOUNT_V1 */}
      <AiStrategySettingsPanel light={light} panel={panel} border={border} muted={muted} button={button} />
    </div>
  );
}

export default function AlgoUtilityPages({ page }: { page: string }) {
  const { theme, toggleTheme } = useTheme();
  const [search, setSearch] = useState("");
  const [, setNotice] = useState("");
  const [selectedSymbol, setSelectedSymbol] = useState("");

  const light = theme === "light";
  const muted = light ? "#64748b" : "#91a3bd";
  const border = light ? "#d7e0ea" : "rgba(148,163,184,.15)";
  const accent = "#60a5fa";

  const root: CSSProperties = {
    minHeight: "100vh",
    boxSizing: "border-box",
    padding: "26px",
    color: light ? "#202938" : "#e5edf8",
    background: light
      ? "#f3f6fa"
      : "radial-gradient(circle at 12% 0%, rgba(37,99,235,.18), transparent 28%), radial-gradient(circle at 90% 12%, rgba(124,58,237,.14), transparent 25%), #050816",
    fontFamily: 'Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
  };

  const panel: CSSProperties = {
    minWidth: 0,
    border: `1px solid ${border}`,
    borderRadius: 16,
    padding: 20,
    background: light ? "#ffffff" : "linear-gradient(145deg, rgba(15,23,42,.84), rgba(7,13,28,.88))",
    boxShadow: light ? "0 3px 12px rgba(30,41,59,.045)" : "0 20px 50px rgba(0,0,0,.14)",
  };

  const button: CSSProperties = {
    border: `1px solid ${light ? "#cbd5e1" : "rgba(148,163,184,.24)"}`,
    borderRadius: 9,
    padding: "10px 13px",
    background: light ? "#ffffff" : "rgba(15,23,42,.55)",
    color: "inherit",
    cursor: "pointer",
    fontWeight: 700,
    fontSize: 13,
  };

  const field: CSSProperties = {
    width: "100%",
    maxWidth: 440,
    boxSizing: "border-box",
    padding: "11px 13px",
    border: `1px solid ${border}`,
    borderRadius: 9,
    background: light ? "#ffffff" : "rgba(15,23,42,.65)",
    color: "inherit",
    outlineColor: accent,
  };

  const pageTitles: Record<UtilityPage, { title: string; subtitle: string }> = {
    brokers: {
      title: "⇆ Brokers",
      subtitle: "Broker connections and adapter configuration workspace.",
    },
    watchlist: {
      title: "☆ Watch List",
      subtitle: "Your saved symbol watchlists and existing Telegram alert integration.",
    },
    indicators: {
      title: "⌁ Indicators",
      subtitle: "Search indicators referenced by the existing AJIndicator and chart architecture.",
    },
  };

  const utilityPage: UtilityPage =
    page === "watchlist" || page === "indicators" ? page : "brokers";

  const filteredIndicators = useMemo(() => {
    const query = search.trim().toLowerCase();
    return indicatorItems.filter((item) =>
      `${item.name} ${item.category} ${item.source} ${item.description}`.toLowerCase().includes(query)
    );
  }, [search]);

  function goHome() {
    const feed = new URLSearchParams(window.location.search).get("feed") || "fyers";
    window.location.assign(`${window.location.origin}${window.location.pathname}?feed=${encodeURIComponent(feed)}`);
  }

  function openCharts() {
    const feed = new URLSearchParams(window.location.search).get("feed") || "fyers";
    window.open(`${window.location.pathname}?terminal=1&feed=${encodeURIComponent(feed)}`, "_blank", "noopener,noreferrer");
  }

  return (
    <main style={root}>
      <header style={{
        display: "flex",
        justifyContent: "space-between",
        alignItems: "flex-start",
        gap: 18,
        flexWrap: "wrap",
        marginBottom: 22,
      }}>
        <div>
          <div style={{ color: accent, fontSize: 11, fontWeight: 850, letterSpacing: ".14em" }}>
            AJ INSTITUTIONAL · WORKSPACE
          </div>
          <h1 style={{ margin: "9px 0 6px", fontSize: "clamp(28px, 3vw, 38px)", letterSpacing: "-.035em" }}>
            {pageTitles[utilityPage].title}
          </h1>
          <p style={{ margin: 0, maxWidth: 780, color: muted, lineHeight: 1.65 }}>
            {pageTitles[utilityPage].subtitle}
          </p>
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <button type="button" style={button} onClick={toggleTheme}>
            {light ? "◐ Dark mode" : "☀ Light mode"}
          </button>
          <button
            type="button"
            style={{
              ...button,
              background: light ? "#dbeafe" : "rgba(37,99,235,.17)",
              borderColor: light ? "#2563eb" : "rgba(59,130,246,.6)",
              color: light ? "#1d4ed8" : "#bfdbfe",
            }}
            onClick={goHome}
          >
            ← AlgoHome
          </button>
        </div>
      </header>

      {utilityPage !== "brokers" && (
        <div style={{
                padding: "13px 15px",
                marginBottom: 20,
                borderRadius: 11,
                border: `1px solid ${light ? "#bfdbfe" : "rgba(96,165,250,.25)"}`,
                background: light ? "#eff6ff" : "rgba(30,58,138,.18)",
                color: light ? "#1e40af" : "#bfdbfe",
                fontSize: 13,
                lineHeight: 1.65,
              }}>
                <strong>AJ Institutional prototype:</strong>{" "}
                the page uses the shared master theme. Broker account data and indicator calculations are not fabricated. Existing watchlist storage and alert components are reused.
              </div>
      )}

      {utilityPage === "brokers" && (
        <BrokerConfigurationPanel
          light={light}
          panel={panel}
          border={border}
          muted={muted}
          button={button}
          setNotice={setNotice}
        />
      )}
      {utilityPage === "watchlist" && (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 360px), 1fr))", gap: 16, alignItems: "start" }}>
          <section style={panel}>
            <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 12, flexWrap: "wrap", marginBottom: 12 }}>
              <div>
                <h2 style={{ margin: "0 0 6px", fontSize: 20 }}>Saved Watch Lists</h2>
                <p style={{ margin: 0, color: muted, fontSize: 12 }}>Existing WatchlistPanel / WatchlistStore</p>
              </div>
              <span style={{ color: muted, border: `1px solid ${border}`, borderRadius: 99, padding: "5px 8px", fontSize: 10 }}>EXISTING STORE</span>
            </div>
            <WatchlistPanel
              onSelectSymbol={(item) => {
                const value = item as unknown as Record<string, unknown>;
                setSelectedSymbol(String(value.tradingSymbol ?? value.symbol ?? value.displayName ?? value.name ?? "Selected watchlist item"));
              }}
            />
            {selectedSymbol && (
              <div role="status" style={{ marginTop: 14, color: muted, fontSize: 12, lineHeight: 1.6 }}>
                Selected item: <strong>{selectedSymbol}</strong>. Use the existing Charts workspace to work with an instrument.
              </div>
            )}
            <button type="button" style={{ ...button, marginTop: 16 }} onClick={openCharts}>
              Open existing Charts workspace ↗
            </button>
          </section>

          <section style={panel}>
            <h2 style={{ margin: "0 0 6px", fontSize: 20 }}>Telegram Alerts</h2>
            <p style={{ margin: "0 0 16px", color: muted, fontSize: 12, lineHeight: 1.6 }}>
              Existing AlertsPanel and TelegramNotifier integration. The existing component retains its own alert controls and test behaviour.
            </p>
            <AlertsPanel />
          </section>
        </div>
      )}

      {utilityPage === "indicators" && (
        <section style={panel}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", gap: 14, flexWrap: "wrap", marginBottom: 18 }}>
            <div>
              <h2 style={{ margin: "0 0 6px", fontSize: 21 }}>Indicator Catalogue</h2>
              <p style={{ color: muted, margin: 0, fontSize: 13, lineHeight: 1.65 }}>
                Search by indicator name, category or source reference.
              </p>
            </div>
            <input
              aria-label="Search indicators"
              style={field}
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search indicators…"
            />
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 270px), 1fr))", gap: 14 }}>
            {filteredIndicators.map((item) => (
              <article key={item.name} style={{ ...panel, padding: 16 }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 10 }}>
                  <div style={{ width: 42, height: 42, display: "grid", placeItems: "center", borderRadius: 11, background: light ? "#dbeafe" : "rgba(37,99,235,.18)", color: light ? "#1d4ed8" : "#bfdbfe", fontSize: 17 }}>
                    ⌁
                  </div>
                  <span style={{ border: `1px solid ${border}`, borderRadius: 99, padding: "5px 8px", color: muted, fontSize: 10 }}>
                    {item.category}
                  </span>
                </div>
                <h3 style={{ margin: "14px 0 7px", fontSize: 16 }}>{item.name}</h3>
                <p style={{ color: muted, margin: "0 0 12px", fontSize: 13, lineHeight: 1.65 }}>{item.description}</p>
                <div style={{ borderTop: `1px solid ${border}`, paddingTop: 10, fontSize: 11, color: muted }}>
                  Source: {item.source}
                </div>
              </article>
            ))}
          </div>

          {filteredIndicators.length === 0 && (
            <div style={{ padding: 30, textAlign: "center", color: muted }}>No indicators match this search.</div>
          )}

          <p style={{ margin: "18px 0 0", fontSize: 11, color: muted, lineHeight: 1.7 }}>
            Catalogue entries are based on existing AJIndicator, IndicatorManager and ChartEngine references. Registry and per-indicator availability verification can be added as a follow-up.
          </p>
        </section>
      )}

      <footer style={{ color: muted, fontSize: 11, marginTop: 22, lineHeight: 1.7 }}>
        AJ Institutional · Shared theme · No new market-data or candle engine is introduced.
      </footer>
    </main>
  );
}
