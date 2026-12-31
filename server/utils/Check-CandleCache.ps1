param([string]$Root = (Split-Path -Parent (Split-Path -Parent $PSScriptRoot)))
$Root = [System.IO.Path]::GetFullPath($Root)

# Read-only: reports what each broker's candle cache holds. Changes no data.
# Project root is resolved from this script location.
#pwsh -NoProfile -ExecutionPolicy Bypass -File .\server\utils\Check-CandleCache.ps1
$ErrorActionPreference = 'Stop'
$temp = Join-Path $Root 'server\utils\check-candle-cache.tmp.cjs'
@'
const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');
const root = process.argv[2];
const ist = (s) => new Date((s + 19800) * 1000).toISOString().replace('T', ' ').slice(0, 16);

for (const broker of ['fyers', 'zerodha', 'aliceblue', 'indstocks', 'dhan']) {
  const file = path.join(root, 'server', broker, 'data', `${broker}-candle-cache.db`);
  console.log(`\n=== ${broker.toUpperCase()} ===`);
  if (!fs.existsSync(file)) { console.log('No cache file.'); continue; }
  try {
    const db = new Database(file, { readonly: true });
    const cols = db.prepare('PRAGMA table_info(candles)').all().map((c) => c.name);
    const time = cols.includes('candle_time') ? 'candle_time' : 'timestamp';
    const tf = cols.includes('resolution') ? 'resolution' : 'interval';
    const keys = ['symbol', 'exchange', 'trading_symbol', 'instrument_token', 'token', 'security_id'].filter((c) => cols.includes(c));
    const groups = db.prepare(`SELECT ${keys.join(',')}, ${tf} AS resolution, COUNT(*) total, MAX(${time}) latest
      FROM candles GROUP BY ${keys.join(',')}, ${tf} ORDER BY latest DESC LIMIT 12`).all();
    if (!groups.length) console.log('Cache is empty.');
    const rows = groups.map((g) => {
      const unit = g.latest > 1e11 ? 1000 : 1;
      const latest = Math.floor(g.latest / unit);
      const dayStart = Math.floor((latest + 19800) / 86400) * 86400 - 19800;
      const where = keys.map((k) => `${k} = ?`).join(' AND ');
      const day = db.prepare(`SELECT ${time} t, open, high, low, close FROM candles
        WHERE ${where} AND ${tf} = ? AND ${time} >= ?`)
        .all(...keys.map((k) => g[k]), g.resolution, dayStart * unit);
      const session = day.filter((r) => {
        const sec = Math.floor(r.t / unit) - dayStart;
        return sec >= 33300 && sec < 55800;
      });
      const minutes = /^(?=.)(\d*)(m|minute)?$/i.exec(String(g.resolution));
      const wrong = day.filter((r) => r.low > Math.min(r.open, r.close) || r.high < Math.max(r.open, r.close));
      const first = wrong[0];
      return {
        instrument: keys.map((k) => g[k]).join(' '), tf: g.resolution, total: g.total,
        lastBarIST: ist(latest),
        barsThatDay: minutes ? session.length : '-',
        expected: minutes ? Math.ceil(375 / Number(minutes[1] || 1)) : '-',
        badBars: wrong.length,
        firstBad: first ? `${ist(Math.floor(first.t / unit)).slice(11)} O${first.open} H${first.high} L${first.low} C${first.close}` : '',
      };
    });
    if (rows.length) console.table(rows);
    db.close();
  } catch (error) { console.log('Could not read:', error.message); }
}
'@ | Set-Content -LiteralPath $temp -Encoding utf8
try { node $temp $Root } finally { Remove-Item -LiteralPath $temp }
