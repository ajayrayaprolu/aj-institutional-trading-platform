//====================================
//server/fyers/FyersContractDatabase.js
//=====================================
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
    "fyers-contract-master.db"
);

let db = null;

function initialize() {

    if (db) {
        return db;
    }

    fs.mkdirSync(DATA_DIR, { recursive: true });

    db = new Database(DATABASE_FILE);

    db.pragma("journal_mode = WAL");
    db.pragma("synchronous = NORMAL");
    db.pragma("busy_timeout = 5000");
    db.pragma("foreign_keys = ON");

    db.exec(`
        CREATE TABLE IF NOT EXISTS contracts (
            id INTEGER PRIMARY KEY AUTOINCREMENT,

            kind TEXT NOT NULL,
            segment TEXT,

            symbol TEXT,
            company_name TEXT,
            symbol_ticker TEXT NOT NULL,

            isin TEXT,
            exchange TEXT,
            underlying TEXT,

            expiry TEXT,
            strike REAL,
            option_type TEXT,

            lot_size REAL,
            tick_size REAL,

            fy_token TEXT,
            scrip_code TEXT,

            raw_json TEXT NOT NULL,
            source_file TEXT NOT NULL,

            active_status INTEGER NOT NULL DEFAULT 1,
            last_updated TEXT NOT NULL,

            UNIQUE(kind, symbol_ticker)
        );

        CREATE INDEX IF NOT EXISTS idx_fyers_contract_symbol
        ON contracts(symbol);

        CREATE INDEX IF NOT EXISTS idx_fyers_contract_ticker
        ON contracts(symbol_ticker);

        CREATE INDEX IF NOT EXISTS idx_fyers_contract_exchange
        ON contracts(exchange);

        CREATE INDEX IF NOT EXISTS idx_fyers_contract_underlying
        ON contracts(underlying);

        CREATE INDEX IF NOT EXISTS idx_fyers_contract_expiry
        ON contracts(expiry);

        CREATE INDEX IF NOT EXISTS idx_fyers_contract_option_search
        ON contracts(
            underlying,
            expiry,
            strike,
            option_type,
            active_status
        );

        CREATE INDEX IF NOT EXISTS idx_fyers_contract_kind
        ON contracts(kind, active_status);

        CREATE TABLE IF NOT EXISTS master_sources (
            source_file TEXT PRIMARY KEY,
            source_sha256 TEXT NOT NULL,
            source_bytes INTEGER NOT NULL,
            source_rows INTEGER NOT NULL,
            imported_at TEXT NOT NULL
        );
    `);

	console.log(
		"[FYERS CONTRACT DB] SQLite initialized"
	);
	
    return db;
}

export function getFyersContractDatabase() {
    return initialize();
}

function textOrNull(value) {
    if (value === null || value === undefined) {
        return null;
    }

    const text = String(value).trim();

    return text === "" ? null : text;
}

function numberOrNull(value) {
    const n = Number(value);

    return Number.isFinite(n) ? n : null;
}

function replaceKind(kind, records, sourceFileResolver, updatedAt) {

    const database = initialize();

    const insert = database.prepare(`
        INSERT INTO contracts (
            kind,
            segment,
            symbol,
            company_name,
            symbol_ticker,
            isin,
            exchange,
            underlying,
            expiry,
            strike,
            option_type,
            lot_size,
            tick_size,
            fy_token,
            scrip_code,
            raw_json,
            source_file,
            active_status,
            last_updated
        )
        VALUES (
            @kind,
            @segment,
            @symbol,
            @company_name,
            @symbol_ticker,
            @isin,
            @exchange,
            @underlying,
            @expiry,
            @strike,
            @option_type,
            @lot_size,
            @tick_size,
            @fy_token,
            @scrip_code,
            @raw_json,
            @source_file,
            1,
            @last_updated
        )
    `);

    const transaction = database.transaction((items) => {

        database
            .prepare("DELETE FROM contracts WHERE kind = ?")
            .run(kind);

        for (const record of items) {

            const symbolTicker =
                textOrNull(record?.symbolTicker);

            if (!symbolTicker) {
                continue;
            }

            insert.run({
                kind,
                segment:
                    textOrNull(record?.segment),

                symbol:
                    textOrNull(record?.symbol),

                company_name:
                    textOrNull(record?.companyName),

                symbol_ticker:
                    symbolTicker,

                isin:
                    textOrNull(record?.isin),

                exchange:
                    textOrNull(record?.exchange),

                underlying:
                    textOrNull(record?.underlying),

                expiry:
                    textOrNull(record?.expiry),

                strike:
                    numberOrNull(record?.strike),

                option_type:
                    textOrNull(record?.optionType),

                lot_size:
                    numberOrNull(record?.lotSize),

                tick_size:
                    numberOrNull(record?.tickSize),

                fy_token:
                    textOrNull(record?.fyToken),

                scrip_code:
                    textOrNull(record?.scripCode),

                raw_json:
                    JSON.stringify(record),

                source_file:
                    sourceFileResolver(record),

                last_updated:
                    updatedAt
            });
        }
    });

    transaction(records);
}

