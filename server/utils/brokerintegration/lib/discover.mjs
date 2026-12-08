// lib/discover.mjs - reads the broker reference configuration extracted to server/utils/brokersconfig/<broker>/
// (OpenAlgo-style python adapters: plugin.json, api/auth_api.py, api/baseurl.py, api/data.py, api/order_api.py,
//  database/master_contract_db.py, streaming/*_websocket.py, mapping/*.py) and turns it into the list of inputs
// that must be asked for when integrating that broker. Pure static analysis, nothing is executed.
import fs from "node:fs";
import path from "node:path";

const ALIASES = { "5paisa": "fivepaisa", "5paisaxts": "fivepaisaxts", "kite": "zerodha", "angelone": "angel", "angelone-smartapi": "angel", "iifl-capital": "iiflcapital", "hdfc": "hdfcsecurities", "indstocks": "indmoney" };

export function configRoots(root, extra) {
  return [extra, path.join(root, "server", "utils", "brokersconfig", "broker"), path.join(root, "server", "utils", "brokersconfig")].filter(Boolean);
}
export function listAvailableBrokers(root, extra) {
  const found = new Set();
  for (const base of configRoots(root, extra)) {
    if (!fs.existsSync(base)) continue;
    for (const d of fs.readdirSync(base, { withFileTypes: true })) {
      if (d.isDirectory() && fs.existsSync(path.join(base, d.name, "plugin.json"))) found.add(d.name);
    }
  }
  return [...found].sort();
}
export function findBrokerDir(root, name, extra) {
  const wanted = String(name).toLowerCase().replace(/[^a-z0-9]/g, "");
  const candidates = [wanted, ALIASES[wanted], ALIASES[String(name).toLowerCase()]].filter(Boolean);
  for (const base of configRoots(root, extra)) {
    for (const c of candidates) { const dir = path.join(base, c); if (fs.existsSync(path.join(dir, "plugin.json"))) return dir; }
  }
  return null;
}

const read = (f) => (fs.existsSync(f) ? fs.readFileSync(f, "utf8").replace(/\r\n/g, "\n") : "");
const readAll = (dir, sub) => {
  const d = path.join(dir, sub);
  if (!fs.existsSync(d)) return [];
  return fs.readdirSync(d).filter((f) => f.endsWith(".py")).map((f) => ({ file: `${sub}/${f}`, text: read(path.join(d, f)) }));
};
const uniq = (a) => [...new Set(a)];

