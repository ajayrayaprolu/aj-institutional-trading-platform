// candlesdatacheck.cjs
// Superadmin utility to check Nifty 50 candle data freshness for both brokers
// Usage: node server\utils\candlesdatacheck.cjs [--broker aliceblue|indstocks]
// Embeds superadmin ID, prompts for password at execution time

const readline = require('readline');
const Database = require('better-sqlite3');
const { execSync } = require('child_process');

// Superadmin credentials (from aj-auth.sqlite) - ID embedded
const SUPERADMIN_ID = 'a83c5158-6fe7-4198-a40e-fde8ecbc2151';

// Proxy configuration
const PROXY_URL = 'https://localhost:3001';

// Target: 3:30 PM IST on Dec 1, 2026 = 10:00 AM UTC
const TARGET_DATE_IST = new Date('2026-12-01T15:30:00+05:30');
const TARGET_DATE_UTC = new Date('2026-12-01T10:00:00Z');
const TARGET_MS = TARGET_DATE_UTC.getTime();

// CLI argument: optional broker name (if provided, skips prompt)
const BROKER_ARG = process.argv.includes('--broker')
  ? process.argv[process.argv.indexOf('--broker') + 1]
  : null;

// Readline interface for prompting
const rl = readline.createInterface({
  input: process.stdin,
  output: process.stdout
});

// Color helper
const chalk = {
  green: (s) => '\x1b[32m' + s + '\x1b[0m',
  red: (s) => '\x1b[31m' + s + '\x1b[0m',
  yellow: (s) => '\x1b[33m' + s + '\x1b[0m',
  blue: (s) => '\x1b[34m' + s + '\x1b[0m',
  reset: '\x1b[0m'
};

// Helper: check if data is up to date
// Updated: pass symbol to isUpToDate helper so it can include symbol context
function isUpToDate(latestTimestampSec, dbName, symbol) {
  const latestMs = latestTimestampSec * 1000;
  const secondsAgo = Math.floor((TARGET_MS - latestMs) / 1000);
  const minutesAgo = Math.floor(secondsAgo / 60);
  const hoursAgo = Math.floor(minutesAgo / 60);

  const isBeforeTarget = latestMs < TARGET_MS;
  const hoursSince = hoursAgo > 0 ? hoursAgo : 0;

  return {
    isBeforeTarget,
    hoursSince,
    minutesSince: minutesAgo,
    secondsSince: secondsAgo,
    isUpToDate: !isBeforeTarget || hoursAgo < 1
  };
}

// =====================
// PROMPT FOR SUPERADMIN PASSWORD
// =====================
// Note: Full masked input isn't supported in this Node.js environment.
// The password is read via readline (shows characters as typed).
// For production use, consider using a library like 'inquirer' with
// the 'mask' feature or a dedicated CLI prompt library.
function promptForPassword() {
  return new Promise((resolve) => {
    console.log(chalk.blue('\nSuperadmin Authentication Required'));
    console.log(chalk.blue('---------------------------------'));
    rl.question('Enter superadmin password: ', (password) => {
      resolve(password);
    });
  });
}

// =====================
// RUN CURL COMMAND
// =====================
function runCurlCommand(endpoint, password) {
  try {
    const result = execSync(
      `curl.exe -k -u "${SUPERADMIN_ID}:${password}" "${PROXY_URL}${endpoint}"`,
      { encoding: 'utf8' }
    ).trim();
    return result;
  } catch (e) {
    return `curl error: ${e.message}`;
  }
}

// =====================
// ALICEBLUE CHECK
// =====================
function checkAliceBlue(password, symbol) {
  console.log(chalk.blue('========================================'));
  console.log(chalk.blue('AliceBlue Candle Data Check'));
  console.log(chalk.blue('========================================'));

  try {
    const albDb = new Database('server/aliceblue/data/aliceblue-candle-cache.db', {
      timeout: 5000,
      readonly: true
    });

    // Get max candle_time for NSE
    const latestRow = albDb.prepare(
      "SELECT MAX(candle_time) as latest FROM candles WHERE exchange='NSE'"
    ).get();

    const latestSec = latestRow.latest;
    const latestMs = latestSec * 1000;
    const latestDate = new Date(latestMs);

    const result = isUpToDate(latestSec, 'aliceblue');

    console.log(`Latest NSE candle: ${latestDate.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} IST`);
    console.log(`Target time:       ${TARGET_DATE_IST.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} IST`);
    console.log(`Data timestamp:    ${latestSec} (seconds since epoch)`);
    console.log(`Hours since update: ${result.hoursSince}h ${result.minutesSince % 60}m ${result.secondsSince % 60}s`);

    if (result.isBeforeTarget) {
      console.log(chalk.red(`❌ ALICEBLUE: Data STALE - last update was ${result.hoursSince} hours ago (before 3:30 PM target)`));
    } else {
      console.log(chalk.green(`✅ ALICEBLUE: Data CURRENT - last update within target window`));
    }

    // Count recent entries
    const recentCount = albDb.prepare(
      "SELECT COUNT(*) as cnt FROM candles WHERE exchange='NSE' AND candle_time > ?"
    ).all(TARGET_MS - 30 * 60 * 1000); // last 30 minutes

    console.log(`Entries in last 30 min: ${recentCount[0]?.cnt || 0}`);

    // Run API curl command
    if (!BROKER || BROKER === 'aliceblue') {
      console.log(chalk.yellow(`\n--- API Query ---`));
      const apiResult = runCurlCommand(`/api/aliceblue/history?symbol=${symbol}&timeframe=5m`, password);
      console.log(`API Response (symbol: ${symbol}):`, apiResult);
    }

    albDb.close();
  } catch (e) {
    console.log(chalk.red(`❌ AliceBlue DB error: ${e.message}`));
  }
}

