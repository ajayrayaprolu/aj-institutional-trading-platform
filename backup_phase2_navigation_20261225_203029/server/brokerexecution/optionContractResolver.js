// File : server/brokerexecution/optionContractResolver.js
const BROKERS = new Set(["fyers", "indstocks", "aliceblue", "zerodha", "dhan"]);
const OPTION_TYPES = new Set(["CE", "PE"]);
const EXCHANGES = new Set(["NFO", "BFO"]);

function fail(code, message, httpStatus = 422) {
  return Object.assign(new Error(message), { code, httpStatus });
}

function dateKey(value) {
  const text = String(value ?? "").trim().toUpperCase();
  if (!text) return "";
  let match = text.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (match) return `${match[1]}-${match[2].padStart(2, "0")}-${match[3].padStart(2, "0")}`;
  match = text.match(/^(\d{1,2})[\s-]*(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)[\s-]*(\d{2}|\d{4})?$/);
  if (match) {
    const months = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
    const year = match[3] ? (match[3].length === 2 ? `20${match[3]}` : match[3]) : "";
    return year ? `${year}-${String(months.indexOf(match[2]) + 1).padStart(2, "0")}-${match[1].padStart(2, "0")}` : "";
  }
  match = text.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (match) {
    // Indian broker option masters use MM/DD/YYYY for slash-formatted expiry.
    const month = Number(match[1]), day = Number(match[2]);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) return `${match[3]}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  }
  const parsed = Date.parse(text);
  return Number.isFinite(parsed) ? new Date(parsed).toISOString().slice(0, 10) : "";
}

function contractFields(broker, row) {
  if (broker === "fyers") return {
    underlying: row.underlying,
    // FYERS ticker prefixes say NSE/BSE even though option orders are
    // submitted on the corresponding derivatives segment.
    exchange: String(row.segment ?? "").toUpperCase() === "BSE_FO" ? "BFO" : "NFO",
    expiry: row.expiry,
    strike: row.strike, optionType: row.optionType,
    symbol: row.symbolTicker, brokerSymbol: row.symbolTicker,
    instrumentId: row.fyToken || row.scripCode || row.symbolTicker, quoteSymbol: row.symbolTicker,
    lotSize: row.lotSize, tickSize: row.tickSize,
  };
  if (broker === "indstocks") return {
    underlying: row.underlying || row.name, exchange: row.exchange,
    expiry: row.expiryDate || row.expiryCode, strike: row.strike,
    optionType: row.optionType, symbol: row.tradingSymbol || row.customSymbol,
    brokerSymbol: `${String(row.exchange || "").toUpperCase()}_${row.securityId || ""}`,
    instrumentId: row.securityId, quoteSymbol: `${String(row.exchange || "").toUpperCase()}_${row.securityId || ""}`,
    lotSize: row.lotSize, tickSize: row.tickSize,
  }; else if (broker === "dhan") return {
    underlying: row.underlying || row.name, exchange: row.exchange,
    expiry: row.expiryDate || row.expiryCode, strike: row.strike,
    optionType: row.optionType, symbol: row.tradingSymbol || row.customSymbol,
    brokerSymbol: `${String(row.exchange || "").toUpperCase()}_${row.securityId || ""}`,
    instrumentId: row.securityId, quoteSymbol: `${String(row.exchange || "").toUpperCase()}_${row.securityId || ""}`,
    lotSize: row.lotSize, tickSize: row.tickSize,
  };
  if (broker === "aliceblue") return {
    underlying: row.underlying || row.symbol, exchange: row.exchange,
    expiry: row.expiry, strike: row.strike, optionType: row.optionType,
    symbol: row.tradingSymbol || row.symbol, brokerSymbol: row.tradingSymbol || row.symbol,
    instrumentId: row.token, quoteSymbol: row.token,
    lotSize: row.lotSize, tickSize: row.tickSize,
  };
  return {
    underlying: row.name, exchange: row.exchange, expiry: row.expiry,
    strike: row.strike, optionType: row.instrument_type,
    symbol: row.tradingsymbol, brokerSymbol: row.tradingsymbol,
    instrumentId: row.instrument_token, quoteSymbol: row.tradingsymbol,
    lotSize: row.lot_size, tickSize: row.tick_size,
  };
}

async function searchMaster(broker, identity) {
  if (broker === "fyers") {
    const master = await import("../fyers/symbolMaster.js");
    const rows = master.searchFyersOptions({ ...identity, limit: identity.limit || 500 });
    return rows.filter((row) =>
      (String(row.segment ?? "").toUpperCase() === "BSE_FO" ? "BFO" : "NFO") === identity.exchange
    );
  }
  if (broker === "indstocks") {
    const master = await import("../indstocks/symbolMaster.js");
    return master.searchIndstocksOptions({ ...identity, limit: identity.limit || 500 });
  } else if (broker === "dhan") {
    const master = await import("../dhan/symbolMaster.js");
    return master.searchDhanOptions({ ...identity, limit: identity.limit || 500 });
  }
  if (broker === "aliceblue") {
    const master = await import("../aliceblue/symbolMaster.js");
    return master.searchAliceBlueOptions({ ...identity, limit: identity.limit || 500 }).map((row) => ({
      ...row,
      underlying: typeof master.extractUnderlying === "function" ? master.extractUnderlying(row) : row.underlying,
    }));
  }
  const master = await import("../zerodha/instruments/instruments.js");
  return master.getAllInstruments().filter((row) =>
    String(row.name || "").trim().toUpperCase() === identity.underlying &&
    String(row.instrument_type || "").toUpperCase() === identity.optionType &&
    String(row.exchange || "").toUpperCase() === identity.exchange &&
    (Number.isFinite(Number(identity.strike)) ? Number(row.strike) === Number(identity.strike) : true) &&
    (identity.expiry ? dateKey(row.expiry) === dateKey(identity.expiry) : true));
}

export function normalizeOptionContract(broker, row) {
  const name = String(broker ?? "").trim().toLowerCase();
  const c = contractFields(name, row || {});
  const underlying = String(c.underlying ?? "").trim().toUpperCase();
  const exchange = String(c.exchange ?? "").trim().toUpperCase();
  const expiry = String(c.expiry ?? "").trim();
  const optionType = String(c.optionType ?? "").trim().toUpperCase();
  const strike = Number(c.strike), lotSize = Number(c.lotSize), tickSize = Number(c.tickSize);
  const instrumentId = String(c.instrumentId ?? "").trim();
  const symbol = String(c.symbol ?? "").trim();
  if (!BROKERS.has(name) || !underlying || !EXCHANGES.has(exchange) || !expiry ||
      !OPTION_TYPES.has(optionType) || !Number.isFinite(strike) || strike <= 0 ||
      !Number.isInteger(lotSize) || lotSize <= 0 || !Number.isFinite(tickSize) || tickSize <= 0 ||
      !instrumentId || !symbol || !String(c.brokerSymbol ?? "").trim() || !String(c.quoteSymbol ?? "").trim()) {
    throw fail("OPTION_CONTRACT_INVALID", `The ${name} instrument master returned a contract without complete exchange, ID, expiry, strike, lot-size or tick-size data.`);
  }
  return { broker: name, underlying, exchange, expiry, expiryDate: dateKey(expiry), strike, optionType,
    symbol, brokerSymbol: String(c.brokerSymbol).trim(), instrumentId, quoteSymbol: String(c.quoteSymbol).trim(), lotSize, tickSize };
}

export async function resolveOptionContract({ broker, underlying, expiry, strike, optionType, exchange }) {
  const name = String(broker ?? "").trim().toLowerCase();
  const id = { underlying: String(underlying ?? "").trim().toUpperCase(), expiry: String(expiry ?? "").trim(),
    strike: Number(strike), optionType: String(optionType ?? "").trim().toUpperCase(), exchange: String(exchange ?? "").trim().toUpperCase() };
  if (!BROKERS.has(name)) throw fail("BROKER_NOT_SUPPORTED", "Select a supported broker for option contract lookup.", 400);
  if (!id.underlying || !id.expiry || !Number.isFinite(id.strike) || id.strike <= 0 ||
      !OPTION_TYPES.has(id.optionType) || !EXCHANGES.has(id.exchange)) {
    throw fail("OPTION_IDENTITY_REQUIRED", "Select an exact CE/PE contract with underlying, NFO/BFO exchange, expiry and strike.");
  }
  const rows = await searchMaster(name, id);
  if (!Array.isArray(rows)) throw fail("OPTION_MASTER_UNAVAILABLE", `The ${name} option instrument master is unavailable.`, 503);
  // Filter by the requested identity before normalization. A broker master
  // can contain unrelated rows with optional/missing metadata; those rows
  // must not prevent a complete exact contract from resolving.
  const exact = rows
    .filter((row) => {
      const rowExchange = name === "fyers"
        ? String(row.segment ?? "").toUpperCase() === "BSE_FO" ? "BFO" : "NFO"
        : String(row.exchange ?? "").trim().toUpperCase();
      return String(row.underlying ?? row.name ?? "").trim().toUpperCase() === id.underlying &&
        rowExchange === id.exchange && String(row.optionType ?? row.instrument_type ?? "").trim().toUpperCase() === id.optionType &&
        Number(row.strike) === id.strike && dateKey(row.expiry) === dateKey(id.expiry);
    })
    .map((row) => normalizeOptionContract(name, row));
  const ids = new Map(exact.map((row) => [row.instrumentId, row]));
  if (ids.size !== 1) throw fail(ids.size ? "OPTION_CONTRACT_AMBIGUOUS" : "OPTION_CONTRACT_NOT_FOUND",
    ids.size ? "The selected option identity matched multiple contracts in this broker's instrument master." : "The exact selected CE/PE contract was not found in this broker's instrument master.");
  const contract = [...ids.values()][0];
  if (contract.expiryDate < new Date().toISOString().slice(0, 10)) throw fail("OPTION_EXPIRED", "The selected option contract has expired.");
  return contract;
}

export async function resolvePreferredOptionContract({ broker, underlying, expiryPreference = "nearest", strike, optionType, exchange }) {
  const name = String(broker ?? "").trim().toLowerCase();
  const strikeValue = Number(strike);
  if (!Number.isFinite(strikeValue) || strikeValue <= 0) {
    throw fail("OPTION_STRIKE_REQUIRED", "Enter an exact positive option strike.", 400);
  }

  const preferredExpiry = String(expiryPreference ?? "nearest").trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(preferredExpiry)) {
    return resolveOptionContract({ broker: name, underlying, expiry: preferredExpiry, strike: strikeValue, optionType, exchange });
  }

  const rows = await searchMaster(name, {
    underlying: String(underlying ?? "").trim().toUpperCase(),
    exchange: String(exchange ?? "").trim().toUpperCase(),
    optionType: String(optionType ?? "").trim().toUpperCase(),
    limit: 500,
  });
  if (!Array.isArray(rows)) throw fail("OPTION_MASTER_UNAVAILABLE", `The ${name} option instrument master is unavailable.`, 503);

  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit",
  }).format(new Date());
  const expiries = [...new Set(rows.map((row) => {
    try { return normalizeOptionContract(name, row).expiryDate; } catch { return ""; }
  }).filter((value) => value && value >= today))].sort();
  if (!expiries.length) throw fail("OPTION_EXPIRY_NOT_FOUND", `No unexpired ${name} option expiry is available for ${underlying}.`);

  let selectedExpiry = expiries[0];
  if (preferredExpiry.toLowerCase() === "monthly") {
    const firstMonth = expiries[0].slice(0, 7);
    selectedExpiry = expiries.filter((value) => value.slice(0, 7) === firstMonth).at(-1) || selectedExpiry;
  }

  return resolveOptionContract({
    broker: name,
    underlying,
    expiry: selectedExpiry,
    strike: strikeValue,
    optionType,
    exchange,
  });
}
