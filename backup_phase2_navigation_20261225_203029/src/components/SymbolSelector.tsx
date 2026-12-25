//==========================================
// src/components/SymbolSelector.tsx
// Phase 5B — modal symbol search with category tabs
//==========================================
//
// Search flow:
//
//   Search bar click/focus
//         │
//         ▼
//   Modal opens (category tabs + results)
//         │
//   ┌─────┼─────────┬─────────┐
//   ▼     ▼         ▼         ▼
//  All  Stocks   Options   Indices
//   │     │         │         │
//   └─────┴────┬────┴─────────┘
//              ▼
//     /api/fyers/symbols/search   (Stocks / Indices / All-equity)
//     /api/fyers/options/search   (Options / All-option-pattern)
//     /api/symbols/search         (non-Fyers datasources, all categories)
//
// Last-used category persists in localStorage so the next
// search opens on whichever tab the user used last.
//==========================================

import {
    useEffect,
    useRef,
    useState
} from "react";

interface SymbolSearchResult {

    symbol: string;
    symbolTicker?: string;
    yahooSymbol?: string | null;
    displayName: string;
    exchange: string;
    segment?: string;
    type: string;
    feedSource: string;
    instrumentId?: string | number;
    tradingSymbol?: string;
    brokerSymbol?: string;
    lotSize?: number;
    tickSize?: number;
    expiry?: string;
    strike?: number;
    optionType?: string;
    underlying?: string;
    tokenIdentifier?: string;
}

interface Props {

    value: string;
    displayName?: string;

	onChange: (
		symbol: string,
		yahooSymbol?: string,
		displayName?: string,
        optionMetadata?: {
            exchange?: string;
            segment?: string;
            feedSource?: string;
            underlying?: string;
			expiry?: string;
			strike?: number;
			optionType?: string;
			instrumentId?: string;
			tokenIdentifier?: string;
			brokerSymbol?: string;
			lotSize?: number;
			tickSize?: number;
			instrumentType?: string;
		}
	) => void;

    // tabIndex identifies which of the 4 watchlists (0-3) the
    // symbol should be added to. Parent owns actual persistence.
    onAddToWatchlist?: (
        result: SymbolSearchResult,
        tabIndex: number
    ) => void;

    datasource?: string;
}

//==================================================
// CATEGORY
//==================================================

type Category = "ALL" | "STOCK" | "OPTIONS" | "INDEX" | "COMMODITY";

function dedupeBrokerSearchResults(items: SymbolSearchResult[]): SymbolSearchResult[] {
    const unique = new Map<string, SymbolSearchResult>();
    for (const item of items) {
        const exchange = String(item.exchange ?? "").trim().toUpperCase();
        const nativeId = String(item.instrumentId ?? item.tokenIdentifier ?? "").trim();
        const key = nativeId
            ? `${String(item.feedSource ?? "").toUpperCase()}|${exchange}|ID:${nativeId}`
            : [
                String(item.feedSource ?? "").toUpperCase(), exchange,
                String(item.tradingSymbol ?? item.symbol ?? "").trim().toUpperCase(),
                item.expiry ?? "", item.strike ?? "",
                String(item.optionType ?? "").toUpperCase(),
            ].join("|");
        if (!unique.has(key)) unique.set(key, item);
    }
    return [...unique.values()];
}

function brokerInstrumentMetadata(item: Record<string, unknown>) {
    const id = item.instrumentId ?? item.instrument_id ?? item.securityId ?? item.security_id ??
        item.fyToken ?? item.fy_token ?? item.tokenIdentifier ?? item.token ??
        item.instrumentToken ?? item.instrument_token;
    const token = item.tokenIdentifier ?? item.token ?? item.instrumentToken ?? item.instrument_token ??
        item.securityId ?? item.security_id ?? item.fyToken ?? item.fy_token;
    const lotSize = Number(item.lotSize ?? item.lot_size);
    const tickSize = Number(item.tickSize ?? item.tick_size);
    return {
        instrumentId: id === undefined || id === null || id === "" ? undefined : String(id),
        tokenIdentifier: token === undefined || token === null || token === "" ? undefined : String(token),
        tradingSymbol: String(item.tradingSymbol ?? item.trading_symbol ?? item.tradingsymbol ?? item.symbol ?? "") || undefined,
        brokerSymbol: String(item.brokerSymbol ?? item.broker_symbol ?? item.tradingSymbol ?? item.trading_symbol ?? item.symbol ?? "") || undefined,
        lotSize: Number.isFinite(lotSize) && lotSize > 0 ? lotSize : undefined,
        tickSize: Number.isFinite(tickSize) && tickSize > 0 ? tickSize : undefined,
    };
}

const CATEGORY_STORAGE_KEY = "ajSymbolSearchCategory";

const CATEGORIES: { key: Category; label: string }[] = [
    { key: "ALL", label: "All" },
    { key: "STOCK", label: "Stocks" },
    { key: "OPTIONS", label: "F&O" },
    { key: "INDEX", label: "Indices" },
    { key: "COMMODITY", label: "Commodity" }
];

// Categories that do not yet have a supported search source.
const UNAVAILABLE_CATEGORIES = ["Futures", "ETF"];

const WATCHLIST_TABS = ["Watchlist 1", "Watchlist 2", "Watchlist 3", "Watchlist 4"];

function loadStoredCategory(): Category {

    try {
        const stored = window.localStorage.getItem(CATEGORY_STORAGE_KEY);
        if (stored === "ALL" || stored === "STOCK" || stored === "OPTIONS" || stored === "INDEX" || stored === "COMMODITY") {
            return stored;
        }
    } catch {
        // localStorage unavailable — fall through to default.
    }

    return "ALL";
}

// Canonical option identity shared by all broker search results.
// Broker-native symbols remain in `symbol` for routing; this is display-only.
function canonicalOptionUnderlying(value: unknown): string {
    let result = String(value ?? "").trim().toUpperCase();
    result = result.replace(/^(?:BSE|NSE|NFO|BFO|MCX|FYERS|ALICEBLUE|INDSTOCKS|ZERODHA|DHAN)\s*:/, "");
    result = result.replace(/\s+/g, " ").trim().replace(/-EQ$/i, "");
    if (["NIFTY 50", "NIFTY50"].includes(result)) return "NIFTY";
    if (["NIFTY BANK", "BANK NIFTY", "NIFTYBANK", "NIFTY BANK INDEX"].includes(result)) return "BANKNIFTY";
    if (["BSE SENSEX", "SENSEX 30"].includes(result)) return "SENSEX";
    return result;
}

function canonicalOptionExpiryToken(value: unknown): string {
    const raw = String(value ?? "").trim().toUpperCase();
    const months = ["JAN","FEB","MAR","APR","MAY","JUN","JUL","AUG","SEP","OCT","NOV","DEC"];
    let match = /^(\d{4})-(\d{2})-(\d{2})(?:[T\s].*)?$/.exec(raw);
    if (match) return `${match[3]}${months[Number(match[2]) - 1]}`;
    // Indstocks master dates commonly arrive as MM/DD/YYYY with an optional time.
    match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+.*)?$/.exec(raw);
    if (match) {
        const month = Number(match[1]), day = Number(match[2]);
        if (month >= 1 && month <= 12 && day >= 1 && day <= 31) return `${String(day).padStart(2, "0")}${months[month - 1]}`;
    }
    match = /^(\d{1,2})[- ]?(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)(?:[- ]?\d{4})?$/.exec(raw);
    if (match) return `${String(Number(match[1])).padStart(2, "0")}${match[2]}`;
    match = /^(\d{1,2})[-/](\d{1,2})[-/](\d{4})(?:\s+.*)?$/.exec(raw);
    if (match) {
        const first = Number(match[1]), second = Number(match[2]);
        const month = first > 12 ? second : first, day = first > 12 ? first : second;
        if (month >= 1 && month <= 12 && day >= 1 && day <= 31) return `${String(day).padStart(2, "0")}${months[month - 1]}`;
    }
    return "";
}

