// File : server/brokerexecution/brokerstatuscheck/broker-session-isolation.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { getSessionPath as fyersSessionPath, saveSession, loadSession, clearSession } from "../../fyers/token.js";
import { getSessionPath as indstocksSessionPath } from "../../indstocks/token.js";

test("FYERS sessions are isolated by tenant and user", () => {
  const a = { tenantId: "tenant-a", userId: "user-a" };
  const b = { tenantId: "tenant-a", userId: "user-b" };
  const c = { tenantId: "tenant-b", userId: "user-a" };
  assert.notEqual(fyersSessionPath(a), fyersSessionPath(b));
  assert.notEqual(fyersSessionPath(a), fyersSessionPath(c));
  saveSession({ appId: "test-app", accessToken: "token-a" }, a);
  try {
    assert.equal(loadSession(a).accessToken, "token-a");
    assert.equal(loadSession(b), null);
  } finally { clearSession(a); }
});

test("INDstocks token files are isolated by tenant and user", () => {
  const a = { tenantId: "tenant-a", userId: "user-a" };
  const b = { tenantId: "tenant-a", userId: "user-b" };
  const c = { tenantId: "tenant-b", userId: "user-a" };
  assert.notEqual(indstocksSessionPath(a), indstocksSessionPath(b));
  assert.notEqual(indstocksSessionPath(a), indstocksSessionPath(c));
});
