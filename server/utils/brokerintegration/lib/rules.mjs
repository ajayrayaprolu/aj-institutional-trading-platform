// lib/rules.mjs - generic, idempotent text transforms. Each returns { text, count }.
// "ref" is the reference broker whose footprint is mirrored (default: indstocks, which uses the same
// token-session + REST + websocket-feed model as most REST brokers). "spec" is the broker being added.

export function makeSubstitution(ref, spec) {
  const pairs = [
    [ref.feedFile, `${spec.pascal}Feed`],
    ["INDSTOCKS", spec.upper], ["IndStocks", spec.pascal], ["INDstocks", spec.pascal], ["Indstocks", spec.pascal], ["indstocks", spec.id],
  ];
  return (text) => pairs.reduce((acc, [from, to]) => acc.split(from).join(to), text);
}

//--------------------------------------------------------------------------- scanning helpers
function skipString(t, i) {
  const q = t[i]; i++;
  while (i < t.length) {
    const c = t[i];
    if (c === "\\") { i += 2; continue; }
    if (q === "`" && c === "$" && t[i + 1] === "{") { i = matchClose(t, i + 1) + 1; continue; }
    if (c === q) return i + 1;
    if (q !== "`" && c === "\n") return i + 1; // unterminated -> bail (regex literal etc.)
    i++;
  }
  return i;
}
/** Index of the bracket that closes the one at `open`, or -1. Aware of strings, templates and comments. */
export function matchClose(t, open) {
  const pairs = { "{": "}", "(": ")", "[": "]" };
  const stack = [pairs[t[open]]];
  for (let i = open + 1; i < t.length; i++) {
    const c = t[i];
    if (c === '"' || c === "'" || c === "`") { i = skipString(t, i) - 1; continue; }
    if (c === "/" && t[i + 1] === "/") { const n = t.indexOf("\n", i); i = n < 0 ? t.length : n; continue; }
    if (c === "/" && t[i + 1] === "*") { const n = t.indexOf("*/", i + 2); i = n < 0 ? t.length : n + 1; continue; }
    if (pairs[c]) stack.push(pairs[c]);
    else if (c === stack[stack.length - 1]) { stack.pop(); if (!stack.length) return i; }
  }
  return -1;
}
/** End index (exclusive) of the statement starting at i: a {block}, or up to the first top-level ';'. */
export function statementEnd(t, i) {
  while (/\s/.test(t[i])) i++;
  if (t[i] === "{") { const e = matchClose(t, i); return e < 0 ? -1 : e + 1; }
  for (let j = i; j < t.length; j++) {
    const c = t[j];
    if (c === '"' || c === "'" || c === "`") { j = skipString(t, j) - 1; continue; }
    if (c === "{" || c === "(" || c === "[") { const e = matchClose(t, j); if (e < 0) return -1; j = e; continue; }
    if (c === ";") return j + 1;
    if (c === "\n" && /^\s*(else\b|\}|$)/.test(t.slice(j + 1, j + 40)) && !/[,(=&|?:+\-]\s*$/.test(t.slice(i, j))) return j;
  }
  return -1;
}

const allPresent = (s, ids) => ids.every((id) => new RegExp(`\\b${id}\\b`, "i").test(s));
const hasNew = (s, id) => new RegExp(`\\b${id}\\b`, "i").test(s);

