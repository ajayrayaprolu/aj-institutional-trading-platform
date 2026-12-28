// Runs a compiled indicator in a worker inside an opaque-origin iframe with a
// CSP that blocks all network access. It cannot reach cookies, storage or the DOM.
export type SandboxParams = Record<string, number | string | boolean>;
export interface SandboxPoint { time: number; value?: number; position?: string; color?: string; text?: string }
export interface SandboxSeries { kind: "line" | "histogram" | "markers"; id: string; color?: string; data: SandboxPoint[] }
export interface SandboxPlot { series: SandboxSeries[]; notice?: string }
export interface SandboxCandle { time: number; open: number; high: number; low: number; close: number; volume?: number }

const WORKER = `onmessage = e => {
  const { js, candles, params } = e.data;
  try {
    const exports = {};
    new Function("exports", js)(exports);
    const out = exports.plot(candles, params);
    if (!out || !Array.isArray(out.series)) throw new Error("plot() must return { series: [] }");
    for (const s of out.series) {
      if (!["line", "histogram", "markers"].includes(s.kind) || !Array.isArray(s.data)) throw new Error("Unknown series: " + s.kind);
      if (s.data.length > candles.length * 2) throw new Error("Series " + s.id + " returned too many points");
      for (const p of s.data) {
        if (!Number.isFinite(p.time) || (s.kind !== "markers" && !Number.isFinite(p.value))) {
          throw new Error("Series " + s.id + " has a missing or non-numeric time/value. Skip bars that have no value.");
        }
      }
    }
    postMessage({ plot: out });
  } catch (error) { postMessage({ error: String(error && error.message || error) }); }
};`;

const FRAME = `<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' blob:; worker-src blob:"><script>
onmessage = e => {
  const url = URL.createObjectURL(new Blob([${JSON.stringify(WORKER)}], { type: "text/javascript" }));
  const worker = new Worker(url);
  const done = message => { worker.terminate(); URL.revokeObjectURL(url); parent.postMessage(message, "*"); };
  const timer = setTimeout(() => done({ error: "plot() ran longer than 3 seconds" }), 3000);
  worker.onmessage = m => { clearTimeout(timer); done(m.data); };
  worker.onerror = () => { clearTimeout(timer); done({ error: "The indicator could not be started" }); };
  worker.postMessage(e.data);
};
</script>`;

export function runInSandbox(js: string, candles: SandboxCandle[], params: SandboxParams): Promise<SandboxPlot> {
  return new Promise((resolve, reject) => {
    const frame = document.createElement("iframe");
    frame.setAttribute("sandbox", "allow-scripts");
    frame.style.display = "none";
    frame.srcdoc = FRAME;
    const finish = () => { window.clearTimeout(timer); window.removeEventListener("message", onMessage); frame.remove(); };
    const onMessage = (event: MessageEvent) => {
      if (event.source !== frame.contentWindow) return;
      finish();
      if (event.data?.plot) resolve(event.data.plot as SandboxPlot);
      else reject(new Error(String(event.data?.error ?? "Sandbox failed")));
    };
    const timer = window.setTimeout(() => { finish(); reject(new Error("Sandbox did not respond")); }, 6000);
    window.addEventListener("message", onMessage);
    frame.onload = () => frame.contentWindow?.postMessage({ js, candles, params }, "*");
    document.body.appendChild(frame);
  });
}

/** Synthetic candles for testing only. These are not market data. */
export function sampleCandles(count = 200): SandboxCandle[] {
  let close = 1000;
  return Array.from({ length: count }, (_, i) => {
    const open = close;
    close = open + Math.sin(i / 9) * 6 + Math.sin(i * 1.7) * 4;
    return {
      time: 1_700_000_000 + i * 300,
      open,
      close,
      high: Math.max(open, close) + 2 + (i % 3),
      low: Math.min(open, close) - 2 - (i % 4),
      volume: 1000 + ((i * 137) % 900),
    };
  });
}
