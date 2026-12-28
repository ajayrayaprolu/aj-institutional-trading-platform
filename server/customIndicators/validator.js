// Static validation of a user indicator. Nothing here executes user code.
import ts from "typescript";

export const MAX_SOURCE = 60_000;
const ID_RE = /^[A-Za-z][A-Za-z0-9_]{1,39}$/;
const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)$/i;
const BANNED = new Set(["eval", "Function", "globalThis", "window", "self", "document", "fetch",
  "XMLHttpRequest", "WebSocket", "EventSource", "Worker", "importScripts", "postMessage",
  "localStorage", "sessionStorage", "indexedDB", "process", "require", "navigator", "caches"]);
const BANNED_MEMBERS = new Set(["constructor", "__proto__", "prototype"]);

// Types available to every custom indicator (same shapes as the built-in chart modules).
const PRELUDE = `
interface AJCandle { time: number; open: number; high: number; low: number; close: number; volume?: number }
type Candle = AJCandle;
interface AJParam { key: string; label: string; type: "number" | "boolean" | "select"; default: number | string | boolean; min?: number; max?: number; step?: number; options?: readonly string[] }
interface IndicatorMeta { id: string; name: string; category: string; pane: "overlay" | "separate"; description: string; params?: AJParam[] }
type IndicatorParams = Record<string, number | string | boolean>;
interface LinePoint { time: number; value: number; color?: string }
interface MarkerPoint { time: number; position: "aboveBar" | "belowBar" | "inBar"; shape: "arrowUp" | "arrowDown" | "circle" | "square"; color: string; text?: string }
type IndicatorSeries =
  | { kind: "line"; id: string; data: LinePoint[]; color: string; lineWidth?: 1 | 2 | 3 | 4; lineStyle?: 0 | 1 | 2 | 3 | 4 }
  | { kind: "histogram"; id: string; data: LinePoint[]; color: string }
  | { kind: "markers"; id: string; data: MarkerPoint[] };
interface IndicatorPlot { series: IndicatorSeries[]; notice?: string }
`;

/** Removes `import type` lines (keeping line numbers) and recreates any aliases. */
function rewriteImports(source, diagnostics) {
  const sf = ts.createSourceFile("user.ts", source, ts.ScriptTarget.ES2022, true);
  const edits = [];
  const aliases = [];
  for (const node of sf.statements) {
    if (!ts.isImportDeclaration(node)) continue;
    const clause = node.importClause;
    const named = clause?.namedBindings && ts.isNamedImports(clause.namedBindings) ? clause.namedBindings.elements : null;
    const typeOnly = clause && named && !clause.name &&
      (clause.phaseModifier === ts.SyntaxKind.TypeKeyword || clause.isTypeOnly || named.every(e => e.isTypeOnly));
    if (!typeOnly) {
      diagnostics.push(diag(sf, node, "Only `import type { ... }` is allowed. Put helper functions in the same file."));
      continue;
    }
    for (const e of named) {
      const original = (e.propertyName || e.name).text;
      const local = e.name.text;
      if (local !== original) aliases.push(`type ${local} = ${original === "Candle" ? "AJCandle" : original};`);
    }
    edits.push([node.getStart(sf), node.getEnd()]);
  }
  let code = source;
  for (const [start, end] of edits.reverse()) {
    code = code.slice(0, start) + code.slice(start, end).replace(/[^\r\n]/g, " ") + code.slice(end);
  }
  return aliases.length ? `${code}\n${aliases.join("\n")}` : code;
}

function diag(sf, node, message) {
  const { line, character } = sf.getLineAndCharacterOfPosition(node.getStart(sf));
  return { line: line + 1, column: character + 1, message };
}

function checkRestrictions(sf, diagnostics) {
  const visit = node => {
    if (ts.isTypeNode(node)) return;
    if (ts.isExportDeclaration(node) && node.moduleSpecifier) diagnostics.push(diag(sf, node, "Re-exporting other modules is not allowed."));
    if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) diagnostics.push(diag(sf, node, "import() is not allowed."));
    if (ts.isIdentifier(node) && BANNED.has(node.text)) {
      const p = node.parent;
      const isName = (ts.isPropertyAccessExpression(p) || ts.isPropertyAssignment(p) || ts.isPropertySignature(p)) && p.name === node;
      if (!isName) diagnostics.push(diag(sf, node, `\`${node.text}\` is not available to indicators.`));
    }
    if (ts.isPropertyAccessExpression(node) && BANNED_MEMBERS.has(node.name.text)) diagnostics.push(diag(sf, node.name, `\`.${node.name.text}\` is not allowed.`));
    if (ts.isElementAccessExpression(node) && ts.isStringLiteralLike(node.argumentExpression) && BANNED_MEMBERS.has(node.argumentExpression.text)) {
      diagnostics.push(diag(sf, node, `\`${node.argumentExpression.text}\` is not allowed.`));
    }
    ts.forEachChild(node, visit);
  };
  ts.forEachChild(sf, visit);
}