//--------------------------------------------------------------------------- list-like enumerations
/** [..], new Set([..]) and multi-line arrays of plain string literals that list every base broker. */
export function addToStringArrays(text, base, id) {
  let count = 0, out = "", i = 0;
  while (i < text.length) {
    const c = text[i];
    if (c === '"' || c === "'" || c === "`") { const e = skipString(text, i); out += text.slice(i, e); i = e; continue; }
    if (c === "/" && text[i + 1] === "/") { const n = text.indexOf("\n", i); const e = n < 0 ? text.length : n; out += text.slice(i, e); i = e; continue; }
    if (c === "[") {
      const close = matchClose(text, i);
      if (close > 0) {
        const inner = text.slice(i + 1, close);
        if (/^[\s,"'A-Za-z0-9_-]*$/.test(inner) && allPresent(inner, base) && !hasNew(inner, id)) {
          const quote = /"/.test(inner) ? '"' : "'";
          if (inner.includes("\n")) {
            const lines = inner.replace(/\s+$/, "");
            const indent = (inner.match(/\n([ \t]*)\S/) || [, "  "])[1];
            const trailingComma = /,\s*$/.test(lines);
            const trailing = inner.slice(lines.length);
            out += `[${lines}${trailingComma ? "" : ","}\n${indent}${quote}${id}${quote}${trailingComma ? "," : ""}${trailing}]`;
          } else out += `[${inner.replace(/\s+$/, "")}, ${quote}${id}${quote}${/\s+$/.exec(inner)?.[0] ?? ""}]`;
          count++; i = close + 1; continue;
        }
      }
    }
    out += c; i++;
  }
  return { text: out, count };
}

export function addToUnionTypes(text, base, id) {
  let count = 0;
  const re = /(?:["'][A-Za-z0-9_]+["']\s*\|\s*)+["'][A-Za-z0-9_]+["']/g;
  const out = text.replace(re, (m) => {
    if (!allPresent(m, base) || hasNew(m, id)) return m;
    count++; return `${m} | "${id}"`;
  });
  return { text: out, count };
}

export function addToPipeRuns(text, base, id) {
  let count = 0;
  const out = text.replace(/[A-Za-z]+(?:\|[A-Za-z]+)+/g, (m) => {
    if (!allPresent(m, base) || hasNew(m, id)) return m;
    count++;
    return `${m}|${m === m.toUpperCase() ? id.toUpperCase() : id}`;
  });
  return { text: out, count };
}

export function addToOrChains(text, base, id) {
  let count = 0;
  const alt = base.join("|");
  const re = new RegExp(`(\\b[\\w.]+)\\s*===\\s*["'](?:${alt})["'](?:\\s*\\|\\|\\s*\\1\\s*===\\s*["'](?:${alt})["'])+`, "g");
  const out = text.replace(re, (m, v) => {
    if (!allPresent(m, base) || hasNew(m, id)) return m;
    count++; return `${m} || ${v} === "${id}"`;
  });
  return { text: out, count };
}

export function addToCommaRuns(text, base, id) {
  let count = 0;
  const out = text.replace(/[A-Za-z]+(?:, [A-Za-z]+){2,}/g, (m) => {
    if (!allPresent(m, base) || hasNew(m, id)) return m;
    count++;
    return `${m}, ${m === m.toUpperCase() ? id.toUpperCase() : id}`;
  });
  return { text: out, count };
}

/** Single-line object literals that map every base broker (labels, aliases...). Adds `dhan: <ref value, substituted>`. */
export function addToInlineMaps(text, base, ref, id, sub) {
  let count = 0;
  const out = text.replace(/\{[^{}\n]*\}/g, (m) => {
    const inner = m.slice(1, -1);
    if (!allPresent(inner.replace(/\b(\w+)\b(?=\s*:)/g, "$1"), base) || hasNew(inner, id)) return m;
    const keys = [...inner.matchAll(/(?:^|,)\s*["']?(\w+)["']?\s*:/g)].map((x) => x[1].toLowerCase());
    if (!base.every((b) => keys.includes(b))) return m;
    const r = inner.match(new RegExp(`(["']?)${ref.id}\\1\\s*:\\s*("[^"]*"|'[^']*'|[\\w.]+)`, "i"));
    if (!r) return m;
    count++;
    return `{${inner.replace(/\s+$/, "")}, ${r[1]}${id}${r[1]}: ${sub(r[2])}${/\s+$/.exec(inner)?.[0] ?? ""}}`;
  });
  return { text: out, count };
}

//--------------------------------------------------------------------------- mirror the reference broker
/** `indstocks: "...",` (single-line object entries) -> same entry for the new broker. */
export function mirrorEntries(text, ref, id, sub) {
  const lines = text.split("\n"); const out = []; let count = 0;
  const keyRe = new RegExp(`^(\\s*)(["']?)${ref.id}\\2\\s*:\\s*(.+)$`, "i");
  for (let i = 0; i < lines.length; i++) {
    out.push(lines[i]);
    const m = keyRe.exec(lines[i]);
    if (!m) continue;
    const line = lines[i];
    const balanced = (s) => ["{}", "()", "[]"].every((p) => s.split(p[0]).length === s.split(p[1]).length);
    if (!balanced(line) || /\.indstocks\.com/i.test(line)) continue;
    const window = lines.slice(Math.max(0, i - 25), i + 26).join("\n");
    if (new RegExp(`^\\s*["']?${id}["']?\\s*:`, "m").test(window)) continue;
    out.push(sub(line)); count++;
  }
  return { text: out.join("\n"), count };
}

/** `{ id: "indstocks", ... },` single-line array elements and `| "INDSTOCKS"` union members, `x === "INDSTOCKS" ||` chains. */
export function mirrorLines(text, ref, id, sub) {
  const lines = text.split("\n"); const out = []; let count = 0;
  const pats = [
    new RegExp(`^\\s*\\{\\s*id:\\s*["']${ref.id}["'].*\\},?\\s*$`),
    new RegExp(`^\\s*\\|\\s*["']${ref.upper}["']\\s*$`),
    new RegExp(`^\\s*[\\w.]+\\s*===\\s*["']${ref.upper}["']\\s*\\|\\|\\s*$`),
    new RegExp(`^\\s*case\\s+["']${ref.id}["']:\\s*$`),
  ];
  for (let i = 0; i < lines.length; i++) {
    out.push(lines[i]);
    if (!pats.some((p) => p.test(lines[i]))) continue;
    const cloned = sub(lines[i]);
    if (lines.slice(Math.max(0, i - 6), i + 7).some((l) => l.trim() === cloned.trim())) continue;
    out.push(cloned); count++;
  }
  return { text: out.join("\n"), count };
}

/** Whole top-level statements, e.g. registerFeed("indstocks", ...); app.use("/api/indstocks/...", ...); */
export function mirrorCallStatements(text, ref, id, sub, callRe) {
  const re = new RegExp(callRe, "gm"); let count = 0; const inserts = [];
  let m;
  while ((m = re.exec(text))) {
    const start = m.index, end = statementEnd(text, start);
    if (end < 0) continue;
    const stmt = text.slice(start, end), cloned = sub(stmt);
    if (text.includes(cloned)) continue;
    inserts.push({ end, text: `\n${cloned}` });
  }
  let out = text;
  for (const ins of inserts.sort((a, b) => b.end - a.end)) { out = out.slice(0, ins.end) + ins.text + out.slice(ins.end); count++; }
  return { text: out, count };
}

//--------------------------------------------------------------------------- statement cloning
/** import ... from ".../indstocks..."; -> same import for the new broker, right after it.
 *  Un-prefixed names that both brokers export (e.g. loadContractMaster) are aliased `name as name<Pascal>` to avoid clashes;
 *  the aliases are returned so cloned code in the same file can be renamed consistently. */
export function cloneImports(text, ref, id, sub, spec) {
  const re = /^import\s+[^;'"]*?from\s+["']([^"']+)["'];?[ \t]*$/gm;
  const found = []; let m;
  while ((m = re.exec(text))) if (/indstocks/i.test(m[1])) found.push({ end: m.index + m[0].length, stmt: m[0] });
  let out = text, count = 0; const aliases = [];
  for (const f of found.sort((a, b) => b.end - a.end)) {
    const plain = new Set();
    const orig = f.stmt.match(/\{([^}]*)\}/);
    if (orig && spec) for (const part of orig[1].split(",").map((x) => x.trim()).filter(Boolean)) if (!/\s+as\s+/.test(part) && !/indstocks/i.test(part) && !/^(type|default)\b/.test(part)) plain.add(part);
    let cloned = sub(f.stmt);
    if (plain.size) {
      cloned = cloned.replace(/\{([^}]*)\}/, (all, inner) => `{${inner.split(",").map((x) => { const n = x.trim(); if (!plain.has(n)) return x; aliases.push(n); return x.replace(n, `${n} as ${n}${spec.pascal}`); }).join(",")}}`);
    }
    const modulePath = cloned.match(/from\s+["']([^"']+)["']/)[1];
    if (out.includes(`"${modulePath}"`) || out.includes(`'${modulePath}'`)) continue;
    out = out.slice(0, f.end) + `\n${cloned}` + out.slice(f.end); count++;
  }
  return { text: out, count, aliases: [...new Set(aliases)] };
}

/** if (x === "indstocks") {..} / if (isIndstocks) {..} / else if (...) .. -> adds `else if` clone for the new broker. */
export function cloneIfBlocks(text, ref, id, sub) {
  const re = new RegExp(`(?:else\\s+)?if\\s*\\(\\s*(?:[\\w.]+\\s*===\\s*(["'])(?:${ref.id}|${ref.upper})\\1|is${ref.pascal})\\s*\\)`, "g");
  const hits = []; let m;
  while ((m = re.exec(text))) {
    const headEnd = m.index + m[0].length, end = statementEnd(text, headEnd);
    if (end < 0) continue;
    hits.push({ start: m.index, end, head: m[0].replace(/^else\s+/, ""), body: text.slice(headEnd, end) });
  }
  // drop hits nested inside another hit's body
  const top = hits.filter((h, i) => !hits.some((o, j) => j !== i && h.start > o.start && h.start < o.end));
  let out = text, count = 0;
  for (const h of top.sort((a, b) => b.end - a.end)) {
    const cloned = `${sub(h.head)}${sub(h.body)}`;
    if (out.includes(cloned.slice(0, 80)) && out.includes(sub(h.head))) continue;
    out = out.slice(0, h.end) + ` else ${cloned}` + out.slice(h.end); count++;
  }
  return { text: out, count };
}

/** Clone a named function declaration (balanced braces). */
export function cloneFunction(text, nameRe, sub) {
  const re = new RegExp(`(?:async\\s+)?function\\s+(${nameRe})\\s*\\([^)]*\\)\\s*\\{`, "g");
  const m = re.exec(text); if (!m) return { text, count: 0 };
  const open = m.index + m[0].length - 1, close = matchClose(text, open); if (close < 0) return { text, count: 0 };
  const src = text.slice(m.index, close + 1), cloned = sub(src);
  if (text.includes(cloned.split("\n")[0])) return { text, count: 0 };
  return { text: text.slice(0, close + 1) + `\n\n  ${cloned}` + text.slice(close + 1), count: 1 };
}

/** Clone the text between two markers (inclusive start, exclusive end), insert before `end` marker. */
export function cloneRegion(text, startRe, endRe, sub, fixes = []) {
  const s = new RegExp(startRe).exec(text); if (!s) return { text, count: 0, reason: "start marker not found" };
  const rest = text.slice(s.index); const e = new RegExp(endRe).exec(rest.slice(s[0].length));
  if (!e) return { text, count: 0, reason: "end marker not found" };
  const endIdx = s.index + s[0].length + e.index;
  let region = sub(text.slice(s.index, endIdx));
  for (const [from, to] of fixes) region = region.replace(from, to);
  if (text.includes(region.slice(0, 120))) return { text, count: 0, reason: "already present" };
  return { text: text.slice(0, endIdx) + region + text.slice(endIdx), count: 1 };
}
