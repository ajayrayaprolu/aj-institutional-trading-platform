/****************************************************************
 * server/feeds/OptionContractResolver.ts
 *
 * Canonical option identity -> datasource-specific contract resolver.
 * | Layer                    | Responsibility                                                   |
 * | ------------------------ | ---------------------------------------------------------------- |
 * | `OptionContractResolver` | Canonical option identity                                        |
 * | `AJDecisionEngine`       | Recommendation/decision only                                     |
 * | `ChartWindow`            | Carry canonical metadata; no broker-specific option construction |
 * | `SymbolSelector`         | Search/display → canonical metadata                              |
 * | `FYERS adapter`          | Canonical → FYERS native symbol                                  |
 * | `INDSTOCKS adapter`      | Canonical → exchange/securityId                                  |
 * | `AliceBlue adapter`      | Canonical → exchange|token                                       |
 * | `WebSocket`              | Subscribe using resolved native instrument                       |
 * | `History`                | Request using resolved native instrument                         |
 * 
 *
 * IMPORTANT:
 * - This file does NOT construct broker option symbols.
 * - Existing datasource masters remain authoritative.
 * - FYERS resolves through getFyersOptionContract().
 * - Alice Blue resolves through searchAliceBlueOptions().
 * - INDstocks resolves through searchIndstocksOptions().
 * - Yahoo/Binance do not receive synthetic option symbols.
 *	Yahoo/Binance + option
 *        ↓
 *	unsupported
 *        ↓
 *	NO SYNTHETIC SYMBOL
 *
 *                       Current                                                                  Future
 * ****************************************************************************************************************
 *                        UI / Watchlist / Search                                              Canonical Option                            
 *                                  │                                                         {
 *                                  ▼                                                           underlying: "NIFTY",
 *                     Canonical option identity                                                expiry: ...,
 *                  underlying + expiry + strike + CE/PE                                        strike: 23400,
 *                                  │                                                           optionType: "CE"
 *                                  ▼                                                         }
 *                    datasource-specific resolver                                                      │  
 *                                  │                                                                   ▼
 *             ┌────────────────────┼────────────────────┐                                    CanonicalSymbolResolution
 *             ▼                    ▼                    ▼ 								(server/feeds/OptionContractResolver)
 *          FYERS               AliceBlue            INDstocks                                          │
 *             │                    │                    │                      				datasource switch
 *      symbolMaster.js       symbolMaster.js     symbolMaster.js              	   ┌─────────────-──────┼────────────────────┐ 
 *             │                    │                    │                         ▼                    ▼                    ▼
 *			   ▼                    ▼                    ▼                       FYERS             AliceBlue            INDstocks
 *      native FYERS symbol   native contract       exchange/securityId            │                    │                    │         
 *                                                                         	       ▼                    ▼                    ▼
 *																			 existing master         existing master      existing master
 *                                                                           native symbol           token/symbol          securityId         								
 *********************************************************************************************************************************************/   

import {
    getFyersOptionContract
} from "../fyers/symbolMaster.js";

import {
    searchAliceBlueOptions
} from "../aliceblue/symbolMaster.js";

import {
    searchIndstocksOptions
} from "../indstocks/symbolMaster.js";
import {
    searchDhanOptions
} from "../dhan/symbolMaster.js";

import { getAllInstruments as getZerodhaInstruments } from "../zerodha/instruments/instruments.js";

import {
    resolveDeltaOptionContract,
    isDeltaDatasource
} from "../deltaexchange/DeltaOptionResolver.ts";

export type OptionDatasource =
    | "FYERS"
    | "ALICEBLUE"
    | "INDSTOCKS"
    | "DHAN"
    | "YAHOO"
    | "BINANCE"
    | string;

export type OptionType =
    | "CE"
    | "PE";

export interface OptionContractIdentity {
    underlying: string;
    expiry: string;
    strike: number;
    optionType: OptionType;
    exchange?: string;
}

