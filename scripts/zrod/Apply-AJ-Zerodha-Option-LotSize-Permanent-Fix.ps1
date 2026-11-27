# Permanent Zerodha option lot-size cache repair
# Run from C:\AI-Institutional. Changes only two Zerodha instrument-master source files.
$ErrorActionPreference = "Stop"
$root = (Get-Location).Path
$syncPath = Join-Path $root "server/zerodha/instruments/InstrumentSynchronizer.js"
$instPath = Join-Path $root "server/zerodha/instruments/instruments.js"
foreach ($p in @($syncPath, $instPath)) {
    if (-not (Test-Path -LiteralPath $p -PathType Leaf)) { throw "Missing source file: $p" }
}

$expectedSync = "999ddbec109d3b65708222fe39f3fada85cfddc5ecce52d9a228f841c0f9a6ca"
$expectedInst = "dca6af9d1c1b578718cba8a09e736a5d9c49e10b7139fabb91e8876c07eac23c"
$actualSync = (Get-FileHash -LiteralPath $syncPath -Algorithm SHA256).Hash.ToLowerInvariant()
$actualInst = (Get-FileHash -LiteralPath $instPath -Algorithm SHA256).Hash.ToLowerInvariant()
if ($actualSync -ne $expectedSync) { throw "InstrumentSynchronizer.js SHA256 mismatch. No files changed. Expected $expectedSync ; found $actualSync" }
if ($actualInst -ne $expectedInst) { throw "instruments.js SHA256 mismatch. No files changed. Expected $expectedInst ; found $actualInst" }

$sync = [System.IO.File]::ReadAllText($syncPath, [System.Text.Encoding]::UTF8)
$inst = [System.IO.File]::ReadAllText($instPath, [System.Text.Encoding]::UTF8)

$oldSync = @'
                lot_size =
                    excluded.lot_size,

                tick_size =
'@
$newSync = @'
                lot_size =
                    CASE
                        WHEN excluded.lot_size > 0 THEN excluded.lot_size
                        ELSE instruments.lot_size
                    END,

                tick_size =
'@
$oldInit = @'
        await initializeInstrumentCache();

        synchronizeInstrumentMaster();
'@
$newInit = @'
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

        if (hasMissingOptionLotSize) {
            console.warn(
                "[MASTER CONTRACT DATABASE SYNC]",
                "Active option contracts have missing lot sizes; refreshing the Zerodha master."
            );
            try {
                const refreshed = await refreshInstrumentCache();
                if (!Array.isArray(refreshed) || refreshed.length === 0) {
                    throw new Error("Zerodha returned an empty instrument master.");
                }
            } catch (refreshError) {
                console.error(
                    "[MASTER CONTRACT DATABASE SYNC] Lot-size repair refresh failed; retaining the existing cache:",
                    refreshError?.message
                );
            }
        }

        synchronizeInstrumentMaster();
'@
$oldDownload = @'
    const csv = response.data;

//    console.log(
//        "CSV Size:",
//        Math.round(
//            csv.length / 1024
//        ),
//        "KB"
//    );

    instruments = parseCSV(csv);
    buildIndexes();
'@
$newDownload = @'
    const csv = response.data;

//    console.log(
//        "CSV Size:",
//        Math.round(
//            csv.length / 1024
//        ),
//        "KB"
//    );

    const parsedInstruments = parseCSV(csv);

    // Never replace a usable in-memory master with an empty/invalid response.
    if (!Array.isArray(parsedInstruments) || parsedInstruments.length === 0) {
        throw new Error("Zerodha returned an empty instrument master; existing cache was retained.");
    }

    instruments = parsedInstruments;
    buildIndexes();
'@

if (-not $sync.Contains($oldSync)) { throw "Expected lot_size upsert block not found. No files changed." }
if (-not $sync.Contains($oldInit)) { throw "Expected startup initialization block not found. No files changed." }
if (-not $inst.Contains($oldDownload)) { throw "Expected instrument download block not found. No files changed." }

$sync = $sync.Replace($oldSync, $newSync).Replace($oldInit, $newInit)
$inst = $inst.Replace($oldDownload, $newDownload)

$backupDir = Join-Path $root "patch-backups\zerodha-lot-size"
New-Item -ItemType Directory -Path $backupDir -Force | Out-Null
$stamp = Get-Date -Format "yyyyMMdd-HHmmss"
$syncBackup = Join-Path $backupDir "InstrumentSynchronizer.js.$stamp.bak"
$instBackup = Join-Path $backupDir "instruments.js.$stamp.bak"
Copy-Item -LiteralPath $syncPath -Destination $syncBackup
Copy-Item -LiteralPath $instPath -Destination $instBackup

[System.IO.File]::WriteAllText($syncPath, $sync, [System.Text.UTF8Encoding]::new($false))
[System.IO.File]::WriteAllText($instPath, $inst, [System.Text.UTF8Encoding]::new($false))

Write-Host "PASS: Zerodha lot-size cache repair applied." -ForegroundColor Green
Write-Host "1) Startup detects active CE/PE contracts with lot_size <= 0 and attempts a fresh master download."
Write-Host "2) A failed/empty download no longer replaces the in-memory master."
Write-Host "3) A refresh with lot_size=0 no longer overwrites an existing valid SQLite lot size."
Write-Host "Backup: $syncBackup"
Write-Host "Backup: $instBackup"
Write-Host "Changed files: server/zerodha/instruments/InstrumentSynchronizer.js and instruments.js"
