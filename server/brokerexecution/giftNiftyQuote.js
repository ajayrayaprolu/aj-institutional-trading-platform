// File : server/brokerexecution/giftNiftyQuote.js
// Read-only hourly snapshot from NiftyTrader's public GIFT Nifty page.
// Their page exposes a latest public snapshot; live streaming requires login.

const SOURCE_URL = "https://www.niftytrader.in/gift-nifty-live";
const REFRESH_INTERVAL_MS = 60 * 60 * 1000;
const RETRY_INTERVAL_MS = 5 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 20_000;

let snapshot = null;
let refreshTimer = null;
let retryTimer = null;
let refreshInFlight = null;

function parsePublishedAt(value) {
  const match = String(value ?? "").match(
    /^(\d{1,2})\s+([A-Za-z]{3})\s+(\d{4}),\s*(\d{2}):(\d{2}):(\d{2})\s+IST$/i,
  );
  if (!match) return null;
  const month = new Map([
    ["jan", 0], ["feb", 1], ["mar", 2], ["apr", 3],
    ["may", 4], ["jun", 5], ["jul", 6], ["aug", 7],
    ["sep", 8], ["oct", 9], ["nov", 10], ["dec", 11],
  ]).get(match[2].toLowerCase());
  if (month === undefined) return null;
  return new Date(Date.UTC(
    Number(match[3]), month, Number(match[1]),
    Number(match[4]) - 5, Number(match[5]) - 30, Number(match[6]),
  )).toISOString();
}

async function fetchGiftNiftyQuote() {
  const response = await fetch(SOURCE_URL, {
    headers: {
      "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130.0 Safari/537.36",
      "Accept-Language": "en-IN,en;q=0.9",
      Accept: "text/html,application/xhtml+xml",
    },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`Source returned HTTP ${response.status}.`);

  const html = await response.text();
  const priceMatch = html.match(
    /<div\b[^>]*class=["'][^"']*\bgnl-big-price\b[^"']*["'][^>]*>\s*([\d,]+(?:\.\d+)?)\s*<\/div>/i,
  );
  const publishedMatch = html.match(
    /<span\b[^>]*class=["'][^"']*\bgnl-last-updated\b[^"']*["'][^>]*>\s*Last updated:\s*<strong>([^<]+)<\/strong>/i,
  );
  const ltp = priceMatch ? Number(priceMatch[1].replaceAll(",", "")) : NaN;
  if (!Number.isFinite(ltp) || ltp <= 0) {
    throw new Error("GIFT Nifty price was not present in the public page snapshot.");
  }

  const changeBlock = html.match(
    /<div\b[^>]*class=["'][^"']*\bgnl-price-change\b[^"']*["'][^>]*>([\s\S]*?)<\/div>/i,
  )?.[1] ?? "";
  const pointsMatch = changeBlock.match(/<span\b[^>]*>\s*([+\-−]?\s*[\d,]+(?:\.\d+)?)\s*<\/span>/i);
  const pointsChange = pointsMatch
    ? Number(pointsMatch[1].replace(/[,+\s]/g, "").replace("−", "-"))
    : NaN;
  const previousClose = Number.isFinite(pointsChange) && ltp - pointsChange > 0
    ? Number((ltp - pointsChange).toFixed(2))
    : null;
  const changePercent = previousClose !== null
    ? Number((((ltp - previousClose) / previousClose) * 100).toFixed(2))
    : null;

  snapshot = {
    ltp,
    previousClose,
    changePercent,
    source: "NIFTYTRADER_PUBLIC_SNAPSHOT",
    retrievedAt: new Date().toISOString(),
    pageAsOf: parsePublishedAt(publishedMatch?.[1]?.trim()),
  };
  console.log(`[GIFT NIFTY] Public snapshot ${ltp.toFixed(2)}${snapshot.pageAsOf ? ` · as of ${snapshot.pageAsOf}` : ""}`);
  return snapshot;
}

export function getGiftNiftyQuote() {
  return snapshot ? { ...snapshot } : null;
}

export function refreshGiftNiftyQuote() {
  if (refreshInFlight) return refreshInFlight;
  refreshInFlight = fetchGiftNiftyQuote()
    .catch((error) => {
      console.warn(`[GIFT NIFTY] Hourly public snapshot refresh failed: ${error.message}`);
      if (!snapshot && !retryTimer) {
        retryTimer = setTimeout(() => {
          retryTimer = null;
          void refreshGiftNiftyQuote();
        }, RETRY_INTERVAL_MS);
        retryTimer.unref?.();
      }
      return snapshot ? { ...snapshot } : null;
    })
    .finally(() => {
      refreshInFlight = null;
    });
  return refreshInFlight;
}

export function startGiftNiftyQuotePolling() {
  if (refreshTimer) return;
  void refreshGiftNiftyQuote();
  refreshTimer = setInterval(() => void refreshGiftNiftyQuote(), REFRESH_INTERVAL_MS);
  refreshTimer.unref?.();
}
