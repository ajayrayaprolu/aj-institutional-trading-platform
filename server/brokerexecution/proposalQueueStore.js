import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import Database from 'better-sqlite3';

const ACTIVE = ['PENDING_APPROVAL', 'APPROVED', 'EXECUTING', 'EXECUTION_UNKNOWN'];
const BROKERS = new Set(['fyers', 'indstocks', 'aliceblue', 'zerodha', 'dhan']);
function fail(code, message, httpStatus = 422) { return Object.assign(new Error(message), { code, httpStatus }); }
function scopeKey(scope, broker) {
  const tenantId = String(scope?.tenantId || '').trim(), userId = String(scope?.userId || '').trim();
  const accountKey = String(scope?.accountKey || 'primary').trim();
  broker = String(broker || '').toLowerCase();
  if (!tenantId || !userId || !accountKey || !BROKERS.has(broker) || [tenantId, userId, accountKey].some(x => x.length > 128 || /[\r\n\0]/.test(x))) throw fail('INVALID_SCOPE', 'Valid authenticated tenant/user/account and selected broker required.', 403);
  return { tenantId, userId, accountKey, broker };
}
function decode(row) { return row && { ...row, proposal: JSON.parse(row.proposal_json), execution: row.execution_json ? JSON.parse(row.execution_json) : null }; }
export function createProposalQueueStore(filename = path.join(process.cwd(), 'server', 'brokerexecution', 'data', 'trade-proposals.sqlite')) {
  fs.mkdirSync(path.dirname(filename), { recursive: true });
  const db = new Database(filename); db.pragma('journal_mode=WAL'); db.pragma('busy_timeout=5000');
  db.exec(`CREATE TABLE IF NOT EXISTS aj53_proposals (
    id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, user_id TEXT NOT NULL, account_key TEXT NOT NULL,
    broker TEXT NOT NULL, source TEXT NOT NULL, status TEXT NOT NULL, proposal_json TEXT NOT NULL,
    execution_json TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, signal_id TEXT);
    CREATE INDEX IF NOT EXISTS aj53_scope_idx ON aj53_proposals(tenant_id,user_id,account_key,broker,status,created_at);
    CREATE TABLE IF NOT EXISTS aj53_pause (tenant_id TEXT NOT NULL,user_id TEXT NOT NULL,account_key TEXT NOT NULL,broker TEXT NOT NULL,paused INTEGER NOT NULL,updated_at TEXT NOT NULL,PRIMARY KEY(tenant_id,user_id,account_key,broker));`);
  const proposalColumns = db.prepare('PRAGMA table_info(aj53_proposals)').all().map((row) => row.name);
  if (!proposalColumns.includes('signal_id')) db.exec('ALTER TABLE aj53_proposals ADD COLUMN signal_id TEXT');
  db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS aj53_signal_scope_unique
    ON aj53_proposals(tenant_id,user_id,account_key,broker,signal_id) WHERE signal_id IS NOT NULL`);
  const where = 'tenant_id=? AND user_id=? AND account_key=? AND broker=?';
  function params(scope, broker) { const s = scopeKey(scope, broker); return [s.tenantId, s.userId, s.accountKey, s.broker]; }
  function get(scope, broker, id) { return decode(db.prepare(`SELECT * FROM aj53_proposals WHERE ${where} AND id=?`).get(...params(scope, broker), id)); }
  function getBySignalId(scope, broker, signalId) {
    const value = String(signalId ?? '').trim();
    if (!value) return null;
    return decode(db.prepare(`SELECT * FROM aj53_proposals WHERE ${where} AND signal_id=?`).get(...params(scope, broker), value));
  }
  function list(scope, broker) { return db.prepare(`SELECT * FROM aj53_proposals WHERE ${where} ORDER BY created_at DESC LIMIT 50`).all(...params(scope, broker)).map(decode); }
  function count(scope, broker) { return db.prepare(`SELECT COUNT(*) AS n FROM aj53_proposals WHERE ${where} AND status IN (${ACTIVE.map(() => '?').join(',')})`).get(...params(scope, broker), ...ACTIVE).n; }
  function add(scope, broker, source, proposal, id = crypto.randomUUID()) {
    if (!['AI_SKILLS', 'AJ_INDICATOR'].includes(source)) throw fail('INVALID_SOURCE', 'Select AI Skills or AJ Indicator.');
    if (!proposal || typeof proposal !== 'object') throw fail('INVALID_PROPOSAL', 'Proposal payload required.');
    const signalId = source === 'AJ_INDICATOR' ? String(proposal.signal?.signalId ?? '').trim() : '';
    if (source === 'AJ_INDICATOR' && (!signalId || signalId.length > 256 || /[\r\n\0]/.test(signalId))) throw fail('INVALID_SIGNAL_ID', 'A bounded unique chart signal ID is required.');
    return db.transaction(() => {
      if (signalId) {
        const prior = getBySignalId(scope, broker, signalId);
        if (prior) {
          const error = fail('DUPLICATE_SIGNAL', 'This chart signal has already been published for the selected account.', 409);
          error.proposalId = prior.id;
          throw error;
        }
      }
      if (count(scope, broker) >= 2) throw fail('QUEUE_FULL', 'Two active proposals already exist for this broker account.', 409);
      const now = new Date().toISOString();
      db.prepare('INSERT INTO aj53_proposals (id,tenant_id,user_id,account_key,broker,source,status,proposal_json,execution_json,created_at,updated_at,signal_id) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)')
        .run(id, ...params(scope, broker), source, 'PENDING_APPROVAL', JSON.stringify(proposal), null, now, now, signalId || null);
      return get(scope, broker, id);
    })();
  }
  function transition(scope, broker, id, from, to, execution = null) {
    const now = new Date().toISOString();
    const row = db.prepare(`UPDATE aj53_proposals SET status=?,updated_at=?,execution_json=COALESCE(?,execution_json) WHERE ${where} AND id=? AND status=?`).run(to, now, execution ? JSON.stringify(execution) : null, ...params(scope, broker), id, from);
    if (row.changes !== 1) throw fail('INVALID_PROPOSAL_STATE', `Proposal is not in ${from} state, or does not belong to this account.`, 409);
    return get(scope, broker, id);
  }
  function paused(scope, broker) { return db.prepare(`SELECT paused FROM aj53_pause WHERE ${where}`).get(...params(scope, broker))?.paused === 1; }
  function setPaused(scope, broker, value) {
    if (typeof value !== 'boolean') throw fail('INVALID_PAUSE', 'paused must be boolean.');
    db.prepare(`INSERT INTO aj53_pause VALUES (?,?,?,?,?,?) ON CONFLICT(tenant_id,user_id,account_key,broker) DO UPDATE SET paused=excluded.paused,updated_at=excluded.updated_at`).run(...params(scope, broker), value ? 1 : 0, new Date().toISOString());
    return paused(scope, broker);
  }
  return { add, get, getBySignalId, list, count, transition, paused, setPaused, close: () => db.close() };
}
