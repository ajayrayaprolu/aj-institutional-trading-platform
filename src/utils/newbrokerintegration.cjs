#!/usr/bin/env node
'use strict';

/**
 * Reusable End-to-End Broker Integration Orchestrator.
 *
 * This orchestrator collects provider requirements interactively or via CLI flags,
 * previews all planned additions, backs up every target before touching or appending files,
 * validates changes via syntax and full project build (`npm run build`), and provides
 * single-command rollback to safely restore the exact pre-transaction state.
 *
 * Features:
 *   - Comprehensive interactive requirement gathering (never aborts on partial info)
 *   - Automatic target planning with pre-write backups
 *   - Modular scaffold generation (JSON metadata, execution adapter, documentation)
 *   - Registry manifests for seamless integration tracking
 *   - Build validation with automatic failover rollback on build failure
 *   - Deterministic single-command rollback: `node src/utils/newbrokerintegration.cjs rollback <id>`
 */

const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline/promises');
const { pathToFileURL } = require('node:url');
const { stdin, stdout } = require('node:process');
const { spawnSync } = require('node:child_process');
const crypto = require('node:crypto');

const ROOT = path.resolve(__dirname, '../..');
const BROKER_ROOT = path.join(ROOT, 'server', 'broker-integrations');
const BACKUP_ROOT = path.join(ROOT, '.broker-integration-backups');
const REGISTRY_FILE = path.join(BROKER_ROOT, 'registered-integrations.json');
const MAX_FRONTEND_BROKERS = 5;
const CLI = path.basename(__filename);

function usage() {
  return [
    `Usage: node src/utils/${CLI} [plan|apply|rollback|list] [broker-id] [options]`,
    '',
    'Commands:',
    '  (no command)       Run interactive guided end-to-end setup.',
    '  plan <id>          Preview all file changes, additions, and registry updates.',
    '  apply <id>         Collect requirements, backup targets, scaffold, and validate build.',
    '  rollback <id>      Restore the exact previous state from the latest backup manifest.',
    '  list               List all currently registered broker integrations.',
    '',
    'Options:',
    '  --name <name>      Broker display name (e.g. --name "Dhan HQ")',
    '  --auth <mode>      Authentication mode (e.g. --auth "API key/secret")',
    '  --keys <list>      Comma-separated credential key names (e.g. --keys "CLIENT_ID,ACCESS_TOKEN")',
    '  --docs <url>       Documentation URL',
    '  --api <url>        Base API endpoint URL',
    '  --feed <type>      Feed protocol (e.g. --feed "WebSocket")',
    '  --dry-run          Preview actions without modifying disk',
    '  --no-build         Skip npm run build validation (syntax check only)',
    '  --yes, -y          Skip interactive confirmation prompt',
    '  --help, -h         Show this reference manual',
    '',
    'Safety & Guardrails:',
    '  * Never prompts for or saves actual secrets or tokens; only field identifiers.',
    '  * Adapters fail-closed until provider-specific execution contracts are verified.',
    '  * Adds a scoped runtime registration/removal test; it does not enable a production broker.',
    '  * Backs up every file before touching/modifying; auto-rolls back if validation fails.',
  ].join('\n');
}

function normalizeBrokerId(value) {
  const id = String(value ?? '').trim().toLowerCase().replaceAll(' ', '-');
  if (!/^[a-z][a-z0-9_-]{1,39}$/.test(id) || ['__proto__', 'prototype', 'constructor'].includes(id)) {
    throw new Error('Use a broker ID of 2–40 letters, numbers, hyphens, or underscores, starting with a letter.');
  }
  return id;
}

function classNameFor(id) {
  return id
    .split(/[-_]/)
    .filter(Boolean)
    .map(part => part[0].toUpperCase() + part.slice(1))
    .join('');
}

function safeRelative(file) {
  return path.relative(ROOT, file).split(path.sep).join('/');
}

