// File : src/utils/optionSearch.ts
export type ParsedDerivativeQuery = {
  underlying: string;
  strike?: string;
  strikeMode?: "exact" | "prefix";
  expiryDay?: number;
  expiryMonth?: number;
  expiryYear?: number;
  expiry?: string;
  optionType?: "CE" | "PE";
  hasSpecificContract: boolean;
};

const MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
const MONTH_CODES: Record<string, number> = { "1": 1, "2": 2, "3": 3, "4": 4, "5": 5, "6": 6, "7": 7, "8": 8, "9": 9, O: 10, N: 11, D: 12 };
const ROOT_ALIASES: Array<[string, string]> = [
  ["NIFTY FINANCIAL SERVICES", "FINNIFTY"], ["NIFTYFINSERVICE", "FINNIFTY"],
  ["NIFTY MID SELECT", "MIDCPNIFTY"], ["NIFTYMIDSELECT", "MIDCPNIFTY"],
  ["NIFTY BANK", "BANKNIFTY"], ["BANK NIFTY", "BANKNIFTY"], ["NIFTYBANK", "BANKNIFTY"],
  ["NIFTY 50", "NIFTY"], ["NIFTY50", "NIFTY"], ["BSE SENSEX", "SENSEX"],
  ["BANKNIFTY", "BANKNIFTY"], ["FINNIFTY", "FINNIFTY"], ["MIDCPNIFTY", "MIDCPNIFTY"],
  ["SENSEX", "SENSEX"], ["BANKEX", "BANKEX"], ["NIFTY", "NIFTY"],
];

const compact = (value: unknown) => String(value ?? "").trim().toUpperCase().replace(/[^A-Z0-9]/g, "");

export function canonicalOptionUnderlying(value: unknown): string {
  const key = compact(value);
  if (["NIFTY", "NIFTY50"].includes(key)) return "NIFTY";
  if (["BANKNIFTY", "NIFTYBANK"].includes(key)) return "BANKNIFTY";
  if (["FINNIFTY", "NIFTYFINSERVICE", "NIFTYFINANCIALSERVICES"].includes(key)) return "FINNIFTY";
  if (["MIDCPNIFTY", "NIFTYMIDSELECT"].includes(key)) return "MIDCPNIFTY";
  if (key === "SENSEX") return "SENSEX";
  if (key === "BANKEX") return "BANKEX";
  return String(value ?? "").trim().toUpperCase().replace(/\s+/g, " ");
}

function parseNativeOptionSymbol(value: unknown) {
  const symbol = String(value ?? "").trim().toUpperCase().replace(/^(?:NSE|NFO|BSE|BFO)[:_]/, "").replace(/[^A-Z0-9.]/g, "");
  for (const [alias, root] of ROOT_ALIASES) {
    const prefix = alias.replace(/[^A-Z0-9]/g, "");
    if (!symbol.startsWith(prefix)) continue;
    const suffix = symbol.slice(prefix.length);
    // NSE compact monthly/weekly form, e.g. NIFTY26N1717350CE (YY, month code, DD, strike).
    let match = suffix.match(/^(\d{2})([1-9OND])(\d{2})(\d{3,6}(?:\.\d+)?)(CE|PE)$/);
    if (match) {
      const month = MONTH_CODES[match[2]];
      if (month) return { underlying: root, expiry: `${2000 + Number(match[1])}-${String(month).padStart(2, "0")}-${match[3]}`, strike: match[4], optionType: match[5] };
    }
    // Date/month compact broker form, e.g. NIFTY17NOV2617350CE.
    match = suffix.match(/^(\d{1,2})(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)(\d{2,4})(\d{3,6}(?:\.\d+)?)(CE|PE)$/);
    if (match) {
      let year = Number(match[3]); if (year < 100) year += 2000;
      return { underlying: root, expiry: `${year}-${String(MONTHS.indexOf(match[2]) + 1).padStart(2, "0")}-${String(Number(match[1])).padStart(2, "0")}`, strike: match[4], optionType: match[5] };
    }
    // Date/month symbols without a year are completed from the contract catalogue below.
    match = suffix.match(/^(\d{1,2})(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)(\d{3,6}(?:\.\d+)?)(CE|PE)$/);
    if (match) return { underlying: root, expiry: `${String(Number(match[1])).padStart(2, "0")}${match[2]}`, strike: match[3], optionType: match[4] };
  }
  return null;
}

