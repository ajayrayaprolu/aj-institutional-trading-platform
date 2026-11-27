// File : src/components/OpenAlgoChartTest.tsx
import { useEffect, useMemo, useRef } from "react";
import { createChart } from "openalgo-charts";
import type { Bar, SeriesApi } from "openalgo-charts";
import type { Candle } from "../types/Candle";

type OpenAlgoChartTestProps = {
  candles: Candle[];
  symbol?: string;
  height?: number;
};

function toUtcSeconds(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) {
    const seconds = value > 1_000_000_000_000 ? Math.floor(value / 1000) : Math.floor(value);
    return seconds > 0 ? seconds : null;
  }
  if (typeof value === "string" && value.trim()) {
    const trimmed = value.trim();
    const numeric = Number(trimmed);
    if (Number.isFinite(numeric)) return toUtcSeconds(numeric);
    const parsed = Date.parse(trimmed);
    if (Number.isFinite(parsed)) return Math.floor(parsed / 1000);
  }
  return null;
}

function normalizeCandles(input: Candle[]): Bar[] {
  const byTime = new Map<number, Bar>();
  for (const candle of input ?? []) {
    const time = toUtcSeconds(candle?.time);
    const open = Number(candle?.open);
    const high = Number(candle?.high);
    const low = Number(candle?.low);
    const close = Number(candle?.close);
    const volume = candle?.volume;
    if (
      time === null ||
      ![open, high, low, close].every(Number.isFinite) ||
      high < low ||
      high < Math.max(open, close) ||
      low > Math.min(open, close)
    ) continue;
    byTime.set(time, {
      time, open, high, low, close,
      ...(volume !== undefined && Number.isFinite(Number(volume)) ? { volume: Number(volume) } : {}),
    });
  }
  return [...byTime.values()].sort((a, b) => a.time - b.time);
}

export default function OpenAlgoChartTest({
  candles,
  symbol = "OpenAlgo test",
  height = 460,
}: OpenAlgoChartTestProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<ReturnType<typeof createChart> | null>(null);
  const seriesRef = useRef<SeriesApi | null>(null);
  const bars = useMemo(() => normalizeCandles(candles), [candles]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const chart = createChart(container, {
      crosshairMode: "normal",
      crosshairSnapToBar: true,
      timeScale: { rightOffset: 8 },
      navigation: { panEnabled: true, zoomEnabled: true, mousePan: "both", defaultVisibleBars: 0 },
      zoomAnchor: "cursor",
    });

    chart.setBranding(false);
    chart.setWatermarkOptions(false);

    const series = chart.addSeries("candlestick", {
      style: {
        upColor: "#26a69a",
        downColor: "#ef5350",
        borderUpColor: "#26a69a",
        borderDownColor: "#ef5350",
        wickUpColor: "#26a69a",
        wickDownColor: "#ef5350",
      },
    });

    chartRef.current = chart;
    seriesRef.current = series;

    return () => {
      seriesRef.current = null;
      chartRef.current = null;
      chart.destroy();
    };
  }, []);

  useEffect(() => {
    const series = seriesRef.current;
    const chart = chartRef.current;
    if (!series || !chart) return;
    series.setData(bars);
    if (bars.length > 0) chart.fitContent();
  }, [bars]);

  return (
    <section style={{ width: "100%", minWidth: 0 }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap", marginBottom: 8 }}>
        <strong>{symbol} — OpenAlgo isolated test</strong>
        <span style={{ fontSize: 12, opacity: 0.75 }}>{bars.length.toLocaleString()} valid bars</span>
      </div>
      <div
        ref={containerRef}
        aria-label={`${symbol} OpenAlgo candlestick chart`}
        style={{ width: "100%", height, minWidth: 0, position: "relative" }}
      />
      {bars.length === 0 && (
        <p style={{ fontSize: 12, opacity: 0.75, marginTop: 8 }}>
          No valid candle data supplied.
        </p>
      )}
    </section>
  );
}
