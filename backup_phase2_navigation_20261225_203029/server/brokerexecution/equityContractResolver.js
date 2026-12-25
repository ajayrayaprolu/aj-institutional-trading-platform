// File : server/brokerexecution/equityContractResolver.js
const BROKERS = new Set(["fyers", "indstocks", "aliceblue", "zerodha", "dhan"]);
const EXCHANGES = new Set(["NSE", "BSE"]);

function fail(code, message, httpStatus = 422) {
  return Object.assign(new Error(message), { code, httpStatus });
}

function tokenOf(input) {
  return String(input?.instrumentId ?? input?.tokenIdentifier ?? input?.securityId ?? input?.security_id ?? input?.fyToken ?? input?.token ?? input?.instrument_token ?? "").trim();
}

export function normalizeEquityContract(broker, row, requestedExchange) {
  const name = String(broker ?? "").trim().toLowerCase();
  const exchange = String(row?.exchange ?? requestedExchange ?? "").trim().toUpperCase();
  let symbol = "", brokerSymbol = "", instrumentId = "", quoteSymbol = "", tickSize = Number(row?.tickSize ?? row?.tick_size);
  if (name === "fyers") {
    symbol = String(row?.symbol ?? row?.symbolTicker ?? "").trim().toUpperCase();
    brokerSymbol = String(row?.symbolTicker ?? row?.symbol_ticker ?? "").trim().toUpperCase();
    instrumentId = tokenOf(row);
    quoteSymbol = brokerSymbol;
  } else if (name === "indstocks") {
    symbol = String(row?.tradingSymbol ?? row?.trading_symbol ?? row?.symbolName ?? "").trim().toUpperCase();
    const securityId = tokenOf(row);
    brokerSymbol = securityId ? `${exchange}_${securityId}` : "";
    instrumentId = securityId;
    quoteSymbol = brokerSymbol;
  } else if (name === "dhan") {
    symbol = String(row?.tradingSymbol ?? row?.trading_symbol ?? row?.symbolName ?? "").trim().toUpperCase();
    const securityId = tokenOf(row);
    brokerSymbol = securityId ? `${exchange}_${securityId}` : "";
    instrumentId = securityId;
    quoteSymbol = brokerSymbol;
  } else if (name === "aliceblue") {
    symbol = String(row?.tradingSymbol ?? row?.trading_symbol ?? row?.symbol ?? "").trim().toUpperCase();
    instrumentId = tokenOf(row);
    brokerSymbol = symbol;
    quoteSymbol = instrumentId;
  } else if (name === "zerodha") {
    symbol = String(row?.tradingsymbol ?? row?.tradingSymbol ?? "").trim().toUpperCase();
    brokerSymbol = symbol;
    instrumentId = tokenOf(row);
    quoteSymbol = symbol;
  }
  if (!BROKERS.has(name) || !EXCHANGES.has(exchange) || !symbol || !brokerSymbol || !quoteSymbol ||
      !Number.isFinite(tickSize) || tickSize <= 0 ||
      (name !== "fyers" && !instrumentId) || (name === "aliceblue" && !/^\d+$/.test(instrumentId))) {
    throw fail("EQUITY_CONTRACT_INVALID", `The ${name} equity master did not provide a complete broker-native contract identity.`);
  }
  if (row?.optionType || ["CE", "PE"].includes(String(row?.instrument_type ?? "").toUpperCase())) {
    throw fail("EQUITY_CONTRACT_INVALID", "An option contract cannot be used in the equity proposal workflow.");
  }
  return { broker: name, symbol, exchange, brokerSymbol, instrumentId, quoteSymbol,
    tickSize: Number.isFinite(tickSize) && tickSize > 0 ? tickSize : null };
}

async function findBrokerMasterContract(broker, instrument, selectedSymbol, exchange) {
  const id = tokenOf(instrument);
  if (broker === "fyers") {
    const master = await import("../fyers/equityMaster.js");
    const ticker = String(instrument?.symbolTicker ?? instrument?.symbol_ticker ?? (String(selectedSymbol).includes(":") ? selectedSymbol : "")).trim().toUpperCase();
    const searchKey = String(instrument?.symbol ?? instrument?.tradingSymbol ?? selectedSymbol).replace(/^(?:NSE|BSE):/i, "").replace(/-EQ$/i, "");
    const matches = master.searchFyersEquities(searchKey, 100)
      .filter((row) => String(row.symbolTicker ?? "").trim().toUpperCase() === ticker && String(ticker.split(":")[0]) === exchange);
    return matches.length === 1 ? matches[0] : null;
  }
  if (broker === "indstocks") {
    const master = await import("../indstocks/symbolMaster.js");
    if (id) {
      const row = master.getIndstocksContractBySymbol(`${exchange}_${id}`, exchange);
      return row && String(row.securityId) === id ? row : null;
    }
    return master.getIndstocksContractBySymbol(instrument?.tradingSymbol ?? selectedSymbol, exchange);
  } else if (broker === "dhan") {
    const master = await import("../dhan/symbolMaster.js");
    if (id) {
      const row = master.getDhanContractBySymbol(`${exchange}_${id}`, exchange);
      return row && String(row.securityId) === id ? row : null;
    }
    return master.getDhanContractBySymbol(instrument?.tradingSymbol ?? selectedSymbol, exchange);
  }
  if (broker === "aliceblue") {
    const master = await import("../aliceblue/symbolMaster.js");
    if (id) return master.getAliceBlueContractByToken(exchange, id);
    return master.getAliceBlueContractBySymbol(instrument?.tradingSymbol ?? selectedSymbol, exchange);
  }
  const master = await import("../zerodha/instruments/instruments.js");
  const tradingSymbol = String(instrument?.tradingSymbol ?? instrument?.tradingsymbol ?? selectedSymbol).trim().toUpperCase();
  const row = master.getInstrument(exchange, tradingSymbol);
  if (!row || (id && String(row.instrument_token) !== id) || !["EQ", "INDEX"].includes(String(row.instrument_type ?? "").toUpperCase())) return null;
  return row;
}

