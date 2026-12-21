//============================
// src/utils/modeBrokerKey.ts
//============================
const SUPPORTED_BROKERS = [
  "fyers",
  "indstocks",
  "aliceblue",
  "zerodha",
  "dhan",
];

export function modeBrokerKey(value: unknown): string {
  const normalized = String(value ?? "")
    .toLowerCase()
    .replace(/[^a-z]/g, "");

  return SUPPORTED_BROKERS.includes(normalized)
    ? normalized
    : "";
}