function canonicalOptionDisplayName(underlying: unknown, expiry: unknown, strike: unknown, optionType: unknown): string {
    const root = canonicalOptionUnderlying(underlying);
    const displayExpiry = canonicalOptionExpiryToken(expiry);
    const strikeNumber = Number(strike);
    const type = String(optionType ?? "").trim().toUpperCase();
    if (!root || !displayExpiry || !Number.isFinite(strikeNumber) || strikeNumber <= 0 || !["CE", "PE"].includes(type)) return "";
    return `${root} ${displayExpiry} ${strikeNumber}${type}`;
}

// Normalize untrusted broker/API payloads at the network boundary.  The
// search UI and prioritizers only receive complete, strongly typed rows.
function normalizeSymbolSearchResult(
    row: Record<string, unknown>,
    feedSourceFallback?: string,
    typeFallback?: string
): SymbolSearchResult {
    const metadata = brokerInstrumentMetadata(row);
    const symbol = String(
        row.symbol ?? row.tradingSymbol ?? row.trading_symbol ?? row.tradingsymbol ??
        row.brokerSymbol ?? row.broker_symbol ?? ""
    ).trim();
    const exchange = String(row.exchange ?? row.exchangeName ?? row.exchange_name ?? "").trim();
    const expiry = row.expiry == null ? undefined : String(row.expiry);
    const strikeValue = row.strike;
    const strikeNumber = strikeValue == null || strikeValue === "" ? NaN : Number(strikeValue);
    const optionType = row.optionType ?? row.option_type;
    const underlying = row.underlying ?? row.underlyingSymbol ?? row.underlying_symbol;
    const type = String(row.type ?? row.instrumentType ?? row.instrument_type ?? typeFallback ?? "").trim();
    const feedSource = String(row.feedSource ?? row.feed_source ?? feedSourceFallback ?? "").trim();
    const canonicalName = canonicalOptionDisplayName(underlying, expiry, strikeNumber, optionType);
    const displayName = String(row.displayName ?? row.display_name ?? canonicalName ?? symbol).trim() || symbol;

    return {
        ...metadata,
        symbol,
        symbolTicker: row.symbolTicker == null ? undefined : String(row.symbolTicker),
        yahooSymbol: row.yahooSymbol == null ? (row.yahoo_symbol == null ? undefined : String(row.yahoo_symbol)) : String(row.yahooSymbol),
        displayName: canonicalName || displayName,
        exchange,
        segment: row.segment == null ? undefined : String(row.segment),
        type,
        feedSource,
        expiry,
        strike: Number.isFinite(strikeNumber) ? strikeNumber : undefined,
        optionType: optionType == null ? undefined : String(optionType),
        underlying: underlying == null ? undefined : String(underlying),
    };
}

//==================================================
// FYERS OPTION QUERY PARSER (used for the ALL tab)
//==================================================

function parseFyersOptionQuery(
    text: string
): {
    underlying?: string;
    expiry?: string;
    strike?: string;
    optionType?: string;
} | null {

    const upper =
        text
            .trim()
            .toUpperCase()
            .replace(/\s+/g, " ");

    const match =
        upper.match(
            /^([A-Z][A-Z0-9]*)\s+(\d{1,2})\s*([A-Z]{3})\s*(\d+(?:\.\d+)?)\s*(CE|PE)$/
        );

    if (!match) {
        return null;
    }

    return {
        underlying: match[1],
        expiry: `${match[2]}${match[3]}`,
        strike: match[4],
        optionType: match[5]
    };
}

//==================================================
// COMPONENT
//==================================================

