// File : server/brokerexecution/brokerstatuscheck/fyers-oauth-scope.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { generateLoginUrl, consumeLoginState } from "../../fyers/login.js";

test("FYERS OAuth state is one-time and bound to tenant/user scope", () => {
  process.env.FYERS_APP_ID = "test-app";
  process.env.FYERS_SECRET_ID = "test-secret";
  process.env.FYERS_REDIRECT_URI = "https://example.test/api/fyers/callback";
  const url = new URL(generateLoginUrl({ tenantId: "tenant-a", userId: "user-a" }));
  const state = url.searchParams.get("state");
  assert.ok(state);
  assert.deepEqual(consumeLoginState(state), { tenantId: "tenant-a", userId: "user-a" });
  assert.equal(consumeLoginState(state), null);
});
