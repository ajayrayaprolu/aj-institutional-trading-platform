//=======================================
// File :server/uiauth/brokerRegistry.js
//=======================================
export const BROKER_REGISTRY = Object.freeze([
  { id: "fyers", name: "FYERS" },
  { id: "indstocks", name: "INDSTOCKS" },
  { id: "aliceblue", name: "AliceBlue" },
  { id: "zerodha", name: "Zerodha" },
  { id: "dhan", name: "DHAN" },
]);

export const VALID_BROKERS = new Set(
  BROKER_REGISTRY.map(({ id }) => id)
);

export function normalizeBrokerId(value) {
  const id = String(value ?? "").trim().toLowerCase();
  return VALID_BROKERS.has(id) ? id : null;
}