// src/utils/activeChartBroker.ts
// AJ_HEADER_FOLLOWS_CHART_V1: tiny shared store for "which broker does the selected chart tile use?".
// Published by the Live Charts toolbar, read by the master header so the broker icon highlight follows the chart.
const EVENT_NAME = "aj:active-chart-broker";
let current = "";

export function setActiveChartBroker(broker: string): void {
  const next = String(broker || "").trim().toLowerCase();
  if (next === current) return;
  current = next;
  window.dispatchEvent(new CustomEvent(EVENT_NAME, { detail: { broker: next } }));
}

export function getActiveChartBroker(): string {
  return current;
}

export function subscribeActiveChartBroker(listener: (broker: string) => void): () => void {
  const handler = (event: Event) => listener(String((event as CustomEvent<{ broker?: string }>).detail?.broker ?? ""));
  window.addEventListener(EVENT_NAME, handler);
  return () => window.removeEventListener(EVENT_NAME, handler);
}
