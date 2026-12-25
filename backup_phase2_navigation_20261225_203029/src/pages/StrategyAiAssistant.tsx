//=================================================================
// File : src/pages/StrategyAiAssistant.tsx
//=================================================================

import { useEffect, useState, type CSSProperties, type FormEvent } from "react";
import { puterChat, PUTER_AI_MODELS } from "../services/puterAI";

type Provider = string;

type CustomConnection = {
  id: string;
  name: string;
  enabled: boolean;
  defaultModel?: string;
  models?: Array<{ id: string; name: string; enabled?: boolean }>;
  protocol?: string;
  credentialConfigured?: boolean;
};

function isCustomConnection(value: unknown): value is CustomConnection {
  if (value === null || typeof value !== "object") return false;

  const item = value as Record<string, unknown>;

  return (
    typeof item.id === "string" &&
    typeof item.name === "string" &&
    item.enabled === true
  );
}

type Draft = {
  name: string; description: string; underlying: string; timeframe: string;
  market: string; direction: "long" | "short" | "both";
  indicators: Array<{ name: string; parameters: Record<string, number | string> }>;
  entryConditions: Array<{ indicator: string; operator: string; value: string | number; rationale?: string }>;
  exitConditions: Array<{ condition: string; rationale?: string }>;
  risk: { stopLossPercent: number; targetPercent: number; riskPerTradePercent: number; leverage: number };
  positionSizing: string; assumptions: string[]; validationWarnings: string[];
};

type ChatMessage = { role: "user" | "assistant"; content: string };

type Mode = "chat" | "strategy";

const STRATEGY_INSTRUCTIONS = `You are the AJ Institutional strategy-specification agent. Convert the user's natural-language trading idea into a reviewable strategy specification. Do not claim live data was checked. Do not place orders, call brokers, deploy, or backtest. Return ONLY valid JSON matching this schema: {"name":string,"description":string,"underlying":string,"timeframe":string,"market":string,"direction":"long"|"short"|"both","indicators":[{"name":string,"parameters":object}],"entryConditions":[{"indicator":string,"operator":string,"value":string|number,"rationale":string}],"exitConditions":[{"condition":string,"rationale":string}],"risk":{"stopLossPercent":number,"targetPercent":number,"riskPerTradePercent":number,"leverage":number},"positionSizing":string,"assumptions":string[],"validationWarnings":string[]}. Include practical defaults when omitted and list them in assumptions. Never invent instrument metadata, live prices, or performance statistics. Unsupported conditions must be described and flagged. This is a draft requiring human review.`;
const CHAT_INSTRUCTIONS = `You are the conversational AI assistant inside AJ Institutional, an algorithmic trading research and strategy-building application. Answer the user's question naturally and helpfully; support general questions, explanations, follow-up discussion, coding and trading-strategy brainstorming. Do not force every request into a strategy. If the user asks for a strategy, discuss or clarify it conversationally and suggest that they use Build Strategy to create an editable JSON draft. Do not claim access to live market data unless supplied, and never claim that you backtested, deployed, placed orders, or accessed a broker. This response is informational, not financial advice.`;

function parseDraft(raw: string): Draft {
  const cleaned = raw.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  const parsed = JSON.parse(cleaned) as Draft;
  if (!parsed || typeof parsed !== "object" || typeof parsed.name !== "string" || typeof parsed.description !== "string" || typeof parsed.underlying !== "string" || typeof parsed.timeframe !== "string" || !Array.isArray(parsed.indicators) || !Array.isArray(parsed.entryConditions) || !Array.isArray(parsed.exitConditions) || !parsed.risk || !Array.isArray(parsed.assumptions) || !Array.isArray(parsed.validationWarnings) || typeof parsed.positionSizing !== "string") throw new Error("The AI response did not match the required strategy schema. Regenerate or edit the prompt.");
  for (const key of ["stopLossPercent", "targetPercent", "riskPerTradePercent", "leverage"] as const) {
    const n = Number(parsed.risk[key]);
    if (!Number.isFinite(n) || n <= 0 || n > 1000) throw new Error(`Invalid risk setting: ${key}. Please regenerate and review.`);
  }
  return parsed;
}

