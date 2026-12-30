export type StrategyBotBroker = "fyers" | "indstocks" | "aliceblue" | "zerodha" | "dhan";

export type StrategyBotStrikeGuidance = {
  underlying: string;
  spot: number;
  quoteRetrievedAt: string | null;
  expiry: string;
  expiries: string[];
  lastClose?: boolean;
  contracts?: { strike: number; type: string; symbol: string; exchange: string; lotSize?: number; instrumentId?: string; brokerSymbol?: string; tradingSymbol?: string }[];
  strikes: number[];
  calls: { itm: number | null; atm: number; otm: number | null; };
  puts: { itm: number | null; atm: number; otm: number | null; };
};

const canonicalUnderlying = (value: unknown) => {
  const root = String(value ?? "").trim().toUpperCase().replace(/\s+/g, " ");
  if (["NIFTY 50", "NIFTY50"].includes(root)) return "NIFTY";
  if (["NIFTY BANK", "BANK NIFTY", "NIFTYBANK", "NIFTY BANK INDEX"].includes(root)) return "BANKNIFTY";
  if (["BSE SENSEX", "SENSEX 30"].includes(root)) return "SENSEX";
  return root;
};

function expiryIso(value: unknown): string {
  const raw = String(value ?? "").trim().toUpperCase();
  const iso = /^(\d{4}-\d{2}-\d{2})/.exec(raw);
  if (iso) return iso[1];
  let match = raw.match(/^(\d{1,2})\/?(\d{1,2})\/?(\d{4})$/);
  if (match) return `${match[3]}-${match[1].padStart(2, "0")}-${match[2].padStart(2, "0")}`;
  match = raw.match(/^(\d{1,2})\s*-?\s*(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)\s*-?\s*(\d{2}|\d{4})?$/);
  if (!match) return "";
  const months: Record<string, string> = { JAN: "01", FEB: "02", MAR: "03", APR: "04", MAY: "05", JUN: "06", JUL: "07", AUG: "08", SEP: "09", OCT: "10", NOV: "11", DEC: "12" };
  const year = match[3] ? (match[3].length === 2 ? `20${match[3]}` : match[3]) : String(new Date().getFullYear());
  return `${year}-${months[match[2]]}-${match[1].padStart(2, "0")}`;
}

async function getJson(url: string, signal: AbortSignal) {
  const response = await fetch(url, { credentials: "include", cache: "no-store", headers: { Accept: "application/json" }, signal });
  const payload = await response.json().catch(() => null);
  if (!response.ok || payload?.success === false) throw new Error(payload?.error || payload?.message || `Market reference request failed (HTTP ${response.status}).`);
  return payload;
}

function nearestStrike(strikes: number[], spot: number) {
  return strikes.reduce((best, strike) => Math.abs(strike - spot) < Math.abs(best - spot) ? strike : best, strikes[0]);
}

