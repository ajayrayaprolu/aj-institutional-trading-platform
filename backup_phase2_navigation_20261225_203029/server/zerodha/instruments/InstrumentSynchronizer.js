//======================================================
// server/zerodha/instruments/InstrumentSynchronizer.js
// Zerodha -> SQLite synchronization
//======================================================

import {
    getInstrumentDatabase
}
from "./InstrumentDatabase.js";

import {
    initializeInstrumentCache,
    refreshInstrumentCache,
    getAllInstruments
}
from "./instruments.js";
import { scheduleDailyAt0830IST } from "../../utils/dailyIstScheduler.js";

//======================================================
// CONSTANTS
//======================================================

const REFRESH_INTERVAL_MS =
    30 * 60 * 1000;

//======================================================
// STATE
//======================================================

let refreshTimer = null;
let syncRunning = false;
let authenticatedRefreshScope = null;

// The instrument master is shared data, but Kite authorization is account-scoped.
// Only a scope established by a successful authenticated login may refresh it.
export function setInstrumentRefreshScope(scope) {
    const tenantId = String(scope?.tenantId ?? "").trim();
    const userId = String(scope?.userId ?? "").trim();
    const accountKey = String(scope?.accountKey ?? "primary").trim();

    if (!tenantId || !userId || !accountKey) {
        throw new Error("[ZERODHA MASTER] Complete authenticated account scope is required.");
    }

    authenticatedRefreshScope = {
        ...scope,
        tenantId,
        userId,
        accountKey
    };
}

//======================================================
// NORMALIZE EXPIRY
//======================================================

function normalizeExpiry(
    expiry
) {

    if (!expiry) {
        return null;
    }

    const value =
        String(expiry).trim();

    if (!value) {
        return null;
    }

    return value;
}

//======================================================
// ACTIVE STATUS
//======================================================

function isActiveInstrument(
    instrument
) {

    const expiry =
        normalizeExpiry(
            instrument.expiry
        );

    // Equities / indices without expiry
    if (!expiry) {
        return true;
    }

    const expiryDate =
        new Date(expiry);

    if (
        Number.isNaN(
            expiryDate.getTime()
        )
    ) {
        return true;
    }

    const today =
        new Date();

    today.setHours(
        0,
        0,
        0,
        0
    );

    expiryDate.setHours(
        0,
        0,
        0,
        0
    );

    return expiryDate >= today;
}

//======================================================
// OPTION TYPE
//======================================================

function getOptionType(
    instrument
) {

    const type =
        String(
            instrument.instrument_type ?? ""
        ).toUpperCase();

    if (type === "CE" || type === "PE") {
        return type;
    }

    const tradingSymbol =
        String(
            instrument.tradingsymbol ?? ""
        ).toUpperCase();

    if (
        tradingSymbol.endsWith("CE")
    ) {
        return "CE";
    }

    if (
        tradingSymbol.endsWith("PE")
    ) {
        return "PE";
    }

    return null;
}

//======================================================
// SYMBOL
//======================================================

function getSymbol(
    instrument
) {

    return (
        instrument.tradingsymbol
        ||
        instrument.name
        ||
        ""
    );
}

//======================================================
// UPSERT
//======================================================

function upsertInstruments(
    instruments
) {

    const db =
        getInstrumentDatabase();

    //--------------------------------------------------
    // Existing Zerodha records become inactive first.
    // Current successful master download reactivates
    // valid records below.
    //--------------------------------------------------

    db.prepare(`
        UPDATE instruments
        SET
            active_status = 0,
            last_updated = CURRENT_TIMESTAMP
        WHERE feed_source = 'zerodha'
    `).run();

    //--------------------------------------------------
    // UPSERT
    //--------------------------------------------------

    const statement =
        db.prepare(`
            INSERT INTO instruments (

                exchange,
                segment,
                symbol,
                trading_symbol,
                display_name,
                instrument_type,
                expiry,
                strike,
                option_type,
                underlying,
                token_identifier,
                lot_size,
                tick_size,
                feed_source,
                active_status,
                last_updated

            )
            VALUES (

                @exchange,
                @segment,
                @symbol,
                @trading_symbol,
                @display_name,
                @instrument_type,
                @expiry,
                @strike,
                @option_type,
                @underlying,
                @token_identifier,
                @lot_size,
                @tick_size,
                'zerodha',
                @active_status,
                CURRENT_TIMESTAMP

            )

            ON CONFLICT (
                exchange,
                segment,
                trading_symbol,
                feed_source
            )

            DO UPDATE SET

                symbol =
                    excluded.symbol,

                display_name =
                    excluded.display_name,

                instrument_type =
                    excluded.instrument_type,

                expiry =
                    excluded.expiry,

                strike =
                    excluded.strike,

                option_type =
                    excluded.option_type,

                underlying =
                    excluded.underlying,

                token_identifier =
                    excluded.token_identifier,

                lot_size =
                    CASE
                        WHEN excluded.lot_size > 0 THEN excluded.lot_size
                        ELSE instruments.lot_size
                    END,

                tick_size =
                    excluded.tick_size,

                active_status =
                    excluded.active_status,

                last_updated =
                    CURRENT_TIMESTAMP
        `);

    const transaction =
        db.transaction(
            items => {

                for (
                    const instrument
                    of items
                ) {

                    statement.run({

                        exchange:
                            instrument.exchange
                            ?? "",

                        segment:
                            instrument.segment
                            ?? "",

                        symbol:
                            getSymbol(
                                instrument
                            ),

                        trading_symbol:
                            instrument.tradingsymbol
                            ?? "",

                        display_name:
                            instrument.name
                            ?? null,

                        instrument_type:
                            instrument.instrument_type
                            ?? null,

                        expiry:
                            normalizeExpiry(
                                instrument.expiry
                            ),

                        strike:
                            instrument.strike == null
                                ? null
                                : Number(
                                    instrument.strike
                                ),

                        option_type:
                            getOptionType(
                                instrument
                            ),

                        underlying:
                            instrument.name
                            ?? null,

                        token_identifier:
                            instrument.instrument_token == null
                                ? null
                                : String(
                                    instrument.instrument_token
                                ),

                        lot_size:
                            Number(instrument.lot_size) || 0,

                        tick_size:
                            Number(instrument.tick_size) || 0,

                        active_status:
                            isActiveInstrument(
                                instrument
                            )
                                ? 1
                                : 0

                    });

                }

            }
        );

    transaction(
        instruments
    );

    return instruments.length;
}

