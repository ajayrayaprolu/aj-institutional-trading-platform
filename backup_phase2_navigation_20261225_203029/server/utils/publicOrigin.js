// AJALGOHOMES_DEPLOYMENT_MODE_V2
// AjAlgoHomes - public origin and broker callback defaults.
// AJ_PUBLIC_ORIGIN is the address users open the app on.
//  - public deployment (https + a domain that resolves to a public IP): broker callbacks are <origin>/api/<broker>/callback
//  - anything else (localhost, unresolved or private address, http): broker callbacks are https://localhost:<PORT>/api/<broker>/callback
// A callback saved by the user (Integrations & Settings) always wins; the default only applies when none is saved.
// AJ_PUBLIC_ORIGIN must be ONE origin (scheme + host [+ port]); put extra browser origins in AJ_ALLOWED_BROWSER_ORIGINS.
// AJ_DEPLOYMENT_MODE=local|public overrides the automatic detection (for example a domain that exists in public DNS
// but is not served by this machine: set local, so broker callbacks default to https://localhost:<PORT>).
import dns from "node:dns/promises";
import net from "node:net";

const BROKER_CALLBACK_PATHS = Object.freeze({
    zerodha: "/api/zerodha/callback",
    fyers: "/api/fyers/callback",
    aliceblue: "/api/aliceblue/callback",
});
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);
const RECHECK_MS = 10 * 60 * 1000;

function parseOrigin(raw) {
    const value = String(raw || "").trim();
    if (!value) return null;
    try {
        const u = new URL(value);
        if (!["http:", "https:"].includes(u.protocol) || u.username || u.password) return null;
        if ((u.pathname && u.pathname !== "/") || u.search || u.hash) return null;
        return u;
    } catch { return null; }
}

// Strict: throws when AJ_PUBLIC_ORIGIN is missing or invalid.
export function getPublicOrigin() {
    const raw = process.env.AJ_PUBLIC_ORIGIN?.trim();
    if (!raw) throw new Error("AJ_PUBLIC_ORIGIN is missing. Configure the public origin for this AjAlgoHomes installation.");
    const u = parseOrigin(raw);
    if (!u) throw new Error("AJ_PUBLIC_ORIGIN must be an http(s) origin with no path, query or credentials.");
    if (process.env.NODE_ENV === "production" && u.protocol !== "https:" && !LOCAL_HOSTS.has(u.hostname.toLowerCase())) {
        throw new Error("HTTPS is required for AJ_PUBLIC_ORIGIN in production.");
    }
    if (u.protocol === "http:" && !LOCAL_HOSTS.has(u.hostname.toLowerCase())) {
        throw new Error("HTTP is allowed only for localhost development. Hosted installations must use HTTPS.");
    }
    return u.origin;
}
// Lenient: "" when unset or invalid.
let warnedInvalid = false;
export function getConfiguredOrigin() {
    const raw = String(process.env.AJ_PUBLIC_ORIGIN || "").trim();
    const u = parseOrigin(raw);
    if (raw && !u && !warnedInvalid) {
        warnedInvalid = true;
        console.warn("[ORIGIN] AJ_PUBLIC_ORIGIN must be a single origin such as https://www.example.com (no comma list, path or credentials). It is being ignored. Use AJ_ALLOWED_BROWSER_ORIGINS for additional browser origins.");
    }
    return u ? u.origin : "";
}

function isPrivateAddress(ip) {
    if (net.isIPv4(ip)) {
        const [a, b] = ip.split(".").map(Number);
        return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
               (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
    }
    const x = String(ip).toLowerCase();
    return x === "::" || x === "::1" || x.startsWith("fc") || x.startsWith("fd") || x.startsWith("fe80") ||
           x.startsWith("::ffff:127.") || x.startsWith("::ffff:10.") || x.startsWith("::ffff:192.168.");
}

let cache = { mode: "local", origin: "", host: "", reason: "not checked yet", checkedAt: 0 };

export async function refreshDeploymentMode() {
    const origin = getConfiguredOrigin();
    const next = { mode: "local", origin, host: "", reason: "", checkedAt: Date.now() };
    const forced = String(process.env.AJ_DEPLOYMENT_MODE || "").trim().toLowerCase();
    if (forced === "local" || forced === "public") {
        next.mode = forced; next.reason = "forced by AJ_DEPLOYMENT_MODE";
        if (origin) next.host = new URL(origin).hostname.toLowerCase();
        cache = next;
        return next;
    }
    if (!origin) next.reason = "AJ_PUBLIC_ORIGIN is not set or is not a single valid origin";
    else {
        const u = new URL(origin);
        const host = u.hostname.toLowerCase();
        next.host = host;
        if (u.protocol !== "https:") next.reason = "origin is not https";
        else if (LOCAL_HOSTS.has(host) || host.endsWith(".localhost")) next.reason = "origin is localhost";
        else if (net.isIP(host)) { if (isPrivateAddress(host)) next.reason = "origin is a private IP address"; else next.mode = "public"; }
        else {
            try {
                const addresses = await dns.lookup(host, { all: true });
                if (addresses.some((a) => !isPrivateAddress(a.address))) next.mode = "public";
                else next.reason = "domain resolves only to private addresses";
            } catch { next.reason = "domain does not resolve in DNS"; }
        }
    }
    cache = next;
    return next;
}

export function getDeploymentMode() {
    if (cache.origin !== getConfiguredOrigin() || Date.now() - cache.checkedAt > RECHECK_MS) {
        void refreshDeploymentMode().catch(() => {});
    }
    return cache.mode;
}

export function getRecommendedBrokerCallbackUrl(broker) {
    const name = String(broker || "").trim().toLowerCase();
    const callbackPath = BROKER_CALLBACK_PATHS[name];
    if (!callbackPath) throw new Error("Unsupported broker: " + name + ". Supported brokers: " + Object.keys(BROKER_CALLBACK_PATHS).join(", "));
    if (getDeploymentMode() === "public" && getConfiguredOrigin()) return new URL(callbackPath, getPublicOrigin()).toString();
    const port = String(process.env.PORT || "3001").trim() || "3001";
    return "https://localhost:" + port + callbackPath;
}

// A callback saved for the account is used as-is; otherwise the recommended default for this deployment.
export function resolveBrokerCallbackUrl(broker, configuredUrl = "") {
    const saved = String(configuredUrl || "").trim();
    if (saved) { try { new URL(saved); return saved; } catch { /* fall through */ } }
    return getRecommendedBrokerCallbackUrl(broker);
}
export function getBrokerCallbackUrl(broker) { return getRecommendedBrokerCallbackUrl(broker); }
export function getSupportedBrokerCallbacks() {
    return Object.fromEntries(Object.keys(BROKER_CALLBACK_PATHS).map((b) => [b, getRecommendedBrokerCallbackUrl(b)]));
}
export async function getDeploymentInfo() {
    const info = await refreshDeploymentMode();
    return { mode: info.mode, origin: info.origin, host: info.host, reason: info.reason, callbacks: getSupportedBrokerCallbacks() };
}
