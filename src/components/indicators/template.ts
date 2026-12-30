//===============================================
// File : src\components\indicators\template.ts
//==============================================
export const TEMPLATE = `export const meta: IndicatorMeta = {
  id: "MY_SMA",
  name: "My SMA",
  category: "Custom",
  pane: "overlay",
  description: "Simple moving average of the close.",
  params: [{ key: "length", label: "Length", type: "number", default: 20, min: 2, max: 500 }],
};

export function plot(candles: readonly Candle[], params: IndicatorParams): IndicatorPlot {
  const length = Math.max(2, Math.floor(Number(params.length)));
  const data: LinePoint[] = [];
  let sum = 0;
  candles.forEach((candle, i) => {
    sum += candle.close;
    if (i >= length) sum -= candles[i - length].close;
    if (i >= length - 1) data.push({ time: candle.time, value: sum / length });
  });
  return { series: [{ kind: "line", id: "sma", data, color: "#38bdf8", lineWidth: 2 }] };
}
`;
