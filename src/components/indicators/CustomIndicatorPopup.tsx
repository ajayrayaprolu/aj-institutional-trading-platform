import { useEffect, useRef, useState, type CSSProperties } from "react";
import { api, askAiToFix, loadAiSources, type AiSource } from "./aiProviderLatency";
import { runInSandbox, sampleCandles, type SandboxParams, type SandboxPlot } from "./sandbox";
import IndicatorPreview from "./IndicatorPreview";
import { TEMPLATE } from "./template";
import { createPortal } from "react-dom";

interface Param { key: string; label: string; type: "number" | "boolean" | "select"; default: number | string | boolean; min?: number; max?: number; step?: number; options?: string[] }
interface Meta { id: string; name: string; category: string; pane: string; description: string; params: Param[] }
interface Diagnostic { line: number; column: number; message: string }
interface Validation { ok: boolean; diagnostics: Diagnostic[]; meta?: Meta; js?: string }
const CANDLES = sampleCandles();
const line = "1px solid var(--border-primary)";
const box: CSSProperties = { border: line, borderRadius: 10, padding: 16, background: "var(--bg-panel)", color: "var(--text-primary)", minWidth: 0 };
const control: CSSProperties = { border: line, borderRadius: 7, padding: "8px 11px", background: "var(--bg-panel)", color: "var(--text-primary)", font: "inherit", fontSize: 13 };
const row: CSSProperties = { display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" };
const faint: CSSProperties = { fontSize: 12, opacity: 0.7, margin: "4px 0 0" };

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

export default function CustomIndicatorPopup({ indicatorId, onClose, onSaved }: { indicatorId: string; onClose: () => void; onSaved: () => void }) {
  const [code, setCode] = useState(TEMPLATE);
  const [editingId, setEditingId] = useState(indicatorId);
  const [result, setResult] = useState<Validation | null>(null);
  const [params, setParams] = useState<SandboxParams>({});
  const [plot, setPlot] = useState<SandboxPlot | null>(null);
  const [sources, setSources] = useState<AiSource[]>([]);
  const [sourceKey, setSourceKey] = useState("");
  const [proposal, setProposal] = useState<{ code: string; explanation: string } | null>(null);
  const [busy, setBusy] = useState("");
  const [seconds, setSeconds] = useState(0);
  const [status, setStatus] = useState("");

  const dialog = useRef<HTMLDialogElement>(null);

  // A modal <dialog> renders above every page layer, so the top menu cannot cover it.
  useEffect(() => {
    const node = dialog.current;
    if (node && !node.open) node.showModal();
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = overflow; };
  }, []);

  useEffect(() => {
    loadAiSources()
      .then(list => { setSources(list); setSourceKey(list[0]?.key ?? ""); })
      .catch(error => setStatus(message(error)));
    if (indicatorId) {
      api<{ source?: string }>(`/api/custom-indicators/${encodeURIComponent(indicatorId)}`)
        .then(data => setCode(data.source ?? ""))
        .catch(error => setStatus(message(error)));
    }
  }, [indicatorId]);

  useEffect(() => {
    if (!busy) return;
    const started = Date.now();
    const timer = window.setInterval(() => setSeconds(Math.round((Date.now() - started) / 1000)), 1000);
    return () => { window.clearInterval(timer); setSeconds(0); };
  }, [busy]);

  function edit(next: string) {
    setCode(next);
    setResult(null);
    setPlot(null);
  }

  async function run(label: string, work: () => Promise<void>) {
    setBusy(label);
    setStatus("");
    try { await work(); } catch (error) { setStatus(message(error)); }
    setBusy("");
  }

  /** Validate on the server, then execute on sample candles in the sandbox. */
  async function check(values: SandboxParams = params): Promise<Validation> {
    let next = await api<Validation>("/api/custom-indicators/validate", { method: "POST", body: JSON.stringify({ source: code }) });
    setPlot(null);
    if (next.ok && next.meta && next.js) {
      const merged = Object.fromEntries(next.meta.params.map(p => [p.key, values[p.key] ?? p.default]));
      setParams(merged);
      try {
        setPlot(await runInSandbox(next.js, CANDLES, merged));
      } catch (error) {
        next = { ...next, ok: false, diagnostics: [{ line: 0, column: 0, message: `Test run failed: ${message(error)}` }] };
      }
    }
    setResult(next);
    return next;
  }

  const validate = () => run("Checking", async () => { await check(); });

  const build = () => run("Building", async () => {
    const checked = await check();
    if (!checked.ok || !checked.meta) return;
    const overwrite = checked.meta.id === editingId;
    await api("/api/custom-indicators", { method: "POST", body: JSON.stringify({ source: code, overwrite }) });
    onSaved();
    onClose();
  });

  const fix = () => run("Checking", async () => {
    // Local check first: working code needs no slow AI round trip.
    const checked = await check();
    if (checked.ok) { setStatus("No errors found, so there is nothing for AI to fix."); return; }
    const source = sources.find(s => s.key === sourceKey);
    if (!source) throw new Error("Add a Custom AI gateway in Integrations & Settings first.");
    setBusy("Asking AI");
    const reply = await askAiToFix(source, sources, code, checked.diagnostics.map(d => `Line ${d.line}: ${d.message}`));
    setProposal(reply);
    setStatus(`Answered by ${reply.usedLabel}.`);
  });

  const changeParam = (key: string, value: number | string | boolean) => {
    const next = { ...params, [key]: value };
    setParams(next);
    if (result?.js) runInSandbox(result.js, CANDLES, next).then(setPlot).catch(error => setStatus(message(error)));
  };

  async function chooseFile(file: File | undefined) {
    if (!file) return;
    if (!file.name.toLowerCase().endsWith(".ts")) { setStatus("Choose a .ts file."); return; }
    if (file.size > 60_000) { setStatus("The file is larger than 60 KB."); return; }
    edit(await file.text());
    setStatus(`Loaded ${file.name}.`);
  }

  return createPortal(
    <dialog
      ref={dialog}
      aria-label="Bring your indicator"
      onCancel={event => { event.preventDefault(); onClose(); }}
      style={{ padding: 0, border: line, borderRadius: 12, width: "min(1500px, 96vw)", maxWidth: "96vw", height: "94dvh", maxHeight: "94dvh", background: "var(--bg-panel)", color: "var(--text-primary)", overflow: "hidden" }}
    >
      <div style={{ display: "flex", flexDirection: "column", height: "100%" }}>
        <header style={{ ...row, justifyContent: "space-between", flexWrap: "nowrap", padding: "10px 16px", borderBottom: line, flexShrink: 0 }}>
          <div>
            <h2 style={{ margin: 0, fontSize: 18 }}>{editingId ? `Editing ${editingId}` : "Add your own indicator"}</h2>
            <p style={faint}>Paste your code or choose a .ts file. It must export meta and plot. Only you can see what you build.</p>
          </div>
          <button type="button" style={{ ...control, fontWeight: 700, flexShrink: 0, cursor: "pointer" }} onClick={onClose}>✕ Close</button>
        </header>

        <div style={{ flex: 1, minHeight: 0, overflowY: "auto", overscrollBehavior: "contain", padding: 16, display: "flex", flexWrap: "wrap", alignItems: "flex-start", gap: 16 }}>
          <div style={{ flex: "1 1 460px", minWidth: 0 }}>
            <input type="file" accept=".ts" aria-label="Choose .ts file" style={{ fontSize: 13 }} onChange={event => { void chooseFile(event.target.files?.[0]); event.target.value = ""; }} />
        <textarea
          aria-label="Indicator TypeScript code"
          spellCheck={false}
          value={code}
          onChange={event => edit(event.target.value)}
          style={{ ...control, width: "100%", boxSizing: "border-box", height: "52vh", minHeight: 180, margin: "8px 0 0", fontFamily: "ui-monospace, Consolas, monospace", whiteSpace: "pre", resize: "vertical" }}
        />
          </div>
          <div style={{ flex: "1 1 380px", minWidth: 0 }}>
            {!result && !proposal && <p style={faint}>The preview and any errors appear here.</p>}
        {result && !result.ok && (
          <ul style={{ color: "#ef4444", fontSize: 13, fontFamily: "ui-monospace, Consolas, monospace" }}>
            {result.diagnostics.map((d, i) => <li key={i}>{d.line ? `Line ${d.line}, col ${d.column}: ` : ""}{d.message}</li>)}
          </ul>
        )}

        {proposal && (
          <div style={{ ...box, marginTop: 12 }}>
            <p style={{ margin: "0 0 8px", fontSize: 13, whiteSpace: "pre-wrap" }}>{proposal.explanation || "Suggested file:"}</p>
            <pre style={{ maxHeight: 260, overflow: "auto", fontSize: 12 }}>{proposal.code}</pre>
            <div style={row}>
              <button type="button" style={control} onClick={() => { edit(proposal.code); setProposal(null); }}>Use this code</button>
              <button type="button" style={control} onClick={() => setProposal(null)}>Discard</button>
            </div>
          </div>
        )}

        {result?.ok && result.meta && plot && (
          <div style={{ marginTop: 12 }}>
            <div style={{ ...row, marginBottom: 8 }}>
              {result.meta.params.map(p => (
                <label key={p.key} style={{ ...row, fontSize: 12 }}>
                  {p.label}
                  {p.type === "boolean" ? (
                    <input type="checkbox" checked={Boolean(params[p.key])} onChange={e => changeParam(p.key, e.target.checked)} />
                  ) : p.type === "select" ? (
                    <select style={control} value={String(params[p.key])} onChange={e => changeParam(p.key, e.target.value)}>
                      {p.options?.map(o => <option key={o}>{o}</option>)}
                    </select>
                  ) : (
                    <input type="number" style={{ ...control, width: 90 }} min={p.min} max={p.max} step={p.step ?? 1} value={Number(params[p.key])} onChange={e => changeParam(p.key, Number(e.target.value))} />
                  )}
                </label>
              ))}
            </div>
            <IndicatorPreview candles={CANDLES} plot={plot} separate={result.meta.pane === "separate"} />
          </div>
        )}
          </div>
        </div>

        <footer style={{ padding: "10px 16px", borderTop: line, flexShrink: 0 }}>
        <div style={row}>
          <button type="button" style={control} disabled={!!busy} onClick={validate}>Validate and preview</button>
          <button type="button" style={{ ...control, fontWeight: 700 }} disabled={!!busy} onClick={build}>Build and save</button>
          <button type="button" style={control} disabled={!!busy} onClick={() => { edit(TEMPLATE); setEditingId(""); setParams({}); }}>Start from sample</button>
          <select aria-label="AI provider" style={control} value={sourceKey} onChange={event => setSourceKey(event.target.value)}>
            {!sources.length && <option value="">No AI provider configured</option>}
            {sources.map(s => <option key={s.key} value={s.key}>{s.label}</option>)}
          </select>
          <button type="button" style={control} disabled={!!busy || !sources.length} onClick={fix} title="Sends this code to the selected AI provider">Fix with AI</button>
          <span role="status" style={{ fontSize: 13 }}>{busy ? `${busy}… ${seconds}s` : status}</span>
        </div>

        </footer>
      </div>
    </dialog>,
    document.body,
  );
}
