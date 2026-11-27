// File : server/brokerexecution/brokerstatuscheck/session-isolation.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { getSessionPath, saveSession, loadSession, clearSession, getAccessToken } from "../../fyers/token.js";
import { FyersExecutionAdapter } from "../brokers/FyersExecutionAdapter.js";

const scopeA = { tenantId: "tenant-isolation-test-a", userId: "user-isolation-test-a", accountKey: "primary" };
const scopeB = { tenantId: "tenant-isolation-test-b", userId: "user-isolation-test-b", accountKey: "primary" };

test("FYERS session paths are isolated by tenant, user and account", () => {
  assert.notEqual(getSessionPath(scopeA), getSessionPath(scopeB));
  assert.notEqual(getSessionPath(scopeA), getSessionPath({ ...scopeA, accountKey: "secondary" }));
});

test("scoped FYERS token lookup never falls back to process-wide access token", () => {
  const prior = process.env.FYERS_ACCESS_TOKEN;
  process.env.FYERS_ACCESS_TOKEN = "global-token-must-not-be-used";
  try {
    clearSession(scopeA); clearSession(scopeB);
    saveSession({ appId: "scoped-app-a", accessToken: "tenant-a-user-a-token" }, scopeA);
    assert.equal(getAccessToken(scopeA), "tenant-a-user-a-token");
    assert.equal(getAccessToken(scopeB), "");
    assert.equal(loadSession(scopeB), null);
  } finally {
    clearSession(scopeA); clearSession(scopeB);
    if (prior === undefined) delete process.env.FYERS_ACCESS_TOKEN; else process.env.FYERS_ACCESS_TOKEN = prior;
  }
});


test("FYERS execution adapter binds token resolution to its immutable request scope", async () => {
  let observedScope = null;
  let observedAuthorization = "";
  const scope = { tenantId:"tenant-adapter-test", userId:"user-adapter-test", accountKey:"secondary" };
  const adapter = new FyersExecutionAdapter({
    scope,
    tokenProvider: (received) => { observedScope = received; return "app-id:scoped-token"; },
    sessionCheck: (received) => received?.userId === scope.userId && received?.tenantId === scope.tenantId,
    fetchImpl: async (_url, options) => { observedAuthorization=options.headers.Authorization; return { ok:true, status:200, json:async()=>({s:"ok",data:[]}) }; },
    maxRetries:0,
  });
  await adapter.request("test", "/test");
  assert.deepEqual(observedScope, scope);
  assert.equal(observedAuthorization, "app-id:scoped-token");
  assert.throws(() => new FyersExecutionAdapter({ scope:null }), /authenticated tenant and user scope/i);
});

test("FYERS mutation requests are not automatically retried after an uncertain network error", async () => {
  let calls=0;
  const scope={tenantId:"tenant-no-retry",userId:"user-no-retry",accountKey:"primary"};
  const adapter=new FyersExecutionAdapter({
    scope,
    tokenProvider:()=>"app-id:scoped-token",
    sessionCheck:()=>true,
    fetchImpl:async()=>{calls++; throw new TypeError("network connection reset");},
    maxRetries:3,
  });
  await assert.rejects(adapter.request("order submission","/api/v3/orders/sync",{method:"POST",body:{symbol:"NSE:SBIN-EQ"}}));
  assert.equal(calls,1);
});