export function discover(dir) {
  const plugin = JSON.parse(read(path.join(dir, "plugin.json")) || "{}");
  const api = readAll(dir, "api"), streaming = readAll(dir, "streaming"), database = readAll(dir, "database"), mapping = readAll(dir, "mapping");
  const auth = api.find((f) => f.file.endsWith("auth_api.py"))?.text ?? "";
  const baseurl = api.find((f) => f.file.endsWith("baseurl.py"))?.text ?? "";
  const all = [...api, ...streaming, ...database, ...mapping];
  const urls = (text) => uniq([...text.matchAll(/https?:\/\/[^\s"'`)\]},]+/g)].map((m) => m[0].replace(/[.,;]+$/, "")));
  const wsUrls = uniq(all.flatMap((f) => [...f.text.matchAll(/wss?:\/\/[^\s"'`)\]},]+/g)].map((m) => m[0])));
  const baseUrls = uniq([...urls(baseurl), ...api.flatMap((f) => urls(f.text))]).filter((u) => !/openalgo|docs\.|github/i.test(u));
  const masterUrls = database.flatMap((f) => urls(f.text)).filter((u) => !/openalgo|docs\./i.test(u));
  const envVars = uniq(all.flatMap((f) => [...f.text.matchAll(/os\.(?:getenv|environ\.get)\(\s*["']([A-Z0-9_]+)["']/g)].map((m) => m[1])));

  // key joined by ":::" e.g. BROKER_API_KEY = "api_key:::user_id:::client_id"
  let keyParts = [];
  const splitMatch = auth.match(/([\w\s,]+?)\s*=\s*[\w.]+\.split\(\s*["']:::["']\s*\)/);
  if (splitMatch) keyParts = splitMatch[1].split(",").map((s) => s.trim()).filter(Boolean);
  const fmt = auth.match(/[Ee]xpected format:?\s*["']([^"']*:::[^"']*)["']/);
  if (!keyParts.length && fmt) keyParts = fmt[1].split(":::").map((s) => s.trim());
  const usesSecret = /BROKER_API_SECRET/.test(auth) || all.some((f) => /BROKER_API_SECRET/.test(f.text));
  const usesApiKey = /BROKER_API_KEY/.test(auth) || all.some((f) => /BROKER_API_KEY/.test(f.text));

  // parameters of the authenticate function(s) (what the user types at login time)
  const authFns = [...auth.matchAll(/def\s+(authenticate_broker|generate_consent|consume_consent|get_login_url|get_auth_token|login|get_access_token)\s*\(([^)]*)\)/g)]
    .map((m) => ({ name: m[1], params: m[2].split(",").map((p) => p.trim().split(":")[0].split("=")[0].trim()).filter((p) => p && p !== "self") }));
  const loginParams = uniq(authFns.flatMap((f) => f.params));
  const authText = auth.toLowerCase();
  const flows = [];
  if (/request_token|consent|redirect|callback|auth_code|login_url|authorize/.test(authText)) flows.push("oauth-redirect");
  if (/totp/.test(authText)) flows.push("totp-login");
  if (/\bpin\b|password|passwd/.test(authText)) flows.push("credential-login");
  if (!flows.length && usesApiKey) flows.push("static-token");
  const authEndpoints = uniq(urls(auth)).filter((u) => !/openalgo/.test(u));

  const orderApi = api.find((f) => f.file.endsWith("order_api.py"))?.text ?? "";
  const orderPaths = uniq([...orderApi.matchAll(/get_url\(\s*["']([^"']+)["']/g)].map((m) => m[1]));
  const dataApi = api.find((f) => f.file.endsWith("data.py"))?.text ?? "";
  const dataPaths = uniq([...dataApi.matchAll(/get_url\(\s*["']([^"']+)["']/g)].map((m) => m[1]));

  return {
    plugin: { name: plugin["Plugin Name"], description: plugin.Description, exchanges: plugin.supported_exchanges ?? [], brokerType: plugin.broker_type },
    files: { api: api.map((f) => f.file), streaming: streaming.map((f) => f.file), database: database.map((f) => f.file), mapping: mapping.map((f) => f.file) },
    baseUrls, authEndpoints, wsUrls, masterUrls, envVars, keyParts, usesApiKey, usesSecret, authFns, loginParams, flows, orderPaths, dataPaths,
    hasGtt: api.some((f) => /gtt/i.test(f.file)), hasStreaming: streaming.length > 0,
  };
}

const LABELS = {
  api_key: "API key", totp_secret: "TOTP secret", client_code: "Client code", apikey: "API key", app_id: "App ID", appcode: "App code", client_id: "Client ID", clientid: "Client ID", clientcode: "Client code",
  user_id: "User ID", userid: "User ID", api_secret: "API secret", secret: "API secret", pin: "PIN", broker_pin: "PIN", password: "Password",
  totp_code: "TOTP secret", totp: "TOTP secret", request_token: "Request token", auth_token: "Auth token", access_token: "Access token",
  vendor_code: "Vendor code", imei: "IMEI", redirect_url: "Redirect URL", redirect_uri: "Redirect URI",
};
const SECRET = /secret|pin|password|totp|token|imei/i;

/** Turn the discovery into proposed credential fields (user confirms/edits them interactively). */
export function proposeCredentials(upper, d) {
  const fields = []; const seen = new Set();
  const prefix = new RegExp(`^(extracted_|broker_|${upper.toLowerCase()}_)`, "i");
  const clean = (n) => { let x = String(n).replace(prefix, ""); if (/^totp(_code)?$/i.test(x)) x = "totp_secret"; if (/^pin$/i.test(x) || /^broker_pin$/i.test(n)) x = "pin"; return x; };
  const produced = /consent|token_id|^code$|^data$|request_token|auth_token|access_token|^otp$/i;
  const add = (rawName, label, extra = {}) => {
    const name = clean(rawName);
    if (produced.test(name)) return;
    label = label || LABELS[name.toLowerCase()];
    const k = String(name).toUpperCase().replace(/[^A-Z0-9]+/g, "_").replace(/^_|_$/g, "");
    if (!k || seen.has(k)) return;
    seen.add(k);
    fields.push({ key: `${upper}_${k}`, label: label || name.replace(/_/g, " "), placeholder: `Enter ${label || name.replace(/_/g, " ")}`, secret: SECRET.test(name), source: extra.source ?? "auth_api.py" });
  };
  d.keyParts = d.keyParts.filter((p) => !/^BROKER_API_(KEY|SECRET)$/.test(p) || true);
  if (d.keyParts.length) d.keyParts.forEach((p) => add(p, LABELS[p.toLowerCase()], { source: 'BROKER_API_KEY ("a:::b:::c")' }));
  if (!d.keyParts.some((p) => /api_?key$/i.test(clean(p))) && d.usesApiKey) add("api_key", "API key", { source: "BROKER_API_KEY" });
  if (d.usesSecret) add("api_secret", "API secret", { source: "BROKER_API_SECRET" });
  for (const p of d.loginParams) {
    if (/^(auth_token|request_token|token_id|code|data)$/i.test(p)) continue; // produced by the broker, not typed by the user
    add(p, LABELS[p.toLowerCase()] ?? p.replace(/_/g, " "));
  }
  if (d.flows.includes("oauth-redirect")) add("redirect_uri", "Redirect URI", { source: "oauth-redirect flow" });
  return fields;
}
