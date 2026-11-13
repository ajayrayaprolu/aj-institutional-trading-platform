//=========================================
// server/fyers/FyersCandleDatabase.js
//==========================================
import fs from "fs";
import path from "path";
import Database from "better-sqlite3";

const DATA_DIR = path.resolve(
    process.cwd(),
    "server",
    "fyers",
    "data"
);

const DATABASE_FILE = path.join(
    DATA_DIR,
    "fyers-candle-cache.db"
);

const RETENTION_DAYS =
    Math.max(
        1,
        Number(
            process.env.FYERS_CANDLE_RETENTION_DAYS ?? 31
        ) || 31
    );

const RETENTION_SECONDS =
    RETENTION_DAYS * 24 * 60 * 60;

let db = null;
let cleanupTimer = null;

function initialize() {

    if (db) {
        return db;
    }

    fs.mkdirSync(DATA_DIR, { recursive: true });

    db = new Database(DATABASE_FILE);

    db.pragma("journal_mode = WAL");
    db.pragma("synchronous = NORMAL");
    db.pragma("busy_timeout = 5000");

    db.exec(`
        CREATE TABLE IF NOT EXISTS candles (
            symbol TEXT NOT NULL,
            resolution TEXT NOT NULL,
            timestamp INTEGER NOT NULL,

            open REAL NOT NULL,
            high REAL NOT NULL,
            low REAL NOT NULL,
            close REAL NOT NULL,
            volume REAL NOT NULL DEFAULT 0,
            oi REAL,

            created_at INTEGER NOT NULL,

            PRIMARY KEY (
                symbol,
                resolution,
                timestamp
            )
        );

        CREATE INDEX IF NOT EXISTS idx_fyers_candles_lookup
        ON candles(symbol, resolution, timestamp);

        CREATE INDEX IF NOT EXISTS idx_fyers_candles_timestamp
        ON candles(timestamp);
    `);

    cleanupOldCandles();

    cleanupTimer = setInterval(() => {
        try {
            cleanupOldCandles();
        }
        catch (error) {
            console.error(
                "[FYERS CANDLE DB] Retention cleanup failed:",
                error?.message ?? error
            );
        }
    }, 60 * 60 * 1000);

    if (cleanupTimer.unref) {
        cleanupTimer.unref();
    }

    console.log(
        "[FYERS CANDLE DB] SQLite initialized:",
//        DATABASE_FILE,
        "retentionDays:",
        RETENTION_DAYS
    );

    return db;
}

export function getFyersCandleDatabase() {
    return initialize();
}

export function upsertCandles(symbol, resolution, candles) {

    if (
        !symbol ||
        !resolution ||
        !Array.isArray(candles) ||
        candles.length === 0
    ) {
        return 0;
    }

    const database = initialize();
    const now = Math.floor(Date.now() / 1000);

    const insert = database.prepare(`
        INSERT INTO candles (
            symbol,
            resolution,
            timestamp,
            open,
            high,
            low,
            close,
            volume,
            oi,
            created_at
        )
        VALUES (
            @symbol,
            @resolution,
            @timestamp,
            @open,
            @high,
            @low,
            @close,
            @volume,
            @oi,
            @created_at
        )
        ON CONFLICT(symbol, resolution, timestamp)
        DO UPDATE SET
            open = excluded.open,
            high = excluded.high,
            low = excluded.low,
            close = excluded.close,
            volume = excluded.volume,
            oi = excluded.oi,
            created_at = excluded.created_at
    `);

    const transaction = database.transaction(rows => {

        for (const candle of rows) {

            const timestamp =
                Number(candle?.time);

            if (!Number.isFinite(timestamp)) {
                continue;
            }

            insert.run({
                symbol:
                    String(symbol).trim().toUpperCase(),
                resolution:
                    String(resolution).trim(),
                timestamp,
                open: Number(candle.open),
                high: Number(candle.high),
                low: Number(candle.low),
                close: Number(candle.close),
                volume: Number(candle.volume ?? 0),
                oi:
                    candle.oi === undefined || candle.oi === null
                        ? null
                        : Number(candle.oi),
                created_at: now
            });
        }
    });

    transaction(candles);
    return candles.length;
}