function parseArgs(argv) {
  const args = [...argv];
  const command = ['plan', 'apply', 'rollback', 'list'].includes(args[0]) ? args.shift() : 'apply';
  const brokerId = args[0] && !args[0].startsWith('--') ? args.shift() : '';
  const options = {
    name: '',
    auth: '',
    keys: '',
    docs: '',
    api: '',
    feed: '',
    dryRun: false,
    build: true,
    yes: false,
    help: false,
  };

  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === '--name' && args[i + 1]) options.name = args[++i];
    else if (arg === '--auth' && args[i + 1]) options.auth = args[++i];
    else if (arg === '--keys' && args[i + 1]) options.keys = args[++i];
    else if (arg === '--docs' && args[i + 1]) options.docs = args[++i];
    else if (arg === '--api' && args[i + 1]) options.api = args[++i];
    else if (arg === '--feed' && args[i + 1]) options.feed = args[++i];
    else if (arg === '--dry-run') options.dryRun = true;
    else if (arg === '--no-build') options.build = false;
    else if (arg === '--yes' || arg === '-y') options.yes = true;
    else if (arg === '--help' || arg === '-h') options.help = true;
    else throw new Error(`Unknown option: ${arg}`);
  }

  return { command, brokerId, options };
}

function readOptional(file) {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

function getRegisteredManifest() {
  const content = readOptional(REGISTRY_FILE);
  if (!content) return { version: 1, brokers: {} };
  try {
    return JSON.parse(content);
  } catch {
    return { version: 1, brokers: {} };
  }
}

function targetFiles(brokerId) {
  const base = path.join(BROKER_ROOT, brokerId);
  return [
    path.join(base, 'integration.json'),
    path.join(base, `${classNameFor(brokerId)}ExecutionAdapter.js`),
    path.join(base, 'INTEGRATION.md'),
    path.join(ROOT, 'server', 'brokerexecution', 'brokerstatuscheck', `${brokerId}.runtime.test.js`),
    REGISTRY_FILE,
  ];
}

// Reusable runtime wiring relies on ExecutionService's scoped adapter registry.
// Keep it per-service and opt-in: a generated scaffold must never become a
// supported live broker merely because metadata was generated.
function runtimeRegistryTestSource(brokerId) {
  return `import test from "node:test";\nimport assert from "node:assert/strict";\nimport { ExecutionService } from "../../brokerexecution/service.js";\n\nfunction makeStore() {\n  const state = { orders: [], trades: [], positions: [], sync: [] };\n  return {\n    state,\n    getOrders: () => [...state.orders],\n    getTrades: () => [...state.trades],\n    getPositions: (_broker, _account, options = {}) => options.includeFlat ? [...state.positions] : state.positions.filter((row) => row.isOpen),\n    getSyncState: () => [...state.sync],\n    upsertBrokerOrders: (_broker, _account, rows) => { state.orders = [...rows]; return rows.length; },\n    upsertBrokerTrades: (_broker, _account, rows) => { state.trades = [...rows]; return rows.length; },\n    replacePositionSnapshot: (_broker, _account, rows) => { state.positions = [...rows]; return rows.length; },\n    updateSyncState: (next) => state.sync.push({ resource: next.resource, lastAttemptAt: next.attemptedAt, lastSuccessAt: next.success ? next.attemptedAt : null, lastErrorCode: next.success ? null : next.errorCode }),\n  };\n}\n\ntest("generated broker runtime registration is scoped, usable, and removable", async () => {\n  const service = new ExecutionService({ store: makeStore(), minimumSyncIntervalMs: 0 });\n  const scope = { tenantId: "orchestrator-test-tenant", userId: "orchestrator-test-user" };\n  const unregister = service.registerReadAdapter(${JSON.stringify(brokerId)}, (receivedScope) => {\n    assert.equal(receivedScope.tenantId, scope.tenantId);\n    assert.equal(receivedScope.userId, scope.userId);\n    return { broker: ${JSON.stringify(brokerId)}, capabilities: { ordersRead: true, tradesRead: true, positionsRead: true }, getOrders: async () => [{ brokerOrderId: "DEMO-1", symbol: "NSE:DEMO", status: "OPEN", quantity: 1 }], getTrades: async () => [], getPositions: async () => [] };\n  });\n  try {\n    const snapshot = await service.syncSnapshot(${JSON.stringify(brokerId)}, { force: true, scope });\n    assert.equal(snapshot.refresh.hasErrors, false);\n    assert.equal(snapshot.data.orders[0].brokerOrderId, "DEMO-1");\n  } finally { unregister(); }\n  assert.throws(() => service.getStoredSnapshot(${JSON.stringify(brokerId)}, { scope }), (error) => error.code === "BROKER_NOT_SUPPORTED");\n});\n`;
}

function audit(brokerId) {
  const files = targetFiles(brokerId);
  const app = readOptional(path.join(ROOT, 'src', 'App.tsx')) || '';
  const existingBrokerCount = new Set([...app.matchAll(/\bid:\s*["']([a-z0-9_-]+)["']/gi)].map(match => match[1])).size;
  const reg = getRegisteredManifest();
  const isAlreadyRegistered = Boolean(reg.brokers && reg.brokers[brokerId]);

  return {
    brokerId,
    alreadyRegistered: isAlreadyRegistered,
    files: files.map(file => ({
      path: safeRelative(file),
      state: fs.existsSync(file) ? 'exists (backed up before modification)' : 'create',
    })),
    currentFrontendBrokerCount: existingBrokerCount || null,
    frontendCapacity: MAX_FRONTEND_BROKERS,
    isolation: 'Scoped per tenant/user. Fail-closed until verified.',
  };
}

function promptText(rl, label, { required = false, defaultValue = '' } = {}) {
  return (async () => {
    while (true) {
      const suffix = defaultValue ? ` [${defaultValue}]` : '';
      const value = (await rl.question(`${label}${suffix}: `)).trim() || defaultValue;
      if (!required || value) return value;
      stdout.write('This entry is needed; you can input "unknown" if not yet confirmed.\n');
    }
  })();
}

async function collectRequirements(rl, brokerId, cliOptions = {}) {
  stdout.write('\n=== Interactive Broker Integration Requirements Gatherer ===\n');
  stdout.write('You can enter "unknown" or accept defaults for items pending provider confirmation.\n');
  stdout.write('IMPORTANT: Do not enter secret tokens or live passwords. Field names only.\n\n');

  const defaultName = cliOptions.name || classNameFor(brokerId);
  const name = rl
    ? await promptText(rl, 'Broker Display Name', { required: true, defaultValue: defaultName })
    : defaultName;

  const docsUrl = rl && !cliOptions.docs
    ? await promptText(rl, 'Official API Documentation URL (or unknown)', { defaultValue: 'unknown' })
    : (cliOptions.docs || 'unknown');

  const apiBaseUrl = rl && !cliOptions.api
    ? await promptText(rl, 'API Base URL (or unknown)', { defaultValue: 'unknown' })
    : (cliOptions.api || 'unknown');

  const authMode = rl && !cliOptions.auth
    ? await promptText(rl, 'Authentication Type (OAuth2, API key/secret, session, other)', { defaultValue: 'API key/secret' })
    : (cliOptions.auth || 'API key/secret');

  const defaultKeys = `${brokerId.toUpperCase()}_API_KEY, ${brokerId.toUpperCase()}_API_SECRET`;
  const credsInput = rl && !cliOptions.keys
    ? await promptText(rl, 'Credential Field Names (comma-separated identifiers only)', { defaultValue: defaultKeys })
    : (cliOptions.keys || defaultKeys);

  const readEndpoints = rl
    ? await promptText(rl, 'Supported Read Capabilities (orders, trades, positions, quotes, history)', { defaultValue: 'orders, trades, positions, quotes' })
    : 'orders, trades, positions, quotes';

  const feed = rl && !cliOptions.feed
    ? await promptText(rl, 'Market Data Feed Protocol (WebSocket, REST polling, unknown)', { defaultValue: 'WebSocket' })
    : (cliOptions.feed || 'WebSocket');

  const environment = rl
    ? await promptText(rl, 'Target Environment (sandbox, production, both)', { defaultValue: 'sandbox' })
    : 'sandbox';

  const credentialFields = credsInput === 'unknown'
    ? []
    : credsInput.split(',').map(s => s.trim().toUpperCase().replace(/[^A-Z0-9_]/g, '_')).filter(Boolean);

  return {
    brokerId,
    displayName: name.slice(0, 80),
    docsUrl,
    apiBaseUrl,
    authMode,
    credentialFields,
    requestedReadCapabilities: readEndpoints,
    marketDataFeed: feed,
    providerEnvironment: environment,
    status: 'scaffold-pending-provider-implementation',
    generatedAt: new Date().toISOString(),
  };
}

function integrationContents(spec) {
  const cls = classNameFor(spec.brokerId);
  const safeTitle = String(spec.displayName).replace(/[<>\r\n]/g, '').slice(0, 80);

  const adapter = `//==================================================
// server/broker-integrations/${spec.brokerId}/${cls}ExecutionAdapter.js
//==================================================
import { BrokerExecutionAdapter, BrokerAdapterError } from "../../brokerexecution/adapter-contract.js";

/**
 * Scoped Execution Adapter for ${safeTitle} (${spec.brokerId}).
 *
 * This adapter implements the institutional adapter contract with strict
 * tenant/user isolation. In accordance with safety guardrails, execution and
 * live order operations remain fail-closed until verified against official
 * ${safeTitle} API specifications and tested.
 */
export class ${cls}ExecutionAdapter extends BrokerExecutionAdapter {
  constructor({ scope } = {}) {
    super(${JSON.stringify(spec.brokerId)});
    if (!scope?.tenantId || !scope?.userId) {
      throw new BrokerAdapterError(${JSON.stringify(`${safeTitle} requires authenticated tenant and user scope.`)}, {
        broker: ${JSON.stringify(spec.brokerId)},
        code: "EXECUTION_SCOPE_REQUIRED",
        httpStatus: 401,
      });
    }
    this.scope = Object.freeze({
      tenantId: String(scope.tenantId),
      userId: String(scope.userId),
      accountKey: String(scope.accountKey ?? "primary"),
    });
  }

  async getOrders() { return this._unsupported("order book"); }
  async getTrades() { return this._unsupported("trade book"); }
  async getPositions() { return this._unsupported("position book"); }
  async placeOrder() { return this._unsupported("live order submission"); }
  async cancelOrder() { return this._unsupported("order cancellation"); }
  async modifyOrder() { return this._unsupported("order modification"); }
}
`;

  const notes = `# ${safeTitle} Broker Integration Specifications

**Status: Registered scaffold with fail-closed execution safety.**

## Provider Metadata
- **Broker ID:** \`${spec.brokerId}\`
- **Display Name:** ${safeTitle}
- **Documentation:** ${spec.docsUrl}
- **API Base URL:** ${spec.apiBaseUrl}
- **Authentication Method:** ${spec.authMode}
- **Configured Credential Fields:** ${spec.credentialFields.length ? spec.credentialFields.map(f => `\`${f}\``).join(', ') : 'None'}
- **Read Capabilities:** ${spec.requestedReadCapabilities}
- **Market Data Feed:** ${spec.marketDataFeed}
- **Target Environment:** ${spec.providerEnvironment}
- **Generated At:** ${spec.generatedAt}

## Verification & Enablement Steps
1. **Credentials Management:**
   - Configure credential keys in the authenticated UI (\`/brokers\`) or via tenant admin settings.
   - Values are encrypted at rest in SQLite; never commit plaintext secrets to Git.

2. **Adapter Implementation:**
   - Implement read endpoints in \`${cls}ExecutionAdapter.js\` using official provider SDK or REST APIs.
   - Map normalized order, trade, and position schemas conforming to \`BrokerExecutionAdapter\`.

3. **Feed Integration:**
   - Map instrument symbols and subscribe via \`FeedManager\` if streaming WebSocket feed is available.

4. **Testing & Live Enablement:**
   - Run unit contract tests under \`test/\`.
   - Once verified, wire adapter into the broker execution service.
`;

  const reg = getRegisteredManifest();
  const updatedBrokers = {
    ...reg.brokers,
    [spec.brokerId]: {
      id: spec.brokerId,
      name: safeTitle,
      className: `${cls}ExecutionAdapter`,
      authMode: spec.authMode,
      credentialFields: spec.credentialFields,
      updatedAt: new Date().toISOString(),
      status: spec.status,
    },
  };
  const registryOutput = `${JSON.stringify({ version: 1, brokers: updatedBrokers }, null, 2)}\n`;

  return new Map([
    [path.join(BROKER_ROOT, spec.brokerId, 'integration.json'), `${JSON.stringify(spec, null, 2)}\n`],
    [path.join(BROKER_ROOT, spec.brokerId, `${cls}ExecutionAdapter.js`), adapter],
    [path.join(BROKER_ROOT, spec.brokerId, 'INTEGRATION.md'), notes],
    [path.join(ROOT, 'server', 'brokerexecution', 'brokerstatuscheck', `${spec.brokerId}.runtime.test.js`), runtimeRegistryTestSource(spec.brokerId)],
    [REGISTRY_FILE, registryOutput],
  ]);
}

function run(command, args, options = {}) {
  // Spawn native executables directly, including Node for syntax checks.
  // npm is a platform-specific command shim (.cmd on Windows, executable on
  // POSIX), so use Node's shell support only for npm. The argument list is
  // passed separately to avoid constructing a shell command from user input.
  const isNpm = command === 'npm';
  const result = spawnSync(command, args, {
    cwd: ROOT,
    stdio: options.capture ? 'pipe' : 'inherit',
    shell: isNpm,
    encoding: 'utf8',
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`${command} ${args.join(' ')} failed with exit code ${result.status ?? 'unknown'}.${options.capture ? `\n${result.stderr || result.stdout}` : ''}`);
  }
  return result;
}

function writeTransaction(contents, brokerId, { dryRun = false, build = true, confirm = () => true } = {}) {
  const targets = [...contents.keys()];
  stdout.write('\nPlanned Actions:\n');
  for (const file of targets) {
    stdout.write(`  [${fs.existsSync(file) ? 'UPDATE (backup first)' : 'CREATE'}] ${safeRelative(file)}\n`);
  }
  stdout.write('All existing source files outside this list remain untouched.\n');

  if (dryRun) {
    stdout.write('\n[Dry Run] No files modified on disk.\n');
    return { dryRun: true, files: targets.map(safeRelative) };
  }

  const ok = confirm();
  if (!ok) {
    stdout.write('\nOperation cancelled by user.\n');
    return { cancelled: true, files: targets.map(safeRelative) };
  }

  const runId = `${new Date().toISOString().replace(/[:.]/g, '-')}-${crypto.randomBytes(3).toString('hex')}`;
  const backupDir = path.join(BACKUP_ROOT, brokerId, runId);
  const snapshots = targets.map(file => ({
    path: safeRelative(file),
    existed: fs.existsSync(file),
    content: fs.existsSync(file) ? fs.readFileSync(file).toString('base64') : null,
  }));

  fs.mkdirSync(backupDir, { recursive: true });
  const manifest = { version: 1, brokerId, runId, createdAt: new Date().toISOString(), snapshots };
  const manifestPath = path.join(backupDir, 'manifest.json');
  fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, { flag: 'wx' });

  const latestPath = path.join(BACKUP_ROOT, brokerId, 'latest.json');
  fs.writeFileSync(latestPath, `${JSON.stringify({ manifest: safeRelative(manifestPath) }, null, 2)}\n`);

  try {
    for (const [file, content] of contents) {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, content, { encoding: 'utf8' });
    }

    stdout.write('\nValidating JavaScript syntax of generated files...\n');
    for (const file of targets.filter(f => f.endsWith('.js'))) {
      run(process.execPath, ['--check', file]);
    }
    stdout.write('Syntax checks passed successfully.\n');

    const runtimeTest = targets.find(file => file.endsWith('.runtime.test.js'));
    if (runtimeTest) {
      stdout.write('\nExecuting scoped runtime registration and removal test...\n');
      run(process.execPath, ['--test', runtimeTest]);
    }

    if (build) {
      stdout.write('\nExecuting project build validation (`npm run build`)...\n');
      run('npm', ['run', 'build']);
      stdout.write('Project build validated: zero errors.\n');
    } else {
      stdout.write('\nBuild validation bypassed (--no-build); syntax checks verified.\n');
    }

    stdout.write(`\nIntegration transaction ${runId} completed and verified.\n`);
    stdout.write(`Rollback command if ever needed: node src/utils/${CLI} rollback ${brokerId}\n`);
    return { runId, files: targets.map(safeRelative), manifest: safeRelative(manifestPath), buildValidated: build };
  } catch (error) {
    stdout.write('\n[!] Validation failed! Executing automatic rollback to pre-transaction state...\n');
    restoreManifest(manifest);
    throw new Error(`${error.message}\nAll modified and created files have been completely restored. Backup retained at ${safeRelative(backupDir)}.`);
  }
}

function restoreManifest(manifest) {
  for (const snapshot of manifest.snapshots) {
    const file = path.resolve(ROOT, snapshot.path);
    if (!file.startsWith(`${ROOT}${path.sep}`)) {
      throw new Error(`Refusing to restore a path outside project root: ${snapshot.path}`);
    }
    if (snapshot.existed) {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, Buffer.from(snapshot.content, 'base64'));
    } else if (fs.existsSync(file)) {
      fs.rmSync(file, { force: true });
    }
  }
}

function rollback(brokerId) {
  const latestPath = path.join(BACKUP_ROOT, brokerId, 'latest.json');
  if (!fs.existsSync(latestPath)) {
    throw new Error(`No rollback transaction manifest found for broker ID: ${brokerId}`);
  }
  const latest = JSON.parse(fs.readFileSync(latestPath, 'utf8'));
  const manifestPath = path.resolve(ROOT, latest.manifest);
  if (!manifestPath.startsWith(`${BACKUP_ROOT}${path.sep}`)) {
    throw new Error('Invalid rollback manifest path.');
  }
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  if (manifest.brokerId !== brokerId || !Array.isArray(manifest.snapshots)) {
    throw new Error('Rollback manifest is corrupted or belongs to a different broker ID.');
  }
  stdout.write(`Restoring transaction ${manifest.runId} (${manifest.snapshots.length} target files)...\n`);
  restoreManifest(manifest);
  fs.rmSync(latestPath, { force: true });
  stdout.write(`Rollback complete. All files returned to state prior to transaction ${manifest.runId}.\n`);
  return { rolledBack: manifest.runId, files: manifest.snapshots.map(item => item.path) };
}

function listIntegrations() {
  const reg = getRegisteredManifest();
  const brokers = Object.values(reg.brokers || {});
  stdout.write(`\n=== Registered Broker Integrations (${brokers.length}) ===\n`);
  if (!brokers.length) {
    stdout.write('No integrations registered yet. Run `node src/utils/' + CLI + ' apply <broker-id>` to add one.\n');
    return;
  }
  for (const b of brokers) {
    stdout.write(`- [${b.id}] ${b.name} (${b.authMode}) - Status: ${b.status}\n`);
    if (b.credentialFields?.length) {
      stdout.write(`    Required keys: ${b.credentialFields.join(', ')}\n`);
    }
  }
  stdout.write('\n');
}

async function main(argv = process.argv.slice(2)) {
  const parsed = parseArgs(argv);
  if (parsed.options.help) {
    stdout.write(`${usage()}\n`);
    return 0;
  }

  if (parsed.command === 'list') {
    listIntegrations();
    return 0;
  }

  let rl = null;
  try {
    if (parsed.command === 'rollback') {
      const brokerId = normalizeBrokerId(parsed.brokerId || (await askRequired('Broker ID to roll back: ')));
      rollback(brokerId);
      return 0;
    }

    const brokerId = normalizeBrokerId(parsed.brokerId || (await askRequired('Broker ID: ')));

    if (parsed.command === 'plan') {
      stdout.write(`${JSON.stringify(audit(brokerId), null, 2)}\n`);
      return 0;
    }

    if (stdin.isTTY && !parsed.options.yes) {
      rl = readline.createInterface({ input: stdin, output: stdout });
    }

    const spec = await collectRequirements(rl, brokerId, parsed.options);
    if (rl) {
      rl.close();
      rl = null;
    }

    const report = audit(brokerId);
    stdout.write(`\nPlan for ${spec.displayName} (${brokerId}):\n${JSON.stringify(report, null, 2)}\n`);
    const contents = integrationContents(spec);

    let proceed = parsed.options.yes || parsed.options.dryRun;
    if (!proceed && stdin.isTTY) {
      proceed = await confirmOutsideReadline(`Proceed with orchestration and build validation? [y/N]: `);
    } else if (!proceed && !stdin.isTTY) {
      proceed = true;
    }

    if (!proceed) {
      stdout.write('Integration cancelled. No changes made.\n');
      return 0;
    }

    const result = writeTransaction(contents, brokerId, {
      dryRun: parsed.options.dryRun,
      build: parsed.options.build,
      confirm: () => true,
    });
    stdout.write(`\n${JSON.stringify(result, null, 2)}\n`);
    return 0;
  } catch (error) {
    if (rl) rl.close();
    console.error(`Broker Integration Orchestrator Error: ${error.message}`);
    return 1;
  }
}

function askRequired(question) {
  if (!stdin.isTTY) {
    return Promise.reject(new Error(`Missing broker ID. Run interactively or specify ID: node src/utils/${CLI} apply <broker-id>`));
  }
  const rl = readline.createInterface({ input: stdin, output: stdout });
  return rl.question(question).finally(() => rl.close());
}

function confirmOutsideReadline(question) {
  if (!stdin.isTTY) return Promise.resolve(false);
  const rl = readline.createInterface({ input: stdin, output: stdout });
  return rl.question(question).then(value => ['y', 'yes'].includes(value.trim().toLowerCase())).finally(() => rl.close());
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === pathToFileURL(__filename).href) {
  main().then(code => {
    process.exitCode = code;
  }).catch(error => {
    console.error(error);
    process.exitCode = 1;
  });
}

module.exports = {
  audit,
  collectRequirements,
  integrationContents,
  listIntegrations,
  main,
  normalizeBrokerId,
  parseArgs,
  rollback,
  targetFiles,
  writeTransaction,
};