// =====================
// INDSTOCKS CHECK
// =====================
function checkIndStocks(password, symbol) {
  console.log(chalk.blue(''));
  console.log(chalk.blue('========================================'));
  console.log(chalk.blue('IndStocks Candle Data Check'));
  console.log(chalk.blue('========================================'));

  try {
    const indDb = new Database('server/indstocks/data/indstocks-candle-cache.db', {
      timeout: 5000,
      readonly: true
    });

    // Get max timestamp for NSE
    const latestRow = indDb.prepare(
      "SELECT MAX(timestamp) as latest FROM candles WHERE exchange='NSE'"
    ).get();

    const latestSec = latestRow.latest;
    const latestMs = latestSec * 1000;
    const latestDate = new Date(latestMs);

    const result = isUpToDate(latestSec, 'indstocks');

    console.log(`Latest NSE candle: ${latestDate.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} IST`);
    console.log(`Target time:       ${TARGET_DATE_IST.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} IST`);
    console.log(`Data timestamp:    ${latestSec} (seconds since epoch)`);
    console.log(`Hours since update: ${result.hoursSince}h ${result.minutesSince % 60}m ${result.secondsSince % 60}s`);

    if (result.isBeforeTarget) {
      console.log(chalk.red(`❌ INDSTOCKS: Data STALE - last update was ${result.hoursSince} hours ago (before 3:30 PM target)`));
    } else {
      console.log(chalk.green(`✅ INDSTOCKS: Data CURRENT - last update within target window`));
    }

    // Count recent entries
    const recentCount = indDb.prepare(
      "SELECT COUNT(*) as cnt FROM candles WHERE exchange='NSE' AND timestamp > ?"
    ).all(TARGET_MS - 30 * 60 * 1000); // last 30 minutes

    console.log(`Entries in last 30 min: ${recentCount[0]?.cnt || 0}`);

    // Run API curl command
    if (!BROKER || BROKER === 'indstocks') {
      console.log(chalk.yellow(`\n--- API Query ---`));
      const apiResult = runCurlCommand(`/api/indstocks/history?symbol=${symbol}&timeframe=5m`, password);
      console.log(`API Response (symbol: ${symbol}):`, apiResult);
    }

    indDb.close();
  } catch (e) {
    console.log(chalk.red(`❌ IndStocks DB error: ${e.message}`));
  }
}

// =====================
// MAIN
// =====================
async function main() {
  console.log(chalk.blue(''));
  console.log(chalk.blue('=== Nifty 50 Candle Data Freshness Check ==='));
  console.log(chalk.blue('Target: 3:30 PM IST on Dec 1, 2026'));
  console.log('Superadmin ID embedded: a83c5158-6fe7-4198-a40e-fde8ecbc2151');
  console.log('');

  // Get superadmin password (masked input)
  const password = await promptForPassword();

  // Determine which broker to check
  let broker = BROKER_ARG;
  if (!broker) {
    // Ask user which broker
    console.log(chalk.yellow('Which broker do you want to check?'));
    console.log(chalk.yellow('  1. aliceblue'));
    console.log(chalk.yellow('  2. indstocks'));
    console.log(chalk.yellow('  3. both'));
    const brokerChoice = await new Promise((resolve) => {
      rl.question('Enter choice (1/2/3): ', (answer) => {
        resolve(answer.trim());
      });
    });

    const validChoices = ['1', '2', '3'];
    if (!validChoices.includes(brokerChoice)) {
      console.log(chalk.red('❌ Invalid choice. Please run again and enter 1, 2, or 3.'));
      rl.close();
      process.exit(1);
    }

    switch (brokerChoice) {
      case '1':
        broker = 'aliceblue';
        break;
      case '2':
        broker = 'indstocks';
        break;
      case '3':
        broker = null; // check both
        break;
    }
  }

  if (broker) {
    const validBrokers = ['aliceblue', 'indstocks'];
    if (!validBrokers.includes(broker.toLowerCase())) {
      console.log(chalk.red(`❌ Invalid broker: ${broker}. Valid: aliceblue, indstocks`));
      rl.close();
      process.exit(1);
    }
    console.log(chalk.yellow(`Checking broker: ${broker.toUpperCase()}`));
  } else {
    console.log(chalk.yellow('Checking both brokers (aliceblue and indstocks)'));
  }

  // Determine which symbol to check
  console.log(chalk.yellow('Which symbol do you want to check?'));
  console.log(chalk.yellow('  e.g., NIFTY50, RELIANCE, BANKNIFTY, SENSEX'));
  const symbol = await new Promise((resolve) => {
    rl.question('Enter symbol: ', (answer) => {
      resolve(answer.trim().toUpperCase());
    });
  });

  // Validate symbol is not empty
  if (!symbol) {
    console.log(chalk.red('❌ Symbol cannot be empty. Please run again.'));
    rl.close();
    process.exit(1);
  }

  // Run checks for each broker
  const brokersToCheck = broker ? [broker.toLowerCase()] : ['aliceblue', 'indstocks'];

  for (const b of brokersToCheck) {
    if (b === 'aliceblue') checkAliceBlue(password, symbol);
    else checkIndStocks(password, symbol);
  }

  console.log(chalk.blue(''));
  console.log(chalk.blue('=== Check Complete ==='));
  console.log(chalk.blue(''));

  rl.close();
}

main().catch((err) => {
  console.log(chalk.red(`Error: ${err.message}`));
  process.exit(1);
});