// lib/wire.mjs - the actual integration plan. Everything operates on the VFS, so `plan` = dry run.
import fs from "node:fs";
import path from "node:path";
import { walk } from "./vfs.mjs";
import * as R from "./rules.mjs";

export const REFERENCE = { id: "indstocks", pascal: "Indstocks", upper: "INDSTOCKS", feedFile: "INDstocksFeed" };
const BASE_FALLBACK = ["fyers", "indstocks", "aliceblue", "zerodha"];

const isTest = (f) => /\.test\.|\.backup|\.bak|\.orig/.test(f);
const serverFiles = (root, spec) =>
  walk(root, "server", [".js", ".mjs", ".cjs", ".ts"]).filter((f) =>
    !isTest(f) && !f.startsWith(`server/${REFERENCE.id}/`) && !f.startsWith(`server/${spec.id}/`) && !f.startsWith("server/utils/") &&
    !/\/po_[a-z_]+\.mjs$/.test(f) && !f.endsWith(".d.ts") && !new RegExp(REFERENCE.id, "i").test(f.split("/").pop()));
const srcFiles = (root) => walk(root, "src", [".ts", ".tsx"]).filter((f) => !isTest(f) && !f.endsWith(".d.ts"));

/** Installed brokers = the AJBrokerId union in the master header (the single UI source of truth). */
export function installedBrokers(root) {
  const f = path.join(root, "src", "components", "AJInstitutionalMasterHeader.tsx");
  if (!fs.existsSync(f)) return BASE_FALLBACK;
  const m = fs.readFileSync(f, "utf8").match(/export type AJBrokerId\s*=\s*([^;]+);/);
  const ids = m ? [...m[1].matchAll(/["']([a-z0-9]+)["']/g)].map((x) => x[1]) : BASE_FALLBACK;
  return ids.length ? ids : BASE_FALLBACK;
}

const tpl = (text, spec) =>
  text.replaceAll("__id__", spec.id).replaceAll("__Pascal__", spec.pascal).replaceAll("__UPPER__", spec.upper).replaceAll("__label__", spec.label);
const readTpl = (tplDir, rel, spec) => tpl(fs.readFileSync(path.join(tplDir, ...rel.split("/")), "utf8").replace(/\r\n/g, "\n"), spec);

export function buildPlan({ vfs, root, spec, tplDir, base, log }) {
  const ref = REFERENCE, sub = R.makeSubstitution(ref, spec), id = spec.id;
  const step = (kind, file, detail) => log.push({ kind, file, detail });
  const edit = (rel, fn, label) => {
    if (!vfs.exists(rel)) { step("skip", rel, `${label}: file not found`); return; }
    const before = vfs.read(rel); const r = fn(before);
    if (r && r.text !== undefined && r.text !== before) { vfs.write(rel, r.text); step("edit", rel, `${label}${r.count ? ` x${r.count}` : ""}`); }
    else step("noop", rel, `${label}: ${r?.reason ?? "already wired / nothing to change"}`);
  };

  //------------------------------------------------------------------ 1. /server/<id>/ (same file names as indstocks/fyers)
  const dir = `server/${id}`;
  const create = (rel, text, why) => {
    if (vfs.exists(rel) && vfs.read(rel).trim()) { step("noop", rel, `exists, left untouched (${why})`); return; }
    vfs.write(rel, text); step("create", rel, why);
  };
  for (const f of ["token.js", "symbolMaster.js", "history.js", "websocket.js"]) create(`${dir}/${f}`, readTpl(path.join(tplDir, "broker-dir"), f, spec), "broker template");
  const clones = [
    ["IndstocksContractDatabase.js", `${spec.pascal}ContractDatabase.js`], ["IndstocksCandleDatabase.js", `${spec.pascal}CandleDatabase.js`],
    ["INDstocksFeed.js", `${spec.pascal}Feed.js`], ["optionsRoute.js", "optionsRoute.js"], ["equitySearchRoute.js", "equitySearchRoute.js"],
  ];
  const feedFixes = [[/((?:instrument\.)?exchange)\s*===\s*"BSE"\s*\?\s*"BFO"/g, '($1 === "BSE" || $1 === "BFO") ? "BFO"']];
  for (const [from, to] of clones) {
    let text = vfs.exists(`server/${ref.id}/${from}`) ? sub(vfs.read(`server/${ref.id}/${from}`)) : null;
    if (text === null) { step("skip", `${dir}/${to}`, `reference file server/${ref.id}/${from} missing`); continue; }
    if (from === "INDstocksFeed.js") for (const [re, rep] of feedFixes) text = text.replace(re, rep);
    create(`${dir}/${to}`, text, `mirrors server/${ref.id}/${from}`);
  }
  create(`${dir}/data/.gitkeep`, "# broker data directory (SQLite caches are created here at runtime)\n", "data dir");
  create(`server/brokerexecution/brokers/${spec.pascal}ExecutionAdapter.js`, readTpl(path.join(tplDir, "brokerexecution"), "ExecutionAdapter.js", spec), "execution adapter");
  create(`server/brokerexecution/${id}OrderMapping.js`, readTpl(path.join(tplDir, "brokerexecution"), "orderMapping.js", spec), "order mapping");
  create(`server/oiProfile/${id}Oi.js`, readTpl(path.join(tplDir, "oiProfile"), "Oi.js", spec), "OI profile provider");

  //------------------------------------------------------------------ 2. clone the reference footprint (BEFORE enumerations)
  const sFiles = serverFiles(root, spec), uFiles = srcFiles(root);
  for (const f of sFiles) {
    if (f === "server/index.js") continue;
    edit(f, (t) => R.cloneImports(t, ref, id, sub, spec), "import clone");
    if (f !== "server/brokerexecution/readonlyBrokerRoutes.js") edit(f, (t) => R.cloneIfBlocks(t, ref, id, sub), "if-block clone");
  }
  edit("src/components/ChartWindow.tsx", (t) => R.cloneFunction(t, "loadIndstocksHistory", sub), "history loader clone");
  for (const f of uFiles) edit(f, (t) => R.cloneIfBlocks(t, ref, id, sub), "if-block clone");

  // server/index.js
  const idx = "server/index.js";
  let idxSub = sub;
  edit(idx, (t) => { const r = R.cloneImports(t, ref, id, sub, spec); if (r.aliases?.length) idxSub = (x) => r.aliases.reduce((a, n) => a.replace(new RegExp(`\\b${n}\\b(?!${spec.pascal})`, "g"), `${n}${spec.pascal}`), sub(x)); return r; }, "import clone");
  edit(idx, (t) => R.mirrorCallStatements(t, ref, id, sub, String.raw`^registerFeed\(\s*["']indstocks["']`), "registerFeed clone");
  edit(idx, (t) => R.mirrorCallStatements(t, ref, id, sub, String.raw`^app\.use\(\s*["']/api/indstocks/`), "route mounts clone");
  edit(idx, (t) => R.cloneRegion(t, String.raw`// =+\n// INDSTOCKS  Token status and historical data\n// =+\n`, String.raw`\n//=+\n//ZERODHA  Instrument master API`, idxSub), "status/connect/refresh/logout/history/symbols routes clone");
  edit(idx, (t) => R.cloneRegion(t, String.raw`// -{20,}\n// IndStocks symbol master\n// -{20,}\n`, String.raw`// -{20,}\n// FYERS equity master`, idxSub,
    [[/\/\/ Startup has no authenticated[^\n]*\n[^\n]*\n/, `    // ${spec.label}'s instrument master is public, so it can be downloaded at startup when no local cache exists.\n`], [/downloadIfMissing:\s*false/, "downloadIfMissing: true"]]), "startup symbol-master init clone");

  // other branch sites
  edit("server/strategyBots/mount.js", (t) => R.mirrorCallStatements(t, ref, id, sub, String.raw`^const indstocksFeed = createIndstocksFeed\(\);`), "feed instance clone");
  edit("server/brokerexecution/readonlyBrokerRoutes.js", (t) => {
    let out = t, count = 0;
    const r = R.mirrorCallStatements(out, ref, id, sub, String.raw`^\s*if \(broker === "indstocks"\) return indstocksAccount\(scope\);`);
    out = r.text; count += r.count;
    if (!out.includes(`async function ${id}Account(`)) {
      out = out.replace(/\nasync function accountFor\(/, `\n${readTpl(path.join(tplDir, "brokerexecution"), "readonlyAccount.js", spec)}\nasync function accountFor(`); count++;
    }
    return { text: out, count };
  }, "account read dispatcher + account function");
  edit("server/brokerexecution/readonlyBrokerRoutes.js", (t) => R.cloneImports(t, ref, id, sub, spec), "import clone");
  edit("server/brokerexecution/brokerConfigRoutes.js", (t) => {
    const keys = spec.credentials.map((c) => `"${c.key}"`).join(", ");
    let out = t, count = 0;
    if (!t.includes(`"${spec.credentials[0].key}"`)) {
      const i = t.indexOf("const brokerKeys = ["); const close = i < 0 ? -1 : R.matchClose(t, t.indexOf("[", i));
      if (close > 0) { out = t.slice(0, close).replace(/\s*$/, "") + `\n  ${keys},\n` + t.slice(close); count++; }
    }
    const m = R.mirrorCallStatements(out, ref, id, sub, String.raw`^\s*if \(key\.startsWith\("INDSTOCKS_"\)\) return "indstocks";`);
    return { text: m.text, count: count + m.count };
  }, "credential key whitelist + key->broker map");
  edit("server/feeds/OptionContractResolver.ts", (t) => {
    const marker = `searchDhanOptions({`; const at = t.indexOf(marker); if (at < 0) return { text: t, count: 0 };
    const from = 'canonical.exchange === "NFO" ? "NSE" : canonical.exchange === "BFO" ? "BSE" : canonical.exchange';
    const j = t.indexOf(from, at); if (j < 0 || j - at > 400) return { text: t, count: 0 };
    return { text: t.slice(0, j) + "canonical.exchange" + t.slice(j + from.length), count: 1 };
  }, "dhan option contracts use NFO/BFO/MCX directly");
  edit("server/brokerexecution/optionContractResolver.js", (t) => ({ text: t, count: 0 }), "(clone applied above)");

  // src: mirrors
  const dhanCss = spec.css;
  for (const f of ["src/App.tsx"]) {
    edit(f, (t) => R.cloneFunction(t, "reconnectIndstocks", sub), "reconnect function clone");
    edit(f, (t) => {
      const re = /const message = nextFeed === "indstocks"(\s*)\?\s*"Regenerate the INDSTOCKS access token for the current signed-in account, then verify the broker API\?"/;
      if (!re.test(t)) return { text: t, count: 0, reason: "message pattern not found" };
      return { text: t.replace(re, 'const message = (nextFeed === "indstocks" || nextFeed === "' + id + '")$1? `Regenerate the ${nextFeed.toUpperCase()} access token for the current signed-in account, then verify the broker API?`'), count: 1 };
    }, "token-regeneration confirm message");
  }
  for (const f of uFiles) {
    edit(f, (t) => R.mirrorEntries(t, ref, id, sub), "object entries mirror");
    edit(f, (t) => R.mirrorLines(t, ref, id, sub), "array element / union mirror");
  }
  for (const f of sFiles) {
    edit(f, (t) => R.mirrorEntries(t, ref, id, sub), "object entries mirror");
    edit(f, (t) => R.mirrorLines(t, ref, id, sub), "union / chain mirror");
  }

  //------------------------------------------------------------------ 3. SymbolSelector (per-broker symbol search)
  edit("src/components/SymbolSelector.tsx", (t) => {
    let out = t, count = 0; const bump = (a, b) => { if (out.includes(a) && !out.includes(b)) { out = out.replace(a, b); count++; } };
    bump('const isIndstocks = String(datasource ?? "").toLowerCase() === "indstocks";', `const isIndstocks = String(datasource ?? "").toLowerCase() === "indstocks";\n    const is${spec.pascal} = String(datasource ?? "").toLowerCase() === "${id}";`);
    bump("!isIndstocks && !isZerodha)", `!isIndstocks && !isZerodha && !is${spec.pascal})`);
    bump("(fyers || isAliceBlue || isIndstocks || isZerodha)", `(fyers || isAliceBlue || isIndstocks || isZerodha || is${spec.pascal})`);
    bump('isIndstocks ? "INDSTOCKS" : "ZERODHA"', `isIndstocks ? "INDSTOCKS" : is${spec.pascal} ? "${spec.upper}" : "ZERODHA"`);
    bump("isAliceBlue, isIndstocks, isZerodha, open]", `isAliceBlue, isIndstocks, isZerodha, is${spec.pascal}, open]`);
    // URL ternaries: `: isIndstocks ? `/api/indstocks/...`` -> add the new broker before it
    out = out.replace(/(\n\s*)(:\s*isIndstocks\s*\?\s*)((?:`[^`]*`|"[^"]*"|'[^']*'))(\s*\n\s*:)/g, (m, ws, head, expr, tail) => {
      count++; return `${ws}: is${spec.pascal} ? ${sub(expr)}${ws}${head}${expr}${tail}`;
    });
    // regex that strips exchange prefixes handled by the generic pipe-run rule later
    return { text: out, count };
  }, "symbol search routing");

  //------------------------------------------------------------------ 4. enumerations (lists, unions, regex alternations, chains, label maps)
  for (const f of [...sFiles, ...uFiles]) {
    edit(f, (t) => {
      let text = t, count = 0;
      for (const fn of [R.addToStringArrays, R.addToUnionTypes, R.addToPipeRuns, R.addToOrChains, R.addToCommaRuns]) { const r = fn(text, base, id); text = r.text; count += r.count; }
      const r = R.addToInlineMaps(text, base, ref, id, sub); text = r.text; count += r.count;
      return { text, count };
    }, "broker enumerations");
  }

  //------------------------------------------------------------------ 5. frontend: header, integrations card, utility page, css
  edit("src/components/AJInstitutionalMasterHeader.tsx", (t) => {
    let out = t, count = 0;
    if (!/BROKER_MARKS/.test(out)) {
      const re = /\{broker\.id === "fyers"\s*\?\s*"F"\s*:\s*broker\.id === "indstocks"\s*\?\s*"IND"\s*:\s*broker\.id === "aliceblue"\s*\?\s*"AB"\s*:\s*"kite"\}/;
      if (re.test(out)) {
        out = out.replace(re, '{BROKER_MARKS[broker.id] ?? "kite"}');
        out = out.replace(/(export type AJBrokerId)/, 'const BROKER_MARKS: Record<string, string> = { fyers: "F", indstocks: "IND", aliceblue: "AB", zerodha: "kite" };\n\n$1'); count++;
      }
    }
    if (/BROKER_MARKS: Record<string, string> = \{/.test(out) && !new RegExp(`\\b${id}:\\s*"`).test(out.match(/BROKER_MARKS[^;]*;/)?.[0] ?? "")) {
      out = out.replace(/(BROKER_MARKS: Record<string, string> = \{[^}]*?)\s*\}/, `$1, ${id}: "${spec.markText}" }`); count++;
    }
    return { text: out, count };
  }, "broker mark labels");

  edit("src/pages/BrokersIntegrationsPage.tsx", (t) => {
    if (new RegExp(`id:\\s*"${id}"`).test(t)) return { text: t, count: 0, reason: "card already present" };
    const at = t.search(/id:\s*"indstocks"/); if (at < 0) return { text: t, count: 0, reason: "reference card not found" };
    const open = t.lastIndexOf("{", at), close = R.matchClose(t, open); if (close < 0) return { text: t, count: 0, reason: "unbalanced reference card" };
    const fields = spec.credentials.map((c) => `      { key: ${JSON.stringify(c.key)}, label: ${JSON.stringify(c.label)}, placeholder: ${JSON.stringify(c.placeholder)}${c.secret ? ", secret: true" : ""} },`).join("\n");
    const card = `  {\n    id: ${JSON.stringify(id)}, name: ${JSON.stringify(spec.label)}, eyebrow: "BROKER", description: ${JSON.stringify(spec.cardDescription)},\n    category: "broker", accent: ${JSON.stringify(spec.accent)}, softAccent: ${JSON.stringify(spec.softAccent)}, Icon: WalletCards,\n    fields: [\n${fields}\n    ],\n  },`;
    const after = t[close + 1] === "," ? close + 2 : close + 1;
    return { text: t.slice(0, after) + "\n" + card + t.slice(after), count: 1 };
  }, "Integrations & Settings card");

  edit("src/pages/AlgoUtilityPages.tsx", (t) => {
    const re = /^([ \t]*)\{ title: "INDSTOCKS", keys:.*\},?[ \t]*$/m; const m = re.exec(t);
    if (!m || t.includes(`title: "${spec.upper}"`)) return { text: t, count: 0 };
    const keys = spec.credentials.map((c) => `[${JSON.stringify(c.key)}, ${JSON.stringify(c.label)}]`).join(", ");
    const line = `${m[1]}{ title: ${JSON.stringify(spec.upper)}, keys: [${keys}] },`;
    return { text: t.slice(0, m.index + m[0].length) + "\n" + line + t.slice(m.index + m[0].length), count: 1 };
  }, "settings utility credential group");

  const markCss = `content:"${spec.markText}"; color:${spec.accent}; background:${spec.markBg}`;
  edit("src/pages/AjAlgoHomes.tsx", (t) => {
    let count = 0;
    const out = t.replace(/^([ \t]*)\.aj-topbar \.aj-feed-tab\[data-broker="indstocks"\]::before \{[^\n]*\}[ \t]*$/gm, (m, ws) => {
      if (t.includes(`[data-broker="${id}"]::before`)) return m;
      count++;
      return `${m}\n${ws}.aj-topbar .aj-feed-tab[data-broker="${id}"]::before { ${markCss}; }\n${ws}/* AJ_BROKER_ORCHESTRATOR:5-brokers */ .aj-topbar .aj-feed-tabs:has(> :nth-child(5)) .aj-feed-tab { min-width:0 !important; padding-inline:7px !important; gap:6px !important; }`;
    });
    return { text: out, count };
  }, "feed tab mark + 5-broker compaction css");

  edit("src/theme/aj-institutional-master-header.css", (t) => {
    if (t.includes(`.aj-mark-${id}`)) return { text: t, count: 0 };
    const block = `\n/* AJ_BROKER_ORCHESTRATOR:${id} - mark colours + 5-broker compaction */\n.aj-mark-${id}{color:${spec.accent};background:${spec.markBg};font-size:10px}\n.aj-master-brokers:has(> :nth-child(5)){gap:5px}\n.aj-master-brokers:has(> :nth-child(5)) .aj-master-broker{min-width:0;padding:6px 8px;gap:6px}\n.aj-master-brokers:has(> :nth-child(5)) .aj-master-broker-mark{width:28px;height:28px;flex:0 0 28px}\n@media (max-width:1500px){.aj-master-brokers:has(> :nth-child(5)) .aj-master-broker-copy small{font-size:9px}.aj-master-brokers:has(> :nth-child(5)) .aj-master-broker{padding:5px 6px}}\n`;
    return { text: t.replace(/\s*$/, "\n") + block, count: 1 };
  }, "mark colours + 5-broker css");
}
