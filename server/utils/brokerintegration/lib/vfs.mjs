// lib/vfs.mjs - virtual file system: every read/write goes through here so that
//   * `plan` can run the full wiring in memory and print a diff summary,
//   * `apply` backs up each original file BEFORE its first write (and hashes before/after),
//   * line endings (this project uses CRLF) are preserved exactly.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

export const sha256 = (buf) => crypto.createHash("sha256").update(buf).digest("hex");

export class Vfs {
  constructor(root) { this.root = root; this.files = new Map(); }
  abs(rel) { return path.join(this.root, ...rel.split("/")); }
  exists(rel) { return this.files.has(rel) ? !this.files.get(rel).deleted : fs.existsSync(this.abs(rel)); }
  load(rel) {
    if (this.files.has(rel)) return this.files.get(rel);
    const abs = this.abs(rel);
    let entry;
    if (fs.existsSync(abs)) {
      const buf = fs.readFileSync(abs), raw = buf.toString("utf8");
      const crlf = (raw.match(/\r\n/g) || []).length, lf = (raw.match(/\n/g) || []).length - crlf;
      const eol = crlf >= lf && crlf > 0 ? "\r\n" : "\n";
      const origEols = crlf > 0 && lf > 0 ? [...raw.matchAll(/\r?\n/g)].map((m) => m[0]) : null; // mixed endings: keep each original line's own ending
      entry = { rel, existed: true, eol, origEols, bom: raw.charCodeAt(0) === 0xfeff, orig: raw.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n"), origHash: sha256(buf), created: false };
      entry.text = entry.orig;
    } else {
      entry = { rel, existed: false, eol: "\r\n", bom: false, orig: "", origHash: null, created: true, text: "" };
    }
    this.files.set(rel, entry);
    return entry;
  }
  read(rel) { return this.load(rel).text; }
  write(rel, text) { const e = this.load(rel); e.text = String(text).replace(/\r\n/g, "\n"); }
  /** Files whose content differs from disk (or are new). */
  changed() { return [...this.files.values()].filter((e) => !e.deleted && (e.created ? e.text !== "" : e.text !== e.orig)); }
  render(e) {
    let body;
    if (e.origEols) {
      const o = e.orig.split("\n"), n = e.text.split("\n"); let j = 0; const parts = [];
      for (let i = 0; i < n.length; i++) {
        if (i === n.length - 1) { parts.push(n[i]); break; }
        let k = j; if (o[k] !== n[i]) { for (let a = 1; a <= 60 && j + a < o.length; a++) if (o[j + a] === n[i]) { k = j + a; break; } }
        if (o[k] === n[i]) { parts.push(n[i] + (e.origEols[k] ?? e.eol)); j = k + 1; } else parts.push(n[i] + e.eol);
      }
      body = parts.join("");
    } else body = e.text.replace(/\n/g, e.eol);
    return (e.bom ? "\uFEFF" : "") + body;
  }
  /** Backup originals into backupDir/files/<rel>, then write. Returns the manifest rows. */
  commit(backupDir) {
    const rows = [];
    for (const e of this.changed()) {
      if (e.existed) {
        const dest = path.join(backupDir, "files", ...e.rel.split("/"));
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        fs.copyFileSync(this.abs(e.rel), dest);
      }
      const abs = this.abs(e.rel);
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      const out = this.render(e);
      fs.writeFileSync(abs, out);
      rows.push({ rel: e.rel, existed: e.existed, sha256Before: e.origHash, sha256After: sha256(Buffer.from(out)) });
    }
    return rows;
  }
}

const SKIP_DIRS = new Set(["node_modules", ".git", "dist", "build", ".broker-integration-backups", "Deployment_Kit_v1.1", "tunnel-client-v0.0.21", "data"]);
export function walk(root, relDir, exts, out = []) {
  const dir = path.join(root, ...relDir.split("/").filter(Boolean));
  if (!fs.existsSync(dir)) return out;
  for (const d of fs.readdirSync(dir, { withFileTypes: true })) {
    if (d.isDirectory()) { if (!SKIP_DIRS.has(d.name)) walk(root, `${relDir}/${d.name}`, exts, out); }
    else if (exts.some((x) => d.name.endsWith(x))) out.push(`${relDir}/${d.name}`.replace(/^\//, ""));
  }
  return out;
}
