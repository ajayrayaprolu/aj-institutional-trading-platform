import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { fileURLToPath } from "node:url";

const algo = fs.readFileSync(fileURLToPath(new URL("../../../src/pages/AlgoHome.tsx", import.meta.url)), "utf8");
const po = fs.readFileSync(fileURLToPath(new URL("../../../src/pages/PositionsOrdersPage.tsx", import.meta.url)), "utf8");

test("AlgoHome search does not impose 6s/12s abort timers on broker catalogues", () => {
  const searchStart = algo.indexOf("// AJ_ALGOHOME_TERMINAL_SEARCH_V2", algo.indexOf("// AJ_ALGOHOME_TERMINAL_SEARCH_V2") + 1);
  const searchEnd = algo.indexOf("const handleFeed", searchStart);
  const block = algo.slice(searchStart, searchEnd);
  assert.ok(searchStart >= 0 && searchEnd > searchStart);
  assert.equal(block.includes("catalogTimeout"), false);
  assert.equal(block.includes("requestTimeout"), false);
  assert.equal(block.includes("timedOut"), false);
});

test("AlgoHome ignores intentional cancellation and restores broad option catalogue lookup", () => {
  assert.match(algo, /if \(controller\.signal\.aborted\) return;/);
  assert.match(algo, /if \(feed === "zerodha" && derivativeQuery\.strike\)/);
  assert.equal(algo.includes('optionParams.set("type", derivativeQuery.optionType)'), false);
  assert.equal(algo.includes('optionParams.set("expiry", derivativeQuery.expiry)'), false);
});

test("Positions & Orders tabs are in the requested order", () => {
  const order = ["id: \"positions\"", "id: \"orders\"", "id: \"trades\"", "id: \"history\"", "id: \"performance\""];
  let cursor = -1;
  for (const token of order) {
    const next = po.indexOf(token, cursor + 1);
    assert.ok(next > cursor, `Missing or incorrectly ordered tab: ${token}`);
    cursor = next;
  }
});

test("Positions & Orders keeps last-good reports without refresh timeout banners", () => {
  assert.equal(po.includes("The broker refresh request is taking longer than expected."), false);
  assert.equal(po.includes("Paper Trade ledger request timed out"), false);
  assert.equal(po.includes("paperSnapshotError ||"), false);
  assert.match(po, /Keep the currently rendered last-good snapshot/);
});
