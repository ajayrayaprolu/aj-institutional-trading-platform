// File : src/pages/OpenAlgoChartTestPage.tsx
import { useMemo } from "react";
import OpenAlgoChartTest from "../components/OpenAlgoChartTest";
import type { Candle } from "../types/Candle";

const PREVIEW_BASE_TIME = Math.floor(Date.now() / 1000);

export default function OpenAlgoChartTestPage() {
  const candles = useMemo<Candle[]>(() => {
    const bars: Candle[] = [];
    const now = PREVIEW_BASE_TIME;
    const interval = 60;
    let previous = 24500;
    for (let i = 0; i < 180; i++) {
      const time = now - (179 - i) * interval;
      const drift = Math.sin(i / 8) * 9 + Math.cos(i / 17) * 5 + ((i % 9) - 4) * 1.1;
      const open = previous;
      const close = Math.max(1, open + drift);
      const high = Math.max(open, close) + 2 + (i % 4) * 0.7;
      const low = Math.min(open, close) - 2 - (i % 3) * 0.6;
      bars.push({ time, open, high, low, close, volume: 1000 + ((i * 173) % 5200) });
      previous = close;
    }
    return bars;
  }, []);

  return (
    <main style={{ minHeight: "100vh", padding: 24, background: "#0b1020", color: "#e2e8f0", boxSizing: "border-box" }}>
      <div style={{ maxWidth: 1400, margin: "0 auto" }}>
        <header style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 16, flexWrap: "wrap", marginBottom: 20 }}>
          <div>
            <h1 style={{ margin: "0 0 6px", fontSize: 22 }}>OpenAlgo Chart Evaluation</h1>
            <p style={{ margin: 0, opacity: 0.75, fontSize: 13 }}>Isolated test · synthetic candles · production chart unchanged</p>
          </div>
          <a href="/" style={{ color: "#93c5fd" }}>Return to AJ Institutional</a>
        </header>
        <section style={{ border: "1px solid #334155", borderRadius: 12, background: "#111827", padding: 16 }}>
          <OpenAlgoChartTest candles={candles} symbol="DEMO INDEX · 1m" height={520} />
        </section>
        <p style={{ fontSize: 12, opacity: 0.7, marginTop: 14 }}>
          Test zoom and pan with the mouse or trackpad, move the crosshair, resize the browser, and confirm that no logo or watermark appears. These are synthetic prices, not live market data.
        </p>
      </div>
    </main>
  );
}