export async function resolveEquityContract({ broker, instrument, selectedSymbol, exchange }) {
  const name = String(broker ?? "").trim().toLowerCase();
  const ex = String(exchange ?? instrument?.exchange ?? "").trim().toUpperCase();
  if (!BROKERS.has(name) || !EXCHANGES.has(ex)) throw fail("EQUITY_IDENTITY_REQUIRED", "Select an NSE or BSE equity instrument from the selected broker's instrument search.");
  if (!instrument || typeof instrument !== "object") throw fail("EQUITY_IDENTITY_REQUIRED", "Select an instrument from the selected broker's search results before generating an equity proposal.");
  const row = await findBrokerMasterContract(name, instrument, selectedSymbol, ex);
  if (!row) throw fail("EQUITY_CONTRACT_NOT_FOUND", `The selected symbol was not found in the ${name} equity master for ${ex}. Refresh symbol search and select it again.`);
  const contract = normalizeEquityContract(name, row, ex);
  if (contract.exchange !== ex) throw fail("EQUITY_CONTRACT_MISMATCH", "The selected instrument exchange does not match the broker master.");
  const suppliedId = tokenOf(instrument);
  if (suppliedId && contract.instrumentId && suppliedId !== contract.instrumentId) throw fail("EQUITY_CONTRACT_MISMATCH", "The selected instrument ID does not match the selected broker's equity master.");
  return contract;
}

export async function resolveEquityMarketDataSymbol(provider, symbol, exchange) {
  const name = String(provider ?? "").trim().toLowerCase();
  const ex = String(exchange ?? "").trim().toUpperCase();
  const wanted = String(symbol ?? "").trim().toUpperCase();
  if (!BROKERS.has(name) || !EXCHANGES.has(ex) || !wanted) throw fail("MARKET_DATA_SYMBOL_REQUIRED", "A supported market-data provider and canonical equity symbol are required.", 400);
  if (name === "fyers") {
    const master = await import("../fyers/equityMaster.js");
    const rows = master.searchFyersEquities(wanted, 100).filter((row) => String(row.symbol ?? "").toUpperCase() === wanted && String(row.symbolTicker ?? "").split(":")[0].toUpperCase() === ex);
    if (rows.length !== 1) throw fail("MARKET_DATA_SYMBOL_NOT_FOUND", `The equity is not uniquely available in the FYERS market-data master for ${ex}.`);
    return rows[0].symbolTicker;
  }
  if (name === "indstocks") {
    const master = await import("../indstocks/symbolMaster.js");
    const row = master.getIndstocksContractBySymbol(wanted, ex);
    if (!row?.securityId || String(row.exchange).toUpperCase() !== ex) throw fail("MARKET_DATA_SYMBOL_NOT_FOUND", `The equity is not available in the INDstocks market-data master for ${ex}.`);
    return `${ex}_${row.securityId}`;
  } else if (name === "dhan") {
    const master = await import("../dhan/symbolMaster.js");
    const row = master.getDhanContractBySymbol(wanted, ex);
    if (!row?.securityId || String(row.exchange).toUpperCase() !== ex) throw fail("MARKET_DATA_SYMBOL_NOT_FOUND", `The equity is not available in the Dhan market-data master for ${ex}.`);
    return `${ex}_${row.securityId}`;
  }
  if (name === "aliceblue") {
    const master = await import("../aliceblue/symbolMaster.js");
    const row = master.getAliceBlueContractBySymbol(wanted, ex);
    if (!row?.token || String(row.exchange).toUpperCase() !== ex) throw fail("MARKET_DATA_SYMBOL_NOT_FOUND", `The equity is not available in the AliceBlue market-data master for ${ex}.`);
    return `${ex}|${row.token}`;
  }
  const master = await import("../zerodha/instruments/instruments.js");
  const row = master.getInstrument(ex, wanted);
  if (!row || !["EQ", "INDEX"].includes(String(row.instrument_type ?? "").toUpperCase())) throw fail("MARKET_DATA_SYMBOL_NOT_FOUND", `The equity is not available in the Zerodha market-data master for ${ex}.`);
  return row.tradingsymbol;
}