export function replaceEquities(
    records,
    updatedAt = new Date().toISOString()
) {
    replaceKind(
        "EQUITY",
        records,
        () => "NSE_CM.csv",
        updatedAt
    );

    return getFyersEquityCount();
}

export function replaceOptions(
    records,
    updatedAt = new Date().toISOString()
) {
    replaceKind(
        "OPTION",
        records,
        record =>
            record?.segment === "BSE_FO"
                ? "BSE_FO.csv"
                : "NSE_FO.csv",
        updatedAt
    );

    return getFyersOptionCount();
}

export function recordMasterSource(
    sourceFile,
    sha256,
    bytes,
    rows,
    importedAt = new Date().toISOString()
) {

    initialize()
        .prepare(`
            INSERT INTO master_sources (
                source_file,
                source_sha256,
                source_bytes,
                source_rows,
                imported_at
            )
            VALUES (?, ?, ?, ?, ?)
            ON CONFLICT(source_file)
            DO UPDATE SET
                source_sha256 = excluded.source_sha256,
                source_bytes = excluded.source_bytes,
                source_rows = excluded.source_rows,
                imported_at = excluded.imported_at
        `)
        .run(
            sourceFile,
            sha256,
            bytes,
            rows,
            importedAt
        );
}

export function getEquities() {

    return initialize()
        .prepare(`
            SELECT raw_json
            FROM contracts
            WHERE kind = 'EQUITY'
              AND active_status = 1
            ORDER BY id
        `)
        .all()
        .map(row => JSON.parse(row.raw_json));
}

export function getOptions() {

    return initialize()
        .prepare(`
            SELECT raw_json
            FROM contracts
            WHERE kind = 'OPTION'
              AND active_status = 1
            ORDER BY id
        `)
        .all()
        .map(row => JSON.parse(row.raw_json));
}

export function getFyersEquityCount() {
    return Number(
        initialize()
            .prepare(`
                SELECT COUNT(*) AS count
                FROM contracts
                WHERE kind = 'EQUITY'
                  AND active_status = 1
            `)
            .get()
            .count
    );
}

export function getFyersOptionCount() {
    return Number(
        initialize()
            .prepare(`
                SELECT COUNT(*) AS count
                FROM contracts
                WHERE kind = 'OPTION'
                  AND active_status = 1
            `)
            .get()
            .count
    );
}

export function getFyersContractDatabaseStatus() {

    const database = initialize();

    return {
        databaseFile: DATABASE_FILE,

        equities:
            database
                .prepare(`
                    SELECT
                        COUNT(*) AS count,
                        MAX(last_updated) AS last_updated
                    FROM contracts
                    WHERE kind = 'EQUITY'
                      AND active_status = 1
                `)
                .get(),

        options:
            database
                .prepare(`
                    SELECT
                        COUNT(*) AS count,
                        MAX(last_updated) AS last_updated
                    FROM contracts
                    WHERE kind = 'OPTION'
                      AND active_status = 1
                `)
                .get()
    };
}

export function fyersContractDatabasePath() {
    return DATABASE_FILE;
}

export function closeFyersContractDatabase() {

    if (!db) {
        return;
    }

    db.close();
    db = null;
}