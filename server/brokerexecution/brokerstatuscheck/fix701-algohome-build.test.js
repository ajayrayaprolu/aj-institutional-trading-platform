// File : server/brokerexecution/brokerstatuscheck/fix701-algohome-build.test.js
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { fileURLToPath } from "node:url";

const projectRoot = fileURLToPath(new URL("../../../", import.meta.url));
const algoHomePath = fileURLToPath(new URL("../../../src/pages/AlgoHome.tsx", import.meta.url));

test("AlgoHome declares filtered results before explicit contract filtering", () => {
  const source = fs.readFileSync(algoHomePath, "utf8");
  const declaration = source.indexOf("let results = [...unique.values()]");
  const exactFilter = source.indexOf("const exactContracts = results.filter");
  assert.notEqual(declaration, -1, "filtered results declaration must exist");
  assert.notEqual(exactFilter, -1, "exact contract filter must exist");
  assert.ok(declaration < exactFilter, "results must be initialized before it is read");
  assert.equal(
    (source.match(/let results = \[\.\.\.unique\.values\(\)\]/g) || []).length,
    1,
    "there must be exactly one results declaration in this search block"
  );
});

test("AlgoHome does not expose diagnostic build labels or raw snapshot timeout text", () => {
  const source = fs.readFileSync(algoHomePath, "utf8");
  assert.equal(source.includes("PO-DIAG-1"), false);
  assert.equal(source.includes("Stored snapshot reads failed after"), false);
});