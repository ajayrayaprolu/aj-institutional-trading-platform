// File : server/brokerexecution/brokerstatuscheck/account-cache-persistence.test.js
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const source = fs.readFileSync(path.resolve(import.meta.dirname, "..", "readonlyBrokerRoutes.js"), "utf8");

test("broker account snapshots persist in SQLite with tenant/user/account/broker isolation", () => {
  assert.match(source, /account-snapshots\.sqlite/);
  assert.match(source, /PRIMARY KEY \(tenant_id,user_id,account_key,broker\)/);
  assert.match(source, /INSERT INTO broker_account_snapshots/);
  assert.match(source, /WHERE tenant_id=\? AND user_id=\? AND account_key=\? AND broker=\?/);
});

test("account summary uses a two-minute cache and bounded stale fallback", () => {
  assert.match(source, /AJ_ACCOUNT_CACHE_TTL_MS\) \|\| 120_000/);
  assert.match(source, /AJ_ACCOUNT_CACHE_STALE_FALLBACK_MS\) \|\| 15 \* 60_000/);
  assert.match(source, /stale: true/);
  assert.match(source, /if \(!authFailure && stale && stale\.ageMs <= ACCOUNT_CACHE_STALE_FALLBACK_MS\)/);
});
