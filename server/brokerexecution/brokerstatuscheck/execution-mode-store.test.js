// File : server/brokerexecution/brokerstatuscheck/execution-mode-store.test.js
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { createExecutionGateStore } from "../executionGateStore.js";

test("execution gates default OFF and Quick Trade / Paper Trade are mutually exclusive per tenant, user and broker", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aj-execution-gates-"));
  const dbPath = path.join(dir, "execution-controls.sqlite");
  const store = createExecutionGateStore(dbPath);
  const alice = { tenantId: "tenant-a", userId: "user-a" };
  const bob = { tenantId: "tenant-a", userId: "user-b" };
  try {
    assert.deepEqual(store.readPair(alice, "fyers"), { quickEnabled: false, paperEnabled: false, conflictRepaired: false });
    store.write(alice, "fyers", "quick", true);
    assert.deepEqual(store.readPair(alice, "fyers"), { quickEnabled: true, paperEnabled: false, conflictRepaired: false });
    store.write(alice, "fyers", "paper", true);
    assert.deepEqual(store.readPair(alice, "fyers"), { quickEnabled: false, paperEnabled: true, conflictRepaired: false });
    store.write(alice, "fyers", "paper", false);
    assert.deepEqual(store.readPair(alice, "fyers"), { quickEnabled: false, paperEnabled: false, conflictRepaired: false });
    assert.deepEqual(store.readPair(bob, "fyers"), { quickEnabled: false, paperEnabled: false, conflictRepaired: false });
    assert.deepEqual(store.readPair(alice, "zerodha"), { quickEnabled: false, paperEnabled: false, conflictRepaired: false });

    // Simulate legacy/corrupt rows from a prior version and verify fail-closed repair.
    const raw = new Database(dbPath);
    const now = new Date().toISOString();
    for (const mode of ["quick", "paper"]) {
      raw.prepare(`INSERT INTO execution_gates (tenant_id,user_id,broker,mode,enabled,updated_at,updated_by) VALUES (?,?,?,?,1,?,?)`)
        .run(alice.tenantId, alice.userId, "aliceblue", mode, now, alice.userId);
    }
    raw.close();
    assert.deepEqual(store.readPair(alice, "aliceblue"), { quickEnabled: false, paperEnabled: false, conflictRepaired: true });
  } finally {
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