export default function StrategyAiAssistant({ onClose, onApply }: { onClose: () => void; onApply: (draft: Draft) => void }) {
  const [mode, setMode] = useState<Mode>("chat");
  const [provider, setProvider] = useState<Provider>("auto");
  const [puterModel, setPuterModel] = useState<string>("gpt-6-luna");
  const [chatInput, setChatInput] = useState("");
  const [messages, setMessages] = useState<ChatMessage[]>([{ role: "assistant", content: "Hi! Ask me anything, or tell me what trading strategy you want to build. I can explain indicators, help refine entry and exit rules, answer general questions, or help you prepare a strategy specification for the visual builder." }]);
  const [prompt, setPrompt] = useState("Build a BTCUSDT strategy using SuperTrend on 15-minute candles. Enter long when SuperTrend turns bullish, exit on the opposite signal, use 10% stop loss and 30% target, and 1x leverage.");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [raw, setRaw] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [customConnections, setCustomConnections] = useState<CustomConnection[]>([]);
  const [defaultSource, setDefaultSource] = useState("");
  const [providerSources, setProviderSources] = useState<
    Partial<Record<"openai" | "anthropic" | "gemini", { sourceId: string; model: string }>>
  >({});

  useEffect(() => {
    let active = true;

    fetch("/api/ai-providers", {
      credentials: "include",
      cache: "no-store",
      headers: { Accept: "application/json" },
    })
      .then(async (response) => {
        const data: unknown = await response.json().catch(() => ({}));

        if (!response.ok) {
          const errorMessage =
            data !== null &&
            typeof data === "object" &&
            typeof (data as Record<string, unknown>).error === "string"
              ? String((data as Record<string, unknown>).error)
              : "Unable to load AI providers.";

          throw new Error(errorMessage);
        }

        return data;
      })
      .then((data: unknown) => {
        if (!active) return;

        const dataRecord =
          data !== null && typeof data === "object"
            ? (data as Record<string, unknown>)
            : {};

        const connections = Array.isArray(dataRecord.connections)
          ? dataRecord.connections
          : [];

        setCustomConnections(connections.filter(isCustomConnection));

        setDefaultSource(
          typeof dataRecord.defaultSource === "string"
            ? dataRecord.defaultSource
            : ""
        );

        const mappings = dataRecord.providerSources;
        setProviderSources(
          mappings !== null &&
          typeof mappings === "object" &&
          !Array.isArray(mappings)
            ? mappings as Partial<Record<
                "openai" | "anthropic" | "gemini",
                { sourceId: string; model: string }
              >>
            : {}
        );
      })
      .catch((error: unknown) => {
        if (active) {
          setStatus(
            error instanceof Error
              ? error.message
              : "Unable to load custom AI providers."
          );
        }
      });

    return () => {
      active = false;
    };
  }, []);
  async function requestOneProvider(candidate: Exclude<Provider, "auto">, promptText: string): Promise<string> {
    const customConnection = customConnections.find(connection => connection.id === candidate);

    if (customConnection) {
      const model = customConnection.defaultModel
        || customConnection.models?.find(item => item.enabled !== false)?.id
        || "";

      if (!model) {
        throw new Error(`No model is configured for ${customConnection.name}. Set a default model or discover models in Integrations & Settings.`);
      }

      const response = await fetch("/api/ai-providers/request", {
        method: "POST",
        credentials: "include",
        cache: "no-store",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({
          sourceId: customConnection.id,
          model,
          messages: [{ role: "user", content: promptText }],
        }),
      });

      const data = await response.json().catch(() => null);
      if (!response.ok || typeof data?.text !== "string") {
        throw new Error(
          typeof data?.error === "string"
            ? data.error
            : typeof data?.message === "string"
              ? data.message
              : `Custom provider request failed (HTTP ${response.status}).`
        );
      }

      return data.text;
    }


    if (
      candidate === "openai" ||
      candidate === "anthropic" ||
      candidate === "gemini"
    ) {
      const mappedSource = providerSources[candidate];

      if (mappedSource) {
        const response = await fetch("/api/ai-providers/request", {
          method: "POST",
          credentials: "include",
          cache: "no-store",
          headers: {
            "Content-Type": "application/json",
            Accept: "application/json",
          },
          body: JSON.stringify({
            sourceId: mappedSource.sourceId,
            model: mappedSource.model,
            messages: [{ role: "user", content: promptText }],
          }),
        });

        const data = await response.json().catch(() => null);

        if (!response.ok || typeof data?.text !== "string") {
          throw new Error(
            typeof data?.error === "string"
              ? data.error
              : `Mapped ${candidate} gateway request failed (HTTP ${response.status}).`
          );
        }

        return data.text;
      }
    }
    // A normal chatgpt.com / claude.ai website session is not an API authorization
    // grant. Keep these entries visible but fail safely until a provider-approved
    // OAuth/backend integration is configured; never scrape cookies or browser sessions.
    if (candidate === "chatgpt-account") throw new Error("ChatGPT account requests are not available through the website session in this build.");
    if (candidate === "claude-account") throw new Error("Claude account requests are not available through the website session in this build.");
    if (candidate === "puter") return await puterChat(promptText, puterModel);
    const response = await fetch("/api/market-analysis/strategy-draft", {
      method: "POST", credentials: "include", cache: "no-store",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ provider: candidate, prompt: promptText }),
    });
    const data = await response.json().catch(() => null);
    if (!response.ok || !data?.success || typeof data.text !== "string") {
      const detail = typeof data?.error === "string" ? data.error : `Provider request failed (HTTP ${response.status}).`;
      const error = new Error(detail) as Error & { status?: number };
      error.status = response.status;
      throw error;
    }
    return data.text;
  }

  async function requestAI(promptText: string): Promise<string> {
    const preferredCustom = customConnections.some(connection => connection.id === defaultSource)
      ? [defaultSource]
      : [];

    const candidates: Exclude<Provider, "auto">[] = provider === "auto"
      ? [...preferredCustom, "openai", "anthropic", "gemini", "puter"]
      : [provider];
    const failures: string[] = [];
    for (const candidate of candidates) {
      try {
        const result = await requestOneProvider(candidate, promptText);
        if (provider === "auto") {
          const selectedCustom = customConnections.find(connection => connection.id === candidate);
          const selectedName = selectedCustom?.name
            || (candidate === "puter" ? "Puter" : candidate === "anthropic" ? "Claude API" : candidate === "openai" ? "OpenAI API" : candidate === "gemini" ? "Gemini API" : candidate);
          setStatus(`Auto provider selected ${selectedName}${failures.length ? ` after ${failures.length} fallback attempt(s)` : ""}.`);
        }
        return result;
      } catch (error) {
        const message = error instanceof Error ? error.message : "Request failed.";
        failures.push(`${candidate}: ${message}`);
        // An explicitly selected provider is an explicit choice; do not silently switch it.
        if (provider !== "auto") throw error;
      }
    }
    throw new Error(`All configured AI providers failed. ${failures.join(" | ")}`);
  }

  async function sendChat(event?: FormEvent) {
    event?.preventDefault();
    const content = chatInput.trim();
    if (!content || busy) return;
    const next = [...messages, { role: "user" as const, content }];
    setMessages(next); setChatInput(""); setBusy(true); setError(""); setStatus("");
    try {
      const context = next.slice(-12).map(m => `${m.role === "user" ? "USER" : "ASSISTANT"}: ${m.content}`).join("\n\n");
      const answer = await requestAI(`${CHAT_INSTRUCTIONS}\n\nCONVERSATION HISTORY (most recent messages):\n${context}\n\nRespond to the latest user message in natural language. Do not output strategy JSON unless the user explicitly asks for a JSON schema.`);
      setMessages(prev => [...prev, { role: "assistant", content: answer.trim() || "The AI provider returned an empty response. Please try again." }]);
    } catch (e) {
      setMessages(prev => [...prev, { role: "assistant", content: `I couldn't complete that request: ${e instanceof Error ? e.message : "AI request failed."}` }]);
    } finally { setBusy(false); }
  }

  async function generate() {
    if (!prompt.trim()) { setError("Describe the strategy you want to create."); return; }
    setBusy(true); setError(""); setStatus(""); setDraft(null); setRaw("");
    try {
      const text = await requestAI(`${STRATEGY_INSTRUCTIONS}\n\nUSER STRATEGY REQUEST:\n${prompt.trim()}`);
      const parsed = parseDraft(text);
      setDraft(parsed); setRaw(JSON.stringify(parsed, null, 2));
      setStatus("Draft generated. Review the structured specification and warnings before applying it to the builder.");
    } catch (e) { setError(e instanceof Error ? e.message : "Unable to generate a strategy draft."); }
    finally { setBusy(false); }
  }

  function applyDraft() {
    try { const parsed = parseDraft(raw); onApply(parsed); onClose(); }
    catch (e) { setError(e instanceof Error ? e.message : "Please correct the JSON before applying."); }
  }

  const field: CSSProperties = { width: "100%", boxSizing: "border-box", border: "1px solid #263b57", borderRadius: 8, padding: "10px 11px", background: "#071426", color: "#e6f0ff", font: "inherit" };
  const button: CSSProperties = { border: "1px solid #29415f", borderRadius: 8, padding: "9px 12px", background: "#10243c", color: "#e6f0ff", cursor: "pointer", fontWeight: 700 };
  const tab = (selected: boolean): CSSProperties => ({ ...button, background: selected ? "#123d70" : "#0a192b", borderColor: selected ? "#0878f9" : "#29415f", color: selected ? "#fff" : "#a9bdd5" });
  const label: CSSProperties = { display: "block", color: "#b7c7dc", fontSize: 12, marginBottom: 5 };

  return <div role="dialog" aria-modal="true" aria-labelledby="aj-ai-title" style={{ position: "fixed", inset: "clamp(100px, 12vh, 150px) 0 10px", zIndex: 10000, background: "rgba(1,7,18,.82)", display: "grid", placeItems: "start center", padding: "8px 16px 10px", overflow: "hidden", boxSizing: "border-box" }}>
    <section style={{ width: "min(1180px, 100%)", height: "100%", maxHeight: "100%", overflow: "hidden", display: "flex", flexDirection: "column", background: "#091526", border: "1px solid #1d75d8", borderRadius: 16, boxShadow: "0 24px 80px rgba(0,0,0,.5)", color: "#e6f0ff", padding: 14, boxSizing: "border-box" }}>
      <header style={{ display: "flex", justifyContent: "space-between", gap: 12, alignItems: "start", marginBottom: 10, flexShrink: 0 }}><div><div style={{ color: "#3da0ff", fontSize: 11, fontWeight: 900, letterSpacing: 1.2 }}>AJ INSTITUTIONAL · CONVERSATIONAL AI</div><h2 id="aj-ai-title" style={{ margin: "5px 0", fontSize: 22 }}>AI Assistant</h2><p style={{ margin: 0, color: "#9fb2cc", lineHeight: 1.4, fontSize: 12 }}>Ask anything, or switch to Build Strategy to create an editable specification.</p></div><button style={button} onClick={onClose}>Close ✕</button></header>
      <div style={{ display: "flex", gap: 8, alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", marginBottom: 10, flexShrink: 0 }}>
        <div style={{ display: "flex", gap: 8 }}><button style={tab(mode === "chat")} onClick={() => { setMode("chat"); setError(""); }}>Chat</button><button style={tab(mode === "strategy")} onClick={() => { setMode("strategy"); setError(""); }}>Build Strategy</button></div>
        <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}><label style={{ ...label, margin: 0 }}>AI provider<select aria-label="AI provider" value={provider} onChange={e => setProvider(e.target.value as Provider)} style={{ ...field, width: "auto", minWidth: 210, marginLeft: 8, padding: "7px 9px" }}><option value="auto">Auto — ChatGPT account → Claude account → OpenAI API → Claude API → Gemini API → Puter</option><option value="chatgpt-account">ChatGPT account · Connected</option><option value="claude-account">Claude account · Connected</option><option value="openai">OpenAI API · configured key</option><option value="anthropic">Claude API · configured key</option><option value="gemini">Gemini API · configured key</option><option value="puter">Puter · browser account</option>{customConnections.map(connection => <option key={connection.id} value={connection.id}>{connection.name} · Custom API</option>)}</select></label>{provider === "puter" && <label style={{ ...label, margin: 0 }}>Model<select value={puterModel} onChange={e => setPuterModel(e.target.value)} style={{ ...field, width: "auto", marginLeft: 8, padding: "7px 9px" }}>{PUTER_AI_MODELS.map(m => <option key={m.value} value={m.value}>{m.label}</option>)}</select></label>}</div>
      </div>
      {mode === "chat" ? <div style={{ minHeight: 0, flex: 1, display: "flex", flexDirection: "column", border: "1px solid #203650", borderRadius: 12, overflow: "hidden" }}>
        <div aria-live="polite" style={{ flex: 1, minHeight: 0, overflowY: "auto", padding: 16, display: "flex", flexDirection: "column", gap: 14 }}>
          {messages.map((m, i) => <div key={`${i}-${m.role}`} style={{ display: "flex", justifyContent: m.role === "user" ? "flex-end" : "flex-start" }}><div style={{ maxWidth: "88%", border: `1px solid ${m.role === "user" ? "#24548a" : "#263b57"}`, background: m.role === "user" ? "#102b4a" : "#0b1b2e", borderRadius: 12, padding: "11px 13px", lineHeight: 1.55, whiteSpace: "pre-wrap", overflowWrap: "anywhere", fontSize: 13 }}><div style={{ color: m.role === "user" ? "#8fc4ff" : "#54b5ff", fontSize: 10, fontWeight: 800, letterSpacing: .6, marginBottom: 5 }}>{m.role === "user" ? "YOU" : "AI ASSISTANT"}</div>{m.content}</div></div>)}
          {busy && <div role="status" style={{ color: "#9fb2cc", fontSize: 12 }}>Thinking…</div>}
        </div>
        <form onSubmit={sendChat} style={{ borderTop: "1px solid #203650", padding: 12, display: "flex", gap: 9, alignItems: "end", flexShrink: 0 }}><textarea aria-label="Message the AI" value={chatInput} onChange={e => setChatInput(e.target.value)} onKeyDown={e => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); void sendChat(); } }} rows={2} placeholder="Ask a question, discuss an indicator, or refine a strategy…" style={{ ...field, resize: "vertical", minHeight: 58, maxHeight: 120, lineHeight: 1.45 }} /><button type="submit" disabled={busy || !chatInput.trim()} style={{ ...button, background: "#0878f9", borderColor: "#0878f9", opacity: busy || !chatInput.trim() ? .5 : 1, minHeight: 42 }}>{busy ? "Working…" : "Send ↑"}</button></form>
        <div style={{ padding: "0 12px 9px", color: "#8197b4", fontSize: 10, flexShrink: 0 }}>{status && <div role="status" style={{ color: "#54e0b3", marginBottom: 4 }}>{status}</div>}General chat and strategy discussion. For editable JSON, select Build Strategy. No backtests, broker actions, or orders are run here.</div>
      </div> : <div style={{ minHeight: 0, flex: 1, overflow: "auto", display: "grid", gridTemplateColumns: "minmax(280px,.9fr) minmax(320px,1.1fr)", gap: 12 }}>
        <div style={{ display: "flex", flexDirection: "column", gap: 9, minWidth: 0 }}><label style={label}>Describe the strategy<textarea value={prompt} onChange={e => setPrompt(e.target.value)} rows={6} style={{ ...field, display: "block", marginTop: 5, resize: "vertical", lineHeight: 1.5 }} /></label><button disabled={busy} onClick={() => void generate()} style={{ ...button, background: busy ? "#29415f" : "#0878f9", borderColor: "#0878f9", opacity: busy ? .7 : 1 }}>{busy ? "Generating structured strategy…" : "✦ Generate strategy draft"}</button><div style={{ border: "1px solid #25405e", borderRadius: 9, padding: "8px 10px", color: "#a9bdd5", fontSize: 11, lineHeight: 1.35 }}><b style={{ color: "#e6f0ff", marginRight: 6 }}>Workflow guardrail:</b>Draft only — no backtest, deployment, broker connection, or order placement.</div>{error && <p role="alert" style={{ color: "#ff8993", fontSize: 12 }}>{error}</p>}</div>
        <div style={{ minWidth: 0, display: "flex", flexDirection: "column" }}><div style={{ fontWeight: 800, marginBottom: 7, fontSize: 12 }}>Generated specification · editable JSON</div><textarea aria-label="Edit generated strategy specification JSON" value={raw} onChange={e => { setRaw(e.target.value); setError(""); }} rows={12} spellCheck={false} style={{ ...field, flex: 1, minHeight: 190, resize: "vertical", fontFamily: "ui-monospace,SFMono-Regular,Consolas,monospace", fontSize: 11, lineHeight: 1.45 }} placeholder="Generated strategy JSON appears here. Review and edit before applying." />{draft && <div style={{ marginTop: 8, border: "1px solid #25405e", borderRadius: 9, padding: 10, fontSize: 12, lineHeight: 1.5 }}><b>{draft.name}</b><div style={{ color: "#a9bdd5" }}>{draft.underlying} · {draft.timeframe} · {draft.direction} · {draft.indicators.length} indicators</div>{draft.validationWarnings?.length > 0 && <div style={{ color: "#fbbf24", marginTop: 6 }}>Warnings: {draft.validationWarnings.join("; ")}</div>}</div>}{status && <p role="status" style={{ color: "#54e0b3", fontSize: 12 }}>{status}</p>}<div style={{ display: "flex", gap: 8, justifyContent: "end", marginTop: 9, flexShrink: 0 }}><button style={button} onClick={() => { setDraft(null); setRaw(""); setStatus(""); setError(""); }}>Clear</button><button disabled={!raw.trim() || busy} onClick={applyDraft} style={{ ...button, background: "#0878f9", borderColor: "#0878f9", opacity: !raw.trim() || busy ? .5 : 1 }}>Apply to visual builder →</button></div></div>
      </div>}
      <footer style={{ borderTop: "1px solid #21344d", marginTop: 8, paddingTop: 7, color: "#8197b4", fontSize: 10, lineHeight: 1.35, flexShrink: 0 }}>Chat defaults to ChatGPT account. Auto tries ChatGPT account, Claude account, then configured API providers and Puter.</footer>
    </section>
  </div>;
}