/** Reads a literal value from the AST without running it. */
function literal(node) {
  if (!node) throw new Error("missing");
  if (ts.isAsExpression(node) || ts.isSatisfiesExpression?.(node) || ts.isParenthesizedExpression(node)) return literal(node.expression);
  if (ts.isStringLiteralLike(node)) return node.text;
  if (ts.isNumericLiteral(node)) return Number(node.text);
  if (node.kind === ts.SyntaxKind.TrueKeyword) return true;
  if (node.kind === ts.SyntaxKind.FalseKeyword) return false;
  if (ts.isPrefixUnaryExpression(node) && node.operator === ts.SyntaxKind.MinusToken) return -literal(node.operand);
  if (ts.isArrayLiteralExpression(node)) return node.elements.map(literal);
  if (ts.isObjectLiteralExpression(node)) {
    return Object.fromEntries(node.properties.map(p => {
      if (!ts.isPropertyAssignment(p)) throw new Error("not literal");
      return [p.name.text, literal(p.initializer)];
    }));
  }
  throw new Error("not literal");
}

export function readMeta(source) {
  const sf = ts.createSourceFile("m.ts", source, ts.ScriptTarget.ES2022, true);
  for (const s of sf.statements) {
    if (!ts.isVariableStatement(s) || !s.modifiers?.some(m => m.kind === ts.SyntaxKind.ExportKeyword)) continue;
    const found = s.declarationList.declarations.find(d => d.name.getText(sf) === "meta");
    if (found) return literal(found.initializer);
  }
  return null;
}

function typeCheck(code) {
  const options = { strict: true, noEmit: true, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, lib: ["lib.es2022.d.ts"], types: [], skipLibCheck: true };
  const virtual = new Map([["/aj/prelude.d.ts", PRELUDE], ["/aj/user.ts", code]]);
  const host = ts.createCompilerHost(options);
  const { getSourceFile, fileExists, readFile } = host;
  host.getSourceFile = (name, version, ...rest) => virtual.has(name)
    ? ts.createSourceFile(name, virtual.get(name), version, true)
    : getSourceFile.call(host, name, version, ...rest);
  host.fileExists = name => virtual.has(name) || fileExists.call(host, name);
  host.readFile = name => virtual.get(name) ?? readFile.call(host, name);
  const program = ts.createProgram([...virtual.keys()], options, host);
  const file = program.getSourceFile("/aj/user.ts");
  return [...program.getSyntacticDiagnostics(file), ...program.getSemanticDiagnostics(file)].map(d => {
    const pos = d.file && d.start !== undefined ? d.file.getLineAndCharacterOfPosition(d.start) : { line: 0, character: 0 };
    return { line: pos.line + 1, column: pos.character + 1, message: ts.flattenDiagnosticMessageText(d.messageText, " ") };
  });
}

export function validateIndicator(source) {
  const fail = message => ({ ok: false, diagnostics: [{ line: 1, column: 1, message }] });
  if (typeof source !== "string" || !source.trim()) return fail("Paste the indicator code first.");
  if (source.length > MAX_SOURCE) return fail(`The file is larger than ${MAX_SOURCE} characters.`);

  const diagnostics = [];
  const code = rewriteImports(source, diagnostics);
  checkRestrictions(ts.createSourceFile("user.ts", code, ts.ScriptTarget.ES2022, true), diagnostics);
  if (diagnostics.length) return { ok: false, diagnostics };

  const typeErrors = typeCheck(code);
  if (typeErrors.length) return { ok: false, diagnostics: typeErrors.slice(0, 40) };

  let meta;
  try { meta = readMeta(code); } catch { return fail("`meta` must be a plain object literal (no variables, spreads or function calls)."); }
  if (!meta) return fail("Add `export const meta: IndicatorMeta = { id, name, category, pane, description, params };`");
  for (const key of ["id", "name", "category", "pane", "description"]) {
    if (typeof meta[key] !== "string" || !meta[key]) return fail(`meta.${key} is required.`);
  }
  if (!ID_RE.test(meta.id) || RESERVED.test(meta.id)) return fail("meta.id must be 2-40 letters, digits or _, starting with a letter.");

  const js = ts.transpileModule(code, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText;
  if (!/exports\.plot\b/.test(js)) return fail("Add `export function plot(candles: readonly Candle[], params: IndicatorParams): IndicatorPlot`.");

  return { ok: true, diagnostics: [], meta: { ...meta, params: meta.params ?? [] }, js };
}