function normalizeExpiry(value: unknown): string {
  const raw = String(value ?? "").trim().toUpperCase();
  let m = raw.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`;
  m = raw.match(/^(\d{1,2})\s*[- ]?(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)\s*[- ]?(\d{2,4})?$/);
  if (m) {
    const year = m[3] ? (Number(m[3]) < 100 ? 2000 + Number(m[3]) : Number(m[3])) : undefined;
    return `${year ? `${year}-` : ""}${String(MONTHS.indexOf(m[2]) + 1).padStart(2, "0")}-${String(Number(m[1])).padStart(2, "0")}`;
  }
  m = raw.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (m) {
    const a = Number(m[1]), b = Number(m[2]);
    const month = a > 12 ? b : a, day = a > 12 ? a : b;
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) return `${m[3]}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  }
  const parsed = Date.parse(raw);
  return Number.isFinite(parsed) ? new Date(parsed).toISOString().slice(0, 10) : "";
}

export function canonicalizeOptionInstrument<T extends Record<string, unknown>>(input: T): T & Record<string, unknown> {
  const native = [input.tradingSymbol, input.tradingsymbol, input.symbol, input.displayName, input.name]
    .map(parseNativeOptionSymbol).find(Boolean);
  const optionType = String(input.optionType ?? input.option_type ?? input.optiontype ?? input.right ?? native?.optionType ?? "").toUpperCase();
  if (!/^(CE|PE)$/.test(optionType)) return input;
  const underlying = canonicalOptionUnderlying(input.underlying ?? input.underlyingSymbol ?? input.underlying_symbol ?? input.baseSymbol ?? native?.underlying);
  const strikeRaw = input.strike ?? input.strikePrice ?? input.strike_price ?? native?.strike;
  const expiryRaw = input.expiry ?? input.expiryDate ?? input.expiry_date ?? native?.expiry;
  const expiry = normalizeExpiry(expiryRaw);
  const strike = strikeRaw === undefined ? undefined : Number(strikeRaw);
  const exchangeRaw = String(input.exchange ?? input.exchangeSegment ?? input.exchange_segment ?? "").toUpperCase();
  const segment = String(input.segment ?? input.exchangeSegment ?? input.exchange_segment ?? "").toUpperCase();
  // Some broker option routes (notably IndStocks) return NSE/BSE in the
  // exchange field and omit the derivative segment. CE/PE plus a valid
  // underlying, strike and expiry still identify an option contract.
  const exchange = /BFO|BSEFO/.test(`${exchangeRaw} ${segment}`) || (exchangeRaw === "BSE" && (/FO|OPT|DERIV/.test(segment) || optionType === "CE" || optionType === "PE")) ? "BFO"
    : /NFO|NSEFO/.test(`${exchangeRaw} ${segment}`) || (exchangeRaw === "NSE" && (/FO|OPT|DERIV/.test(segment) || optionType === "CE" || optionType === "PE")) ? "NFO" : (exchangeRaw || undefined);
  const identityComplete = Boolean(underlying && expiry && Number.isFinite(strike) && Number(strike) > 0);
  const dayMonth = expiry.match(/^(?:\d{4}-)?(\d{2})-(\d{2})$/);
  const displayName = identityComplete && dayMonth
    ? `${underlying} ${dayMonth[2]}${MONTHS[Number(dayMonth[1]) - 1]} ${Number(strike)} ${optionType}`
    : input.displayName;
  return {
    ...input,
    underlying: underlying || input.underlying,
    expiry: expiry || input.expiry,
    strike: Number.isFinite(strike) ? strike : input.strike,
    optionType,
    exchange,
    type: "OPTION",
    displayName,
  };
}

export function parseDerivativeSearchQuery(query: string): ParsedDerivativeQuery {
  let text = String(query ?? "").trim().toUpperCase().replace(/,/g, " ");
  const optionType = /\bPE\s*$/.test(text) ? "PE" : /\bCE\s*$/.test(text) ? "CE" : undefined;
  text = text.replace(/\b(?:CE|PE)\s*$/, " ");
  const expiryMatch = text.match(/\b(\d{1,2})\s*(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)(?:\s*(\d{2,4}))?\b/);
  let expiryDay: number | undefined, expiryMonth: number | undefined, expiryYear: number | undefined;
  if (expiryMatch) {
    expiryDay = Number(expiryMatch[1]); expiryMonth = MONTHS.indexOf(expiryMatch[2]) + 1;
    if (expiryMatch[3]) { expiryYear = Number(expiryMatch[3]); if (expiryYear < 100) expiryYear += 2000; }
    text = text.replace(expiryMatch[0], " ");
  }
  const numbers = [...text.matchAll(/\b\d+(?:\.\d+)?\b/g)].map(m => m[0]);
  const explicitNiftyIndexName = /\bNIFTY\s+50\b/.test(text);
  const strike = explicitNiftyIndexName ? undefined : numbers.find(n => !/^20\d{2}$/.test(n));
  if (strike) text = text.replace(new RegExp(`\\b${strike.replace(".", "\\.")}\\b`), " ");
  const rootText = text.replace(/\b(?:NSE|NFO|BSE|BFO|CE|PE|FUT|FUTURE|FUTURES)\b/g, " ").replace(/[._:|/\\-]+/g, " ").replace(/\s+/g, " ").trim();
  const normalizedRoot = compact(rootText);
  const rootAlias = ROOT_ALIASES.find(([alias]) => alias.replace(/[^A-Z0-9]/g, "") === normalizedRoot);
  const underlying = rootAlias?.[1] ?? canonicalOptionUnderlying(rootText);
  const known = Boolean(rootAlias);
  const expiry = expiryYear && expiryMonth && expiryDay
    ? `${expiryYear}-${String(expiryMonth).padStart(2, "0")}-${String(expiryDay).padStart(2, "0")}` : undefined;
  return {
    underlying,
    ...(strike ? { strike, strikeMode: strike.length <= 2 ? "prefix" : "exact" as const } : {}),
    ...(expiryDay ? { expiryDay, expiryMonth, expiryYear, expiry } : {}),
    ...(optionType ? { optionType } : {}),
    hasSpecificContract: Boolean(strike || expiryDay || optionType) && known,
  };
}