export default function SymbolSelector({
    value,
    displayName,
    onChange,
    onAddToWatchlist,
    datasource
}: Props) {

    const [query, setQuery] = useState(value);
    const [results, setResults] = useState<SymbolSearchResult[]>([]);
    const [open, setOpen] = useState(false);
    const [loading, setLoading] = useState(false);
    const [category, setCategory] = useState<Category>(loadStoredCategory);
    const [watchlistPopoverKey, setWatchlistPopoverKey] = useState<string | null>(null);

    const requestId = useRef(0);
	const toolbarInputRef = useRef<HTMLInputElement>(null);
    const [toolbarBounds, setToolbarBounds] = useState<{ left: number; top: number; maxHeight: number } | null>(null);

    useEffect(() => {
        if (!open) return;

        let frame = 0;
        const measure = () => {
            const rect = toolbarInputRef.current?.getBoundingClientRect();
            if (!rect) {
                setToolbarBounds({ left: 8, top: 80, maxHeight: 520 });
                return;
            }
            setToolbarBounds({
                left: Math.max(8, Math.min(rect.left, window.innerWidth - 488)),
                top: rect.bottom + 6,
                maxHeight: Math.max(80, Math.min(520, window.innerHeight - rect.bottom - 14))
            });
        };
        frame = window.requestAnimationFrame(measure);
        window.addEventListener("resize", measure);
        window.addEventListener("scroll", measure, true);
        return () => {
            window.cancelAnimationFrame(frame);
            window.removeEventListener("resize", measure);
            window.removeEventListener("scroll", measure, true);
        };
    }, [open]);
    const isFyers = String(datasource ?? "").toLowerCase() === "fyers";
    const isAliceBlue = String(datasource ?? "").toLowerCase() === "aliceblue";
    const isIndstocks = String(datasource ?? "").toLowerCase() === "indstocks";
    const isDhan = String(datasource ?? "").toLowerCase() === "dhan";
    const isZerodha = String(datasource ?? "").toLowerCase() === "zerodha";

    // Remembers the last selection's friendly display name so the
    // value-sync effect below can show it instead of the raw
    // resolved symbol (e.g. "NFO|61647" for AliceBlue options) that
    // actually gets stored/used for chart fetching.
    const lastSelectedRef = useRef<{ symbol: string; displayName: string } | null>(null);

    //==================================================
    // Persist category choice
    //==================================================

    useEffect(() => {
        try {
            window.localStorage.setItem(CATEGORY_STORAGE_KEY, category);
        } catch {
            // ignore
        }
    }, [category]);

    //==================================================
    // Keep UI synchronized with selected chart symbol
    //==================================================

	useEffect(() => {
		if (
			lastSelectedRef.current &&
			lastSelectedRef.current.symbol === value
		) {
			setQuery(lastSelectedRef.current.displayName);
			return;
		}
	
		setQuery(
			displayName ||
			value ||
			""
		);
	}, [value, displayName]);
    //==================================================
    // AJ ADD: STRIKE-NUMBER SEARCH PRIORITIZATION
    // "72400 PE" -> exact strike first, nearest expiry
    // first, matching optionType only.
    //==================================================
    function prioritizeStrikeResults<T extends { strike?: number; optionType?: string; expiry?: string; displayName?: string }>(
        results: T[],
        query: string
    ): T[] {

        const strikeQuery = query.match(/\d{3,6}/)?.[0];
        const want = strikeQuery ? Number(strikeQuery) : null;
        const typeQuery = query.match(/\b(CE|PE)\b/i)?.[1]?.toUpperCase();
        const explicitOptionQuery = parseFyersOptionQuery(query);

        const expiryRank = (exp: string | undefined): number => {
            if (!exp) return Number.MAX_SAFE_INTEGER;
            const MONTH_MAP: Record<string, number> = {
                "JAN": 0, "FEB": 1, "MAR": 2, "APR": 3, "MAY": 4, "JUN": 5,
                "JUL": 6, "AUG": 7, "SEP": 8, "OCT": 9, "NOV": 10, "DEC": 11
            };
            const raw = String(exp).trim().toUpperCase();
            const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(raw);
            if (iso) return Date.UTC(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]));
            const slash = /^(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(raw);
            if (slash) {
                const first = Number(slash[1]), second = Number(slash[2]);
                const month = first > 12 ? second : first;
                const day = first > 12 ? first : second;
                return Date.UTC(Number(slash[3]), month - 1, day);
            }
            const monthDay = /^(\d{1,2})[\s-]?(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)(?:[\s-]?(\d{2}|\d{4}))?/.exec(raw);
            if (monthDay) {
                const day = Number(monthDay[1]);
                const month = MONTH_MAP[monthDay[2]];
                let year = monthDay[3] ? Number(monthDay[3]) : Number(new Intl.DateTimeFormat("en", { timeZone: "Asia/Kolkata", year: "numeric" }).format(new Date()));
                if (year < 100) year += 2000;
                if (!monthDay[3]) {
                    const todayParts = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
                    const todayKey = `${todayParts.find(part => part.type === "year")?.value}-${todayParts.find(part => part.type === "month")?.value}-${todayParts.find(part => part.type === "day")?.value}`;
                    const thisYearDate = `${year}-${String(month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
                    if (thisYearDate < todayKey) year += 1;
                }
                return Date.UTC(year, month, day);
            }
            const parsed = Date.parse(raw);
            return Number.isFinite(parsed) ? parsed : Number.MAX_SAFE_INTEGER;
        };

        const todayParts = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
        const today = Date.UTC(Number(todayParts.find(part => part.type === "year")?.value), Number(todayParts.find(part => part.type === "month")?.value) - 1, Number(todayParts.find(part => part.type === "day")?.value));

        return results
            .filter(r => {
                if (r.strike == null) return false;
                const expiry = expiryRank(r.expiry);
                return explicitOptionQuery?.expiry ? true : expiry >= today;
            })
            .sort((a, b) => {
                // Keep this week's and next week's contracts ahead of later expiries.
                const aRank = expiryRank(a.expiry);
                const bRank = expiryRank(b.expiry);
                const expiryDiff = aRank - bRank;
                if (expiryDiff !== 0) return expiryDiff;

                // Inside each expiry, put the exact/nearest requested strike first.
                if (want !== null) {
                    const strikeDiff = Math.abs(Number(a.strike) - want) - Math.abs(Number(b.strike) - want);
                    if (strikeDiff !== 0) return strikeDiff;
                }
                const sideRank = (item: T) => !typeQuery || String(item.optionType ?? "").toUpperCase() === typeQuery ? 0 : 1;
                const sideDiff = sideRank(a) - sideRank(b);
                if (sideDiff !== 0) return sideDiff;
                const strikeDiff = Number(a.strike) - Number(b.strike);
                if (strikeDiff !== 0) return strikeDiff;
                return String(a.displayName ?? "").localeCompare(String(b.displayName ?? ""));
            })
            .filter(r =>
                !typeQuery ||
                String(r.optionType ?? "").toUpperCase() === typeQuery
            );
    }

    // MCX option results need expiry ordering even when the user searches
    // only an underlying (without a strike). Expired MCX contracts are hidden
    // from the default list; an explicit expiry lookup remains backend-driven.
    function prioritizeMcxExpiryResults<T extends { exchange?: string; expiry?: string; strike?: number; displayName?: string }>(
        results: T[],
        query: string
    ): T[] {
        const mcx = results.filter(item => String(item.exchange ?? "").toUpperCase() === "MCX");
        if (mcx.length < 2) return results;

        const monthMap: Record<string, number> = {
            JAN: 0, FEB: 1, MAR: 2, APR: 3, MAY: 4, JUN: 5,
            JUL: 6, AUG: 7, SEP: 8, OCT: 9, NOV: 10, DEC: 11
        };
        const expiryTime = (rawValue: string | undefined): number => {
            const raw = String(rawValue ?? "").trim().toUpperCase();
            if (!raw) return Number.MAX_SAFE_INTEGER;
            let match = raw.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
            if (match) return Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
            match = raw.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
            if (match) {
                const first = Number(match[1]);
                const second = Number(match[2]);
                const month = first > 12 ? second : first;
                const day = first > 12 ? first : second;
                if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
                    return Date.UTC(Number(match[3]), month - 1, day);
                }
            }
            match = raw.match(/^(\d{1,2})\s*[- ]?\s*(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)\s*[- ]?\s*(\d{2}|\d{4})/);
            if (match) {
                let year = Number(match[3]);
                if (year < 100) year += 2000;
                return Date.UTC(year, monthMap[match[2]], Number(match[1]));
            }
            const parsed = Date.parse(raw);
            return Number.isFinite(parsed) && /\d{4}/.test(raw) ? parsed : Number.MAX_SAFE_INTEGER;
        };

        const today = new Date();
        const todayUtc = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate());
        const strikeQuery = query.match(/\d{3,6}/)?.[0];
        const wantedStrike = strikeQuery ? Number(strikeQuery) : null;
        const sortedMcx = mcx
            .map((item, index) => ({ item, index, expiry: expiryTime(item.expiry) }))
            .filter(entry => entry.expiry === Number.MAX_SAFE_INTEGER || entry.expiry >= todayUtc)
            .sort((a, b) => a.expiry - b.expiry ||
                (wantedStrike === null ? 0 : Math.abs(Number(a.item.strike) - wantedStrike) - Math.abs(Number(b.item.strike) - wantedStrike)) ||
                a.index - b.index)
            .map(entry => entry.item);

        const nonMcx = results.filter(item => String(item.exchange ?? "").toUpperCase() !== "MCX");
        return [...sortedMcx, ...nonMcx];
    }

    //==================================================
    // SEARCH IMPLEMENTATION
    //==================================================

    async function performSearch(
        cat: Category,
        text: string,
        fyers: boolean
    ): Promise<SymbolSearchResult[]> {

        //--------------------------------------------------
        // OPTIONS TAB — always an underlying-driven option
        // chain lookup, e.g. "RELIANCE" -> every RELIANCE
        // contract, "NIFTY" -> every NIFTY contract.
        //--------------------------------------------------

        if (cat === "OPTIONS") {
            const parsedOptionQuery = parseFyersOptionQuery(text);
            const categoryStrike = parsedOptionQuery?.strike ?? text.match(/\d{3,6}/)?.[0];
            const categoryType = parsedOptionQuery?.optionType ?? text.match(/\b(CE|PE)\b/i)?.[1]?.toUpperCase();
            const categoryUnderlying = parsedOptionQuery?.underlying ?? (categoryStrike
                ? text.replace(categoryStrike, "").replace(/\b(CE|PE)\b/gi, "").trim()
                : text.trim());

            if (fyers) {

                // AJ FIX: support strike-number searches like "72400 PE".
                // Digits become a strike filter; remaining text is the underlying.
                const strikeQuery = text.match(/\d{3,6}/)?.[0];
                const underlyingText =
                    strikeQuery
                        ? text.replace(strikeQuery, "").replace(/\b(CE|PE)\b/gi, "").trim()
                        : text.trim();

                const params = new URLSearchParams({
                    underlying: (parsedOptionQuery?.underlying || underlyingText || "NIFTY").toUpperCase(),
                    limit: strikeQuery ? "500" : "100"
                });
                if (categoryStrike) params.set("strike", categoryStrike);
                if (parsedOptionQuery?.expiry) params.set("expiry", parsedOptionQuery.expiry);
                if (categoryType) params.set("type", categoryType);

                const response = await fetch(`/api/fyers/options/search?${params.toString()}`);
                if (!response.ok) throw new Error(`HTTP ${response.status}`);
                const data = await response.json() as { results?: Record<string, unknown>[]; [key: string]: unknown };

                const results = Array.isArray(data.results)
                    ? data.results.map((item: Record<string, unknown>) => {
                        // Format expiry as DDMMM (e.g., 06OCT)
                        const rawExpiry = String(item.expiry ?? "").trim();
                        const MONTH_ABBR = ["JAN","FEB","MAR","APR","MAY","JUN","JUL","AUG","SEP","OCT","NOV","DEC"];

                        let displayExpiry = rawExpiry;
                        const isoMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(rawExpiry);
                        if (isoMatch) {
                            displayExpiry = `${isoMatch[3]}${MONTH_ABBR[Number(isoMatch[2]) - 1]}`;
                        } else {
                            const compactMatch = /^(\d{1,2})([A-Z]{3})$/i.exec(rawExpiry);
                            if (compactMatch) {
                                displayExpiry = `${String(Number(compactMatch[1])).padStart(2, "0")}${compactMatch[2].toUpperCase()}`;
                            }
                        }

                        return {
                            ...brokerInstrumentMetadata(item),
                            symbol: item.symbol,
                            displayName: canonicalOptionDisplayName(item.underlying, item.expiry, item.strike, item.optionType) || `${canonicalOptionUnderlying(item.underlying)} ${displayExpiry} ${item.strike}${item.optionType}`,
							segment: item.segment,
                            exchange: item.exchange,
                            type: "OPTION",
                            feedSource: "FYERS",
                            expiry: item.expiry,
                            strike: item.strike,
                            optionType: item.optionType,
                            underlying: item.underlying
                        };
                    })
                    : [];

                return prioritizeStrikeResults(
                    results.map((item) => normalizeSymbolSearchResult(item, "FYERS", "OPTION")),
                    text
                );
            }

            if (isAliceBlue) {

                const params = new URLSearchParams({
                    underlying: (categoryUnderlying || "NIFTY").toUpperCase(),
                    limit: categoryStrike ? "500" : "100"
                });
                if (categoryStrike) params.set("strike", categoryStrike);
                if (parsedOptionQuery?.expiry) params.set("expiry", parsedOptionQuery.expiry);
                if (categoryType) params.set("type", categoryType);

                const response = await fetch(`/api/aliceblue/options/search?${params.toString()}`);
                if (!response.ok) throw new Error(`HTTP ${response.status}`);
                const data = await response.json() as { results?: Record<string, unknown>[]; [key: string]: unknown };

                const results = Array.isArray(data.results)
                    ? data.results.map((item: Record<string, unknown>) => {
                        // Format expiry as DDMMM (e.g., 06OCT)
                        const rawExpiry = String(item.expiry ?? "").trim();
                        const MONTH_ABBR = ["JAN","FEB","MAR","APR","MAY","JUN","JUL","AUG","SEP","OCT","NOV","DEC"];

                        let displayExpiry = rawExpiry;
                        const isoMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(rawExpiry);
                        if (isoMatch) {
                            displayExpiry = `${isoMatch[3]}${MONTH_ABBR[Number(isoMatch[2]) - 1]}`;
                        } else {
                            const compactMatch = /^(\d{1,2})([A-Z]{3})$/i.exec(rawExpiry);
                            if (compactMatch) {
                                displayExpiry = `${String(Number(compactMatch[1])).padStart(2, "0")}${compactMatch[2].toUpperCase()}`;
                            }
                        }

                        return {
                            ...brokerInstrumentMetadata(item),
                            symbol: item.symbol,
                            displayName: canonicalOptionDisplayName(item.underlying, item.expiry, item.strike, item.optionType) || `${canonicalOptionUnderlying(item.underlying)} ${displayExpiry} ${item.strike}${item.optionType}`,
							segment: item.segment,
                            exchange: item.exchange,
                            type: "OPTION",
                            feedSource: "ALICEBLUE",
                            expiry: item.expiry,
                            strike: item.strike,
                            optionType: item.optionType,
                            underlying: item.underlying
                        };
                    })
                    : [];
                return prioritizeStrikeResults(
                    results.map((item) => normalizeSymbolSearchResult(item, "ALICEBLUE", "OPTION")),
                    text
                );
            }

            if (isZerodha) {

                const params = new URLSearchParams({
                    underlying: (categoryUnderlying || "NIFTY").toUpperCase(),
                    limit: categoryStrike ? "500" : "100"
                });

                // AJ_TERMINAL_ZERODHA_STRIKE_HINT_V1
                // Derive the strike in this branch's own scope.
                const zerodhaStrikeQuery = text.match(/\d{3,6}/)?.[0];
                if (zerodhaStrikeQuery) params.set("strike", zerodhaStrikeQuery);
                if (parsedOptionQuery?.expiry) params.set("expiry", parsedOptionQuery.expiry);
                if (categoryType) params.set("type", categoryType);
                const response = await fetch(`/api/zerodha/options/search?${params.toString()}`);
                if (!response.ok) throw new Error(`HTTP ${response.status}`);
                const data = await response.json() as { results?: Record<string, unknown>[]; [key: string]: unknown };

                const results = Array.isArray(data.results)
                    ? data.results.map((item: Record<string, unknown>) => ({
                        ...brokerInstrumentMetadata(item),
                        symbol: item.symbol,
                        displayName: canonicalOptionDisplayName(item.underlying, item.expiry, item.strike, item.optionType) || item.displayName,
						segment: item.segment,
                        exchange: item.exchange,
                        type: "OPTION",
                        feedSource: "ZERODHA",
                        expiry: item.expiry,
                        strike: item.strike,
                        optionType: item.optionType,
                        underlying: item.underlying
                    }))
                    : [];
                return prioritizeStrikeResults(
                    results.map((item) => normalizeSymbolSearchResult(item, "ZERODHA", "OPTION")),
                    text
                );
            }

            if (isIndstocks) {

                // AJ FIX: strike-number search (e.g. "72400 PE") —
                // extract the digits as the strike, use the remaining
                // text (or NIFTY) as the underlying, and pull a wide
                // chain so the exact strike + nearest expiry exist in
                // the result set before prioritization.
                const strikeQueryInd = text.match(/\d{3,6}/)?.[0];
                const underlyingTextInd =
                    text.replace(/\d{3,6}/g, "").replace(/\b(CE|PE)\b/gi, "").trim();

                const params = new URLSearchParams({
                    underlying: (parsedOptionQuery?.underlying || underlyingTextInd || "NIFTY").toUpperCase(),
                    limit: strikeQueryInd ? "500" : "100"
                });
                if (categoryStrike) params.set("strike", categoryStrike);
                if (parsedOptionQuery?.expiry) params.set("expiry", parsedOptionQuery.expiry);
                if (categoryType) params.set("type", categoryType);

                const response = await fetch(`/api/indstocks/options/search?${params.toString()}`);
                if (!response.ok) throw new Error(`HTTP ${response.status}`);
                const data = await response.json() as { results?: Record<string, unknown>[]; [key: string]: unknown };

			const resultsInd = Array.isArray(data.results)
				? data.results.map((item: Record<string, unknown>) => {

					const rawExpiry =
						String(item.expiry ?? "")
							.trim()
							.toUpperCase();

					const MONTH_ABBR = [
						"JAN","FEB","MAR","APR","MAY","JUN",
						"JUL","AUG","SEP","OCT","NOV","DEC"
					];

					let displayExpiry = rawExpiry;

					// Handle ISO format: "2026-10-06"
					const isoMatch =
						/^(\d{4})-(\d{2})-(\d{2})$/.exec(rawExpiry);

					if (isoMatch) {
						displayExpiry =
							`${isoMatch[3]}${MONTH_ABBR[Number(isoMatch[2]) - 1]}`;
					} else {
						// Handle MM/DD/YYYY format with optional time: "09/15/2026 14:00" or "09/15/2026"
						const slashMatch = /^(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(rawExpiry);
						if (slashMatch) {
							const month = Number(slashMatch[1]);
							const day = Number(slashMatch[2]);
							displayExpiry = `${String(day).padStart(2, "0")}${MONTH_ABBR[month - 1]}`;
						} else {
							// Handle spaced format "27 OCT" or "27 OCT 2026"
							const spacedMatch =
								/^(\d{1,2})\s+([A-Z]{3})(?:\s+\d{4})?$/.exec(rawExpiry);

							if (spacedMatch) {
								displayExpiry =
									`${String(Number(spacedMatch[1])).padStart(2, "0")}${spacedMatch[2]}`;
							} else {
								// Handle compact format "6OCT" or "06OCT"
								const compactMatch = /^(\d{1,2})([A-Z]{3})$/.exec(rawExpiry);
								if (compactMatch) {
									displayExpiry = `${String(Number(compactMatch[1])).padStart(2, "0")}${compactMatch[2]}`;
								}
							}
						}
					}

					const canonicalDisplayName = canonicalOptionDisplayName(item.underlying, item.expiry, item.strike, item.optionType) ||
					    `${canonicalOptionUnderlying(item.underlying)} ${displayExpiry} ${item.strike}${item.optionType}`;

					return {
						...brokerInstrumentMetadata(item),
						symbol: item.symbol,
						displayName: canonicalDisplayName,
						segment: item.segment,
						exchange: item.exchange,
						type: "OPTION",
						feedSource: "INDSTOCKS",
						expiry: item.expiry,
						strike: item.strike,
						optionType: item.optionType,
						underlying: item.underlying
					};
				})
				: [];

			// AJ FIX: nearest-expiry + exact-strike prioritization
			// for strike-number searches (same as Fyers).
			const normalizedResultsInd = resultsInd.map((item) =>
                normalizeSymbolSearchResult(item, "INDSTOCKS", "OPTION")
            );
            return prioritizeMcxExpiryResults(
                prioritizeStrikeResults(normalizedResultsInd, text),
                text
            );
            } else if (isDhan) {

                // AJ FIX: strike-number search (e.g. "72400 PE") —
                // extract the digits as the strike, use the remaining
                // text (or NIFTY) as the underlying, and pull a wide
                // chain so the exact strike + nearest expiry exist in
                // the result set before prioritization.
                const strikeQueryInd = text.match(/\d{3,6}/)?.[0];
                const underlyingTextInd =
                    text.replace(/\d{3,6}/g, "").replace(/\b(CE|PE)\b/gi, "").trim();

                const params = new URLSearchParams({
                    underlying: (parsedOptionQuery?.underlying || underlyingTextInd || "NIFTY").toUpperCase(),
                    limit: strikeQueryInd ? "500" : "100"
                });
                if (categoryStrike) params.set("strike", categoryStrike);
                if (parsedOptionQuery?.expiry) params.set("expiry", parsedOptionQuery.expiry);
                if (categoryType) params.set("type", categoryType);

                const response = await fetch(`/api/dhan/options/search?${params.toString()}`);
                if (!response.ok) throw new Error(`HTTP ${response.status}`);
                const data = await response.json() as { results?: Record<string, unknown>[]; [key: string]: unknown };

			const resultsInd = Array.isArray(data.results)
				? data.results.map((item: Record<string, unknown>) => {

					const rawExpiry =
						String(item.expiry ?? "")
							.trim()
							.toUpperCase();

					const MONTH_ABBR = [
						"JAN","FEB","MAR","APR","MAY","JUN",
						"JUL","AUG","SEP","OCT","NOV","DEC"
					];

					let displayExpiry = rawExpiry;

					// Handle ISO format: "2026-10-06"
					const isoMatch =
						/^(\d{4})-(\d{2})-(\d{2})$/.exec(rawExpiry);

					if (isoMatch) {
						displayExpiry =
							`${isoMatch[3]}${MONTH_ABBR[Number(isoMatch[2]) - 1]}`;
					} else {
						// Handle MM/DD/YYYY format with optional time: "09/15/2026 14:00" or "09/15/2026"
						const slashMatch = /^(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(rawExpiry);
						if (slashMatch) {
							const month = Number(slashMatch[1]);
							const day = Number(slashMatch[2]);
							displayExpiry = `${String(day).padStart(2, "0")}${MONTH_ABBR[month - 1]}`;
						} else {
							// Handle spaced format "27 OCT" or "27 OCT 2026"
							const spacedMatch =
								/^(\d{1,2})\s+([A-Z]{3})(?:\s+\d{4})?$/.exec(rawExpiry);

							if (spacedMatch) {
								displayExpiry =
									`${String(Number(spacedMatch[1])).padStart(2, "0")}${spacedMatch[2]}`;
							} else {
								// Handle compact format "6OCT" or "06OCT"
								const compactMatch = /^(\d{1,2})([A-Z]{3})$/.exec(rawExpiry);
								if (compactMatch) {
									displayExpiry = `${String(Number(compactMatch[1])).padStart(2, "0")}${compactMatch[2]}`;
								}
							}
						}
					}

					const canonicalDisplayName = canonicalOptionDisplayName(item.underlying, item.expiry, item.strike, item.optionType) ||
					    `${canonicalOptionUnderlying(item.underlying)} ${displayExpiry} ${item.strike}${item.optionType}`;

					return {
						...brokerInstrumentMetadata(item),
						symbol: item.symbol,
						displayName: canonicalDisplayName,
						segment: item.segment,
						exchange: item.exchange,
						type: "OPTION",
						feedSource: "DHAN",
						expiry: item.expiry,
						strike: item.strike,
						optionType: item.optionType,
						underlying: item.underlying
					};
				})
				: [];

			// AJ FIX: nearest-expiry + exact-strike prioritization
			// for strike-number searches (same as Fyers).
			const normalizedResultsInd = resultsInd.map((item) =>
                normalizeSymbolSearchResult(item, "DHAN", "OPTION")
            );
            return prioritizeMcxExpiryResults(
                prioritizeStrikeResults(normalizedResultsInd, text),
                text
            );
            }

            const response = await fetch(`/api/symbols/search?q=${encodeURIComponent(text)}`);
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            const data = await response.json() as { results?: Record<string, unknown>[]; [key: string]: unknown };

            return (Array.isArray(data.results) ? data.results : [])
                .map((row) => normalizeSymbolSearchResult(row))
                .filter((r) =>
                    ["CE", "PE", "OPTION"].includes(String(r.type ?? "").toUpperCase())
                );
        }

        //--------------------------------------------------
        // INDSTOCKS COMMODITY TAB — MCX contracts only.
        // Other broker datasources do not expose this tab.
        //--------------------------------------------------

        if (cat === "COMMODITY") {

            if (!isIndstocks) return [];

            const response = await fetch(
                `/api/indstocks/symbols/search?q=${encodeURIComponent(text)}&limit=200`
            );
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            const data = await response.json() as { results?: Record<string, unknown>[]; [key: string]: unknown };
            const allResults: SymbolSearchResult[] = Array.isArray(data.results)
                ? data.results.map((row) => normalizeSymbolSearchResult(row, "INDSTOCKS"))
                : [];

            return allResults.filter((r: SymbolSearchResult) =>
                String(r.type ?? "").toUpperCase() === "COMMODITY" ||
                String(r.exchange ?? "").toUpperCase() === "MCX"
            );
        }

        //--------------------------------------------------
        // STOCK / INDEX TABS — equity+index catalog, then
        // filtered client-side to the requested type.
        //--------------------------------------------------

        if (cat === "STOCK" || cat === "INDEX") {

            const url = fyers
                ? `/api/fyers/symbols/search?q=${encodeURIComponent(text)}`
                : isAliceBlue
                    ? `/api/aliceblue/symbols/search?q=${encodeURIComponent(text)}`
                    : isDhan ? `/api/dhan/symbols/search?q=${encodeURIComponent(text)}`
                    : isIndstocks
                        ? `/api/indstocks/symbols/search?q=${encodeURIComponent(text)}`
                        : isZerodha
                            ? `/api/zerodha/symbols/search?q=${encodeURIComponent(text)}`
                            : `/api/symbols/search?q=${encodeURIComponent(text)}`;

            const response = await fetch(url);
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            const data = await response.json() as { results?: Record<string, unknown>[]; [key: string]: unknown };

            const allResults: SymbolSearchResult[] = Array.isArray(data.results)
                ? data.results.map((row) => normalizeSymbolSearchResult(row))
                : [];

            // Only FYERS, AliceBlue and IndStocks have real separate
            // equity/index endpoints backing this filter. Other
            // datasources (Yahoo, Zerodha) don't — filtering strictly
            // there just hides valid results (e.g. NIFTY tagged
            // type:"INDEX" disappearing under the Stocks tab). Return
            // everything unfiltered for those.
            if (!fyers && !isAliceBlue && !isIndstocks && !isZerodha && !isDhan) {
                return dedupeBrokerSearchResults(allResults);
            }

            const wantType = cat === "STOCK" ? "EQUITY" : "INDEX";

            return dedupeBrokerSearchResults(allResults.filter(
                (r: SymbolSearchResult) => String(r.type ?? "").toUpperCase() === wantType
            ));
        }

        //--------------------------------------------------
        // ALL — option-shaped query goes to options search,
        // otherwise the general equity/index/Yahoo search.
        // (Same behavior as before category tabs existed.)
        //--------------------------------------------------

        // AJ FIX: strike-number searches (e.g., "22400", "22400 PE") should trigger option search
        const strikeOnlyQuery = text.match(/\d{3,6}/)?.[0];
        const optionQuery = (fyers || isAliceBlue || isIndstocks || isZerodha || isDhan) ? parseFyersOptionQuery(text) : null;

        if (optionQuery || strikeOnlyQuery) {

            const endpoint =
                fyers
                    ? "/api/fyers/options/search"
                    : isAliceBlue
                        ? "/api/aliceblue/options/search"
                        : isDhan ? "/api/dhan/options/search"
                        : isIndstocks
                            ? "/api/indstocks/options/search"
                            : "/api/zerodha/options/search";

            const feedSourceLabel =
                fyers ? "FYERS" : isAliceBlue ? "ALICEBLUE" : isIndstocks ? "INDSTOCKS" : isDhan ? "DHAN" : "ZERODHA";

            // AJ FIX: support strike-number searches in ALL tab (same as OPTIONS tab)
            const strikeQuery = text.match(/\d{3,6}/)?.[0];
            const underlyingText = strikeQuery
                ? text.replace(strikeQuery, "").replace(/\b(CE|PE)\b/gi, "").trim()
                : text.trim();

            const params = new URLSearchParams({
                underlying: (optionQuery?.underlying || underlyingText || "NIFTY").toUpperCase(),
                limit: strikeQuery ? "500" : "50"
            });

            if (optionQuery?.expiry) {
                params.set("expiry", optionQuery.expiry);
            }

            if (optionQuery?.strike) {
                params.set("strike", optionQuery.strike);
            }
            if (strikeQuery) {
                params.set("strike", optionQuery?.strike || strikeQuery);
            }

            if (optionQuery?.optionType) {
                params.set("type", optionQuery.optionType);
            }
            const requestedOptionType = text.match(/\b(CE|PE)\b/i)?.[1]?.toUpperCase();
            if (requestedOptionType) params.set("type", optionQuery?.optionType || requestedOptionType);

            // AJ_TERMINAL_ZERODHA_ALL_STRIKE_HINT_V1
            if (endpoint === "/api/zerodha/options/search" && strikeQuery) {
                params.set("strike", strikeQuery);
            }
            const response = await fetch(`${endpoint}?${params.toString()}`);
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            const data = await response.json() as { results?: Record<string, unknown>[]; [key: string]: unknown };

            const results: SymbolSearchResult[] = Array.isArray(data.results)
                ? data.results.map((item: Record<string, unknown>): SymbolSearchResult => {
                    // Format expiry as DDMMM (e.g., 06OCT)
                    const rawExpiry = String(item.expiry ?? "").trim().toUpperCase();
                    const MONTH_ABBR = ["JAN","FEB","MAR","APR","MAY","JUN","JUL","AUG","SEP","OCT","NOV","DEC"];

                    let displayExpiry = rawExpiry;

                    // Handle ISO format: "2026-10-06"
                    const isoMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(rawExpiry);
                    if (isoMatch) {
                        displayExpiry = `${isoMatch[3]}${MONTH_ABBR[Number(isoMatch[2]) - 1]}`;
                    } else {
                        // Handle MM/DD/YYYY format with optional time: "09/15/2026 14:00" or "09/15/2026"
                        const slashMatch = /^(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(rawExpiry);
                        if (slashMatch) {
                            const month = Number(slashMatch[1]);
                            const day = Number(slashMatch[2]);
                            displayExpiry = `${String(day).padStart(2, "0")}${MONTH_ABBR[month - 1]}`;
                        } else {
                            // Handle spaced format "27 OCT" or "27 OCT 2026"
                            const spacedMatch = /^(\d{1,2})\s+([A-Z]{3})(?:\s+\d{4})?$/.exec(rawExpiry);
                            if (spacedMatch) {
                                displayExpiry = `${String(Number(spacedMatch[1])).padStart(2, "0")}${spacedMatch[2]}`;
                            } else {
                                // Handle compact format "6OCT" or "06OCT"
                                const compactMatch = /^(\d{1,2})([A-Z]{3})$/.exec(rawExpiry);
                                if (compactMatch) {
                                    displayExpiry = `${String(Number(compactMatch[1])).padStart(2, "0")}${compactMatch[2]}`;
                                }
                            }
                        }
                    }

                    return normalizeSymbolSearchResult({
                        ...brokerInstrumentMetadata(item),
                        ...item,
                        displayName: canonicalOptionDisplayName(item.underlying, item.expiry, item.strike, item.optionType) || `${canonicalOptionUnderlying(item.underlying)} ${displayExpiry} ${item.strike}${item.optionType}`,
                    }, feedSourceLabel, "OPTION");
                })
                : [];

            // Prioritize by strike match and nearest expiry for strike searches
            const prioritized = prioritizeStrikeResults(dedupeBrokerSearchResults(results), text);
            return isIndstocks ? prioritizeMcxExpiryResults(prioritized, text) : prioritized;
        }

            const url = fyers
                ? `/api/fyers/symbols/search?q=${encodeURIComponent(text)}`
                : isAliceBlue
                    ? `/api/aliceblue/symbols/search?q=${encodeURIComponent(text)}`
                    : isDhan ? `/api/dhan/symbols/search?q=${encodeURIComponent(text)}`
                    : isIndstocks
                        ? `/api/indstocks/symbols/search?q=${encodeURIComponent(text)}`
                        : isZerodha
                            ? `/api/zerodha/symbols/search?q=${encodeURIComponent(text)}`
                            : `/api/symbols/search?q=${encodeURIComponent(text)}`;
			

        const response = await fetch(url);
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const data = await response.json() as { results?: Record<string, unknown>[]; [key: string]: unknown };

        const normalizedResults = Array.isArray(data.results)
            ? data.results.map((row) => normalizeSymbolSearchResult(row))
            : [];
        return dedupeBrokerSearchResults(normalizedResults);
    }

    //==================================================
    // SEARCH
    //==================================================

    useEffect(() => {
        const text = query.trim();
        const id = ++requestId.current;

        if (!text || !open) {
            // Defer reset to avoid synchronous state updates in an effect body.
            const resetTimer = window.setTimeout(() => {
                if (id === requestId.current) {
                    setResults([]);
                    setLoading(false);
                }
            }, 0);
            return () => window.clearTimeout(resetTimer);
        }

        const timer = window.setTimeout(async () => {
            try {
                setLoading(true);
                const mapped = await performSearch(category, text, isFyers);
                if (id !== requestId.current) return;
                setResults(mapped);
            } catch (error) {
                console.error("[SYMBOL SEARCH]", error);
                if (id === requestId.current) setResults([]);
            } finally {
                if (id === requestId.current) setLoading(false);
            }
        }, 250);

        return () => {
            window.clearTimeout(timer);
            if (requestId.current === id) requestId.current += 1;
        };
    // performSearch is a local dispatcher; its external inputs are listed below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [query, category, isFyers, isAliceBlue, isIndstocks, isZerodha, isDhan, open]);

    //==================================================
    // Select symbol
    //==================================================

    function selectSymbol(result: SymbolSearchResult) {
        const isOption =
            String(result.type ?? "").toUpperCase() === "OPTION" ||
            String(result.optionType ?? "").toUpperCase() === "CE" ||
            String(result.optionType ?? "").toUpperCase() === "PE";

		if (isOption) {
		
            const canonicalSymbol = canonicalOptionDisplayName(
                result.underlying, result.expiry, result.strike, result.optionType
            );
		
			const nativeSymbol = String(result.symbol ?? "").trim();
			lastSelectedRef.current = {
				symbol: nativeSymbol,
				displayName: canonicalSymbol
			};
		
			onChange(
				nativeSymbol,
				undefined,
				canonicalSymbol,
				{
                    exchange: result.exchange,
                    segment: result.segment,
                    feedSource: result.feedSource,
                    underlying: result.underlying,
					expiry: result.expiry,
					strike: result.strike,
					optionType: result.optionType,
					instrumentId: result.instrumentId === undefined ? result.tokenIdentifier : String(result.instrumentId),
					tokenIdentifier: result.tokenIdentifier,
					brokerSymbol: result.tradingSymbol || result.brokerSymbol || result.symbol,
					lotSize: result.lotSize,
					tickSize: result.tickSize,
					instrumentType: result.type,
				}
			);
		
		} else {
			const selectedNativeSymbol =
				String(result.symbol ?? "")
					.trim()
					.toUpperCase();
			// FYERS equity-master rows keep a bare searchable symbol for
			// option-underlying lookup and a separate, authoritative ticker
			// for chart/history requests. Indexes must use the latter, e.g.
			// NSE:NIFTY200-INDEX, instead of being rewritten as -EQ.
			const brokerSymbol =
				isFyers
					? String(result.symbolTicker || result.brokerSymbol || selectedNativeSymbol).trim().toUpperCase()
					: selectedNativeSymbol;
		
			const friendlyDisplayName =
				result.displayName || brokerSymbol;
		
			lastSelectedRef.current = {
				symbol: brokerSymbol,
				displayName: friendlyDisplayName
			};
		
			onChange(
				brokerSymbol,
				result.yahooSymbol || undefined,
				friendlyDisplayName,
				{
					exchange: result.exchange,
					feedSource: result.feedSource,
					segment: result.segment,
		
					// For FYERS, result.symbol is the authoritative
					// broker identity (e.g. ADANIENT, SBIN).
					//
					// Never fall back to companyName for FYERS because
					// the option resolver requires the broker underlying.
					underlying:
						isFyers
							? selectedNativeSymbol
							: result.underlying || result.displayName || brokerSymbol,
					instrumentId: result.instrumentId === undefined ? result.tokenIdentifier : String(result.instrumentId),
					tokenIdentifier: result.tokenIdentifier,
					brokerSymbol: result.tradingSymbol || result.brokerSymbol || result.symbol,
					lotSize: result.lotSize,
					tickSize: result.tickSize,
					instrumentType: result.type,
				}
			);
		}

		setQuery(
			isOption
				? lastSelectedRef.current?.displayName ||
				`${String(result.underlying ?? "").trim().toUpperCase()} ${Number(result.strike)} ${String(result.optionType ?? "").trim().toUpperCase()}`
				: result.displayName || result.symbol
		);

        setOpen(false);
        setResults([]);
    }
	
    function resultKey(result: SymbolSearchResult) {
        return `${result.exchange}:${result.symbol}:${result.expiry ?? ""}:${result.strike ?? ""}:${result.optionType ?? ""}`;
    }

    //==================================================
    // UI
    //==================================================

    return (
        <div style={{ position: "relative", height: 31, minWidth: 180, flexShrink: 0 }}>

            {/*==========================================
                COMPACT TOOLBAR INPUT + WATCHLIST QUICK-ADD
            ==========================================*/}

            <div style={{ display: "flex", alignItems: "center", gap: 4 }}>

				<input
					ref={toolbarInputRef}
					value={query}
					onChange={(e) => { setQuery(e.target.value); setOpen(true); }}
					onFocus={() => setOpen(true)}
					placeholder="Search symbol..."
                    autoComplete="off"
                    style={{
                        width: 180,
                        height: 31,
                        boxSizing: "border-box",
                        background: "var(--bg-input)",
                        color: "var(--text-primary)",
                        border: "1px solid var(--border-primary)",
                        borderRadius: 5,
                        padding: "0 8px",
                        fontSize: 13,
                        fontWeight: 700,
                        outline: "none"
                    }}
                />

                <button
                    title="Add current symbol to watchlist"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() =>
                        setWatchlistPopoverKey(
                            watchlistPopoverKey === "CURRENT" ? null : "CURRENT"
                        )
                    }
                    disabled={!value}
                    style={{
                        width: 31,
                        height: 31,
                        lineHeight: "20px",
                        textAlign: "center",
                        background: "var(--bg-panel-secondary)",
                        border: "1px solid var(--border-primary)",
                        borderRadius: 5,
                        color: value ? "var(--text-secondary)" : "var(--text-disabled)",
                        cursor: value ? "pointer" : "default",
                        fontSize: 14,
                        fontWeight: 700,
                        padding: 0
                    }}
                >
                    +
                </button>

                {watchlistPopoverKey === "CURRENT" && (
                    <WatchlistPopover
                        onPick={(tabIndex) => {
                            onAddToWatchlist?.(
                                {
                                    symbol: value,
                                    displayName: value,
                                    exchange: "",
                                    type: "",
                                    feedSource: datasource ?? ""
                                },
                                tabIndex
                            );
                            setWatchlistPopoverKey(null);
                        }}
                        onClose={() => setWatchlistPopoverKey(null)}
                    />
                )}

            </div>

            {/*==========================================
                MODAL
            ==========================================*/}

			{open && (
				<div
					onMouseDown={(e) => {
						if (e.target === e.currentTarget) {
							setOpen(false);
							setWatchlistPopoverKey(null);
						}
					}}
					style={{
						position: "fixed",
						inset: 0,
						zIndex: 2000000,
						pointerEvents: "auto",
					}}
				>
					<div
						onMouseDown={(e) => e.stopPropagation()}
						style={{
							position: "absolute",
							left: toolbarBounds?.left ?? 8,
							top: toolbarBounds?.top ?? 80,
							width: "min(480px, calc(100vw - 16px))",
							maxHeight: toolbarBounds?.maxHeight ?? 520,
							display: "flex",
							flexDirection: "column",
							background: "var(--bg-modal)",
							border: "1px solid var(--border-primary)",
							borderRadius: 6,
							boxShadow: "var(--shadow-heavy)",
							overflow: "hidden",
							pointerEvents: "auto",
						}}
					>

                        {/*---------- HEADER ----------*/}

                        <div style={{
                            display: "flex", alignItems: "center", justifyContent: "space-between",
                            padding: "12px 14px", borderBottom: "1px solid var(--border-primary)"
                        }}>
                            <div style={{ color: "var(--text-heading)", fontSize: 15, fontWeight: 700 }}>Search</div>
                            <button
                                onClick={() => setOpen(false)}
                                style={{ background: "transparent", border: "none", color: "var(--text-muted)", fontSize: 18, cursor: "pointer" }}
                            >
                                ✕
                            </button>
                        </div>

                        {/*---------- INPUT ----------*/}

                        <div style={{ padding: "10px 14px", borderBottom: "1px solid var(--border-primary)" }}>
                            <input
                                autoFocus
                                value={query}
                                onChange={(e) => setQuery(e.target.value)}
                                onKeyDown={(e) => { if (e.key === "Escape") setOpen(false); }}
                                placeholder="Type a symbol, e.g. RELIANCE, NIFTY, 24200 CE"
                                autoComplete="off"
                                style={{
                                    width: "100%", height: 34, boxSizing: "border-box",
                                    background: "var(--bg-input)", color: "var(--text-primary)", border: "1px solid var(--border-primary)",
                                    borderRadius: 4, padding: "0 10px", fontSize: 14, outline: "none"
                                }}
                            />
                        </div>

                        {/*---------- CATEGORY TABS ----------*/}

                        <div style={{
                            display: "flex", gap: 6, padding: "10px 14px",
                            borderBottom: "1px solid var(--border-primary)", flexWrap: "wrap"
                        }}>
                            {CATEGORIES.filter(({ key }) => key !== "COMMODITY" || isIndstocks).map(({ key, label }) => (
                                <button
                                    key={key}
                                    onClick={() => setCategory(key)}
                                    style={{
                                        padding: "5px 12px",
                                        borderRadius: 14,
                                        border: category === key ? "1px solid var(--success)" : "1px solid var(--border-primary)",
                                        background: category === key ? "var(--success-bg)" : "var(--bg-panel-secondary)",
                                        color: category === key ? "var(--success-text)" : "var(--text-secondary)",
                                        fontSize: 12, fontWeight: 700, cursor: "pointer"
                                    }}
                                >
                                    {label}
                                </button>
                            ))}

                            {UNAVAILABLE_CATEGORIES.map((label) => (
                                <button
                                    key={label}
                                    disabled
                                    title="Not available yet"
                                    style={{
                                        padding: "5px 12px", borderRadius: 14,
                                        border: "1px solid var(--border-subtle)", background: "var(--bg-panel-tertiary)",
                                        color: "var(--text-disabled)", fontSize: 12, fontWeight: 700, cursor: "not-allowed"
                                    }}
                                >
                                    {label}
                                </button>
                            ))}
                        </div>

                        {/*---------- RESULTS ----------*/}

                        <div style={{ overflowY: "auto", flex: 1 }}>

                            {loading && (
                                <div style={{ padding: 16, color: "var(--text-muted)", fontSize: 12 }}>Searching...</div>
                            )}

                            {!loading && !query.trim() && (
                                <div style={{ padding: 16, color: "var(--text-muted)", fontSize: 12 }}>
                                    Type a symbol to search.
                                </div>
                            )}

                            {!loading && query.trim() && results.length === 0 && (
                                <div style={{ padding: 16, color: "var(--text-muted)", fontSize: 12 }}>
                                    No results found.
                                </div>
                            )}

                            {!loading && results.map((result) => {

                                const key = resultKey(result);

                                return (
                                    <div
                                        key={key}
                                        style={{
                                            padding: "10px 14px", cursor: "pointer",
                                            borderBottom: "1px solid var(--border-subtle)",
                                            display: "flex", justifyContent: "space-between", alignItems: "flex-start"
                                        }}
                                    >
                                        <div
                                            onMouseDown={(e) => { e.preventDefault(); selectSymbol(result); }}
                                            style={{ flex: 1 }}
                                        >
                                            <div style={{ display: "flex", justifyContent: "space-between", gap: 10 }}>
                                                <div style={{ color: "var(--text-primary)", fontSize: 13, fontWeight: 700 }}>
                                                    {result.displayName || result.symbol}
                                                </div>
                                                <div style={{ color: "var(--text-muted)", fontSize: 10 }}>{result.type}</div>
                                            </div>

                                            <div style={{ color: "var(--text-secondary)", fontSize: 11, marginTop: 2 }}>
                                                {result.symbol} {" • "} {result.exchange}
                                            </div>

                                            {result.type === "OPTION" && (
                                                <div style={{ color: "var(--text-secondary)", fontSize: 10, marginTop: 3 }}>
                                                    {result.underlying} {" • "} {result.strike} {result.optionType}
                                                    {result.expiry ? ` • ${result.expiry}` : ""}
                                                </div>
                                            )}
                                        </div>

                                        <div style={{ position: "relative", marginLeft: 8 }}>
                                            <button
                                                onMouseDown={(e) => {
                                                    e.preventDefault();
                                                    e.stopPropagation();
                                                    setWatchlistPopoverKey(
                                                        watchlistPopoverKey === key ? null : key
                                                    );
                                                }}
                                                style={{
                                                    width: 31, height: 31, background: "var(--bg-panel-secondary)",
                                                    border: "1px solid var(--border-primary)", borderRadius: 5,
                                                    color: "var(--text-secondary)", cursor: "pointer", fontSize: 14, fontWeight: 700
                                                }}
                                            >
                                                +
                                            </button>

                                            {watchlistPopoverKey === key && (
                                                <WatchlistPopover
                                                    align="right"
                                                    onPick={(tabIndex) => {
                                                        onAddToWatchlist?.(result, tabIndex);
                                                        setWatchlistPopoverKey(null);
                                                    }}
                                                    onClose={() => setWatchlistPopoverKey(null)}
                                                />
                                            )}
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}

//==================================================
// WATCHLIST QUICK-ADD POPOVER — 4 fixed tabs
//==================================================

function WatchlistPopover({
    onPick,
    onClose,
    align = "left"
}: {
    onPick: (tabIndex: number) => void;
    onClose: () => void;
    align?: "left" | "right";
}) {

    return (
        <div
            onMouseDown={(e) => e.stopPropagation()}
            style={{
                position: "absolute",
                top: 26,
                [align]: 0,
                background: "var(--bg-dropdown)",
                border: "1px solid var(--border-primary)",
                borderRadius: 4,
                boxShadow: "var(--shadow)",
                zIndex: 2000002,
                minWidth: 130
            } as React.CSSProperties}
        >
            {WATCHLIST_TABS.map((label, index) => (
                <div
                    key={label}
                    onMouseDown={(e) => {
                        e.preventDefault();
                        onPick(index);
                        onClose();
                    }}
                    style={{
                        padding: "7px 10px",
                        fontSize: 12,
                        color: "var(--text-secondary)",
                        cursor: "pointer",
                        borderBottom:
                            index < WATCHLIST_TABS.length - 1
                                ? "1px solid var(--border-subtle)"
                                : "none"
                    }}
                >
                    {label}
                </div>
            ))}
        </div>
    );
}
