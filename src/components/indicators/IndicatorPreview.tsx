import type { SandboxCandle, SandboxPlot } from "./sandbox";

export default function IndicatorPreview({ candles, plot, separate }: { candles: SandboxCandle[]; plot: SandboxPlot; separate: boolean }) {
  const width = 800;
  const height = 240;
  const x = (time: number) => ((time - candles[0].time) / (candles[candles.length - 1].time - candles[0].time)) * (width - 8) + 4;
  const values = [
    ...(separate ? [] : candles.flatMap(c => [c.high, c.low])),
    ...plot.series.flatMap(s => s.data.flatMap(p => (typeof p.value === "number" ? [p.value] : []))),
  ];
  const min = values.length ? Math.min(...values) : 0;
  const max = values.length ? Math.max(...values) : 1;
  const y = (value: number) => height - 14 - ((value - min) / (max - min || 1)) * (height - 28);
  const barAt = new Map(candles.map(c => [c.time, c]));

  return (
    <figure style={{ margin: 0 }}>
      <svg viewBox={`0 0 ${width} ${height}`} style={{ width: "100%", display: "block" }} role="img" aria-label="Indicator preview on sample data">
        {!separate && <polyline fill="none" stroke="currentColor" opacity={0.4} points={candles.map(c => `${x(c.time)},${y(c.close)}`).join(" ")} />}
        {plot.series.map(s => {
          if (s.kind === "line") return <polyline key={s.id} fill="none" stroke={s.color} strokeWidth={1.5} points={s.data.map(p => `${x(p.time)},${y(p.value ?? 0)}`).join(" ")} />;
          if (s.kind === "histogram") return <g key={s.id}>{s.data.map((p, i) => <line key={i} x1={x(p.time)} x2={x(p.time)} y1={height - 14} y2={y(p.value ?? 0)} stroke={p.color ?? s.color} strokeWidth={2} />)}</g>;
          return (
            <g key={s.id}>
              {s.data.map((p, i) => {
                const bar = barAt.get(p.time);
                const at = bar && !separate ? y(p.position === "belowBar" ? bar.low : bar.high) : height / 2;
                return <circle key={i} cx={x(p.time)} cy={at + (p.position === "belowBar" ? 8 : -8)} r={3.5} fill={p.color}><title>{p.text}</title></circle>;
              })}
            </g>
          );
        })}
      </svg>
      <figcaption style={{ fontSize: 11, opacity: 0.7 }}>
        Sample data, not market prices. {plot.series.map(s => `${s.id}: ${s.data.length}`).join(", ")}
        {plot.notice ? `. ${plot.notice}` : ""}
      </figcaption>
    </figure>
  );
}