export function getCandles(
    symbol,
    resolution,
    rangeFrom,
    rangeTo
) {

    const rows =
        initialize()
            .prepare(`
                SELECT
                    timestamp,
                    open,
                    high,
                    low,
                    close,
                    volume,
                    oi
                FROM candles
                WHERE symbol = ?
                  AND resolution = ?
                  AND timestamp BETWEEN ? AND ?
                ORDER BY timestamp ASC
            `)
            .all(
                String(symbol).trim().toUpperCase(),
                String(resolution).trim(),
                Number(rangeFrom),
                Number(rangeTo)
            );

    return rows.map(row => ({
        time: Number(row.timestamp),
        open: Number(row.open),
        high: Number(row.high),
        low: Number(row.low),
        close: Number(row.close),
        volume: Number(row.volume ?? 0),
        oi:
            row.oi === null || row.oi === undefined
                ? undefined
                : Number(row.oi)
    }));
}

export function countCandles() {
    return Number(
        initialize()
            .prepare("SELECT COUNT(*) AS count FROM candles")
            .get()
            .count
    );
}

export function getRetentionStats() {

    const row =
        initialize()
            .prepare(`
                SELECT
                    COUNT(*) AS count,
                    MIN(timestamp) AS min_time,
                    MAX(timestamp) AS max_time
                FROM candles
            `)
            .get();

    return {
        count: Number(row?.count ?? 0),
        minTime: row?.min_time ?? null,
        maxTime: row?.max_time ?? null,
        retentionDays: RETENTION_DAYS,
        databaseFile: DATABASE_FILE
    };
}

export function cleanupOldCandles() {

    const database = initializeWithoutCleanupLoop();

    const cutoff =
        Math.floor(Date.now() / 1000) -
        RETENTION_SECONDS;

    const result =
        database
            .prepare("DELETE FROM candles WHERE timestamp < ?")
            .run(cutoff);

    if (result.changes > 0) {
        console.log(
            "[FYERS CANDLE DB] Removed old candles:",
            result.changes,
            "retentionDays:",
            RETENTION_DAYS
        );
    }

    try {
        database.pragma("wal_checkpoint(TRUNCATE)");
    }
    catch {
        // Non-fatal maintenance.
    }

    return result.changes;
}

function initializeWithoutCleanupLoop() {

    if (db) {
        return db;
    }

    fs.mkdirSync(DATA_DIR, { recursive: true });

    db = new Database(DATABASE_FILE);

    db.pragma("journal_mode = WAL");
    db.pragma("synchronous = NORMAL");
    db.pragma("busy_timeout = 5000");

    db.exec(`
        CREATE TABLE IF NOT EXISTS candles (
            symbol TEXT NOT NULL,
            resolution TEXT NOT NULL,
            timestamp INTEGER NOT NULL,
            open REAL NOT NULL,
            high REAL NOT NULL,
            low REAL NOT NULL,
            close REAL NOT NULL,
            volume REAL NOT NULL DEFAULT 0,
            oi REAL,
            created_at INTEGER NOT NULL,
            PRIMARY KEY(symbol, resolution, timestamp)
        );

        CREATE INDEX IF NOT EXISTS idx_fyers_candles_lookup
        ON candles(symbol, resolution, timestamp);

        CREATE INDEX IF NOT EXISTS idx_fyers_candles_timestamp
        ON candles(timestamp);
    `);

    return db;
}

export function fyersCandleDatabasePath() {
    return DATABASE_FILE;
}

export function fyersCandleRetentionDays() {
    return RETENTION_DAYS;
}

export function closeFyersCandleDatabase() {

    if (cleanupTimer) {
        clearInterval(cleanupTimer);
        cleanupTimer = null;
    }

    if (!db) {
        return;
    }

    db.close();
    db = null;
}