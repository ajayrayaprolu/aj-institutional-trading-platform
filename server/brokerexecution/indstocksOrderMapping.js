// File : server/brokerexecution/indstocksOrderMapping.js
const EXCHANGE_MAP = {
  EQUITY: { NSE: "NSE", BSE: "BSE" },
  DERIVATIVE: { NFO: "NSE", BFO: "BSE" },
  COMMODITY: { MCX: "MCX" },
};

export function providerExchange(exchange, segment) {
  const ex = String(exchange ?? "").trim().toUpperCase();
  const kind = String(segment ?? "").trim().toUpperCase();
  const resolved = EXCHANGE_MAP[kind]?.[ex];
  if (!resolved) {
    throw Object.assign(new Error("INDstocks exchange and segment do not form a supported provider order identity."), {
      broker: "indstocks", resource: "orders", code: "INDSTOCKS_EXCHANGE_UNSUPPORTED", httpStatus: 400,
    });
  }
  return resolved;
}

export function canonicalExchange(exchange, segment) {
  const ex = String(exchange ?? "").trim().toUpperCase();
  const kind = String(segment ?? "").trim().toUpperCase();
  if (kind === "DERIVATIVE") return ({ NSE: "NFO", NFO: "NFO", BSE: "BFO", BFO: "BFO" })[ex] ?? "UNKNOWN";
  if (kind === "COMMODITY") return ex === "MCX" || !ex ? "MCX" : "UNKNOWN";
  if (kind === "EQUITY") return ex === "NSE" || ex === "BSE" ? ex : "UNKNOWN";
  return ["NFO", "BFO", "MCX"].includes(ex) ? ex : "UNKNOWN";
}