export async function loadStrategyBotStrikeGuidance(
  broker: StrategyBotBroker,
  underlyingInput: string,
  expiryPreference: "weekly" | "monthly" | "nearest" | (string & {}),
  signal: AbortSignal,
  manualSpot = 0,
): Promise<StrategyBotStrikeGuidance> {
  const underlying = canonicalUnderlying(underlyingInput);
  if (!underlying) throw new Error("Enter an underlying to see its option strikes.");

  const [snapshot, expiryPayload] = await Promise.all([
    getJson(`/api/broker-readonly/${broker}/market-snapshot`, signal),
    getJson(`/api/${broker}/options/expiries?underlying=${encodeURIComponent(underlying)}`, signal),
  ]);
  const quoteRows = Array.isArray(snapshot?.quotes) ? snapshot.quotes : [];
  const aliases = underlying === "NIFTY" ? ["NIFTY", "NIFTY 50"]
    : underlying === "BANKNIFTY" ? ["BANKNIFTY", "BANK NIFTY", "NIFTY BANK"]
      : underlying === "SENSEX" ? ["SENSEX", "BSE SENSEX"] : [underlying];
  const quote = quoteRows.find((row: Record<string, unknown>) => aliases.includes(canonicalUnderlying(row?.name)) || aliases.includes(String(row?.name ?? "").trim().toUpperCase()));
  let spot = quote?.available === true ? Number(quote.ltp) : manualSpot;
  let lastClose = false;
  if (!(spot > 0)) {
    // Fallback when there is no live quote: close of the newest stored candle.
    const symbol = encodeURIComponent(underlying);
    const url = String(broker) === "zerodha" ? `/api/zerodha/history/${symbol}?timeframe=5m` : `/api/${broker}/history?symbol=${symbol}&timeframe=5m`;
    const history = await getJson(url, signal).catch(() => null);
    const rows = [history, history?.candles, history?.data?.candles, history?.data].find(Array.isArray) ?? [];
    const last = rows[rows.length - 1];
    spot = Number(last?.close ?? last?.c ?? last?.[4]);
    lastClose = spot > 0;
  }
  if (!Number.isFinite(spot) || spot <= 0) {
    throw new Error(`A verified ${underlying} spot quote is unavailable from ${broker.toUpperCase()}.`);
  }

  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  const expiries = [...new Set<string>((Array.isArray(expiryPayload?.expiries) ? expiryPayload.expiries : [])
    .map(expiryIso).filter((value: string) => value && value >= today))].sort();
  if (!expiries.length) throw new Error(`No current or upcoming ${broker.toUpperCase()} option expiry is listed for ${underlying}.`);
  let selectedExpiry = expiries[0];
  if (expiryPreference === "monthly") {
    const firstMonth = expiries[0].slice(0, 7);
    selectedExpiry = expiries.filter((value) => value.slice(0, 7) === firstMonth).at(-1) || selectedExpiry;
  } else if (expiryPreference === "weekly") {
    selectedExpiry = expiries.find((value) => value === expiries[0]) || expiries[0];
  }

  if (expiries.includes(expiryPreference)) selectedExpiry = expiryPreference;
  const providerExpiry = broker === "indstocks"
    ? `${Number(selectedExpiry.slice(8, 10))}${["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"][Number(selectedExpiry.slice(5, 7)) - 1]}`
    : selectedExpiry;
  const paramsFor = (type: "CE" | "PE") => {
    const params = new URLSearchParams({ underlying, expiry: providerExpiry, type, limit: "200", spot: String(spot) });
    return `/api/${broker}/options/search?${params.toString()}`;
  };
  const [callPayload, putPayload] = await Promise.all([
    getJson(paramsFor("CE"), signal), getJson(paramsFor("PE"), signal),
  ]);
  const listed = [...(Array.isArray(callPayload?.results) ? callPayload.results : []), ...(Array.isArray(putPayload?.results) ? putPayload.results : [])];
  const strikes = [...new Set<number>(listed.filter((row: Record<string, unknown>) => canonicalUnderlying(row?.underlying) === underlying && expiryIso(row?.expiry) === selectedExpiry)
    .map((row: Record<string, unknown>) => Number(row?.strike)).filter((value: number) => Number.isFinite(value) && value > 0))].sort((a, b) => a - b);
  if (!strikes.length) throw new Error(`The ${broker.toUpperCase()} master did not return listed strikes for ${underlying} ${selectedExpiry}.`);

  const below = strikes.filter((strike) => strike < spot);
  const above = strikes.filter((strike) => strike > spot);
  const atm = nearestStrike(strikes, spot);
  return {
    underlying,
    spot,
    quoteRetrievedAt: String(quote?.retrievedAt || quote?.quoteTimestamp || "") || null,
    expiry: selectedExpiry,
    expiries,
    lastClose,
    contracts: ([[callPayload, "CE"], [putPayload, "PE"]] as const).flatMap(([payload, type]) =>
      (Array.isArray(payload?.results) ? payload.results : [])
        .filter((row: Record<string, unknown>) => canonicalUnderlying(row?.underlying) === underlying)
        .map((row: Record<string, unknown>) => ({ strike: Number(row.strike), type, symbol: String(row.symbol ?? ""), exchange: String(row.exchange ?? "NFO"), lotSize: Number(row.lotSize), instrumentId: String(row.instrumentId ?? row.brokerNativeId ?? row.tokenIdentifier ?? row.token ?? ""), brokerSymbol: String(row.brokerSymbol ?? row.nativeSymbol ?? row.symbol ?? ""), tradingSymbol: String(row.tradingSymbol ?? "") }))),
    strikes,
    calls: { itm: below.at(-1) ?? null, atm, otm: above[0] ?? null },
    puts: { itm: above[0] ?? null, atm, otm: below.at(-1) ?? null },
  };
}