//======================================================
// SYNCHRONIZE EXISTING CACHE
//======================================================

export function synchronizeInstrumentMaster() {

    const instruments =
        getAllInstruments();

    if (
        !Array.isArray(
            instruments
        ) ||
        instruments.length === 0
    ) {

        console.warn(
            "[MASTER CONTRACT DATABSE SYNC]",
            "No Zerodha Master contract Database available."
        );

        return 0;
    }

    const count =
        upsertInstruments(
            instruments
        );

    console.log(
        "[MASTER CONTRACT DATABASE SYNC]",
        "SQLite synchronized:",
        count
    );

    return count;
}

//======================================================
// INITIAL LOAD
//======================================================

export async function initializeInstrumentSynchronizer() {

    if (syncRunning) {
        return;
    }

    syncRunning = true;

    try {

        await initializeInstrumentCache();

        // A non-empty SQLite cache is not necessarily healthy: older or
        // incomplete masters can contain active CE/PE contracts with lot_size=0.
        // Refresh once at startup when that condition is detected.
        const hasMissingOptionLotSize = getAllInstruments().some(instrument => {
            const optionType = getOptionType(instrument);
            if (optionType !== "CE" && optionType !== "PE") return false;
            if (instrument.active_status === 0 || !isActiveInstrument(instrument)) return false;
            const lotSize = Number(instrument.lot_size);
            return !Number.isInteger(lotSize) || lotSize <= 0;
        });

        if (hasMissingOptionLotSize && authenticatedRefreshScope) {
            console.warn(
                "[MASTER CONTRACT DATABASE SYNC]",
                "Active option contracts refreshing."
            );
            try {
                const refreshed = await refreshInstrumentCache(authenticatedRefreshScope);
                if (!Array.isArray(refreshed) || refreshed.length === 0) {
                    throw new Error("Zerodha returned an empty instrument master.");
                }
            } catch (refreshError) {
                console.error(
                    "[MASTER CONTRACT DATABASE SYNC] Lot-size repair refresh failed; retaining the existing cache:",
                    refreshError?.message
                );
            }
        } else if (hasMissingOptionLotSize) {
            console.warn(
                "[MASTER CONTRACT DATABASE SYNC]",
                "Options Lot-size refreshing."
            );
        }

        synchronizeInstrumentMaster();

    }

    catch (error) {

        console.error(
            "[MASTER CONTRACT DATABASE SYNC] Initialization failed:",
            error?.message
        );

    }

    finally {

        syncRunning = false;

    }
}

//======================================================
// REFRESH
//======================================================

export async function refreshInstrumentMaster() {

    if (syncRunning) {
        return;
    }

    const scope = authenticatedRefreshScope;
    if (!scope) {
        console.info("[MASTER CONTRACT DATABASE SYNC] Daily refresh skipped: no authenticated Zerodha account scope is available.");
        return;
    }

    syncRunning = true;

    try {

        console.log(
            "[MASTER CONTRACT DATABASE SYNC]",
            "Refreshing Zerodha master contract database..."
        );

        await refreshInstrumentCache(scope);

        synchronizeInstrumentMaster();

    }

    catch (error) {

        console.error(
            "[MASTER CONTRACT DATABASE SYNC] Refresh failed:",
            error?.message
        );

    }

    finally {

        syncRunning = false;

    }
}

//======================================================
// START AUTOMATIC REFRESH
//======================================================

export function startInstrumentSynchronization() {
    if (refreshTimer) return;

    refreshTimer = scheduleDailyAt0830IST(async () => {
        await refreshInstrumentMaster();
    });

    console.log("[MASTER CONTRACT DATABASE SYNC] Daily refresh scheduled for 08:30 IST.");
}

//======================================================
// STOP
//======================================================

export function stopInstrumentSynchronization() {
    if (refreshTimer) {
        refreshTimer();
        refreshTimer = null;
    }
}