function rowExpiry(row: Record<string, unknown>) {
  return normalizeExpiry(row.expiry ?? row.expiryDate ?? row.expiry_date ?? row.expiryCode);
}

function nativeIdentity(row: Record<string, unknown>) {
  return row.instrumentId ?? row.instrument_id ?? row.tokenIdentifier ?? row.token ?? row.instrumentToken ?? row.instrument_token ?? row.securityId ?? row.security_id ?? row.fyToken ?? row.fy_token ?? row.brokerNativeId ?? row.nativeSymbol ?? row.tradingSymbol ?? row.tradingsymbol ?? row.symbol;
}

export function filterOptionResults<T extends Record<string, unknown>>(
  rows: T[], query: ParsedDerivativeQuery, now = new Date(),
): T[] {
  if (!query.hasSpecificContract) return [];
  const options = rows.map(row => canonicalizeOptionInstrument(row)).filter(row => /^(CE|PE)$/.test(String(row.optionType ?? "")));
  let targetExpiry = query.expiry;
  if (query.expiryDay && query.expiryMonth && !query.expiryYear) {
    const matches = options.map(rowExpiry).filter(Boolean).filter(date => {
      const m = date.match(/^(\d{4})-(\d{2})-(\d{2})$/);
      return m && Number(m[2]) === query.expiryMonth && Number(m[3]) === query.expiryDay;
    }).sort();
    const today = now.toISOString().slice(0, 10);
    targetExpiry = matches.find(date => date >= today);
  }
  const wantedUnderlying = canonicalOptionUnderlying(query.underlying);
  const wantedExchange = ["SENSEX", "BANKEX"].includes(wantedUnderlying) ? "BFO" : "NFO";
  return options.filter(row => {
    if (canonicalOptionUnderlying(row.underlying ?? row.underlyingSymbol ?? row.symbol) !== wantedUnderlying) return false;
    const strikeText = String(Number(row.strike));
    if (query.strike && (query.strikeMode === "prefix" ? !strikeText.startsWith(query.strike) : Number(row.strike) !== Number(query.strike))) return false;
    if (query.optionType && row.optionType !== query.optionType) return false;
    const date = rowExpiry(row);
    if (query.expiryDay && query.expiryMonth) {
      if (!date) return false;
      const m = date.match(/^(\d{4})-(\d{2})-(\d{2})$/);
      if (!m || Number(m[2]) !== query.expiryMonth || Number(m[3]) !== query.expiryDay) return false;
      if (targetExpiry && date !== targetExpiry) return false;
    }
    const actualExchange = canonicalizeOptionInstrument(row).exchange;
    if (actualExchange !== wantedExchange) return false;
    return Boolean(nativeIdentity(row));
  }).sort((a, b) => rowExpiry(a).localeCompare(rowExpiry(b)) ||
    Number(a.strike) - Number(b.strike) || String(a.optionType).localeCompare(String(b.optionType)));
}

export function chartOptionHandoff<T extends Record<string, unknown>>(row: T) {
  const normalized = canonicalizeOptionInstrument(row);
  return {
    canonical: {
      underlying: normalized.underlying,
      expiry: rowExpiry(normalized),
      strike: Number(normalized.strike),
      optionType: String(normalized.optionType ?? "").toUpperCase(),
      exchange: normalized.exchange,
      displayName: normalized.displayName,
    },
    native: {
      instrumentId: normalized.instrumentId ?? normalized.instrument_id,
      tokenIdentifier: normalized.tokenIdentifier ?? normalized.token ?? normalized.instrumentToken ?? normalized.instrument_token ?? normalized.fyToken ?? normalized.fy_token,
      securityId: normalized.securityId ?? normalized.security_id,
      fyToken: normalized.fyToken ?? normalized.fy_token,
      tradingSymbol: normalized.tradingSymbol ?? normalized.tradingsymbol,
      symbol: normalized.symbol,
    },
  };
}
