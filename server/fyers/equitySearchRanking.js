// File : server/fyers/equitySearchRanking.js
// Pure FYERS equity relevance ranking. Kept separate so it can be tested
// without initializing the broker's SQLite symbol master.
function compact(value) {
  return String(value ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
}

export function fyersEquityMatchRank(item, query) {
  const q = compact(query);
  const symbol = compact(item?.symbol);
  const ticker = compact(String(item?.symbolTicker ?? "")
    .replace(/^(NSE|BSE)[:_]/i, "")
    .replace(/[-_](EQ|BE|BZ|SM|ST)$/i, ""));
  const company = String(item?.companyName ?? "")
    .toUpperCase()
    .replace(/[^A-Z0-9 ]/g, " ")
    .trim();

  if (!q) return 99;
  if (symbol === q || ticker === q) return 0;
  if (symbol.startsWith(q)) return 1;
  if (ticker.startsWith(q)) return 2;
  if (compact(company).startsWith(q)) return 3;
  if (company.split(/\s+/).some((part) => compact(part).startsWith(q))) return 4;
  if (compact(company).includes(q)) return 5;
  return 6;
}

export function sortFyersEquityMatches(items, query) {
  return [...items].sort((a, b) =>
    fyersEquityMatchRank(a, query) - fyersEquityMatchRank(b, query) ||
    String(a?.symbol ?? "").localeCompare(String(b?.symbol ?? "")) ||
    String(a?.companyName ?? "").localeCompare(String(b?.companyName ?? ""))
  );
}
