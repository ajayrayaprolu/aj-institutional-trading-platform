// File : server/brokerexecution/brokerstatuscheck/execution-adapters-contract.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { assertExecutionAdapterContract } from "../adapter-contract.js";
import { AliceBlueExecutionAdapter } from "../brokers/AliceBlueExecutionAdapter.js";
import { FyersExecutionAdapter } from "../brokers/FyersExecutionAdapter.js";
import { IndstocksExecutionAdapter } from "../brokers/IndstocksExecutionAdapter.js";
import { ZerodhaExecutionAdapter } from "../brokers/ZerodhaExecutionAdapter.js";

const scope = { tenantId: "contract-test-tenant", userId: "contract-test-user", accountKey: "primary" };

test("all four broker adapters expose the same execution contract while retaining broker identity", () => {
  const adapters = [
    new AliceBlueExecutionAdapter({ scope }),
    new FyersExecutionAdapter({ scope }),
    new IndstocksExecutionAdapter({ scope }),
    new ZerodhaExecutionAdapter({ scope }),
  ];
  for (const adapter of adapters) {
    assert.equal(assertExecutionAdapterContract(adapter, adapter.broker), adapter);
    assert.equal(typeof adapter.placeOrder, "function");
    assert.equal(typeof adapter.cancelOrder, "function");
    assert.equal(typeof adapter.modifyOrder, "function");
    assert.equal(adapter.capabilities.liveSubmit, true);
    assert.equal(adapter.capabilities.cancel, true);
    assert.equal(adapter.capabilities.modify, true);
  }
});