export interface ResolvedOptionContract {
    datasource: string;
    canonical: OptionContractIdentity;

    symbol?: string;
    tradingSymbol?: string;
    token?: string | number;
    securityId?: string | number;

    exchange?: string;
    segment?: string;

    lotSize?: number;
    tickSize?: number;

    raw?: unknown;
}

function normalizeDatasource(
    datasource: string
): string {
    return String(datasource ?? "")
        .trim()
        .toUpperCase();
}

function normalizeOptionType(
    optionType: string
): OptionType | null {
    const value =
        String(optionType ?? "")
            .trim()
            .toUpperCase();

    if (value === "CE") {
        return "CE";
    }

    if (value === "PE") {
        return "PE";
    }

    return null;
}

function canonicalDate(value: unknown): string {
    const raw = String(value ?? "").trim().toUpperCase();
    let match = raw.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
    if (match) return `${match[1]}-${String(Number(match[2])).padStart(2, "0")}-${String(Number(match[3])).padStart(2, "0")}`;
    match = raw.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})/);
    if (match) {
        const a = Number(match[1]), b = Number(match[2]), y = match[3];
        const month = a > 12 ? b : a;
        const day = a > 12 ? a : b;
        if (month >= 1 && month <= 12 && day >= 1 && day <= 31) return `${y}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    }
    match = raw.match(/^(\d{1,2})\s*[- ]?(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)\s*[- ]?(\d{2,4})$/);
    if (match) {
        const months = ["JAN","FEB","MAR","APR","MAY","JUN","JUL","AUG","SEP","OCT","NOV","DEC"];
        let year = Number(match[3]); if (year < 100) year += 2000;
        return `${year}-${String(months.indexOf(match[2]) + 1).padStart(2, "0")}-${String(Number(match[1])).padStart(2, "0")}`;
    }
    if (/^\d{1,2}\s*[- ]?(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)$/.test(raw)) return "";
    const parsed = Date.parse(raw);
    return Number.isFinite(parsed) ? new Date(parsed).toISOString().slice(0, 10) : "";
}

function isYearlessExpiryMatch(requested: unknown, actualDate: string): boolean {
    const match = String(requested ?? "").trim().toUpperCase().match(
        /^(\d{1,2})\s*[- ]?(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)$/
    );
    if (!match || !actualDate) return false;
    const months = ["JAN","FEB","MAR","APR","MAY","JUN","JUL","AUG","SEP","OCT","NOV","DEC"];
    const month = String(months.indexOf(match[2]) + 1).padStart(2, "0");
    const day = String(Number(match[1])).padStart(2, "0");
    const todayParts = new Intl.DateTimeFormat("en-CA", {
        timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit"
    }).formatToParts(new Date());
    const today = `${todayParts.find(part => part.type === "year")?.value}-${todayParts.find(part => part.type === "month")?.value}-${todayParts.find(part => part.type === "day")?.value}`;
    return actualDate.slice(5) === `${month}-${day}` && actualDate >= today;
}

function compactUnderlying(value: unknown): string {
    const key = String(value ?? "").toUpperCase().replace(/^(NSE|NFO|BSE|BFO)[:_]/, "").replace(/[^A-Z0-9]/g, "");
    if (key === "NIFTY50") return "NIFTY";
    if (key === "NIFTYBANK") return "BANKNIFTY";
    return key;
}

function exactContractMatch(contract: Record<string, unknown>, canonical: OptionContractIdentity): boolean {
    if (!contract) return false;
    const side = String(contract.optionType ?? contract.option_type ?? contract.optiontype ?? contract.right ?? contract.instrument_type ?? "").toUpperCase();
    const strike = Number(contract.strike ?? contract.strikePrice ?? contract.strike_price);
    const expiry = canonicalDate(contract.expiry ?? contract.expiryDate ?? contract.expiry_date);
    const expectedExpiry = canonicalDate(canonical.expiry);
    const rawExchange = String(contract.exchange ?? contract.exchangeSegment ?? contract.exchange_segment ?? "").toUpperCase();
    const segmentText = String(contract.segment ?? contract.exchangeSegment ?? contract.exchange_segment ?? "").toUpperCase();
    const isOptionRow = side === "CE" || side === "PE";
    const exchange = rawExchange === "NSE" && (/FO|OPT|DERIV/.test(segmentText) || segmentText === "D" || isOptionRow) ? "NFO"
        : rawExchange === "BSE" && (/FO|OPT|DERIV/.test(segmentText) || segmentText === "D" || isOptionRow) ? "BFO"
        : rawExchange;
    const expectedExchange = String(canonical.exchange ?? "").toUpperCase();
    const underlyingCandidates = [
        contract.underlying, contract.underlyingSymbol, contract.underlying_symbol,
        contract.name, contract.symbol, contract.symbolTicker, contract.tradingSymbol,
        contract.tradingsymbol, contract.customSymbol, contract.custom_symbol, contract.formattedName
    ];
    const underlyingOk = underlyingCandidates.some(value => {
        const candidate = compactUnderlying(value);
        const root = compactUnderlying(canonical.underlying);
        const rawName = String(value ?? "").trim().toUpperCase().replace(/^(NSE|NFO|BSE|BFO)[:_]/, "");
        const leadingName = compactUnderlying(rawName.split(/[\s-]/, 1)[0]);
        return candidate === root ||
            leadingName === root ||
            (root === "NIFTY" && candidate === "NIFTY50") ||
            (root === "BANKNIFTY" && candidate === "BANKNIFTY") ||
            (candidate.startsWith(root) && /\d{1,2}(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)/.test(candidate));
    });
    return underlyingOk && side === canonical.optionType &&
        Number.isFinite(strike) && strike === canonical.strike &&
        (expectedExpiry ? expiry === expectedExpiry : isYearlessExpiryMatch(canonical.expiry, expiry)) &&
        Boolean(expectedExchange) && exchange === expectedExchange;
}

function normalizeIdentity(
    input: OptionContractIdentity
): OptionContractIdentity | null {
    const underlying =
        String(input?.underlying ?? "")
            .trim()
            .toUpperCase();

    const expiry =
        String(input?.expiry ?? "")
            .trim();

    const strike =
        Number(input?.strike);

    const optionType =
        normalizeOptionType(
            input?.optionType
        );

    if (
        !underlying ||
        !expiry ||
        !Number.isFinite(strike) ||
        strike <= 0 ||
        !optionType
    ) {
        return null;
    }

    const suppliedExchange = String((input as OptionContractIdentity & { exchange?: string })?.exchange ?? "")
        .trim()
        .toUpperCase();
    const exchange = suppliedExchange || (/^(SENSEX|BANKEX)$/i.test(underlying) ? "BFO" : "NFO");

    return {
        underlying,
        expiry,
        strike,
        optionType,
        ...(exchange ? { exchange } : {})
    };
}

/**
 * Resolve one canonical option identity using the existing
 * datasource-specific contract master.
 */
export function resolveOptionContract(
    datasource: OptionDatasource,
    input: OptionContractIdentity
): ResolvedOptionContract | null {
    const canonical =
        normalizeIdentity(input);

    if (!canonical) {
        return null;
    }

    const provider =
        normalizeDatasource(datasource);

    //==================================================
    // ZERODHA — resolve only from the downloaded Kite instrument master.
    // Never synthesize a trading symbol or guess lot/tick metadata.
    //==================================================
    if (provider === "ZERODHA") {
        const expiryKey = canonicalDate;
        const underlyingAliases: Record<string, string[]> = {
            NIFTY: ["NIFTY", "NIFTY 50", "NIFTY50"],
            BANKNIFTY: ["BANKNIFTY", "NIFTY BANK", "BANK NIFTY"],
            SENSEX: ["SENSEX", "BSE SENSEX"]
        };
        const aliases = underlyingAliases[canonical.underlying] ?? [canonical.underlying];
        const rows = getZerodhaInstruments();
        const contract = rows.find((row: Record<string, unknown>) =>
            aliases.includes(String(row.name ?? row.underlying ?? "").trim().toUpperCase()) &&
            ["CE", "PE"].includes(String(row.instrument_type ?? "").toUpperCase()) &&
            String(row.instrument_type).toUpperCase() === canonical.optionType &&
            Number(row.strike) === canonical.strike &&
            expiryKey(row.expiry) === expiryKey(canonical.expiry) &&
            (!canonical.exchange || String(row.exchange ?? "").toUpperCase() === canonical.exchange)
        ) as Record<string, unknown> | undefined;
        if (!contract) return null;
        const lotSize = Number(contract.lot_size);
        const tickSize = Number(contract.tick_size);
        const token = Number(contract.instrument_token);
        // Reject incomplete master rows: contract identity alone is insufficient
        // for risk sizing and valid price rounding.
        if (!contract.tradingsymbol || !Number.isFinite(token) || token <= 0 ||
            !Number.isFinite(lotSize) || lotSize <= 0 ||
            !Number.isFinite(tickSize) || tickSize <= 0) return null;
        return {
            datasource: "ZERODHA",
            canonical,
            symbol: String(contract.tradingsymbol),
            tradingSymbol: String(contract.tradingsymbol),
            token,
            exchange: String(contract.exchange ?? ""),
            segment: String(contract.segment ?? ""),
            lotSize,
            tickSize,
            raw: contract
        };
    }

    //==================================================
    // FYERS
    //==================================================
    //
    // NEVER construct:
    // NSE:NIFTY15SEP23100PE-EQ
    //
    // The FYERS option master owns the native symbol.
    //==================================================

    if (provider === "FYERS") {
        const contract =
            getFyersOptionContract({
                underlying:
                    canonical.underlying,
                expiry:
                    canonical.expiry,
                strike:
                    canonical.strike,
                optionType:
                    canonical.optionType
            });

        if (!contract || !exactContractMatch(contract, canonical)) {
            return null;
        }

        return {
            datasource: provider,
            canonical,

            symbol:
                contract.symbolTicker,

            tradingSymbol:
                contract.symbolTicker,

            exchange:
                contract.exchange,

            segment:
                contract.segment,

            lotSize:
                contract.lotSize,

            tickSize:
                contract.tickSize,

            raw: contract
        };
    }

    //==================================================
    // ALICE BLUE
    //==================================================

    if (
        provider === "ALICEBLUE" ||
        provider === "ALICE BLUE"
    ) {
        const matches =
            searchAliceBlueOptions({
                underlying:
                    canonical.underlying,
                expiry:
                    canonical.expiry,
                strike:
                    canonical.strike,
                optionType:
                    canonical.optionType,
                limit: 5
            });

        const contract =
            Array.isArray(matches)
                ? matches.find((candidate: Record<string, unknown>) => exactContractMatch(candidate, canonical))
                : null;

        if (!contract) {
            return null;
        }

        return {
            datasource: provider,
            canonical,

            symbol:
                contract.symbol ??
                contract.formattedName,

            tradingSymbol:
                contract.tradingSymbol ??
                contract.trading_symbol ??
                contract.formattedName,

            token:
                contract.token,

            exchange:
                contract.exchange,

            segment:
                contract.exchangeSegment,

            lotSize:
                contract.lotSize,

            tickSize:
                contract.tickSize,

            raw: contract
        };
    }

    //==================================================
    // INDSTOCKS
    //==================================================

    //==================================================
    // INDSTOCKS
    //==================================================

    if (provider === "INDSTOCKS") {

        const matches =
            searchIndstocksOptions({
                underlying: canonical.underlying,
                expiry: canonical.expiry,
                strike: canonical.strike,
                optionType: canonical.optionType,
                exchange: canonical.exchange === "NFO" ? "NSE" : canonical.exchange === "BFO" ? "BSE" : canonical.exchange,
                limit: 5
            });

        const contract =
            Array.isArray(matches)
                ? matches.find((candidate: Record<string, unknown>) => exactContractMatch(candidate, canonical))
                : null;

        if (!contract) {
            return null;
        }

        return {
            datasource: provider,
            canonical,

            symbol:
                `${contract.exchange}_${contract.securityId}`,

            tradingSymbol:
                contract.tradingSymbol,

            token:
                contract.securityId,

            securityId:
                contract.securityId,

            exchange:
                contract.exchange,

            segment:
                contract.segment,

            lotSize:
                contract.lotSize,

            tickSize:
                contract.tickSize,

            raw:
                contract
        };
    } else if (provider === "DHAN") {

        const matches =
            searchDhanOptions({
                underlying: canonical.underlying,
                expiry: canonical.expiry,
                strike: canonical.strike,
                optionType: canonical.optionType,
                exchange: canonical.exchange,
                limit: 5
            });

        const contract =
            Array.isArray(matches)
                ? matches.find((candidate: Record<string, unknown>) => exactContractMatch(candidate, canonical))
                : null;

        if (!contract) {
            return null;
        }

        return {
            datasource: provider,
            canonical,

            symbol:
                `${contract.exchange}_${contract.securityId}`,

            tradingSymbol:
                contract.tradingSymbol,

            token:
                contract.securityId,

            securityId:
                contract.securityId,

            exchange:
                contract.exchange,

            segment:
                contract.segment,

            lotSize:
                contract.lotSize,

            tickSize:
                contract.tickSize,

            raw:
                contract
        };
    }

    //==================================================
    // YAHOO / BINANCE
    //==================================================
    //
    // These feeds do not get synthetic broker option
    // symbols. Returning null makes unsupported option
    // capability explicit instead of generating a bad
    // symbol.
    //==================================================

    if (
        provider === "YAHOO" ||
        provider === "BINANCE"
    ) {
        return null;
    }

    // Unknown datasource:
    // do not guess a symbol format.
    return null;
}

/**
 * Convenience capability check.
 *
 * This deliberately reports only whether this resolver
 * knows how to resolve options for the datasource.
 */
export function supportsOptionContracts(
    datasource: OptionDatasource
): boolean {
    const provider =
        normalizeDatasource(datasource);

    return (
        provider === "ZERODHA" ||
        provider === "FYERS" ||
        provider === "ALICEBLUE" ||
        provider === "ALICE BLUE" ||
        provider === "INDSTOCKS" ||
        provider === "DHAN" ||
        isDeltaDatasource(provider)
    );
}

/**
 * v2 (async) resolver. Delta Exchange keeps its option master on the
 * server (GET /v2/products), so resolving it needs an await - callers
 * that can await should use this; the sync resolveOptionContract above
 * keeps working unchanged for every existing datasource.
 *
 * Delta resolves through the downloaded product master; everything
 * else falls through to the original sync resolution.
 */
export async function resolveOptionContractAsync(
    datasource: OptionDatasource,
    input: OptionContractIdentity
): Promise<ResolvedOptionContract | null> {

    const provider =
        normalizeDatasource(datasource);

    if (isDeltaDatasource(provider)) {
        const contract = await resolveDeltaOptionContract({
            underlying: input.underlying,
            expiry: input.expiry,
            strike: input.strike,
            optionType: input.optionType
        });

        if (!contract) {
            return null;
        }

        return {
            datasource: "DELTAEXCHANGE",
            canonical: normalizeIdentity(input),
            ...contract
        } as ResolvedOptionContract;
    }

    return resolveOptionContract(datasource, input);
}
