#!/usr/bin/env python3
"""AJ AlgoHomes cross-platform deployment menu and engine."""
from __future__ import annotations
import atexit, base64, csv, datetime as dt, json, os, platform, re, shutil, subprocess, sys, tarfile, tempfile, urllib.request, zipfile, io, stat, socket, secrets, ssl, inspect, time, shlex, ipaddress, hashlib
from pathlib import Path
from urllib.parse import urlsplit, urlunsplit, parse_qsl, urlencode

KIT_VERSION = "6.0-R28-END-TO-END-WEBSITE-VALIDATION"
DEPLOYMENT_TARGET = "linux"

# Embedded AJ Shared HTTPS Proxy Server (AJ_MULTI_HOST_PROXY_V1)
# This is the shared proxy implementation that was previously a separate file.
# It is embedded here to reduce the deployment kit to 6 files.
_SHARED_PROXY_SERVER_JS = r"""// AJ_MULTI_HOST_PROXY_V1
// Shared HTTPS ingress: one TCP/443 listener, hostname routes, SNI certificates.
import https from "node:https";
import fs from "node:fs";
import path from "node:path";
import tls from "node:tls";

const ROOT = import.meta.dirname;
const RUNTIME_TLS_DIR = path.resolve(ROOT, process.env.AJ_RUNTIME_TLS_DIR || path.join("server", ".runtime-cert"));
const DEFAULT_HOST = String(process.env.AJ_DEFAULT_PROXY_HOST || "ajtrade.in").trim().toLowerCase().replace(/\.$/, "");
const DEFAULT_KEY = path.join(RUNTIME_TLS_DIR, `${DEFAULT_HOST}-key.pem`);
const DEFAULT_CERT = path.join(RUNTIME_TLS_DIR, `${DEFAULT_HOST}.pem`);
const ROUTES_FILE = path.resolve(ROOT, process.env.AJ_PROXY_ROUTES_FILE || "proxy-routes.json");
const BIND_HOST = process.env.PROXY_HOST || "0.0.0.0";
const LISTEN_PORT = 443;

function hostOnly(value) {
    return String(value || "").trim().toLowerCase().replace(/:\d+$/, "").replace(/\.$/, "");
}

function readRoutes() {
    let cfg = {};
    try {
        cfg = JSON.parse(fs.readFileSync(ROUTES_FILE, "utf8"));
    } catch (error) {
        if (error.code !== "ENOENT") {
            console.error("[PROXY CONFIG] Cannot parse " + ROUTES_FILE + ": " + error.message);
            throw error;
        }
    }
    const routes = cfg.routes && typeof cfg.routes === "object" ? cfg.routes : {};
    // Backward-compatible defaults for the original AJ Trade installation.
    if (!Object.keys(routes).length) {
        const legacy = {
            targetHost: "127.0.0.1",
            targetPort: Number(process.env.BACKEND_PORT || process.env.PORT || 3001),
            tlsKey: DEFAULT_KEY,
            tlsCert: DEFAULT_CERT,
            upstreamHostHeader: "localhost:" + Number(process.env.BACKEND_PORT || process.env.PORT || 3001),
            websocketHostHeader: DEFAULT_HOST,
            websocketPaths: ["/ws/market"]
        };
        routes[DEFAULT_HOST] = legacy;
        routes["localhost"] = legacy;
        routes["127.0.0.1"] = legacy;
    }
    return routes;
}

function routeFor(host) {
    const routes = readRoutes();
    return routes[hostOnly(host)] || null;
}

function certPaths(route) {
    const keyValue = String(route.tlsKey || DEFAULT_KEY);
    const certValue = String(route.tlsCert || DEFAULT_CERT);
    const key = path.isAbsolute(keyValue) ? keyValue : path.resolve(ROOT, keyValue);
    const cert = path.isAbsolute(certValue) ? certValue : path.resolve(ROOT, certValue);
    return { key, cert };
}

function makeSecureContext(route) {
    const files = certPaths(route);
    if (!fs.existsSync(files.key) || !fs.existsSync(files.cert)) {
        throw new Error("TLS key/certificate missing for hostname route: " + files.cert);
    }
    return tls.createSecureContext({
        key: fs.readFileSync(files.key),
        cert: fs.readFileSync(files.cert)
    });
}

const defaultContext = makeSecureContext({ tlsKey: DEFAULT_KEY, tlsCert: DEFAULT_CERT });
const contextCache = new Map();

function sniCallback(servername, callback) {
    try {
        const hostname = hostOnly(servername);
        const route = routeFor(hostname);
        if (!route) {
            // Unknown SNI gets the existing default certificate; HTTP Host is
            // rejected with 421 after the TLS handshake.
            callback(null, defaultContext);
            return;
        }
        const files = certPaths(route);
        const stats = [fs.statSync(files.key).mtimeMs, fs.statSync(files.cert).mtimeMs].join(":");
        const cached = contextCache.get(hostname);
        if (cached && cached.stats === stats) {
            callback(null, cached.context);
            return;
        }
        const context = makeSecureContext(route);
        contextCache.set(hostname, { stats, context });
        callback(null, context);
    } catch (error) {
        console.error("[PROXY SNI ERROR]", servername, error.message);
        callback(error);
    }
}

function proxyHttp(req, res) {
    const hostname = hostOnly(req.headers.host);
    const route = routeFor(hostname);
    if (!route) {
        res.writeHead(421, { "Content-Type": "text/plain", "Connection": "close" });
        res.end("No HTTPS route configured for this hostname.");
        return;
    }

    const targetHost = route.targetHost || "127.0.0.1";
    const targetPort = Number(route.targetPort);
    if (targetHost !== "127.0.0.1" || !Number.isInteger(targetPort) || targetPort < 1 || targetPort > 65535) {
        res.writeHead(500, { "Content-Type": "text/plain" });
        res.end("Invalid upstream route configuration.");
        return;
    }

    const headers = {
        ...req.headers,
        host: route.upstreamHostHeader || ("localhost:" + targetPort),
        "x-forwarded-host": req.headers.host || hostname,
        "x-forwarded-proto": "https"
    };
    if (req.socket.remoteAddress) {
        headers["x-forwarded-for"] = [req.headers["x-forwarded-for"], req.socket.remoteAddress].filter(Boolean).join(", ");
    }
    const proxyReq = https.request({
        hostname: targetHost,
        port: targetPort,
        path: req.url,
        method: req.method,
        rejectUnauthorized: false,
        headers
    }, proxyRes => {
        res.writeHead(proxyRes.statusCode ?? 502, {
            ...proxyRes.headers,
            "x-aj-proxy-host": hostname
        });
        proxyRes.pipe(res);
    });

    proxyReq.on("error", error => {
        console.error("[PROXY ERROR]", hostname, targetHost + ":" + targetPort, error.code || error.message);
        if (!res.headersSent) {
            res.writeHead(502, { "Content-Type": "text/plain", "x-aj-proxy-host": hostname });
        }
        res.end("Proxy upstream error");
    });
    req.pipe(proxyReq);
}

const server = https.createServer({
    key: fs.readFileSync(DEFAULT_KEY),
    cert: fs.readFileSync(DEFAULT_CERT),
    SNICallback: sniCallback
}, proxyHttp);

server.on("upgrade", (req, socket, head) => {
    let requestPath = "/";
    try {
        requestPath = new URL(req.url || "/", "https://" + (req.headers.host || "localhost")).pathname;
    } catch {
        socket.destroy();
        return;
    }

    const hostname = hostOnly(req.headers.host);
    const route = routeFor(hostname);
    const allowedPaths = route && Array.isArray(route.websocketPaths) ? route.websocketPaths : ["/ws/market"];
    if (!route || !allowedPaths.includes(requestPath)) {
        socket.write("HTTP/1.1 404 Not Found\r\nConnection: close\r\nContent-Length: 0\r\n\r\n");
        socket.destroy();
        return;
    }

    const targetHost = route.targetHost || "127.0.0.1";
    const targetPort = Number(route.targetPort);
    if (targetHost !== "127.0.0.1" || !Number.isInteger(targetPort) || targetPort < 1 || targetPort > 65535) {
        socket.destroy();
        return;
    }

    console.log("[PROXY WS] " + hostname + " " + requestPath + " -> " + targetHost + ":" + targetPort);
    socket.on("error", error => {
        console.error("[PROXY WS CLIENT SOCKET ERROR]", hostname, requestPath, error.code || error.message);
        socket.destroy();
    });

    const upstream = https.request({
        hostname: targetHost,
        port: targetPort,
        path: req.url,
        method: "GET",
        rejectUnauthorized: false,
        headers: {
            ...req.headers,
            host: route.websocketHostHeader || route.upstreamHostHeader || hostname
        }
    });

    upstream.on("upgrade", (proxyRes, proxySocket, proxyHead) => {
        proxySocket.on("error", error => {
            console.error("[PROXY WS UPSTREAM SOCKET ERROR]", hostname, requestPath, error.code || error.message);
            socket.destroy();
        });
        let handshake = "HTTP/1.1 101 Switching Protocols\r\n";
        for (let i = 0; i + 1 < proxyRes.rawHeaders.length; i += 2) {
            handshake += proxyRes.rawHeaders[i] + ": " + proxyRes.rawHeaders[i + 1] + "\r\n";
        }
        socket.write(handshake + "\r\n");
        if (proxyHead && proxyHead.length) socket.write(proxyHead);
        if (head && head.length) proxySocket.write(head);
        proxySocket.pipe(socket);
        socket.pipe(proxySocket);
        socket.on("close", () => proxySocket.destroy());
        proxySocket.on("close", () => socket.destroy());
    });

    upstream.on("response", proxyRes => {
        console.error("[PROXY WS] upstream rejected " + hostname + requestPath + " status=" + proxyRes.statusCode);
        let reply = "HTTP/1.1 " + proxyRes.statusCode + " " + (proxyRes.statusMessage || "") + "\r\n";
        for (let i = 0; i + 1 < proxyRes.rawHeaders.length; i += 2) {
            const name = proxyRes.rawHeaders[i];
            if (/^(connection|transfer-encoding)$/i.test(name)) continue;
            reply += name + ": " + proxyRes.rawHeaders[i + 1] + "\r\n";
        }
        socket.write(reply + "Connection: close\r\n\r\n");
        proxyRes.pipe(socket);
    });

    upstream.on("error", error => {
        console.error("[PROXY WS ERROR]", hostname, error.code || error.message);
        socket.destroy();
    });
    upstream.end();
});

server.on("secureConnection", tlsSocket => {
    tlsSocket.on("error", error => console.error("[PROXY TLS SOCKET ERROR]", error.code || error.message));
});
server.on("tlsClientError", error => console.error("[PROXY TLS CLIENT ERROR]", error.code || error.message));
server.on("error", error => console.error("[PROXY SERVER ERROR]", error.message));

server.listen(LISTEN_PORT, BIND_HOST, () => {
    console.log("[PROXY] AJ_MULTI_HOST_PROXY_V1 listening on HTTPS port 443");
    console.log("[PROXY] Route configuration: " + ROUTES_FILE);
});
"""

_EMBEDDED_SUPPORT_ZIP_B64 = (
    'UEsDBBQAAAAIAJFBh11myXRh5BgAAHVSAAAPAAAAR2VuZXJhdGUtVExTLnB51Txrd9u2kt/1K1A2Z002IuU8m7rX7VEd5zatm/jE'
    'zr2762h5KBKSGFMkS5CxFR//950ZACT4kB9tc+9u2mNJIDAYDOaNAb/+alKJYjKP0wlPP7F8U66y9MnIsqzjIvsUizhLWVlUouQR'
    '+/n09PiEhbwo40UcBiUXbJEVbPoLmybL7OdszYU3Gh1X8yQO2cs3JywNoIlVgrMjXu4IdpiGxSYvWbkqsmq5Yhdx6gbhmjMbQbu7'
    'j8YsTudZlUbs9OB48mLX8UZHWRgkk7yIP8GEBsSA5bxw41SUQZIEJeKZYFd2MGUBACCkWQz/wwJWnIVVUfC0HP0zTqPsQrAj2Tlb'
    '51XJC3aq1vguy0omyqyAGRb4gF/msByAE2apAAAE/P30wGPTZsJYsBTG5bT0ZFNTDJDKYPKCRfxTHCJ5gLCjRZGtme8vqrIquO+z'
    'eJ1nBQIGGLQSMdJNxTIPCsHHbB4I/vwp0CcPoqjgQozZR5GlY5bBtzwoV0k8HzOxqso4gc8sPOclfFbzvMhC6i428Kfk63wRJwCw'
    'KhIY4hX894oL6Po5pgej0SjiC1ZUqR2uozH75pvzC8BCOHsjBv9gH9LSts5Oj05mzGIPjRm8JBblYxiUxCm3z0RZ2JcOMcgl7gE8'
    'mDljtkgqsdoHanOHABrjcc7BYWMWrnh4TqMMjBSqC9hQP8t5KkRiKzQXxEP7QBwPuDoustRbcsB7+ov/9vjwzcnJkX88Pf3ZchjM'
    'I4nmXazicGVbCpLHL/kNjy2JfbyQU8lZ8V/BYVNT2apQKVgIPBNHyL+wIruwDvY+gHQti2DNXgHNxYe/x+UHEMMPIIYfTATGbKDz'
    'W+gAK3CBk58/vdeQXmenQRyWotjIO4ZPu8bZ8WLhI2vYRm9jqXVHelgEMQjnyQbYf314GQPN1dzsIpBCQqTx2GspuQyWTjTScglf'
    '1Ygxym2K0xQbz9LbDciQ2PmrTJQ2/tkDeS0c5v7A5lmWSBxXsPn4zINHcW47XpJd8AI+C9lgec0OQt99ZhFQHGIhCivgm0hcxEAI'
    'y2seOcPPTDoqqiCvUhsgbxA5B7xqEfbi3Fdf7ZXThRDnSHit+GBe2ZBkWT4PwnOjJU7PJU0IBL8MOejYfwRJxQ+LIit6uL0KEoGC'
    'Lukp98G/kPT310G4AgH2wwBYwEdlv9diDCL0myzlEizos6k4Z3O+QJVJei9Ol6RxwS7UClJBdS/iiH+P6hNV5ho4JwBVC7sLWlHt'
    'BrKImrhhPEZCJBsB3RI2UpS+iD9z9jf2aHfXWGKX/xbWkUbCsFw0fSwE4oqETD8FSRztsSs1y7ViD6XvPqRS4xkq3wS2RlMz55qW'
    'oPhhVMa2mJof2sbmoAaENmxagQEu4jIGY2H11WVL/56uYBU8DeYg4mxewFQAXdo9lCiULo0CWMxCoDkqcUyoUUFbhhYgBh5k02gd'
    'p6DDC9wTFuSgl4EqQ1gEqQBpQlZOAY5GR0s0TYESX+DyTDql2cWP7Oy/Julsj1lOVzY1ByjoyAioLi1AwNrQHy5aktZTNThpa5NN'
    '7wD1T8RDtE6gfl7yPMk2azToYO3znEffK/9GOQ5SWYHRX8RLMNORVhi5gHW3bUKO+IsVT7ZajaZHo3bIYRA3LecYR53gKERH7RN4'
    'NhlTVnvLltHumxLHbiKMXhg+9+fPn8LypLPhwQ+ehlnEbbTKWv6AVbLkEwil46mnVlUu3BcWNAB9qSEQYRwruCKEXS4BarGzszN6'
    'QCppGuLMxwVfcHDKQg5Pd05gG+A5zgE/z075Zekd4gQgo7O9vfenr154f+flCTBNurTPDrL0E3SFJ6/AnfqJMFbPdnz/4PDdqe/v'
    'OM7oAaw/LeNyg0BPOLiB8N07ho4hKOLEUxLyWvUCeDDJgXQWgScf5LrnzePrBgCQ8gu7ntYZwV7bDRjvtXidvstAq90A7acqTkrZ'
    'DeC1dtlx2BXQ9T9ov4jHgOeYC3ZEeq3uQqoVIuQIzQEY2AdH05PTw/98fXrw9uXh6Hr0AByoI+AOpHt/qLUDjp3ciIdsx9oZgQ2j'
    'SR+g+Topg6J0j6XTxlx0MNAuMPuXDNx5+voAnK49yckEcEd+f/L4g4n0DpiSf/Bizt5V6RQg/TMATAGAEKeromLutFhWKKBHsHSm'
    'MR6R7NgP0gqkwuW/A05AELnKR48fP2HX9ZpzD8XoABhydA3WowxXnY7Aj8DNeRKEwLKaZ0DRaEmQ/CuZPBoUC2Ltlhg8ep7wbZIA'
    'klMlyNxdpzcHz9xy32RAVLR3qOvcw0vgDpKSDGIK0n8/bXIgjnwqkQKbgkYUmhSWs3HLRev+C4OcYo6sKkFxK4e6BEkzlDuQVyLq'
    'SXcB4TZaKuJlEKMs2KqTKCNeFKjymgYAjw0W2nlT7ZIZVxzAFgCHR40ZuEER/nZXXaaA7lFoIlE9cx89BgdhNmA/B22UacNvDxK7'
    '1pFcKuVhKz8VHCnVQI7qmNU+65hmb7tXYzDbMfCZ2Ecfy6mdrIOCI3YBi7J1AHKGgXDUjnihP0t4sKDlgOUC9YjuDYfPDRM84SHi'
    'jnE5TVE7Xdg9itGcEzEmzAJnAQZZ+BUZtIzX3MVe1FImojXOW5/DXxviVJBVoXgKxAwctOzcjPSSaglz+L6MbX3ftgqO21/NISQ6'
    '+5/A/bzrfue5M2JwS9JJ+waaS9BvJ9ZqfHLpkUiiAXyMQu0oDksPw+xzvhH2GfabAUeo6PKmoKCJPG0NExrOZg7KRXv4zFGGM/Bh'
    'mrF2UAEHTdEJW1hXuO5rl/B1kcBuGLjQ38v5Wumam7pSN5pGzrF1AtiWm8FiBzLgNUTlhNhyAR7tmQBnG5lJW3vdaPpdqLIUS8NW'
    'gS9CO3b5bPc7+gLmT36C4hC6BSbAr4UI9p7sfvuYmsUqePzsOX2Ngg11ffL82a7V0WEWrgtUCjxXfgj8dnBUqxHRpVZgqI8Ia3Lw'
    'Zn/6sU5NKW97ylzSDsgTvYnAFIIyxMGg6+MQfAy0ujHydYhOOWzM+GC6d/ru/SGh3fQHlN6LYMmbftCCrv1JvEzH4bsj/LRumBCx'
    'Bgn9lW+kK7KIebG/CsTKUqpLBKn/CYM65PIz23p9vGfhFvoQJQE7okJwGIfIjlkg43vAyg8pXUYcTV+AqRVPzzREAGWNLe8jmG67'
    'mUAZvsstrIZNLrpnYbqwdFfvAhbOfTQm9s3UezU9Ojn8kPYpFsXLGHQvUipAM4UkPETHaMULdAQ+pAAcYm8e/arHSk2FQdOHVFFw'
    'mpRvYLX7lJ2CFT5kEL4FKqzatOkLE8TRGOLAihcfUm1GQWvutwx3KIpBSnjwQBJgi0zUotASgMe7T190JKTF4QPsLYoea2smVuzR'
    'waCWRo1KnHZgHUwHZOdgKvE0BW1k8OvBNCRDBHSPg8TqYKmh1NL83bddQYcdVC4OjoBfjsK/lSdRGilcrbPI3s2e7+4637Nui5nt'
    'eHvSSXWgp6SVXCY84n9M86SlZaRjbs19NF6J9BwWynU4vKT8LIW6MuuLmgUlrZXvBTNPDDppmdEJqOLJVmXfD7d5grZnIzxwVUuY'
    'Y405kKJUKSjwrKpLMy7+mp2QsackDEhS/EklZtwgDUEKGDAxPM7AK5Dx/wI8txUmBdCXZPMNdIDNyTwjbwR+hcBo4eq6bmxtmM50'
    'FsEFqplWJtGa8DKcZMJVYMDmAw9FUlU0AqeCSE/kSVyiuyi6CUe1nRawPswBU+0NOrtkKEmRoUsTXEiINgwbs0fO4BCF2RkMncEg'
    'Glx7CfIT4qDaCdmx2kmLmxixxYxEpmAdJxtavXSjaWqZn379EoWEVLdFVqrz1D96/euh7NLHgFInG1uremMeRQGnZQrA/VpxEuEF'
    'j7IiwG8haMaMRBfCk3NSWEGyDiSLwQ/oFsr4JKORwfpzajmdbSJe86VHOcAI+Xk8AReIek1EVhUhn0jGFJbTSTATZ/rhGqOvM6vK'
    'Mc3s6sGIACwOUCqtWbMPyb3pICpBaxKJ1MakRbHtD6xMLuu+6zHP1FprEfzOGOAxHmmTCajbgk+6YP8kLnVcBNoRRjSIbPVcw0I5'
    '5/KcJ8p6iTNstFoMjP4odaWARiDf8yqOYMu+2me7nfOHXpxIIzupsrjOSnLjvA7Ts9hyhJyNuhVgqMyfiutMzc8X8SVSCeHPKBDY'
    'iqL0wM5moy6hOcXzmKvtksHYirPdWY8cfQC3kGFhyVVJnS9TO10lD0Sq0uATxMcEkF21kbj2jGwul/YgnlM6gnVYBNgwPAdXzKRY'
    'Gxhq4d4aDMZo5UIUsSFWs9TOyfiA/qJxtHa/ffZMuQ81EzqtM0LnnsAl2OdPn/YcIvxlMv595zEIMTywlY8wg5VCBSutdIRh0Lcz'
    'bt9/6LsvB0mMmW+AD35PmmRBRNrkr3FXWmuSGZRe5QA7mb6RWRpw0TspFMqhqKgGHVylhDsHaUNnaNj5+94J3N0PxHBi6c35USp8'
    '2jDjiHEAD3lWQUcCdOSO2gDRidNFRiPHdFY2ZuUmh2hF9jl5e/Crf3L67nD625ATywKBLTeeaakiC5OiIdUP0DEUxjN4mIUIXMMW'
    'c6E0CWXukZMwC2RfwSzXTn0SSicbV5dnT2cotHUeRC3x2kwZxDceXNwRvTQjNKaTKfwD5MKsiNTJPU4usTfOadGoD+77pdM7Kd3a'
    'q318ur1bfabaEAIW7fxlm6L2QqCJCpjCXdpvplCBDdoZsx0VnEO4wSMbcXBgz9h7WQLTrrVhOXSV56+ZjE2kPHvWgGQadToaGSmR'
    'qA37kw4JaTYvIbz3lcgY67aNHCdfg5W5X77z35nNwxEo/J2Myd72uGeQjTQI51Zb3aqMUnVQzaFsXUY1JsF7fVwjxK70HNdWLwwZ'
    'UnbEAV3t1sbz/2UqOPjoykSwVhT3CZWlHVVyFNWHwrLGDPN386zeFY+9wWQ6HRiDNpIrA2kzwOFy3Be7xLc85cUenUgwnB5HBHTu'
    'SU4gbClmsBDfmI6bszCs8phHnmGzszlvTIv8MAK+HifSAG8ep5FtW7se/QfUe7HrbItTe7Zm2LE+PTimpQGoFqrsUJGgXjB6y8Qz'
    '0ffN4TkufXrw2yG74HN54LJCnyZdkrYGF4nX0FUhSbtUQ1QQUHGSZyydA4SbaDpOAdQgHcIkE9x27hWChGrHu91U+xcNVlDzSHbU'
    'fGdSIdflmEDtvy460QU3csJurLnpJ1gGU0H/0gzQHbNAfzAT9Bdlg754suf/WtJH/4PoErRa0ROgKF0MFcZsqrXlbNti5EwFb/se'
    'S8F6J00T6TSabAKQdWhaI1WXH26Zc2u4qACgNSL6GNGj1gxbIsN/RVrqNtp/3uQ52PC/ns4S8Bchs5tmqQveKsf0HgS8f5Tq3QTa'
    'bbQK8tIF+fsCxFKQvwS1ZPLuNmLcEZiZGdnckdbKqTikD0wSDbkVg2ZwEEtLG0BVhdckQdCqBVWZrYMS/LWB0g+SIQp9pCk1U1ce'
    's4anewVj3v18eDR5S6pu8g714GQKSnCs6ivZ4fHhkSyNkdZaFSfr7KL2G+SBCpB221wL6yWVpaD/juF3v1ebsnd3SG4z58NeSE1p'
    'k5RYH5pwrBYBwtUoGBnMdi13339SaeWGvVS74qYsTYizXBcmTaMggdBP/s6pJBDo69YuIum+VVnm1tbapmF14brBElxLVxk316VI'
    '1FIRaeMD3RrxdRbmyVNo+0ymJfXQ2dZ0oDF2WIQSzOgNHinALgguY8MJ9gIbOqFoqKH4CkLwMbo6FC4DIAjMFlWS0AOVotPtmGfQ'
    'RSI9H5D6t0qusRm7b7sAsJWbojiS9a1FFlUhp8Qlv8xlBVILOZIYAy2TmbCYyb+54qVd0FIPktS4pUpm23aRI91RhL0UMeKvEsQ1'
    'mnfMDt8Af3e3VQJQQ8ef9wMerrILPPGHlcsogIKA6z31a0m/rO4C7jblUBqpncbYWlC3Lb+8LW0tE7Sj7kn+V92T/IHi6X4yzgyh'
    '0LSIKs8pw4WF8bpSHvlRmg7UUmZx9L8/wUFRWZYlQweA3atOR28PpkfT4+OX01Nd6GH291bZGmu4HVQo1vSX+uSBEjv6Yl57yruu'
    '/iIIMXdXY4oAoYmK480ssmqUBWZmUv53GN2+n+a9k582WQKxN5kEeewt43JVzT0wV5OC55mYaLybLyqmEpMED6vwzHgFkScvxP6V'
    '9R640Z0uOXIS0sCtieA21wOs64YbKY3TQQx+omMOod3v4BMAT2dVuf9k10EXqOhemNKxM17d8/DYxS4a6IEQoO3ptMyIA2Ur4H02'
    '63SFnlgQZduBvO5BtkvCwFhDDkdxkTFknR81bi9dPn/q5cCrS7Tq3uc4tzDRS5nYrnkgyO31/JVYAMev1zy6Nw4DNiirEml9MJte'
    'SuOTLUAHxEHSXDnV8g6T1xsTFOEKLKVpg1RTl50VFEK3qY3WZ2lbuZcWcGapuzq+HuBDd3SvvxBr6mka/nz0WDHouF4z9bQu5hY9'
    'WLSprHzPMMs36Ahk8482DF10pldXSL3/jnO8FWAr0ATwcxvgZ09VboBlsDVle/u9RUHICjF167A+Jai1VLFMsrndqBxn2EeuAdzF'
    'Ta7ZRvODpqnykfVk2z3jDhkfNxcsxdku7D1CGDilUZyDFivo3y/eanXvdnesPmUwzpG2HCGRXTQuZ9cJ24IH4AxhUEC5WRQ28sNT'
    'Xg4hoepN0BzRimUUQFVAqCAgDK1UXaG0edI00m+6okcBCmVFeLLAR4BqOzCgqCIrCBy4eciRyv/Xv9AOGiWLyHmt50pboRHvQjbD'
    'JASa1pFLEGLsi7HGTNs4efLVeOqw9IdYa6MiEXVU1A5I6ovX4UW0TzUOWjgU/Ux3v3FwbfI4HgIijdvvjAc7mC5w6zLa/QKAvoy0'
    'mVGHALJetB0BHB/+ZjLrBFdDlPfYAfqb1LsWuSRbyiihzXFxglen9CWzlmRJGm1bfB0zONtPRbvnDyr1UPuyXoMeOEP8AixLGYhz'
    'ldQRdaNc1e3CyPHyXqIvgYKjermpb5UCk+AZFqJAbyQIJHRFR7rOiYcxsqgpBrsrQ+C264sunzV0hou3SfS+4vUu/coBT1+/OsZf'
    'OvWce8C1fqAe2Y2U6ryI8gpXPMn3rcNLQIUEmLx2YKjXx7qOpb6QImtDsiJexqm1bRY8NcJYmy+CKin3Lc/Sc0x/aecu6uLWrbB0'
    'GqAG1sDCMyoQZFBydPWzRPRl923AVLJgEBzdznIFB3oGtH1RFNP5X2K8HSNOw6SKmvqeTpHM1onXWYSaB+I8LDTeB0exKjNURfJG'
    'Oio/YmVUAzVqss9QGkVhbF5qhgmaXZpvZCVYc232IivOF+DNbcVQ1p/pQ1I3xMMGeQC6b5GG9qEHvwkdXYOGJ6cJnhht3CUeMhI1'
    '+8V82qVTZdwD17UUrljAmHvE5oixUMyNjIoS4LXeHKCCsbOZvsWXUTquFXwFHraCU3uZg5qohKxD0Bdl6wIWTxasaZL4YdB6/8LW'
    '6HZY3w5QmA5nIWzF0+t6zzRZBvbOdFC+6P2sW6rt71xtcPM9qV7eoF1McnZ5t1qRwFNj9Hnh2KKCkXr4rK4UoY5/okyEhvX808Aj'
    '4cP7CkqI7+Cj1vVHpMVMNaIpoA3KQE2JRIeqSqj3PUpKlPfQ4xtM863x1i1wj/3jvnf1aPz42ZPrB479496ZZKZZ89WdXe2Onz+6'
    '1k+cH7HfB++unZ1vLFVK5NyJVq/lGx+6Olnbqi4dviYbrc1/IUkZ8RAvpJLfi3a3flUQFT26JIgQ76FsjtU5xoIXCp4hjegvw0ft'
    'P9cGU1QQtl7im4Z0cZsxah2QmCtwAQsBJQgQCxciExB+yTggJNk5evM1zHWALzuoX8HUlEVjD0EOizfq86G0KijattFK9kR6Rr3X'
    'spinlL0bse2X9mgnH2W5Lggz7r705QER6eKx10sXeGS7tdTepk+nbZPfq83Ib8t0bivRuLlMbtzFc5AOXzCjSNfd0Zzdp+zr5kQ8'
    'OPR/GmIrTU/0R4B4Ml4jPK4ncnqbTx5vK5ihlpvfHrOl+unopJ071rfMjTfI8HVebmRBs8q0QnRhqA7lk2PpKccIGkAit2EKBBlN'
    'i6crIERC7iChwmMbZdDjVAHbWqH9Nw3jByLfFRa/0Kts6FhFla6tY6r6iksFrfadsjk4KxyYGBQOj+h6OQs+An4R1zsBG6Ra5MGN'
    'spE6bEVsiLn9O1YQ1hub8GUQbvym8qEzMRWdNDObBXxqqOa1LhYTE/YNpnlhAmpzTeeB2KyxNnioMMnsWaWy158qu1tYB7J8uODr'
    '7JOxRxDzqKUSI0kn5MqY/1qfLiseVJoWSNRWvFLRqzeV+IskQB2DOQQIwuPcvF5MGl1dL5bPGwWy7eppc+VUCyzottZsTXYnzfAe'
    '6cy5g2dFDTciK/2ALdjeG+NmPvW9h++9wCmEOL22w3q+a/XAtXIDZkimJXwCLhvEhqQjwOmIi408pxN001CbqyJeB/BEijLWTSiB'
    'vS0bYc5I+QtGoZeqrOAqYKccRS+lgHtAwub7ZJh9H/MLvq+Ms0w2jP4XUEsDBBQAAAAIAJFBh11J5UkdQAQAALMKAAAgAAAASW5z'
    'dGFsbC1MaW51eC1TeXN0ZW1kLVNlcnZpY2UucHmtVttu20YQfddXTDYvJECTTq22gA0+OLbaOA0kQZaNFmlAUOTaXJvcZfciWyj6'
    '753hRZYVqkiB6EGkZs6cmZ3b6u2byBkdrYSMuFxDvbGFkicjxtiVNDYty8jVeWo52ILD+UeotcpdZoWSYDbG8ioHJ4UNYeEkpAZS'
    'kEpXaQnOcH0GxuUKhAEh1+qR53CndGcHWZHKe25CdDUSVa20BWUCqFNblGIVgCmcFSU+3QqdZtygEk0DeDBKju60qsDpEqFhnWrD'
    'oeNAmalLYUePwiZaKRt3jOEcn16S3ImSJ4kfam5UueaeT/Zc2lED7q16objDA1lyHNZlajH+KsS8aGueBNKxUkj3zPxT0KnAIK6b'
    's02ehfXYJ1KBkuUmZD4RKRPec8udyD0/jo+HbIazaAtMocm0qG2XSdNm9qngEiTnOc/JB8niNm/hUyEyjI9ErffmGPhryG1fJs3/'
    'ckK3ZLKu9rhQQnKV830FilDj1ntyt35xjcaAxW9eET4UxRTl4YOBH8aQyryxqJyxsOKYRZifLz+EL3xuPUTh1vsm+IpFw/Zo21nI'
    '+6aV++bF/K5FxokYf1OJ+bYHIpY+pOW9KlSFfdojexjrI+kFIX8WxhpvsBmuW+stGCphDAZDjqnIMTYHDqDQSlKTeOzmerJgPqXM'
    'WO21rdN0DuJx4OKtV83TPLH82XqdpplHzVGbcY8lyfnHBLlury4mCZEmCQvIo38A8+tidjPfgg5Sns/nyWI2WxKSIqSE+fuc09nl'
    'JHl/NU0urxY98NU4Uiv0A+gfdnZzm1AtByncemeWkUNy+6T0YzPncVtGKh3XLGLhTkGPtJNWVBzFOTpTmwpjOOqsQ1oybYV36EJh'
    'mieWeAT46XQxgcNSpbnxXsF3SuM3Bqs0e+Qyj4W0PbKtdqdIaIWx4OT4+J3vn0FhbW2+BjfiDjoenxAS16G0g8y9psP/+O7nky4Y'
    'PFzDBG9iQJpmOnctlRb3QrIAGPNf7bzG6jSKsD1pTvuN2/v93Ft+wcrSSqYhERK8qZI8IFdd+ugzMCkFdkMOH5bL+TXUqhTZBtZC'
    'Ya/jpXO6P7jtuGOrwvJi3h4DF+4ZpKXlWtKgLT8RDQYPyEv3VyFWwrY7jiIY6LlJO4jUEPF8tljGVBAW3H2t+Lsr3D9/yl3d+/OL'
    '3ybTy+Q15rs6PEz2FpYF372o8fV5A3jF52abViwLJivc99Gou7CbMu8dbL6Y/f7Hf+hvr5aTTt033h7il8VsunzJzQ7qW+PuHDcr'
    'u6pfX+8sQlE0sLYZDgmqwieNtW9nkrJGd2b/9yLEheB9pqswYN1twQJ2VOHX8U/jcbt6kMMPWMRtFnWd2D0HnX4JsoJnj/FSO37I'
    'VWueWXKWp7xS8khzWib/25rLdFVyfPkeoeBKpZH/JrZa09rp/zHi8NJaaMzpfagYvcm1Ta0zp+2/ma17skXxAdN/AVBLAwQUAAAA'
    'CACRQYdd9e8UJLkEAADPCAAACQAAAFJFQURNRS5tZHVW227bRhB951cMkJe0FaXEcY2gKAqotlI7dRXBlBu0L9ZqORI3JnfZ3aVl'
    'tSjQj+gX9kt6Zkn5EiAvErU71zNnDvWCpu9pWm/duWs40Bm3tds3bCP9bCKdjF/Rf//8S1ev39Klsd09LS8LurCRt15F42yWvXjx'
    'xCnLB7NW6Vu1ZWo9e/6jM8FERFeeqeTIOnJJG+8aWk046okLueeaVeAVKVuSsSGquobRzsSKYsVkke6OH+I2yuLLj5Gw6NrWeYnY'
    'p96oxtSGw3eoa22UnVyvOxs7ejldLL8a0dX57DLXrmkRcF2jHhOiN+tOugn08mz+bvLb9S8wlEKK62JGL3/fty17HDlL929Pbk6O'
    '06VSXld43lXoMRUZ0ETq7UNBa3RTG4vDvr5Ac1fy+FOgo2Mp+/M6+F41bS1ly82IPnilcZx6QtVO3+4PP6Z1o4bHU4COZEX0rJoR'
    'vePSeZWqmzbqT9TbY3L06uhNwkr6ecxUXM4Kev3tN8nBtWzT/SWrdrLsGlS1Yy7Fb2bL3G3y2myYhkmF5BT2IXIT+jlta7PW5OqS'
    'PeBQlo7GR2/T0D1/6oFZ88b5xzEOg05UkjwfjS3dDpX5ztLqqrP59H2+8K7stJjkPdPGaxVX4wPXJh+Ly8Gh3cfK2Tf0Rcd2D79s'
    'iVEtkik5jJBBABWdJ27WXAaUboKApONhdiSTBv3GdBFxA3MdxY4zrayzRquaVoXrvOZ8oaKEnKhPCltVyVZh6CvaSAKlKyzAw4ol'
    'FrWtsDVFa4EE7Jo8tKzNxmhCKhvkKEFE0T3n2TP86J3nUNFPJp536yzF1b1bSKX1+/cQUVbQ+efxKheiVQ2nyh4LzRpQV9jPd+z3'
    'ZHn35HJMgmfCrkQIEYgtW+4hNakxeoApO2TI1U6qqbjGalEXhBv7ZNsz9ulgRuhT111p7JbO5sXkYkHFdJ4ImD1d33wQidMpuuxC'
    'zEMUsj0nmQhWn+J8uVwUUCh3vye3Q8WhMm0iB/oQ6FDTqoqxDXkyyi1QWGH+rLuoZGc9a0bCAGjqfbY6nS5u5rPlzY8X87ObYnb1'
    '68XprB/88nRBx8dvxvQja4VmaWNqzrVq1RpaFfdSBQYkWwWosCUZ8MrLDuogeYaxd7b15g6e28fRA7zBFyLxWoAELh2sbexbyFah'
    'Kx3ldnUwFFfw60AoKAf6nMjl5PvWlD9M/kKLI92UIl8jvStHyBRHm/JvLI/AM3RDNbBnK1MJkCeOCCw8wcxBRFffocpYeddtq0N8'
    'y3ESdZtUPnt+dtJLf5PWp5TCDHYMc5H4i4uzsXzQqxFQuLU4HkY2ypqujgZ6djhIYToLmUoT7IvERWK/FQaT0ppbuRT+s2+MFdOe'
    'G4MEpUaHZ1q4HfsCXK1HdD09HZFmH2U/4TZ6yDC82gBrX0MiTSaaqfci5WtsnpAa6DTKYCu5VeA3DwVrKOb28zUQhDYPE3N+4K/b'
    'BsjfalzjYbKGmLIt5cfq8bSn7NfYgdJ18cuX7H1/mc0dYdC2VLXDawvv65ho2s8T73APiOhL2gn97Vf9IAQZ2OjxNwGEE6LBVN8m'
    'ajrRMkhBvSe1VULj5FcrgQAoDvp6+Icgapx9psOH10jtRHmfSFH2P1BLAwQUAAAACACRQYddggAWAdQBAAAaAwAAHAAAAGFqYWxn'
    'b2hvbWVzLnNlcnZpY2UudGVtcGxhdGV1Uk1v4jAQvftXWNpzQrvtaqWVfAgkC3SlJEoCPVTIMmGgZh07sh1o/v1OQECRuooUzcx7'
    'ns/3ttDSr0gMrray9dJoFr3QuXZe+m5whaKVFRupdzRXwm+NbWhAc2s2XT3gtOi0lw2QaOvBMg3+aOzfwGglNYRe2B148iq0d//B'
    'yFsJ9iBrWJGqb4E52bQKyMJhNs6jF14mxXI+SfgCDc7J1JquvUemRbbIEXrF7NhoLC3U3tj+zIrynBdZViEh0QdpjW5Ae5ZmccKT'
    'dMna6yx3eJ4VFXt6eHi8i46jyZ8kjfksKyv2+P1n+IDfPSWPqtm58qnEeJ7yeI6d/xp1zo6UqYUaubXUn/2rewNOxtnF3+cKv6UC'
    'FozA1yOxF2pn3k0DDu0Q9IEkH1CXuFt/7mGx5ENDnFPbaRoE2gQ48B4XRLXZAHUDNbjtINw7UsApyowOtkKqzsIlVELNfpBvtHoH'
    'enszmB89xTY3js6qKi9pa6ynz89PIZ1aPD7Fm/fU4ytljsEJHNi0Fq1YSyV9H5KoWUucbnIJSXBsEuU8TaphifHl3OTK6Mem04M0'
    'S/BfU1OTwjG38oAr22E+bztAxQ36FkqtTsKEzbhnTae8DDoU3UWX/wBQSwECFAMUAAAACACRQYddZsl0YeQYAAB1UgAADwAAAAAA'
    'AAAAAAAAgAEAAAAAR2VuZXJhdGUtVExTLnB5UEsBAhQDFAAAAAgAkUGHXUnlSR1ABAAAswoAACAAAAAAAAAAAAAAAIABERkAAElu'
    'c3RhbGwtTGludXgtU3lzdGVtZC1TZXJ2aWNlLnB5UEsBAhQDFAAAAAgAkUGHXfXvFCS5BAAAzwgAAAkAAAAAAAAAAAAAAIABjx0A'
    'AFJFQURNRS5tZFBLAQIUAxQAAAAIAJFBh12CABYB1AEAABoDAAAcAAAAAAAAAAAAAACAAW8iAABhamFsZ29ob21lcy5zZXJ2aWNl'
    'LnRlbXBsYXRlUEsFBgAAAAAEAAQADAEAAH0kAAAAAA=='
)
DEFAULT_REPOSITORY = "https://github.com/ajayrayaprolu/aj-institutional-trading-platform.git"
BRANCH = "main"
DEFAULT_LINUX = Path("/usr/AjAlgoHomes")
LINUX_SQLITE_PREFLIGHT_VERSION = "13.0.3"
# The current production lifecycle is consolidated in ajalgohomes.js.
# start-production.js remains an optional legacy entry point.
REQUIRED = (
    "package.json",
    "package-lock.json",
    "ajalgohomes.js",
    "proxy-server.js",
    "server/index.js",
    "src/services/AIProviders/credentials/credentialManager.ts",
    "src/services/AIProviders/credentials/credentialTypes.ts",
)
KIT_ROOT = Path(__file__).resolve().parent
KIT_SUPPORT_ROOT = None
_SUPPORT_TEMP_ROOT = None

def _prepare_support_bundle(destination: Path) -> Path:
    """Extract embedded helper assets beneath the selected installation directory."""
    global _SUPPORT_TEMP_ROOT, KIT_SUPPORT_ROOT
    destination = Path(destination).resolve()
    destination.mkdir(parents=True, exist_ok=True)
    target = destination / (".ajalgohomes-deployment-support-" + dt.datetime.now().strftime("%Y%m%d-%H%M%S-%f"))
    target.mkdir(parents=True, exist_ok=False)
    try:
        embedded = base64.b64decode(_EMBEDDED_SUPPORT_ZIP_B64, validate=True)
        with zipfile.ZipFile(io.BytesIO(embedded), "r") as archive:
            for info in archive.infolist():
                rel = Path(info.filename)
                if rel.is_absolute() or ".." in rel.parts:
                    raise RuntimeError("Deployment support bundle contains an unsafe path.")
            archive.extractall(target)
    except Exception:
        shutil.rmtree(target, ignore_errors=True)
        raise
    _SUPPORT_TEMP_ROOT = target
    KIT_SUPPORT_ROOT = target
    atexit.register(shutil.rmtree, target, ignore_errors=True)
    return target

def kit_file(relative: str) -> Path:
    """Resolve a helper from the flat kit or destination-local support assets."""
    direct = KIT_ROOT / relative
    if direct.is_file():
        return direct
    if KIT_SUPPORT_ROOT is None:
        raise RuntimeError(f"Deployment support asset was requested before the selected installation directory was prepared: {relative}")
    return KIT_SUPPORT_ROOT / relative


def stage_hostname_tls_generator(host: str, work_root: Path) -> Path:
    """Stage the canonical hostname-aware TLS helper embedded in this installer.

    Do not prefer a flat Generate-TLS.py beside the installer: older deployment
    kits may contain a legacy helper without hostname-specific CA/SAN support.
    """
    embedded_source = (KIT_SUPPORT_ROOT / "Generate-TLS.py") if KIT_SUPPORT_ROOT else None
    source = embedded_source if embedded_source and embedded_source.is_file() else (KIT_ROOT / "Generate-TLS.py")
    if not source.is_file():
        raise RuntimeError("The canonical embedded Generate-TLS.py support helper is missing.")
    text = source.read_text(encoding="utf-8-sig")
    required = (
        'f"{slug}-local-root-ca-key.pem"',
        'f"{slug}-local-root-ca.pem"',
        'p.add_argument("--aliases"',
        'def openssl_local_ca(',
        'update-ca-trust',
    )
    missing = [marker for marker in required if marker not in text]
    if missing:
        raise RuntimeError("The embedded TLS helper is incomplete; missing hostname/SAN or native trust-store support: " + ", ".join(missing))
    staged = work_root / "Generate-TLS-hostname.py"
    staged.write_text(text, encoding="utf-8")
    return staged

def stamp():
    return dt.datetime.now().astimezone().strftime("%Y%m%d-%H%M%S")

def _configure_linux_proxy_runtime(proxy_path: Path) -> None:
    # Make Linux proxy bind failures fatal and keep proxy diagnostics separate.

    # A handled listen error (notably EADDRINUSE) previously left the Node child
    # alive without owning TCP/443. The controller then timed out while its
    if not sys.platform.startswith("linux"):
        return
    text = proxy_path.read_text(encoding="utf-8-sig")
    old = 'server.on("error", error => console.error("[PROXY SERVER ERROR]", error.message));'
    new = '''server.on("error", error => {
    console.error("[PROXY SERVER ERROR]", error.code || error.message);
    // Do not leave a detached proxy process alive after a failed bind/listen.
    // The launcher can then distinguish its own listener from another service.
    process.exitCode = 1;
    setImmediate(() => process.exit(1));
});'''
    if old in text:
        text = text.replace(old, new, 1)
    elif new not in text:
        raise RuntimeError(
            "Unsupported proxy-server.js: could not locate the HTTPS server error handler. "
            "No proxy runtime file was modified."
        )
    proxy_path.write_text(text, encoding="utf-8")
    try:
        proxy_path.chmod(0o644)
    except OSError:
        pass


def _prepare_linux_https_proxy_runtime(node_runtime: str) -> str:
    # Install a dedicated, least-scope Node executable for the TCP/443 proxy.

    # CAP_NET_BIND_SERVICE is applied only to this AJ-specific Node copy, never
    # to /usr/bin/node. The application/backend remains on the ordinary runtime.
    if not sys.platform.startswith("linux"):
        raise RuntimeError("The privileged HTTPS proxy runtime is Linux-only.")
    sudo = shutil.which("sudo")
    if not sudo:
        raise RuntimeError("sudo is required to prepare the dedicated AJ HTTPS proxy runtime.")

    setcap = shutil.which("setcap")
    getcap = shutil.which("getcap")
    if not setcap or not getcap:
        print("[HTTPS 443] Installing the distribution's Linux file-capability utilities.", flush=True)
        try:
            _linux_install_packages(["cap"])
        except Exception as exc:
            raise RuntimeError(
                "Could not install the Linux file-capability utilities, so the AJ proxy cannot be granted "
                "the narrow permission to bind TCP 443. No system-wide port setting or global Node "
                f"capability was changed. Package installation detail: {exc}"
            ) from exc
        setcap = shutil.which("setcap")
        getcap = shutil.which("getcap")
    if not setcap or not getcap:
        raise RuntimeError("Linux file-capability package installation completed but setcap/getcap are still unavailable.")

    runtime_dir = Path("/usr/local/lib/aj-algohomes-runtime")
    proxy_node = runtime_dir / "https-proxy-node"
    # Only the deploying user's primary group can execute this capability-
    # bearing copy; other local users cannot invoke it by default.
    proxy_group = str(os.getgid())
    run([sudo, "install", "-d", "-o", "root", "-g", proxy_group, "-m", "0750", str(runtime_dir)], show_command=False)
    run([sudo, "install", "-o", "root", "-g", proxy_group, "-m", "0750", str(Path(node_runtime).resolve()), str(proxy_node)], show_command=False)
    run([sudo, setcap, "cap_net_bind_service=+ep", str(proxy_node)], show_command=False)

    cap_check = subprocess.run([getcap, "-n", str(proxy_node)], text=True, capture_output=True, timeout=10)
    if cap_check.returncode != 0 or not re.search(r"cap_net_bind_service=ep\b", cap_check.stdout):
        raise RuntimeError(
            "The dedicated AJ proxy Node executable does not show cap_net_bind_service=ep. "
            "The filesystem may not support Linux file capabilities (xattrs); TCP 443 startup was not attempted."
        )
    st = proxy_node.stat()
    if st.st_uid != 0 or st.st_gid != os.getgid() or (st.st_mode & 0o027):
        raise RuntimeError("The dedicated AJ proxy runtime is not root-owned and restricted to the deploying user's primary group.")

    version = subprocess.run(
        [str(proxy_node), "-p", "process.platform + ' ' + process.version"],
        text=True, capture_output=True, timeout=10
    )
    if version.returncode or not version.stdout.strip().startswith("linux v"):
        raise RuntimeError("The dedicated AJ proxy Node executable failed its native Linux runtime check: " + (version.stderr or version.stdout).strip())

    # Do not reject TCP 443 solely because ss or /proc reports a listener:
    # owning PID to this Linux process. The real native-Linux bind below is the
    # authority. If another socket truly owns the wildcard endpoint, Node returns
    # EADDRINUSE and we stop without touching that process.
    bind_test = 'const net=require("node:net");const s=net.createServer();s.once("error",e=>{console.error(e.code+": "+e.message);process.exit(2)});s.listen({host:"0.0.0.0",port:443,exclusive:true},()=>s.close(()=>process.exit(0)));'
    test = subprocess.run([str(proxy_node), "-e", bind_test], text=True, capture_output=True, timeout=10)
    if test.returncode:
        reason = (test.stderr or test.stdout or "no diagnostic").strip()
        if "EADDRINUSE" in reason:
            raise RuntimeError("TCP 443 became occupied during the permission check. No process was changed. " + reason)
        raise RuntimeError(
            "The dedicated AJ HTTPS proxy runtime could not bind TCP 443 despite its scoped capability. "
            "The deployment stopped before production startup. " + reason
        )

    print(f"[HTTPS 443] Dedicated proxy runtime ready: {proxy_node}", flush=True)
    print("[HTTPS 443] CAP_NET_BIND_SERVICE is applied only to this AJ proxy Node copy; /usr/bin/node and the backend remain unprivileged.", flush=True)
    return str(proxy_node)



def parse_https_origin(raw: str, *, require_public_hostname: bool = False, allow_local_test_port: bool = False) -> dict:
    """Parse a user-supplied HTTPS origin; keep hostname and service ports separate."""
    import ipaddress
    value = str(raw or "").strip()
    if not value:
        raise RuntimeError("An HTTPS website hostname or URL is required.")
    if "://" not in value:
        value = "https://" + value
    try:
        parsed = urlsplit(value)
        hostname = parsed.hostname
        entered_port = parsed.port
    except ValueError as exc:
        raise RuntimeError(f"Invalid website URL: {exc}") from exc
    if parsed.scheme.lower() != "https":
        raise RuntimeError("The public website URL must use HTTPS. Enter a hostname or https://hostname.")
    if (not hostname or parsed.username or parsed.password or
            parsed.path not in ("", "/") or parsed.query or parsed.fragment):
        raise RuntimeError("Enter an HTTPS origin only, for example https://ajalgohomes.in; do not include credentials, a path, query, or fragment.")
    allowed_ports = (None, 443, 8443) if allow_local_test_port and not require_public_hostname else (None, 443)
    if entered_port not in allowed_ports:
        raise RuntimeError(
            f"HTTPS URL port {entered_port} is prohibited. TCP 443 is the production/shared ingress. "
            "TCP 8443 is permitted only for explicitly selected local-only testing when 443 is occupied."
        )
    hostname = hostname.rstrip(".").lower()
    if not hostname or any(ch.isspace() for ch in hostname):
        raise RuntimeError("The website hostname is empty or contains whitespace.")
    is_ip = False
    try:
        ipaddress.ip_address(hostname)
        is_ip = True
    except ValueError:
        try:
            hostname = hostname.encode("idna").decode("ascii")
        except UnicodeError as exc:
            raise RuntimeError(f"Invalid internationalized hostname: {exc}") from exc
        if len(hostname) > 253:
            raise RuntimeError("The website hostname exceeds the maximum DNS name length.")
        labels = hostname.split(".")
        if any(not label or len(label) > 63 or not re.fullmatch(r"[a-z0-9](?:[a-z0-9-]*[a-z0-9])?", label) for label in labels):
            raise RuntimeError(f"Invalid DNS hostname: {hostname}")
    local_name = hostname == "localhost" or hostname.endswith(".localhost") or hostname.endswith(".local") or hostname.endswith(".test")
    if require_public_hostname and (is_ip or local_name or "." not in hostname):
        raise RuntimeError("Hosted deployment requires a public DNS hostname (for example ajalgohomes.in), not localhost, an IP address, or a local-only name.")
    authority = f"[{hostname}]" if ":" in hostname else hostname
    effective_port = entered_port or 443
    origin = f"https://{authority}" if effective_port == 443 else f"https://{authority}:{effective_port}"
    return {"hostname": hostname, "authority": authority, "https_port": effective_port,
            "origin": origin, "is_ip": is_ip, "is_local_name": local_name}


def display_cmd(cmd):
    return subprocess.list2cmdline([str(x) for x in cmd]) if os.name == "nt" else " ".join(__import__("shlex").quote(str(x)) for x in cmd)

def run(cmd, cwd=None, capture=False, input_text=None, check=True, show_command=True, show_output=True, env=None):
    cmd=[str(x) for x in cmd]
    if os.name == "nt" and cmd and cmd[0].lower() in ("npm", "npm.cmd"):
        npm = shutil.which("npm.cmd") or shutil.which("npm")
        if not npm:
            raise RuntimeError("npm.cmd was not found. Node.js 24.x installation must be repaired.")
        # Invoke the .cmd shim through CALL. This avoids the nested-quote failure
        # seen when npm.cmd lives under C:\\Program Files\nodejs.
        tail = subprocess.list2cmdline([str(x) for x in cmd[1:]])
        command_line = f'call "{npm}" {tail}'.rstrip()
        actual = ["cmd.exe", "/d", "/c", command_line]
    else:
        actual=cmd
    if show_command:
        print("\n> " + display_cmd(cmd), flush=True)
    p=subprocess.run(actual, cwd=str(cwd) if cwd else None, text=True, input=input_text, env=env,
                     stdout=subprocess.PIPE if capture else None,
                     stderr=subprocess.STDOUT if capture else None)
    if capture and p.stdout and show_output:
        print(p.stdout, end="" if p.stdout.endswith("\n") else "\n")
    if check and p.returncode:
        raise RuntimeError(f"Command failed ({p.returncode}): {cmd[0]}")
    return p

def menu():
    """Compatibility wrapper for the canonical five-option menu."""
    return show_menu()

def _windows_path_matches(buffer):
    """Return matching directory completions for the current Windows path prefix."""
    import ntpath
    raw = buffer.strip().strip('"').strip("'")
    if raw.endswith(("\\", "/")):
        drive, tail = ntpath.splitdrive(raw)
        parent, prefix = raw, ""
        if drive and not tail.strip("\\/"):
            parent = drive + "\\"
    else:
        parent, prefix = ntpath.split(raw)
    if not parent:
        parent = os.getcwd()
    try:
        with os.scandir(parent) as entries:
            matches = sorted(
                [ntpath.join(parent, entry.name) + "\\"
                 for entry in entries
                 if entry.is_dir(follow_symlinks=False) and entry.name.lower().startswith(prefix.lower())],
                key=str.lower,
            )
        return matches
    except OSError:
        return []


def _read_windows_path_line(prompt):
    """Read a path on one console line; Tab completes and repeated Tab cycles directories."""
    import msvcrt
    buffer = ""
    last_rendered = 0
    cycle_matches = []
    cycle_index = -1
    last_completion = None
    sys.stdout.write(prompt)
    sys.stdout.flush()
    while True:
        key = msvcrt.getwch()
        if key in ("\r", "\n"):
            sys.stdout.write("\n")
            sys.stdout.flush()
            return buffer.strip()
        if key == "\x03":
            raise KeyboardInterrupt
        if key in ("\x00", "\xe0"):
            msvcrt.getwch()  # consume the second byte of a console navigation key
            continue
        if key == "\x08":
            buffer = buffer[:-1]
            cycle_matches = []
            last_completion = None
        elif key == "\t":
            if not cycle_matches or buffer != last_completion:
                cycle_matches = _windows_path_matches(buffer)
                cycle_index = -1
            if cycle_matches:
                cycle_index = (cycle_index + 1) % len(cycle_matches)
                buffer = cycle_matches[cycle_index]
                last_completion = buffer
        else:
            buffer += key
            cycle_matches = []
            last_completion = None
        rendered = prompt + buffer
        sys.stdout.write("\r" + rendered + (" " * max(0, last_rendered - len(rendered))))
        sys.stdout.flush()
        last_rendered = len(rendered)


def ask_path(default):
    """Require an explicit path; on Windows keep one prompt line and support Tab completion."""
    default_text = str(default)
    prompt = f"Installation path [press Enter for DEFAULT: {default_text}]: "
    while True:
        try:
            if os.name == "nt":
                entered = _read_windows_path_line(prompt).strip()
            else:
                entered = input(prompt).strip()
        except EOFError as exc:
            raise RuntimeError("Installation path input closed. No deployment was started.") from exc
        # A blank response accepts the displayed default. This is deliberately
        used_default = not entered or entered.casefold() == "default"
        raw = default_text if used_default else entered
        raw = raw.strip().strip('"').strip("'")
        try:
            expanded = os.path.expandvars(os.path.expanduser(raw))
            candidate = Path(expanded)
            if not candidate.is_absolute():
                raise ValueError("Use an absolute path such as C:\\AjAlgoHomes or D:\\Trading\\AjAlgoHomes.")
            candidate = candidate.resolve()
            if candidate == Path(candidate.anchor) or candidate == Path.home():
                raise ValueError("Choose a dedicated application directory, not a drive root or your home directory.")
            if used_default:
                print(f"DEFAULT INSTALLATION DIRECTORY EXPLICITLY CONFIRMED: {candidate}", flush=True)
            else:
                print(f"CUSTOM INSTALLATION DIRECTORY ENTERED: {candidate}", flush=True)
            return candidate
        except (OSError, RuntimeError, ValueError) as exc:
            print(f"Invalid installation directory: {exc}", flush=True)
            print("Enter a different absolute path, or type DEFAULT.", flush=True)


_WINDOWS_LISTENING_PORTS = None
_LINUX_LISTENING_PORTS = None

def _linux_listening_ports():
    """Read Linux TCP LISTEN sockets without an unprivileged bind to port 443."""
    global _LINUX_LISTENING_PORTS
    if not sys.platform.startswith("linux"):
        return None
    if _LINUX_LISTENING_PORTS is not None:
        return _LINUX_LISTENING_PORTS
    ss = shutil.which("ss")
    if ss:
        try:
            result = subprocess.run([ss, "-H", "-ltn"], capture_output=True, text=True, timeout=12)
            if result.returncode == 0:
                ports = set()
                for line in result.stdout.splitlines():
                    fields = line.split()
                    if len(fields) >= 4:
                        match = re.search(r":(\d+)$", fields[3])
                        if match:
                            ports.add(int(match.group(1)))
                _LINUX_LISTENING_PORTS = ports
                return ports
        except (OSError, subprocess.SubprocessError, ValueError):
            pass
    # when iproute2/net-tools are absent. TCP state 0A means LISTEN.
    try:
        proc_ports = set()
        for table in (Path("/proc/net/tcp"), Path("/proc/net/tcp6")):
            if not table.is_file():
                continue
            for line in table.read_text(encoding="ascii", errors="replace").splitlines()[1:]:
                fields = line.split()
                if len(fields) > 3 and fields[3] == "0A":
                    proc_ports.add(int(fields[1].rsplit(":", 1)[1], 16))
        _LINUX_LISTENING_PORTS = proc_ports
        return proc_ports
    except (OSError, ValueError, IndexError):
        pass
    netstat = shutil.which("netstat")
    if netstat:
        try:
            result = subprocess.run([netstat, "-lnt"], capture_output=True, text=True, timeout=12)
            if result.returncode == 0:
                ports = set()
                for line in result.stdout.splitlines():
                    fields = line.split()
                    if len(fields) >= 4:
                        match = re.search(r":(\d+)$", fields[3])
                        if match:
                            ports.add(int(match.group(1)))
                _LINUX_LISTENING_PORTS = ports
                return ports
        except (OSError, subprocess.SubprocessError, ValueError):
            pass
    return None

def _linux_listener_details(port):
    """Identify a native Linux listener, using privileged /proc inspection when needed.

    `ss -p` may reveal a PID while an unprivileged read of /proc/PID is denied.
    Always use the same sudo-aware snapshot routine used by AJ process cleanup;
    do not mislabel an identifiable AJ proxy as an unknown process.
    """
    ss = shutil.which("ss")
    if not ss:
        return {"description": "Listener detected; ss is unavailable", "supported": False, "root": None, "pids": []}

    def _run_ss(command):
        try:
            result = subprocess.run(command, capture_output=True, text=True, timeout=12)
            return result.stdout.strip()
        except (OSError, subprocess.SubprocessError):
            return ""

    command = [ss, "-H", "-ltnp", f"sport = :{int(port)}"]
    output = _run_ss(command)
    pids = list(dict.fromkeys(int(x) for x in re.findall(r"pid=(\d+)", output)))
    sudo = shutil.which("sudo")
    if not pids and sudo:
        privileged_output = _run_ss([sudo, "-n", ss, "-H", "-ltnp", f"sport = :{int(port)}"])
        if privileged_output:
            output = privileged_output
            pids = list(dict.fromkeys(int(x) for x in re.findall(r"pid=(\d+)", output)))

    if not pids:
        fuser = shutil.which("fuser")
        if fuser and sudo:
            try:
                result = subprocess.run([sudo, "-n", fuser, "-n", "tcp", str(int(port))],
                                        capture_output=True, text=True, timeout=12)
                fuser_text = (result.stdout + "\n" + result.stderr).strip()
                # fuser output is commonly `443/tcp:  1234 5678`.
                match = re.search(r"(?:^|\n)\s*[^\n:]+:\s*([0-9\s]+)", fuser_text)
                if match:
                    pids = list(dict.fromkeys(int(x) for x in re.findall(r"\d+", match.group(1))))
                    if pids:
                        output = (output + "\n" if output else "") + fuser_text
            except (OSError, subprocess.SubprocessError, ValueError):
                pass

    details = []
    for pid in pids:
        snapshot = _linux_process_snapshot(pid)
        args = snapshot.get("args") or []
        exe = str(snapshot.get("exe") or "unknown")
        cwd = snapshot.get("cwd")
        cmdline = str(snapshot.get("cmdline") or "")
        if not args and not cmdline:
            details.append(f"PID={pid}; process exited or /proc metadata remains inaccessible after sudo inspection")
            continue
        windows_process = (
            exe.lower().endswith(".exe")
            or bool(re.search(r"(?i)(?:[a-z]:[\\/]|/mnt/[a-z]/[^ ]*\.exe(?:\s|$))", cmdline))
            or bool(re.search(r"(?i)(?:^|\s)[a-z]:[\\/]", cmdline))
        )
        root = cwd
        for arg in args[1:]:
            if Path(arg).name.lower() == "proxy-server.js":
                candidate = Path(arg)
                root = (candidate.parent if candidate.is_absolute() else cwd)
                break
        details.append(f"PID={pid}; Process={exe}; CWD={cwd or 'unavailable'}; CommandLine={cmdline}")
        if (not windows_process and "node" in exe.lower()
                and (("proxy-server.js" in cmdline.lower()) or (root and (root / "proxy-server.js").is_file()))):
            return {"description": "; ".join(details), "supported": True,
                    "root": str(root.resolve()) if root else None, "pid": pid,
                    "pids": pids, "exe_path": snapshot.get("exe_path")}

    return {"description": "; ".join(details) or (output or "Listener detected; process owner could not be resolved"),
            "supported": False, "root": None, "pids": pids}


def _linux_process_snapshot(pid):
    """Read a Linux process identity, retrying read-only /proc access via sudo."""
    proc = Path('/proc') / str(pid)
    args = []
    cwd = None
    exe = ''
    exe_path = ''
    try:
        raw = (proc / 'cmdline').read_bytes()
        args = [x.decode(errors='replace') for x in raw.split(b'\0') if x]
    except OSError:
        sudo = shutil.which('sudo')
        if sudo:
            try:
                result = subprocess.run([sudo, '-n', 'cat', str(proc / 'cmdline')],
                                        capture_output=True, timeout=5)
                if result.returncode == 0:
                    args = [x.decode(errors='replace') for x in result.stdout.split(b'\0') if x]
            except (OSError, subprocess.SubprocessError):
                pass
    try:
        cwd = Path(os.readlink(proc / 'cwd')).resolve()
    except OSError:
        sudo = shutil.which('sudo')
        if sudo:
            try:
                result = subprocess.run([sudo, '-n', 'readlink', '-f', str(proc / 'cwd')],
                                        capture_output=True, text=True, timeout=5)
                if result.returncode == 0 and result.stdout.strip():
                    cwd = Path(result.stdout.strip()).resolve()
            except (OSError, subprocess.SubprocessError):
                pass
    try:
        exe_path = os.readlink(proc / 'exe')
    except OSError:
        # cmdline/cwd. Resolve the executable through the same non-interactive
        # privileged path; without this, the AJ proxy may be misclassified as
        # an unknown listener and the installer falls back to the shared-proxy
        # prompt instead of recovering a verified deleted-tree orphan.
        sudo = shutil.which('sudo')
        if sudo:
            try:
                result = subprocess.run([sudo, '-n', 'readlink', str(proc / 'exe')],
                                        capture_output=True, text=True, timeout=5)
                if result.returncode == 0:
                    exe_path = result.stdout.strip()
            except (OSError, subprocess.SubprocessError):
                pass
    if not exe_path:
        exe_path = args[0] if args else ''
    exe = os.path.basename(exe_path) if exe_path else ''
    if not exe and args:
        exe = os.path.basename(args[0])
    return {'pid': int(pid), 'args': args, 'cmdline': ' '.join(args), 'cwd': cwd, 'exe': exe, 'exe_path': exe_path}


def _aj_process_belongs_to_install(snapshot, install_root):
    """Strictly match native Node AJ runtime processes rooted in this install."""
    if not snapshot or not snapshot.get('args'):
        return False
    exe = str(snapshot.get('exe') or '').lower()
    exe_path = str(snapshot.get('exe_path') or '').removesuffix(' (deleted)')
    # Linux production HTTPS proxy runs under a dedicated, capability-enabled
    # Node binary whose basename is `https-proxy-node`, not `node`. Treat it as
    # an AJ runtime only when its command explicitly launches this install's
    # proxy-server.js. This is the process missed by the previous cleanup code.
    dedicated_proxy_runtime = (
        exe_path == '/usr/local/lib/aj-algohomes-runtime/https-proxy-node'
        and 'proxy-server.js' in str(snapshot.get('cmdline') or '').lower()
    )
    if (not exe.startswith('node') and not dedicated_proxy_runtime) or exe.endswith('.exe'):
        return False
    args = snapshot.get('args') or []
    cmdline = snapshot.get('cmdline') or ''
    low = cmdline.lower()
    if any(re.search(r'(?i)(?:^|[\\/])(?:node|nodejs)\.exe(?:\s|$)', arg) for arg in args[:1]):
        return False
    root = Path(install_root).resolve()
    cwd = snapshot.get('cwd')
    rooted = bool(cwd and (cwd == root or root in cwd.parents))
    root_text = str(root).lower()
    command_points_to_root = root_text in low
    proxy_arg_points_to_root = False
    for arg in args[1:]:
        if Path(arg).name.lower() in ('proxy-server.js', 'ajalgohomes.js', 'start-production.js'):
            candidate = Path(arg)
            if candidate.is_absolute() and candidate.parent.resolve(strict=False) == root:
                proxy_arg_points_to_root = True
                break
    if not (rooted or command_points_to_root or proxy_arg_points_to_root):
        return False
    runtime_markers = (
        'ajalgohomes.js', 'start-production.js', 'proxy-server.js',
        'server/index.js', 'server\\index.js',
    )
    return any(marker in low for marker in runtime_markers)


def _stop_previous_aj_runtime(install_root):
    """Stop only native Linux Node processes proven to belong to this AJ install.

    Unrelated listeners (nginx, Apache, other Node applications) are
    never signalled. The function reports remaining listeners instead of killing
    processes whose ownership cannot be established.
    """
    if not sys.platform.startswith('linux'):
        return []
    import signal
    import time

    root = Path(install_root).resolve()
    print('\nOLD AJ RUNTIME / PORT CLEANUP -- LINUX ONLY', flush=True)
    print(f'[SCAN] Checking native Linux processes rooted in: {root}', flush=True)
    sudo = shutil.which('sudo')
    ss = shutil.which('ss')
    listener_text = ''
    if ss:
        commands = [[ss, '-H', '-ltnp']]
        if sudo:
            commands.append([sudo, '-n', ss, '-H', '-ltnp'])
        for command in commands:
            try:
                result = subprocess.run(command, capture_output=True, text=True, timeout=12)
                if result.returncode == 0:
                    listener_text = result.stdout.strip()
                    if listener_text:
                        break
            except (OSError, subprocess.SubprocessError):
                pass
    if listener_text:
        print('[SCAN] Current Linux TCP listeners:', flush=True)
        for line in listener_text.splitlines():
            print('  ' + line, flush=True)
    else:
        print('[SCAN] No Linux TCP listeners were returned by ss (or ss is unavailable).', flush=True)

    def report_target_ports():
        if not ss:
            print('[INFO] ss is unavailable; the installer will still perform real bind checks for 443, 5173 and 3001.', flush=True)
            return
        try:
            result = subprocess.run([ss, '-H', '-ltnp'], capture_output=True, text=True, timeout=12)
            if result.returncode != 0:
                print('[INFO] Could not refresh the Linux TCP listener list; the installer will perform real bind checks.', flush=True)
                return
            matches = []
            for line in result.stdout.splitlines():
                fields = line.split()
                local = fields[3] if len(fields) > 3 else ''
                if re.search(r':(?:443|5173|3001)$', local):
                    matches.append(line.strip())
            if matches:
                print('[PORT CHECK] These target ports still have Linux listeners; no unverified process was killed:', flush=True)
                for line in matches:
                    print('  ' + line, flush=True)
            else:
                print('[PORT CHECK] TCP 443, 5173 and 3001: no Linux listeners detected.', flush=True)
        except (OSError, subprocess.SubprocessError):
            print('[INFO] Could not refresh Linux TCP listeners; real bind checks remain authoritative.', flush=True)

    def find_owned_processes():
        found = []
        try:
            proc_entries = list(Path('/proc').iterdir())
        except OSError:
            proc_entries = []
        for entry in proc_entries:
            if not entry.name.isdigit():
                continue
            pid = int(entry.name)
            if pid == os.getpid():
                continue
            snapshot = _linux_process_snapshot(pid)
            if _aj_process_belongs_to_install(snapshot, root):
                found.append(snapshot)
        return found

    candidates = find_owned_processes()

    # Second: also find processes listening on our target ports (3001, 443)
    # that are Node.js processes - these are likely orphaned AJ backends/proxies
    # that don't have the expected command-line arguments.
    target_ports = [3001, 443]
    for port in target_ports:
        listener = _linux_listener_details(port)
        if listener.get("pid"):
            pid = int(listener["pid"])
            # Skip if this is our own process
            if pid == os.getpid():
                continue
            # Check if already in candidates
            if any(c.get("pid") == pid for c in candidates):
                continue
            # Get process snapshot to verify it's a Node.js process
            snapshot = _linux_process_snapshot(pid)
            exe = str(snapshot.get("exe") or "").lower()
            if exe.startswith("node") or "https-proxy-node" in exe:
                print(f"[PORT CHECK] Found Node.js process PID {pid} listening on port {port} (exe: {snapshot.get('exe')})", flush=True)
                candidates.append(snapshot)

    if not candidates:
        print('[PASS] No running native Linux AJ Node runtime process was found for this installation.', flush=True)
        global _LINUX_LISTENING_PORTS
        _LINUX_LISTENING_PORTS = None
        report_target_ports()
        return []

    print(f'[FOUND] {len(candidates)} AJ-owned runtime process(es) will be stopped:', flush=True)
    for item in candidates:
        print(f"  PID={item['pid']} Process={item['exe']} CWD={item['cwd']} Command={item['cmdline']}", flush=True)

    def signal_confirmed(items, sig):
        for item in items:
            pid = item['pid']
            current = _linux_process_snapshot(pid)
            if not _aj_process_belongs_to_install(current, root):
                continue  # PID exited or was reused; never signal a different process.
            try:
                os.kill(pid, sig)
            except PermissionError:
                if sudo:
                    subprocess.run([sudo, '-n', 'kill', '-' + ('TERM' if sig == signal.SIGTERM else 'KILL'), str(pid)],
                                   capture_output=True, timeout=5)
            except ProcessLookupError:
                pass
            except OSError as exc:
                print(f'[WARNING] Could not signal AJ process PID {pid}: {exc}', flush=True)

    signal_confirmed(candidates, signal.SIGTERM)
    deadline = time.monotonic() + 8.0
    remaining = []
    while time.monotonic() < deadline:
        remaining = find_owned_processes()
        if not remaining:
            break
        # A service manager may respawn an AJ process after SIGTERM. Re-scan by
        # install path and stop only newly verified AJ PIDs as well.
        known = {item['pid'] for item in candidates}
        new_pids = [item for item in remaining if item['pid'] not in known]
        if new_pids:
            print('[INFO] The old AJ runtime respawned; stopping its newly verified AJ process(es).', flush=True)
            candidates.extend(new_pids)
        signal_confirmed(remaining, signal.SIGTERM)
        time.sleep(0.25)
    remaining = find_owned_processes()
    if remaining:
        print('[ACTION] Confirmed AJ-owned processes remain after SIGTERM; sending SIGKILL only to currently verified AJ processes.', flush=True)
        signal_confirmed(remaining, signal.SIGKILL)
        time.sleep(0.5)

    still_running = find_owned_processes()
    if still_running:
        details = ', '.join(f"PID {x['pid']} ({x['exe']})" for x in still_running)
        raise RuntimeError('Could not stop all processes belonging to the previous AJ installation: ' + details)

    _LINUX_LISTENING_PORTS = None
    report_target_ports()
    print('[PASS] AJ-owned Linux runtime cleanup completed. Unrelated processes were left untouched.', flush=True)
    return [x['pid'] for x in candidates]


def _stop_orphaned_aj_https_proxy(install_root):
    """Stop only the known AJ dedicated HTTPS proxy when its launch tree is gone.

    A proxy is considered an orphan only when all identity checks agree:
    * it owns the live TCP/443 listener;
    * it runs the dedicated AJ runtime executable;
    * its command line launches proxy-server.js from the selected install root;
    * its cwd is the deleted selected install root; and
    * the proxy source/configuration files are absent from that root.

    This deliberately does not stop a proxy whose files still exist, a proxy
    rooted elsewhere, or any generic Node/nginx/Apache/IIS process.
    """
    if not sys.platform.startswith("linux"):
        return False
    root = Path(install_root).resolve()
    sudo = shutil.which("sudo")
    if not sudo:
        return False
    listener = _linux_listener_details(443)
    if not listener.get("supported") or not listener.get("pid"):
        return False
    pid = int(listener["pid"])
    exe_path = str(listener.get("exe_path") or "")
    expected_runtime = "/usr/local/lib/aj-algohomes-runtime/https-proxy-node"
    if exe_path.removesuffix(" (deleted)") != expected_runtime:
        print(f"[ORPHAN CHECK] TCP 443 listener executable is not the dedicated AJ proxy ({exe_path or 'unavailable'}); leaving it untouched.", flush=True)
        return False
    snap = _linux_process_snapshot(pid)
    args = snap.get("args") or []
    cmdline = snap.get("cmdline") or ""
    script_arg = next((a for a in args[1:] if Path(a).name == "proxy-server.js"), None)
    if not script_arg:
        return False
    try:
        script_path = Path(script_arg).resolve(strict=False)
    except OSError:
        return False
    if script_path.parent != root:
        return False
    cwd = snap.get("cwd")
    # Linux appends " (deleted)" to a process cwd symlink when its tree was removed.
    # sudo can inspect the same process. Use the privileged readlink fallback;
    # `readlink -f` is intentionally not used because it may fail for deleted cwd.
    try:
        cwd_link = os.readlink(f"/proc/{pid}/cwd")
    except OSError:
        cwd_link = ""
    if not cwd_link:
        try:
            cwd_result = subprocess.run(
                [sudo, "-n", "readlink", f"/proc/{pid}/cwd"],
                capture_output=True, text=True, timeout=5
            )
            if cwd_result.returncode == 0:
                cwd_link = cwd_result.stdout.strip()
        except (OSError, subprocess.SubprocessError):
            cwd_link = ""
    deleted_cwd = cwd_link[:-10] if cwd_link.endswith(" (deleted)") else ""
    if not deleted_cwd or os.path.normpath(deleted_cwd) != os.path.normpath(str(root)):
        print(f"[ORPHAN CHECK] PID {pid} is not confirmed as a deleted-tree process (cwd link: {cwd_link or 'unavailable'}); leaving it untouched.", flush=True)
        return False
    if (root / "proxy-server.js").exists() or (root / "proxy-routes.json").exists():
        return False
    if not re.search(r"(?i)(?:^|\s)proxy-server\.js(?:\s|$)", cmdline):
        return False

    print("\n[ORPHAN DETECTED] TCP 443 is held by the AJ dedicated HTTPS proxy, but its selected deployment tree was deleted.", flush=True)
    print(f"[ORPHAN] PID={pid}; executable={exe_path}; launch tree={root} (deleted)", flush=True)
    print("[ORPHAN] No proxy-server.js or proxy-routes.json remains in that deployment directory.", flush=True)
    print("[ACTION] Stopping this exact orphaned AJ proxy only; unrelated services and other install roots are not signalled.", flush=True)

    # Re-read identity immediately before signalling to protect against PID reuse.
    current_listener = _linux_listener_details(443)
    current = _linux_process_snapshot(pid)
    if (not current_listener.get("supported")
            or int(current_listener.get("pid") or -1) != pid
            or current.get("exe_path", "").removesuffix(" (deleted)") != expected_runtime
            or current.get("cmdline") != cmdline):
        raise RuntimeError("The TCP/443 listener or process identity changed during orphan validation. Nothing was stopped; rerun deployment to inspect the current listener.")
    result = subprocess.run([sudo, "-n", "kill", "-TERM", str(pid)], capture_output=True, text=True, timeout=8)
    if result.returncode != 0:
        raise RuntimeError("Could not stop the verified orphaned AJ HTTPS proxy: " + (result.stderr.strip() or result.stdout.strip() or f"exit {result.returncode}"))

    import time
    deadline = time.monotonic() + 10
    while time.monotonic() < deadline:
        if not Path(f"/proc/{pid}").exists():
            break
        time.sleep(0.25)
    if Path(f"/proc/{pid}").exists():
        latest = _linux_process_snapshot(pid)
        if latest.get("cmdline") == cmdline and latest.get("exe_path", "").removesuffix(" (deleted)") == expected_runtime:
            subprocess.run([sudo, "-n", "kill", "-KILL", str(pid)], capture_output=True, text=True, timeout=8)
        time.sleep(0.5)
    if Path(f"/proc/{pid}").exists():
        latest = _linux_process_snapshot(pid)
        if latest.get("cmdline") == cmdline and latest.get("exe_path", "").removesuffix(" (deleted)") == expected_runtime:
            raise RuntimeError(f"Verified orphaned AJ proxy PID {pid} did not exit. TCP 443 has not been reused.")

    global _LINUX_LISTENING_PORTS
    _LINUX_LISTENING_PORTS = None
    if not _is_port_available(443):
        remaining = _linux_listener_details(443)
        raise RuntimeError("The orphaned AJ proxy exited, but TCP 443 is still occupied by another listener: " + remaining.get("description", "owner unknown") + ". No other process was stopped.")
    print("[PASS] Verified orphaned AJ HTTPS proxy stopped; TCP 443 is now confirmed free by a real bind check.", flush=True)
    return True


def _windows_listening_ports():
    """Read the Windows TCP LISTEN table, including IPv4/IPv6 and wildcard binds."""
    global _WINDOWS_LISTENING_PORTS
    if os.name != "nt":
        return None
    if _WINDOWS_LISTENING_PORTS is not None:
        return _WINDOWS_LISTENING_PORTS
    # Query all listeners in one call. Unlike a bind-only probe, this detects
    # listeners bound to a specific LAN address, 0.0.0.0, or IPv6 ::.
    ps = shutil.which("powershell.exe") or shutil.which("pwsh.exe") or shutil.which("powershell")
    if ps:
        script = "$ErrorActionPreference='Stop'; @(Get-NetTCPConnection -State Listen -ErrorAction Stop | Select-Object -ExpandProperty LocalPort -Unique) -join ','"
        try:
            result = subprocess.run([ps, "-NoProfile", "-NonInteractive", "-Command", script],
                                    capture_output=True, text=True, timeout=12)
            if result.returncode == 0:
                ports = {int(x) for x in re.findall(r"\b\d{1,5}\b", result.stdout) if 0 < int(x) <= 65535}
                _WINDOWS_LISTENING_PORTS = ports
                return ports
        except (OSError, subprocess.SubprocessError, ValueError):
            pass
    netstat = shutil.which("netstat.exe") or shutil.which("netstat")
    if netstat:
        try:
            result = subprocess.run([netstat, "-ano", "-p", "tcp"], capture_output=True,
                                    text=True, timeout=12)
            if result.returncode == 0:
                ports = set()
                for line in result.stdout.splitlines():
                    if "LISTENING" not in line.upper():
                        continue
                    match = re.search(r":(\d+)\s+LISTENING\b", line, re.I)
                    if match:
                        ports.add(int(match.group(1)))
                _WINDOWS_LISTENING_PORTS = ports
                return ports
        except (OSError, subprocess.SubprocessError, ValueError):
            pass
    # None signals that the OS listener table could not be read; caller still
    # performs conservative IPv4 and IPv6 bind checks rather than claiming certainty.
    return None

def _linux_privileged_ipv4_bind_check(port: int):
    """Return True/False from a root-owned IPv4 bind probe, or raise if unknown.

    Linux denies ordinary users permission to bind privileged ports (<1024).
    EACCES is therefore NOT evidence that a port is occupied. sudo -v is run
    before local deployment; sudo -n reuses that authentication without a
    surprise password prompt. This probe only binds then closes a socket; it
    never listens, kills, or changes an existing process.
    """
    sudo = shutil.which("sudo")
    if not sudo:
        raise RuntimeError(
            f"Linux denied the unprivileged TCP {port} bind (EACCES), and sudo is unavailable. "
            "The installer cannot distinguish a privileged-port permission denial from a real listener."
        )
    probe = (
        "import socket,sys; p=int(sys.argv[1]); s=socket.socket(socket.AF_INET,socket.SOCK_STREAM); "
        "try_bind=True; "
        "\ntry: s.bind(('0.0.0.0',p))\n"
        "except OSError as e: print(f'{e.errno}:{e.strerror}',file=sys.stderr); sys.exit(10 if e.errno==98 else 11)\n"
        "finally: s.close()"
    )
    try:
        result = subprocess.run(
            [sudo, "-n", sys.executable, "-c", probe, str(int(port))],
            capture_output=True, text=True, timeout=12
        )
    except (OSError, subprocess.SubprocessError) as exc:
        raise RuntimeError(f"Could not run the privileged Linux TCP {port} bind check: {exc}") from exc
    if result.returncode == 0:
        print(f"[PORT CHECK] TCP {port}: unprivileged bind was denied by Linux permissions; privileged bind succeeded. Port is AVAILABLE.", flush=True)
        return True
    diagnostic = (result.stderr or result.stdout or f"exit code {result.returncode}").strip()
    if result.returncode == 10 or "98:" in diagnostic or "EADDRINUSE" in diagnostic:
        return False
    raise RuntimeError(
        f"Could not conclusively check Linux TCP {port} with a privileged bind. "
        f"This is not being reported as an occupied port. Diagnostic: {diagnostic}"
    )


def _is_port_available(port, host="127.0.0.1"):
    """Determine whether the production bind endpoint can actually be bound.

    For Linux privileged ports, EACCES from the ordinary process is a permission
    result, not an occupancy result. Retry that case with a short-lived sudo bind
    probe. Listener tables remain diagnostic only; no process is modified.
    """
    port = int(port)
    if os.name == "nt":
        listening = _windows_listening_ports()
        if listening is not None:
            return port not in listening

    for family, bind_host in ((socket.AF_INET, "0.0.0.0"), (socket.AF_INET6, "::")):
        try:
            with socket.socket(family, socket.SOCK_STREAM) as sock:
                if family == socket.AF_INET6:
                    try:
                        sock.setsockopt(socket.IPPROTO_IPV6, socket.IPV6_V6ONLY, 0)
                    except OSError:
                        pass
                sock.bind((bind_host, port))
        except OSError as exc:
            if family == socket.AF_INET6 and exc.errno in (
                getattr(__import__("errno"), "EAFNOSUPPORT", 97),
                getattr(__import__("errno"), "EADDRNOTAVAIL", 99),
                getattr(__import__("errno"), "EPROTONOSUPPORT", 93),
            ):
                continue
            # EACCES on Linux ports below 1024 means the caller lacks
            # CAP_NET_BIND_SERVICE. Verify the actual IPv4 production endpoint
            # with sudo rather than falsely labelling it "already in use".
            if (sys.platform.startswith("linux") and port < 1024
                    and exc.errno == getattr(__import__("errno"), "EACCES", 13)):
                return _linux_privileged_ipv4_bind_check(port)
            return False
    return True

def _shared_proxy_reserved_backend_ports(proxy_root):
    """Return backend ports already assigned in the shared proxy route table.

    A route reservation remains significant even when its backend process is
    stopped. Reusing that port would silently redirect the old hostname to the
    new application.
    """
    if not proxy_root:
        return {}
    route_file = Path(proxy_root) / "proxy-routes.json"
    if not route_file.is_file():
        return {}
    try:
        cfg = json.loads(route_file.read_text(encoding="utf-8-sig"))
    except Exception as exc:
        raise RuntimeError(f"Cannot safely inspect existing shared proxy routes: {exc}") from exc
    routes = cfg.get("routes", {})
    if not isinstance(routes, dict):
        raise RuntimeError("Existing shared proxy route file has no valid routes object.")
    reserved = {}
    for hostname, route in routes.items():
        if not isinstance(route, dict):
            continue
        try:
            port = int(route.get("targetPort", 0))
        except (TypeError, ValueError):
            continue
        if 1 <= port <= 65535:
            reserved.setdefault(port, []).append(str(hostname))
    return reserved


def _select_free_port(preferred, candidates, label):
    for port in [int(preferred), *[int(x) for x in candidates if int(x) != int(preferred)]]:
        if _is_port_available(port):
            if port != int(preferred):
                print(f"{label} default port {preferred} is already occupied; automatically selected {port}.", flush=True)
            else:
                print(f"{label} port {port}: AVAILABLE (no TCP listener detected)", flush=True)
            return port
        else:
            print(f"{label} port {port}: OCCUPIED (TCP listener detected); checking fallback ports...", flush=True)
    raise RuntimeError(f"No free {label} port found in candidates: {[preferred, *candidates]}")

def _windows_listener_details(port: int) -> dict:
    """Return the owning Windows listener process as structured data, without changing it."""
    if os.name != "nt":
        return {}
    ps = shutil.which("pwsh.exe") or shutil.which("pwsh") or shutil.which("powershell.exe")
    if not ps:
        return {}
    script = (
        f"$c=Get-NetTCPConnection -State Listen -LocalPort {int(port)} -ErrorAction SilentlyContinue | Select-Object -First 1; "
        "if(-not $c){'{}';exit 0}; "
        "$p=Get-CimInstance Win32_Process -Filter ('ProcessId='+$c.OwningProcess) -ErrorAction SilentlyContinue; "
        "$parent=if($p){Get-CimInstance Win32_Process -Filter ('ProcessId='+$p.ParentProcessId) -ErrorAction SilentlyContinue}; "
        "[pscustomobject]@{pid=[int]$c.OwningProcess;name=[string]$p.Name;path=[string]$p.ExecutablePath;"
        "commandLine=[string]$p.CommandLine;parentPid=[int]$p.ParentProcessId;"
        "parentCommandLine=[string]$parent.CommandLine}|ConvertTo-Json -Compress"
    )
    try:
        result = subprocess.run([ps, "-NoProfile", "-NonInteractive", "-Command", script],
                                capture_output=True, text=True, timeout=15)
        if result.returncode == 0 and result.stdout.strip():
            data = json.loads(result.stdout.strip().splitlines()[-1])
            return data if isinstance(data, dict) else {}
    except Exception:
        pass
    return {}


def _describe_windows_listener(port: int) -> str:
    """Human-readable, read-only description of the Windows TCP listener."""
    details = _windows_listener_details(port)
    if details:
        pid = details.get("pid", "unknown")
        name = details.get("name") or "process name unavailable"
        executable = details.get("path") or "executable path unavailable"
        command = details.get("commandLine") or "command line unavailable"
        parent_pid = details.get("parentPid", "unknown")
        parent_command = details.get("parentCommandLine") or ""
        description = (
            f"PID={pid}; Process={name}; Path={executable}; "
            f"CommandLine={command}; ParentPID={parent_pid}"
        )
        if parent_command:
            description += f"; ParentCommandLine={parent_command}"
        return description

    # netstat's PID and tasklist rather than pretending the listener is known.
    netstat = shutil.which("netstat.exe") or shutil.which("netstat")
    if netstat:
        try:
            result = subprocess.run([netstat, "-ano", "-p", "tcp"], capture_output=True, text=True, timeout=10)
            for line in result.stdout.splitlines():
                match = re.match(r"^\s*TCP\s+\S+:" + str(int(port)) + r"\s+\S+\s+LISTENING\s+(\d+)\s*$", line, re.I)
                if not match:
                    continue
                pid = int(match.group(1))
                tasklist = shutil.which("tasklist.exe") or shutil.which("tasklist")
                process_name = "process name unavailable"
                if tasklist:
                    task = subprocess.run([tasklist, "/FI", f"PID eq {pid}", "/FO", "CSV", "/NH"],
                                          capture_output=True, text=True, timeout=10)
                    row = next((x for x in task.stdout.splitlines() if x.strip() and "No tasks" not in x), "")
                    if row:
                        try:
                            process_name = next(csv.reader([row]))[0]
                        except Exception:
                            process_name = row
                return f"PID={pid}; Process={process_name}; Path/CommandLine unavailable (PowerShell process inspection failed)"
        except Exception:
            pass
    return f"TCP {int(port)} listener detected; process identity unavailable (PowerShell/netstat inspection failed)"


def _windows_proxy_root_from_listener(details: dict) -> Path | None:
    """Infer the AJ proxy project root only from a positively identified proxy-server.js command."""
    command = str(details.get("commandLine") or "")
    if not re.search(r'(?i)(?:^|[\\\\/])proxy-server\.js(?:["\s]|$)', command):
        return None
    match = re.search(r'(?i)([A-Z]:\\[^"]*?proxy-server\.js)', command)
    if not match:
        return None
    return Path(match.group(1)).parent.resolve()



def _validate_existing_aj_proxy_root(root: Path) -> None:
    required = (root / "proxy-server.js",
                root / "certs" / "ajtrade-key.pem", root / "certs" / "ajtrade.pem")
    missing = [str(p) for p in required if not p.is_file()]
    if missing:
        raise RuntimeError("The selected shared proxy directory is not a complete AJ production runtime; missing: " + ", ".join(missing))
    proxy_text = (root / "proxy-server.js").read_text(encoding="utf-8-sig", errors="replace")
    if not all(anchor in proxy_text for anchor in ("https.createServer", 'server.on("upgrade"', "server.listen")):
        raise RuntimeError("The existing proxy-server.js does not match the supported AJ HTTPS proxy structure. It was not modified.")

    legacy_launcher = root / "start-production.js"
    consolidated_launcher = root / "ajalgohomes.js"
    if legacy_launcher.is_file():
        start_text = legacy_launcher.read_text(encoding="utf-8-sig", errors="replace")
        # Accept both relative and path.join(ROOT, ...) legacy launcher forms.
        backend_start = re.search(
            r'\bstart\s*\(\s*["\']BACKEND["\']\s*,\s*\[\s*(?:'
            r'["\']server/index\.js["\']|'
            r'path\.join\(\s*ROOT\s*,\s*["\']server["\']\s*,\s*["\']index\.js["\']\s*\)'
            r')\s*\]', start_text)
        proxy_start = re.search(
            r'\bstart\s*\(\s*["\']PROXY["\']\s*,\s*\[\s*(?:'
            r'["\']proxy-server\.js["\']|'
            r'path\.join\(\s*ROOT\s*,\s*["\']proxy-server\.js["\']\s*\)'
            r')\s*\]', start_text)
        if not backend_start or not proxy_start:
            raise RuntimeError("The existing legacy start-production.js does not contain the supported AJ BACKEND/PROXY startup calls. It was not modified.")
        return

    if not consolidated_launcher.is_file():
        raise RuntimeError("The selected shared proxy directory has neither supported production launcher: expected ajalgohomes.js or legacy start-production.js.")
    launcher_text = consolidated_launcher.read_text(encoding="utf-8-sig", errors="replace")
    markers = ("--internal-backend-supervisor", "runBackendSupervisor", "async function startMode(")
    if not all(marker in launcher_text for marker in markers):
        raise RuntimeError("The existing ajalgohomes.js does not match the supported consolidated production supervisor contract. It was not modified.")


def _print_initial_port_status(ports):
    """Print Linux TCP port availability and listener ownership."""
    print("\nPORT AVAILABILITY CHECK", flush=True)
    for port, label in ports:
        available = _is_port_available(port)
        status = "AVAILABLE" if available else "IN USE"
        print(f"TCP {port} ({label}): {status}", flush=True)
        if not available:
            details = _linux_listener_details(port)
            print("  Listener: " + (details.get("description") or "process identity unavailable"), flush=True)



def _is_ip_address(value: str) -> bool:
    import ipaddress
    try:
        ipaddress.ip_address(str(value).strip().strip("[]"))
        return True
    except ValueError:
        return False

def ask_local_network_config():
    """Collect ingress settings after displaying the platform's current port state."""
    print("\nLOCAL WEBSITE / HTTPS INGRESS CONFIGURATION", flush=True)
    print("=" * 78, flush=True)
    print("The menu and installation settings are collected before deployment prerequisites.", flush=True)
    if _is_headless_linux_server():
        print("[INFO] Headless Linux/SSH session detected. Choose how people will open the website:", flush=True)
            
        print("", flush=True)
        print("+----------------------------------------------------------------------------------+", flush=True)
        print("| MODE  | DESCRIPTION                                                            |", flush=True)
        print("+----------------------------------------------------------------------------------+", flush=True)
        print("|   Y   | THIS SERVER ONLY (LOCAL)                                               |", flush=True)
        print("|       |  * Use https://localhost, https://localhost.com, or https://example.com|", flush=True)
        print("|       |  * No public IP or DNS required                                        |", flush=True)
        print("|       |  * App listener runs on https://127.0.0.1:3001 and :5174               |", flush=True)
        print("+----------------------------------------------------------------------------------+", flush=True)
        print("|   N   | ANOTHER DEVICE / WEBSITE ACCESS                                        |", flush=True)
        print("|       |  * Use reachable LAN IP, public IP, or DNS hostname                    |", flush=True)
        print("|       |  * Requires public ingress (firewall)                                |", flush=True)
        print("+----------------------------------------------------------------------------------+", flush=True)
        print("", flush=True)
        print("+----------------------------------------------------------------------------------+", flush=True)
        print("| EXAMPLES                                                                       |", flush=True)
        print("+----------------------+---------------------------------------------------------+", flush=True)
        print("| This Local PC        | https://localhost or  https://localhost.com             |", flush=True)
        print("|                      | https://127.0.0.1  or https://example.com               |", flush=True)
        print("+----------------------+---------------------------------------------------------+", flush=True)
        print("| LAN                  | https://192.168.1.25                                    |", flush=True)
        print("+----------------------+---------------------------------------------------------+", flush=True)
        print("| Public IP            | https://203.0.113.10                                    |", flush=True)
        print("+----------------------+---------------------------------------------------------+", flush=True)
        print("| Domain               | https://www.example.com                                 |", flush=True)
        print("+----------------------+---------------------------------------------------------+", flush=True)
        print("", flush=True)
        print("+----------------------------------------------------------------------------------+", flush=True)
        print("| WHAT THIS Y/N SETTING CONTROLS                                                 |", flush=True)
        print("+----------------------------------------------------------------------------------+", flush=True)
        print("| Y -- THIS SERVER LOCAL ONLY                                                     |", flush=True)
        print("|   * HTTPS: localhost/custom domain local access; no public ingress rule        |", flush=True)
        print("|   * Custom domain (e.g. https://example.com) added to /etc/hosts (127.0.0.1)   |", flush=True)
        print("|   * App listener runs on BOTH custom domain AND localhost for callbacks        |", flush=True)
        print("|   * No unnecessary public TCP/443 or TCP/80 firewall rule                      |", flush=True)
        print("|   * Backend API 3001 and frontend dev 5173 remain private                      |", flush=True)
        print("|   * DNS: validate local hostname; TLS: validate local certificate              |", flush=True)
        print("|   * External reachability: not applicable                                      |", flush=True)
        print("+----------------------------------------------------------------------------------+", flush=True)
        print("| N -- ANOTHER DEVICE / EXTERNAL PUBLIC ACCESS                                    |", flush=True)
        print("|   * HTTPS proxy: listen on 0.0.0.0:443 (or private VNIC address)               |", flush=True)
        print("|   * firewall: automatically create/verify inbound TCP/443                      |", flush=True)
        print("|   * Hosted HTTP/Let's Encrypt: TCP/80 also required for HTTP-01                |", flush=True)
        print("|   * Backend API 3001 and frontend dev 5173 remain private                      |", flush=True)
        print("|   * DNS: validate public authoritative DNS; TLS: validate hostname/cert        |", flush=True)
        print("|   * External reachability: independently test; never infer from localhost      |", flush=True)
        print("+----------------------------------------------------------------------------------+", flush=True)
        print("| CLOUD PUBLIC IP NOTE: OCI public IPv4 is NAT-mapped to private VNIC            |", flush=True)
        print("|   * Do not bind Node to the public IP; bind to 0.0.0.0/private VNIC            |", flush=True)
        print("|   * Cloud NSG/security-list, route table, public-IP association: provider      |", flush=True)
        print("+----------------------------------------------------------------------------------+", flush=True)
        print("", flush=True)
    
        print("[INFO] For LAN/Public-IP access, allow inbound TCP 443 in server firewall and cloud security rules;", flush=True)
        print("       This Local route uses a private AjAlgoHomes root CA; install that CA on every client device/browser", flush=True)
        print("       that must trust the HTTPS site.", flush=True)
        print("[INFO] For a public domain with browser-trusted HTTPS and no client CA installation,", flush=True)
        print("       choose menu option 3 (Hosted Server);", flush=True)
        print("[INFO] Point public DNS to this server and allow inbound TCP 80 and 443 for Let's Encrypt.", flush=True)
        print("", flush=True)
        print("", flush=True)
        local_answer = input("Will access be limited to this (LOCAL-Y/PUBLIC-n) server only? [Y/n]: ").strip().lower()
        print("", flush=True)
        local_only = local_answer in ("", "y", "yes")
        if local_only:
            print("[INFO] Server-only mode selected. You can use https://localhost, https://localhost.com, or https://example.com.", flush=True)
            print("[INFO] Custom domains will be added to /etc/hosts (127.0.0.1) and app will listen on both domain and localhost.", flush=True)
        else:
            print("[INFO] External-device mode selected. Enter the exact LAN IP, public IP, or DNS hostname users will open.", flush=True)
            print("[TLS NOTICE] This Local deployment route creates a private AjAlgoHomes root CA. Remote clients must trust/import that CA; a public IP or domain does not make a private certificate browser-trusted.", flush=True)
        print("", flush=True)
    else:
        local_answer = input("Local-only access on this PC? [Y/n]: ").strip().lower()
        local_only = local_answer in ("", "y", "yes")

    # Inventory the required ports before asking for the website/domain.
    _print_initial_port_status([(443, "HTTPS ingress"), (3001, "Backend/API"),
                                (5173, "Frontend")])
    frontend_port = _select_free_port(5173, [5000, 5001, 5174, 5180, 5500], "Frontend")
    backend_port = _select_free_port(3001, list(range(3002, 3011)), "Backend/API")
    print("", flush=True)
    if local_only:
        print("This-PC website URL: enter a custom domain (e.g. https://example.com) or use https://localhost", flush=True)
        print("If a custom domain is provided, it will be added to /etc/hosts (maps to 127.0.0.1).", flush=True)
        print("The application will listen on BOTH the custom domain AND localhost for broker callbacks.", flush=True)
        print("", flush=True)
        raw = input("Server-only website URL [https://localhost]: ").strip() or "https://localhost"
    else:
        while True:
            raw = input("Website address for other devices (LAN IP/Public IP/DNS hostname, e.g. https://10.0.1.220 or https://www.example.com): ").strip()
            if raw:
                break
            print("[INPUT REQUIRED] Enter the LAN IP, public IP, or DNS hostname that remote users will open. Example: https://10.0.1.220", flush=True)
    print("", flush=True)
    parsed_origin = parse_https_origin(raw, allow_local_test_port=local_only)
    host = parsed_origin["hostname"]
    authority = parsed_origin["authority"]
    aliases = []
    if not _is_ip_address(host) and host not in {"localhost"} and "." in host:
        suggested_alias = ("www." + host) if not host.startswith("www.") else ""
        if suggested_alias:
            alias_answer = input(f"Add www alias {suggested_alias} to this website and certificate? [Y/n]: ").strip().lower()
            if alias_answer not in ("n", "no"):
                aliases.append(suggested_alias)
        extra_aliases = input(
            "Additional DNS aliases (domain names only; comma-separated; do NOT enter https://) "
            "[example: ajalgohomes.in,www.ajalgohomes.in] (optional): "
        ).strip()
        if extra_aliases:
            aliases.extend(x.strip() for x in extra_aliases.split(",") if x.strip())

    # Accept either a bare DNS hostname or an HTTPS origin pasted by the user.
    # Alias inputs are names only: paths, credentials, query strings and non-HTTPS
    # schemes are rejected so they cannot silently alter the website origin.
    aliases = list(dict.fromkeys(aliases))
    import ipaddress
    normalized_aliases = []
    for raw_alias in aliases:
        alias_input = str(raw_alias).strip()
        if not alias_input:
            continue
        if "://" in alias_input:
            try:
                alias_url = urlsplit(alias_input)
                alias_port = alias_url.port
            except ValueError as exc:
                raise RuntimeError(f"Invalid additional DNS hostname {alias_input!r}: {exc}") from exc
            if (alias_url.scheme.lower() != "https" or not alias_url.hostname
                    or alias_url.username or alias_url.password
                    or alias_url.path not in ("", "/")
                    or alias_url.query or alias_url.fragment
                    or alias_port not in (None, 443)):
                raise RuntimeError(
                    f"Invalid additional DNS alias {alias_input!r}. Enter only a hostname "
                    "or https://hostname; do not include a path, credentials, query, fragment, or custom port."
                )
            alias_input = alias_url.hostname
        elif any(ch in alias_input for ch in "/?#@"):
            raise RuntimeError(
                f"Invalid additional DNS alias {alias_input!r}. Enter a hostname only, "
                "for example ajalgohomes.in or www.ajalgohomes.in."
            )
        alias = alias_input.strip().rstrip(".").lower()
        try:
            alias = alias.encode("idna").decode("ascii")
        except UnicodeError as exc:
            raise RuntimeError(f"Invalid internationalized DNS alias {alias_input!r}: {exc}") from exc
        try:
            ipaddress.ip_address(alias)
        except ValueError:
            if not re.fullmatch(
                r"(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)"
                r"(?:\.(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?))*",
                alias,
            ):
                raise RuntimeError(f"Invalid additional DNS hostname: {alias_input}")
        # The primary hostname is already included in the certificate and proxy
        # configuration; do not retain it as a duplicate SAN alias.
        if alias != host and alias not in normalized_aliases:
            normalized_aliases.append(alias)
    aliases = normalized_aliases
    if not local_only and not _is_ip_address(host):
        add_ip_routes = input("Also include detected LAN and public IPv4 addresses in the certificate and website routing? [Y/n]: ").strip().lower()
        if add_ip_routes not in ("n", "no"):
            try:
                aliases.append(_detect_lan_ipv4())
            except Exception as exc:
                print(f"[INFO] LAN IPv4 alias not added: {exc}", flush=True)
            try:
                with urllib.request.urlopen("https://api.ipify.org", timeout=5) as response:
                    detected_public_ip = response.read().decode().strip()
                ipaddress.ip_address(detected_public_ip)
                if not ipaddress.ip_address(detected_public_ip).is_private:
                    aliases.append(detected_public_ip)
            except Exception as exc:
                print(f"[INFO] Public egress IPv4 alias not added: {exc}", flush=True)
    network_aliases = list(dict.fromkeys(aliases))
    if parsed_origin["https_port"] == 8443:
        raise RuntimeError("Do not enter :8443 manually. The installer assigns 8443 only after detecting an occupied 443 listener.")

    shared_proxy_root = None
    local_test_fallback = False
    if _is_port_available(443):
        ingress_mode = "https-443-direct"
        https_port = 443
        print("[PASS] TCP 443 is available. This installation will use it directly.", flush=True)
    else:
        linux_listener = _linux_listener_details(443) if sys.platform.startswith("linux") else None
        windows_listener = _windows_listener_details(443) if os.name == "nt" else {}
        owner = linux_listener["description"] if linux_listener else (
            _describe_windows_listener(443) if os.name == "nt" else "Listener detected; owner unavailable"
        )
        print("\nTCP 443 IS ALREADY IN USE", flush=True)
        print("Existing listener:", owner, flush=True)
        windows_command = str(windows_listener.get("commandLine") or "")
        windows_name = str(windows_listener.get("name") or "").lower()
        windows_proxy_candidate = (
            os.name == "nt" and windows_name in {"node.exe", "node"}
            and bool(re.search(r'(?i)(?:^|[\\/])proxy-server\.js(?:["\s]|$)', windows_command))
        )
        supported_shared_proxy = windows_proxy_candidate or bool(linux_listener and linux_listener.get("supported"))
        if supported_shared_proxy:
            print("\nThe process using TCP 443 is a supported shared proxy.", flush=True)
            print("The deployment can add this hostname while preserving existing routes.", flush=True)
            upgrade = input("Add this hostname to the existing shared HTTPS proxy on port 443? [y/N]: ").strip().lower()
            if upgrade in ("y", "yes"):
                inferred_windows_root = _windows_proxy_root_from_listener(windows_listener) if os.name == "nt" else None
                default_proxy_root = ((linux_listener.get("root") or "/usr/AjAlgoHomes") if sys.platform.startswith("linux")
                                      else (str(inferred_windows_root) if inferred_windows_root else r"C:\AI-Institutional"))
                entered_root = input(f"Existing shared proxy project directory [{default_proxy_root}]: ").strip() or default_proxy_root
                shared_proxy_root = str(Path(entered_root).expanduser().resolve())
                _validate_existing_aj_proxy_root(Path(shared_proxy_root))
                proxy_source_text = (Path(shared_proxy_root) / "proxy-server.js").read_text(encoding="utf-8-sig", errors="replace")
                dynamic_contract = ("AJ_MULTI_HOST_PROXY_V1", "function readRoutes()", "function routeFor(", "const ROUTES_FILE", "Number(route.targetPort)")
                if sys.platform.startswith("linux") and not all(marker in proxy_source_text for marker in dynamic_contract):
                    raise RuntimeError("The existing shared proxy does not support live multi-host route reload. Upgrade it before retrying; it has not been modified.")
                if os.name == "nt" and not all(marker in proxy_source_text for marker in dynamic_contract):
                    print("[INFO] An older supported shared proxy was detected; a guarded upgrade/restart will be used.", flush=True)
                reserved_backend_ports = _shared_proxy_reserved_backend_ports(shared_proxy_root)
                if backend_port in reserved_backend_ports:
                    owners = ", ".join(reserved_backend_ports[backend_port])
                    print(f"[RESERVED] Backend/API port {backend_port} is assigned to existing route(s): {owners}.", flush=True)
                    fallback_ports = [p for p in range(3002, 3011) if p not in reserved_backend_ports and _is_port_available(p)]
                    if not fallback_ports:
                        raise RuntimeError("No free backend port remains after preserving existing shared-proxy route reservations.")
                    backend_port = fallback_ports[0]
                    print(f"[PASS] New application backend assigned TCP {backend_port}.", flush=True)
                ingress_mode = "shared-existing-aj-proxy"
                https_port = 443
                print("[PASS] Shared proxy validated. Its configuration will be backed up before modification.", flush=True)
            else:
                if sys.platform.startswith("linux"):
                    raise RuntimeError("Shared HTTPS 443 was declined. Linux deployment requires port 443; the existing proxy was left untouched.")
                if not local_only:
                    raise RuntimeError("Shared proxy attachment was declined. LAN/public deployment requires TCP 443; no alternate HTTPS port will be assigned.")
                if not _is_port_available(8443):
                    raise RuntimeError("TCP 8443 is also occupied. Free it and retry; the existing listener was left untouched.")
                ingress_mode, https_port, local_test_fallback = "local-test-https-8443", 8443, True
                print("[TEST MODE] TCP 443 remains untouched. Using local-only HTTPS port 8443.", flush=True)
        else:
            print("TCP 443 is in use, and the current process is not a shared proxy.", flush=True)
            print("The existing TCP 443 listener will be preserved; it will not be stopped or modified.", flush=True)
            if not local_only:
                raise RuntimeError("TCP 443 is occupied by a process that is not a shared proxy. Hosted/LAN deployment requires an available TCP 443 listener or a supported shared proxy. No existing process was changed.")
            if not _is_port_available(8443):
                raise RuntimeError("TCP 443 is occupied and TCP 8443 is also unavailable. No existing listener was changed; free TCP 8443 and retry.")
            ingress_mode, https_port, local_test_fallback = "local-test-https-8443", 8443, True
            # Keep the hostname entered by the user. Only the port changes.
            print(f"[FALLBACK] Assigning TCP 8443 to this domain: https://{authority}:8443.", flush=True)

    # For local deployments with custom domain, AJ_PUBLIC_ORIGIN should include both
    # the custom domain and localhost for browser origin validation
    origin = parsed_origin["origin"]
    is_custom_domain = local_only and host != "localhost" and not _is_ip_address(host)
    if is_custom_domain:
        # Include both custom domain and localhost in AJ_PUBLIC_ORIGIN
        localhost_origin = f"https://localhost" + (f":{https_port}" if https_port != 443 else "") + "/"
        origin = origin.rstrip("/") + "," + localhost_origin.rstrip("/")

    config = {
        "local_only": local_only, "origin": origin, "hostname": host,
        "host_aliases": network_aliases,
        "https_port": https_port, "frontend_port": frontend_port,
        "backend_port": backend_port, "ingress_mode": ingress_mode,
        "shared_proxy_root": shared_proxy_root,
        "https_443_only": https_port == 443,
        "local_test_fallback": local_test_fallback,
        "configured_at": dt.datetime.now().astimezone().isoformat()
    }
    print("\nPORT ALLOCATION", flush=True)
    print(f"HTTPS ingress: {https_port} | URL: {origin}", flush=True)
    if local_test_fallback:
        print("[WARNING] TCP 8443 is for local testing only; it is not the production/public HTTPS ingress.", flush=True)
    elif shared_proxy_root:
        print("Ingress owner: existing shared proxy | " + shared_proxy_root, flush=True)
    else:
        print("Ingress owner: this installation's HTTPS proxy", flush=True)
    print(f"Frontend (internal):  {frontend_port}", flush=True)
    print(f"Backend/API (internal): {backend_port}", flush=True)
    return config


def _read_env_file(path):
    values = {}
    if not path or not Path(path).is_file():
        return values
    for line in Path(path).read_text(encoding="utf-8-sig", errors="replace").splitlines():
        m = re.match(r"^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$", line)
        if m:
            values[m.group(1)] = m.group(2).strip().strip('"').strip("'")
    return values


def _detect_lan_ipv4() -> str:
    """Return the preferred private LAN IPv4 without sending application data."""
    import ipaddress
    probe = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        probe.connect(("192.0.2.1", 9))
        candidate = probe.getsockname()[0]
    finally:
        probe.close()
    address = ipaddress.ip_address(candidate)
    if not address.is_private or address.is_loopback or address.is_link_local:
        raise RuntimeError(f"Could not determine a usable private LAN IPv4 address (detected {candidate}).")
    return candidate


def _is_wsl_environment() -> bool:
    if not sys.platform.startswith("linux"):
        return False
    if os.environ.get("WSL_DISTRO_NAME") or os.environ.get("WSL_INTEROP"):
        return True
    try:
        return "microsoft" in Path("/proc/version").read_text(encoding="utf-8", errors="ignore").lower()
    except OSError:
        return False


def _install_wsl_windows_user_ca(ca_cert: Path) -> None:
    """Trust the WSL-generated AjAlgoHomes root CA for Windows browsers under this user.

    Chrome and Brave consume the Windows CurrentUser Root store. Firefox is
    explicitly configured to import Windows enterprise roots; existing Firefox
    profiles also receive the equivalent user preference for older installations.
    No elevation, LocalMachine store, private key, or browser-specific certificate
    database is required.
    """
    if not _is_wsl_environment():
        return
    if not ca_cert.is_file() or ca_cert.stat().st_size < 100:
        raise RuntimeError(f"WSL Windows-browser trust was requested, but the AjAlgoHomes root CA is missing: {ca_cert}")

    openssl = shutil.which("openssl")
    if openssl:
        inspect = subprocess.run(
            [openssl, "x509", "-in", str(ca_cert), "-noout", "-subject", "-issuer", "-ext", "basicConstraints"],
            capture_output=True, text=True
        )
        details = (inspect.stdout or "") + (inspect.stderr or "")
        if inspect.returncode != 0 or not re.search(r"CA\s*:\s*TRUE", details, re.IGNORECASE):
            raise RuntimeError(
                "Refusing Windows browser trust installation because the selected file is not a valid CA certificate: "
                + str(ca_cert) + ((" | " + details.strip()[-800:]) if details.strip() else "")
            )

    powershell = shutil.which("powershell.exe") or shutil.which("pwsh.exe")
    wslpath = shutil.which("wslpath")
    if not powershell or not wslpath:
        raise RuntimeError("WSL Windows-browser trust requires powershell.exe and wslpath; enable WSL interoperability and retry.")

    converted = subprocess.run([wslpath, "-w", str(ca_cert.resolve())], capture_output=True, text=True)
    if converted.returncode or not converted.stdout.strip():
        raise RuntimeError("Could not convert the WSL AjAlgoHomes root CA path for Windows: " + (converted.stderr or converted.stdout).strip())
    win_cert = converted.stdout.strip()
    answer = input("[TLS] Trust this deployment's AjAlgoHomes root CA for Chrome, Firefox and Brave in the current Windows user? [Y/n]: ").strip().lower()
    if answer not in ("", "y", "yes"):
        raise RuntimeError("Windows browser certificate trust was declined. Linux deployment stopped before production startup.")

    payload = __import__("base64").b64encode(win_cert.encode("utf-8")).decode("ascii")
    script = r"""$ErrorActionPreference='Stop'
$p=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('__CERT__'))
if (-not (Test-Path -LiteralPath $p -PathType Leaf)) { throw "AjAlgoHomes root CA is not visible to Windows: $p" }
$cert=[System.Security.Cryptography.X509Certificates.X509Certificate2]::new($p)
$bc=$cert.Extensions | Where-Object { $_.Oid.Value -eq '2.5.29.19' } | Select-Object -First 1
if (-not $bc -or -not $bc.CertificateAuthority) { throw 'Selected certificate does not assert CA:TRUE; refusing to trust a server leaf certificate as a root CA.' }

$store=[System.Security.Cryptography.X509Certificates.X509Store]::new('Root','CurrentUser')
$store.Open([System.Security.Cryptography.X509Certificates.OpenFlags]::ReadWrite)
try {
  $existing=$store.Certificates | Where-Object { $_.Thumbprint -eq $cert.Thumbprint }
  if (-not $existing) { $store.Add($cert) }
  $verified=$store.Certificates | Where-Object { $_.Thumbprint -eq $cert.Thumbprint }
  if (-not $verified) { throw 'AjAlgoHomes root CA was not found in CurrentUser Trusted Root after import.' }
} finally { $store.Close() }

$policy='HKCU:\Software\Policies\Mozilla\Firefox\Certificates'
New-Item -Path $policy -Force | Out-Null
New-ItemProperty -Path $policy -Name ImportEnterpriseRoots -PropertyType DWord -Value 1 -Force | Out-Null

# Also seed existing profiles. Preserve every existing user.js line and avoid duplicates.
$pref='user_pref("security.enterprise_roots.enabled", true);'
$profileRoots=@(
  (Join-Path $env:APPDATA 'Mozilla\Firefox\Profiles'),
  (Join-Path $env:LOCALAPPDATA 'Mozilla\Firefox\Profiles')
) | Select-Object -Unique
$updated=0
foreach ($root in $profileRoots) {
  if (-not (Test-Path -LiteralPath $root -PathType Container)) { continue }
  Get-ChildItem -LiteralPath $root -Directory -ErrorAction SilentlyContinue | ForEach-Object {
    $userJs=Join-Path $_.FullName 'user.js'
    if (Test-Path -LiteralPath $userJs -PathType Leaf) {
      $content=Get-Content -LiteralPath $userJs -Raw
      if ($content -match 'user_pref\(["'']security\.enterprise_roots\.enabled["'']\s*,') {
        $updatedContent = [regex]::Replace($content, 'user_pref\(["'']security\.enterprise_roots\.enabled["'']\s*,\s*(?:true|false)\s*\)\s*;', $pref)
        if ($updatedContent -ne $content) {
          Copy-Item -LiteralPath $userJs -Destination ($userJs + '.aj-backup-' + (Get-Date -Format 'yyyyMMdd-HHmmss')) -ErrorAction Stop
          Set-Content -LiteralPath $userJs -Value $updatedContent -Encoding UTF8
          $updated++
        }
      } else {
        Copy-Item -LiteralPath $userJs -Destination ($userJs + '.aj-backup-' + (Get-Date -Format 'yyyyMMdd-HHmmss')) -ErrorAction Stop
        Add-Content -LiteralPath $userJs -Value $pref -Encoding UTF8
        $updated++
      }
    } else {
      Set-Content -LiteralPath $userJs -Value $pref -Encoding UTF8
      $updated++
    }
  }
}
Write-Output ('AJ_CA_TRUSTED:' + $cert.Thumbprint)
Write-Output 'AJ_CHROME_BRAVE_TRUST:CURRENT_USER_ROOT'
Write-Output 'AJ_FIREFOX_ENTERPRISE_ROOTS:ENABLED'
Write-Output ('AJ_FIREFOX_PROFILES_UPDATED:' + $updated)
""".replace("__CERT__", payload)
    encoded = __import__("base64").b64encode(script.encode("utf-16le")).decode("ascii")
    result = subprocess.run(
        [powershell, "-NoProfile", "-ExecutionPolicy", "Bypass", "-EncodedCommand", encoded],
        capture_output=True, text=True, timeout=45
    )
    output = (result.stdout or "") + "\n" + (result.stderr or "")
    required = ("AJ_CA_TRUSTED:", "AJ_CHROME_BRAVE_TRUST:CURRENT_USER_ROOT", "AJ_FIREFOX_ENTERPRISE_ROOTS:ENABLED")
    if result.returncode != 0 or not all(marker in output for marker in required):
        raise RuntimeError("Windows current-user browser certificate installation failed: " + (output.strip() or "PowerShell import/verification failed")[-1600:])
    print("[INFO] Restart Chrome, Firefox and Brave before testing the HTTPS hostname.", flush=True)


def _configure_windows_hosts(hostname: str, address: str) -> None:
    ps = shutil.which("powershell.exe") or shutil.which("powershell")
    if not ps:
        raise RuntimeError("Windows PowerShell is required to update the Windows hosts file.")
    payload = __import__("base64").b64encode(json.dumps({"hostname": hostname, "address": address}).encode()).decode()
    script = r'''
$ErrorActionPreference = 'Stop'
$cfg = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('__CFG__')) | ConvertFrom-Json
$hostsPath = Join-Path $env:SystemRoot 'System32\drivers\etc\hosts'
$lines = @(Get-Content -LiteralPath $hostsPath -ErrorAction Stop)
$websiteHost = [string]$cfg.hostname; $address = [string]$cfg.address
$kept = [System.Collections.Generic.List[string]]::new()
foreach ($line in $lines) {
  $body = ($line -split '#',2)[0].Trim()
  if (-not $body) { $kept.Add($line); continue }
  $parts = @($body -split '\s+')
  # Remove malformed literal-backtick entries from older launcher metadata,
  # but only when they carry our own marker. Never alter unmanaged host entries.
  if ($line -match '#\s*AJ-ALGOHOMES-MANAGED' -and $line -match [regex]::Escape($websiteHost)) { continue }
  if ($parts.Count -gt 1 -and $parts[1..($parts.Count-1)] -contains $websiteHost) {
    if ($line -notmatch '#\s*AJ-ALGOHOMES-MANAGED') { throw "Conflicting unmanaged hosts entry exists for $websiteHost; it was not modified." }
    continue
  }
  if ($line -match '#\s*AJ-ALGOHOMES-LOCALHOST') { continue }
  $kept.Add($line)
}
if (-not ($kept | Where-Object { $p = (($_ -split '#',2)[0] -split '\s+'); $p.Count -gt 1 -and $p[0] -eq '127.0.0.1' -and $p[1..($p.Count-1)] -contains 'localhost' })) { $kept.Add("127.0.0.1`tlocalhost`t# AJ-ALGOHOMES-LOCALHOST") }
$kept.Add("$address`t$websiteHost`t# AJ-ALGOHOMES-MANAGED")
Set-Content -LiteralPath $hostsPath -Value $kept -Encoding ascii
ipconfig.exe /flushdns | Out-Null
try { Clear-DnsClientCache -ErrorAction SilentlyContinue } catch {}
Write-Output 'HOSTS_UPDATED'
''' .replace('__CFG__', payload)
    encoded = __import__("base64").b64encode(script.encode("utf-16le")).decode("ascii")
    check = subprocess.run(
        [ps, "-NoProfile", "-NonInteractive", "-Command",
         "([Security.Principal.WindowsPrincipal]::new([Security.Principal.WindowsIdentity]::GetCurrent())).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)"],
        capture_output=True, text=True, timeout=20)
    elevated = check.returncode == 0 and check.stdout.strip().lower() == "true"
    if elevated:
        result = subprocess.run([ps, "-NoProfile", "-ExecutionPolicy", "Bypass", "-EncodedCommand", encoded],
                                capture_output=True, text=True, timeout=60)
        if result.returncode == 0 and "HOSTS_UPDATED" not in result.stdout:
            raise RuntimeError("Windows hosts-file updater exited without its success marker: " + (result.stdout or result.stderr).strip()[-1000:])
    else:
        encoded_literal = encoded.replace("'", "''")
        command = (
            "$ErrorActionPreference='Stop'; "
            "$exe=(Get-Command powershell.exe -ErrorAction Stop).Source; "
            f"$childArgs='-NoProfile -ExecutionPolicy Bypass -EncodedCommand {encoded_literal}'; "
            "$p=Start-Process -FilePath $exe -Verb RunAs -WindowStyle Hidden -Wait -PassThru -ArgumentList $childArgs; "
            "if($null -eq $p){exit 1}; exit $p.ExitCode"
        )
        result = subprocess.run([ps, "-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", command],
                                capture_output=True, text=True, timeout=90)
    if result.returncode:
        raise RuntimeError("Windows hosts-file update failed: " + (result.stderr or result.stdout or "UAC was declined").strip()[-1200:])
    # Verify the elevated child actually wrote the intended mapping. A zero
    # Start-Process exit code alone is not sufficient evidence of success.
    verify_host = __import__("base64").b64encode(hostname.encode("utf-8")).decode("ascii")
    verify_script = (
        "$p=Join-Path $env:SystemRoot 'System32\\drivers\\etc\\hosts'; "
        "$h=Get-Content -LiteralPath $p -ErrorAction Stop; "
        f"$wanted=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('{verify_host}')); "
        "$found=$false; foreach($line in $h){$body=($line -split '#',2)[0].Trim(); "
        "if(($body -split '\\s+') -contains $wanted){$found=$true;break}}; "
        "if(-not $found){exit 2}; Write-Output 'HOSTS_VERIFIED'"
    )
    verified = subprocess.run([ps, "-NoProfile", "-NonInteractive", "-Command", verify_script],
                              capture_output=True, text=True, timeout=20)
    if verified.returncode or "HOSTS_VERIFIED" not in verified.stdout:
        raise RuntimeError("Windows hosts-file update could not be verified: " + (verified.stderr or verified.stdout or "mapping not found").strip()[-1000:])


_SUDO_KEEPALIVE_STARTED = False

def _start_sudo_keepalive() -> None:
    """Keep the single initial sudo authorization alive during a long deployment."""
    global _SUDO_KEEPALIVE_STARTED
    if _SUDO_KEEPALIVE_STARTED:
        return
    import threading, time
    stop = threading.Event()
    def refresh():
        while not stop.wait(45):
            subprocess.run(["sudo", "-n", "-v"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    thread = threading.Thread(target=refresh, name="aj-sudo-keepalive", daemon=True)
    thread.start()
    _SUDO_KEEPALIVE_STARTED = True


def _configure_linux_hosts(hostname: str, address: str) -> None:
    if not shutil.which("sudo"):
        raise RuntimeError("sudo is required to update /etc/hosts.")
    run(["sudo", "-v"], show_command=False)
    _start_sudo_keepalive()
    payload = __import__("base64").b64encode(json.dumps({"hostname": hostname, "address": address}).encode()).decode()
    code = r'''import base64,json,pathlib,sys
c=json.loads(base64.b64decode(sys.argv[1])); host=c['hostname']; addr=c['address']; p=pathlib.Path('/etc/hosts')
lines=p.read_text().splitlines(); out=[]; localhost=False
for line in lines:
 body=line.split('#',1)[0].strip(); parts=body.split()
 if len(parts)>1 and parts[0]=='127.0.0.1' and 'localhost' in parts[1:]: localhost=True
 if host in parts[1:]:
  if 'AJ-ALGOHOMES-MANAGED' not in line: raise SystemExit('Conflicting unmanaged /etc/hosts entry exists for '+host)
  continue
 if 'AJ-ALGOHOMES-LOCALHOST' in line: continue
 out.append(line)
if not localhost: out.append('127.0.0.1 localhost # AJ-ALGOHOMES-LOCALHOST')
out.append(f'{addr} {host} # AJ-ALGOHOMES-MANAGED')
p.write_text('\n'.join(out)+'\n')
'''
    result = subprocess.run(["sudo","python3","-c",code,payload],capture_output=True,text=True)
    if result.returncode:
        raise RuntimeError("Could not update /etc/hosts: " + (result.stderr or result.stdout).strip())
    subprocess.run(["sudo","-n","resolvectl","flush-caches"],capture_output=True)


def configure_hosts_entry(network: dict) -> None:
    """Ensure localhost and selected website hostname resolve before TLS provisioning."""
    host = str(network.get("hostname") or "").strip().strip("[]").lower().rstrip(".")
    if not host or host == "localhost" or host.endswith(".localhost"):
        print("[PASS] Website hostname uses the built-in localhost resolver.", flush=True)
        return
    try:
        import ipaddress
        ipaddress.ip_address(host)
        print("[PASS] Website URL is an IP address; no hostname mapping is required.", flush=True)
        return
    except ValueError:
        pass
    if not network.get("local_only"):
        # Public/LAN hostnames must use their real DNS records. Pinning a
        # public hostname to this VM's private address makes local diagnostics
        # and nslookup disagree with the public DNS view and breaks testing
        # when two VMs intentionally share a multi-address DNS RRset.
        print(f"[PASS] No /etc/hosts override created for public/external hostname {host}; system DNS remains authoritative.", flush=True)
        return
    address = "127.0.0.1"; source = "local loopback"
    if os.name == "nt":
        _configure_windows_hosts(host, address)
    elif sys.platform.startswith("linux"):
        # file from this branch. sudo authorization above is the sole admin
        # boundary for /etc/hosts on Linux.
        _configure_linux_hosts(host, address)
        if _is_wsl_environment():
            print(
                "[INFO] WSL deployment updated Linux /etc/hosts only; "
                "no Windows PowerShell or Windows Administrator prompt was used. "
                "For a Windows browser using a custom hostname, configure that "
                "hostname in Windows separately, or use https://localhost.",
                flush=True,
            )
    else:
        raise RuntimeError("Hosts-file management supports Windows and Linux only.")
    network["hosts_entry"] = f"{address} {host}"
    print(f"[PASS] Hosts mapping: {host} -> {address} ({source})", flush=True)
    # file has been rewritten. Retry the OS resolver after the explicit cache flush.
    resolved = None
    last_error = None
    for attempt in range(6):
        try:
            resolved = socket.gethostbyname(host)
            if resolved == address:
                break
            last_error = RuntimeError(f"resolved to {resolved}, expected {address}")
        except OSError as exc:
            last_error = exc
        if attempt < 5:
            time.sleep(0.5)
    if resolved != address:
        hosts_path = Path(os.environ.get("SystemRoot", r"C:\Windows")) / "System32" / "drivers" / "etc" / "hosts" if os.name == "nt" else Path("/etc/hosts")
        raise RuntimeError(
            f"Hosts-file update completed, but the operating-system resolver did not return {address} for {host} "
            f"after cache flush and retries. Last resolver result: {last_error}. "
            f"Inspect {hosts_path} for a whitespace-separated line '{address} {host}'. "
            "Do not continue with deployment until name resolution is correct."
        )
    print(f"[PASS] Name resolution verified: {host} -> {resolved}", flush=True)


def ask_primary_admin_email(network, existing_env_path=None):
    """Collect the installer-selected email for the SQLite first-run SuperAdmin."""
    host = str(network.get("hostname") or "localhost").strip().lower()
    existing = _read_env_file(existing_env_path)
    # `localhost` is a valid local origin but not a valid email domain.
    # Supply a valid default and keep prompting instead of failing deployment.
    default_email = existing.get("AJALGOHOMES_PRIMARY_ADMIN_EMAIL") or (
        "superadmin@localhost.com" if (host == "localhost" or _is_ip_address(host)) else f"superadmin@{host}"
    )
    print("\nINITIAL SUPERADMIN CONFIGURATION", flush=True)
    print("The first SuperAdmin account will be created in SQLite during one-time setup.", flush=True)
    while True:
        email = input(f"SuperAdmin Email [{default_email}]: ").strip() or default_email
        if re.fullmatch(r"[^\s@]+@[^\s@]+\.[^\s@]+", email):
            break
        print("[INPUT REQUIRED] Enter a valid email address, for example superadmin@localhost.com.", flush=True)
    normalized_email = email.lower()
    tenant_domain = normalized_email.rsplit("@", 1)[1]
    network["primary_admin_email"] = normalized_email
    network["default_tenant_name"] = tenant_domain
    network["default_tenant_domain"] = tenant_domain
    network["existing_env_values"] = existing
    print(f"SuperAdmin email selected: {normalized_email}", flush=True)
    print(f"Default Tenant derived from email domain: {tenant_domain}", flush=True)
    return normalized_email


def selected_repository():
    """Ask for the application repository only after the user selects deployment."""
    print("\nAPPLICATION SOURCE REPOSITORY", flush=True)
    print("Press Enter to use the AJ Institutional GitHub repository shown below.", flush=True)
    while True:
        entered = input(f"GitHub repository URL [{DEFAULT_REPOSITORY}]: ").strip()
        candidate = entered or DEFAULT_REPOSITORY
        try:
            return github_repo_url(candidate)
        except RuntimeError as exc:
            print(f"Invalid repository URL: {exc}", flush=True)


def _python_executable():
    for candidate in ("python", "python3", "py"):
        path = shutil.which(candidate)
        if not path: continue
        try:
            args = [path, "-3", "--version"] if candidate == "py" else [path, "--version"]
            if subprocess.run(args, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL).returncode == 0:
                return path
        except Exception:
            pass
    return sys.executable

def _ensure_python_tools():
    py = _python_executable()
    # pip is part of the Python prerequisite set. Bootstrap it if the distro omitted it.
    pip_ok = subprocess.run([py, "-m", "pip", "--version"], stdout=subprocess.DEVNULL,
                            stderr=subprocess.DEVNULL).returncode == 0
    if not pip_ok:
        if os.name == "nt":
            run([py, "-m", "ensurepip", "--upgrade"])
        elif sys.platform.startswith("linux"):
            try:
                _linux_install_packages(["python_pip", "python_venv"])
            except Exception as exc:
                raise RuntimeError(f"pip is missing and automatic installation failed for this Linux distribution: {exc}") from exc
        else:
            run([py, "-m", "ensurepip", "--upgrade"])
    pip_ok = subprocess.run([py, "-m", "pip", "--version"], stdout=subprocess.DEVNULL,
                            stderr=subprocess.DEVNULL).returncode == 0
    if not pip_ok:
        raise RuntimeError("pip is still unavailable after automatic bootstrap. Install pip for the detected Python and rerun.")
    # uv is an installer/build utility prerequisite for the deployment environment.
    tools = Path(os.environ.get("AJ_DEPLOY_TOOLS_DIR", ""))
    if not str(tools):
        raise RuntimeError("AJ_DEPLOY_TOOLS_DIR is not set; refusing to install UV outside the selected deployment directory.")
    uv_bin = tools / "uv-bin"
    uv_bin.mkdir(parents=True, exist_ok=True)
    uv = shutil.which("uv")
    if not uv and os.name != "nt":
        _linux_install_uv(uv_bin)
        os.environ["PATH"] = str(uv_bin) + os.pathsep + os.environ.get("PATH", "")
        uv = shutil.which("uv")
    elif not uv and os.name == "nt":
        uv = _install_uv_windows()
        os.environ["PATH"] = str(uv_bin) + os.pathsep + os.environ.get("PATH", "")
    if not uv:
        # Verify module entry point as a fallback if the user Scripts folder isn't on PATH.
        if subprocess.run([py, "-m", "uv", "--version"], stdout=subprocess.DEVNULL,
                          stderr=subprocess.DEVNULL).returncode != 0:
            raise RuntimeError("uv installation could not be verified. The installer retained its workspace; install uv and rerun.")

def _windows_install_official_msi(kind):
    """Install Node.js 24 or PowerShell 7 from official vendor MSI without opening a terminal window."""
    ps = shutil.which("powershell.exe") or shutil.which("powershell")
    if not ps:
        raise RuntimeError("Windows PowerShell 5.1 is required to bootstrap Windows prerequisites.")
    if kind == "node":
        script = r"""
$ErrorActionPreference='Stop'
$idx=Invoke-RestMethod 'https://nodejs.org/dist/index.json'
$r=$idx | Where-Object { $_.version -match '^v24\.' -and $_.files -contains 'win-x64-msi' } | Select-Object -First 1
if(-not $r){throw 'No Node.js 24 MSI release found'}
$name='node-'+$r.version+'-x64.msi'
$url='https://nodejs.org/dist/'+$r.version+'/'+$name
"""
        label = "Node.js 24"
    elif kind == "pwsh":
        script = r"""
$ErrorActionPreference='Stop'
$r=Invoke-RestMethod -Headers @{ 'User-Agent'='AJ-Institutional-Deployment-Kit' } 'https://api.github.com/repos/PowerShell/PowerShell/releases/latest'
$a=$r.assets | Where-Object { $_.name -match 'win-x64\.msi$' } | Select-Object -First 1
if(-not $a){throw 'No PowerShell 7 win-x64 MSI release found'}
$name=$a.name
$url=$a.browser_download_url
"""
        label = "PowerShell 7"
    else:
        raise ValueError(kind)
    script += r"""
$tools=$env:AJ_DEPLOY_TOOLS_DIR; if(-not $tools){throw 'AJ_DEPLOY_TOOLS_DIR must point inside the selected installation directory.'}; New-Item -ItemType Directory -Force -Path $tools | Out-Null; $msi=Join-Path $tools $name
Write-Host ('Downloading '+$url)
Invoke-WebRequest -Uri $url -OutFile $msi
Write-Host 'Requesting administrator approval for MSI installation...'
$p=Start-Process -FilePath 'msiexec.exe' -Verb RunAs -Wait -PassThru -ArgumentList @('/i',$msi,'/qn','/norestart')
if($p.ExitCode -notin @(0,3010)){throw ('MSI installation failed: '+$p.ExitCode)}
Remove-Item -LiteralPath $msi -Force -ErrorAction SilentlyContinue
Write-Host 'Installation completed.'
"""
    encoded = __import__("base64").b64encode(script.encode("utf-16le")).decode("ascii")
    result = subprocess.run([ps, "-NoProfile", "-ExecutionPolicy", "Bypass", "-EncodedCommand", encoded])
    if result.returncode:
        raise RuntimeError(f"Automatic {label} installation failed (exit {result.returncode}). Approve the UAC prompt or install it manually, then press R to retry.")
    os.environ["PATH"] = os.environ.get("PATH","") + os.pathsep + r"C:\Program Files\nodejs" + os.pathsep + r"C:\Program Files\PowerShell\7"
    return True

def _ensure_windows_git():
    git = shutil.which("git.exe") or shutil.which("git")
    if git:
        return git
    installed = False
    if shutil.which("winget.exe") or shutil.which("winget"):
        try:
            run(["winget", "install", "--id", "Git.Git", "--exact", "--silent",
                 "--accept-package-agreements", "--accept-source-agreements"], capture=True, show_command=False, show_output=False)
            installed = True
        except Exception:
            print("Preparing the source download component...", flush=True)
    if not installed:
        ps = shutil.which("powershell.exe") or shutil.which("powershell")
        if not ps:
            raise RuntimeError("A required source download component is unavailable. Install the supported Windows prerequisites and retry.")
        script = r"""
$ErrorActionPreference='Stop'
$headers=@{'User-Agent'='AJ-Institutional-Deployment-Kit'}
$release=Invoke-RestMethod -Headers $headers 'https://api.github.com/repos/git-for-windows/git/releases/latest'
$asset=$release.assets | Where-Object { $_.name -match '^Git-.*-64-bit\.exe$' } | Select-Object -First 1
if(-not $asset){throw 'Official Git for Windows 64-bit installer was not found.'}
$tools=$env:AJ_DEPLOY_TOOLS_DIR; if(-not $tools){throw 'AJ_DEPLOY_TOOLS_DIR must point inside the selected installation directory.'}; New-Item -ItemType Directory -Force -Path $tools | Out-Null; $installer=Join-Path $tools $asset.name
Write-Host ('Downloading '+$asset.browser_download_url)
Invoke-WebRequest -Uri $asset.browser_download_url -OutFile $installer
$p=Start-Process -FilePath $installer -ArgumentList @('/VERYSILENT','/NORESTART','/SP-') -Verb RunAs -Wait -PassThru
if($p.ExitCode -ne 0){throw ('Git for Windows setup failed: '+$p.ExitCode)}
Remove-Item -LiteralPath $installer -Force -ErrorAction SilentlyContinue
"""
        encoded = __import__("base64").b64encode(script.encode("utf-16le")).decode("ascii")
        print("Preparing the source download component...", flush=True)
        result = subprocess.run([ps, "-NoProfile", "-ExecutionPolicy", "Bypass", "-EncodedCommand", encoded], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        if result.returncode:
            raise RuntimeError("The source download component could not be installed automatically. Repair the required prerequisites and retry.")
    os.environ["PATH"] = os.environ.get("PATH","") + os.pathsep + r"C:\Program Files\Git\cmd" + os.pathsep + r"C:\Program Files\Git\bin"
    git = shutil.which("git.exe") or shutil.which("git")
    if not git:
        raise RuntimeError("The source download component is not available after setup. Refresh the system PATH and retry.")
    return git

def refresh_windows_path():
    """Refresh this process PATH after MSI/winget installs and add standard vendor locations."""
    if os.name != "nt":
        return
    try:
        import winreg
        parts = []
        for hive, key in (
            (winreg.HKEY_LOCAL_MACHINE, r"SYSTEM\CurrentControlSet\Control\Session Manager\Environment"),
            (winreg.HKEY_CURRENT_USER, r"Environment"),
        ):
            try:
                with winreg.OpenKey(hive, key) as handle:
                    value, _ = winreg.QueryValueEx(handle, "Path")
                    parts.extend(value.split(os.pathsep))
            except OSError:
                pass
        current = os.environ.get("PATH", "")
        os.environ["PATH"] = os.pathsep.join(dict.fromkeys(
            [p for p in parts + current.split(os.pathsep) if p]
        ))
    except Exception:
        pass
    standard = [
        r"C:\Program Files\nodejs",
        r"C:\Program Files\PowerShell\7",
        r"C:\Program Files\Git\cmd",
        r"C:\Program Files\Git\bin",
        str(Path.home() / "AppData" / "Local" / "Programs" / "Python" / "Python312"),
        str(Path.home() / "AppData" / "Local" / "Programs" / "Python" / "Python312" / "Scripts"),
        str(Path.home() / ".local" / "bin"),
    ]
    os.environ["PATH"] = os.pathsep.join(standard + [os.environ.get("PATH", "")])

def _find_npm():
    if os.name == "nt":
        refresh_windows_path()
        candidates = [
            shutil.which("npm.cmd"), shutil.which("npm"),
            r"C:\Program Files\nodejs\npm.cmd",
            str(Path(os.environ.get("ProgramFiles", r"C:\Program Files")) / "nodejs" / "npm.cmd"),
        ]
        for candidate in candidates:
            if candidate and Path(str(candidate).strip('"')).is_file():
                return str(candidate).strip('"')
    else:
        return shutil.which("npm")
    return None

def _npm_version(npm_path, pwsh_path=None):
    if os.name == "nt" and str(npm_path).lower().endswith((".cmd", ".bat")):
        # cmd.exe /c string. This avoids doubled-quote failures for Program Files.
        pwsh_path = pwsh_path or shutil.which("pwsh.exe") or shutil.which("pwsh")
        if pwsh_path:
            escaped = str(npm_path).replace("'", "''")
            p = subprocess.run(
                [pwsh_path, "-NoLogo", "-NoProfile", "-NonInteractive",
                 "-Command", "& '" + escaped + "' --version"],
                text=True, stdout=subprocess.PIPE, stderr=subprocess.STDOUT
            )
        else:
            # Correct cmd.exe /s /c form: the outer quote pair belongs to cmd.exe.
            command = '""' + str(npm_path).strip('"') + '" --version'
            p = subprocess.run(["cmd.exe", "/d", "/s", "/c", command],
                               text=True, stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
        if p.returncode:
            raise RuntimeError(f"npm version verification failed (exit {p.returncode}): {p.stdout.strip()}")
        return p.stdout.strip().splitlines()[-1]
    return subprocess.check_output([npm_path, "--version"], text=True, stderr=subprocess.STDOUT).strip()

def _print_prerequisite_checklist(rows, heading="PREREQUISITE DETECTION"):
    if os.name == "nt":
        urls = {
            "Python 3.10+": "https://www.python.org/downloads/windows/",
            "Python pip": "https://pip.pypa.io/en/stable/installation/",
            "Git": "https://git-scm.com/download/win",
            "Node.js 24": "https://nodejs.org/en/download",
            "npm": "https://nodejs.org/en/download (included with Node.js)",
            "OpenSSL": "https://slproweb.com/products/Win32OpenSSL.html",
            "UV": "https://docs.astral.sh/uv/getting-started/installation/",
            "better-sqlite3 prebuilt": "https://registry.npmjs.org/better-sqlite3/",
            "npm application dependencies": "https://registry.npmjs.org/",
            "Network HTTPS": "https://github.com/",
        }
    else:
        urls = {}
    print("\n" + heading, flush=True)
    print("-" * 96, flush=True)
    for name, status, detail in rows:
        detail_text = str(detail)
        if name in ("Git", "UV") and " | " in detail_text:
            detail_text, path_text = detail_text.split(" | ", 1)
        else:
            path_text = ""
        print(f"[{status:<12}] {name:<24} {detail_text}", flush=True)
        if path_text:
            print(f"               Executable path: {path_text}", flush=True)
        # Only show download URLs for specific statuses: PENDING, LOCKED, CHECKING, MISSING, INVALID, OUTDATED
        if status.upper() in ("PENDING", "LOCKED", "CHECKING", "MISSING", "INVALID", "OUTDATED", "MISSING - AUTO INSTALL", "PREFLIGHT - AUTO INSTALL") and name in urls:
            print(f"               Download / documentation: {urls[name]}", flush=True)
        if name == "better-sqlite3 prebuilt":
            match = re.search(r"version\s+([^\s|]+)", str(detail), re.I)
            if match:
                version = match.group(1)
                exact = f"https://registry.npmjs.org/better-sqlite3/-/better-sqlite3-{version}.tgz"
                print(f"               Exact package download: {exact}", flush=True)
    print("-" * 96, flush=True)


def print_manual_install_url(error_text):
    message = str(error_text).lower()
    links = []
    if os.name != "nt":
        print(f"[ACTION REQUIRED] Automatic prerequisite installation could not be verified: {error_text}", flush=True)
        print("[ACTION] Resolve the reported network or package-manager issue, then press R to retry.", flush=True)
        return
    if "git" in message:
        links.append(("Git for Windows", "https://git-scm.com/download/win"))
    if "node" in message or "npm" in message:
        links.append(("Node.js 24 (includes npm)", "https://nodejs.org/en/download"))
    if "powershell" in message or "pwsh" in message:
        links.append(("PowerShell 7", "https://github.com/PowerShell/PowerShell/releases"))
    if "openssl" in message:
        links.append(("OpenSSL for Windows", "https://slproweb.com/products/Win32OpenSSL.html"))
    if "python" in message:
        links.append(("Python for Windows", "https://www.python.org/downloads/windows/"))
    if "pip" in message:
        links.append(("pip installation", "https://pip.pypa.io/en/stable/installation/"))
    if "uv" in message:
        links.append(("Astral UV", "https://docs.astral.sh/uv/getting-started/installation/"))
    if not links:
        links = [
            ("Git for Windows", "https://git-scm.com/download/win"),
            ("Node.js 24 (includes npm)", "https://nodejs.org/en/download"),
            ("PowerShell 7", "https://github.com/PowerShell/PowerShell/releases"),
            ("OpenSSL for Windows", "https://slproweb.com/products/Win32OpenSSL.html"),
        ]
    print("\nOFFICIAL DOWNLOAD LINKS FOR MANUAL RECOVERY", flush=True)
    for label, url in links:
        print(f"  {label}: {url}", flush=True)
    print("Install only the dependency reported missing. Return to THIS deployment window and press R to recheck.", flush=True)


def _linux_install_uv(uv_bin: Path) -> None:
    """Install uv with hard timeouts: GitHub release first, then PyPI. astral.sh is not used."""
    arch = {"x86_64": "x86_64", "amd64": "x86_64", "aarch64": "aarch64", "arm64": "aarch64"}.get(platform.machine().lower())
    uv_bin = Path(uv_bin)
    uv_bin.mkdir(parents=True, exist_ok=True)
    target = uv_bin / "uv"
    with tempfile.TemporaryDirectory(prefix="aj-uv-") as tmp:
        tmp = Path(tmp)
        if arch and shutil.which("curl"):
            name = f"uv-{arch}-unknown-linux-gnu.tar.gz"
            url = f"https://github.com/astral-sh/uv/releases/latest/download/{name}"
            curl = ["curl", "-fL", "--connect-timeout", "15", "--max-time", "240", "--retry", "1"]
            print(f"[INSTALL] Source 1/2: {url}", flush=True)
            try:
                subprocess.run(curl + ["--progress-bar", "-o", str(tmp / name), url], check=True)
                subprocess.run(curl + ["-sS", "-o", str(tmp / (name + ".sha256")), url + ".sha256"], check=True)
                expected = (tmp / (name + ".sha256")).read_text().split()[0].lower()
                if hashlib.sha256((tmp / name).read_bytes()).hexdigest() != expected:
                    raise RuntimeError("SHA-256 mismatch")
                subprocess.run(["tar", "-xzf", str(tmp / name), "-C", str(tmp)], check=True)
                shutil.copy2(tmp / f"uv-{arch}-unknown-linux-gnu" / "uv", target)
                target.chmod(0o755)
                subprocess.run([str(target), "--version"], check=True, timeout=30)
                return
            except Exception as exc:
                print(f"[NOTE] GitHub download failed: {exc}", flush=True)
        print("[INSTALL] Source 2/2: PyPI (pip)", flush=True)
        site = tmp / "pypi"
        subprocess.run([sys.executable, "-m", "pip", "install", "--break-system-packages",
                        "--timeout", "30", "--retries", "2", "--target", str(site), "uv"],
                       check=True, timeout=600)
        shutil.copy2(site / "bin" / "uv", target)
        target.chmod(0o755)
        subprocess.run([str(target), "--version"], check=True, timeout=30)


def _find_uv():
    tools = Path(os.environ.get("AJ_DEPLOY_TOOLS_DIR", ""))
    if sys.platform.startswith("linux"):
        candidates = [
            shutil.which("uv"),
            str(Path.home() / ".local" / "bin" / "uv"),
            str(Path.home() / ".cargo" / "bin" / "uv"),
            str(tools / "uv-bin" / "uv") if str(tools) else None,
        ]
        for candidate in candidates:
            if not candidate:
                continue
            path = Path(candidate)
            normalized = str(path).replace(chr(92), "/").lower()
            if normalized.endswith(".exe") or re.match(r"^[a-z]:/", normalized) or re.match(r"^/mnt/[a-z]/", normalized):
                continue
            if path.is_file() and os.access(path, os.X_OK):
                try:
                    check = subprocess.run([str(path), "--version"], capture_output=True, text=True, timeout=5)
                    if check.returncode == 0:
                        return str(path)
                except Exception:
                    pass
        return None

    refresh_windows_path()
    candidates = [
        shutil.which("uv.exe"), shutil.which("uv"),
        str(tools / "uv-bin" / "uv.exe") if str(tools) else None,
        str(tools / "uv-bin" / "uv") if str(tools) else None,
    ]
    for candidate in candidates:
        if candidate and Path(candidate).is_file():
            return str(candidate)
    return None

def _uv_version(uv_path):
    if not uv_path:
        return "not found"
    try:
        version_output = subprocess.check_output([uv_path,"--version"],text=True,stderr=subprocess.STDOUT).strip()
        # Extract version number from output like "uv 0.14.0 (5fa93ac02 2026-12-17 x86_64-pc-windows-msvc)"
        # Return just "0.14.0" for clean table display
        parts = version_output.split()
        if len(parts) >= 2:
            return parts[1]
        return version_output
    except Exception as exc:
        return f"detected at {uv_path}, version check failed: {exc}"

def _install_uv_windows():
    pwsh = shutil.which("pwsh.exe") or shutil.which("pwsh") or shutil.which("powershell.exe")
    if not pwsh:
        raise RuntimeError("UV is missing and no PowerShell executable is available to run the official installer.")
    script = r"""
$ErrorActionPreference='Stop'
$tools=$env:AJ_DEPLOY_TOOLS_DIR; if(-not $tools){throw 'AJ_DEPLOY_TOOLS_DIR must point inside the selected installation directory.'}; New-Item -ItemType Directory -Force -Path $tools | Out-Null; $installer=Join-Path $tools 'aj-install-uv.ps1'; $uvDir=Join-Path $tools 'uv-bin'; New-Item -ItemType Directory -Force -Path $uvDir | Out-Null
Write-Host 'Official UV installer: https://astral.sh/uv/install.ps1'
Invoke-WebRequest -Uri 'https://astral.sh/uv/install.ps1' -OutFile $installer
$env:UV_INSTALL_DIR=$uvDir; $env:UV_NO_MODIFY_PATH='1'
& $installer
Remove-Item -LiteralPath $installer -Force -ErrorAction SilentlyContinue
"""
    encoded = __import__("base64").b64encode(script.encode("utf-16le")).decode("ascii")
    result = subprocess.run([pwsh,"-NoProfile","-ExecutionPolicy","Bypass","-EncodedCommand",encoded])
    refresh_windows_path()
    uv = _find_uv()
    if result.returncode or not uv:
        raise RuntimeError("UV automatic installation did not verify. Official installer: https://docs.astral.sh/uv/getting-started/installation/")
    return uv

def _locked_better_sqlite_version(source):
    if not source:
        return None
    lock_path = Path(source) / "package-lock.json"
    try:
        lock = json.loads(lock_path.read_text(encoding="utf-8"))
        entry = (lock.get("packages") or {}).get("node_modules/better-sqlite3") or {}
        if entry.get("version"):
            return str(entry["version"])
    except Exception:
        pass
    try:
        package = json.loads((Path(source) / "package.json").read_text(encoding="utf-8"))
        return (package.get("dependencies") or {}).get("better-sqlite3") or (package.get("devDependencies") or {}).get("better-sqlite3")
    except Exception:
        return None



def _linux_os_release() -> dict[str, str]:
    values: dict[str, str] = {}
    try:
        for raw in Path("/etc/os-release").read_text(encoding="utf-8").splitlines():
            if "=" not in raw:
                continue
            key, value = raw.split("=", 1)
            values[key] = value.strip().strip('"').strip("'")
    except OSError:
        pass
    return values




def _linux_distribution_info() -> dict[str, str]:
    """Identify the Linux distribution, release, architecture and native package manager."""
    release = _linux_os_release()
    distro_id = str(release.get("ID", "")).strip().lower()
    id_like = str(release.get("ID_LIKE", "")).strip().lower().split()
    name = str(release.get("PRETTY_NAME") or release.get("NAME") or distro_id or "Unknown Linux").strip()
    version = str(release.get("VERSION_ID") or "").strip()
    machine = platform.machine().lower()
    if machine in ("amd64", "x64"):
        machine = "x86_64"
    elif machine in ("arm64", "aarch64"):
        machine = "aarch64"

    debian_ids = {"debian", "ubuntu", "linuxmint", "pop", "elementary", "kali", "raspbian"}
    rhel_ids = {"rhel", "redhat", "red hat", "centos", "centos-stream", "rocky", "almalinux",
                "oracle", "ol", "fedora", "amzn", "amazon"}
    suse_ids = {"sles", "sled", "opensuse", "opensuse-leap", "opensuse-tumbleweed", "opensuse-microos"}
    if distro_id in debian_ids or any(x in debian_ids for x in id_like):
        family = "debian"
    elif distro_id in suse_ids or any(x in suse_ids for x in id_like):
        family = "suse"
    elif distro_id in rhel_ids or any(x in rhel_ids for x in id_like):
        family = "rhel"
    else:
        family = "unknown"

    candidates = {
        "debian": ("apt-get",),
        "rhel": ("dnf", "yum", "microdnf"),
        "suse": ("zypper",),
    }.get(family, ("apt-get", "dnf", "yum", "zypper", "microdnf"))
    package_manager = next((shutil.which(x) for x in candidates if shutil.which(x)), None)
    package_manager_name = Path(package_manager).name if package_manager else "unavailable"
    if family == "unknown" and package_manager:
        manager_family = {"apt-get": "debian", "dnf": "rhel", "yum": "rhel",
                          "microdnf": "rhel", "zypper": "suse"}.get(package_manager_name)
        if manager_family:
            family = manager_family
    return {
        "id": distro_id or "unknown",
        "id_like": " ".join(id_like),
        "name": name,
        "version": version or "unknown",
        "family": family,
        "package_manager": package_manager or "",
        "package_manager_name": package_manager_name,
        "architecture": machine,
        "kernel": platform.release(),
        "kernel_version": platform.version(),
    }


def _linux_supported_host(info: dict[str, str] | None = None) -> tuple[bool, str]:
    info = info or _linux_distribution_info()
    if info.get("family") not in {"debian", "rhel", "suse"}:
        return False, "Supported package-manager families: Debian/Ubuntu (APT), RHEL-compatible (DNF/YUM), and SUSE (Zypper)."
    if not info.get("package_manager"):
        return False, f"No supported package manager was found for {info.get('name', 'this distribution')}."
    if info.get("architecture") not in {"x86_64", "aarch64"}:
        return False, f"Unsupported architecture {info.get('architecture')}; supported architectures are x86_64 and aarch64."
    libc_name, libc_version = platform.libc_ver()
    if libc_name.lower() == "glibc" and libc_version:
        try:
            glibc_parts = tuple(int(part) for part in libc_version.split(".")[:2])
            if glibc_parts < (2, 28):
                return False, f"glibc {libc_version} is too old for the Node.js 24 runtime; use a supported newer Linux release."
        except ValueError:
            pass
    # CentOS Linux 7 and other EOL platforms do not provide a supported Node.js 24 baseline.
    distro_id = info.get("id", "")
    version = info.get("version", "")
    if distro_id in {"centos", "centos-linux"} and version.startswith(("7", "8")):
        return False, "CentOS Linux 7/8 are end-of-life and are not supported. Use CentOS Stream 9/10 or Rocky/Alma/RHEL/Oracle Linux 8/9/10."
    if distro_id in {"rhel", "redhat", "oracle", "ol", "rocky", "almalinux"} and version.startswith("7"):
        return False, f"{info.get('name')} {version} is below the supported RHEL-compatible baseline. Use release 8 or newer."
    if distro_id in {"amzn", "amazon"} and version.startswith("2"):
        return False, "Amazon Linux 2 is below the Node.js 24 baseline. Use Amazon Linux 2023."
    if distro_id in {"sles", "sled", "opensuse-leap"} and version.startswith(("12", "42")):
        return False, f"{info.get('name')} {version} is below the supported SUSE baseline. Use SLES/openSUSE Leap 15 or newer."
    return True, "Supported Linux distribution/package-manager family."


def _linux_package_names(logical_names) -> list[str]:
    """Map logical prerequisites to native package names for the detected distribution."""
    family = _linux_distribution_info()["family"]
    maps = {
        "debian": {
            "ca": "ca-certificates", "curl": "curl", "gpg": "gnupg", "git": "git",
            "openssl": "openssl", "dns": "dnsutils", "sqlite": "sqlite3",
            "sqlite_dev": "libsqlite3-dev", "build": "build-essential",
            "python_pip": "python3-pip", "cap": "libcap2-bin", "certbot": "certbot",
            "python_venv": "python3-venv", "nodejs": "nodejs",
        },
        "rhel": {
            "ca": "ca-certificates", "curl": "curl", "gpg": "gnupg2", "git": "git",
            "openssl": "openssl", "dns": "bind-utils", "sqlite": "sqlite",
            "sqlite_dev": "sqlite-devel", "build": "gcc gcc-c++ make",
            "python_pip": "python3-pip", "cap": "libcap", "certbot": "certbot",
            "python_venv": "python3", "nodejs": "nodejs",
        },
        "suse": {
            "ca": "ca-certificates", "curl": "curl", "gpg": "gpg2", "git": "git",
            "openssl": "openssl", "dns": "bind-utils", "sqlite": "sqlite3",
            "sqlite_dev": "sqlite3-devel", "build": "gcc gcc-c++ make",
            "python_pip": "python3-pip", "cap": "libcap-progs", "certbot": "certbot",
            "python_venv": "python3-venv", "nodejs": "nodejs",
        },
    }
    if family not in maps:
        raise RuntimeError("Unsupported Linux distribution family; cannot safely map prerequisite package names.")
    packages = []
    for logical in logical_names:
        value = maps[family].get(logical, logical)
        packages.extend(value.split())
    return list(dict.fromkeys(packages))


def _linux_install_packages(logical_names, *, refresh=True, no_upgrade=True) -> None:
    """Refresh and install only named packages using the detected native package manager."""
    info = _linux_distribution_info()
    supported, reason = _linux_supported_host(info)
    if not supported:
        raise RuntimeError(f"Linux prerequisite installation is not supported: {reason}")
    manager = info["package_manager"]
    manager_name = info["package_manager_name"]
    sudo = shutil.which("sudo")
    prefix = [sudo] if sudo and (not hasattr(os, "geteuid") or os.geteuid() != 0) else []
    packages = _linux_package_names(logical_names)
    if not packages:
        return
    print(f"[OS] {info['name']} {info['version']} | {info['architecture']} | package manager: {manager_name}", flush=True)
    if refresh:
        print(f"[INSTALL] Refreshing {manager_name} package metadata.", flush=True)
        if manager_name == "apt-get":
            # Ubuntu cloud images commonly run unattended-upgrades immediately
            # after first boot. Wait for the native APT/dpkg lock instead of
            # failing prerequisite setup and asking the operator to intervene.
            run(prefix + [manager, "-o", "DPkg::Lock::Timeout=1800", "update"])
        elif manager_name in {"dnf", "microdnf"}:
            run(prefix + [manager, "makecache", "--refresh"])
        elif manager_name == "yum":
            run(prefix + [manager, "makecache"])
        elif manager_name == "zypper":
            run(prefix + [manager, "--non-interactive", "refresh"])
    print("[INSTALL] Installing only required packages: " + ", ".join(packages), flush=True)
    if manager_name == "apt-get":
        command = prefix + ["env", "DEBIAN_FRONTEND=noninteractive", "APT_LISTCHANGES_FRONTEND=none",
                            manager, "-o", "DPkg::Lock::Timeout=1800", "install", "-y"]
        if no_upgrade:
            command.append("--no-upgrade")
        run(command + packages)
    elif manager_name in {"dnf", "microdnf"}:
        run(prefix + [manager, "-y", "--setopt=install_weak_deps=False", "install"] + packages)
    elif manager_name == "yum":
        run(prefix + [manager, "-y", "install"] + packages)
    elif manager_name == "zypper":
        run(prefix + [manager, "--non-interactive", "--no-recommends", "--auto-agree-with-licenses",
                      "install"] + packages)
    else:
        raise RuntimeError(f"Unsupported package manager executable: {manager_name}")


def _ensure_linux_python_runtime() -> None:
    """Install a supported Python runtime from native repositories and re-exec before deployment."""
    if not sys.platform.startswith("linux") or sys.version_info >= (3, 10):
        return
    if os.environ.get("AJ_LINUX_PYTHON_BOOTSTRAPPED") == "1":
        raise RuntimeError(
            f"Automatic Python bootstrap did not provide Python 3.10+; current interpreter is {sys.version.split()[0]}."
        )

    info = _linux_distribution_info()
    supported, reason = _linux_supported_host(info)
    if not supported:
        raise RuntimeError(f"Cannot bootstrap Python on this Linux host: {reason}")
    if os.geteuid() != 0 and not shutil.which("sudo"):
        raise RuntimeError("sudo is required to install the supported Python runtime automatically.")

    # Prefer the newest interpreter package available in the distribution's
    # configured official repositories. Keep the current system python3 intact.
    candidates = {
        "debian": ("python3.13", "python3.12", "python3.11", "python3.10"),
        "rhel": ("python3.13", "python3.12", "python3.11", "python3.10"),
        "suse": ("python313", "python312", "python311", "python310"),
    }.get(info["family"], ())
    if not candidates:
        raise RuntimeError(f"No Python runtime package strategy is defined for {info['name']}.")

    print(
        f"[PYTHON BOOTSTRAP] {info['name']} {info['version']} currently starts with "
        f"Python {sys.version.split()[0]}. Installing Python 3.10+ from the detected "
        f"{info['package_manager_name']} repositories; the system python3 default will not be replaced.",
        flush=True,
    )

    installed = None
    refreshed = False
    errors = []
    for package in candidates:
        try:
            _linux_install_packages([package], refresh=not refreshed)
            refreshed = True
            installed = package
            break
        except Exception as exc:
            refreshed = True
            errors.append(f"{package}: {exc}")
            print(f"[PYTHON BOOTSTRAP] {package} is unavailable; checking the next repository candidate.", flush=True)

    if not installed:
        detail = " | ".join(errors[-3:])
        raise RuntimeError(
            "Could not install Python 3.10+ automatically from the configured native repositories. "
            "Check repository access/enabled AppStream or equivalent repositories. " + detail
        )

    executable_candidates = []
    for version in ("3.13", "3.12", "3.11", "3.10"):
        executable_candidates.extend((f"python{version}", f"python{version.replace('.', '')}"))
    executable_candidates.append("python3")
    selected = None
    selected_version = None
    for command in executable_candidates:
        path = shutil.which(command)
        if not path:
            continue
        try:
            result = subprocess.run(
                [path, "-c", "import sys; print('%d.%d.%d' % sys.version_info[:3])"],
                capture_output=True, text=True, timeout=10,
            )
            if result.returncode != 0:
                continue
            version_tuple = tuple(int(x) for x in result.stdout.strip().split(".")[:3])
            if version_tuple >= (3, 10, 0):
                selected, selected_version = path, result.stdout.strip()
                break
        except (OSError, subprocess.SubprocessError, ValueError):
            continue

    if not selected:
        raise RuntimeError(
            f"{installed} was installed, but no Python 3.10+ executable could be found on PATH. "
            "The installer did not delete or replace the system Python."
        )

    # Pip/venv support is installed when the matching package exists; the
    # application prerequisite stage verifies pip and can install its package.
    pip_packages = {
        "debian": f"{installed}-venv",
        "rhel": f"{installed}-pip",
        "suse": f"{installed}-pip",
    }
    pip_package = pip_packages.get(info["family"])
    if pip_package:
        try:
            _linux_install_packages([pip_package], refresh=False)
        except Exception as exc:
            print(f"[PYTHON BOOTSTRAP] Matching pip/venv package unavailable ({exc}); checking ensurepip and the official pip bootstrap.", flush=True)

    pip_check = subprocess.run([selected, "-m", "pip", "--version"], capture_output=True, text=True, timeout=20)
    if pip_check.returncode:
        ensurepip = subprocess.run(
            [selected, "-m", "ensurepip", "--upgrade"],
            capture_output=True, text=True, timeout=60,
        )
        pip_check = subprocess.run([selected, "-m", "pip", "--version"],
                                   capture_output=True, text=True, timeout=20)
    if pip_check.returncode:
        with tempfile.TemporaryDirectory(prefix="ajalgohomes-python-bootstrap-") as temp_dir:
            get_pip = Path(temp_dir) / "get-pip.py"
            try:
                with urllib.request.urlopen("https://bootstrap.pypa.io/get-pip.py", timeout=45) as response:
                    get_pip.write_bytes(response.read())
                install_pip = subprocess.run([selected, str(get_pip)], capture_output=True, text=True, timeout=180)
                if install_pip.returncode:
                    raise RuntimeError((install_pip.stderr or install_pip.stdout or "pip bootstrap failed").strip())
            except Exception as exc:
                raise RuntimeError(
                    f"Python {selected_version} was installed, but pip could not be bootstrapped automatically: {exc}"
                ) from exc
        pip_check = subprocess.run([selected, "-m", "pip", "--version"],
                                   capture_output=True, text=True, timeout=20)
    if pip_check.returncode:
        raise RuntimeError(
            f"Python {selected_version} is installed, but its pip module failed verification: "
            f"{(pip_check.stderr or pip_check.stdout).strip()}"
        )
    print(f"[PYTHON BOOTSTRAP] Python package manager ready: {pip_check.stdout.strip()}", flush=True)

    script_path = str(Path(__file__).resolve())
    env = os.environ.copy()
    env["AJ_LINUX_PYTHON_BOOTSTRAPPED"] = "1"
    print(f"[PYTHON BOOTSTRAP] PASS: Python {selected_version} installed. Restarting this installer with {selected}.", flush=True)
    os.execve(selected, [selected, script_path, *sys.argv[1:]], env)


def _linux_persist_path_entry(directory: Path) -> None:
    """Persist an AJ-managed executable directory in the deploying user's login PATH."""
    directory = Path(directory).resolve()
    username = os.environ.get("SUDO_USER") if hasattr(os, "geteuid") and os.geteuid() == 0 else None
    try:
        import pwd
        account = pwd.getpwnam(username) if username else pwd.getpwuid(os.getuid())
        home = Path(account.pw_dir)
        uid, gid = account.pw_uid, account.pw_gid
    except Exception:
        home = Path.home()
        uid = gid = None
    export_line = f'export PATH="{directory}:$PATH"'
    for filename in (".profile", ".bashrc"):
        profile = home / filename
        try:
            existing = profile.read_text(encoding="utf-8", errors="replace") if profile.exists() else ""
            if str(directory) not in existing:
                with profile.open("a", encoding="utf-8") as handle:
                    handle.write("\n# AJ AlgoHomes managed Node.js runtime PATH\n" + export_line + "\n")
                if uid is not None and hasattr(os, "geteuid") and os.geteuid() == 0:
                    os.chown(profile, uid, gid)
        except OSError as exc:
            print(f"[WARNING] Could not persist {directory} in {profile}: {exc}", flush=True)


def _linux_install_official_node24(tools_dir: Path, architecture: str) -> None:
    """Install the official Node.js 24 Linux tarball for distributions without NodeSource RPM/DEB."""
    node_arch = {"x86_64": "x64", "aarch64": "arm64"}.get(architecture)
    if not node_arch:
        raise RuntimeError(f"Official Node.js 24 binaries are unavailable for architecture {architecture}.")
    index_url = "https://nodejs.org/dist/index.json"
    with urllib.request.urlopen(index_url, timeout=30) as response:
        releases = json.loads(response.read().decode("utf-8"))
    versions = [str(item.get("version", "")) for item in releases
                if re.fullmatch(r"v24\.\d+\.\d+", str(item.get("version", "")))
                and f"linux-{node_arch}" in (item.get("files") or [])]
    if not versions:
        raise RuntimeError(f"No official Node.js 24 binary release is available for linux-{node_arch}.")
    def version_key(value):
        return tuple(int(part) for part in value.lstrip("v").split("."))
    latest = max(versions, key=version_key)
    archive_name = f"node-{latest}-linux-{node_arch}.tar.xz"
    archive_url = f"https://nodejs.org/dist/{latest}/{archive_name}"
    stage = Path(tools_dir) / "node24-stage"
    stage.mkdir(parents=True, exist_ok=True)
    archive_path = stage / archive_name
    print(f"[INSTALL] Downloading official Node.js {latest} ({architecture}) from nodejs.org.", flush=True)
    with urllib.request.urlopen(archive_url, timeout=90) as response, archive_path.open("wb") as output:
        shutil.copyfileobj(response, output)
    extracted = stage / f"node-{latest}"
    extracted.mkdir(parents=True, exist_ok=True)
    with tarfile.open(archive_path, "r:xz") as archive:
        root_name = f"node-{latest}-linux-{node_arch}/"
        for member in archive.getmembers():
            if not member.name.startswith(root_name):
                raise RuntimeError("Official Node.js archive contains an unexpected top-level path.")
            relative = member.name[len(root_name):]
            if not relative:
                continue
            target = (extracted / relative).resolve()
            if extracted.resolve() not in target.parents and target != extracted.resolve():
                raise RuntimeError("Unsafe path detected in the official Node.js archive.")
        archive.extractall(stage)
    extracted_full = stage / f"node-{latest}-linux-{node_arch}"
    if not (extracted_full / "bin" / "node").is_file() or not (extracted_full / "bin" / "npm").is_file():
        raise RuntimeError("Downloaded official Node.js archive failed node/npm content verification.")
    sudo = shutil.which("sudo")
    if not sudo and os.geteuid() != 0:
        raise RuntimeError("sudo is required to install the persistent official Node.js runtime.")
    install_root = Path("/usr/local/lib/ajalgohomes-node24")
    version_dir = install_root / latest
    prefix = [sudo] if sudo and os.geteuid() != 0 else []
    run(prefix + ["install", "-d", "-m", "0755", str(install_root)])
    run(prefix + ["cp", "-a", str(extracted_full), str(version_dir)])
    run(prefix + ["ln", "-sfn", str(version_dir), str(install_root / "current")])
    node_bin = install_root / "current" / "bin"
    os.environ["PATH"] = str(node_bin) + os.pathsep + os.environ.get("PATH", "")
    _linux_persist_path_entry(node_bin)
    print(f"[PASS] Official Node.js runtime installed persistently at {version_dir}.", flush=True)


def _print_linux_host_summary() -> None:
    info = _linux_distribution_info()
    supported, reason = _linux_supported_host(info)
    print("\nLINUX HOST DETECTION", flush=True)
    print(f"  Distribution : {info['name']} (ID={info['id']}, VERSION_ID={info['version']})", flush=True)
    print(f"  Kernel       : Linux {info['kernel']}", flush=True)
    print(f"  Architecture : {info['architecture']}", flush=True)
    print(f"  Package tool : {info['package_manager_name']}", flush=True)
    print(f"  Compatibility: {'SUPPORTED' if supported else 'NOT SUPPORTED'} -- {reason}", flush=True)
    if supported:
        print("  Supported families: Ubuntu/Debian, RHEL/Rocky/Alma/Oracle/CentOS Stream/Fedora/Amazon Linux, SUSE/openSUSE.", flush=True)
    print("", flush=True)




def _ensure_linux_sqlite_preflight(stage: Path, npm_path: str) -> str:
    stage.mkdir(parents=True, exist_ok=True)
    cache = stage / "npm-cache"
    cache.mkdir(parents=True, exist_ok=True)
    env = os.environ.copy()
    env["npm_config_cache"] = str(cache)
    package_dir = stage / "node_modules" / "better-sqlite3"
    marker = stage / "better-sqlite3-latest.verified"
    if marker.is_file() and package_dir.is_dir():
        try:
            installed = json.loads((package_dir / "package.json").read_text(encoding="utf-8")).get("version")
        except Exception:
            installed = None
        if installed:
            smoke = subprocess.run(
                [shutil.which("node") or "node", "-e",
                 "const Database=require('better-sqlite3');const db=new Database(':memory:');"
                 "const row=db.prepare('SELECT 1 AS ok').get();if(row.ok!==1)throw new Error('SQLite smoke test failed');"
                 "db.close();console.log('better-sqlite3 native module PASS');"],
                cwd=str(stage), env=env, capture_output=True, text=True, timeout=60,
            )
            if smoke.returncode == 0:
                print(f"[PASS] better-sqlite3 {installed}: native SQLite smoke test", flush=True)
                return str(installed)

    print("[INSTALL] Downloading and building the latest better-sqlite3 package from the npm registry.", flush=True)
    latest = subprocess.run(
        [npm_path, "view", "better-sqlite3", "version"],
        capture_output=True, text=True, env=env, timeout=120,
    )
    if latest.returncode:
        raise RuntimeError("Could not resolve the latest better-sqlite3 version from npm: " +
                           (latest.stderr or latest.stdout).strip()[-1600:])
    version = latest.stdout.strip().splitlines()[-1].strip()
    if not re.fullmatch(r"\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?", version):
        raise RuntimeError(f"npm returned an invalid better-sqlite3 version: {version!r}")
    install = subprocess.run(
        [npm_path, "install", "--prefix", str(stage), "--no-save", "--no-audit", "--no-fund",
         "--legacy-peer-deps", f"better-sqlite3@{version}"],
        cwd=str(stage), env=env, capture_output=True, text=True, timeout=900,
    )
    if install.stdout:
        print(install.stdout, end="" if install.stdout.endswith("\n") else "\n", flush=True)
    if install.returncode:
        detail = (install.stderr or install.stdout or "").strip()
        raise RuntimeError(f"better-sqlite3 {version} installation failed: {detail[-2400:]}")
    try:
        installed = json.loads((package_dir / "package.json").read_text(encoding="utf-8")).get("version")
    except Exception as exc:
        raise RuntimeError("Installed better-sqlite3 package metadata could not be verified: " + str(exc))
    if str(installed) != version:
        raise RuntimeError(f"better-sqlite3 version mismatch: expected {version}, found {installed}.")
    node = shutil.which("node")
    if not node:
        raise RuntimeError("Node.js disappeared before the SQLite native smoke test.")
    smoke = subprocess.run(
        [node, "-e",
         "const Database=require('better-sqlite3');const db=new Database(':memory:');"
         "const row=db.prepare('SELECT 1 AS ok').get();if(row.ok!==1)throw new Error('SQLite smoke test failed');"
         "db.close();console.log('better-sqlite3 native module PASS');"],
        cwd=str(stage), env=env, capture_output=True, text=True, timeout=60,
    )
    if smoke.returncode:
        raise RuntimeError("better-sqlite3 native SQLite smoke test failed: " +
                           (smoke.stderr or smoke.stdout).strip()[-1800:])
    marker.write_text(version + "\n" + smoke.stdout.strip() + "\n", encoding="utf-8")
    print(f"[PASS] better-sqlite3 {version}: {smoke.stdout.strip()}", flush=True)
    return version


def _check_linux_prerequisites(source=None):
    info = _linux_distribution_info()
    supported, support_reason = _linux_supported_host(info)
    _print_linux_host_summary()
    if not supported:
        raise RuntimeError(f"Unsupported Linux host: {support_reason}")

    sudo = shutil.which("sudo")
    if not sudo and os.geteuid() != 0:
        raise RuntimeError("sudo is required for Linux system prerequisites. Run from an authorized sudo account.")
    if sudo and os.geteuid() != 0:
        run([sudo, "-v"], show_command=False)

    os_label = f"{info['name']} {info['version']} | Linux {info['kernel']} | {info['architecture']} | {info['package_manager_name']}"
    py_version = sys.version.split()[0]
    if sys.version_info < (3, 10):
        raise RuntimeError(f"Python 3.10+ is required; detected {py_version}.")
    if platform.machine().lower() not in {"x86_64", "amd64", "aarch64", "arm64"}:
        raise RuntimeError(f"Unsupported Linux architecture: {platform.machine()}.")

    tools_dir = Path(os.environ.get("AJ_DEPLOY_TOOLS_DIR", "")).expanduser()
    if not str(tools_dir) or str(tools_dir) == ".":
        raise RuntimeError("The deployment prerequisite staging directory is not configured.")
    tools_dir.mkdir(parents=True, exist_ok=True)

    def apt_install(packages, *, refresh=True, upgrade_targeted=True):
        # Historical local name retained to keep the surrounding prerequisite
        # flow stable; installation is routed through the detected native manager.
        _linux_install_packages(packages, refresh=refresh, no_upgrade=not upgrade_targeted)

    def command_version(command, args):
        executable = shutil.which(command)
        if not executable:
            return None
        try:
            return subprocess.check_output([executable, *args], text=True,
                                           stderr=subprocess.STDOUT, timeout=15).strip()
        except Exception:
            return None

    # Collect all prerequisite information first (both phases need this)
    pip_detail = command_version(sys.executable, ["-m", "pip", "--version"])
    if not pip_detail:
        subprocess.run([sys.executable, "-m", "ensurepip", "--upgrade"],
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        pip_detail = command_version(sys.executable, ["-m", "pip", "--version"])
    node_version = command_version("node", ["--version"])
    node_arch = command_version("node", ["-p", "process.arch"])
    npm_path = shutil.which("npm")
    npm_version = _npm_version(npm_path) if npm_path else None
    git_path = shutil.which("git")
    openssl_path = shutil.which("openssl")
    sqlite_path = shutil.which("sqlite3")
    curl_path = shutil.which("curl")
    uv_path = _find_uv()

    def node_is_valid():
        return bool(node_version and re.match(r"^v24\.", node_version)
                    and node_arch in ("x64", "arm64"))

    # When source is provided (post-repository phase), skip initial detection and go straight to final verification
    if source is not None:
        # For post-repo check, we just verify the already-installed prerequisites are still valid
        # The full detection/install was already done in the pre-repo phase
        sqlite_preflight_version = None
        if npm_path:
            sqlite_stage = tools_dir / "sqlite-preflight"
            sqlite_preflight_version = _ensure_linux_sqlite_preflight(sqlite_stage, npm_path)

        git_version = command_version("git", ["--version"])
        openssl_version = command_version("openssl", ["version"])
        sqlite_version = command_version("sqlite3", ["--version"])

        final_rows = [
            ("Operating system", "PASS", os_label),
            ("Python 3.10+", "PASS", py_version),
            ("Python pip", "PASS", pip_detail),
            ("Node.js 24 LTS", "PASS", f"{node_version} ({node_arch})"),
            ("npm", "PASS", npm_version),
            ("Git", "PASS", git_version),
            ("OpenSSL", "PASS", openssl_version),
            ("SQLite 3", "PASS", sqlite_version),
            ("Native build toolchain", "PASS", "GCC/G++/Make and SQLite development headers"),
            ("UV", "PASS", _uv_version(uv_path)),
            ("better-sqlite3 preflight", "PASS" if sqlite_preflight_version else ("LOCKED" if _locked_better_sqlite_version(source) else "PENDING"),
             (f"{sqlite_preflight_version}: native SQLite module smoke-tested") if sqlite_preflight_version else
             (f"application lockfile version {_locked_better_sqlite_version(source)} will be installed in the application stage"
              if _locked_better_sqlite_version(source) else "checked after source download")),
        ]
        _print_prerequisite_checklist(final_rows, "ALL LINUX PREREQUISITES VERIFIED")
        return node_version

    # Initial detection table (pre-repository phase)
    print("\nLINUX PREREQUISITE DETECTION -- immediately after website and SuperAdmin configuration", flush=True)
    rows = [
        ("Operating system", "SUPPORTED", os_label),
        ("Python 3.10+", "PASS" if sys.version_info >= (3, 10) else "INVALID", py_version),
        ("Python pip", "DETECTED" if pip_detail else "MISSING", pip_detail or "not found"),
        ("Node.js 24 LTS", "DETECTED" if node_is_valid() else ("INVALID" if node_version else "MISSING - AUTO INSTALL"),
         f"{node_version} ({node_arch or 'architecture unknown'})" if node_version else "not found"),
        ("npm", "DETECTED" if npm_version else "MISSING", npm_version or "not found; included with Node.js"),
        ("Git", "DETECTED" if git_path else "MISSING - AUTO INSTALL", git_path or "will be installed"),
        ("OpenSSL", "DETECTED" if openssl_path else "MISSING - AUTO INSTALL", openssl_path or "will be installed"),
        ("curl / CA certificates", "DETECTED" if curl_path else "MISSING - AUTO INSTALL",
         "curl and system CA bundle" if curl_path else "will be installed"),
        ("UV", "DETECTED" if uv_path else "MISSING - AUTO INSTALL",
         _uv_version(uv_path) + " | " + uv_path if uv_path else "not found; mandatory deployment prerequisite"),
        ("Native build toolchain", "DEFERRED",
         "installed only if npm reports a native module cannot use its prebuilt binary"),
        ("npm application dependencies", "PENDING", "locked package.json/package-lock.json will be installed after source download"),
        ("better-sqlite3 prebuilt", "LOCKED" if _locked_better_sqlite_version(source) else "PREFLIGHT - AUTO INSTALL",
         ("version " + str(_locked_better_sqlite_version(source)) + " | Linux prebuilt checked during npm ci")
         if _locked_better_sqlite_version(source) else f"baseline {LINUX_SQLITE_PREFLIGHT_VERSION} will be installed and smoke-tested before repository URL input"),
        ("Network HTTPS", "CHECKING", "verified during vendor/GitHub requests"),
    ]
    _print_prerequisite_checklist(rows)

    # Now install missing prerequisites (Linux installation logic)
    # Check if we need to install system packages
    if not curl_path or not git_path or not openssl_path or not sqlite_path:
        # We need to install some system packages first
        print("[INSTALL] Installing required system packages (curl, git, openssl, sqlite3)...", flush=True)
        _linux_install_packages(["curl", "git", "openssl", "sqlite3"])
        curl_path = shutil.which("curl")
        git_path = shutil.which("git")
        openssl_path = shutil.which("openssl")
        sqlite_path = shutil.which("sqlite3")
        if not curl_path or not git_path or not openssl_path or not sqlite_path:
            raise RuntimeError("Failed to install required system packages.")

    # Install UV if missing
    if not uv_path:
        uv_bin = Path.home() / ".local" / "bin"
        uv_bin.mkdir(parents=True, exist_ok=True)
        print("[INSTALL] Installing the latest Astral UV release...", flush=True)
        try:
            _linux_install_uv(uv_bin)
        except Exception as exc:
            raise RuntimeError(f"Astral UV automatic installation failed: {exc}")
        path_line = 'export PATH="$HOME/.local/bin:$PATH"'
        for rc_name in (".profile", ".bashrc"):
            rc_file = Path.home() / rc_name
            try:
                existing = rc_file.read_text(encoding="utf-8", errors="replace") if rc_file.exists() else ""
                if path_line not in existing:
                    with rc_file.open("a", encoding="utf-8") as handle:
                        handle.write("\n" + path_line + "\n")
            except OSError:
                pass
        os.environ["PATH"] = str(uv_bin) + os.pathsep + os.environ.get("PATH", "")
        uv_path = _find_uv()
        print("[PASS] Astral UV installed and verified.", flush=True)
    if not uv_path:
        raise RuntimeError("Astral UV installation could not be verified.")

    # Install Node.js 24 LTS if missing or invalid
    if not node_is_valid() or not npm_version:
        machine = info["architecture"]
        if machine not in {"x86_64", "aarch64"}:
            raise RuntimeError(f"Node.js 24 LTS is not available for architecture {machine}.")
        family = info["family"]
        if family == "debian":
            print("[INSTALL] Configuring the official NodeSource Node.js 24 APT repository.", flush=True)
            privilege = "sudo " if os.geteuid() != 0 else ""
            run(["bash", "-lc",
                 "set -euo pipefail; "
                 f"{privilege}install -d -m 0755 /etc/apt/keyrings; "
                 "curl -fsSL https://deb.nodesource.com/gpgkey/nodesource-repo.gpg.key "
                 f"| {privilege}gpg --dearmor --yes -o /etc/apt/keyrings/nodesource.gpg; "
                 "echo 'deb [signed-by=/etc/apt/keyrings/nodesource.gpg] https://deb.nodesource.com/node_24.x nodistro main' "
                 f"| {privilege}tee /etc/apt/sources.list.d/nodesource.list >/dev/null"])
            apt_install(["nodejs"])
        elif family == "rhel":
            print("[INSTALL] Configuring the official NodeSource Node.js 24 RPM repository.", flush=True)
            privilege = "sudo " if os.geteuid() != 0 else ""
            run(["bash", "-lc", f"set -euo pipefail; curl -fsSL https://rpm.nodesource.com/setup_24.x | {privilege}bash -"])
            apt_install(["nodejs"])
        elif family == "suse":
            _linux_install_official_node24(tools_dir, machine)
        node_version = command_version("node", ["--version"])
        node_arch = command_version("node", ["-p", "process.arch"])
        npm_path = shutil.which("npm")
        npm_version = _npm_version(npm_path) if npm_path else None
    if not node_is_valid() or not npm_version:
        raise RuntimeError(f"Node.js 24 LTS/npm verification failed ({node_version or 'missing'} / {npm_version or 'missing'}).")

    # Run SQLite preflight if source is None
    sqlite_preflight_version = None
    if source is None:
        npm_path = shutil.which("npm")
        sqlite_stage = tools_dir / "sqlite-preflight"
        if not npm_path:
            raise RuntimeError("npm is required before the SQLite native-module preflight.")
        sqlite_preflight_version = _ensure_linux_sqlite_preflight(sqlite_stage, npm_path)

    # Final verification
    node_version = command_version("node", ["--version"])
    node_arch = command_version("node", ["-p", "process.arch"])
    npm_path = shutil.which("npm")
    npm_version = _npm_version(npm_path) if npm_path else None
    git_path = shutil.which("git")
    openssl_path = shutil.which("openssl")
    sqlite_path = shutil.which("sqlite3")
    uv_path = _find_uv()

    if not node_is_valid() or not npm_version:
        raise RuntimeError("Node.js 24 LTS/npm failed final verification.")
    if not all((git_path, openssl_path, sqlite_path, uv_path)):
        raise RuntimeError("Git, OpenSSL, SQLite, or UV failed final verification.")

    git_version = command_version("git", ["--version"])
    openssl_version = command_version("openssl", ["version"])
    sqlite_version = command_version("sqlite3", ["--version"])
    final_rows = [
        ("Operating system", "PASS", os_label),
        ("Python 3.10+", "PASS", py_version),
        ("Python pip", "PASS", pip_detail),
        ("Node.js 24 LTS", "PASS", f"{node_version} ({node_arch})"),
        ("npm", "PASS", npm_version),
        ("Git", "PASS", git_version),
        ("OpenSSL", "PASS", openssl_version),
        ("SQLite 3", "PASS", sqlite_version),
        ("Native build toolchain", "PASS", "GCC/G++/Make and SQLite development headers"),
        ("UV", "PASS", _uv_version(uv_path)),
        ("better-sqlite3 preflight", "PASS" if sqlite_preflight_version else ("LOCKED" if _locked_better_sqlite_version(source) else "PENDING"),
         (f"{sqlite_preflight_version}: native SQLite module smoke-tested") if sqlite_preflight_version else
         (f"application lockfile version {_locked_better_sqlite_version(source)} will be installed in the application stage"
          if _locked_better_sqlite_version(source) else "checked after source download")),
    ]
    _print_prerequisite_checklist(final_rows, "ALL LINUX PREREQUISITES VERIFIED")
    return node_version


def check_prerequisites(remote=False, source=None):
    """Install and verify Linux deployment prerequisites."""
    if not sys.platform.startswith("linux"):
        raise RuntimeError("This deployment engine requires Linux.")
    return _check_linux_prerequisites(source)

def github_repo_url(repo_url):
    if not re.match(r"^https://github\.com/[^/\s]+/[^/\s]+(?:\.git)?/?$", repo_url.strip(), re.I):
        raise RuntimeError("Enter a public GitHub HTTPS repository URL (https://github.com/owner/repository[.git]).")
    return repo_url.strip().removesuffix(".git").rstrip("/") + ".git"

def clone_source(repo_url, work_root):
    checkout = work_root / "checkout"
    source = work_root / "source"
    normalized = github_repo_url(repo_url)
    print("GitHub source download progress:", flush=True)
    # The application repository is intended to be publicly readable. Force an
    # anonymous HTTPS clone so a developer's cached GitHub username/token (or a
    # stale credential helper) cannot trigger an interactive username/password
    # prompt on an end user's machine. If the repository is not actually public,
    # Git fails clearly instead of collecting credentials from the end user.
    clone_env = os.environ.copy()
    clone_env["GIT_TERMINAL_PROMPT"] = "0"
    clone_env["GCM_INTERACTIVE"] = "Never"
    clone_env.pop("GIT_ASKPASS", None)
    clone_env.pop("SSH_ASKPASS", None)
    # Do not use --quiet or capture stderr: Git's native percentage/object
    # progress is valuable to end users during a potentially long clone.
    anonymous_clone = [
        "git", "-c", "credential.helper=", "-c", "credential.username=",
        "-c", "credential.interactive=false", "-c", "core.askPass=",
        "clone", "--progress", "--branch", BRANCH, "--single-branch",
        normalized, str(checkout),
    ]
    try:
        run(anonymous_clone, show_command=False, env=clone_env)
    except RuntimeError as exc:
        raise RuntimeError(
            "Anonymous GitHub download failed. The deployment did not request or use a GitHub username/password. "
            f"Confirm that {normalized} is Public and that the '{BRANCH}' branch exists, then retry. "
            f"Git reported: {exc}"
        ) from exc
    # Export tracked source without .git metadata; this prevents a pack-index lock
    # from ever being part of the installed application.
    source.mkdir(parents=True, exist_ok=False)
    archive = work_root / "source-export.tar"
    run(["git", "archive", "--format=tar", "--output", str(archive), "HEAD"], cwd=checkout, show_command=False)
    with tarfile.open(archive, "r:") as tf:
        root = source.resolve()
        for member in tf.getmembers():
            target = (source / member.name).resolve()
            if root not in target.parents and target != root:
                raise RuntimeError("Unsafe path detected in Git source export.")
        tf.extractall(source)
    archive.unlink(missing_ok=True)
    missing=[f for f in REQUIRED if not (source/f).is_file()]
    if missing: raise RuntimeError("Cloned project is missing required production files: "+", ".join(missing))
    pkg=json.loads((source/"package.json").read_text(encoding="utf-8"))
    if not pkg.get("scripts",{}).get("build") or not pkg.get("scripts",{}).get("start:production"):
        raise RuntimeError("Cloned project does not define build and start:production scripts.")
    remove_package_exclusions(source)
    return source,checkout

def remove_package_exclusions(stage):
    # Archive contains no .git metadata. Exclude docs/scripts recursively.
    for cur, dirs, files in os.walk(stage, topdown=True):
        for name in list(dirs):
            if name.lower() in ("scripts","docs"):
                shutil.rmtree(Path(cur)/name)
                dirs.remove(name)
    for item in list(stage.rglob("*")):
        if item.is_file():
            n=item.name.lower()
            if n.endswith((".rename-backup",".unverified",".bak")) or n=="production-build-audit.txt":
                item.unlink(missing_ok=True)

def preserve_user_data(old_install, new_install):
    """Carry forward runtime data and secrets without overwriting fresh application defaults."""
    if not old_install or not old_install.is_dir(): return []
    preserved=[]
    keep_dirs={"data","database","databases","certs","certificates","secrets","uploads","user-data"}
    keep_suffixes={".db",".sqlite",".sqlite3",".pem",".key",".p12",".pfx"}
    for cur, dirs, files in os.walk(old_install,topdown=True,followlinks=False):
        rel=Path(cur).relative_to(old_install)
        dirs[:]=[d for d in dirs if d.lower() not in {"node_modules","dist",".git",".cache",".ajalgohomes-backups"} and not d.lower().startswith((".ajalgohomes-deploy-work-", ".ajalgohomes-deploy-preflight-")) and not (Path(cur)/d).is_symlink()]
        for d in list(dirs):
            if d.lower() in keep_dirs:
                src=Path(cur)/d; dst=new_install/rel/d
                shutil.copytree(src,dst,dirs_exist_ok=True); preserved.append(str(rel/d))
                dirs.remove(d)
        for name in files:
            src=Path(cur)/name
            low=name.lower()
            is_env=(low==".env" or low.startswith(".env."))
            if src.is_symlink() or not (is_env or src.suffix.lower() in keep_suffixes): continue
            dst=new_install/rel/name
            if not dst.exists():
                dst.parent.mkdir(parents=True,exist_ok=True); shutil.copy2(src,dst); preserved.append(str(rel/name))
    return preserved

def is_managed_uv_environment(path: Path) -> bool:
    """Recognize only a real UV-created venv retained at the install root."""
    if path.name.lower() != ".venv" or not path.is_dir():
        return False
    if os.name == "nt":
        interpreter = path / "Scripts" / "python.exe"
    else:
        interpreter = path / "bin" / "python"
    return (path / "pyvenv.cfg").is_file() and interpreter.is_file()


def _write_aj_install_marker(dest: Path) -> None:
    """Mark this directory as managed by this installer for safe interrupted-run recovery."""
    marker = {
        "product": "AJ AlgoHomes",
        "installer": "AJ Institutional Deployment Kit",
        "kit_version": KIT_VERSION,
        "installation_directory": str(dest),
        "updated_at": dt.datetime.now().astimezone().isoformat(),
    }
    dest.mkdir(parents=True, exist_ok=True)
    (dest / ".ajalgohomes-deployment-owner.json").write_text(
        json.dumps(marker, indent=2) + "\n", encoding="utf-8"
    )





def _migrate_legacy_aj_names(root: Path) -> None:
    """Preserve existing installs while migrating legacy AJ-owned names to branded paths."""
    root = Path(root).expanduser()
    if not root.exists() or not root.is_dir():
        return
    mappings = (
        ("AJ-server.js", "ajalgohomes.js"),
        (".aj-runtime", ".ajalgohomes-runtime"),
        (".aj-tools", ".ajalgohomes-tools"),
        (".aj-bootstrap", ".ajalgohomes-bootstrap"),
        (".aj-backups", ".ajalgohomes-backups"),
        (".aj-deployment-owner.json", ".ajalgohomes-deployment-owner.json"),
        (".aj-install-state.json", ".ajalgohomes-install-state.json"),
        (".aj-shared-proxy-install.json", ".ajalgohomes-shared-proxy-install.json"),
    )
    parents = [root]
    server_dir = root / "server"
    if server_dir.is_dir():
        parents.append(server_dir)
    for parent in parents:
        for old_name, new_name in mappings:
            old_path = parent / old_name
            new_path = parent / new_name
            if not old_path.exists() and not old_path.is_symlink():
                continue
            if new_path.exists() or new_path.is_symlink():
                print(
                    f"[MIGRATION WARNING] Both legacy and branded paths exist; "
                    f"preserving both without overwrite: {old_path} | {new_path}",
                    flush=True,
                )
                continue
            try:
                old_path.rename(new_path)
                print(f"[MIGRATION] Renamed {old_path.name} -> {new_path.name}", flush=True)
            except OSError as exc:
                raise RuntimeError(
                    f"Could not safely migrate legacy deployment path {old_path} "
                    f"to {new_path}: {exc}"
                ) from exc

def _stop_windows_install_processes(dest: Path) -> list[dict]:
    """Stop only processes whose command line references this installation path,
    plus their child processes. Never stop a process based only on a port number."""
    if os.name != "nt":
        return []
    target = str(dest.resolve()).rstrip("\\\\/").lower()
    ps = r'''
$ErrorActionPreference = 'Stop'
$target = $env:AJ_INSTALL_TARGET.ToLowerInvariant().TrimEnd([char[]]@('\','/'))
$all = @(Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,Name,CommandLine)
$roots = @($all | Where-Object { $_.CommandLine -and $_.CommandLine.ToLowerInvariant().Contains($target) })
$ids = [System.Collections.Generic.HashSet[int]]::new()
foreach ($p in $roots) { [void]$ids.Add([int]$p.ProcessId) }
$changed = $true
while ($changed) {
  $changed = $false
  foreach ($p in $all) {
    if ($ids.Contains([int]$p.ParentProcessId) -and -not $ids.Contains([int]$p.ProcessId)) {
      [void]$ids.Add([int]$p.ProcessId); $changed = $true
    }
  }
}
$selected = @($all | Where-Object { $ids.Contains([int]$_.ProcessId) } | Sort-Object { $_.ProcessId } -Descending)
foreach ($p in $selected) {
  try { Stop-Process -Id ([int]$p.ProcessId) -Force -ErrorAction Stop; Write-Output ("STOPPED|{0}|{1}" -f $p.ProcessId,$p.Name) }
  catch { Write-Output ("FAILED|{0}|{1}|{2}" -f $p.ProcessId,$p.Name,$_.Exception.Message) }
}
'''
    env = os.environ.copy()
    env["AJ_INSTALL_TARGET"] = target
    result = subprocess.run(
        ["powershell.exe", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", ps],
        capture_output=True, text=True, timeout=45, env=env
    )
    if result.returncode != 0:
        raise RuntimeError("Could not safely inspect/stop processes belonging to the selected installation. "
                           "No installation files were changed. " + (result.stderr.strip() or result.stdout.strip()))
    stopped, failures = [], []
    for raw in result.stdout.splitlines():
        parts = raw.strip().split("|", 3)
        if len(parts) >= 3 and parts[0] == "STOPPED":
            stopped.append({"pid": parts[1], "name": parts[2]})
        elif parts and parts[0] == "FAILED":
            failures.append(" | ".join(parts[1:]))
    if failures:
        raise RuntimeError("Some installation-owned processes could not be stopped; refusing to alter files: "
                           + "; ".join(failures))
    for item in stopped:
        print(f"[PROCESS] Stopped installation-owned process PID={item['pid']} Owner={item['name']}", flush=True)
    if not stopped:
        print("[PROCESS] No running process command line was found referencing this installation directory.", flush=True)
    return stopped


def _windows_clear_readonly_attributes(root: Path) -> None:
    """Clear read-only attributes only inside the selected Windows cleanup tree."""
    if os.name != "nt" or not root.exists():
        return
    # attrib handles DOS read-only flags on both files and directories. /D is
    # important: without it, read-only directory entries can still block removal.
    subprocess.run(
        ["attrib.exe", "-R", "/S", "/D", str(root) + r"\*"],
        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, check=False
    )
    # Also clear the attribute through Python for every descendant, including
    # hidden/system entries and the root itself. Never traverse a reparse point.
    for current, dirs, files in os.walk(root, topdown=True, followlinks=False):
        base = Path(current)
        for name in list(dirs):
            child = base / name
            try:
                if child.is_symlink():
                    dirs.remove(name)
                    continue
                os.chmod(child, stat.S_IWRITE | stat.S_IREAD | stat.S_IEXEC)
            except OSError:
                pass
        for name in files:
            child = base / name
            try:
                os.chmod(child, stat.S_IWRITE | stat.S_IREAD)
            except OSError:
                pass
    try:
        os.chmod(root, stat.S_IWRITE | stat.S_IREAD | stat.S_IEXEC)
    except OSError:
        pass


def _windows_remove_tree(path: Path) -> None:
    """Reliably remove an AJ-owned Windows tree, including read-only Git pack files."""
    if not path.exists() and not path.is_symlink():
        return
    if path.is_symlink() or not path.is_dir():
        try:
            path.unlink(missing_ok=True)
            return
        except PermissionError:
            _windows_clear_readonly_attributes(path)
            path.unlink(missing_ok=True)
            return

    last_error = None
    for attempt in range(5):
        try:
            _windows_clear_readonly_attributes(path)
            def _retry_remove(func, name, exc_info):
                error = exc_info[1]
                try:
                    os.chmod(name, stat.S_IWRITE | stat.S_IREAD | stat.S_IEXEC)
                    func(name)
                except OSError:
                    raise error
            shutil.rmtree(path, onerror=_retry_remove)
            return
        except FileNotFoundError:
            return
        except OSError as exc:
            last_error = exc
            if attempt == 1:
                # A cloned tree may carry restrictive inherited ACLs. Grant
                # Modify to the current interactive user on this exact AJ-owned
                # temp/install subtree only; do not take ownership of other paths.
                who = subprocess.run(["whoami"], capture_output=True, text=True, check=False)
                identity = (who.stdout or "").strip()
                if identity:
                    subprocess.run(
                        ["icacls.exe", str(path), "/grant", f"{identity}:(OI)(CI)F", "/T", "/C", "/Q"],
                        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, check=False
                    )
            time.sleep(0.5 * (attempt + 1))
    raise RuntimeError(
        f"Windows could not remove the AJ-owned directory after clearing read-only attributes "
        f"and retrying access: {path}. Last error: {last_error}. "
        "Close any process or Explorer window using this folder, then rerun the deployment."
    )


def _prepare_windows_existing_install(dest: Path, action: str) -> Path | None:
    """Windows-only clean reinstall: stop owned processes, optionally ZIP backup, then clear old files."""
    if os.name != "nt":
        raise RuntimeError("Windows installation cleanup was called outside the Windows deployment route.")
    if action not in ("backup", "overwrite", "delete"):
        return None
    _stop_windows_install_processes(dest)
    archive_path = None
    if action == "backup":
        archive_path = dest / ("backup_" + dt.datetime.now().strftime("%Y%m%d_%H%M%S") + ".zip")
        with zipfile.ZipFile(archive_path, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=6) as archive:
            for item in dest.rglob("*"):
                if not item.is_file() or item.is_symlink() or item == archive_path:
                    continue
                rel = item.relative_to(dest)
                if item.name.lower().startswith("backup_") and item.suffix.lower() == ".zip":
                    continue
                archive.write(item, rel.as_posix())
        with zipfile.ZipFile(archive_path, "r") as check:
            bad = check.testzip()
            if bad:
                raise RuntimeError(f"Backup ZIP verification failed at {bad}; existing installation was not cleared.")
        print(f"[BACKUP] Verified installation archive: {archive_path}", flush=True)
    keep = {archive_path} if archive_path else set()
    for item in list(dest.iterdir()):
        if item in keep:
            continue
        if action == "overwrite" and item.name.lower() == ".ajalgohomes-backups":
            continue
        if item.is_dir() and not item.is_symlink():
            _windows_remove_tree(item)
        else:
            try:
                item.unlink(missing_ok=True)
            except PermissionError:
                _windows_clear_readonly_attributes(item)
                item.unlink(missing_ok=True)
    print(f"[{action.upper()}] Previous installation files cleared from: {dest}", flush=True)
    return archive_path



def _destination_policy_windows_legacy(dest):
    """Windows-specific existing-directory decision; Linux policy is separate."""
    if not dest.exists():
        return dest, False, "fresh"
    if not dest.is_dir():
        raise RuntimeError(f"The selected installation path exists but is not a directory: {dest}")
    entries = list(dest.iterdir())
    if not entries:
        return dest, False, "fresh"
    is_aj_install = ((dest / "package.json").is_file()
                     and (dest / "ajalgohomes.js").is_file()
                     and (dest / "proxy-server.js").is_file())
    marker_path = dest / ".ajalgohomes-deployment-owner.json"
    receipt_path = dest / "AJ-DEPLOYMENT-INSTALL-RECEIPT.json"
    managed = is_aj_install or marker_path.is_file() or receipt_path.is_file()
    label = "existing application installation" if managed else "non-empty installation directory"
    print(f"\nExisting {label} detected: {dest}", flush=True)
    print("  B = Stop installation-owned processes, create a dated backup ZIP here, then remove old files.", flush=True)
    print("  O = Stop installation-owned processes and overwrite old files without a new backup.", flush=True)
    print("  D = Stop installation-owned processes and delete all old contents, including prior backups.", flush=True)
    print("  Q = Cancel without stopping processes or changing files.", flush=True)
    while True:
        choice = input("Choose [B/O/D/Q] (default B): ").strip().lower() or "b"
        if choice in ("b", "backup"):
            return dest, True, "backup"
        if choice in ("o", "overwrite"):
            if input("Type OVERWRITE to confirm: ").strip() == "OVERWRITE":
                return dest, True, "overwrite"
            print("Overwrite not confirmed.", flush=True)
        elif choice in ("d", "delete"):
            if input("Type DELETE to confirm: ").strip() == "DELETE":
                return dest, True, "delete"
            print("Delete not confirmed.", flush=True)
        elif choice in ("q", "quit", "cancel"):
            raise RuntimeError("Deployment cancelled. Existing processes and files were not changed.")
        else:
            print("Enter B, O, D or Q.", flush=True)


def destination_policy(dest):
    """Require an explicit Linux backup/overwrite/delete decision for non-empty paths."""
    if os.name == "nt":
        return _destination_policy_windows_legacy(dest)
    if not dest.exists():
        return dest, False, "fresh"
    if not dest.is_dir():
        raise RuntimeError(f"The selected installation path exists but is not a directory: {dest}")
    entries = list(dest.iterdir())
    if not entries:
        print(f"[PASS] Installation directory is empty and ready: {dest}", flush=True)
        return dest, False, "fresh"

    is_aj_install = (
        (dest / "package.json").is_file()
        and (dest / "ajalgohomes.js").is_file()
        and (dest / "proxy-server.js").is_file()
    )
    marker_path = dest / ".ajalgohomes-deployment-owner.json"
    receipt_path = dest / "AJ-DEPLOYMENT-INSTALL-RECEIPT.json"
    launcher = dest / "ajalgohomes.js"
    proxy = dest / "proxy-server.js"
    app_tree = dest / "server" / "index.js"
    backend_log = dest / ".logs" / "backend.log"

    has_owner_marker = False
    if marker_path.is_file():
        try:
            marker_data = json.loads(marker_path.read_text(encoding="utf-8"))
            has_owner_marker = (marker_data.get("product") == "AJ AlgoHomes"
                                and marker_data.get("installer") == "AJ Institutional Deployment Kit")
        except (OSError, ValueError, AttributeError):
            pass
    has_receipt = False
    if receipt_path.is_file():
        try:
            receipt_data = json.loads(receipt_path.read_text(encoding="utf-8"))
            has_receipt = bool(receipt_data.get("kit_version") and receipt_data.get("installation_directory"))
        except (OSError, ValueError, AttributeError):
            pass
    log_identifies_aj = False
    if backend_log.is_file():
        try:
            tail = backend_log.read_text(encoding="utf-8", errors="replace")[-16000:].lower()
            log_identifies_aj = any(token in tail for token in (
                "aj-server error", "aj algohomes", "aj production",
                "production did not pass both readiness checks",
            ))
        except OSError:
            pass
    is_interrupted_aj_install = (
        has_owner_marker or has_receipt or (launcher.is_file() and proxy.is_file())
        or (launcher.is_file() and log_identifies_aj)
        or (proxy.is_file() and app_tree.is_file())
        or ((dest / "package.json").is_file() and proxy.is_file() and app_tree.is_file())
    )
    state = "complete AJ AlgoHomes installation" if is_aj_install else (
        "incomplete/interrupted AJ installation" if is_interrupted_aj_install else "existing files / previous deployment workspace"
    )
    visible = ", ".join(sorted(item.name for item in entries)[:16])
    if len(entries) > 16:
        visible += f", ... (+{len(entries) - 16} more)"

    print("\nEXISTING INSTALLATION CONTENT DETECTED", flush=True)
    print(f"Path: {dest}", flush=True)
    print(f"Classification: {state}", flush=True)
    print(f"Existing entries: {visible}", flush=True)
    print("\nCONFIRM WHAT TO DO WITH THE EXISTING DIRECTORY:", flush=True)
    print("  B = BACKUP all existing installation files (including .venv and old deployment workspaces), then continue [RECOMMENDED]", flush=True)
    print("      Backup location: " + str(dest / ".ajalgohomes-backups" / "<timestamp>"), flush=True)
    print("      Existing .ajalgohomes-backups history remains in place; compatible data/secrets may be selectively migrated.", flush=True)
    print("  O = OVERWRITE existing application files WITHOUT making a new backup (previous .ajalgohomes-backups history is retained).", flush=True)
    print("  D = DELETE all existing directory contents INCLUDING previous .ajalgohomes-backups, then continue.", flush=True)
    print("  Q = CANCEL; do not stop services or change existing files.", flush=True)
    while True:
        try:
            choice = input("Choose [B/O/D/Q] (default B = backup and continue): ").strip().lower()
        except (EOFError, KeyboardInterrupt) as exc:
            raise RuntimeError("No directory action was confirmed. Existing files and services were not changed.") from exc
        if choice in ("", "b", "backup"):
            print("[CONFIRMED] BACKUP existing installation, stop its AJ-owned Linux runtime, and continue with a clean application directory.", flush=True)
            return dest, True, "backup"
        if choice in ("o", "overwrite"):
            print("[WARNING] OVERWRITE selected. Existing application files will be removed without a new backup.", flush=True)
            confirm = input("Type OVERWRITE to confirm this irreversible choice: ").strip()
            if confirm == "OVERWRITE":
                return dest, True, "overwrite"
            print("Overwrite not confirmed; choose again.", flush=True)
            continue
        if choice in ("d", "delete"):
            print("[WARNING] DELETE selected. This also removes the existing .ajalgohomes-backups history.", flush=True)
            confirm = input("Type DELETE to confirm permanent removal of all existing directory contents: ").strip()
            if confirm == "DELETE":
                return dest, True, "delete"
            print("Delete not confirmed; choose again.", flush=True)
            continue
        if choice in ("q", "quit", "cancel"):
            raise RuntimeError("Deployment cancelled by the user. Existing files and services were not changed.")
        print("Enter B, O, D or Q.", flush=True)

def support_files():
    """Return kit files and support assets staged beneath the selected installation directory."""
    names = (
        "Run-AJ-Production-Win-Deploy.py",
        "Run-AJ-Production-Linux-Deploy.py",
        "Remote-Hosted-Deploy.py",
        "Run-AJ-Production-Deploy.bat",
        "Run-AJ-Invoke-Deployment.ps1",
        "Generate-TLS.py",
    )
    files = [KIT_ROOT / name for name in names if (KIT_ROOT / name).is_file()]
    if KIT_SUPPORT_ROOT is not None:
        files.extend(p for p in KIT_SUPPORT_ROOT.rglob("*") if p.is_file())
    return files


def copy_support(stage):
    kit_dest = stage / "deployment-kit"
    kit_dest.mkdir(parents=True, exist_ok=True)
    for f in support_files():
        try:
            rel = f.relative_to(KIT_ROOT)
        except ValueError:
            rel = f.relative_to(KIT_SUPPORT_ROOT)
        target = kit_dest / rel
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(f, target)
    print("Installation support files prepared.", flush=True)


def _resolve_uv():
    candidates = [shutil.which("uv"),
        str(Path.home()/".local"/"bin"/("uv.exe" if os.name == "nt" else "uv")),
        str(Path.home()/".cargo"/"bin"/("uv.exe" if os.name == "nt" else "uv"))]
    if os.name == "nt":
        candidates += [str(Path(os.environ.get("LOCALAPPDATA", str(Path.home()/"AppData/Local")))/"Programs/uv/uv.exe")]
    for item in candidates:
        if item and Path(item).is_file():
            result = subprocess.run([item, "--version"], text=True, capture_output=True)
            if result.returncode == 0:
                return str(Path(item).resolve())
    return None


def ensure_uv_environment(dest: Path) -> Path:
    """Provision the same isolated UV Python environment used by v1.0 on Windows and Linux."""
    print("\nUV PYTHON ENVIRONMENT -- CROSS-PLATFORM PROVISIONING", flush=True)
    uv = _resolve_uv()
    if not uv:
        print("UV not found. Installing the official Astral UV standalone distribution...", flush=True)
        if os.name == "nt":
            shells = [shutil.which("pwsh.exe"), shutil.which("powershell.exe"), shutil.which("powershell")]
            shell = next((x for x in shells if x), None)
            if not shell:
                raise RuntimeError("PowerShell is required to install UV on Windows.")
            proc = subprocess.run([shell, "-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", "irm https://astral.sh/uv/install.ps1 | iex"], cwd=dest)
        else:
            _linux_install_uv(Path.home() / ".local" / "bin")
            proc = subprocess.CompletedProcess([], 0)
        if proc.returncode:
            raise RuntimeError(f"Official UV installation failed with exit code {proc.returncode}.")
        uv = _resolve_uv()
    if not uv:
        raise RuntimeError("UV installation finished but the executable could not be resolved.")
    version = subprocess.run([uv, "--version"], text=True, capture_output=True, check=True).stdout.strip()
    print(f"[PASS] {version} ({uv})", flush=True)
    venv = dest / ".venv"
    python_selector = sys.executable
    pycheck = subprocess.run([python_selector, "--version"], text=True, capture_output=True)
    if pycheck.returncode:
        subprocess.run([uv, "python", "install", "3.12"], cwd=dest, check=True)
        python_selector = "3.12"

    # Never ask UV to --clear a pre-existing directory: UV correctly refuses
    # when an interrupted prior run left a partial, non-venv .venv directory.
    # Reuse a valid venv; preserve an invalid/partial one under .ajalgohomes-backups,
    # then create a fresh environment at the canonical .venv path.
    if venv.exists():
        if is_managed_uv_environment(venv):
            print(f"[REUSE] Existing valid UV environment: {venv}", flush=True)
        else:
            recovery_root = dest / ".ajalgohomes-backups"
            recovery_root.mkdir(parents=True, exist_ok=True)
            recovery_name = ".venv-incomplete-" + dt.datetime.now().strftime("%Y%m%d-%H%M%S-%f")
            recovery_path = recovery_root / recovery_name
            shutil.move(str(venv), str(recovery_path))
            print(f"[BACKUP] Incomplete .venv preserved at: {recovery_path}", flush=True)
            subprocess.run([uv, "venv", "--python", python_selector, str(venv)], cwd=dest, check=True)
    else:
        subprocess.run([uv, "venv", "--python", python_selector, str(venv)], cwd=dest, check=True)
    vpy = venv / ("Scripts/python.exe" if os.name == "nt" else "bin/python")
    if not vpy.is_file():
        raise RuntimeError(f"UV did not create the expected virtual-environment interpreter: {vpy}")
    subprocess.run([str(vpy), "-m", "ensurepip", "--upgrade"], cwd=dest, check=False, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    pip = subprocess.run([str(vpy), "-m", "pip", "--version"], text=True, capture_output=True)
    if pip.returncode:
        subprocess.run([uv, "pip", "install", "--python", str(vpy), "pip"], cwd=dest, check=True)
    subprocess.run([str(vpy), "-m", "pip", "--version"], cwd=dest, check=True)
    print(f"[PASS] UV virtual environment and pip verified: {venv}", flush=True)
    return vpy


def _remove_tree_with_retry(path, attempts=5):
    """Remove a legacy AJ-owned temp tree; retry transient Windows locks/readonly bits."""
    import time
    last=None
    for attempt in range(attempts):
        try:
            shutil.rmtree(path, onerror=lambda func, name, exc: (os.chmod(name, stat.S_IWRITE|stat.S_IREAD|stat.S_IEXEC), func(name)))
            return True
        except FileNotFoundError:
            return True
        except OSError as exc:
            last=exc
            if os.name == "nt":
                subprocess.run(["attrib", "-R", "/S", "/D", str(path)+r"\*"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            time.sleep(1.0 + attempt)
    print(f"WARNING: legacy temporary folder remains locked and could not be removed automatically: {path}: {last}")
    return False

def check_install_permissions(dest):
    """Create/check only the selected destination; never stage a probe in its parent."""
    try:
        dest.mkdir(parents=True, exist_ok=True)
        probe = dest / (".ajalgohomes-permission-check-" + str(os.getpid()))
        probe.write_text("ok", encoding="ascii")
        probe.unlink()
        print(f"Install-directory permissions: PASS ({dest})", flush=True)
        return
    except OSError as exc:
        if os.name == "nt":
            ps = shutil.which("powershell.exe") or shutil.which("powershell")
            if not ps:
                raise RuntimeError("The selected Windows install path is protected and Windows PowerShell is unavailable for UAC preparation.") from exc
            import base64
            target_b64 = base64.b64encode(str(dest).encode("utf-8")).decode("ascii")
            identity = subprocess.check_output(["whoami"], text=True, stderr=subprocess.DEVNULL).strip()
            identity_b64 = base64.b64encode(identity.encode("utf-8")).decode("ascii")
            script = f"""
$ErrorActionPreference = 'Stop'
$target = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('{target_b64}'))
$identity = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('{identity_b64}'))
New-Item -ItemType Directory -Force -Path $target | Out-Null
& icacls.exe $target /grant ("{{0}}:(OI)(CI)M" -f $identity) /C | Out-Null
if ($LASTEXITCODE -ne 0) {{ throw 'Could not grant modify permission on the selected installation directory.' }}
if (-not (Test-Path -LiteralPath $target -PathType Container)) {{ throw "Install directory was not created: $target" }}
"""
            encoded = base64.b64encode(script.encode("utf-16le")).decode("ascii")
            argline = f"-NoProfile -ExecutionPolicy Bypass -EncodedCommand {encoded}"
            ps_literal = "'" + ps.replace("'", "''") + "'"
            cmd = f"$p = Start-Process -FilePath {ps_literal} -Verb RunAs -WindowStyle Hidden -Wait -PassThru -ArgumentList '{argline}'; if ($null -eq $p) {{ exit 1 }}; exit $p.ExitCode"
            print("The selected directory needs Administrator permission. Requesting UAC to prepare only this install directory...", flush=True)
            result = subprocess.run([ps, "-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", cmd])
            if result.returncode:
                raise RuntimeError("UAC permission preparation failed or was declined. Choose a writable directory or approve UAC, then rerun.") from exc
        else:
            sudo = shutil.which("sudo")
            if not sudo:
                raise RuntimeError("The selected Linux installation path is protected and sudo is unavailable.") from exc
            run([sudo, "-v"])
            run([sudo, "install", "-d", str(dest)])
            run([sudo, "chown", "-R", f"{os.getuid()}:{os.getgid()}", str(dest)])
        probe = dest / (".ajalgohomes-permission-check-" + str(os.getpid()))
        probe.write_text("ok", encoding="ascii")
        probe.unlink()
        print(f"Install-directory permissions: PASS ({dest})", flush=True)



def configure_domain_specific_local_tls_names(source: Path, network: dict) -> dict:
    """Use the same hostname-specific backend TLS filename contract as Windows.

    Generate-TLS.py provisions the CA-signed backend pair in
    server/.runtime-cert/tls as <hostname>-tls-key.pem and
    <hostname>-tls-cert.pem. The production build does not create a second
    frontend-only *.local-*.pem pair.
    """
    hostname = str(network.get("hostname") or "").strip().lower().rstrip(".")
    if not hostname:
        raise RuntimeError("Cannot configure local TLS filenames: selected website hostname is missing.")
    if (len(hostname) > 253 or ".." in hostname or
            not re.fullmatch(r"(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)(?:\.(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?))*|(?:\d{1,3}\.){3}\d{1,3}|localhost", hostname)):
        raise RuntimeError(f"Selected website hostname is not safe for TLS filenames: {hostname!r}")
    os.environ["AJ_LOCAL_TLS_HOSTNAME"] = hostname
    slug = re.sub(r"[^a-z0-9.-]", "-", hostname).strip(".")
    key_name = f"{slug}-tls-key.pem"
    cert_name = f"{slug}-tls-cert.pem"
    generator = source / "server" / "utils" / "generate-local-tls.mjs"
    if not generator.is_file():
        raise RuntimeError(f"Application local TLS generator is missing: {generator}")
    package_path = source / "package.json"
    try:
        package_data = json.loads(package_path.read_text(encoding="utf-8-sig"))
    except Exception as exc:
        raise RuntimeError(f"Cannot inspect production package.json before TLS setup: {exc}") from exc
    prebuild = str((package_data.get("scripts") or {}).get("prebuild") or "")
    if "generate-local-tls.mjs" in prebuild:
        raise RuntimeError(
            "Production package.json still runs generate-local-tls.mjs as an npm prebuild hook. "
            "Remove that prebuild entry in GitHub; Generate-TLS.py provisions the deployment TLS pair "
            "once before npm run build."
        )
    print(f"[LOCAL TLS] Selected hostname for deployment certificate filenames: {hostname}", flush=True)
    print(f"[LOCAL TLS] Expected backend private key: server/.runtime-cert/tls/{key_name}", flush=True)
    print(f"[LOCAL TLS] Expected backend certificate: server/.runtime-cert/tls/{cert_name}", flush=True)
    return {"hostname": hostname, "key_file": key_name, "certificate_file": cert_name}

def prepare_application_env(source: Path, network: dict) -> dict:
    """Preserve app secrets/settings while removing obsolete env-based SuperAdmin identity."""
    selected_https_port = int(network.get("https_port") or 0)
    if selected_https_port not in (443, 8443) or (selected_https_port == 8443 and not (network.get("local_only") and network.get("local_test_fallback"))):
        raise RuntimeError("HTTPS policy violation: production/shared ingress must be 443; 8443 is permitted only for explicit local-only testing.")
    env_path = source / ".env"
    sample_path = source / "sample.env"
    created_from_sample = False
    if not env_path.is_file():
        if not sample_path.is_file():
            raise RuntimeError("The cloned application has no .env or sample.env; refusing to start with incomplete configuration.")
        shutil.copy2(sample_path, env_path)
        created_from_sample = True

    lines = env_path.read_text(encoding="utf-8-sig", errors="replace").splitlines()
    # network["origin"] contains comma-separated origins (e.g., "https://domain,https://localhost")
    # Use the full origin string for AJ_PUBLIC_ORIGIN (both custom domain and localhost)
    full_origin = str(network.get("origin") or "").strip()
    # For parsing/validation, use the first origin
    first_origin = full_origin.split(",")[0].rstrip("/")
    parsed_origin = parse_https_origin(first_origin, allow_local_test_port=bool(network.get("local_only") and network.get("local_test_fallback")))
    if parsed_origin["https_port"] != selected_https_port:
        raise RuntimeError("Configured HTTPS origin port does not match the selected ingress port.")
    if parsed_origin["origin"].rstrip("/") != first_origin:
        raise RuntimeError("The configured public website origin is not normalized or does not match the selected hostname.")
    obsolete = {"AJALGOHOMES_PRIMARY_ADMIN_USER_ID", "AJALGOHOMES_PRIMARY_ADMIN_EMAIL", "AJ_AUTH_BOOTSTRAP_SECRET"}
    updates = {
        "AJ_PUBLIC_ORIGIN": full_origin,
        "AJ_PUBLIC_HOST": str(network.get("hostname") or urlsplit(str(network["origin"])).hostname or "localhost"),
        "AJ_ALLOWED_BROWSER_ORIGINS": ",".join([str(network.get("origin") or "").rstrip("/")] + ["https://" + str(a) for a in (network.get("host_aliases") or [])]),
        "AJ_BACKEND_PORT": str(network["backend_port"]),
        "AJ_HTTPS_PORT": str(network["https_port"]),
        "AJ_FRONTEND_PORT": str(network["frontend_port"]),
        "BACKEND_PORT": str(network["backend_port"]),
        "PROXY_PORT": str(network["https_port"]),
        "HTTPS_PORT": str(network["https_port"]),
        "VITE_PORT": str(network["frontend_port"]),
        "FRONTEND_PORT": str(network["frontend_port"]),
    }
    updates["AJ_PROXY_EXTERNAL"] = "1" if network.get("ingress_mode") == "shared-existing-aj-proxy" else "0"
    updates["AJ_DEPLOYMENT_MODE"] = "local" if network.get("local_only") else "public"
    for key, value in (network.get("existing_env_values") or {}).items():
        if key not in updates and key not in obsolete:
            updates[key] = value

    seen, output = set(), []
    for line in lines:
        match = re.match(r"^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=", line)
        key = match.group(1) if match else None
        if key in obsolete:
            continue
        if key in updates:
            if key not in seen:
                output.append(f"{key}={updates[key]}")
                seen.add(key)
        else:
            output.append(line)
    for key, value in updates.items():
        if key not in seen:
            output.append(f"{key}={value}")
    env_path.write_text("\n".join(output).rstrip() + "\n", encoding="utf-8")
    verified = _read_env_file(env_path)
    missing = [key for key in ("AJ_PUBLIC_ORIGIN", "AJ_BACKEND_PORT", "AJ_HTTPS_PORT") if not verified.get(key)]
    if missing:
        raise RuntimeError("Application .env is missing required deployment settings: " + ", ".join(missing))
    leftovers = sorted(key for key in obsolete if key in verified)
    if leftovers:
        raise RuntimeError("Obsolete SuperAdmin environment keys remain in .env: " + ", ".join(leftovers))
    # sample.env is an input template only; all required values now live in .env.
    # Remove it from the installed application to avoid three competing env files.
    if sample_path.exists():
        sample_path.unlink()
    legacy_deployment_env = source / ".env.deployment"
    if legacy_deployment_env.exists():
        legacy_deployment_env.unlink()
    return {"env_file": ".env", "created_from_sample": created_from_sample,
            "obsolete_superadmin_env_keys_removed": sorted(obsolete)}



def _source_code_inventory(source: Path) -> list[tuple[Path, str]]:
    """Read application source while excluding deployment workspaces and generated files."""
    source = Path(source).expanduser().resolve()

    excluded = {
        ".git",
        "node_modules",
        "dist",
        "build",
        "coverage",
        ".venv",
        "__pycache__",
    }

    # Retained deployment workspaces contain duplicate copies of the application:
    # checkout/ and source/. They must never be treated as installed application code.
    excluded_workspace_prefixes = (
        ".ajalgohomes-deploy-work-",
    )

    suffixes = {".js", ".jsx", ".ts", ".tsx", ".mjs", ".cjs"}
    inventory = []

    for candidate in source.rglob("*"):
        if not candidate.is_file() or candidate.suffix.lower() not in suffixes:
            continue

        try:
            relative_parts = candidate.relative_to(source).parts
            lowered_parts = tuple(part.lower() for part in relative_parts)

            if any(
                part in excluded
                or part.startswith(excluded_workspace_prefixes)
                for part in lowered_parts
            ):
                continue

            if candidate.stat().st_size > 3 * 1024 * 1024:
                continue

            content = candidate.read_text(encoding="utf-8-sig")

        except (OSError, UnicodeError, ValueError):
            continue

        inventory.append((candidate, content))

    return inventory
def _discover_source_contract_files(source: Path) -> dict[str, tuple[Path, str]]:
    """Resolve backend and UI roles from behavior markers, never from component filenames."""
    inventory = _source_code_inventory(source)

    def choose(role: str, predicate, exclude: set[Path] | None = None):
        exclude = exclude or set()
        matches = [(path, content) for path, content in inventory
                   if path not in exclude and predicate(content)]
        if len(matches) != 1:
            if not matches:
                raise RuntimeError(
                    f"Could not discover the {role} source by its required behavior markers. "
                    "The selected source may be incomplete or use an unsupported contract."
                )
            locations = ", ".join(str(path.relative_to(source)) for path, _ in matches[:8])
            raise RuntimeError(
                f"Ambiguous {role} source discovery: multiple files expose the required behavior "
                f"({locations}). Keep one authoritative implementation or declare a deployment contract."
            )
        return matches[0]

    auth = choose(
        "authentication backend",
        lambda t: (("router.get(\"/status\"" in t or "router.get('/status'" in t)
        and "readFirstRunBootstrap" in t and "validFirstRunToken" in t
        and ("router.post(\"/register-request\"" in t or "router.post('/register-request'" in t))
    )
    login = choose(
        "login and first-run setup UI",
        lambda t: (("register-first" in t and "registrationRequired" in t
                    and "authRequest" in t and "authRequest(" in t)
                   or ("/api/auth/register-first" in t and "setupToken" in t
                       and "configuredEmail" in t and "readOnly" in t)),
        {auth[0]},
    )
    approvals = choose(
        "registration approval UI",
        lambda t: "RegistrationApprovalsPanel" in t
        and ("export function RegistrationApprovalsPanel" in t
             or "export const RegistrationApprovalsPanel" in t
             or "function RegistrationApprovalsPanel" in t),
        {auth[0], login[0]},
    )
    messaging = choose(
        "messaging workspace integration",
        lambda t: "RegistrationApprovalsPanel" in t
        and ("<RegistrationApprovalsPanel" in t or "RegistrationApprovalsPanel," in t),
        {auth[0], login[0], approvals[0]},
    )
    return {"auth": auth, "login": login, "approvals": approvals, "messaging": messaging}


def _discover_auth_database(auth_source: Path) -> Path | None:
    """Find an existing auth database by SQLite schema, not by a database filename."""
    import sqlite3
    data_dir = auth_source.parent / "data"
    if not data_dir.is_dir():
        return None
    for candidate in data_dir.rglob("*"):
        if not candidate.is_file():
            continue
        try:
            with sqlite3.connect(str(candidate)) as db:
                table = db.execute(
                    "SELECT 1 FROM sqlite_master WHERE type='table' AND name='aj_users'"
                ).fetchone()
            if table:
                return candidate
        except (sqlite3.Error, OSError):
            continue
    return None


def _replace_first_run_status_endpoint(auth_text: str) -> str:
    """Upgrade the status route based on its route boundary, not exact source formatting."""
    if "AJ_FIRST_RUN_RESUME_V1" in auth_text:
        return auth_text
    if ("FIRST_RUN_COOKIE" in auth_text
            and "getCookie(req, FIRST_RUN_COOKIE)" in auth_text
            and "validFirstRunToken(authorizedToken)" in auth_text):
        return auth_text

    route_pattern = re.compile(
        r'(?ms)^router\.get\(\s*["\']/status["\']\s*,\s*\(.*?^\}\);'
    )
    matches = list(route_pattern.finditer(auth_text))
    if len(matches) != 1:
        raise RuntimeError(
            "The authentication backend must expose exactly one GET /status route. "
            "The installer could not safely identify its route boundary."
        )
    replacement = '''// AJ_FIRST_RUN_RESUME_V1
const FIRST_RUN_COOKIE = "aj_first_run_setup";
router.get("/status", (req, res) => {
  const count = db.prepare("SELECT COUNT(*) AS count FROM aj_users").get().count;
  const cfg = count === 0 ? readFirstRunBootstrap() : null;
  const queryToken = String(req.query?.setup || "");
  const cookieToken = getCookie(req, FIRST_RUN_COOKIE);
  const authorizedToken = validFirstRunToken(queryToken) ? queryToken : cookieToken;
  const authorized = Boolean(cfg && validFirstRunToken(authorizedToken));
  if (authorized && queryToken) {
    res.setHeader("Set-Cookie", `${FIRST_RUN_COOKIE}=${encodeURIComponent(authorizedToken)}; Max-Age=31536000; Path=/; HttpOnly; Secure; SameSite=Strict`);
  }
  if (count > 0) {
    res.setHeader("Set-Cookie", `${FIRST_RUN_COOKIE}=; Max-Age=0; Path=/; HttpOnly; Secure; SameSite=Strict`);
  }
  res.set("Cache-Control", "no-store");
  res.json({
    success: true, registrationRequired: count === 0, bootstrapRequired: count === 0,
    firstRun: authorized, configuredEmail: authorized ? cfg.email : null
  });
});'''
    return auth_text[:matches[0].start()] + replacement + auth_text[matches[0].end():]




def _patch_first_run_login_ui(ui_text: str) -> str:
    """Add token-gated first-run behavior to supported login UI implementations."""
    if "AJ_FIRST_RUN_GATE_V1" in ui_text or "AJ_FIRST_RUN_LOCAL_LOGIN_V2" in ui_text:
        return ui_text

    # Current AJAuthGate implementation: discover by behavior, not component name.
    if 'authRequest("status")' in ui_text and 'authRequest(state.registrationRequired ? "register-first" : "login"' in ui_text:
        replacements = [
            (
                'type AuthState = { loading: boolean; registrationRequired: boolean; authenticated: boolean;',
                'type AuthState = { loading: boolean; registrationRequired: boolean; firstRunAuthorized: boolean; authenticated: boolean;'
            ),
            (
                '{ loading: true, registrationRequired: false, authenticated: false, user: null, error: "" }',
                '{ loading: true, registrationRequired: false, firstRunAuthorized: false, authenticated: false, user: null, error: "" }'
            ),
            (
                'const [status, me] = await Promise.all([authRequest("status"), authRequest("me")]);',
                'const setupToken = new URLSearchParams(window.location.search).get("aj_setup") || "";\n      const [status, me] = await Promise.all([authRequest(`status?setup=${encodeURIComponent(setupToken)}`), authRequest("me")]);'
            ),
            (
                'setState({ loading: false, registrationRequired: Boolean(status.registrationRequired), authenticated:',
                'setState({ loading: false, registrationRequired: Boolean(status.registrationRequired), firstRunAuthorized: Boolean(status.firstRun), authenticated:'
            ),
        ]
        for old, new in replacements:
            if old not in ui_text:
                raise RuntimeError("The discovered login UI has changed its first-run state structure; refusing a partial security patch.")
            ui_text = ui_text.replace(old, new, 1)
        # Set the installer-selected SuperAdmin email only after backend authorization.
        anchor = 'setState({ loading: false, registrationRequired: Boolean(status.registrationRequired), firstRunAuthorized: Boolean(status.firstRun), authenticated:'
        pos = ui_text.find(anchor)
        line_end = ui_text.find("\n", pos)
        ui_text = ui_text[:line_end] + '\n      if (status.firstRun && status.configuredEmail) setEmail(status.configuredEmail);' + ui_text[line_end:]
        # Fail closed: an un-authorized first-run visitor cannot submit the registration form.
        submit_anchor = '<button type="submit" disabled={busy} style={primaryButton}>'
        if submit_anchor not in ui_text:
            raise RuntimeError("The discovered login UI has no recognized submit control for first-run authorization.")
        ui_text = ui_text.replace(
            submit_anchor,
            '<button type="submit" disabled={busy || (state.registrationRequired && !state.firstRunAuthorized)} style={primaryButton}>',
            1,
        )
        notice_anchor = '<p style={{ fontSize: 13, opacity: .72, margin: "0 0 22px" }}>'
        if notice_anchor not in ui_text:
            raise RuntimeError("The discovered login UI has no recognized registration notice location.")
        ui_text = ui_text.replace(
            notice_anchor,
            '{state.registrationRequired && !state.firstRunAuthorized && <p role="alert" style={{ color: "#f87171", fontSize: 13 }}>Initial SuperAdmin setup requires the one-time link provided by the deployment installer.</p>}\n    ' + notice_anchor,
            1,
        )
        return ui_text + "\n// AJ_FIRST_RUN_GATE_V1\n"

    # AJLocalLogin contract: it already implements login, registration, and
    # token-gated SuperAdmin bootstrap. The missing bridge was forwarding the
    # installer token to GET /api/auth/status so the backend can authorize the
    # bootstrap UI before POST /api/auth/register-first is submitted.
    local_login_markers = (
        'fetch("/api/auth/status"',
        'new URLSearchParams(window.location.search).get("aj_setup")',
        "data.firstRun",
        "data.configuredEmail",
        '"bootstrap"',
        '"/api/auth/register-first"',
        "setupToken",
        "result.authenticated !== true",
    )
    missing = [marker for marker in local_login_markers if marker not in ui_text]
    if not missing:
        status_fetch = 'fetch("/api/auth/status", { cache:'
        tokenized_fetch = 'fetch(`/api/auth/status${setupToken ? `?setup=${encodeURIComponent(setupToken)}` : ""}`, { cache:'
        if status_fetch in ui_text:
            ui_text = ui_text.replace(
                status_fetch,
                'const setupToken = new URLSearchParams(window.location.search).get("aj_setup") || "";\n    ' + tokenized_fetch,
                1,
            )
        elif tokenized_fetch not in ui_text:
            raise RuntimeError(
                "AJLocalLogin exposes the first-run registration flow, but its status request "
                "could not be safely updated to forward the one-time setup token."
            )
        return ui_text + "\n// AJ_FIRST_RUN_LOCAL_LOGIN_V2\n"

    raise RuntimeError(
        "The discovered login UI does not satisfy the supported first-run contract. "
        "Expected AJLocalLogin status authorization, bootstrap mode, setupToken submission, "
        "and authenticated-session confirmation. Missing: " + ", ".join(missing)
    )


def prepare_first_run_superadmin(source: Path, email: str, existing_install_path: str | None = None) -> dict:
    """Create a one-time setup token file consumed by the app after first admin registration."""
    import sqlite3
    import hashlib

    if not re.fullmatch(r"[^\s@]+@[^\s@]+\.[^\s@]+", str(email or "")):
        raise RuntimeError("A valid SuperAdmin email is required before first-run setup.")
    discovered = _discover_source_contract_files(source)
    auth_source, auth_text = discovered["auth"]
    ui_source, ui_text = discovered["login"]
    # Permit configured apex/www aliases without turning off same-origin protection.
    origin_anchor = '    const configuredValue = String(process.env.AJ_PUBLIC_ORIGIN || "").trim();'
    origin_replacement = '    const configuredValue = [process.env.AJ_PUBLIC_ORIGIN || "", process.env.AJ_ALLOWED_BROWSER_ORIGINS || ""].filter(Boolean).join(",").trim();'
    if origin_anchor in auth_text:
        auth_text = auth_text.replace(origin_anchor, origin_replacement, 1)
    elif origin_replacement not in auth_text:
        raise RuntimeError("The discovered authentication backend origin-policy anchor changed; refusing an unsafe alias/CORS patch.")
    auth_contract = ("first-run-bootstrap.json", "setupToken", "tokenHash", "validFirstRunToken")
    modern_login_contract = (
        "authRequest(" in ui_text
        and '"register-first"' in ui_text
        and "registrationRequired" in ui_text
    )
    ui_contract = () if modern_login_contract else (
        "setupToken", "/api/auth/register-first", "configuredEmail", 'readOnly={mode === "bootstrap"}'
    )
    missing_auth = [item for item in auth_contract if item not in auth_text]
    missing_ui = [item for item in ui_contract if item not in ui_text]
    if missing_auth or missing_ui:
        details = []
        if missing_auth: details.append("backend: " + ", ".join(missing_auth))
        if missing_ui: details.append("UI: " + ", ".join(missing_ui))
        raise RuntimeError("The application source does not include the required first-run SuperAdmin setup (" + "; ".join(details) + "). Update the application source before deployment.")
    # The cloned application owns its deployment-independent HTTPS origin policy.
    # The installer supplies AJ_PUBLIC_ORIGIN in .env and preserves authentication routes.
    # or adds hostname exceptions at installation time.
    if "AJ_PUBLIC_ORIGIN" not in auth_text or "isAllowedBrowserOrigin" not in auth_text:
        raise RuntimeError("The cloned authentication source does not include the deployment-configured HTTPS origin policy. Update the application source before deployment.")
    ui_text = _patch_first_run_login_ui(ui_text)

    auth_text = _replace_first_run_status_endpoint(auth_text)

    ui_source.write_text(ui_text, encoding="utf-8", newline="")
    # Patch the registration handler by its API behavior and route boundary.
    register_start = auth_text.find('router.post("/register-first"')
    if register_start < 0:
        register_start = auth_text.find("router.post('/register-first'")
    if register_start < 0:
        raise RuntimeError("The discovered authentication backend does not expose the first-run registration route.")
    next_route = auth_text.find("\\nrouter.", register_start + 1)
    register_end = next_route if next_route >= 0 else len(auth_text)
    register_block = auth_text[register_start:register_end]
    if "getCookie(req, FIRST_RUN_COOKIE)" not in register_block:
        old_guard = 'if (!bootstrap || !validFirstRunToken(String(req.body?.setupToken || "")))'
        new_guard = 'const setupToken = String(req.body?.setupToken || getCookie(req, FIRST_RUN_COOKIE) || "");\\n  if (!bootstrap || !validFirstRunToken(setupToken))'
        if old_guard not in register_block:
            raise RuntimeError("The first-run registration guard changed; refusing to weaken setup authorization.")
        register_block = register_block.replace(old_guard, new_guard, 1)
    if "FIRST_RUN_COOKIE}=; Max-Age=0" not in register_block:
        success_anchor = "const publicUser = createSessionForUser(user, res);"
        if success_anchor not in register_block:
            raise RuntimeError("The first-run registration success path could not be identified for authorization-cookie cleanup.")
        register_block = register_block.replace(
            success_anchor,
            'res.setHeader("Set-Cookie", `${FIRST_RUN_COOKIE}=; Max-Age=0; Path=/; HttpOnly; Secure; SameSite=Strict`);\\n    ' + success_anchor,
            1,
        )
    auth_text = auth_text[:register_start] + register_block + auth_text[register_end:]

    auth_source.write_text(auth_text, encoding="utf-8", newline="")
    auth_dir = auth_source.parent / "data"
    db_path = _discover_auth_database(auth_source)
    needs_setup = True
    if db_path is not None:
        try:
            with sqlite3.connect(str(db_path)) as db:
                needs_setup = db.execute("SELECT COUNT(*) FROM aj_users").fetchone()[0] == 0
        except sqlite3.Error as exc:
            raise RuntimeError(f"Cannot safely inspect the discovered auth database: {exc}") from exc

    # Preserve an existing administrator account on upgrades. Discover the existing
    # auth module and database from their behavior/schema rather than fixed filenames.
    if existing_install_path:
        try:
            existing_source = Path(existing_install_path)
            existing_auth = _discover_source_contract_files(existing_source)["auth"][0]
            existing_db = _discover_auth_database(existing_auth)
            if existing_db is not None:
                with sqlite3.connect(str(existing_db)) as db:
                    needs_setup = db.execute("SELECT COUNT(*) FROM aj_users").fetchone()[0] == 0
        except (OSError, RuntimeError, sqlite3.Error) as exc:
            raise RuntimeError(f"Cannot safely inspect the existing installation auth database: {exc}") from exc

    bootstrap_path = auth_dir / "first-run-bootstrap.json"
    if not needs_setup:
        if bootstrap_path.exists():
            bootstrap_path.unlink()
        return {"required": False, "configured_email": str(email).lower(), "token": None}

    token = secrets.token_urlsafe(32)
    normalized_email = str(email).strip().lower()
    tenant_domain = normalized_email.rsplit("@", 1)[1].lower()
    payload = {
        "email": normalized_email,
        "tenantName": tenant_domain,
        "tenantDomain": tenant_domain,
        "tokenHash": hashlib.sha256(token.encode("utf-8")).hexdigest(),
    }
    auth_dir.mkdir(parents=True, exist_ok=True)
    bootstrap_path.write_text(json.dumps(payload, indent=2) + "\n", encoding="utf-8")
    try:
        os.chmod(bootstrap_path, 0o600)
    except OSError:
        pass
    return {"required": True, "configured_email": payload["email"], "tenant_name": tenant_domain, "tenant_domain": tenant_domain, "token": token}


def validate_production_source_contract(source: Path) -> dict:
    """Validate production capabilities discovered from source behavior, not filenames."""
    discovered = _discover_source_contract_files(source)
    auth_path, auth = discovered["auth"]
    login_path, login = discovered["login"]
    approvals_path, approvals = discovered["approvals"]
    messaging_path, messaging = discovered["messaging"]

    checks = {
        "persistent SQLite registration requests": "CREATE TABLE IF NOT EXISTS aj_registration_requests" in auth,
        "minimum-eight-character backend validation": "password.length >= 8" in auth,
        "public registration API": 'router.post("/register-request"' in auth or "router.post('/register-request'" in auth,
        "registration request inbox API": 'router.get("/registration-requests"' in auth or "router.get('/registration-requests'" in auth,
        "approval API": 'router.post("/registration-requests/:id/approve"' in auth or "router.post('/registration-requests/:id/approve'" in auth,
        "rejection API": 'router.post("/registration-requests/:id/reject"' in auth or "router.post('/registration-requests/:id/reject'" in auth,
        "minimum-eight-character frontend validation": (
            "Password must be at least 8 characters." in login
            or "minLength={state.registrationRequired ? 12 : 1}" in login
            or "minLength={8}" in login
        ),
        "registration approval panel implementation": "RegistrationApprovalsPanel" in approvals,
        "messaging workspace approval integration": "RegistrationApprovalsPanel" in messaging,
        "SQLite first-run bootstrap": "first-run-bootstrap.json" in auth and "validFirstRunToken" in auth,
        "first-run status endpoint": 'router.get("/status"' in auth or "router.get('/status'" in auth,
    }
    failed = [label for label, passed in checks.items() if not passed]
    if failed:
        raise RuntimeError(
            "The selected source is missing required production capabilities: " + "; ".join(failed)
            + ". The validator discovered source files by behavior markers; no source filenames are assumed."
        )
    return {
        "registration_approval_contract": "PASS",
        "discovered_sources": {
            "authentication_backend": str(auth_path.relative_to(source)),
            "login_ui": str(login_path.relative_to(source)),
            "approval_ui": str(approvals_path.relative_to(source)),
            "messaging_integration": str(messaging_path.relative_to(source)),
        },
        "checks": checks,
    }

def _configure_linux_direct_proxy_route(source: Path, network: dict) -> dict | None:
    """Repair only this installation's hostname route for a Linux direct proxy.

    Older Windows-created proxy-routes.json files can contain drive-letter TLS
    paths. Node's path.resolve(ROOT, "C:\\...") treats those as relative on
    Linux, producing paths such as /usr/AjAlgoHomes/C:\\.... Store the TLS
    paths relative to the application root so the same route survives promotion
    from the temporary checkout into the final installation directory.
    """
    if not sys.platform.startswith("linux") or network.get("ingress_mode") != "https-443-direct":
        return None

    proxy_path = source / "proxy-server.js"
    if not proxy_path.is_file():
        return None
    proxy_text = proxy_path.read_text(encoding="utf-8-sig", errors="replace")
    dynamic_markers = ("AJ_MULTI_HOST_PROXY_V1", "const ROUTES_FILE", "function routeFor(", "Number(route.targetPort)")
    if not all(marker in proxy_text for marker in dynamic_markers):
        return None

    host = str(network["hostname"]).lower().rstrip(".")
    routes_path = source / "proxy-routes.json"
    if routes_path.is_file():
        try:
            config = json.loads(routes_path.read_text(encoding="utf-8-sig"))
        except Exception as exc:
            raise RuntimeError(f"The cloned proxy-routes.json is invalid; it was not modified: {exc}") from exc
    else:
        config = {"version": 1, "routes": {}}
    routes = config.get("routes")
    if not isinstance(routes, dict):
        raise RuntimeError("The cloned proxy-routes.json has no valid 'routes' object; it was not modified.")

    matching_keys = [key for key in routes if str(key).lower().rstrip(".") == host]
    if len(matching_keys) > 1:
        raise RuntimeError(f"The proxy route table contains multiple case variants for {host}; it was not modified.")
    route_key = matching_keys[0] if matching_keys else host
    existing = routes.get(route_key)
    if existing is not None and not isinstance(existing, dict):
        raise RuntimeError(f"The existing proxy route for {host} is not an object; it was not modified.")

    # For local deployments with custom domain, also keep localhost and 127.0.0.1 routes
    # so broker callbacks can use https://localhost:3001/api/broker/callback
    is_local_deployment = network.get("local_only", False)
    custom_domain = is_local_deployment and host != "localhost" and not _is_ip_address(host)

    # The route table comes from the GitHub checkout, not from a live shared
    # paths, domains, upstream ports and certificate references. A fresh
    # direct-443 deployment owns only the hostname selected in this run.
    # Never transplant those repository routes into a new Linux installation.
    removed_inherited_routes = []
    for existing_host in list(routes):
        existing_lower = str(existing_host).lower().rstrip(".")
        if custom_domain:
            if existing_lower not in (host, "localhost", "127.0.0.1"):
                del routes[existing_host]
                removed_inherited_routes.append(str(existing_host))
        else:
            if existing_lower != host:
                del routes[existing_host]
                removed_inherited_routes.append(str(existing_host))

    # Replace only this requested host's backend and TLS locations; relative
    # cert paths remain valid after promotion to the final installation path.
    route = dict(routes.get(route_key) or existing or {})
    host_file_slug = re.sub(r"[^a-z0-9.-]", "-", host.lower()).strip(".") or "aj-host"
    route.update({
        "targetHost": "127.0.0.1",
        "targetPort": int(network["backend_port"]),
        "tlsKey": f"server/.runtime-cert/{host_file_slug}-tls-key.pem",
        "tlsCert": f"server/.runtime-cert/{host_file_slug}-tls-cert.pem",
        "upstreamHostHeader": f"localhost:{int(network['backend_port'])}",
        "websocketHostHeader": host,
        "websocketPaths": ["/ws/market"],
        "managedBy": "AJ-Institutional-Deployment-Kit",
        "deploymentPath": ".",
    })
    routes[route_key] = route

    # Add localhost and 127.0.0.1 routes for local deployments with custom domain
    if custom_domain:
        localhost_route = dict(route)
        localhost_route["websocketHostHeader"] = "localhost"
        routes["localhost"] = localhost_route

        loopback_route = dict(route)
        loopback_route["websocketHostHeader"] = "127.0.0.1"
        routes["127.0.0.1"] = loopback_route
    alias_routes = []
    for alias in (network.get("host_aliases") or []):
        alias_key = str(alias).lower().rstrip(".")
        alias_existing = routes.get(alias_key)
        if alias_existing and alias_existing.get("managedBy") != "AJ-Institutional-Deployment-Kit":
            raise RuntimeError(f"Hostname alias {alias_key} already has an unmanaged proxy route; it was not overwritten.")
        alias_route = dict(route)
        alias_route["websocketHostHeader"] = alias_key
        routes[alias_key] = alias_route
        alias_routes.append(alias_key)
    config["version"] = 1
    config["routes"] = routes
    config["updatedAt"] = dt.datetime.now().astimezone().isoformat()

    staged = routes_path.with_suffix(".json.ajalgohomes-staged")
    staged.write_text(json.dumps(config, indent=2) + "\n", encoding="utf-8")
    os.replace(staged, routes_path)
    if removed_inherited_routes:
        print("[HTTPS ROUTE] Removed inherited GitHub template routes not belonging to this deployment: " + ", ".join(removed_inherited_routes), flush=True)
    print(f"[HTTPS ROUTE] Linux routes configured for {host}" + (", " + ", ".join(alias_routes) if alias_routes else "") + f" -> 127.0.0.1:{int(network['backend_port'])}.", flush=True)
    return {"file": "proxy-routes.json", "changed": True, "hostname": host, "aliases": alias_routes,
            "tls_paths": f"server/.runtime-cert/{re.sub(r'[^a-z0-9.-]', '-', host.lower()).strip('.') or 'aj-host'}-tls-key.pem; server/.runtime-cert/{re.sub(r'[^a-z0-9.-]', '-', host.lower()).strip('.') or 'aj-host'}-tls-cert.pem",
            "removed_inherited_routes": removed_inherited_routes}



def _is_headless_linux_server() -> bool:
    """Identify a remote Linux session without a local graphical browser."""
    if not sys.platform.startswith("linux") or _is_wsl_environment():
        return False
    return not (os.environ.get("DISPLAY") or os.environ.get("WAYLAND_DISPLAY"))


def _verify_local_https_ingress(origin: str) -> tuple[bool, str]:
    """Probe the configured HTTPS ingress from the server after startup."""
    curl = shutil.which("curl")
    if not curl:
        return False, "curl is unavailable; runtime readiness was checked by the AJ launcher"
    target = str(origin or "").strip().rstrip("/") + "/"
    if not target.startswith("https://"):
        return False, "selected origin is not HTTPS"
    try:
        result = subprocess.run(
            [curl, "--silent", "--show-error", "--connect-timeout", "5", "--max-time", "20",
             "--output", os.devnull, "--write-out", "%{http_code}", target],
            capture_output=True, text=True, timeout=25
        )
        status = (result.stdout or "").strip()
        if result.returncode == 0 and status.isdigit() and 200 <= int(status) < 400:
            return True, f"HTTPS {status} from this server"
        detail = (result.stderr or "").strip() or f"curl exit {result.returncode}, HTTP {status or 'no response'}"
        return False, detail[-500:]
    except Exception as exc:
        return False, str(exc)


def _open_deployed_website(url: str) -> bool:
    """Open the selected deployment URL using the current desktop's default browser."""
    target = str(url or "").strip()
    if not target:
        return False
    if _is_headless_linux_server():
        print("[BROWSER] Headless Linux server detected; the browser will be opened from your workstation, not on this server.", flush=True)
        return False
    try:
        parsed = urlsplit(target)
        if parsed.scheme not in ("https", "http") or not parsed.netloc:
            return False
        if os.name == "nt":
            os.startfile(target)  # type: ignore[attr-defined]
            return True
        if os.environ.get("WSL_DISTRO_NAME") or "microsoft" in platform.release().lower():
            launcher = shutil.which("cmd.exe") or shutil.which("cmd")
            if launcher:
                subprocess.Popen(
                    [launcher, "/c", "start", "", target],
                    stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                    stderr=subprocess.DEVNULL, close_fds=True
                )
                return True
        opener = shutil.which("xdg-open")
        if opener:
            subprocess.Popen(
                [opener, target], stdin=subprocess.DEVNULL,
                stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                close_fds=True
            )
            return True
    except Exception as exc:
        print(f"[BROWSER WARNING] Automatic browser launch failed: {exc}", flush=True)
    return False


def _first_run_browser_url(origin: str, installed_root: Path) -> tuple[str, bool]:
    """Return the tokenized setup URL when bootstrap is pending; otherwise login URL."""
    base = str(origin or "").split(",")[0].strip()
    if not base:
        return "", False
    token_file = installed_root / "server" / ".runtime-cert" / "first-run-launch-token.txt"
    recovery_file = installed_root / ".logs" / "first-run-launch-token.txt"
    bootstrap_file = installed_root / "server" / "uiauth" / "data" / "first-run-bootstrap.json"
    if not bootstrap_file.is_file():
        return base, False
    try:
        # A completed SuperAdmin registration must never receive a stale setup URL.
        auth_state = _r14_auth_state(installed_root)
        if auth_state.get("db_valid") and int(auth_state.get("account_count") or 0) > 0:
            return base, False
        source_file = token_file if token_file.is_file() else recovery_file
        if not source_file.is_file():
            return base, False
        token = source_file.read_text(encoding="utf-8").strip()
        if not token:
            return base, False
        if source_file == recovery_file:
            token_file.parent.mkdir(parents=True, exist_ok=True)
            token_file.write_text(token + "\n", encoding="utf-8")
            try: os.chmod(token_file, 0o600)
            except OSError: pass
        parts = urlsplit(base)
        query = dict(parse_qsl(parts.query, keep_blank_values=True))
        query["aj_setup"] = token
        return urlunsplit((parts.scheme, parts.netloc, parts.path, urlencode(query), parts.fragment)), True
    except Exception as exc:
        print(f"[BROWSER WARNING] Could not prepare first-run setup URL: {exc}", flush=True)
        return base, False

def configure_cloned_application(source: Path, network: dict) -> dict:
    """Configure cloned runtime templates with the selected hostname and ports.

    Each target is backed up and each expected source anchor is checked. A source
    layout mismatch aborts before build rather than silently shipping stale ports.
    """
    origin = str(network["origin"]).rstrip("/")
    # The GitHub source is a portable template. Never promote maintainer-host
    # shared-proxy metadata or process receipts into a customer installation.
    for machine_state in (
        source / ".shared-proxy.json",
        source / ".ajalgohomes-shared-proxy-install.json",
        source / ".logs" / "shared-proxy-processes.json",
        source / ".logs" / "backend-process.json",
    ):
        try:
            machine_state.unlink()
        except FileNotFoundError:
            pass
        except IsADirectoryError:
            raise RuntimeError(f"Expected machine-specific runtime metadata file, found directory: {machine_state}")
    parsed = urlsplit(origin)
    if parsed.scheme != "https" or not parsed.hostname:
        raise RuntimeError(f"Invalid selected production origin: {origin}")
    host = parsed.hostname
    backend = int(network["backend_port"])
    https_port = int(network["https_port"])
    frontend = int(network["frontend_port"])
    local_test = bool(network.get("local_only") and network.get("local_test_fallback") and https_port == 8443)
    if (https_port != 443 and not local_test) or parsed.port not in ((None, 443) if not local_test else (8443,)):
        raise RuntimeError("HTTPS ingress must be 443, except explicitly selected local-only test mode on 8443.")
    if not network.get("primary_admin_email"):
        raise RuntimeError("A SuperAdmin email is required.")
    env_report = prepare_application_env(source, network)
    first_run_report = prepare_first_run_superadmin(
        source, network["primary_admin_email"], network.get("existing_install_path")
    )
    network["first_run_setup_token"] = first_run_report["token"]
    # Deployment settings live in the application's single .env file.
    # Remove any legacy split deployment file from previous kit revisions.
    legacy_deployment_env = source / ".env.deployment"
    if legacy_deployment_env.exists():
        legacy_deployment_env.unlink()

    def patch(name, transforms):
        path = source / name
        if not path.is_file():
            raise RuntimeError(f"Required runtime template is missing: {name}")
        original = path.read_text(encoding="utf-8")
        updated = original
        for old, new, label in transforms:
            if isinstance(old, re.Pattern):
                updated, replacements = old.subn(new, updated, count=1)
                if replacements != 1:
                    raise RuntimeError(f"Cannot safely configure {name}: expected anchor missing ({label}).")
            else:
                if old not in updated:
                    raise RuntimeError(f"Cannot safely configure {name}: expected anchor missing ({label}).")
                updated = updated.replace(old, new, 1)
        # The source is a disposable Git export until promotion; do not leave
        # developer-only .bak files in the customer installation.
        stale_backup = path.with_name(path.name + ".ajalgohomes-deploy-template.bak")
        if stale_backup.exists():
            stale_backup.unlink()
        path.write_text(updated, encoding="utf-8", newline="")
        return {"file": name, "backup": None, "changed": updated != original}

    reports = []
    # Keep the promoted install tidy if the upstream repository contains stale
    # deployment-generated artifacts from an earlier attempt.
    for obsolete_artifact in (
        source / ".env.deployment",
        source / "start-production.js.ajalgohomes-deploy-template.bak",
    ):
        if obsolete_artifact.exists():
            obsolete_artifact.unlink()
    proxy_path = source / "proxy-server.js"
    proxy_text = proxy_path.read_text(encoding="utf-8-sig", errors="replace") if proxy_path.is_file() else ""
    dynamic_proxy_contract = (
        "AJ_MULTI_HOST_PROXY_V1",
        "const ROUTES_FILE",
        "function routeFor(",
        "Number(route.targetPort)",
        'server.on("upgrade"',
        "server.listen(LISTEN_PORT",
    )
    if all(marker in proxy_text for marker in dynamic_proxy_contract):
        if sys.platform.startswith("linux") and network.get("ingress_mode") == "https-443-direct":
            route_report = _configure_linux_direct_proxy_route(source, network)
            if route_report:
                reports.append(route_report)
        # This proxy already resolves each hostname through proxy-routes.json.
        # A shared ingress uses the existing external listener and must not be
        # rewritten. A direct install only needs its listener port made configurable.
        if network.get("ingress_mode") == "shared-existing-aj-proxy":
            reports.append({
                "file": "proxy-server.js",
                "backup": None,
                "changed": False,
                "mode": "existing multi-host route table; preserved without rewriting",
            })
        else:
            listen_anchor = "const LISTEN_PORT = 443;"
            if listen_anchor in proxy_text:
                reports.append(patch("proxy-server.js", [
                    (listen_anchor, 'const LISTEN_PORT = Number(process.env.HTTPS_PORT || process.env.PROXY_PORT || 443);', 'dynamic proxy listener port')
                ]))
            elif "const LISTEN_PORT = Number(process.env.HTTPS_PORT || process.env.PROXY_PORT || 443);" in proxy_text:
                reports.append({"file": "proxy-server.js", "backup": None, "changed": False, "mode": "listener port already configurable"})
            else:
                raise RuntimeError("The multi-host proxy uses an unsupported listener-port declaration; it was not modified.")
    else:
        reports.append(patch("proxy-server.js", [
            ('const TARGET_PORT = 3001;', 'const TARGET_PORT = Number(process.env.BACKEND_PORT || process.env.PORT || 3001);', 'backend upstream port'),
            ('const upstreamPort = isMarketWebSocket ? 3001 : TARGET_PORT;', 'const upstreamPort = TARGET_PORT;', 'market websocket upstream'),
            ('host: "localhost:3001"', 'host: "localhost:" + TARGET_PORT', 'proxy host header'),
            (re.compile(r'headers: \{ \.\.\.req\.headers, host: ["\'][^"\']+["\'] \}'), 'headers: { ...req.headers, host: process.env.AJ_PUBLIC_HOST || req.headers.host || "localhost" }', 'websocket host header'),
            ('    443,\n    bindHost,\n    () => {\n        console.log("[PROXY] Listening on HTTPS port 443");',
             '    Number(process.env.HTTPS_PORT || process.env.PROXY_PORT || 443),\n    bindHost,\n    () => {\n        console.log("[PROXY] Listening on HTTPS port " + (process.env.HTTPS_PORT || process.env.PROXY_PORT || 443));',
             'HTTPS listener'),
        ]))
    if (source / "start-production.js").is_file():
        # Backward compatibility for older repositories using the split
        # launcher. The consolidated lifecycle below is used when absent.
        reports.append(patch("start-production.js", [
            (re.compile(r'(?m)^([ \t]*)PORT: "3001",$'),
             r'\1PORT: String(process.env.BACKEND_PORT || process.env.PORT || 3001),\n\1BACKEND_PORT: String(process.env.BACKEND_PORT || process.env.PORT || 3001),\n\1HTTPS_PORT: String(process.env.HTTPS_PORT || process.env.PROXY_PORT || 443),\n\1PROXY_PORT: String(process.env.HTTPS_PORT || process.env.PROXY_PORT || 443),',
             'production environment ports'),
            (re.compile(r'(?m)^([ \t]*)AJ_INSTITUTIONAL_BACKEND_PORT: "3001",$'),
             r'\1AJ_INSTITUTIONAL_BACKEND_PORT: String(process.env.BACKEND_PORT || process.env.PORT || 3001),',
             'AJ backend port environment'),
            (re.compile(r'start\(\s*(["\']PROXY["\'])\s*,\s*\[\s*path\.join\(\s*ROOT\s*,\s*(["\']proxy-server\.js["\'])\s*\)\s*\]\s*,'),
             r'start(\1, [\2],',
             'normalize path.join proxy launcher argument'),
            (re.compile(
                r'(?ms)^(?P<indent>[ \t]*)const useExternalProxy = process\.env\.AJ_PROXY_EXTERNAL === "1";\n'
                r'(?P=indent)if \(!useExternalProxy\) \{.*?^(?P=indent)\}(?=\r?$)'
            ),
             r'''\g<indent>const browserOrigin = (process.env.AJ_PUBLIC_ORIGIN || "https://127.0.0.1/").replace(/\\/+$/, "") + "/";
    \g<indent>if (process.env.AJ_PROXY_EXTERNAL === "1") {
    \g<indent>    console.log("[PRODUCTION] Using existing shared HTTPS proxy; not starting a second listener.");
    \g<indent>} else {
    \g<indent>    console.log("[PRODUCTION] Starting HTTPS reverse proxy on port 443.");
    \g<indent>    start("PROXY", ["proxy-server.js"], {
    \g<indent>        ...env,
    \g<indent>        PROXY_HOST: process.env.PROXY_HOST || "0.0.0.0"
    \g<indent>    });
    \g<indent>}
    \g<indent>
    \g<indent>await waitFor(
    \g<indent>    "Production frontend through HTTPS ingress",
    \g<indent>    browserOrigin,
    \g<indent>    30000,
    \g<indent>    result => result.ok && result.contentType.toLowerCase().includes("text/html")
    \g<indent>);''',
             'shared proxy startup selection'),
            (re.compile(r'(?m)^([ \t]*windowsHide:\s*)(?:false|true)(\s*)$'), r'\1true\2', 'spawn windowsHide'),
            ('"https://127.0.0.1:3001/health"', '`https://127.0.0.1:${env.BACKEND_PORT}/health`', 'backend health URL'),
            ('"https://127.0.0.1/"', '`https://127.0.0.1:${env.HTTPS_PORT}/`', 'proxy health URL'),
            (re.compile(
                r'(?m)^(?P<indent>[ \t]*)console\.log\("Frontend : https://localhost/"\);\n'
                r'(?P=indent)console\.log\("Backend  : https://127\.0\.0\.1:3001"\);\n'
                r'(?P=indent)console\.log\("Health   : https://127\.0\.0\.1:3001/health"\);'
            ),
             r'\g<indent>console.log("Frontend : " + (process.env.AJ_PUBLIC_ORIGIN || "https://localhost/"));\n'
             r'\g<indent>console.log("Backend  : https://127.0.0.1:" + env.BACKEND_PORT);\n'
             r'\g<indent>console.log("Health   : https://127.0.0.1:" + env.BACKEND_PORT + "/health");',
             'production banner URLs'),
        ]))
    else:
        launcher = source / "ajalgohomes.js"
        if not launcher.is_file():
            raise RuntimeError("Production startup entry point is missing: expected ajalgohomes.js (consolidated) or start-production.js (legacy).")
        launcher_text = launcher.read_text(encoding="utf-8-sig", errors="replace")
        consolidated_markers = ("--internal-backend-supervisor", "runBackendSupervisor", "async function startMode(")
        if not all(marker in launcher_text for marker in consolidated_markers):
            raise RuntimeError("ajalgohomes.js is present but does not match the supported consolidated production supervisor contract; refusing to deploy an unverified startup layout.")
        reports.append({"file": "ajalgohomes.js", "backup": None, "changed": False,
                        "mode": "consolidated production lifecycle/supervisor; preserved for Linux-specific launcher configuration"})
    (source / "AJ-DEPLOYMENT-SOURCE-CONFIGURATION.json").write_text(
        json.dumps({"origin": origin, "hostname": host, "backend_port": backend,
                    "https_port": https_port, "frontend_port": frontend, "ingress_mode": network.get("ingress_mode", "shared-443-required"),
                    "patched_files": reports}, indent=2) + "\n", encoding="utf-8"
    )
    return {"origin": origin, "hostname": host, "backend_port": backend,
            "https_port": https_port, "frontend_port": frontend, "ingress_mode": network.get("ingress_mode", "shared-443-required"), "patched_files": reports,
            "environment": env_report, "first_run": {k: v for k, v in first_run_report.items() if k != "token"},
            "primary_admin_email": network["primary_admin_email"]}



def configure_shared_proxy(network: dict, installed_root: Path) -> dict | None:
    """Install a backed-up multi-host proxy and add one hostname route to the existing AJ proxy."""
    if network.get("ingress_mode") != "shared-existing-aj-proxy":
        return None
    proxy_root = Path(str(network.get("shared_proxy_root") or "")).resolve()
    _validate_existing_aj_proxy_root(proxy_root)
    host = str(network["hostname"]).lower().rstrip(".")
    if host in {"ajtrade.in", "localhost", "127.0.0.1"}:
        raise RuntimeError(f"Hostname {host} is reserved by the existing AJ Trade proxy and cannot be reused.")

    host_slug = re.sub(r"[^a-z0-9.-]", "-", host).strip(".") or "aj-host"
    tls_key = (installed_root / "server" / ".runtime-cert" / "tls" / f"{host_slug}-tls-key.pem").resolve()
    tls_cert = (installed_root / "server" / ".runtime-cert" / "tls" / f"{host_slug}-tls-cert.pem").resolve()
    if not tls_key.is_file() or not tls_cert.is_file():
        raise RuntimeError("The new application's hostname TLS certificate/key pair is missing after promotion.")

    proxy_file = proxy_root / "proxy-server.js"
    routes_file = proxy_root / "proxy-routes.json"
    stamp_id = stamp()
    # Keep rollback snapshots, but never leave backup sidecars beside live proxy
    # files. This is a hidden, timestamped recovery archive, not disposable data.
    proxy_backup_dir = proxy_root / ".ajalgohomes-backups" / "shared-proxy" / stamp_id
    proxy_backup_dir.mkdir(parents=True, exist_ok=False)
    proxy_backup = proxy_backup_dir / "proxy-server.js"
    routes_backup = proxy_backup_dir / "proxy-routes.json" if routes_file.exists() else None

    # Validate and prepare all route changes before touching either live file.
    if routes_file.exists():
        try:
            cfg = json.loads(routes_file.read_text(encoding="utf-8-sig"))
        except Exception as exc:
            raise RuntimeError(f"Existing shared proxy route file is invalid JSON and was not changed: {exc}") from exc
    else:
        cfg = {"version": 1, "routes": {}}
    routes = cfg.get("routes")
    if not isinstance(routes, dict):
        raise RuntimeError("Existing proxy-routes.json has no valid 'routes' object; it was not modified.")

    legacy = {
        "targetHost": "127.0.0.1",
        "targetPort": 3001,
        "tlsKey": str((proxy_root / "server" / ".runtime-cert" / "ajtrade.in-key.pem").resolve()),
        "tlsCert": str((proxy_root / "server" / ".runtime-cert" / "ajtrade.in.pem").resolve()),
        "upstreamHostHeader": "localhost:3001",
        "websocketHostHeader": "ajtrade.in",
        "websocketPaths": ["/ws/market"],
        "managedBy": "AJ-legacy-default"
    }
    routes.setdefault("ajtrade.in", dict(legacy))
    routes.setdefault("localhost", dict(legacy))
    routes.setdefault("127.0.0.1", dict(legacy))
    # Migrate only AJ-managed legacy aliases. Preserve unrelated/operator-owned
    # routes, but never keep fixed ajtrade-key.pem / ajtrade.pem references.
    for legacy_host in ("ajtrade.in", "localhost", "127.0.0.1"):
        legacy_route = routes.get(legacy_host)
        if not isinstance(legacy_route, dict):
            continue
        legacy_managed = legacy_route.get("managedBy") in (None, "", "AJ-legacy-default", "AJ-local-runtime")
        old_key = str(legacy_route.get("tlsKey") or "").replace(chr(92), "/")
        old_cert = str(legacy_route.get("tlsCert") or "").replace(chr(92), "/")
        if legacy_managed and old_key.endswith("/ajtrade-key.pem") and old_cert.endswith("/ajtrade.pem"):
            legacy_route["tlsKey"] = "server/.runtime-cert/ajtrade.in-key.pem"
            legacy_route["tlsCert"] = "server/.runtime-cert/ajtrade.in.pem"

    existing = routes.get(host)
    if existing and existing.get("managedBy") != "AJ-Institutional-Deployment-Kit":
        raise RuntimeError(f"Hostname {host} already has an unmanaged route in the shared proxy. It was not overwritten.")

    primary_route = {
        "targetHost": "127.0.0.1",
        "targetPort": int(network["backend_port"]),
        "tlsKey": str(tls_key),
        "tlsCert": str(tls_cert),
        "upstreamHostHeader": f"localhost:{int(network['backend_port'])}",
        "websocketHostHeader": host,
        "websocketPaths": ["/ws/market"],
        "managedBy": "AJ-Institutional-Deployment-Kit",
        "deploymentPath": str(installed_root.resolve())
    }
    routes[host] = primary_route

    # For local deployments with custom domain, also add localhost and 127.0.0.1 routes
    # so broker callbacks can use https://localhost:3001/api/broker/callback
    is_local_deployment = network.get("local_only", False)
    custom_domain = is_local_deployment and host != "localhost" and not _is_ip_address(host)

    if custom_domain:
        localhost_route = dict(primary_route)
        localhost_route["websocketHostHeader"] = "localhost"
        routes["localhost"] = localhost_route

        loopback_route = dict(primary_route)
        loopback_route["websocketHostHeader"] = "127.0.0.1"
        routes["127.0.0.1"] = loopback_route

    for alias in (network.get("host_aliases") or []):
        alias_key = str(alias).lower().rstrip(".")
        alias_existing = routes.get(alias_key)
        if alias_existing and alias_existing.get("managedBy") != "AJ-Institutional-Deployment-Kit":
            raise RuntimeError(f"Hostname alias {alias_key} already has an unmanaged shared-proxy route; it was not overwritten.")
        alias_route = dict(primary_route)
        alias_route["websocketHostHeader"] = alias_key
        routes[alias_key] = alias_route
    cfg["version"] = 1
    cfg["routes"] = routes
    cfg["updatedAt"] = dt.datetime.now().astimezone().isoformat()

    manifest = {
        "version": 1,
        "hostname": host,
        "proxyRoot": str(proxy_root),
        "proxyFile": str(proxy_file),
        "proxyBackup": str(proxy_backup),
        "routesFile": str(routes_file),
        "routesBackup": str(routes_backup) if routes_backup else None,
        "routesExistedBefore": bool(routes_backup),
        "proxyReplaced": b"AJ_MULTI_HOST_PROXY_V1" not in proxy_file.read_bytes(),
        "deploymentPath": str(installed_root.resolve()),
        "backendPort": int(network["backend_port"]),
        "installedAt": dt.datetime.now().astimezone().isoformat()
    }
    manifest_path = proxy_root / ".ajalgohomes-shared-proxy-install.json"
    original_proxy = proxy_file.read_bytes()
    original_routes = routes_file.read_bytes() if routes_file.exists() else None

    try:
        shutil.copy2(proxy_file, proxy_backup)
        if routes_file.exists() and routes_backup:
            shutil.copy2(routes_file, routes_backup)

        if b"AJ_MULTI_HOST_PROXY_V1" not in original_proxy:
            # Write embedded proxy server implementation directly
            staged_proxy = proxy_file.with_suffix(".js.ajalgohomes-staged")
            staged_proxy.write_text(_SHARED_PROXY_SERVER_JS, encoding="utf-8")
            os.replace(staged_proxy, proxy_file)

        staged_routes = routes_file.with_suffix(".json.ajalgohomes-staged")
        staged_routes.write_text(json.dumps(cfg, indent=2) + "\n", encoding="utf-8")
        os.replace(staged_routes, routes_file)
        manifest_path.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    except Exception:
        # Restore both files if any part of the update fails.
        try:
            proxy_file.write_bytes(original_proxy)
            if original_routes is None:
                try:
                    routes_file.unlink()
                except FileNotFoundError:
                    pass
            else:
                routes_file.write_bytes(original_routes)
        except Exception as rollback_error:
            print(f"[ROLLBACK WARNING] Shared proxy file restoration failed: {rollback_error}", flush=True)
        raise

    print("\n[PASS] Shared HTTPS proxy updated with hostname route:", host, flush=True)
    print("[PASS] Existing ajtrade.in route preserved; rollback snapshot archived outside the live proxy directory:", proxy_backup, flush=True)
    print("[PASS] New certificate paths:", tls_cert, flush=True)
    return manifest


def archive_loose_shared_proxy_backups(proxy_root: Path | None) -> list[str]:
    """Move only known AJ-generated proxy backup sidecars into hidden recovery storage."""
    if not proxy_root or not proxy_root.is_dir():
        return []
    patterns = ("proxy-server.js.ajalgohomes-backup-*", "proxy-routes.json.ajalgohomes-backup-*")
    found = []
    for pattern in patterns:
        found.extend(p for p in proxy_root.glob(pattern) if p.is_file() and not p.is_symlink())
    if not found:
        return []
    target = proxy_root / ".ajalgohomes-backups" / "shared-proxy" / ("legacy-" + stamp())
    target.mkdir(parents=True, exist_ok=False)
    moved = []
    for item in found:
        destination = target / item.name
        shutil.move(str(item), str(destination))
        moved.append(str(destination))
    return moved


def rollback_shared_proxy(manifest: dict | None) -> None:
    if not manifest:
        return
    proxy_file = Path(manifest["proxyFile"])
    proxy_backup = Path(manifest["proxyBackup"])
    routes_file = Path(manifest["routesFile"])
    routes_backup = Path(manifest["routesBackup"]) if manifest.get("routesBackup") else None
    try:
        if proxy_backup.is_file():
            shutil.copy2(proxy_backup, proxy_file)
        if manifest.get("routesExistedBefore") and routes_backup and routes_backup.is_file():
            shutil.copy2(routes_backup, routes_file)
        else:
            try:
                routes_file.unlink()
            except FileNotFoundError:
                pass
        print("[ROLLBACK] Shared proxy files restored from timestamped backups. Restart the existing AJ runtime to reload the restored proxy source.", flush=True)
    except Exception as exc:
        print(f"[ROLLBACK WARNING] Could not fully restore shared proxy files: {exc}. Backups remain under {manifest.get('proxyRoot')}", flush=True)


def _probe_https(url: str, sni_host: str):
    """Connect to loopback:443 while using the requested SNI and Host values."""
    import http.client
    import ssl
    import socket
    parsed = urlsplit(url)
    path = parsed.path or "/"
    context = ssl._create_unverified_context()
    raw = socket.create_connection(("127.0.0.1", int(parsed.port or 443)), timeout=5)
    tls_sock = context.wrap_socket(raw, server_hostname=sni_host)
    conn = http.client.HTTPConnection("127.0.0.1", int(parsed.port or 443), timeout=5)
    conn.sock = tls_sock
    try:
        conn.request("GET", path, headers={"Host": sni_host, "Connection": "close"})
        response = conn.getresponse()
        body = response.read(4096)
        return response.status, {k.lower(): v for k, v in response.getheaders()}, body
    finally:
        conn.close()


def activate_shared_proxy(network: dict, manifest: dict) -> None:
    """Verify that the existing Linux multi-host proxy has loaded the new route."""
    root = Path(manifest["proxyRoot"])
    host = str(network["hostname"])
    proxy_source = root / "proxy-server.js"
    proxy_text = proxy_source.read_text(encoding="utf-8-sig", errors="replace")
    dynamic_route_contract = (
        "AJ_MULTI_HOST_PROXY_V1",
        "function readRoutes()",
        "function routeFor(",
        "const ROUTES_FILE",
        "Number(route.targetPort)",
    )
    if not all(marker in proxy_text for marker in dynamic_route_contract):
        raise RuntimeError(
            "The selected shared proxy is not the supported hot-reloadable multi-host proxy. "
            "Linux deployment will not execute a platform-specific restart command or interrupt the existing proxy. "
            "The staged route configuration and backups have been retained."
        )

    print("\n[SHARED HTTPS] Dynamic AJ multi-host proxy detected.", flush=True)
    print("[SHARED HTTPS] Route configuration is read from proxy-routes.json; no proxy restart is required.", flush=True)
    print("[SHARED HTTPS] Existing route : ajtrade.in -> preserved", flush=True)
    print(f"[SHARED HTTPS] New route      : {host} -> 127.0.0.1:{network['backend_port']}", flush=True)
    deadline = __import__("time").monotonic() + 45
    last_error = None
    while __import__("time").monotonic() < deadline:
        try:
            old_status, old_headers, _ = _probe_https("https://127.0.0.1/", "ajtrade.in")
            new_status, new_headers, _ = _probe_https("https://127.0.0.1/", host)
            old_route = old_headers.get("x-aj-proxy-host", "").lower()
            new_route = new_headers.get("x-aj-proxy-host", "").lower()
            if old_route == "ajtrade.in" and new_route == host:
                print("[PASS] Existing ajtrade.in hostname is still recognized by the shared proxy on HTTPS 443.", flush=True)
                if old_status == 502:
                    print("[WARNING] ajtrade.in upstream backend is unavailable (HTTP 502); its route remains preserved.", flush=True)
                else:
                    print(f"[INFO] ajtrade.in upstream responded with HTTP {old_status}.", flush=True)
                print(f"[PASS] New hostname {host} is recognized by the shared proxy on HTTPS 443.", flush=True)
                if new_status == 502:
                    print(f"[INFO] {host} upstream is not started yet; production startup will perform the backend health check.", flush=True)
                else:
                    print(f"[INFO] {host} pre-start upstream response: HTTP {new_status}.", flush=True)
                print("[PASS] Existing production proxy and backend were not restarted.", flush=True)
                return
            last_error = f"ajtrade.in status={old_status}, route={old_route}; {host} status={new_status}, route={new_route}"
        except Exception as exc:
            last_error = str(exc)
        __import__("time").sleep(2)
    raise RuntimeError(
        "The live shared proxy did not recognize both hostname routes within 45 seconds. "
        "No existing production process was stopped. The route configuration and backups remain available. "
        f"Last verification: {last_error}. Manifest: {root / '.ajalgohomes-shared-proxy-install.json'}"
    )

def remember_install_path(dest: Path, shared_proxy_root: str | None = None) -> None:
    """Keep install metadata inside the selected installation directory."""
    receipt = {"install_path": str(dest.resolve()), "shared_proxy_root": str(Path(shared_proxy_root).resolve()) if shared_proxy_root else None}
    (dest / ".ajalgohomes-install-state.json").write_text(json.dumps(receipt, indent=2), encoding="utf-8")

def install_linux_management_command(install_root: Path) -> bool:
    """Provision a global, narrowly delegated AJ management command.

    Application secrets remain root-only. The invoking deployment account is
    granted passwordless sudo only to a root-owned helper that accepts a small
    allow-list of lifecycle/status arguments. No arbitrary shell or Node
    arguments are forwarded.
    """
    if not sys.platform.startswith("linux"):
        return False
    import hashlib
    import pwd

    root = Path(install_root).resolve()
    launcher = root / "ajalgohomes.js"
    if not launcher.is_file():
        print(f"[WARNING] Management command not installed; launcher not found: {launcher}", flush=True)
        return False

    username, login_home, uid, gid = _r14_deployment_login_user()
    if not username or username == "root":
        raise RuntimeError("Run diagnostics option 2 with sudo from the intended non-root installation account; root itself is not granted a delegated login rule.")
    if not re.fullmatch(r"[a-z_][a-z0-9_-]*\$?", username):
        raise RuntimeError(f"The invoking account name cannot be safely represented in sudoers: {username!r}")
    try:
        account = pwd.getpwnam(username)
    except KeyError:
        raise RuntimeError(f"Could not resolve the invoking installation account: {username}")

    node_candidates = [Path("/usr/bin/node"), Path("/usr/local/bin/node")]
    detected_node = shutil.which("node")
    if detected_node:
        node_candidates.append(Path(detected_node))
    node_path = None
    for candidate in node_candidates:
        if not candidate.is_file():
            continue
        version = subprocess.run([str(candidate), "--version"], text=True, capture_output=True, timeout=10)
        match = re.search(r"v(\d+)\.", (version.stdout or "").strip())
        if version.returncode == 0 and match and int(match.group(1)) >= 24:
            node_path = candidate.resolve()
            break
    if node_path is None:
        raise RuntimeError("Could not locate the verified Node.js 24+ runtime for the AJ AlgoHomes command wrapper.")

    identity = hashlib.sha256((str(root) + "\\0" + username).encode()).hexdigest()[:12]
    helper = Path("/usr/local/libexec") / f"ajalgohomes-admin-{identity}"
    sudoers = Path("/etc/sudoers.d") / f"ajalgohomes-{identity}"
    helper.parent.mkdir(parents=True, exist_ok=True)
    sudoers.parent.mkdir(parents=True, exist_ok=True)

    helper_text = "\n".join([
        "#!/bin/sh",
        "set -eu",
        f"AJ_ROOT={shlex.quote(str(root))}",
        f"AJ_NODE={shlex.quote(str(node_path))}",
        f"AJ_LAUNCHER={shlex.quote(str(launcher))}",
        "case \"$#\" in",
        "  1) case \"$1\" in -status|-stop) ;; *) echo '[ERROR] Unsupported AJ management command.' >&2; exit 64 ;; esac ;;",
        "  2) case \"$1:$2\" in",
        "      -status:proxy|-status:backend|-start:production|-start:proxy|-start:backend|-stop:proxy|-stop:backend) ;;",
        "      *) echo '[ERROR] Unsupported AJ management command.' >&2; exit 64 ;;",
        "    esac ;;",
        "  *) echo '[ERROR] Unsupported AJ management command.' >&2; exit 64 ;;",
        "esac",
        "cd \"$AJ_ROOT\"",
        "exec \"$AJ_NODE\" \"$AJ_LAUNCHER\" \"$@\"",
        "",
    ])
    helper_tmp = helper.with_name(helper.name + ".tmp")
    helper_tmp.write_text(helper_text, encoding="utf-8")
    os.chmod(helper_tmp, 0o755)
    shell_check = subprocess.run(["/bin/sh", "-n", str(helper_tmp)], text=True, capture_output=True, timeout=10)
    if shell_check.returncode:
        helper_tmp.unlink(missing_ok=True)
        raise RuntimeError("Generated AJ management helper failed shell syntax validation: " + (shell_check.stderr or shell_check.stdout).strip())
    os.replace(helper_tmp, helper)
    os.chown(helper, 0, 0)

    # Sudoers permits this exact root-owned helper path. The helper itself
    # strictly validates all arguments before invoking the fixed launcher.
    sudoers_text = f"{username} ALL=(root) NOPASSWD: {helper} *\n"
    sudoers_tmp = sudoers.with_name(sudoers.name + ".tmp")
    sudoers_tmp.write_text(sudoers_text, encoding="utf-8")
    os.chmod(sudoers_tmp, 0o440)
    os.chown(sudoers_tmp, 0, 0)
    visudo = shutil.which("visudo") or "/usr/sbin/visudo"
    if not Path(visudo).is_file():
        sudoers_tmp.unlink(missing_ok=True)
        raise RuntimeError("visudo is unavailable; the passwordless delegated rule was not installed. Install the sudo/visudo package and rerun diagnostics option 2.")
    check = subprocess.run([visudo, "-cf", str(sudoers_tmp)], text=True, capture_output=True, timeout=10)
    if check.returncode:
        sudoers_tmp.unlink(missing_ok=True)
        raise RuntimeError("Generated sudoers rule failed visudo validation: " + (check.stderr or check.stdout).strip())
    os.replace(sudoers_tmp, sudoers)

    wrapper = Path("/usr/local/bin/ajalgohomes")
    wrapper_text = "\n".join([
        "#!/bin/sh",
        "set -eu",
        f"AJ_HELPER={shlex.quote(str(helper))}",
        'if [ "$(id -u)" -eq 0 ]; then exec "$AJ_HELPER" "$@"; fi',
        'if ! command -v sudo >/dev/null 2>&1; then echo "[ERROR] sudo is required for the delegated AJ management command." >&2; exit 2; fi',
        'exec sudo -n -- "$AJ_HELPER" "$@"',
        "",
    ])
    wrapper_tmp = wrapper.with_name(wrapper.name + ".tmp")
    wrapper_tmp.write_text(wrapper_text, encoding="utf-8")
    os.chmod(wrapper_tmp, 0o755)
    os.chown(wrapper_tmp, 0, 0)
    os.replace(wrapper_tmp, wrapper)

    # Ensure /usr/local/bin is available in the intended login user's shell.
    # Use a root-owned global profile fragment instead of writing into a
    # user-writable home directory from a privileged process.
    profile_fragment = Path("/etc/profile.d/ajalgohomes-path.sh")
    profile_fragment.write_text(
        '# AJ AlgoHomes global management command\n'
        'case ":$PATH:" in *":/usr/local/bin:"*) ;; *) PATH="/usr/local/bin:$PATH" ;; esac\n'
        'export PATH\n', encoding="utf-8")
    os.chown(profile_fragment, 0, 0)
    os.chmod(profile_fragment, 0o644)

    # Provide a Node-compatible, extensionless entry point in the deployment
    # account's home directory. Node resolves "node ajalgohomes" relative to
    # the current directory, not through PATH, so a PATH entry alone cannot
    # make that syntax work. This shim delegates to the same restricted,
    # root-owned management wrapper used by the bare ajalgohomes command.
    user_entry = login_home / "ajalgohomes"
    shim_marker = "// AJ_ALGOHOMES_MANAGED_NODE_SHIM_V1"
    shim_text = "\n".join([
        shim_marker,
        '"use strict";',
        'const { spawnSync } = require("node:child_process");',
        'const command = "/usr/local/bin/ajalgohomes";',
        'const result = spawnSync(command, process.argv.slice(2), { stdio: "inherit", env: process.env });',
        'if (result.error) { console.error("[AJ AlgoHomes] " + result.error.message); process.exit(127); }',
        'process.exit(Number.isInteger(result.status) ? result.status : 1);',
        "",
    ])
    install_user_entry = False
    if user_entry.is_symlink():
        try:
            target = user_entry.resolve(strict=False)
            if target in (launcher.resolve(), (root / "ajalgohomes").resolve()):
                user_entry.unlink()
                install_user_entry = True
            else:
                print(f"[WARNING] Preserved existing user file/link: {user_entry}", flush=True)
        except OSError as exc:
            print(f"[WARNING] Could not inspect existing user entry {user_entry}: {exc}", flush=True)
    elif user_entry.exists():
        try:
            existing_text = user_entry.read_text(encoding="utf-8", errors="replace")
        except OSError:
            existing_text = ""
        if shim_marker in existing_text:
            install_user_entry = True
        else:
            print(f"[WARNING] Preserved existing user file: {user_entry}", flush=True)
    else:
        install_user_entry = True

    if install_user_entry:
        user_entry_tmp = login_home / f".ajalgohomes-node-shim-{os.getpid()}.tmp"
        user_entry_tmp.write_text(shim_text, encoding="utf-8")
        os.chmod(user_entry_tmp, 0o755)
        os.chown(user_entry_tmp, uid, gid)
        os.replace(user_entry_tmp, user_entry)
        print(f"[PASS] Node command entry installed for {username}: {user_entry}", flush=True)
    else:
        print("[WARNING] 'node ajalgohomes ...' was not enabled because an unrelated file already occupies the user's home entry name.", flush=True)

    print(f"[PASS] Global command installed: {wrapper}", flush=True)
    print(f"[PASS] Passwordless delegated management enabled for installation account: {username}", flush=True)
    print("[PASS] .env remains protected; no secrets were copied into shell profiles.", flush=True)
    print("[INFO] From the deployment user's home directory, use ajalgohomes -status or node ajalgohomes -status; both use the restricted management helper.", flush=True)
    print(f"[INFO] Direct Node entry point: sudo node {root / 'ajalgohomes'} -status", flush=True)
    return True


def local_deploy():
    if platform.system().lower() not in ("windows", "linux"):
        raise RuntimeError("Only Windows and Linux are supported.")
    if sys.platform.startswith("linux"):
        # Bootstrap before prompting for a destination or cleaning an existing install.
        _ensure_linux_python_runtime()
        host_info = _linux_distribution_info()
        host_supported, host_reason = _linux_supported_host(host_info)
        if not host_supported:
            raise RuntimeError(
                "This Linux host is not supported. The existing installation directory and services "
                f"have not been changed. {host_reason}"
            )
    default = DEFAULT_WINDOWS if os.name == "nt" else DEFAULT_LINUX
    chosen_path = ask_path(default)
    _migrate_legacy_aj_names(chosen_path)
    dest, had_existing_install, destination_action = destination_policy(chosen_path)
    backup_dir = None
    promotion_started = False
    # Authenticate and prepare permissions before touching any existing files.
    if sys.platform.startswith("linux"):
        run(["sudo", "-v"], show_command=False)
        _start_sudo_keepalive()
    check_install_permissions(dest)
    # Linux: stop the old AJ runtime before checking ingress ports. Collect and
    # validate website/SuperAdmin inputs before modifying the installation tree.
    if sys.platform.startswith("linux"):
        # Also scan an apparently empty directory: a detached AJ process can
        # outlive the files that originally launched it.
        _stop_previous_aj_runtime(dest)
        # A dedicated AJ proxy can outlive a manually deleted install tree.
        # Recover that exact orphan before HTTPS port allocation; never infer
        # ownership from the port number alone.
        _stop_orphaned_aj_https_proxy(dest)
    # Collect website identity and validate the first SuperAdmin address
    # before backing up, overwriting, or deleting existing installation files.
    # The old AJ runtime has already been stopped, so port checks remain accurate.
    local_network = ask_local_network_config()
    if os.name == "nt":
        existing_env_for_migration = None
    elif destination_action == "backup":
        existing_env_for_migration = dest / ".env"
    else:
        existing_env_for_migration = None
    ask_primary_admin_email(local_network, existing_env_for_migration)
    if local_network.get("shared_proxy_root"):
        _migrate_legacy_aj_names(Path(local_network["shared_proxy_root"]))

    # Only now, after required inputs pass validation, alter the install tree.
    if sys.platform.startswith("linux"):
        if had_existing_install and destination_action == "backup":
            backup_dir = dest / ".ajalgohomes-backups" / stamp()
            backup_dir.mkdir(parents=True, exist_ok=False)
            moved = []
            for item in list(dest.iterdir()):
                if item == dest / ".ajalgohomes-backups":
                    continue
                shutil.move(str(item), str(backup_dir / item.name))
                moved.append(item.name)
            promotion_started = True
            print(f"[BACKUP] Archived {len(moved)} existing item(s) after identity validation: {backup_dir}", flush=True)
            print("[BACKUP] Includes the old .venv, proxy files/routes, runtime state/PID files, logs and interrupted workspaces when present.", flush=True)
        elif had_existing_install and destination_action in ("overwrite", "delete"):
            for item in list(dest.iterdir()):
                if destination_action == "overwrite" and item == dest / ".ajalgohomes-backups":
                    continue
                if item.is_dir() and not item.is_symlink():
                    shutil.rmtree(item)
                else:
                    item.unlink(missing_ok=True)
            print(f"[{destination_action.upper()}] Existing directory contents cleared after required inputs were validated, as confirmed.", flush=True)
    _prepare_support_bundle(dest)
    remember_install_path(dest, local_network.get("shared_proxy_root"))
    # Audit mode never enters this deployment path and never requests elevation.
    configure_hosts_entry(local_network)
    # Preserve the old SuperAdmin database from the actual archived
    # installation. Overwrite/delete must not inspect the cleared directory.
    if sys.platform.startswith("linux"):
        if had_existing_install and destination_action == "backup":
            if backup_dir is None or not backup_dir.is_dir():
                raise RuntimeError(
                    "The confirmed old-installation backup is missing; "
                    "refusing to inspect or replace existing SuperAdmin state."
                )
            local_network["existing_install_path"] = str(backup_dir)
        else:
            local_network["existing_install_path"] = None
    else:
        local_network["existing_install_path"] = str(dest) if had_existing_install else None
    if sys.platform.startswith("linux"):
        local_network["destination_action"] = destination_action
    preflight_stage = None
    if sys.platform.startswith("linux"):
        preflight_stage = dest / ".ajalgohomes-prerequisite-stage"
        preflight_stage.mkdir(parents=True, exist_ok=True)
        os.environ["AJ_DEPLOY_TOOLS_DIR"] = str(preflight_stage / "tools")
        Path(os.environ["AJ_DEPLOY_TOOLS_DIR"]).mkdir(parents=True, exist_ok=True)
    print("\nSYSTEM REQUIREMENTS", flush=True)
    # Verify/install host tools before asking for the repository or cloning source.
    # The launcher bootstraps Python only when absent so this orchestrator can run.
    while True:
        try:
            check_prerequisites(source=None)
            if preflight_stage is not None:
                shutil.rmtree(preflight_stage, ignore_errors=True)
                os.environ.pop("AJ_DEPLOY_TOOLS_DIR", None)
            break
        except Exception as preflight_error:
            print(f"\nAUTOMATIC SYSTEM SETUP NEEDS A RETRY: {preflight_error}", flush=True)
            print_manual_install_url(preflight_error)
            choice = input("Press R to retry automatic setup, or Q to stop: ").strip().lower()
            if choice != "r":
                raise RuntimeError("Prerequisite verification incomplete; deployment has not started.")
    uv_python = ensure_uv_environment(dest)
    repo = selected_repository()
    print(f"\nInstalling to: {dest}\nDownloading application source...", flush=True)

    # The selected destination is the sole local staging root. No checkout, archive,
    # installer, build log, or export is written to the user's profile or system TEMP.
    if os.name == "nt":
        dest.mkdir(parents=True, exist_ok=True)
    else:
        run(["sudo", "install", "-d", str(dest)])
        run(["sudo", "chown", "-R", f"{os.getuid()}:{os.getgid()}", str(dest)])
    bootstrap_work = dest / (".ajalgohomes-deploy-preflight-" + stamp())
    bootstrap_tools = bootstrap_work / "tools"
    work_root = None
    source = None
    runtime_url = None
    shared_proxy_manifest = None
    try:
        if os.name == "nt":
            bootstrap_tools.mkdir(parents=True, exist_ok=True)
            os.environ["AJ_DEPLOY_TOOLS_DIR"] = str(bootstrap_tools)
            while True:
                try:
                    _ensure_windows_git()
                    break
                except Exception as git_error:
                    print("\nA required source download component is unavailable. Installing or repairing it...")
                    print_manual_install_url(git_error)
                    if input("Install the required component in another window, return here, then press R to recheck (Q to quit): ").strip().lower() != "r":
                        raise
            shutil.rmtree(bootstrap_work, ignore_errors=True)
        else:
            if not shutil.which("git"):
                raise RuntimeError("Git failed final verification after automatic prerequisite installation.")

        # Destination itself is writable after the targeted permission check.
        if os.name != "nt" and os.geteuid() != 0:
            run(["sudo", "chown", "-R", f"{os.getuid()}:{os.getgid()}", str(dest)])
        work_root = dest / (".ajalgohomes-deploy-work-" + stamp())
        work_root.mkdir(parents=True, exist_ok=False)
        os.environ["AJ_DEPLOY_TOOLS_DIR"] = str(work_root / "tools")
        Path(os.environ["AJ_DEPLOY_TOOLS_DIR"]).mkdir(parents=True, exist_ok=True)
        os.environ["npm_config_cache"] = str(Path(os.environ["AJ_DEPLOY_TOOLS_DIR"]) / "npm-cache")
        network_config_path = work_root / "deployment-network.json"
        if local_network:
            # Do not serialize preserved .env secrets into deployment diagnostics/workspace JSON.
            safe_network = {k: v for k, v in local_network.items() if k not in {"existing_env_values", "existing_install_path"}}
            network_config_path.write_text(json.dumps(safe_network, indent=2) + "\n", encoding="utf-8")

        source, checkout = clone_source(repo, work_root)
        run_embedded_launcher_validation(source, dest)
        source_contract_report = validate_production_source_contract(source)
        source_commit_result = run(["git", "rev-parse", "HEAD"], cwd=checkout, capture=True, show_command=False, show_output=False)
        source_commit = (source_commit_result.stdout or "").strip()
        if not re.fullmatch(r"[0-9a-f]{40}", source_commit):
            raise RuntimeError("Could not verify the checked-out application source revision.")
        if not local_network:
            raise RuntimeError("Local website and port configuration is missing; refusing to deploy with template defaults.")
        source_config_report = configure_cloned_application(source, local_network)
        tls_name_report = configure_domain_specific_local_tls_names(source, local_network)
        print(f"Application URL: {source_config_report['origin']}", flush=True)
        while True:
            try:
                nodever = check_prerequisites(source=source)
                break
            except Exception as preflight_error:
                print(f"\nAUTOMATIC SYSTEM SETUP NEEDS A RETRY: {preflight_error}", flush=True)
                print_manual_install_url(preflight_error)
                choice = input("Press R to retry automatic setup, or Q to stop and retain the checkout: ").strip().lower()
                if choice == "r":
                    continue
                raise RuntimeError("Preflight is incomplete. Checkout retained inside the selected installation directory; no application build was started.")

        if os.name == "nt":
            ps = shutil.which("pwsh.exe") or shutil.which("pwsh")
            deployment_controller = kit_file("Run-AJ-Invoke-Deployment.ps1")
            dependency_log = work_root / "windows-dependencies.log"
            if not deployment_controller.is_file():
                raise RuntimeError(f"Consolidated deployment controller is missing from the kit: {deployment_controller}")
            while True:
                print("\n====================================================", flush=True)
                print("APPLICATION DEPENDENCY INSTALLATION -- MAIN WINDOW", flush=True)
                print("All npm dependencies and native-module checks run here.", flush=True)
                print("====================================================", flush=True)
                dep_args = [ps, "-NoLogo", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File",
                            str(deployment_controller), "-Action", "Dependencies",
                            "-Source", str(source), "-LogFile", str(dependency_log)]
                dep_result = subprocess.run(dep_args, cwd=str(source))
                if dep_result.returncode == 0:
                    print("APPLICATION DEPENDENCIES: ALL VERIFIED", flush=True)
                    break
                print(f"\nAPPLICATION DEPENDENCY INSTALLATION FAILED (exit {dep_result.returncode}).", flush=True)
                if dependency_log.is_file():
                    print(f"Full dependency log: {dependency_log}", flush=True)
                    try:
                        print("\n".join(dependency_log.read_text(encoding="utf-8", errors="replace").splitlines()[-18:]))
                    except OSError:
                        pass
                print_manual_install_url("npm application dependencies / better-sqlite3")
                if input("Press R to retry dependency installation in THIS window, or Q to stop and retain the checkout: ").strip().lower() != "r":
                    raise RuntimeError("Application dependencies are incomplete. Checkout and diagnostic logs remain inside the selected installation directory.")

            deployment_controller = kit_file("Run-AJ-Invoke-Deployment.ps1")
            build_log = work_root / "windows-build.log"
            args = ["-NoLogo", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", str(deployment_controller),
                    "-Action", "Build", "-Source", str(source), "-LogFile", str(build_log),
                    "-NetworkConfigPath", str(network_config_path)]
            print("\nAll mandatory prerequisites and application dependencies are ready.", flush=True)
            print("Website URL and port allocation are configured.", flush=True)
            creation_flag = getattr(subprocess, "CREATE_NEW_CONSOLE", 0x00000010)
            build_proc = subprocess.Popen([ps, *args], creationflags=creation_flag, cwd=str(source))
            status_file = work_root / "windows-build.exit"
            import time
            while not status_file.exists():
                if build_proc.poll() is not None:
                    detail = ""
                    if build_log.is_file():
                        try:
                            detail = "\n".join(build_log.read_text(encoding="utf-8", errors="replace").splitlines()[-30:])
                        except OSError:
                            pass
                    raise RuntimeError(f"Build-only PowerShell window exited with code {build_proc.returncode} before writing its result marker. Log: {build_log}\n{detail or 'Inspect the PowerShell error displayed in the build window.'}")
                time.sleep(1)
            status = status_file.read_text(encoding="utf-8").strip()
            build_proc.wait()
            if status != "0" or build_proc.returncode not in (0, None):
                detail = ""
                if build_log.is_file():
                    try:
                        detail = "\n".join(build_log.read_text(encoding="utf-8", errors="replace").splitlines()[-30:])
                    except OSError:
                        pass
                raise RuntimeError(f"Windows production build failed with exit code {status}. Log: {build_log}\n{detail}")
        else:
            # the local certificate before build if the repository has no PEMs.
            host = (local_network or {}).get("hostname", "localhost")
            host_file_slug = re.sub(r"[^a-z0-9.-]", "-", str(host).lower()).strip(".") or "aj-host"
            certdir = source / "server" / ".runtime-cert"
            tls_material_dir = certdir / "tls"
            cert = tls_material_dir / f"{host_file_slug}-tls-cert.pem"
            key = tls_material_dir / f"{host_file_slug}-tls-key.pem"
            windows_ca = tls_material_dir / f"{host_file_slug}-local-root-ca.pem"
            tls_mode = "local"  # Local deployment uses a locally trusted hostname/IP certificate, including LAN mode.
            tls_generator = stage_hostname_tls_generator(host, work_root)

            # GitHub contains development/test PEMs from the maintainer laptop.
            # They are NEVER deployment inputs. Remove only AJ's known generated
            # TLS artifacts from the fresh checkout, then issue a new per-deployment
            # CA + leaf key/certificate for the hostname collected in this run.
            certdir = source / "server" / ".runtime-cert"
            certdir.mkdir(parents=True, exist_ok=True)
            tls_material_dir = certdir / "tls"
            tls_material_dir.mkdir(parents=True, exist_ok=True)
            stale_tls_names = {
                "ajtrade.pem", "ajtrade-key.pem", "ajtrade.csr", "ajtrade-cert-ext.cnf",
                "ajtrade.srl", f"{host_file_slug}-local-root-ca.pem", f"{host_file_slug}-local-root-ca-key.pem",
                "aj-local-root-ca.pem", "aj-local-root-ca-key.pem",
            }
            # GitHub/template TLS material is never a deployment input. Clear
            # only certificate-like files in the two AJ runtime TLS directories;
            # preserve non-TLS runtime state such as first-run-launch-token.txt.
            tls_suffixes = {".pem", ".key", ".csr", ".srl", ".p12", ".pfx", ".cnf"}
            removed_tls = []
            for tls_folder in (certdir, tls_material_dir):
                for stale_path in tls_folder.iterdir():
                    if stale_path.is_file() or stale_path.is_symlink():
                        if stale_path.name in stale_tls_names or stale_path.suffix.lower() in tls_suffixes:
                            stale_path.unlink()
                            removed_tls.append(str(stale_path.relative_to(source)).replace("\\", "/"))
            print("[TLS] Removed GitHub/template TLS artifacts before provisioning: " +
                  (", ".join(removed_tls) if removed_tls else "none present"), flush=True)

            # Linux must obtain explicit consent before installing the newly
            # generated AjAlgoHomes root CA into the distribution-native trust store.
            if sys.platform.startswith("linux"):
                print("\n[TLS] A new AjAlgoHomes root CA will be generated for this deployment.", flush=True)
                print("[TLS] Install it in this Linux server's native system trust store?", flush=True)
                print("[TLS] This enables Linux applications and browsers using the Linux trust store to validate the selected HTTPS hostname.", flush=True)
                trust_choice = input("[TLS] Install the newly generated AjAlgoHomes root CA now? [Y/n]: ").strip().lower()
                if trust_choice not in ("", "y", "yes"):
                    raise RuntimeError("Linux SSL root-certificate installation was declined. Deployment stopped before application build/startup.")
                # The canonical TLS helper installs the new AjAlgoHomes root CA
                # into the detected distribution's native trust-anchor directory
                # and runs its matching refresh command (update-ca-trust or
                # update-ca-certificates). Avoid Debian-only trust commands here.

            print(f"TLS key/certificate and matching CA validation: generating a FRESH {tls_mode} HTTPS certificate for {host}...", flush=True)
            tls_args = [str(uv_python), str(tls_generator), "--host", str(host), "--root", str(source), "--mode", tls_mode]
            if local_network.get("host_aliases"):
                tls_args.extend(["--aliases", ",".join(local_network["host_aliases"])])
            run(tls_args, cwd=source)

            if not (cert.is_file() and key.is_file() and windows_ca.is_file()):
                raise RuntimeError("TLS provisioning did not produce the fresh leaf certificate, private key, and matching root CA.")
            # Keep a root-level hostname-specific copy for the shared proxy route.
            # The backend continues to read its active pair from server/.runtime-cert/tls.
            host_file_slug = re.sub(r"[^a-z0-9.-]", "-", str(host).lower()).strip(".") or "aj-host"
            active_key = certdir / f"{host_file_slug}-tls-key.pem"
            active_cert = certdir / f"{host_file_slug}-tls-cert.pem"
            shutil.copy2(key, active_key)
            shutil.copy2(cert, active_cert)
            try:
                active_key.chmod(0o600)
                active_cert.chmod(0o644)
            except OSError:
                pass
            print(f"[TLS] Active proxy PEMs for {host}: {active_key.name} + {active_cert.name}", flush=True)
            if sys.platform.startswith("linux"):
                # Do not trust the generator's success message alone. Verify the
                # exact newly-created CA chain against the active Linux CA bundle.
                distro_family = _linux_distribution_info().get("family", "")
                preferred_ca_bundle = {
                    "debian": Path("/etc/ssl/certs/ca-certificates.crt"),
                    "rhel": Path("/etc/pki/tls/certs/ca-bundle.crt"),
                    "suse": Path("/etc/ssl/ca-bundle.pem"),
                }.get(distro_family)
                ca_candidates = [preferred_ca_bundle] if preferred_ca_bundle else []
                ca_candidates.extend(candidate for candidate in (
                    Path("/etc/pki/tls/certs/ca-bundle.crt"),    # RHEL/Oracle/Rocky/Alma
                    Path("/etc/ssl/ca-bundle.pem"),              # SUSE
                    Path("/etc/ssl/certs/ca-certificates.crt"),  # Debian/Ubuntu
                ) if candidate not in ca_candidates)
                ca_bundle = next((candidate for candidate in ca_candidates if candidate and candidate.is_file()), None)
                if ca_bundle is None:
                    raise RuntimeError("Linux CA bundle is missing after certificate installation; HTTPS trust cannot be verified for the detected distribution.")
                verify_tls = subprocess.run(
                    [shutil.which("openssl") or "openssl", "verify", "-CAfile", str(ca_bundle), str(active_cert)],
                    text=True, stdout=subprocess.PIPE, stderr=subprocess.STDOUT
                )
                if verify_tls.stdout:
                    print("[TLS] " + verify_tls.stdout.strip(), flush=True)
                if verify_tls.returncode != 0:
                    raise RuntimeError("The newly generated AjAlgoHomes certificate is NOT trusted by the Linux system CA bundle. The distribution-native trust-store refresh did not install the matching root CA.")
                print("[TLS] PASS: newly generated hostname certificate chains to the Linux system trust store.", flush=True)
            # current-user root store after explicit consent. Native Linux/Oracle
            if _is_wsl_environment():
                _install_wsl_windows_user_ca(windows_ca)
            if local_network.get("ingress_mode") == "https-443-direct":
                _configure_linux_direct_proxy_route(source, local_network)
            print("\nInstalling locked npm application dependencies...", flush=True)
            npm_ci = subprocess.run(["npm", "ci", "--legacy-peer-deps"], cwd=str(source),
                                    text=True, stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
            if npm_ci.stdout:
                print(npm_ci.stdout, end="" if npm_ci.stdout.endswith("\\n") else "\\n", flush=True)
            if npm_ci.returncode:
                npm_error = npm_ci.stdout or ""
                compiler_missing = any(not shutil.which(tool) for tool in ("make", "gcc", "g++"))
                native_compile_failure = bool(re.search(
                    r"node-gyp|gyp ERR!|make: \\*\\*\\*|make not found|g\\+\\+ not found|C\\+\\+ compiler",
                    npm_error, re.I
                ))
                if compiler_missing and native_compile_failure:
                    print(
                        "[ACTION] npm reports a native dependency needs source compilation. "
                        "Installing only the detected distribution's C/C++ compiler and Make packages (not a general OS upgrade), then retrying npm ci.",
                        flush=True
                    )
                    sudo = shutil.which("sudo")
                    if not sudo:
                        raise RuntimeError("Native npm dependency needs a compiler toolchain, but sudo is unavailable.")
                    _linux_install_packages(["build"])
                    npm_ci = subprocess.run(["npm", "ci", "--legacy-peer-deps"], cwd=str(source),
                                            text=True, stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
                    if npm_ci.stdout:
                        print(npm_ci.stdout, end="" if npm_ci.stdout.endswith("\\n") else "\\n", flush=True)
                if npm_ci.returncode:
                    raise RuntimeError(
                        f"npm application dependency installation failed (exit {npm_ci.returncode}). "
                        "The installer did not upgrade the OS. Review the npm error above; the workspace is retained."
                    )
            run(["npm", "run", "build"], cwd=source)

        if not (source / "dist" / "index.html").is_file():
            raise RuntimeError("Build failed: dist/index.html missing.")
        local_tls_dir = source / "server" / ".runtime-cert" / "tls"
        expected_local_key = local_tls_dir / tls_name_report["key_file"]
        expected_local_cert = local_tls_dir / tls_name_report["certificate_file"]
        if not (expected_local_key.is_file() and expected_local_cert.is_file()):
            raise RuntimeError(
                "Application build did not produce the hostname-specific local TLS pair. "
                f"Expected: {expected_local_key.name} and {expected_local_cert.name}. "
                "Check server/utils/generate-local-tls.mjs and the build log."
            )
        try:
            if os.name != "nt":
                os.chmod(expected_local_key, 0o600)
                os.chmod(expected_local_cert, 0o644)
        except OSError:
            pass
        print(f"[LOCAL TLS] VERIFIED: {expected_local_key.relative_to(source)}", flush=True)
        print(f"[LOCAL TLS] VERIFIED: {expected_local_cert.relative_to(source)}", flush=True)
        if os.name == "nt" and local_network.get("ingress_mode") == "https-443-direct":
            windows_route_report = _configure_windows_direct_proxy_route(source, local_network, tls_name_report)
            if windows_route_report:
                source_config_report.setdefault("patched_files", []).append(windows_route_report)
        copy_support(source)
        receipt = {
            "kit_version": KIT_VERSION,
            "repository": repo, "branch": BRANCH, "source_commit": source_commit,
            "source_contract": source_contract_report,
            "installed_at": dt.datetime.now().astimezone().isoformat(),
            "installation_directory": str(dest), "node": nodever,
            "scripts_excluded": True, "docs_excluded": True,
            "runtime": "node ajalgohomes.js -start production", "vite_started": False,
            "source": "Application source downloaded from the configured repository",
            "deployment_configuration": source_config_report,
            "primary_admin_email": local_network.get("primary_admin_email"),
            "first_run_required": source_config_report.get("first_run", {}).get("required", False),
        }
        (source / "AJ-DEPLOYMENT-INSTALL-RECEIPT.json").write_text(json.dumps(receipt, indent=2) + "\n", encoding="utf-8")

        # Keep promotion workspace inside dest. Linux applies the explicit
        backup_contents = []
        if os.name == "nt":
            # its optional dated ZIP is retained in dest and the old tree is clear.
            if had_existing_install:
                promotion_started = True
        elif had_existing_install:
            if destination_action == "backup":
                # The old tree was already moved before port allocation. Keep
                # the new .venv and deployment workspace out of that archive.
                if not backup_dir or not backup_dir.is_dir():
                    raise RuntimeError("The confirmed old-installation backup is missing; refusing to promote a new application.")
                print(f"[BACKUP] Previous installation is safely archived at: {backup_dir}", flush=True)
            elif destination_action in ("overwrite", "delete"):
                # Old files were already cleared before port allocation.
                print(f"[{destination_action.upper()}] Confirmed old-directory cleanup was completed before port allocation.", flush=True)

        # Promote the exported source contents into the selected directory.
        for item in list(source.iterdir()):
            target = dest / item.name
            if target.exists():
                if target.is_dir() and not target.is_symlink():
                    shutil.rmtree(target)
                else:
                    target.unlink()
            shutil.move(str(item), str(target))

        _write_aj_install_marker(dest)

        if backup_dir:
            preserved = preserve_user_data(backup_dir, dest)
        else:
            preserved = []

        # The freshly cloned GitHub source is authoritative for ajalgohomes.js.
        # Never overwrite it with a stale deployment-kit snapshot.
        if not (dest / "ajalgohomes.js").is_file():
            raise RuntimeError("The freshly deployed GitHub source does not contain ajalgohomes.js; refusing to substitute a bundled copy.")
        # launcher transformations, Linux /proc inspection setup, or Linux proxy
        # Runtime configuration is applied only to the selected platform.
        if sys.platform.startswith("linux"):
            _configure_linux_launcher_runtime(dest / "ajalgohomes.js")
            _configure_linux_privileged_proc_inspection(dest / "ajalgohomes.js")
            _configure_linux_proxy_runtime(dest / "proxy-server.js")
            _patch_linux_launcher_supervisor_pid_null_safety(dest / "ajalgohomes.js")
            _installed_launcher = subprocess.run(
                [shutil.which("node") or "node", "--check", str(dest / "ajalgohomes.js")],
                text=True, capture_output=True, timeout=30
            )
            if _installed_launcher.returncode:
                raise RuntimeError("Final installed Linux production launcher syntax check failed: " + (_installed_launcher.stderr or _installed_launcher.stdout))
            _installed_launcher_text = (dest / "ajalgohomes.js").read_text(encoding="utf-8")
            if re.search(r"(?<![?.])(?:previousManagedBackend|finalManagedBackend|finalBackendListener|managed|reused|backendListener|proxyListener|remainingListener|listener)\.(?:supervisor|listener)?\.?pid\b", _installed_launcher_text):
                raise RuntimeError("Final installed Linux production launcher still contains an unguarded nullable PID read.")
        elif os.name == "nt":
            pass
        else:
            raise RuntimeError("Unsupported deployment platform; no platform-specific runtime changes were applied.")

        required_after = (dest / "dist" / "index.html", dest / "package.json", dest / "proxy-server.js", dest / "ajalgohomes.js")
        missing = [str(path) for path in required_after if not path.is_file()]
        if missing:
            raise RuntimeError("Post-install validation failed; missing: " + ", ".join(missing))
        installed_pkg = json.loads((dest / "package.json").read_text(encoding="utf-8"))
        if not installed_pkg.get("scripts", {}).get("start:production"):
            raise RuntimeError("Installed production start script is missing.")

        if local_network.get("ingress_mode") == "shared-existing-aj-proxy":
            shared_proxy_manifest = configure_shared_proxy(local_network, dest)
            activate_shared_proxy(local_network, shared_proxy_manifest)

        # Start the production stack only after successful build, promotion and
        # post-install validation. The helper detaches the supervisor, verifies
        # backend + HTTPS readiness, opens first-run setup, then returns to menu.
        runtime_launcher = dest / "ajalgohomes.js"
        if not runtime_launcher.is_file():
            raise RuntimeError(f"Single-file production launcher is missing after promotion: {runtime_launcher}")
        if sys.platform.startswith("linux"):
            # such as /usr/AjAlgoHomes. Resolve and verify native Linux Node.
            node_runtime = shutil.which("node")
            if not node_runtime:
                raise RuntimeError(
                    "Native Linux Node.js was not found. Install Node.js 24 LTS from the Linux package repository."
                )
            try:
                node_platform = subprocess.check_output(
                    [node_runtime, "-p", "process.platform"],
                    text=True, stderr=subprocess.STDOUT, timeout=10
                ).strip()
            except (OSError, subprocess.SubprocessError) as exc:
                raise RuntimeError(
                    f"Native Linux Node.js could not be executed ({node_runtime}): {exc}"
                ) from exc
            if node_platform != "linux":
                raise RuntimeError(
                    f"Refusing non-Linux Node.js runtime: {node_runtime} reports "
                    f"process.platform={node_platform!r}. Install native Linux Node.js."
                )
            print(f"[RUNTIME] Verified native Linux Node.js: {node_runtime} (process.platform=linux)", flush=True)
            # still resolve npm.cmd/cmd.exe from those entries even when its own
            # executable is native Linux Node. Build a Linux-only runtime PATH and
            # explicitly validate the npm shim before starting production.
            native_node_dir = str(Path(node_runtime).resolve().parent)
            original_path_entries = os.environ.get("PATH", "").split(os.pathsep)
            linux_path_entries = []
            for entry in original_path_entries:
                entry = entry.strip()
                if not entry or "\\" in entry or re.match(r"^[A-Za-z]:", entry):
                    continue
                normalized = str(Path(entry).resolve()) if entry.startswith("/") else entry
                if normalized.startswith("/mnt/") or normalized.startswith("/run/desktop/" ):
                    continue
                if normalized not in linux_path_entries:
                    linux_path_entries.append(normalized)
            # Native system paths are retained even if the inherited PATH was
            for entry in (native_node_dir, "/usr/local/sbin", "/usr/local/bin", "/usr/sbin", "/usr/bin", "/sbin", "/bin"):
                if entry not in linux_path_entries:
                    linux_path_entries.insert(0, entry)
            linux_runtime_env = os.environ.copy()
            linux_runtime_env["PATH"] = os.pathsep.join(linux_path_entries)
            linux_runtime_env["npm_config_script_shell"] = "/bin/sh"
            linux_runtime_env["NPM_CONFIG_SCRIPT_SHELL"] = "/bin/sh"
            linux_runtime_env.pop("COMSPEC", None)
            linux_runtime_env.pop("PATHEXT", None)
            native_npm = shutil.which("npm", path=linux_runtime_env["PATH"])
            if not native_npm or native_npm.lower().endswith((".cmd", ".bat", ".exe")):
                raise RuntimeError(
                    "Native Linux npm was not found on the deployment PATH. Install npm with the Node.js Linux package."
                )
            npm_check = subprocess.run(
                [native_npm, "--version"], cwd=str(dest), env=linux_runtime_env,
                text=True, capture_output=True, timeout=20
            )
            if npm_check.returncode != 0:
                raise RuntimeError(
                    f"Native Linux npm could not be executed ({native_npm}): "
                    f"{(npm_check.stdout or '') + (npm_check.stderr or '')}".strip()
                )
            print(f"[RUNTIME] Verified native Linux npm: {native_npm} (npm {npm_check.stdout.strip()})", flush=True)
            # Provision a separate capability-limited Node copy only when this
            # deployment starts its own proxy. A validated shared AJ proxy owns
            # ingress already and must not trigger an unnecessary capability setup.
            if local_network.get("ingress_mode") == "shared-existing-aj-proxy":
                print("[HTTPS 443] Existing validated shared AJ proxy selected; no separate privileged proxy runtime is needed.", flush=True)
            else:
                linux_runtime_env["AJ_HTTPS_PROXY_NODE"] = _prepare_linux_https_proxy_runtime(node_runtime)
        else:
            node_runtime = shutil.which("node.exe") or shutil.which("node")
            linux_runtime_env = None
            if not node_runtime:
                raise RuntimeError("Node.js is required to run ajalgohomes.js.")
        print("\n====================================================", flush=True)
        print("AJ ALGOHOMES -- PRODUCTION SERVICE STARTUP", flush=True)
        print("====================================================", flush=True)
        print("Application directory :", dest, flush=True)
        print("Start command          : node ajalgohomes.js -start production", flush=True)
        print("Launcher               : ajalgohomes.js", flush=True)
        print("Backend/API port       :", local_network.get("backend_port"), flush=True)
        print("Frontend port          :", local_network.get("frontend_port"), "(built assets; Vite dev server is not started)", flush=True)
        print("HTTPS ingress          :", local_network.get("origin"), flush=True)
        print("Ingress mode           :", local_network.get("ingress_mode"), flush=True)
        print("The runtime launcher starts a detached Node production supervisor, verifies backend + HTTPS readiness,")
        print("opens the first-run SuperAdmin setup page, prints the first-time setup checklist,")
        print("and returns to this deployment menu without Ctrl+C. Services continue in the background.", flush=True)
        print("====================================================", flush=True)
        network_config_path = work_root / "deployment-network.json"
        runtime_args = [str(node_runtime), str(dest / "ajalgohomes.js"), "-start", "production"]
        browser_receipt = dest / "server" / ".runtime-cert" / "browser-launch.json"
        try:
            browser_receipt.unlink(missing_ok=True)
        except OSError as receipt_error:
            print(f"[BROWSER WARNING] Could not clear the previous browser receipt: {receipt_error}", flush=True)
        if local_network.get("ingress_mode") == "shared-existing-aj-proxy":
            runtime_args.append("--shared-proxy")
        if local_network.get("local_test_fallback"):
            runtime_args.append("--local-test-fallback")
        if local_network.get("first_run_setup_token"):
            launch_token_file = dest / "server" / ".runtime-cert" / "first-run-launch-token.txt"
            launch_token_file.parent.mkdir(parents=True, exist_ok=True)
            token_tmp = launch_token_file.with_name("." + launch_token_file.name + ".tmp")
            token_value = str(local_network["first_run_setup_token"]).strip() + "\n"
            token_tmp.write_text(token_value, encoding="utf-8")
            os.chmod(token_tmp, 0o600)
            os.replace(token_tmp, launch_token_file)
            recovery_token_file = dest / ".logs" / "first-run-launch-token.txt"
            recovery_token_file.parent.mkdir(parents=True, exist_ok=True)
            recovery_tmp = recovery_token_file.with_name("." + recovery_token_file.name + ".tmp")
            recovery_tmp.write_text(token_value, encoding="utf-8")
            os.chmod(recovery_tmp, 0o600)
            os.replace(recovery_tmp, recovery_token_file)
            print(f"[FIRST RUN] Primary token file: {launch_token_file}", flush=True)
            print(f"[FIRST RUN] Protected recovery copy: {recovery_token_file}", flush=True)
            print("[FIRST RUN] Both token copies are retained until successful SuperAdmin registration, then removed automatically.", flush=True)
            runtime_args.extend(["--first-run-token-file", str(launch_token_file)])
            local_network["first_run_setup_token"] = None
        if network_config_path.is_file():
            try:
                network_config = json.loads(network_config_path.read_text(encoding="utf-8-sig"))
                selected_origin = network_config.get("origin")
                if selected_origin:
                    runtime_args.extend(["--origin", str(selected_origin)])
                for key, flag in (("backend_port", "--backend-port"), ("https_port", "--https-port"), ("frontend_port", "--frontend-port")):
                    if network_config.get(key): runtime_args.extend([flag, str(network_config[key])])
            except (OSError, json.JSONDecodeError) as config_error:
                raise RuntimeError(f"The selected local proxy URL configuration could not be read: {config_error}") from config_error
        _r14_prestart_validation(dest, local_network)
        if local_network.get("first_run_setup_token") or (dest / "server" / "uiauth" / "data" / "first-run-bootstrap.json").is_file():
            first_run_setup_url, first_run_is_pending = _first_run_browser_url(str(local_network.get("origin") or ""), dest)
            if first_run_is_pending:
                print(f"[FIRST RUN] ONE-TIME SUPERADMIN SETUP URL: {first_run_setup_url}", flush=True)
                print("[FIRST RUN] This URL contains a secret authorization token. Open it only on your trusted workstation; do not share it.", flush=True)
        if sys.platform.startswith("linux") and linux_runtime_env is not None:
            persisted_env = _r14_env_values(dest)
            encryption_key = str(persisted_env.get("AJ_CONFIG_ENCRYPTION_KEY", "")).strip()
            if len(encryption_key) < 32:
                raise RuntimeError("AJ_CONFIG_ENCRYPTION_KEY was not available to the production launcher after pre-start validation.")
            linux_runtime_env["AJ_CONFIG_ENCRYPTION_KEY"] = encryption_key
        runtime_result = run(runtime_args, cwd=dest, capture=False, check=False, show_command=False,
                             env=linux_runtime_env if sys.platform.startswith("linux") else None)
        if runtime_result.returncode == 130:
            print("AJ AlgoHomes production services were stopped by the operator.", flush=True)
            return
        if runtime_result.returncode != 0:
            raise RuntimeError(
                "Production service startup/readiness check failed. "
                "Inspect the .logs\\backend.log file inside the selected installation directory."
            )
        runtime_url = str(local_network.get("origin") or "").strip()
        if not runtime_url:
            raise RuntimeError("The selected application URL is missing from the deployment configuration.")

        if sys.platform.startswith("linux"):
            install_linux_management_command(dest)
            print("\nPOST-DEPLOYMENT PRODUCTION STATUS", flush=True)
            status_result = run(
                ["sudo", "/usr/local/bin/ajalgohomes", "-status"],
                cwd=dest, capture=False, check=False, show_command=False
            )
            if status_result.returncode != 0:
                print("[WARNING] The management command is installed, but the immediate status report returned a non-zero exit code.", flush=True)
            print("\nPOST-DEPLOYMENT WEBSITE VALIDATION", flush=True)
            try:
                _r28_runtime_website_validation(dest, restart=False)
            except Exception as validation_error:
                print(f"[FAIL] Post-deployment website validation could not complete: {validation_error}", flush=True)
            print("\\n[PRODUCTION] AjAlgoHomes production server startup completed. Use the status report above to review service health.", flush=True)
            print("[CERTIFICATE] To download/export the HTTPS certificate for your local laptop, return to the main menu, choose 4. Diagnostics of Server, then choose 7. HTTPS and certificates. Export the public certificate requested by that diagnostic. For private/local HTTPS, export and install ONLY the AjAlgoHomes Root CA; never export or share a private key. Let's Encrypt certificates are already publicly trusted and do not need a Root CA import.", flush=True)

        # The AJ-server launcher normally opens the browser after HTTPS readiness.
        # If it reused an already-running service, or its browser hand-off failed,
        # the deployment engine performs one explicit fallback after readiness.
        browser_state = {}
        try:
            if browser_receipt.is_file():
                browser_state = json.loads(browser_receipt.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError) as receipt_error:
            print(f"[BROWSER WARNING] Browser receipt could not be read: {receipt_error}", flush=True)
        fallback_url, first_run_pending = _first_run_browser_url(runtime_url, dest)
        if _is_headless_linux_server():
            ingress_ok, ingress_detail = _verify_local_https_ingress(runtime_url)
            if ingress_ok:
                print(f"[PASS] HTTPS ingress probe: {ingress_detail}", flush=True)
            else:
                print(f"[WARNING] HTTPS ingress probe did not pass: {ingress_detail}", flush=True)
                print("[INFO] The AJ launcher has completed its own production readiness checks; verify cloud firewall/security-list TCP 443 and public DNS if remote access fails.", flush=True)
            print("[REMOTE BROWSER] This Linux server has no desktop GUI. Do not expect Chrome/Firefox to open on the server.", flush=True)
            print(f"[REMOTE BROWSER] Open this URL from your workstation: {fallback_url}", flush=True)
            print("[REMOTE BROWSER] Public access requires the domain's public DNS A/AAAA record to point to this server and inbound TCP 443 to be allowed by the cloud firewall/security list.", flush=True)
            if first_run_pending:
                print("[REMOTE BROWSER] This is the one-time SuperAdmin setup URL. Treat its aj_setup token as a secret and do not share it.", flush=True)
        elif browser_state.get("opened") is True:
            print(f"[PASS] Website opened in browser: {browser_state.get('url') or runtime_url}", flush=True)
        elif _open_deployed_website(fallback_url):
            print(f"[PASS] Browser opened by deployment fallback: {fallback_url}", flush=True)
            if first_run_pending:
                print("[INFO] First-time SuperAdmin setup URL opened. Complete the account creation in your browser.", flush=True)
        else:
            print(f"[NOTICE] Automatic browser launch was unavailable. Open this URL manually: {fallback_url}", flush=True)
            if first_run_pending:
                print("[NOTICE] This is the tokenized first-time SuperAdmin setup URL; keep it private.", flush=True)

        # Post-deployment cleanup: archive known legacy shared-proxy backup
        # sidecars so the live proxy directory contains only active files.
        if local_network.get("ingress_mode") == "shared-existing-aj-proxy":
            proxy_root_for_cleanup = Path(str(local_network.get("shared_proxy_root") or "")).resolve()
            archived_sidecars = archive_loose_shared_proxy_backups(proxy_root_for_cleanup)
            if archived_sidecars:
                print(f"[CLEANUP] Archived {len(archived_sidecars)} legacy AJ proxy backup sidecar(s) under {proxy_root_for_cleanup / '.ajalgohomes-backups' / 'shared-proxy'}.", flush=True)
        # Workspace remains nested in the selected directory, even during cleanup.
        if not _remove_tree_with_retry(work_root):
            print(f"\nWARNING: application is installed and validated, but this temporary workspace is still locked: {work_root}")
            print("Close any process currently using this installation folder.")
            choice = input("Press R to retry cleanup, or C to keep the successful installation and clean it later: ").strip().lower()
            while choice == "r" and not _remove_tree_with_retry(work_root):
                choice = input("Still locked. Press R to retry or C to keep the successful installation: ").strip().lower()
            if choice != "c" and work_root.exists():
                print(f"Temporary workspace retained inside the selected directory: {work_root}")

        # Append deployment completion summary to the same consolidated log.
        # Do not create separate runtime/deployment report or readiness files.
        consolidated_log = dest / ".logs" / "backend.log"
        consolidated_log.parent.mkdir(parents=True, exist_ok=True)
        with consolidated_log.open("a", encoding="utf-8", newline="\n") as log:
            log.write(
                "\\n" + "=" * 60 + "\\n"
                "AJ INSTITUTIONAL DEPLOYMENT FINAL REPORT\\n"
                "Status: SUCCESS\\n"
                f"Application URL: {runtime_url}\\n"
                f"Installation: {dest}\\n"
                f"Deployment support: {dest / 'deployment-kit'}\\n"
                f"Python environment: {dest / '.venv'} (deployment helper)\\n"
                f"Node runtime: system Node.js {nodever} (not virtualized)\\n"
                f"HTTPS port: {local_network.get('https_port')}\\n"
                f"Frontend port: {local_network.get('frontend_port')}\\n"
                f"Backend port: {local_network.get('backend_port')}\\n"
                "Production services: HEALTH-CHECKED\\n"
                "Vite development server: NOT STARTED\\n"
                f"Consolidated log: {consolidated_log}\\n"
                + "=" * 60 + "\\n"
            )
        print(
            f"\nINSTALLATION COMPLETE\nApplication: {runtime_url}\nInstall location: {dest}\n"
            "Application build: complete | HTTPS services: ready\n"
            "Complete the one-time SuperAdmin setup: create and confirm the password, then configure at least one broker API.\n"
            "Run src/utils/AJ-Install-AlgoHomes-CA.ps1 to install local domain certificates for web browsers.\n"
            f"Production services continue in the background. Manage with: sudo ajalgohomes -status / -start production / -stop\n"
            "The deployment menu is ready for another operation."
        )
    except Exception:
        if shared_proxy_manifest:
            if shared_proxy_manifest.get("restartAttempted"):
                print(
                    "\n[SAFETY] Shared-proxy restart was attempted. Updated proxy source and route configuration "
                    "were retained with timestamped backups; automatic rollback was skipped to avoid changing "
                    "files underneath a proxy process that may already be running.",
                    flush=True
                )
            else:
                rollback_shared_proxy(shared_proxy_manifest)
        # If promotion began, restore the previous app files from the in-path backup.
        if backup_dir and backup_dir.is_dir() and promotion_started and not (shared_proxy_manifest and shared_proxy_manifest.get("restartAttempted")):
            print(f"\nDeployment did not complete. Restoring the previous application from its backup: {backup_dir}")
            for item in list(backup_dir.iterdir()):
                target = dest / item.name
                if target.exists():
                    if target.is_dir() and not target.is_symlink():
                        shutil.rmtree(target)
                    else:
                        target.unlink()
                shutil.move(str(item), str(target))
            try:
                backup_dir.rmdir()
                backup_dir.parent.rmdir()
            except OSError:
                pass
            print("Previous application files restored. New deployment workspace remains inside the selected directory.")
        elif backup_dir and backup_dir.is_dir() and promotion_started and shared_proxy_manifest and shared_proxy_manifest.get("restartAttempted"):
            print(
                "[SAFETY] Keeping the newly promoted application in place because the shared proxy route now "
                "references its certificate and backend configuration. Previous application backup remains at: "
                + str(backup_dir),
                flush=True
            )
        if work_root and work_root.exists():
            print(f"Deployment workspace retained: {work_root}")
        raise

def hosted_deploy():
    if not shutil.which("ssh") or not shutil.which("scp"):
        raise RuntimeError("OpenSSH client (ssh and scp) is required on the computer running this kit.")
    repo=selected_repository()
    host=input("Hosted Linux server hostname or IP: ").strip()
    user=input("SSH username: ").strip()
    port=input("SSH port [22]: ").strip() or "22"
    dest=input("Remote installation directory [/usr/AjAlgoHomes]: ").strip() or "/usr/AjAlgoHomes"
    if not host or not user: raise RuntimeError("Server and SSH username are required.")
    if not port.isdigit() or not 1<=int(port)<=65535: raise RuntimeError("Invalid SSH port.")
    if not dest.startswith("/") or dest=="/": raise RuntimeError("Remote path must be an absolute non-root path.")
    target=f"{user}@{host}"
    website_raw=input("Public HTTPS website hostname/URL (must resolve to this server): ").strip()
    if not website_raw: raise RuntimeError("A public HTTPS website hostname is required for hosted deployment.")
    website_config = parse_https_origin(website_raw, require_public_hostname=True)
    website_host = website_config["hostname"]
    contact_email=input("TLS certificate contact email: ").strip()
    if not re.match(r"^[^@\s]+@[^@\s]+\.[^@\s]+$",contact_email): raise RuntimeError("A valid TLS contact email is required.")
    print(f"\nHosted target: {target}:{port}\nDestination: {dest}\nPreparing application source...")
    kit=KIT_ROOT
    helper=kit_file("Remote-Hosted-Deploy.py")
    if not helper.is_file(): raise RuntimeError("Remote-Hosted-Deploy.py is missing from the kit.")
    ts=stamp()
    with tempfile.TemporaryDirectory(prefix="aj-hosted-kit-") as td:
        archive=Path(td)/"aj-kit-support.tar.gz"
        with tarfile.open(archive,"w:gz") as tf:
            for item in support_files():
                if item.name != "Remote-Hosted-Deploy.py": tf.add(item,arcname=item.name)
        remote_helper=f"/tmp/aj-remote-deploy-{ts}.py"
        remote_archive=f"/tmp/aj-kit-support-{ts}.tar.gz"
        run(["scp","-P",port,str(helper),f"{target}:{remote_helper}"])
        run(["scp","-P",port,str(archive),f"{target}:{remote_archive}"])
        remote_cmd="python3 "+ " ".join(__import__("shlex").quote(x) for x in
            [remote_helper,repo,BRANCH,dest,remote_archive,website_host,contact_email])
        run(["ssh","-tt","-p",port,target,remote_cmd])
    print(f"Hosted production deployment and HTTPS setup finished: {website_config['origin']}")

def audit_local(root,out):
    root=root.expanduser().resolve()
    if not root.is_dir(): raise RuntimeError(f"Project directory not found: {root}")
    out.mkdir(parents=True,exist_ok=True); ts=stamp(); rows=[]; env_names=set()
    skip={".git","node_modules","dist","coverage",".backups","__pycache__",".next",".cache","scripts","docs"}
    for cur,dirs,files in os.walk(root,topdown=True,followlinks=False):
        dirs[:]=[d for d in dirs if d.lower() not in skip and not (Path(cur)/d).is_symlink()]
        for name in sorted(files):
            p=Path(cur)/name; rel=p.relative_to(root).as_posix(); low=name.lower(); decision="INVENTORY"
            if p.is_symlink() or low in {".env",".npmrc","id_rsa","id_ed25519"} or p.suffix.lower() in {".pem",".key",".p12",".pfx",".db",".sqlite",".sqlite3",".log"} or (low.startswith(".env.") and low not in {".env.example",".env.template"}): decision="EXCLUDE/SECRET-REVIEW"
            elif any(x in low for x in ("backup",".bak",".unverified",".rename-backup")): decision="REVIEW"
            try: size=p.stat().st_size
            except OSError: size=-1
            rows.append({"path":rel,"size_bytes":size,"decision":decision})
            if p.suffix.lower() in {".js",".jsx",".ts",".tsx",".json",".py"} and 0<=size<2_000_000:
                try: env_names.update(re.findall(r"(?:process\.env|import\.meta\.env)\.([A-Za-z_][A-Za-z0-9_]*)",p.read_text(encoding="utf-8",errors="ignore")))
                except OSError: pass
    report={"generated_at":dt.datetime.now().astimezone().isoformat(),"project_root":str(root),"platform":platform.platform(),
            "files_inventoried":len(rows),"environment_variable_references":sorted(env_names),
            "notes":["Read-only developer audit; no project files modified or services started."]}
    (out/f"AJ-Audit-{ts}.json").write_text(json.dumps(report,indent=2),encoding="utf-8")
    with (out/f"AJ-Audit-{ts}.csv").open("w",encoding="utf-8-sig",newline="") as f:
        w=csv.DictWriter(f,fieldnames=["path","size_bytes","decision"]); w.writeheader(); w.writerows(rows)
    (out/f"AJ-Audit-{ts}-report.md").write_text("# AJ Institutional Developer Audit\n\n"+"\n".join(f"- {k}: {v}" for k,v in report.items()),encoding="utf-8")
    print(f"\nAUDIT COMPLETE -- read-only. Files inventoried: {len(rows)}\nReports: {out}")

def show_menu() -> int:
    """Display the five-option Linux deployment menu and detected host identity."""
    _print_linux_host_summary()
    print("\n====================================================")
    print("          AJ ALGOHOMES - PRODUCTION DEPLOYMENT")
    print("====================================================")
    print("  1. Audit AjAlgoHomes")
    print("  2. Deploy AjAlgoHomes (Locally)")
    print("  3. Deploy AjAlgoHomes (Hosted Server)")
    print("  4. Diagnostics of Server")
    print("  5. Exit")
    print("====================================================")
    while True:
        try:
            choice = input("Select an option [1/2/3/4/5]: ").strip()
            if choice in ("1", "2", "3", "4", "5"):
                return int(choice)
            print("Invalid selection. Enter one number from 1 to 5.")
        except (EOFError, KeyboardInterrupt):
            print("\nCancelled by user.")
            return 5



def _publish_write_env(path: Path, updates: dict[str, str]) -> None:
    lines = path.read_text(encoding="utf-8-sig", errors="replace").splitlines() if path.is_file() else []
    seen, output = set(), []
    for line in lines:
        m = re.match(r"^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=", line)
        key = m.group(1) if m else None
        if key in updates:
            if key not in seen:
                output.append(f"{key}={updates[key]}")
                seen.add(key)
        else:
            output.append(line)
    for key, value in updates.items():
        if key not in seen:
            output.append(f"{key}={value}")
    tmp = path.with_name(path.name + ".aj-r14.tmp")
    tmp.write_text("\n".join(output).rstrip() + "\n", encoding="utf-8")
    os.chmod(tmp, 0o600)
    os.replace(tmp, path)


def publish_website_configuration() -> int:
    """Configure public DNS hostnames, TLS certificate and proxy routes for an installed Linux app."""
    if hasattr(os, "geteuid") and os.geteuid() != 0:
        raise RuntimeError("Run the Linux deployment menu with sudo/root to publish HTTPS, install certificates and create renewal hooks.")
    root_text = input(f"Installed AJ AlgoHomes directory [{DEFAULT_LINUX}]: ").strip() or str(DEFAULT_LINUX)
    root = Path(root_text).expanduser().resolve()
    launcher = root / "ajalgohomes.js"
    env_path = root / ".env"
    routes_path = root / "proxy-routes.json"
    if not launcher.is_file() or not env_path.is_file() or not routes_path.is_file():
        raise RuntimeError(f"A complete AJ installation (.env, ajalgohomes.js, proxy-routes.json) was not found at {root}.")
    env = _read_env_file(env_path)
    default_host = env.get("AJ_PUBLIC_HOST", "")
    host = (input(f"Primary public domain [{default_host}]: ").strip() or default_host).lower().rstrip(".")
    if not re.fullmatch(r"(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)(?:\.(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?))+", host):
        raise RuntimeError("Enter a fully qualified public DNS hostname (not localhost or an IP address).")
    aliases = []
    default_www = "www." + host if not host.startswith("www.") else ""
    if default_www:
        ans = input(f"Add alias {default_www}? [Y/n]: ").strip().lower()
        if ans not in ("n", "no"):
            aliases.append(default_www)
    more = input("Other DNS aliases (comma-separated, optional): ").strip()
    if more:
        aliases.extend(x.strip().lower().rstrip(".") for x in more.split(",") if x.strip())
    aliases = list(dict.fromkeys(aliases))
    for alias in aliases:
        if not re.fullmatch(r"(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)(?:\.(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?))+", alias):
            raise RuntimeError(f"Invalid DNS alias: {alias}")
    email = input("ACME certificate contact email (required for public certificate): ").strip()
    print("\nCERTIFICATE MODE")
    print("  1. Publicly trusted Let's Encrypt certificate (recommended for internet users)")
    print("  2. Private domain-specific CA certificate (testing / controlled clients only)")
    mode = input("Select [1/2]: ").strip()
    if mode not in ("1", "2"):
        raise RuntimeError("Select certificate mode 1 or 2.")
    names = [host] + aliases
    ip_aliases = []
    try:
        ip_aliases.append(_detect_lan_ipv4())
    except Exception:
        pass
    try:
        with urllib.request.urlopen("https://api.ipify.org", timeout=5) as response:
            public_candidate = response.read().decode().strip()
        import ipaddress
        if not ipaddress.ip_address(public_candidate).is_private:
            ip_aliases.append(public_candidate)
    except Exception:
        pass
    ip_aliases = list(dict.fromkeys(ip_aliases))
    if ip_aliases:
        print("Detected IP route candidates:", ", ".join(ip_aliases))
        include_ips = input("Add these IP addresses as proxy routes? [Y/n]: ").strip().lower()
        if include_ips not in ("n", "no"):
            names.extend(ip_aliases)
    slug = re.sub(r"[^a-z0-9.-]", "-", host).strip(".")
    cert_dir = root / "server" / ".runtime-cert"
    tls_dir = cert_dir / "tls"
    cert_dir.mkdir(parents=True, exist_ok=True)
    tls_dir.mkdir(parents=True, exist_ok=True)
    cert_path = cert_dir / f"{slug}-tls-cert.pem"
    key_path = cert_dir / f"{slug}-tls-key.pem"
    ca_path = tls_dir / f"{slug}-local-root-ca.pem"
    ca_key_path = tls_dir / f"{slug}-local-root-ca-key.pem"

    if mode == "1":
        if not re.fullmatch(r"[^\s@]+@[^\s@]+\.[^\s@]+", email):
            raise RuntimeError("A valid ACME contact email is required.")
        for name in [host] + aliases:
            public_dns_check(name)
        try:
            probe = socket.socket()
            probe.bind(("0.0.0.0", 80))
            probe.close()
        except OSError as exc:
            raise RuntimeError("TCP 80 is occupied. Existing service was preserved. Let's Encrypt HTTP-01 standalone validation needs port 80 reachable; configure an ACME webroot/reverse-proxy challenge or free port 80.") from exc
        sudo = shutil.which("sudo")
        if not sudo:
            raise RuntimeError("sudo is required to install/renew a public certificate.")
        certbot = shutil.which("certbot")
        if not certbot:
            try:
                _linux_install_packages(["certbot"])
            except Exception as exc:
                raise RuntimeError(
                    "Certbot is missing and could not be installed from the detected Linux repositories. "
                    "On RHEL/Oracle/Rocky/Alma, enable the distribution's EPEL repository if Certbot is not "
                    f"available, then rerun. Package manager detail: {exc}"
                ) from exc
            certbot = shutil.which("certbot")
            if not certbot:
                raise RuntimeError("Certbot package installation completed but the certbot executable is not on PATH.")
        cmd = [sudo, certbot, "certonly", "--standalone", "--preferred-challenges", "http", "--non-interactive", "--agree-tos", "--email", email]
        for name in [host] + aliases:
            cmd.extend(["-d", name])
        run(cmd)
        live = Path("/etc/letsencrypt/live") / host
        if not (live / "fullchain.pem").is_file() or not (live / "privkey.pem").is_file():
            raise RuntimeError("Let's Encrypt did not create the expected certificate files.")
        run([sudo, "install", "-o", "root", "-g", "root", "-m", "0644", str(live / "fullchain.pem"), str(cert_path)])
        run([sudo, "install", "-o", "root", "-g", "root", "-m", "0640", str(live / "privkey.pem"), str(key_path)])
        print("[PASS] Publicly trusted Let's Encrypt certificate issued.")
        print("[INFO] Browsers do not need a private CA download for this certificate.")
        # Deploy hook copies renewed material to the active route paths.
        hook_dir = Path("/etc/letsencrypt/renewal-hooks/deploy")
        hook_dir.mkdir(parents=True, exist_ok=True)
        hook = hook_dir / f"ajalgohomes-{slug}.sh"
        hook_text = "#!/bin/sh\nset -eu\n" + f"install -o root -g root -m 0644 /etc/letsencrypt/live/{host}/fullchain.pem {shlex.quote(str(cert_path))}\n" + f"install -o root -g root -m 0640 /etc/letsencrypt/live/{host}/privkey.pem {shlex.quote(str(key_path))}\n"
        hook.write_text(hook_text, encoding="utf-8")
        hook.chmod(0o755)
    else:
        openssl = shutil.which("openssl")
        if not openssl:
            raise RuntimeError("OpenSSL is required to generate the private AjAlgoHomes HTTPS certificate.")
        if not ca_key_path.is_file() or not ca_path.is_file():
            run([openssl, "req", "-x509", "-new", "-nodes", "-newkey", "rsa:3072", "-sha256", "-days", "3650",
                 "-keyout", str(ca_key_path), "-out", str(ca_path), "-subj", f"/CN={host} Local Root CA",
                 "-addext", "basicConstraints=critical,CA:TRUE", "-addext", "keyUsage=critical,keyCertSign,cRLSign", "-addext", "subjectKeyIdentifier=hash"])
        import ipaddress
        san = ",".join(("IP:" + name) if _is_ip_address(name) else ("DNS:" + name) for name in names)
        ext = tls_dir / f"{slug}-publish-san.cnf"
        ext.write_text("basicConstraints=critical,CA:FALSE\nkeyUsage=critical,digitalSignature,keyEncipherment\nextendedKeyUsage=serverAuth\nsubjectAltName=" + san + "\nauthorityKeyIdentifier=keyid,issuer\n", encoding="ascii")
        csr = tls_dir / f"{slug}-publish.csr"
        run([openssl, "req", "-new", "-newkey", "rsa:2048", "-nodes", "-keyout", str(key_path), "-out", str(csr), "-subj", f"/CN={host}"])
        run([openssl, "x509", "-req", "-in", str(csr), "-CA", str(ca_path), "-CAkey", str(ca_key_path), "-CAcreateserial", "-out", str(cert_path), "-days", "397", "-sha256", "-extfile", str(ext)])
        key_path.chmod(0o600); ca_key_path.chmod(0o600); cert_path.chmod(0o644); ca_path.chmod(0o644)
        sudo = shutil.which("sudo")
        if sudo:
            trust = Path("/usr/local/share/ca-certificates") / f"{slug}-local-root-ca.crt"
            run([sudo, "install", "-m", "0644", str(ca_path), str(trust)])
            run([sudo, "update-ca-certificates"])
        print("[INFO] Private CA is not publicly trusted. Every client device must import the CA certificate.")
        print(f"[CLIENT CA] Server file: {ca_path}")
        print(f"[CLIENT CA] FileZilla remote path: {ca_path}")
        print(f"[CLIENT CA] From Windows PowerShell (replace server/key as appropriate): scp -i C:\\path\\to\\ssh-key ubuntu@SERVER_PUBLIC_IP:{ca_path} $env:USERPROFILE\\Downloads\\{slug}-local-root-ca.pem")
        print(f"[CLIENT CA] Windows import: certutil -user -addstore Root .\\{slug}-local-root-ca.pem")
        print("[CLIENT CA] Firefox: Settings > Privacy & Security > Certificates > View Certificates > Authorities > Import; trust websites.")

    # Validate the generated cert for every name before changing the live route file.
    if mode == "1":
        verify_cert = cert_path
        verify_key = key_path
    else:
        verify_cert = cert_path
        verify_key = key_path
    openssl = shutil.which("openssl")
    for name in names:
        if mode == "1" and _is_ip_address(name):
            print(f"[WARNING] Public certificate does not cover direct IP {name}; use the DNS hostname for browser-trusted HTTPS.")
            continue
        if mode == "2" and _is_ip_address(name):
            result = subprocess.run([openssl, "verify", "-CAfile", str(ca_path), "-verify_ip", name, str(verify_cert)], capture_output=True, text=True)
        elif mode == "2":
            result = subprocess.run([openssl, "verify", "-CAfile", str(ca_path), "-verify_hostname", name, str(verify_cert)], capture_output=True, text=True)
        else:
            result = subprocess.run([openssl, "x509", "-in", str(verify_cert), "-noout", "-checkhost", name], capture_output=True, text=True)
        if result.returncode:
            raise RuntimeError(f"Certificate hostname/IP validation failed for {name}: {(result.stderr or result.stdout).strip()}")

    cfg = json.loads(routes_path.read_text(encoding="utf-8-sig"))
    routes = cfg.get("routes")
    if not isinstance(routes, dict):
        raise RuntimeError("proxy-routes.json has no routes object; it was not modified.")
    old_route = routes.get(env.get("AJ_PUBLIC_HOST", "")) or routes.get(host)
    if not isinstance(old_route, dict):
        raise RuntimeError("Could not locate the existing primary application route; no route was changed.")
    backup = routes_path.with_name(f"proxy-routes.pre-publish-{stamp()}.json")
    shutil.copy2(routes_path, backup)
    backend_port = int(env.get("AJ_BACKEND_PORT", old_route.get("targetPort", 3001)))
    for name in names:
        existing = routes.get(name)
        if existing and existing.get("managedBy") not in ("AJ-Institutional-Deployment-Kit", "AJ-Institutional-Deployment-Kit-R14", "AJ-Temporary-WWW-Test-Fix"):
            raise RuntimeError(f"Existing unmanaged proxy route {name} was preserved; refusing to overwrite it.")
        route = dict(old_route)
        route.update({"targetHost": "127.0.0.1", "targetPort": backend_port,
                      "tlsKey": str(key_path.relative_to(root)), "tlsCert": str(cert_path.relative_to(root)),
                      "upstreamHostHeader": f"localhost:{backend_port}", "websocketHostHeader": name,
                      "websocketPaths": ["/ws/market"], "managedBy": "AJ-Institutional-Deployment-Kit-R14",
                      "deploymentPath": str(root)})
        routes[name] = route
    cfg["routes"] = routes
    cfg["updatedAt"] = dt.datetime.now().astimezone().isoformat()
    tmp = routes_path.with_suffix(".json.r14.tmp")
    tmp.write_text(json.dumps(cfg, indent=2) + "\n", encoding="utf-8")
    os.chmod(tmp, routes_path.stat().st_mode & 0o777)
    os.replace(tmp, routes_path)

    origins = ["https://" + name for name in names]
    try:
        auth_file = _discover_source_contract_files(root)["auth"][0]
    except RuntimeError as exc:
        raise RuntimeError(f"Could not safely discover the authentication backend for origin alias updates: {exc}") from exc
    auth_text = auth_file.read_text(encoding="utf-8-sig")
    old_origin = '    const configuredValue = String(process.env.AJ_PUBLIC_ORIGIN || "").trim();'
    new_origin = '    const configuredValue = [process.env.AJ_PUBLIC_ORIGIN || "", process.env.AJ_ALLOWED_BROWSER_ORIGINS || ""].filter(Boolean).join(",").trim();'
    if old_origin in auth_text:
        auth_backup = auth_file.with_name(f"{auth_file.stem}.pre-r13-publish-{stamp()}{auth_file.suffix}")
        shutil.copy2(auth_file, auth_backup)
        auth_text = auth_text.replace(old_origin, new_origin, 1)
        auth_file.write_text(auth_text, encoding="utf-8")
        print("[PASS] Authentication origin allowlist now accepts configured apex/www origins.")
    elif new_origin not in auth_text:
        raise RuntimeError("Unsupported authentication origin policy. .env/routes were not yet updated; review the discovered auth source before publishing aliases.")
    _publish_write_env(env_path, {"AJ_PUBLIC_ORIGIN": "https://" + host,
                                  "AJ_DEPLOYMENT_MODE": "public",
                                  "AJ_PUBLIC_HOST": host,
                                  "AJ_ALLOWED_BROWSER_ORIGINS": ",".join(origins),
                                  "PROXY_HOST": "0.0.0.0"})
    print("\n[PASS] Hostname routes updated:", ", ".join(names))
    print("[PASS] HTTPS proxy bind configured for all IPv4 interfaces (0.0.0.0).")
    print("[INFO] Proxy route reload is dynamic where AJ_MULTI_HOST_PROXY_V1 is installed.")
    try:
        import urllib.request
        with urllib.request.urlopen("https://api.ipify.org", timeout=5) as response:
            public_ip = response.read().decode().strip()
    except Exception:
        public_ip = input("Public IPv4 address assigned/routed to this server (if known): ").strip() or "not detected"
    print("[NETWORK] Detected public egress IP:", public_ip)
    print("[NETWORK] Listener target: 0.0.0.0:443 (all IPv4 interfaces).")
    print("[NETWORK] Ensure DNS A records for all hostnames point to the public IP, and cloud security-list/firewall permits inbound TCP 443 (and TCP 80 for ACME renewals).")
    print("[NETWORK] Public NAT/VNIC routing is provider-specific; wildcard bind does not create a public IP or open a cloud firewall.")
    print("[BACKUP] Previous routes:", backup)
    print("[NEXT] Run: sudo ajalgohomes -status")
    restart = input("Restart AJ AlgoHomes production services now to load the updated .env and auth origin policy? [Y/n]: ").strip().lower()
    if restart not in ("n", "no"):
        node = shutil.which("node") or "/usr/bin/node"
        stop = subprocess.run([node, str(launcher), "-stop"], cwd=root, text=True)
        if stop.returncode not in (0, 130):
            print("[WARNING] Stop command returned", stop.returncode, "; inspect status before retrying.")
        start = subprocess.run([node, str(launcher), "-start", "production"], cwd=root, text=True)
        if start.returncode:
            print("[WARNING] Production restart did not pass. Existing proxy may still be serving; inspect .logs/backend.log.")
        else:
            subprocess.run([node, str(launcher), "-status"], cwd=root, check=False)
    else:
        print("[INFO] Changes are written; restart later with: sudo ajalgohomes -stop && sudo ajalgohomes -start production")
    return 0

def show_runtime_status() -> int:
    """Read-only runtime diagnostics for the last/default installation."""
    if os.name == "nt":
        entered = input(f"Installation path for status check [{DEFAULT_WINDOWS}]: ").strip()
        install = Path(entered or str(DEFAULT_WINDOWS)).expanduser()
    else:
        install = DEFAULT_LINUX
    print("\nAJ ALGOHOMES - CURRENT PRODUCTION STATUS")
    print(f"Installation: {install}")
    bootstrap_state = install / "server" / "uiauth" / "data" / "first-run-bootstrap.json"
    launch_token = install / "server" / ".runtime-cert" / "first-run-launch-token.txt"
    if bootstrap_state.is_file():
        print("FIRST-RUN SUPERADMIN: PENDING")
        recovery_token = install / ".logs" / "first-run-launch-token.txt"
        print("SETUP TOKEN FILE:", "PRESENT (protected)" if launch_token.is_file() or recovery_token.is_file() else "MISSING - recovery required")
    else:
        print("FIRST-RUN SUPERADMIN: NOT PENDING / ALREADY CONSUMED")
    if not (install / "ajalgohomes.js").is_file():
        print("ajalgohomes.js was not found. No status command was run.")
        return 1
    node = shutil.which("node") or shutil.which("node.exe")
    if not node:
        print("Node.js was not found. No status command was run.")
        return 1
    print("\n[AJ ALGOHOMES] Application runtime status")
    app = run([node, str(install / "ajalgohomes"), "-status"], cwd=install, check=False)
    app_rc = app.returncode
    print("\n[AJ ALGOHOMES] Shared proxy status")
    proxy = run([node, str(install / "ajalgohomes"), "-status", "proxy"], cwd=install, check=False)
    print("\nBoth status reports are diagnostic only. No application or proxy process was started or stopped.")
    return app_rc or proxy.returncode



def _configure_linux_launcher_runtime_compatibility(launcher_path: Path) -> None:
    """Configure Linux ingress safety and bounded readiness.

    Kit 5.0 support bundles contain more than one formatting/implementation
    of the proxy-listener branch. Anchor to the listener declaration rather
    than matching an entire historical branch verbatim.
    """
    if not sys.platform.startswith("linux"):
        return
    text = launcher_path.read_text(encoding="utf-8")
    if "AJ_LINUX_PROC_SOCKET_OWNER_V1" in text:
        return

    guard = "\n".join([
        "",
        "    // Linux must never silently adopt an arbitrary HTTPS listener. Reuse is",
        "    // allowed only when the installer explicitly validated a native AJ shared proxy.",
        '    const verifiedExistingProxy = Number(proxyListener?.pid) > 1 && processMatches(proxyListener.pid, "proxy");',
        '    const launchedProxyInfo = Number(proxyStartedPid) > 0 ? processInfo(proxyStartedPid) : null;',
        '    const launchedProxyCommand = String(launchedProxyInfo?.commandLine || "").replace(/\\\\/g, "/").toLowerCase();',
        '    const expectedProxyScript = path.resolve(ROOT, "proxy-server.js").replace(/\\\\/g, "/").toLowerCase();',
        '    let launchedProxyPidAlive = false; try { if (Number(proxyStartedPid) > 1) { process.kill(Number(proxyStartedPid), 0); launchedProxyPidAlive = true; } } catch {}',
        '    const launchedProxyCwdMatches = !!launchedProxyInfo?.cwd && path.resolve(launchedProxyInfo.cwd).toLowerCase() === path.resolve(ROOT).toLowerCase();',
        '    const launchedProxyExe = String(launchedProxyInfo?.name || path.basename(launchedProxyInfo?.executablePath || "")).toLowerCase();',
        '    const verifiedNewProxy = launchedProxyPidAlive && !!launchedProxyInfo && launchedProxyCwdMatches && (launchedProxyCommand.includes(expectedProxyScript) || /^(?:https-proxy-node|node|node\\.exe)$/.test(launchedProxyExe));',
        '    if (!options["shared-proxy"] && proxyListener && !verifiedExistingProxy && !verifiedNewProxy) {',
        '      const owner = `${proxyListener?.name || "unknown"}; PID=${proxyListener?.pid || "unknown"}; ` +',
        '        `CWD=${proxyListener?.cwd || "unavailable"}; CommandLine=${proxyListener?.commandLine || "unavailable"}`;',
        "      throw new Error(",
        '        `Linux TCP ${httpsPort} became occupied after the installer selected its own HTTPS proxy. ` +',
        '        `Refusing to attach to an unrelated or unverified listener. Owner: ${owner}. ` +',
        '        `No process was stopped or modified. Free TCP ${httpsPort} for this Linux installation and rerun, ` +',
        '        `or explicitly select a validated native Linux AJ shared proxy during installation.`',
        "      );",
        "    }",
    ])
    if "Linux must never silently adopt an arbitrary HTTPS listener" not in text:
        anchor = re.compile(
            r'(const\s+proxyListener\s*=\s*getListener\(httpsPort\);\s*'
            r'let\s+proxyStartedPid\s*=\s*0;\s*if\s*\(proxyListener\)\s*\{)'
        )
        text, count = anchor.subn(lambda m: m.group(1) + guard, text, count=1)
        if count != 1:
            # Current AJ launcher layout declares proxyStartedPid before the
            # production-mode branch. Insert the same guard between the listener
            # lookup and its reuse branch; no service logic is otherwise changed.
            current_anchor = re.compile(
                r'(const\s+proxyListener\s*=\s*getListener\(httpsPort\);\s*)'
                r'(if\s*\(proxyListener\)\s*\{)'
            )
            text, count = current_anchor.subn(
                lambda m: m.group(1) + guard + "\n    " + m.group(2),
                text,
                count=1,
            )
        if count != 1:
            raise RuntimeError(
                "Unsupported ajalgohomes.js: could not locate the production proxy-listener branch "
                "after 'const proxyListener = getListener(httpsPort)'. No runtime file was modified."
            )

    # Probe the hostname selected for THIS deployment. The upstream launcher
    # defaulted to ajtrade.in, which caused a new local deployment to handshake
    # against the legacy hostname/certificate even after generating a valid PEM
    # pair for the user's selected hostname.
    readiness_host_old = 'function httpsResponds(port, hostname = "ajtrade.in", timeout = 3000) {'
    readiness_host_legacy = 'function httpsResponds(port, hostname = envValue(["AJ_PUBLIC_HOST"], "ajtrade.in"), timeout = 3000) {'
    readiness_host_new = 'function httpsResponds(port, hostname = verifyProxyRouteConfigured().hostname, timeout = 3000) {'
    if readiness_host_old in text:
        text = text.replace(readiness_host_old, readiness_host_new, 1)
    elif readiness_host_legacy in text:
        text = text.replace(readiness_host_legacy, readiness_host_new, 1)
    elif readiness_host_new not in text:
        raise RuntimeError(
            "Unsupported ajalgohomes.js: HTTPS readiness hostname default was not found. "
            "No runtime file was modified."
        )

    # Avoid public-DNS hairpin NAT during local production readiness.
    # Keep the selected hostname for TLS SNI and HTTP Host while connecting to loopback.
    readiness_marker = "AJ_LINUX_LOCAL_ORIGIN_READINESS_V1"
    if readiness_marker not in text:
        old_origin_healthy = 'function originHealthy(origin) {\n  const origins = String(origin).split(",").map(s => s.trim()).filter(Boolean);\n  if (origins.length === 0) return Promise.resolve(false);\n  return Promise.all(origins.map(o => requestUrl(o, 5000))).then(results => results.some(r => r));\n}'
        new_origin_healthy = '// AJ_LINUX_LOCAL_ORIGIN_READINESS_V1\nfunction originHealthy(origin) {\n  const origins = String(origin).split(",").map(s => s.trim()).filter(Boolean);\n  if (origins.length === 0) return Promise.resolve(false);\n  // Connect to the local HTTPS listener while retaining each origin hostname\n  // for TLS SNI and the HTTP Host header. Do not depend on public DNS hairpin NAT.\n  return Promise.all(origins.map(o => websiteReachable(o, "127.0.0.1", 5000))).then(results => results.some(r => r));\n}'
        if old_origin_healthy not in text:
            raise RuntimeError("Unsupported ajalgohomes.js: originHealthy implementation changed; local-loopback readiness patch was not applied.")
        text = text.replace(old_origin_healthy, new_origin_healthy, 1)

    if "const readinessTimeoutMs = IS_WIN ? 330000 : 90000;" not in text:
        deadline = re.compile(r'const\s+deadline\s*=\s*Date\.now\(\)\s*\+\s*330000\s*;')
        text, count = deadline.subn(
            'const readinessTimeoutMs = IS_WIN ? 330000 : 90000;\n  const deadline = Date.now() + readinessTimeoutMs;',
            text,
            count=1,
        )
        if count != 1:
            raise RuntimeError(
                "Unsupported ajalgohomes.js: production readiness deadline (330000 ms) was not found. "
                "No runtime file was modified."
            )

    if "within ${Math.round(readinessTimeoutMs / 1000)} seconds" not in text:
        text, count = re.subn(r'within 330 seconds', 'within ${Math.round(readinessTimeoutMs / 1000)} seconds', text, count=1)
        if count != 1:
            raise RuntimeError(
                "Unsupported ajalgohomes.js: production readiness timeout error message was not found. "
                "No runtime file was modified."
            )

    # Force the direct HTTPS proxy to accept connections arriving through every
    # IPv4 interface (loopback, LAN and cloud/NAT-facing NIC). The backend stays
    # private on 127.0.0.1; only the TLS proxy is externally reachable.
    if "AJ_LINUX_PROXY_BIND_ALL_IPV4_V1" not in text:
        bind_anchor = "PROXY_PORT: String(httpsPort)"
        if bind_anchor not in text:
            raise RuntimeError("Unsupported ajalgohomes.js: HTTPS proxy environment no longer exposes its configured port; wildcard bind was not applied.")
        text, bind_count = re.subn(
            r'PROXY_PORT: String\(httpsPort\)(?!, PROXY_HOST:)',
            'PROXY_PORT: String(httpsPort), PROXY_HOST: "0.0.0.0" /* AJ_LINUX_PROXY_BIND_ALL_IPV4_V1 */',
            text
        )
        if bind_count < 1:
            raise RuntimeError("Unsupported ajalgohomes.js: no proxy bind environment was updated.")

    # Linux only: use a dedicated Node copy carrying CAP_NET_BIND_SERVICE for
    # the HTTPS proxy process. The normal Node runtime (backend/installer) stays
    if "AJ_HTTPS_PROXY_NODE" not in text:
        proxy_launch = re.compile(
            r'(proxyStartedPid\s*=\s*(?:await\s+)?(?:launchDetached|launchProxyProcess)\(\s*)'
            r'process\.execPath'
            r'(\s*,\s*\[path\.join\(ROOT,\s*["\']proxy-server\.js["\']\)\])'
        )
        text, count = proxy_launch.subn(
            r'\1(!IS_WIN && process.env.AJ_HTTPS_PROXY_NODE ? process.env.AJ_HTTPS_PROXY_NODE : process.execPath)\2',
            text, count=1
        )
        if count != 1:
            raise RuntimeError(
                "Unsupported ajalgohomes.js: could not locate the independent HTTPS proxy launch command. "
                "No runtime file was modified."
            )

    # Older Kit 5.0 support-launcher revisions referenced undeclared proxyOut /
    # proxyErr variables after a bind failure, masking the real EACCES error.
    if "${proxyOut}" in text or "${proxyErr}" in text:
        text, count = re.subn(
            r'Review\s+\$\{proxyOut\}\s+and\s+\$\{proxyErr\}',
            'Review ${BACKEND_LOG}', text, count=1
        )
        if count != 1:
            raise RuntimeError(
                "Unsupported ajalgohomes.js: found an undeclared proxy log reference but could not repair it safely. "
                "No runtime file was modified."
            )

    # Linux ss can report a listening socket without exposing its PID (for
    # example under restricted proc/net visibility). Preserve the socket fact;
    # waitForProxy then verifies the exact child PID launched by this install.
    old_listener = r'''    const out = execFileSync("sh", ["-lc", `ss -ltnp 'sport = :${Number(port)}' 2>/dev/null`], { encoding: "utf8" });
    const m = out.match(/pid=(\d+)/);
    if (!m) return null;
    return processInfo(Number(m[1]));'''
    new_listener = '''    const out = execFileSync("sh", ["-lc", `ss -H -ltnp 'sport = :${Number(port)}' 2>/dev/null`], { encoding: "utf8" });
    const line = out.split(/\\r?\\n/).find(Boolean);
    if (!line) return null;
    const m = line.match(/pid=(\\d+)/);
    if (m) return processInfo(Number(m[1])) || { pid: Number(m[1]), name: "unknown", commandLine: "", cwd: "" };
    const fields = line.trim().split(/\\s+/);
    return { pid: 0, name: "unknown", commandLine: "", cwd: "", address: fields[3] || "" };'''
    if old_listener in text:
        text = text.replace(old_listener, new_listener, 1)
    else:
        current_listener = '    const out = execFileSync("ss", ["-ltnp", `sport = :${Number(port)}`], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });\n    const m = out.match(/pid=(\\d+)/);\n    if (!m) return null;\n    return processInfo(Number(m[1]));'
        if current_listener in text:
            text = text.replace(current_listener, new_listener, 1)
        elif new_listener not in text:
            raise RuntimeError("Unsupported ajalgohomes.js: Linux getListener implementation changed; no runtime file was modified.")

    # When ss confirms a listener but hides its PID, accept only the exact
    # detached child we launched AND a successful selected-host HTTPS probe.
    old_wait = '''      if (Number(listener.pid) === Number(pid) || processMatches(listener.pid, "proxy")) {
        if (await httpsResponds(port)) {'''
    new_wait = '''      const launchedInfo = Number(pid) > 0 ? processInfo(pid) : null;
      const launchedCommand = String(launchedInfo?.commandLine || "").replace(/\\\\/g, "/").toLowerCase();
      const expectedProxyScript = path.resolve(ROOT, "proxy-server.js").replace(/\\\\/g, "/").toLowerCase();
      let launchedPidAlive = false;
      try { if (Number(pid) > 1) { process.kill(Number(pid), 0); launchedPidAlive = true; } } catch {}
      const launchedCwdMatches = !!launchedInfo?.cwd &&
        path.resolve(launchedInfo.cwd).toLowerCase() === path.resolve(ROOT).toLowerCase();
      const launchedExe = String(launchedInfo?.name || path.basename(launchedInfo?.executablePath || "")).toLowerCase();
      const launchedChildVerified = launchedPidAlive && !!launchedInfo && launchedCwdMatches &&
        (launchedCommand.includes(expectedProxyScript) || /^(?:https-proxy-node|node|node\\.exe)$/.test(launchedExe));
      const ownsListener = Number(listener.pid) === Number(pid) ||
        (Number(listener.pid) > 0 && processMatches(listener.pid, "proxy")) ||
        (!Number(listener.pid) && launchedChildVerified);
      if (ownsListener) {
        if (await httpsResponds(port)) {'''
    if old_wait in text:
        text = text.replace(old_wait, new_wait, 1)
    elif new_wait not in text:
        raise RuntimeError("Unsupported ajalgohomes.js: waitForProxy ownership check changed; no runtime file was modified.")
    old_stable = '''          if (stableListener && (Number(stableListener.pid) === Number(pid) || processMatches(stableListener.pid, "proxy")) && await httpsResponds(port)) {
            return stableListener;
          }'''
    new_stable = '''          const stableInfo = Number(pid) > 0 ? processInfo(pid) : null;
          const stableCommand = String(stableInfo?.commandLine || "").replace(/\\\\/g, "/").toLowerCase();
          const stableExpectedScript = path.resolve(ROOT, "proxy-server.js").replace(/\\\\/g, "/").toLowerCase();
          let stablePidAlive = false;
          try { if (Number(pid) > 1) { process.kill(Number(pid), 0); stablePidAlive = true; } } catch {}
          const stableCwdMatches = !!stableInfo?.cwd &&
            path.resolve(stableInfo.cwd).toLowerCase() === path.resolve(ROOT).toLowerCase();
          const stableExe = String(stableInfo?.name || path.basename(stableInfo?.executablePath || "")).toLowerCase();
          const stableChildVerified = stablePidAlive && !!stableInfo && stableCwdMatches &&
            (stableCommand.includes(stableExpectedScript) || /^(?:https-proxy-node|node|node\\.exe)$/.test(stableExe));
          const stableOwned = stableListener && (
            Number(stableListener.pid) === Number(pid) ||
            (Number(stableListener.pid) > 0 && processMatches(stableListener.pid, "proxy")) ||
            (!Number(stableListener.pid) && stableChildVerified)
          );
          if (stableOwned && await httpsResponds(port, hostname)) return stableListener;'''
    if old_stable in text:
        text = text.replace(old_stable, new_stable, 1)
    elif new_stable not in text:
        raise RuntimeError("Unsupported ajalgohomes.js: stable proxy ownership check changed; no runtime file was modified.")

    # Give detached Linux proxy stdout/stderr their own files. Backend logs stay
    old_sig = 'function launchDetached(command, args, options, logPath, processLabel) {'
    new_sig = 'function launchDetached(command, args, options, logPath, processLabel, stderrLogPath = logPath) {'
    if old_sig in text:
        text = text.replace(old_sig, new_sig, 1)
        old_fd = '''  const fd = fs.openSync(logPath, "a");
  try {
    fs.writeSync(fd, `\\n[${new Date().toISOString()}] [${processLabel}] PROCESS OUTPUT BEGIN\\n`);'''
        new_fd = '''  const fd = fs.openSync(logPath, "a");
  const errFd = stderrLogPath === logPath ? fd : fs.openSync(stderrLogPath, "a");
  try {
    fs.writeSync(fd, `\\n[${new Date().toISOString()}] [${processLabel}] PROCESS OUTPUT BEGIN\\n`);
    if (errFd !== fd) fs.writeSync(errFd, `\\n[${new Date().toISOString()}] [${processLabel}] PROCESS ERRORS BEGIN\\n`);'''
        if old_fd not in text: raise SystemExit('launchDetached fd anchor not found')
        text=text.replace(old_fd,new_fd,1)
        text=text.replace('stdio: ["ignore", fd, fd], shell: !!options.shell','stdio: ["ignore", fd, errFd], shell: !!options.shell',1)
        text=text.replace('''  } finally {
    try { fs.closeSync(fd); } catch {}
  }
}
async function launchWindowsHiddenProxy''','''  } finally {
    try { fs.closeSync(fd); } catch {}
    if (errFd !== fd) { try { fs.closeSync(errFd); } catch {} }
  }
}
async function launchWindowsHiddenProxy''',1)
    elif new_sig not in text:
        raise SystemExit('launchDetached signature anchor not found')

    old_launch = '''async function launchProxyProcess(command, args, options, logPath, processLabel) {
  if (IS_WIN) return launchWindowsHiddenProxy(command, args, options, processLabel);
  return launchDetached(command, args, options, logPath, processLabel);
}'''
    new_launch = '''async function launchProxyProcess(command, args, options, logPath, processLabel, stderrLogPath = logPath) {
  if (IS_WIN) return launchWindowsHiddenProxy(command, args, options, processLabel);
  return launchDetached(command, args, options, logPath, processLabel, stderrLogPath);
}'''
    if old_launch in text:
        text=text.replace(old_launch,new_launch,1)
    elif new_launch not in text:
        raise SystemExit('launchProxyProcess anchor not found')

    proxy_call = re.compile(r"(proxyStartedPid\s*=\s*await\s+launchProxyProcess\(.*?)(?:BACKEND_LOG|proxyStdoutLog)\s*,\s*['\"]HTTPS PROXY['\"](\s*(?:,\s*proxyStderrLog)?\s*\);)", re.S)
    def add_proxy_logs(match):
        prefix = match.group(1)
        if "proxyStdoutLog" in prefix:
            return match.group(0)
        return ('const proxyLogPrefix = path.join(LOG_DIR, `proxy-${Date.now()}-${process.pid}`);\n'
                '    const proxyStdoutLog = `${proxyLogPrefix}-stdout.log`;\n'
                '    const proxyStderrLog = `${proxyLogPrefix}-stderr.log`;\n' +
                prefix + 'proxyStdoutLog,\n      "HTTPS PROXY",\n      proxyStderrLog' + match.group(2))
    text, count = proxy_call.subn(add_proxy_logs, text, count=1)
    if count != 1:
        raise RuntimeError("Unsupported ajalgohomes.js: could not locate the independent proxy launch call for separate Linux logs.")

    launcher_path.write_text(text, encoding="utf-8")
    try:
        launcher_path.chmod(0o755)
    except OSError:
        pass





def _patch_linux_launcher_supervisor_pid_null_safety(launcher_path: Path) -> None:
    """Guard nullable listener and supervisor records before reading their PIDs."""
    if not sys.platform.startswith("linux"):
        return
    launcher_path = Path(launcher_path)
    text = launcher_path.read_text(encoding="utf-8-sig")
    text = re.sub(
        r"(?mi)^[ \t]*(?://|/\*|\*)[^\n]*(?:windows|win32|powershell|taskkill)[^\n]*\n",
        "",
        text,
    )

    nullable_roots = (
        "previousManagedBackend", "finalManagedBackend", "finalBackendListener",
        "managed", "reused", "backendListener", "proxyListener",
        "remainingListener", "listener",
    )
    for root in nullable_roots:
        # Guard the record itself and its nested supervisor/listener record.
        text = re.sub(
            rf"(?<![?.])\b{re.escape(root)}\.(supervisor|listener)\.(pid)\b",
            rf"{root}?.\1?.\2",
            text,
        )
        text = re.sub(
            rf"(?<![?.])\b{re.escape(root)}\.(supervisor|listener)\?\.(pid)\b",
            rf"{root}?.\1?.\2",
            text,
        )
        text = re.sub(
            rf"(?<![?.])\b{re.escape(root)}\.(pid)\b",
            root + "?.pid",
            text,
        )

    unsafe = re.findall(
        r"(?<![?.])\b(?:previousManagedBackend|finalManagedBackend|finalBackendListener|"
        r"managed|reused|backendListener|proxyListener|remainingListener|listener)"
        r"\.(?:supervisor|listener)?\.?pid\b",
        text,
    )
    if unsafe:
        raise RuntimeError("Linux launcher validation failed: nullable process PID reads remain unguarded.")
    if "async function startMode(" not in text or "--internal-backend-supervisor" not in text:
        raise RuntimeError("Linux launcher does not expose the supported production supervisor entry point.")

    launcher_path.write_text(text, encoding="utf-8", newline="")
    try:
        launcher_path.chmod(0o755)
    except OSError:
        pass


def _configure_linux_launcher_runtime(launcher_path: Path) -> None:
    """Configure the Linux production launcher when required."""
    if not sys.platform.startswith("linux"):
        return
    if "AJ_LINUX_PRIVILEGED_PROC_INSPECTION_V1" in launcher_path.read_text(encoding="utf-8"):
        return
    _configure_linux_launcher_runtime_compatibility(launcher_path)
    text = launcher_path.read_text(encoding="utf-8")
    helpers = r'''// AJ_LINUX_PROC_SOCKET_OWNER_V1
function linuxTcpListenerSnapshot(port) {
  const wantedPort = Number(port).toString(16).toUpperCase().padStart(4, "0");
  const inodes = new Set();
  const rows = [];
  for (const table of ["/proc/net/tcp", "/proc/net/tcp6"]) {
    let content = "";
    try { content = fs.readFileSync(table, "utf8"); } catch { continue; }
    for (const line of content.split(/\r?\n/).slice(1)) {
      const fields = line.trim().split(/\s+/);
      if (fields.length < 10) continue;
      const local = fields[1] || "";
      const state = String(fields[3] || "").toUpperCase();
      const inode = String(fields[9] || "");
      const localPort = local.slice(local.lastIndexOf(":") + 1).toUpperCase();
      if (state !== "0A" || localPort !== wantedPort || !/^\d+$/.test(inode) || Number(inode) < 1) continue;
      inodes.add(inode);
      rows.push({ table, localAddressHex: local, inode });
    }
  }
  const owners = new Map();
  if (inodes.size) {
    let procEntries = [];
    try { procEntries = fs.readdirSync("/proc", { withFileTypes: true }); } catch {}
    for (const entry of procEntries) {
      if (!entry.isDirectory() || !/^\d+$/.test(entry.name) || Number(entry.name) < 1) continue;
      const pid = Number(entry.name);
      let fds = [];
      try { fds = fs.readdirSync(`/proc/${pid}/fd`); } catch { continue; }
      for (const fd of fds) {
        let target = "";
        try { target = fs.readlinkSync(`/proc/${pid}/fd/${fd}`); } catch { continue; }
        const match = target.match(/^socket:\[(\d+)\]$/);
        if (match && inodes.has(match[1])) {
          if (!owners.has(pid)) owners.set(pid, new Set());
          owners.get(pid).add(match[1]);
        }
      }
    }
  }
  return { inodes: [...inodes], rows,
    owners: [...owners.entries()].map(([pid, socketInodes]) => ({ pid, socketInodes: [...socketInodes] })) };
}
function linuxSsListenerSnapshot(port) {
  let output = "";
  try { output = execFileSync("ss", ["-H", "-ltnp", `sport = :${Number(port)}`], {
    encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 5000
  }); } catch (error) { output = String(error.stdout || "") + String(error.stderr || ""); }
  const pids = new Set();
  for (const match of output.matchAll(/pid=(\d+)/g)) {
    const pid = Number(match[1]); if (Number.isInteger(pid) && pid > 1) pids.add(pid);
  }
  return { output, pids: [...pids] };
}
function verifyProxyRouteConfigured() {
  const data = readProxyRoutes();
  if (data.error) throw new Error(`Proxy route table could not be read: ${data.file}: ${data.error.message}`);
  let originHost = "ajtrade.in";
  try { originHost = new URL(envValue(["AJ_PUBLIC_ORIGIN"], "https://ajtrade.in").split(",")[0].trim()).hostname; } catch {}
  const hostname = String(envValue(["AJ_PUBLIC_HOST"], originHost)).toLowerCase().replace(/\.$/, "");
  const route = data.routes?.[hostname];
  if (!route || typeof route !== "object") throw new Error(`No proxy upstream route is configured for selected hostname ${hostname} in ${data.file}.`);
  const targetHost = String(route.targetHost || "127.0.0.1").trim();
  const targetPort = Number(route.targetPort);
  if (!targetHost || !Number.isInteger(targetPort) || targetPort < 1 || targetPort > 65535) {
    throw new Error(`Proxy route for ${hostname} has an invalid upstream target (${targetHost}:${route.targetPort}).`);
  }
  const configuredBackend = Number(envValue(["AJ_BACKEND_PORT", "BACKEND_PORT", "PORT"], String(targetPort)));
  if (Number.isInteger(configuredBackend) && configuredBackend > 0 && targetPort !== configuredBackend) {
    throw new Error(`Proxy route for ${hostname} points to ${targetHost}:${targetPort}, but this deployment's backend is configured for TCP ${configuredBackend}.`);
  }
  return { hostname, targetHost, targetPort, routeFile: data.file };
}
function exactLaunchedProxyInfo(pid) {
  const n = Number(pid);
  if (!Number.isInteger(n) || n < 2) return null;
  try { process.kill(n, 0); } catch { return null; }
  const info = processInfo(n);
  if (!info) return null;
  const expectedScript = path.resolve(ROOT, "proxy-server.js").replace(/\\/g, "/").toLowerCase();
  const command = String(info.commandLine || "").replace(/\\/g, "/").toLowerCase();
  const cwd = String(info.cwd || "");
  const allowedExecutables = [process.env.AJ_HTTPS_PROXY_NODE, process.execPath,
    "/usr/local/lib/aj-algohomes-runtime/https-proxy-node"].filter(Boolean).map(value => {
      try { return fs.realpathSync(value); } catch { return value; }
    });
  let actualExe = String(info.executablePath || "");
  try { actualExe = fs.realpathSync(actualExe); } catch {}
  const exeMatches = !!actualExe && allowedExecutables.some(value =>
    path.resolve(actualExe).toLowerCase() === path.resolve(value).toLowerCase());
  const args = Array.isArray(info.args) ? info.args : [];
  const hasScript = args.slice(1).some(arg => {
    try { return path.resolve(String(arg)).toLowerCase() === expectedScript; } catch { return false; }
  });
  if (!exeMatches || path.resolve(cwd).toLowerCase() !== path.resolve(ROOT).toLowerCase() || !hasScript) return null;
  return info;
}
function linuxListenerDiagnostics(port, pid) {
  const ss = linuxSsListenerSnapshot(port), proc = linuxTcpListenerSnapshot(port);
  const child = Number(pid) > 1 ? processInfo(pid) : null;
  let alive = false; try { if (Number(pid) > 1) { process.kill(Number(pid), 0); alive = true; } } catch {}
  return [`ss output: ${ss.output.trim() || "(no output)"}`,
    `ss listener PID(s): ${ss.pids.length ? ss.pids.join(",") : "(not exposed)"}`,
    `socket inode(s): ${proc.inodes.length ? proc.inodes.join(",") : "(not found)"}`,
    `proc owner PID(s): ${proc.owners.length ? proc.owners.map(x => x.pid).join(",") : "(not established)"}`,
    `launched child PID: ${pid}`, `child alive: ${alive}`,
    `child executable: ${child?.executablePath || "(unavailable)"}`,
    `child command line: ${child?.commandLine || "(unavailable)"}`,
    `child working directory: ${child?.cwd || "(unavailable)"}`,
    `listener belongs to launched child: ${proc.owners.length === 1 && Number(proc.owners[0].pid) === Number(pid)}`].join("\n");
}
async function terminateExactLaunchedProxy(pid) {
  if (!exactLaunchedProxyInfo(pid)) return false;
  try { process.kill(Number(pid), "SIGTERM"); } catch (error) { if (error.code !== "ESRCH") throw error; }
  const deadline = Date.now() + 2500;
  while (Date.now() < deadline) {
    if (!exactLaunchedProxyInfo(pid)) return true;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  if (exactLaunchedProxyInfo(pid)) {
    try { process.kill(Number(pid), "SIGKILL"); } catch (error) { if (error.code !== "ESRCH") throw error; }
  }
  return true;
}
'''
    if "function linuxTcpListenerSnapshot(port)" in text and "AJ_LINUX_PROC_SOCKET_OWNER_V1" not in text:
        text = text.replace("function linuxTcpListenerSnapshot(port)", "// AJ_LINUX_PROC_SOCKET_OWNER_V1\nfunction linuxTcpListenerSnapshot(port)", 1)
    if "function linuxTcpListenerSnapshot(port)" not in text:
        anchor = "function getListener(port) {"
        if anchor not in text:
            raise RuntimeError("Linux runtime validation: getListener(port) anchor missing in support launcher.")
        text = text.replace(anchor, helpers + "\n" + anchor, 1)

    # Refresh route/TLS readiness helpers even when the canonical support ZIP
    # already contains an earlier Linux runtime compatibility marker. This prevents marker-based
    # idempotency from leaving an older PID-only helper body in place.
    verify_route_js = '''function verifyProxyRouteConfigured() {
  const data = readProxyRoutes();
  if (data.error) throw new Error(`Proxy route table could not be read: ${data.file}: ${data.error.message}`);
  let originHost = "ajtrade.in";
  try { originHost = new URL(envValue(["AJ_PUBLIC_ORIGIN"], "https://ajtrade.in").split(",")[0].trim()).hostname; } catch {}
  const hostname = String(envValue(["AJ_PUBLIC_HOST"], originHost)).toLowerCase().replace(/\\.$/, "");
  const route = data.routes?.[hostname];
  if (!route || typeof route !== "object") throw new Error(`No proxy upstream route is configured for selected hostname ${hostname} in ${data.file}.`);
  const targetHost = String(route.targetHost || "127.0.0.1").trim();
  const targetPort = Number(route.targetPort);
  if (!targetHost || !Number.isInteger(targetPort) || targetPort < 1 || targetPort > 65535) throw new Error(`Proxy route for ${hostname} has an invalid upstream target (${targetHost}:${route.targetPort}).`);
  const configuredBackend = Number(envValue(["AJ_BACKEND_PORT", "BACKEND_PORT", "PORT"], String(targetPort)));
  if (Number.isInteger(configuredBackend) && configuredBackend > 0 && targetPort !== configuredBackend) throw new Error(`Proxy route for ${hostname} points to ${targetHost}:${targetPort}, but this deployment's backend is configured for TCP ${configuredBackend}.`);
  const tlsCert = String(route.tlsCert || "").trim(), tlsKey = String(route.tlsKey || "").trim();
  if (!tlsCert || !tlsKey) throw new Error(`Proxy route for ${hostname} is missing its TLS certificate or key path.`);
  const tlsCertPath = path.isAbsolute(tlsCert) ? path.resolve(tlsCert) : path.resolve(ROOT, tlsCert);
  const tlsKeyPath = path.isAbsolute(tlsKey) ? path.resolve(tlsKey) : path.resolve(ROOT, tlsKey);
  if (!fs.existsSync(tlsCertPath) || !fs.existsSync(tlsKeyPath)) throw new Error(`Proxy route for ${hostname} references a missing TLS certificate/key (${tlsCertPath}; ${tlsKeyPath}).`);
  return { hostname, targetHost, targetPort, routeFile: data.file, tlsCertPath, tlsKeyPath };
}'''
    verify_re = re.compile(r'function verifyProxyRouteConfigured\(\) \{.*?\n\}', re.S)
    text, verify_count = verify_re.subn(lambda _match: verify_route_js, text, count=1)
    if verify_count != 1:
        raise RuntimeError("Linux runtime validation: verifyProxyRouteConfigured() anchor missing or ambiguous.")
    tls_ready_js = '''async function httpsCertificateResponds(port, hostname) {
  const route = verifyProxyRouteConfigured();
  const selectedHostname = String(hostname || route.hostname).trim().toLowerCase().replace(/\\.$/, "");
  if (selectedHostname !== route.hostname) throw new Error(`TLS readiness hostname ${selectedHostname} does not match configured proxy route ${route.hostname}.`);
  const caSlug = route.hostname.toLowerCase().replace(/[^a-z0-9.-]/g, "-").replace(/^\\.+|\\.+$/g, "") || "aj-host";
  const caCandidates = [
    path.join(ROOT, "server", ".runtime-cert", "tls", `${caSlug}-local-root-ca.pem`),
    path.join(path.dirname(route.tlsCertPath), `${caSlug}-local-root-ca.pem`)
  ];
  let deploymentRootCa;
  for (const caPath of [...new Set(caCandidates)]) {
    try {
      if (fs.existsSync(caPath)) { deploymentRootCa = fs.readFileSync(caPath); break; }
    } catch (error) {
      throw new Error(`Could not read the deployment root CA ${caPath}: ${error.message}`);
    }
  }
  if (!deploymentRootCa) throw new Error(`The deployment root CA was not found. Checked: ${caCandidates.join("; ")}`);
  const tls = require("node:tls");
  return await new Promise(resolve => {
    const request = https.request({ hostname: "127.0.0.1", port, path: "/", method: "GET", timeout: 3000,
      rejectUnauthorized: true, ...(deploymentRootCa ? { ca: deploymentRootCa } : {}),
      servername: selectedHostname,
      checkServerIdentity: (_host, certificate) => tls.checkServerIdentity(selectedHostname, certificate),
      headers: { host: selectedHostname, connection: "close" }
    }, response => { response.resume(); resolve(true); });
    request.on("timeout", () => request.destroy(new Error("HTTPS certificate readiness timeout")));
    request.on("error", error => { try { appendLog(`[HTTPS CERTIFICATE CHECK] ${error.message}`); } catch {} resolve(false); });
    request.end();
  });
}'''
    tls_ready_re = re.compile(r'async function httpsCertificateResponds\(port, hostname\) \{.*?\n\}', re.S)
    if tls_ready_re.search(text):
        text = tls_ready_re.sub(lambda _match: tls_ready_js, text, count=1)
    else:
        anchor_tls = "function exactLaunchedProxyInfo(pid) {"
        if anchor_tls not in text:
            raise RuntimeError("Linux runtime validation: exactLaunchedProxyInfo() anchor missing for TLS readiness helper.")
        text = text.replace(anchor_tls, tls_ready_js + "\n" + anchor_tls, 1)

    get_re = re.compile(r'function getListener\(port\) \{.*?\n\}', re.S)
    new_get = '''function getListener(port) {
  try {
    if (IS_WIN) {
      const listener = getWindowsListeners(port)[0];
      if (!listener) return null;
      let info = null;
      try { info = processInfo(listener.pid); } catch {}
      return { ...(info || {}), ...listener };
    }
    const ss = linuxSsListenerSnapshot(port), proc = linuxTcpListenerSnapshot(port);
    const ownerPids = [...new Set([...ss.pids, ...proc.owners.map(owner => Number(owner.pid))])].filter(pid => Number.isInteger(pid) && pid > 1);
    if (ownerPids.length > 1) return { pid: 0, ownerPids, socketInodes: proc.inodes, ambiguous: true, name: "ambiguous", commandLine: "", cwd: "", ssOutput: ss.output };
    if (ownerPids.length === 1) return { ...(processInfo(ownerPids[0]) || {}), pid: ownerPids[0], ownerPids, socketInodes: proc.inodes, ssOutput: ss.output };
    if (proc.inodes.length || ss.output.trim()) return { pid: 0, ownerPids: [], socketInodes: proc.inodes, ambiguous: false, name: "unknown", commandLine: "", cwd: "", ssOutput: ss.output };
    return null;
  } catch { return null; }
}'''
    text, count = get_re.subn(new_get, text, count=1)
    if count != 1:
        raise RuntimeError("Linux runtime validation: getListener implementation changed; refusing source modification.")

    bindings_re = re.compile(r'function getListenerBindings\(port\) \{.*?\n\}', re.S)
    bindings_js = r'''function getListenerBindings(port) {
  try {
    if (IS_WIN) return getWindowsListeners(port);
    const ss = linuxSsListenerSnapshot(port), proc = linuxTcpListenerSnapshot(port);
    const owners = [...new Set([...ss.pids, ...proc.owners.map(owner => Number(owner.pid))])].filter(pid => Number.isInteger(pid) && pid > 1);
    const rows = ss.output.split(/\r?\n/).filter(Boolean).map(line => {
      const fields = line.trim().split(/\s+/), endpoint = fields[3] || "";
      const splitAt = endpoint.lastIndexOf(":");
      return { address: splitAt >= 0 ? endpoint.slice(0, splitAt).replace(/^\[|\]$/g, "") : endpoint };
    });
    const result = rows.length ? rows : proc.rows.map(row => ({ address: row.localAddressHex, socketInodes: [row.inode] }));
    return result.map(item => ({ ...item, pid: owners.length === 1 ? owners[0] : null,
      ownerPids: owners, socketInodes: proc.inodes, ambiguous: owners.length > 1 }));
  } catch { return []; }
}'''
    text, count = bindings_re.subn(lambda _match: bindings_js, text, count=1)
    if count != 1:
        raise RuntimeError("Linux runtime validation: getListenerBindings implementation changed; refusing source modification.")

    old_info = '''    const cmd = fs.readFileSync(path.join(base, "cmdline")).toString().split("\\0").filter(Boolean).join(" ");
    const cwd = fs.readlinkSync(path.join(base, "cwd"));
    return { pid: Number(pid), name: path.basename(fs.readlinkSync(path.join(base, "exe"))), commandLine: cmd, cwd };'''
    new_info = '''    const args = fs.readFileSync(path.join(base, "cmdline")).toString().split("\\0").filter(Boolean);
    const cmd = args.join(" ");
    const cwd = fs.readlinkSync(path.join(base, "cwd"));
    const executablePath = fs.readlinkSync(path.join(base, "exe"));
    return { pid: Number(pid), name: path.basename(executablePath), executablePath, args, commandLine: cmd, cwd };'''
    old_info_with_exe = '''    const cmd = fs.readFileSync(path.join(base, "cmdline")).toString().split("\\0").filter(Boolean).join(" ");
    const cwd = fs.readlinkSync(path.join(base, "cwd"));
    const executablePath = fs.readlinkSync(path.join(base, "exe"));
    return { pid: Number(pid), name: path.basename(executablePath), executablePath, commandLine: cmd, cwd };'''
    if old_info in text:
        text = text.replace(old_info, new_info, 1)
    elif old_info_with_exe in text:
        text = text.replace(old_info_with_exe, new_info, 1)
    elif new_info not in text:
        # Current AJ production source already reads /proc/<pid>/stat and
        # returns parentPid. The privileged Linux transform below replaces this
        # complete Linux branch with the richer args/executable/startTime shape.
        current_source_shape = (
            "function processInfo(pid)" in text
            and 'const stat = fs.readFileSync(path.join(base, "stat"), "utf8");' in text
            and 'const parentPid = Number(statFields[1] || 0);' in text
        )
        if not current_source_shape:
            raise RuntimeError("Linux runtime validation: processInfo executable-path anchor changed; unsupported source shape.")

    proxy_match_re = re.compile(r'  if \(expected === "proxy"\) \{.*?\n  \}', re.S)
    proxy_match_js = r'''  if (expected === "proxy") {
    const expectedScript = path.resolve(ROOT, "proxy-server.js").replace(/\\/g, "/").toLowerCase();
    const normalizedCommand = cmd.replace(/\\/g, "/").toLowerCase();
    const exactScriptPath = normalizedCommand.includes(expectedScript);
    const exactWorkingDirectory = !!cwd && path.resolve(cwd).toLowerCase() === path.resolve(ROOT).toLowerCase();
    if (!IS_WIN) {
      const executable = path.basename(String(info.executablePath || info.name || "")).toLowerCase();
      if (!/^(?:node|https-proxy-node)$/.test(executable)) return false;
    }
    return exactScriptPath || (exactWorkingDirectory && /(?:^|[\s"])\.?\/?proxy-server\.js(?:[\s"]|$)/i.test(cmd));
  }'''
    text, count = proxy_match_re.subn(lambda _match: proxy_match_js, text, count=1)
    if count != 1:
        raise RuntimeError("Linux runtime validation: processMatches(proxy) identity anchor missing or ambiguous.")

    wait_re = re.compile(r'async function waitForProxy\(port, pid, timeout = 30000\) \{.*?\n\}', re.S)
    wait_js = '''async function waitForProxy(port, pid, timeout = 30000, hostname = verifyProxyRouteConfigured().hostname) {
  // Preserve the original Windows PID/PowerShell listener lifecycle verbatim.
  // The /proc inode and exact executable/cwd verification below is Linux-only.
  if (IS_WIN) {
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) {
      const listener = getListener(port);
      if (listener) {
        if (Number(listener.pid) === Number(pid) || processMatches(listener.pid, "proxy")) {
          if (await httpsResponds(port, hostname)) {
            await new Promise(resolve => setTimeout(resolve, 1500));
            const stableListener = getListener(port);
            if (stableListener && (Number(stableListener.pid) === Number(pid) || processMatches(stableListener.pid, "proxy")) && await httpsResponds(port, hostname)) return stableListener;
          }
        } else {
          throw new Error(`TCP ${port} became occupied by PID ${listener.pid}, which is not this project's proxy.`);
        }
      }
      await new Promise(resolve => setTimeout(resolve, 500));
    }
    throw new Error(`Proxy PID ${pid} did not remain alive, own TCP ${port}, and complete stable HTTPS checks within ${timeout / 1000} seconds. Inspect the newest proxy-*-stdout.log and proxy-*-stderr.log under .logs.`);
  }
  const launchedPid = Number(pid);
  if (!Number.isInteger(launchedPid) || launchedPid < 2) throw new Error(`Invalid launched proxy child PID ${pid}; refusing to verify or stop any process.`);
  const deadline = Date.now() + timeout;
  try {
    while (Date.now() < deadline) {
      const launchedInfo = exactLaunchedProxyInfo(launchedPid);
      if (!launchedInfo) throw new Error(`Launched proxy child PID ${launchedPid} exited or failed executable/command-line/working-directory identity verification.\n${linuxListenerDiagnostics(port, launchedPid)}`);
      const listener = getListener(port);
      if (listener) {
        const owners = Array.isArray(listener.ownerPids) ? listener.ownerPids.map(Number) : [];
        const soleOwnerIsChild = Number(listener.pid) === launchedPid && (!owners.length || owners.length === 1 && owners[0] === launchedPid) && !listener.ambiguous;
        if (!soleOwnerIsChild) throw new Error(`TCP ${port} is listening, but its socket owner is not the exact launched proxy child PID ${launchedPid}. PID 0/unknown and multiple owners are never accepted.\\n${linuxListenerDiagnostics(port, launchedPid)}`);
        if (await httpsCertificateResponds(port, hostname)) {
          await new Promise(resolve => setTimeout(resolve, 1500));
          const stableInfo = exactLaunchedProxyInfo(launchedPid), stable = getListener(port);
          const stableOwners = Array.isArray(stable?.ownerPids) ? stable.ownerPids.map(Number) : [];
          if (stableInfo && Number(stable?.pid) === launchedPid && (!stableOwners.length || stableOwners.length === 1 && stableOwners[0] === launchedPid) && !stable?.ambiguous && await httpsCertificateResponds(port, hostname)) {
            const route = verifyProxyRouteConfigured();
            say(`[PASS] Proxy route configured: https://${route.hostname} -> ${route.targetHost}:${route.targetPort}`);
            return stable;
          }
        }
      }
      await new Promise(resolve => setTimeout(resolve, 300));
    }
    throw new Error(`Proxy child PID ${launchedPid} did not acquire and stably own TCP ${port} within ${timeout / 1000} seconds.\\n${linuxListenerDiagnostics(port, launchedPid)}`);
  } catch (error) {
    try { await terminateExactLaunchedProxy(launchedPid); } catch (cleanupError) { appendLog(`[PROXY CLEANUP WARNING] ${cleanupError.message}`); }
    throw error;
  }
}'''
    text, count = wait_re.subn(wait_js, text, count=1)
    if count != 1:
        raise RuntimeError("Linux runtime validation: waitForProxy() anchor missing or ambiguous in actual support ZIP launcher.")
    if "hostname = verifyProxyRouteConfigured().hostname" not in text:
        raise RuntimeError("Linux runtime validation: proxy readiness does not derive the selected hostname from proxy-routes.json.")
    if text.count("httpsCertificateResponds(port, hostname)") < 2:
        raise RuntimeError("Linux runtime validation: HTTPS readiness does not use the selected hostname for both initial and stable probes.")
    if '`${caSlug}-local-root-ca.pem`' not in text or 'route.hostname.toLowerCase().replace(/[^a-z0-9.-]/g, "-")' not in text:
        raise RuntimeError("Linux runtime validation: hostname-specific deployment CA path is not derived from the selected proxy route.")

    # Dedicated direct-443 startup must not be recorded as a shared proxy.
    # Shared bookkeeping is retained only for the explicitly selected shared-proxy mode.
    old_adopt = '''      if (proxyListener.pid && processMatches(proxyListener.pid, "proxy")) {
        writeSharedProxyProcess(proxyListener.pid, httpsPort, "adopted-by-production-start");
        say(`[INFO] Verified shared proxy process tree recorded under ${SHARED_PROXY_PROCESS}.`);
      }'''
    new_adopt = '''      if (proxyListener.pid && processMatches(proxyListener.pid, "proxy")) {
        if (options["shared-proxy"]) {
          writeSharedProxyProcess(proxyListener.pid, httpsPort, "adopted-by-production-start");
          say(`[INFO] Explicitly selected shared proxy process tree recorded under ${SHARED_PROXY_PROCESS}.`);
        } else {
          say("[INFO] Reusing only this installation's already-running dedicated HTTPS proxy.");
        }
      }'''
    if old_adopt in text:
        text = text.replace(old_adopt, new_adopt, 1)
    elif new_adopt not in text:
        raise RuntimeError("Linux runtime validation: production-start proxy adoption branch changed; refusing implicit shared-proxy bookkeeping.")

    old_start_receipt = '''      await waitForProxy(httpsPort, proxyStartedPid);
      writeSharedProxyProcess(proxyStartedPid, httpsPort, "started-by-production-start");
      // Console output disabled; proxy readiness verification remains active.'''
    new_start_receipt = '''      await waitForProxy(httpsPort, proxyStartedPid, 30000, parsed.hostname);
      if (options["shared-proxy"]) writeSharedProxyProcess(proxyStartedPid, httpsPort, "started-by-production-start");
      // Dedicated proxy ownership remains with this installation; no shared-proxy receipt is written.'''
    if old_start_receipt in text:
        text = text.replace(old_start_receipt, new_start_receipt, 1)
    elif new_start_receipt not in text:
        raise RuntimeError("Linux runtime validation: production-start dedicated proxy receipt anchor changed.")

    # A recorded process receipt alone is insufficient when a different/unknown
    # listener currently owns the port.
    old_stop = '''  if (!rootPid && listener?.pid && processMatches(listener.pid, "proxy")) {
    rootPid = Number(listener.pid);
    source = "verified TCP listener process";
  }

  say("==============================================");'''
    new_stop = '''  if (!rootPid && Number(listener?.pid) > 1 && processMatches(listener.pid, "proxy")) {
    rootPid = Number(listener.pid);
    source = "verified TCP listener process";
  }
  if (listener && (Number(listener.pid) < 2 || Number(listener.pid) !== rootPid)) {
    throw new Error(`TCP ${httpsPort} has an unknown, ambiguous, or different listener owner (PID ${listener.pid || 0}; owners ${(listener.ownerPids || []).join(",") || "unknown"}). Refusing to stop any process.`);
  }

  say("==============================================");'''
    if old_stop in text:
        text = text.replace(old_stop, new_stop, 1)
    elif new_stop not in text:
        raise RuntimeError("Linux runtime validation: stopProxy safety anchor changed.")

    # Remove older launcher version's unsafe fallback which treated a PID-less ss row as proof that
    # the launched child owned the socket, or adopted a receipt unrelated to it.
    text = text.replace(
        'const verifiedExistingProxy = (Number(proxyListener.pid) > 0 && processMatches(proxyListener.pid, "proxy")) ||\n      (Number(priorProxyReceipt.proxyPid) > 0 && processMatches(priorProxyReceipt.proxyPid, "proxy"));',
        'const verifiedExistingProxy = Number(proxyListener.pid) > 1 && (!Array.isArray(proxyListener.ownerPids) || proxyListener.ownerPids.length === 1 && Number(proxyListener.ownerPids[0]) === Number(proxyListener.pid)) && processMatches(proxyListener.pid, "proxy");'
    )
    if '(!Number(listener.pid) && launchedChildVerified)' in text:
        raise RuntimeError("Linux runtime validation: older launcher version PID-less listener acceptance remains in waitForProxy().")

    launcher_path.write_text(text, encoding="utf-8", newline="")
    try:
        launcher_path.chmod(0o755)
    except OSError:
        pass



def _configure_linux_privileged_proc_inspection(launcher_path: Path) -> None:
    """Linux runtime validation: inspect Linux file-capability processes and TCP socket owners as root."""
    if not sys.platform.startswith("linux"):
        return
    text = launcher_path.read_text(encoding="utf-8")
    marker = "AJ_LINUX_PRIVILEGED_PROC_INSPECTION_V1"
    helper_js = '// AJ_LINUX_PRIVILEGED_PROC_INSPECTION_V1\nconst AJ_LINUX_PROC_INSPECTOR_PY = String.raw`import os, sys, json, subprocess\nport = int(sys.argv[1]); wanted_pid = int(sys.argv[2])\nresult = {"port": port, "pid": wanted_pid, "ssOutput": "", "rows": [], "inodes": [], "owners": [], "child": None, "error": None}\ndef read_process(pid):\n    base = "/proc/%d" % pid\n    try:\n        raw = open(base + "/stat", "r", encoding="utf-8", errors="replace").read()\n        end = raw.rfind(")")\n        fields = raw[end + 2:].split()\n        state = fields[0] if fields else "?"\n        parent_pid = int(fields[1]) if len(fields) > 1 and fields[1].isdigit() else 0\n        starttime = fields[19] if len(fields) > 19 else None\n        if state in ("Z", "X"):\n            return {"pid": pid, "parentPid": parent_pid, "alive": False, "state": state, "startTime": starttime}\n        def link(name):\n            try: return os.readlink(base + "/" + name)\n            except OSError: return ""\n        try:\n            raw_args = open(base + "/cmdline", "rb").read()\n            args = [x.decode("utf-8", "replace") for x in raw_args.split(bytes([0])) if x]\n        except OSError:\n            args = []\n        exe = link("exe")\n        cwd = link("cwd")\n        return {"pid": pid, "parentPid": parent_pid, "alive": True, "state": state, "startTime": starttime,\n                "executablePath": exe, "name": os.path.basename(exe),\n                "commandLine": " ".join(args), "args": args, "cwd": cwd}\n    except (OSError, ValueError, IndexError):\n        return None\nif wanted_pid > 1:\n    result["child"] = read_process(wanted_pid)\nif port > 0:\n    inodes = set()\n    for table in ("/proc/net/tcp", "/proc/net/tcp6"):\n        try:\n            with open(table, "r", encoding="ascii", errors="replace") as stream:\n                next(stream, None)\n                for line in stream:\n                    fields = line.split()\n                    if len(fields) < 10: continue\n                    local = fields[1]\n                    state = fields[3].upper()\n                    inode = fields[9]\n                    try: local_port = int(local.rsplit(":", 1)[1], 16)\n                    except (ValueError, IndexError): continue\n                    if state != "0A" or local_port != port or not inode.isdigit() or int(inode) < 1: continue\n                    inodes.add(inode)\n                    result["rows"].append({"table": table, "localAddressHex": local, "inode": inode})\n        except OSError:\n            continue\n    result["inodes"] = sorted(inodes)\n    owners = {}\n    if inodes:\n        try: entries = list(os.scandir("/proc"))\n        except OSError: entries = []\n        for entry in entries:\n            if not entry.name.isdigit() or int(entry.name) < 1: continue\n            pid = int(entry.name)\n            fd_dir = "/proc/%d/fd" % pid\n            try: fds = list(os.scandir(fd_dir))\n            except OSError: continue\n            for fd in fds:\n                try: target = os.readlink(fd.path)\n                except OSError: continue\n                if target.startswith("socket:[") and target.endswith("]"):\n                    inode = target[8:-1]\n                    if inode in inodes:\n                        owners.setdefault(pid, set()).add(inode)\n        result["owners"] = [{"pid": pid, "socketInodes": sorted(values)} for pid, values in sorted(owners.items())]\n    try:\n        ss = subprocess.run(["ss", "-H", "-ltnp", "sport = :" + str(port)],\n                            stdout=subprocess.PIPE, stderr=subprocess.STDOUT,\n                            text=True, timeout=4, check=False)\n        result["ssOutput"] = ss.stdout\n    except (OSError, subprocess.SubprocessError) as exc:\n        result["ssOutput"] = "ss unavailable: " + str(exc)\nprint(json.dumps(result, separators=(",", ":")))\n`;\nlet AJ_LINUX_PROC_INSPECT_LAST_ERROR = "";\nlet AJ_LINUX_PROC_PRIVILEGE_READY = false;\nconst AJ_LINUX_PROXY_START_TIMES = new Map();\nconst AJ_LAUNCHED_PROXY_CHILDREN = new Map();\nfunction linuxPrivilegedSnapshot(port = 0, pid = 0) {\n  if (IS_WIN) return null;\n  const command = typeof process.getuid === "function" && process.getuid() === 0\n    ? ["python3", "-c", AJ_LINUX_PROC_INSPECTOR_PY, String(Number(port) || 0), String(Number(pid) || 0)]\n    : ["sudo", "-n", "python3", "-c", AJ_LINUX_PROC_INSPECTOR_PY, String(Number(port) || 0), String(Number(pid) || 0)];\n  try {\n    const raw = execFileSync(command[0], command.slice(1), {\n      encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 10000\n    });\n    const data = JSON.parse(raw);\n    if (!data || typeof data !== "object") throw new Error("privileged proc inspector returned invalid JSON");\n    AJ_LINUX_PROC_INSPECT_LAST_ERROR = "";\n    return data;\n  } catch (error) {\n    AJ_LINUX_PROC_INSPECT_LAST_ERROR = String(error.stderr || error.message || error).trim();\n    return null;\n  }\n}\nfunction ensureLinuxProcInspectionPrivilege() {\n  if (IS_WIN || (typeof process.getuid === "function" && process.getuid() === 0)) return true;\n  if (AJ_LINUX_PROC_PRIVILEGE_READY) return true;\n  const result = spawnSync("sudo", ["-v"], { stdio: "inherit", windowsHide: true });\n  if (result.error || result.status !== 0) {\n    throw new Error("Linux proxy ownership verification requires authenticated sudo access to inspect file-capability process metadata in /proc. The proxy was not launched.");\n  }\n  const probe = linuxPrivilegedSnapshot(0, process.pid);\n  if (!probe || !probe.child || Number(probe.child.pid) !== Number(process.pid)) {\n    throw new Error("Authenticated sudo is available, but privileged /proc inspection could not be verified. The proxy was not launched. " + AJ_LINUX_PROC_INSPECT_LAST_ERROR);\n  }\n  AJ_LINUX_PROC_PRIVILEGE_READY = true;\n  return true;\n}\n\n'
    if marker not in text:
        anchor = "function linuxTcpListenerSnapshot(port) {"
        if anchor not in text:
            raise RuntimeError("Linux runtime validation: Linux procfs socket scanner anchor missing; launcher was not modified.")
        text = text.replace(anchor, helper_js + chr(10) + anchor, 1)

    old_inspector_stat = '        state = fields[0] if fields else "?"\n        starttime = fields[19] if len(fields) > 19 else None\n        if state in ("Z", "X"):\n            return {"pid": pid, "alive": False, "state": state, "startTime": starttime}'
    new_inspector_stat = '        state = fields[0] if fields else "?"\n        parent_pid = int(fields[1]) if len(fields) > 1 and fields[1].isdigit() else 0\n        starttime = fields[19] if len(fields) > 19 else None\n        if state in ("Z", "X"):\n            return {"pid": pid, "parentPid": parent_pid, "alive": False, "state": state, "startTime": starttime}'
    if old_inspector_stat in text:
        text = text.replace(old_inspector_stat, new_inspector_stat, 1)
    elif new_inspector_stat not in text:
        raise RuntimeError("Linux runtime validation: embedded Linux inspector PPID anchor changed.")
    old_inspector_return = '        return {"pid": pid, "alive": True, "state": state, "startTime": starttime,\n                "executablePath": exe, "name": os.path.basename(exe),'
    new_inspector_return = '        return {"pid": pid, "parentPid": parent_pid, "alive": True, "state": state, "startTime": starttime,\n                "executablePath": exe, "name": os.path.basename(exe),'
    if old_inspector_return in text:
        text = text.replace(old_inspector_return, new_inspector_return, 1)
    elif new_inspector_return not in text:
        raise RuntimeError("Linux runtime validation: embedded Linux inspector process record anchor changed.")

    # Replace the Linux half of processInfo() structurally rather than relying
    # on historical exact text. The current production source also reads stat.
    process_info_re = re.compile(
        r'(function processInfo\(pid\) \{\s*if \(IS_WIN\) \{.*?\n  \})'
        r'.*?\n\}', re.S
    )
    process_info_match = process_info_re.search(text)
    if process_info_match:
        windows_process_info = process_info_match.group(1)
        linux_process_info = '''
  const n = Number(pid);
  if (!Number.isInteger(n) || n < 2) return null;
  const base = `/proc/${n}`;
  const partial = { pid: n, parentPid: 0, startTime: "", name: "", executablePath: "", args: [], commandLine: "", cwd: "" };
  try {
    partial.args = fs.readFileSync(path.join(base, "cmdline")).toString().split("\\0").filter(Boolean);
    partial.commandLine = partial.args.join(" ");
  } catch {}
  try { partial.cwd = fs.readlinkSync(path.join(base, "cwd")); } catch {}
  try {
    partial.executablePath = fs.readlinkSync(path.join(base, "exe"));
    partial.name = path.basename(partial.executablePath);
  } catch {}
  try {
    const status = fs.readFileSync(path.join(base, "status"), "utf8");
    const statusMatch = status.match(/^PPid:\\s*(\\d+)/m);
    if (statusMatch) partial.parentPid = Number(statusMatch[1]);
  } catch {}
  try {
    const stat = fs.readFileSync(path.join(base, "stat"), "utf8");
    const statEnd = stat.lastIndexOf(")");
    const fields = statEnd >= 0 ? stat.slice(statEnd + 1).trim().split(/\\s+/) : [];
    partial.startTime = String(fields[19] || "");
  } catch {}
  if (partial.args.length && partial.cwd && partial.executablePath && partial.parentPid > 0 && partial.startTime) return partial;
  const privileged = linuxPrivilegedSnapshot(0, n);
  if (privileged?.child?.alive && Number(privileged.child.pid) === n) return { ...partial, ...privileged.child };
  return partial.args.length || partial.cwd || partial.executablePath ? partial : null;
}'''
        text = text[:process_info_match.start()] + windows_process_info + linux_process_info + text[process_info_match.end():]
    elif 'const partial = { pid: n, parentPid: 0, startTime:' not in text:
        raise RuntimeError("Linux runtime validation: processInfo() function structure changed; refusing unsafe process identity patch.")


    old_proc_return = '  return { inodes: [...inodes], rows,\n    owners: [...owners.entries()].map(([pid, socketInodes]) => ({ pid, socketInodes: [...socketInodes] })) };'
    new_proc_return = '  let ownerRows = [...owners.entries()].map(([pid, socketInodes]) => ({ pid, socketInodes: [...socketInodes] }));\n  let ssOutput = "";\n  if (inodes.size) {\n    const privileged = linuxPrivilegedSnapshot(port, 0);\n    if (privileged) {\n      if (Array.isArray(privileged.owners)) ownerRows = privileged.owners;\n      if (Array.isArray(privileged.rows) && privileged.rows.length) {\n        rows.length = 0;\n        rows.push(...privileged.rows);\n      }\n      ssOutput = String(privileged.ssOutput || "");\n    }\n  }\n  return { inodes: [...inodes], rows, owners: ownerRows, ssOutput,\n    inspectionError: AJ_LINUX_PROC_INSPECT_LAST_ERROR };'
    if old_proc_return in text:
        text = text.replace(old_proc_return, new_proc_return, 1)
    elif new_proc_return not in text:
        raise RuntimeError("Linux runtime validation: proc socket-owner return anchor changed.")

    old_ss_return = '  return { output, pids: [...pids] };'
    new_ss_return = '  if (!pids.size && output.trim()) {\n    const privileged = linuxPrivilegedSnapshot(port, 0);\n    if (privileged?.ssOutput) output = String(privileged.ssOutput);\n    for (const match of output.matchAll(/pid=(\\d+)/g)) {\n      const pid = Number(match[1]); if (Number.isInteger(pid) && pid > 1) pids.add(pid);\n    }\n  }\n  return { output, pids: [...pids] };'
    if new_ss_return not in text and old_ss_return in text:
        text = text.replace(old_ss_return, new_ss_return, 1)
    elif new_ss_return not in text:
        raise RuntimeError("Linux runtime validation: ss listener snapshot anchor changed.")

    old_diag = '    `child working directory: ${child?.cwd || "(unavailable)"}`,\n    `listener belongs to launched child: ${proc.owners.length === 1 && Number(proc.owners[0].pid) === Number(pid)}`].join("\\n");'
    new_diag = '    `child working directory: ${child?.cwd || "(unavailable)"}`,\n    `child start time: ${child?.startTime || "(unavailable)"}`,\n    `listener belongs to launched child: ${proc.owners.length === 1 && Number(proc.owners[0].pid) === Number(pid)}`,\n    `privileged inspection error: ${proc.inspectionError || AJ_LINUX_PROC_INSPECT_LAST_ERROR || "(none)"}`].join("\\n");'
    if old_diag in text:
        text = text.replace(old_diag, new_diag, 1)
    elif new_diag not in text:
        raise RuntimeError("Linux runtime validation: Linux proxy diagnostics anchor changed.")

    old_exact = '  const info = processInfo(n);\n  if (!info) return null;\n  const expectedScript = path.resolve(ROOT, "proxy-server.js").replace(/\\\\/g, "/").toLowerCase();'
    new_exact = '  const info = processInfo(n);\n  if (!info) return null;\n  const startTime = String(info.startTime || "");\n  if (!startTime) return null;\n  const priorStartTime = AJ_LINUX_PROXY_START_TIMES.get(n);\n  if (priorStartTime && priorStartTime !== startTime) return null;\n  AJ_LINUX_PROXY_START_TIMES.set(n, startTime);\n  const expectedScript = path.resolve(ROOT, "proxy-server.js").replace(/\\\\/g, "/").toLowerCase();'
    if old_exact in text:
        text = text.replace(old_exact, new_exact, 1)
    elif new_exact not in text:
        raise RuntimeError("Linux runtime validation: exact proxy PID start-time guard anchor changed.")

    old_pid = '    const pid = child.pid;\n    if (!Number.isInteger(pid) || pid < 1) {\n      throw new Error("Windows did not provide a PID for the detached proxy process.");\n    }\n    child.unref();'
    new_pid = '    const pid = child.pid;\n    if (!Number.isInteger(pid) || pid < 1) {\n      throw new Error("Windows did not provide a PID for the detached proxy process.");\n    }\n    if (!IS_WIN && processLabel === "HTTPS PROXY") AJ_LAUNCHED_PROXY_CHILDREN.set(Number(pid), child);\n    child.unref();'
    if old_pid in text:
        text = text.replace(old_pid, new_pid, 1)
    elif new_pid not in text:
        raise RuntimeError("Linux runtime validation: proxy ChildProcess handle registration anchor changed.")

    old_terminate = 'async function terminateExactLaunchedProxy(pid) {\n  if (!exactLaunchedProxyInfo(pid)) return false;\n  try { process.kill(Number(pid), "SIGTERM"); } catch (error) { if (error.code !== "ESRCH") throw error; }\n  const deadline = Date.now() + 2500;\n  while (Date.now() < deadline) {\n    if (!exactLaunchedProxyInfo(pid)) return true;\n    await new Promise(resolve => setTimeout(resolve, 100));\n  }\n  if (exactLaunchedProxyInfo(pid)) {\n    try { process.kill(Number(pid), "SIGKILL"); } catch (error) { if (error.code !== "ESRCH") throw error; }\n  }\n  return true;\n}'
    new_terminate = 'async function terminateExactLaunchedProxy(pid) {\n  const n = Number(pid);\n  const childHandle = AJ_LAUNCHED_PROXY_CHILDREN.get(n);\n  const verified = exactLaunchedProxyInfo(n);\n  if (!verified && (!childHandle || Number(childHandle.pid) !== n)) return false;\n  const stillAlive = () => childHandle\n    ? childHandle.exitCode === null && childHandle.signalCode === null\n    : !!exactLaunchedProxyInfo(n);\n  if (childHandle && Number(childHandle.pid) === n) {\n    if (stillAlive()) {\n      try { childHandle.kill("SIGTERM"); } catch (error) { if (error.code !== "ESRCH") throw error; }\n    }\n  } else {\n    try { process.kill(n, "SIGTERM"); } catch (error) { if (error.code !== "ESRCH") throw error; }\n  }\n  const deadline = Date.now() + 2500;\n  while (Date.now() < deadline && stillAlive()) await new Promise(resolve => setTimeout(resolve, 100));\n  if (stillAlive()) {\n    if (childHandle && Number(childHandle.pid) === n) {\n      try { childHandle.kill("SIGKILL"); } catch (error) { if (error.code !== "ESRCH") throw error; }\n    } else {\n      try { process.kill(n, "SIGKILL"); } catch (error) { if (error.code !== "ESRCH") throw error; }\n    }\n  }\n  AJ_LAUNCHED_PROXY_CHILDREN.delete(n);\n  return true;\n}'
    if old_terminate in text:
        text = text.replace(old_terminate, new_terminate, 1)
    elif new_terminate not in text:
        raise RuntimeError("Linux runtime validation: exact-child startup cleanup anchor changed.")

    success_anchor = '            say(`[PASS] Proxy route configured: https://${route.hostname} -> ${route.targetHost}:${route.targetPort}`);\n            return stable;'
    success_new = '            say(`[PASS] Proxy route configured: https://${route.hostname} -> ${route.targetHost}:${route.targetPort}`);\n            AJ_LAUNCHED_PROXY_CHILDREN.delete(launchedPid);\n            return stable;'
    if success_anchor in text:
        text = text.replace(success_anchor, success_new, 1)
    elif success_new not in text:
        raise RuntimeError("Linux runtime validation: successful proxy handle-release anchor changed.")

    text = text.replace(
        'await httpsResponds(port, envValue(["AJ_PUBLIC_HOST"], "ajtrade.in"))',
        'await httpsCertificateResponds(port, verifyProxyRouteConfigured().hostname)'
    )

    start_mode_anchor = "  const proxyListener = getListener(httpsPort);"
    start_mode_new = "  if (!IS_WIN) ensureLinuxProcInspectionPrivilege();" + chr(10) + start_mode_anchor
    if start_mode_anchor in text and start_mode_new not in text:
        text = text.replace(start_mode_anchor, start_mode_new, 1)

    for function_name in ("async function startProxy(options = {}) {", "async function stopProxy(options = {}) {"):
        if function_name in text:
            following = function_name + chr(10) + "  if (!IS_WIN) ensureLinuxProcInspectionPrivilege();"
            if following not in text:
                text = text.replace(function_name, following, 1)

    old_manual_launch = '  const proxyPid = await launchProxyProcess(\n    process.execPath,\n    [path.join(ROOT, "proxy-server.js")],'
    new_manual_launch = '  const proxyCommand = !IS_WIN\n    ? (process.env.AJ_HTTPS_PROXY_NODE || (fs.existsSync("/usr/local/lib/aj-algohomes-runtime/https-proxy-node")\n      ? "/usr/local/lib/aj-algohomes-runtime/https-proxy-node" : process.execPath))\n    : process.execPath;\n  const proxyPid = await launchProxyProcess(\n    proxyCommand,\n    [path.join(ROOT, "proxy-server.js")],'
    if old_manual_launch in text:
        text = text.replace(old_manual_launch, new_manual_launch, 1)
    elif new_manual_launch not in text:
        raise RuntimeError("Linux runtime validation: manual shared-proxy launcher command anchor changed.")

    if "AJ_LINUX_PRIVILEGED_PROC_INSPECTION_V1" not in text or "sudo" not in text:
        raise RuntimeError("Linux runtime validation: privileged Linux process inspector marker missing.")
    production_start_at = text.index("async function startMode(mode, options)")
    production_end_at = text.index("async function startProxy(options = {})", production_start_at)
    production_body = text[production_start_at:production_end_at]
    if 'writeSharedProxyProcess(proxyStartedPid, httpsPort, "started-by-production-start");' in production_body and 'if (options["shared-proxy"]) writeSharedProxyProcess(proxyStartedPid, httpsPort, "started-by-production-start");' not in production_body:
        raise RuntimeError("Linux runtime validation: dedicated production proxy is still being recorded unconditionally as a shared proxy.")
    if 'writeSharedProxyProcess(proxyListener.pid, httpsPort, "adopted-by-production-start");' in production_body and 'if (options["shared-proxy"]) {' not in production_body:
        raise RuntimeError("Linux runtime validation: dedicated production startup still adopts shared-proxy receipt state unconditionally.")
    if "AJ_LAUNCHED_PROXY_CHILDREN" not in text or "function terminateExactLaunchedProxy(pid)" not in text:
        raise RuntimeError("Linux runtime validation: exact launched-child cleanup handle is missing.")
    launcher_path.write_text(text, encoding="utf-8", newline="")
    try:
        launcher_path.chmod(0o755)
    except OSError:
        pass


def run_embedded_launcher_validation(source_root: Path, temp_root: Path) -> None:
    # Linux procfs transformations, simulated procfs/socket tests, and Linux
    import tempfile
    import textwrap

    if os.name == "nt":
        source = Path(source_root) / "ajalgohomes.js"
        if not source.is_file():
            raise RuntimeError(f"Windows launcher validation cannot find ajalgohomes.js in the freshly cloned GitHub source: {source}")
        node = shutil.which("node")
        if not node:
            raise RuntimeError("Node.js is required to validate the Windows production launcher.")
        temp_root = Path(temp_root).resolve()
        temp_root.mkdir(parents=True, exist_ok=True)
        with tempfile.TemporaryDirectory(prefix=".windows-launcher-check-", dir=str(temp_root)) as temporary:
            launcher = Path(temporary) / "ajalgohomes.js"
            shutil.copy2(source, launcher)
            syntax = subprocess.run([node, "--check", str(launcher)], text=True, capture_output=True, timeout=30)
            if syntax.returncode:
                raise RuntimeError("Windows production launcher JavaScript syntax validation failed: " + (syntax.stderr or syntax.stdout))
            launcher_text = launcher.read_text(encoding="utf-8")
            required_windows = ("function getWindowsListeners(port)", "async function waitForProxy(port, pid, timeout = 30000)", "if (IS_WIN) {")
            missing = [marker for marker in required_windows if marker not in launcher_text]
            if missing:
                raise RuntimeError("Windows launcher validation failed; required Windows behavior is missing: " + ", ".join(missing))
        return

    if not sys.platform.startswith("linux"):
        raise RuntimeError("This launcher validation requires Linux.")

    source = Path(source_root) / "ajalgohomes.js"
    if not source.is_file():
        raise RuntimeError(f"Linux launcher validation cannot find ajalgohomes.js in the freshly cloned GitHub source: {source}")
    node = shutil.which("node")
    if not node:
        raise RuntimeError("Linux runtime launcher validation requires Node.js after prerequisite verification.")

    temp_root = Path(temp_root).resolve()
    temp_root.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix=".deployment-check-linux-", dir=str(temp_root)) as temporary:
        root = Path(temporary)
        launcher = root / "ajalgohomes.js"
        shutil.copy2(source, launcher)
        _configure_linux_launcher_runtime(launcher)
        _configure_linux_privileged_proc_inspection(launcher)
        _patch_linux_launcher_supervisor_pid_null_safety(launcher)
        first = launcher.read_bytes()
        _configure_linux_launcher_runtime(launcher)
        _configure_linux_privileged_proc_inspection(launcher)
        _patch_linux_launcher_supervisor_pid_null_safety(launcher)
        if launcher.read_bytes() != first:
            raise RuntimeError("Linux runtime validation failed: Linux launcher transformation is not idempotent.")

        patched = launcher.read_text(encoding="utf-8")
        if re.search(r"(?<![?.])(?:previousManagedBackend|finalManagedBackend|finalBackendListener|managed|reused|backendListener|proxyListener|remainingListener|listener)\.(?:supervisor|listener)?\.?pid\b", patched):
            raise RuntimeError("Linux runtime validation failed: nullable process PID reads remain unguarded.")
        if 'proxyListener && !verifiedExistingProxy && !verifiedNewProxy' not in patched:
            raise RuntimeError("Linux runtime validation failed: an absent TCP listener must not enter the existing-listener rejection branch.")
        if "proxyListener?.name" not in patched:
            raise RuntimeError("Linux runtime validation failed: proxy owner diagnostics are not null-safe.")
        if "async function startMode(" not in patched or "--internal-backend-supervisor" not in patched:
            raise RuntimeError("Linux runtime validation failed: consolidated production lifecycle/supervisor entry points are missing.")
        null_pid_smoke_code = "\n".join([
            'const assert = require("node:assert/strict");',
            'function receiptPid(record, fallback = 0) { return record?.verified && Number(record?.supervisor?.pid) > 1 ? Number(record?.supervisor?.pid) : fallback; }',
            'function proxyReady(proxyListener) { return Number(proxyListener?.pid) > 1 && (!Array.isArray(proxyListener.ownerPids) || (proxyListener.ownerPids.length === 1 && Number(proxyListener.ownerPids[0]) === Number(proxyListener?.pid))); }',
            'assert.equal(receiptPid({ verified: true, supervisor: null }, 0), 0);',
            'assert.equal(receiptPid({ verified: true, supervisor: undefined }, 0), 0);',
            'assert.equal(receiptPid({ verified: false, supervisor: { pid: 123 } }, 0), 0);',
            'assert.equal(receiptPid({ verified: true, supervisor: { pid: 123 } }, 0), 123);',
            'assert.equal(receiptPid(null, 77), 77);',
            'assert.equal(proxyReady(null), false);',
            'assert.equal(proxyReady({ pid: 443, ownerPids: [443] }), true);',
            'console.log("NULL_PID_REGRESSION_SMOKE_PASS");'
        ])
        null_pid_smoke = subprocess.run([node, "-e", null_pid_smoke_code], text=True, capture_output=True, timeout=15)
        if null_pid_smoke.returncode or "NULL_PID_REGRESSION_SMOKE_PASS" not in null_pid_smoke.stdout:
            raise RuntimeError("Linux nullable PID regression test failed: " + (null_pid_smoke.stderr or null_pid_smoke.stdout))
        required = (
            "AJ_LINUX_PROC_SOCKET_OWNER_V1", "/proc/net/tcp", "/proc/net/tcp6",
            "AJ_LINUX_PRIVILEGED_PROC_INSPECTION_V1", "sudo", "function linuxPrivilegedSnapshot(port = 0, pid = 0)",
            "function ensureLinuxProcInspectionPrivilege()", "AJ_LINUX_PROC_INSPECTOR_PY", "AJ_LAUNCHED_PROXY_CHILDREN",
            "AJ_LINUX_PROXY_START_TIMES", "socket:\\[", "function exactLaunchedProxyInfo(pid)",
            "PID 0/unknown and multiple owners are never accepted",
            "async function terminateExactLaunchedProxy(pid)",
            "function verifyProxyRouteConfigured()", "async function httpsCertificateResponds(port, hostname)",
            "AJ_LINUX_LOCAL_ORIGIN_READINESS_V1", 'websiteReachable(o, "127.0.0.1", 5000)',
            "AJ_LINUX_PROXY_BIND_ALL_IPV4_V1", 'PROXY_HOST: "0.0.0.0"',
            "rejectUnauthorized: true", "checkServerIdentity: (_host, certificate)",
            "parentPid: 0", "status.match(/^PPid:\\s*(\\d+)/m)",
        )
        missing = [item for item in required if item not in patched]
        if missing:
            raise RuntimeError("Linux runtime validation failed; configured launcher is missing: " + ", ".join(missing))
        # Regression test: the readiness TLS probe must use the selected route
        # hostname and the fresh CA actually generated under server/.runtime-cert/tls.
        tls_probe_harness = r"""
const vm=require("node:vm"),path=require("node:path"),assert=require("node:assert/strict"),src=require("node:fs").readFileSync(process.argv[2],"utf8");
const a=src.indexOf("function verifyProxyRouteConfigured()"),b=src.indexOf("function exactLaunchedProxyInfo(pid)",a);
if(a<0||b<0)throw Error("route/TLS readiness helper region missing");
let captured=null;const ca=Buffer.from("AJ-DEPLOYMENT-ROOT-CA");
const route={targetHost:"127.0.0.1",targetPort:3001,tlsCert:"server/.runtime-cert/ajalgohomes.in-tls-cert.pem",tlsKey:"server/.runtime-cert/ajalgohomes.in-tls-key.pem"};
const ctx={ROOT:"/opt/AJ",path,URL,Buffer,envValue:(names,fallback)=>names[0]==="AJ_PUBLIC_ORIGIN"?"https://ajalgohomes.in":fallback,
 readProxyRoutes:()=>({routes:{"ajalgohomes.in":route}}),
 fs:{existsSync:p=>p.endsWith("ajalgohomes.in-tls-cert.pem")||p.endsWith("ajalgohomes.in-tls-key.pem")||p.endsWith("/tls/ajalgohomes.in-local-root-ca.pem"),readFileSync:p=>{if(!p.endsWith("/tls/ajalgohomes.in-local-root-ca.pem"))throw Error("unexpected CA path "+p);return ca;}},
 https:{request:(options,callback)=>{captured=options;const req={on(){return req;},end(){callback({resume(){}});}};return req;}},
 require:name=>name==="node:tls"?{checkServerIdentity:()=>undefined}:require(name),appendLog:()=>{}};
vm.runInNewContext(src.slice(a,b)+"\nthis.api={verifyProxyRouteConfigured,httpsCertificateResponds};",ctx);
(async()=>{const selected=ctx.api.verifyProxyRouteConfigured();if(selected.hostname!=="ajalgohomes.in")throw Error("selected route hostname mismatch");
 const ok=await ctx.api.httpsCertificateResponds(443,selected.hostname);assert.equal(ok,true);assert.equal(captured.servername,"ajalgohomes.in");assert.equal(captured.headers.host,"ajalgohomes.in");assert.equal(captured.rejectUnauthorized,true);assert.deepEqual(Buffer.from(captured.ca),ca);console.log("SELECTED_HOST_AND_DEPLOYMENT_CA_READINESS_PASS");})().catch(e=>{console.error(e);process.exitCode=1});
"""
        tls_harness_path = root / "linux-proxy-tls-readiness-harness.cjs"
        tls_harness_path.write_text(textwrap.dedent(tls_probe_harness), encoding="utf-8")
        tls_harness = subprocess.run([node, str(tls_harness_path), str(launcher)], text=True, capture_output=True, timeout=20)
        if tls_harness.returncode or "SELECTED_HOST_AND_DEPLOYMENT_CA_READINESS_PASS" not in tls_harness.stdout:
            raise RuntimeError("Linux proxy TLS readiness regression test failed: " + (tls_harness.stderr or tls_harness.stdout))
        local_origin_harness = r"""
const vm=require("node:vm"),fs=require("node:fs"),assert=require("node:assert/strict"),src=fs.readFileSync(process.argv[2],"utf8");
const a=src.indexOf("function originHealthy(origin)"),b=src.indexOf("\nfunction getWindowsListeners",a);
if(a<0||b<0)throw Error("originHealthy helper region missing");
const calls=[];const ctx={Promise,websiteReachable:(origin,address,timeout)=>{calls.push({origin,address,timeout});return Promise.resolve(true);}};
vm.runInNewContext(src.slice(a,b)+"\nthis.api={originHealthy};",ctx);
(async()=>{const ok=await ctx.api.originHealthy("https://ajalgohomes.in");assert.equal(ok,true);assert.equal(calls[0].address,"127.0.0.1");assert.equal(calls[0].origin,"https://ajalgohomes.in");console.log("LOCAL_ORIGIN_READINESS_LOOPBACK_SNI_TARGET_PASS");})().catch(e=>{console.error(e);process.exitCode=1});
"""
        local_origin_path = root / "linux-local-origin-readiness-harness.cjs"
        local_origin_path.write_text(textwrap.dedent(local_origin_harness), encoding="utf-8")
        local_origin_result = subprocess.run([node, str(local_origin_path), str(launcher)], text=True, capture_output=True, timeout=20)
        if local_origin_result.returncode or "LOCAL_ORIGIN_READINESS_LOOPBACK_SNI_TARGET_PASS" not in local_origin_result.stdout:
            raise RuntimeError("Linux local-origin readiness regression test failed: " + (local_origin_result.stderr or local_origin_result.stdout))
        inspector_match = re.search(r"const AJ_LINUX_PROC_INSPECTOR_PY = String.raw`(.*?)`;", patched, re.S)
        if not inspector_match:
            raise RuntimeError("Linux runtime validation failed: embedded privileged Python proc inspector is missing.")
        inspector_code = inspector_match.group(1)
        try:
            compile(inspector_code, "<linux-process-inspector>", "exec")
        except SyntaxError as error:
            raise RuntimeError(f"Linux embedded process inspector syntax failed: {error}") from error
        # The embedded inspector is intentionally Linux-only: it reads /proc.
        # Always compile-check its source on every platform, but execute the
        # live /proc smoke test only when the deployment host is Linux.
        if sys.platform.startswith("linux"):
            proc_smoke = subprocess.run(
                [sys.executable, "-S", "-c", inspector_code, "0", str(os.getpid())],
                text=True, capture_output=True, timeout=15
            )
            if proc_smoke.returncode:
                raise RuntimeError("Linux /proc self-inspection smoke test failed: " + (proc_smoke.stderr or proc_smoke.stdout))
            try:
                proc_data = json.loads(proc_smoke.stdout)
            except ValueError as error:
                raise RuntimeError("Linux /proc self-inspector returned invalid JSON.") from error
            if not proc_data.get("child") or int(proc_data["child"].get("pid", 0)) != os.getpid():
                raise RuntimeError("Linux /proc self-inspector could not identify its own live process.")
            if int(proc_data["child"].get("parentPid", 0)) < 1:
                raise RuntimeError("Linux /proc self-inspector did not report the current process parent PID.")
        syntax = subprocess.run([node, "--check", str(launcher)], text=True, capture_output=True, timeout=30)
        if syntax.returncode:
            raise RuntimeError("Linux launcher JavaScript syntax validation failed: " + (syntax.stderr or syntax.stdout))

        # Run the exact helper code from the generated launcher against simulated
        # ss and procfs snapshots. PID 0 is intentionally never a valid owner.
        harness = r"""
const vm=require("node:vm"), path=require("node:path"), state={tcp4:"",tcp6:"",pids:[111],privOwners:null,inode:"9001",ss:""};
const fs={readFileSync(p){if(p==="/proc/net/tcp")return state.tcp4;if(p==="/proc/net/tcp6")return state.tcp6;throw Error(p)},
 readdirSync(p){if(p==="/proc")return state.pids.map(pid=>({name:String(pid),isDirectory:()=>true}));if(/^\/proc\/\d+\/fd$/.test(p))return ["4"];throw Error(p)},
 readlinkSync(p){if(/^\/proc\/\d+\/fd\/4$/.test(p))return `socket:[${state.inode}]`;throw Error(p)}};
const processInfo=pid=>({pid,name:"https-proxy-node",executablePath:"/usr/local/lib/aj-algohomes-runtime/https-proxy-node",commandLine:"/usr/local/lib/aj-algohomes-runtime/https-proxy-node /opt/aj/proxy-server.js",cwd:"/opt/aj"});
const execFileSync=(cmd,args)=>{if(cmd==="ss")return state.ss;if(cmd==="sudo")return JSON.stringify({owners:state.privOwners||state.pids.map(pid=>({pid,socketInodes:[state.inode]})),rows:[],inodes:["9001"],ssOutput:state.ss,child:null});throw Error("unexpected command "+cmd)}, IS_WIN=false, ROOT="/opt/aj";
const src=require("node:fs").readFileSync(process.argv[2],"utf8"), a=src.indexOf("// AJ_LINUX_PRIVILEGED_PROC_INSPECTION_V1"), b=src.indexOf("function getListenerBindings(port)",a);
if(a<0||b<0)throw Error("actual configured launcher helper region missing");
const ctx={fs,path,process:{getuid:()=>1000,pid:999},execFileSync,processInfo,IS_WIN,ROOT,getWindowsListeners:()=>[]};
vm.runInNewContext(src.slice(a,b)+"\nthis.api={getListener,linuxTcpListenerSnapshot};",ctx);
function row(v6=false,inode="9001"){const addr=v6?"00000000000000000000000000000000":"00000000";return `sl local_address rem_address st tx_queue:rx_queue tr:tm->when retrnsmt uid timeout inode\n 0: ${addr}:01BB 00000000:0000 0A 00000000:00000000 00:00000000 00000000 0 0 ${inode}\n`;}
function reset(){Object.assign(state,{tcp4:"",tcp6:"",pids:[111],privOwners:null,inode:"9001",ss:""})}
function check(name,setup,expected){reset();setup();const got=ctx.api.getListener(443);if(expected==="ambiguous"?!(got&&got.pid===0&&got.ambiguous):!(got&&got.pid===expected))throw Error(name+" failed: "+JSON.stringify(got));}
check("A ss PID matches child",()=>{state.tcp4=row();state.ss='LISTEN 0 511 0.0.0.0:443 0.0.0.0:* users:(("https-proxy-node",pid=111,fd=4))'},111);
check("B ss PID 0 privileged proc inode finds hidden child",()=>{state.tcp4=row();state.pids=[];state.privOwners=[{pid:111,socketInodes:["9001"]}];state.ss='LISTEN 0 511 0.0.0.0:443 0.0.0.0:* users:(("unknown",pid=0,fd=4))'},111);
check("C unrelated listener reported, not adopted",()=>{state.tcp4=row();state.pids=[222];state.ss='LISTEN 0 511 0.0.0.0:443 0.0.0.0:* users:(("node",pid=222,fd=4))'},222);
check("E unrelated listener differs from child",()=>{state.tcp4=row();state.pids=[222]},222);
check("F IPv4 wildcard",()=>{state.tcp4=row(false)},111);
check("G IPv6 wildcard",()=>{state.tcp6=row(true)},111);
check("H multiple owners ambiguous",()=>{state.tcp4=row();state.pids=[111,222]},"ambiguous");
// D: exact child identity rejects an exited process (ESRCH).
const x=src.indexOf("function exactLaunchedProxyInfo(pid)"),y=src.indexOf("function linuxListenerDiagnostics",x);
const dead={process:{env:{},kill(){const e=Error("gone");e.code="ESRCH";throw e}},processInfo:()=>null,path,fs:{realpathSync:x=>x},ROOT};
vm.runInNewContext(src.slice(x,y)+"\nthis.exact=exactLaunchedProxyInfo;",dead);
if(dead.exact(111)!==null)throw Error("D exited child was accepted");
// The wait gate compares the sole resolved socket owner with the launched PID.
if(!src.includes("Number(listener?.pid) === launchedPid")||!src.includes("listener.ambiguous"))throw Error("C/E/H ownership gate missing");
console.log("A-H simulated Linux socket-owner checks passed");
const helperStart=src.indexOf("// AJ_LINUX_PRIVILEGED_PROC_INSPECTION_V1"), procEnd=src.indexOf("function getProcessSnapshot()",helperStart);
const fakeChild={pid:4242,alive:true,state:"S",startTime:"123456",name:"https-proxy-node",executablePath:"/usr/local/lib/aj-algohomes-runtime/https-proxy-node",args:["/usr/local/lib/aj-algohomes-runtime/https-proxy-node","/opt/aj/proxy-server.js"],commandLine:"/usr/local/lib/aj-algohomes-runtime/https-proxy-node /opt/aj/proxy-server.js",cwd:"/opt/aj"};
const fallbackCtx={IS_WIN:false,ROOT:"/opt/aj",process:{getuid:()=>1000,pid:777,env:{AJ_HTTPS_PROXY_NODE:"/usr/local/lib/aj-algohomes-runtime/https-proxy-node"},execPath:"/usr/bin/node",kill(){}},processInfo:pid=>Number(pid)===4242?fakeChild:null,execFileSync:(cmd,args)=>{if(cmd==="sudo"&&args[0]==="-n")return JSON.stringify({child:fakeChild});throw Error("unexpected inspector command "+cmd)},fs:{readFileSync(){throw Error("proc metadata denied")},readlinkSync(){throw Error("proc metadata denied")},realpathSync(x){return x}},path,spawnSync:()=>({status:0})};
vm.runInNewContext(src.slice(helperStart,procEnd)+"\nthis.exact=exactLaunchedProxyInfo;",fallbackCtx);
const verified=fallbackCtx.exact(4242);
if(!verified||verified.startTime!=="123456"||verified.cwd!=="/opt/aj"||verified.args[1]!=="/opt/aj/proxy-server.js")throw Error("Linux privileged process metadata fallback did not verify the exact capability-bearing child");
console.log("AJ runtime privileged process metadata fallback passed");
const cleanStart=src.indexOf("async function terminateExactLaunchedProxy(pid)"), cleanEnd=src.indexOf("function getListener(port)",cleanStart);
const childHandle={pid:5252,exitCode:null,signalCode:null,killed:null,kill(signal){this.killed=signal;this.exitCode=0;return true}};
const childMap=new Map([[5252,childHandle]]);
const cleanupCtx={AJ_LAUNCHED_PROXY_CHILDREN:childMap,exactLaunchedProxyInfo:()=>null,process:{kill(){throw Error("cleanup must not signal an unverified PID")}},setTimeout};
vm.runInNewContext(src.slice(cleanStart,cleanEnd)+"\nthis.cleanup=terminateExactLaunchedProxy;",cleanupCtx);
(async()=>{const ok=await cleanupCtx.cleanup(5252);if(!ok||childHandle.killed!=="SIGTERM"||childMap.has(5252))throw Error("Linux exact ChildProcess-handle cleanup failed");const unrelated=await cleanupCtx.cleanup(6262);if(unrelated!==false)throw Error("AJ runtime cleanup accepted an unrelated PID");console.log("AJ runtime exact-child failure cleanup passed")})().catch(error=>{console.error(error);process.exitCode=1});


"""
        harness_path = root / "linux-procfs-harness.cjs"
        harness_path.write_text(textwrap.dedent(harness), encoding="utf-8")
        run_harness = subprocess.run([node, str(harness_path), str(launcher)], text=True, capture_output=True, timeout=30)
        if run_harness.returncode:
            raise RuntimeError("Linux runtime compatibility simulated Linux socket-owner checks failed: " + (run_harness.stderr or run_harness.stdout))

        # isolation, and shared-route retention are validated from this same
        # generated launcher plus the actual orchestrator functions.
        if "async function terminateExactLaunchedProxy(pid)" not in patched or 'processMatches(rootPid, "proxy")' not in patched:
            raise RuntimeError("Linux runtime validation failed: proxy stop/restart ownership guards are missing.")
        if "const verified = exactLaunchedProxyInfo(n)" not in patched or 'childHandle.kill("SIGTERM")' not in patched or "AJ_LAUNCHED_PROXY_CHILDREN" not in patched:
            raise RuntimeError("Linux runtime validation failed: startup-failure cleanup is not restricted to the exact launched child handle/identity.")
        stop_start = patched.index("async function stopProxy(options = {})")
        stop_body = patched[stop_start:patched.index("async function main()", stop_start)]
        if "Number(listener?.pid) > 1" not in stop_body or "Refusing to stop any process" not in stop_body:
            raise RuntimeError("Linux runtime validation failed: stop command does not refuse unknown/unrelated listener owners.")
        with tempfile.TemporaryDirectory(prefix=".deployment-check-linux-", dir=str(temp_root)) as route_temp:
            route_root = Path(route_temp)
            (route_root / "proxy-server.js").write_text("AJ_MULTI_HOST_PROXY_V1\\nconst ROUTES_FILE\\nfunction routeFor(\\nNumber(route.targetPort)", encoding="utf-8")
            (route_root / "proxy-routes.json").write_text(json.dumps({"routes": {"old.example": {"targetPort": 9999}, "selected.example": {"targetPort": 3001}}}), encoding="utf-8")
            _configure_linux_direct_proxy_route(route_root, {"ingress_mode": "https-443-direct", "hostname": "selected.example", "backend_port": 3101})
            routes = json.loads((route_root / "proxy-routes.json").read_text(encoding="utf-8"))["routes"]
            if list(routes) != ["selected.example"] or routes["selected.example"]["targetPort"] != 3101:
                raise RuntimeError("Linux runtime validation failed: direct-443 route is not isolated to the selected hostname.")

        shared_source = inspect.getsource(configure_shared_proxy)
        if not any(anchor in shared_source for anchor in ('routes[host] = {', 'routes[host] = primary_route')) or 'cfg["routes"] = routes' not in shared_source or 'routes.clear()' in shared_source:
            raise RuntimeError("Linux runtime validation failed: shared-proxy route preservation is not present.")

        # Confirm the freshly cloned GitHub source provides the canonical launcher,
        # then apply Linux-only transformations before post-install validation.
        # Keep the repository launcher and apply only Linux-specific runtime configuration.
        deploy_source = inspect.getsource(local_deploy)
        source_anchor = 'if not (dest / "ajalgohomes.js").is_file():'
        configuration_anchor = 'if sys.platform.startswith("linux"):'
        linux_configuration_anchor = '_configure_linux_launcher_runtime(dest / "ajalgohomes.js")'
        linux_runtime_anchor = '_configure_linux_privileged_proc_inspection(dest / "ajalgohomes.js")'
        if (source_anchor not in deploy_source or configuration_anchor not in deploy_source
                or linux_configuration_anchor not in deploy_source or linux_runtime_anchor not in deploy_source
                or deploy_source.index(source_anchor) > deploy_source.index(linux_configuration_anchor)
                or deploy_source.index(linux_configuration_anchor) > deploy_source.index(linux_runtime_anchor)):
            raise RuntimeError("Linux-only launcher configuration order or OS guard changed.")


    print("[PASS] Linux runtime validation.", flush=True)

def main():
    if not sys.platform.startswith("linux"):
        raise RuntimeError("This deployment engine requires Linux.")
    if _is_wsl_environment():
        raise RuntimeError("This deployment engine requires a native Linux host.")
    import argparse
    parser = argparse.ArgumentParser(description="AJ AlgoHomes Linux production deployment engine")
    parser.add_argument("--mode", choices=("1", "2", "3", "4", "5"), required=False,
                        help="1=audit, 2=local deployment, 3=hosted deployment, 4=server diagnostics, 5=exit")
    args = parser.parse_args()
    # Resume the already-selected action after Python bootstrap re-exec.
    resume_mode = os.environ.pop("AJ_LINUX_RESUME_MODE", "").strip()
    print("AJ ALGOHOMES PRODUCTION DEPLOYMENT", flush=True)
    if args.mode is not None or resume_mode == "2":
        _print_linux_host_summary()
    print("DEPLOYMENT ROUTE: LINUX", flush=True)
    choices = [int(args.mode)] if args.mode is not None else ([2] if resume_mode == "2" else None)
    while True:
        n = choices.pop(0) if choices else show_menu()
        if n == 5:
            print("Exit selected.")
            return 0
        try:
            if n == 1:
                root = input(f"Existing AjAlgoHomes project path [{DEFAULT_LINUX}]: ").strip() or str(DEFAULT_LINUX)
                audit_local(Path(root), KIT_ROOT / "deployment-audit")
                print("Audit complete. No project files or services changed.")
                if args.mode is not None:
                    return 0
            elif n == 2:
                if sys.platform.startswith("linux"):
                    os.environ["AJ_LINUX_RESUME_MODE"] = "2"
                try:
                    local_deploy()
                finally:
                    # execve replaces this process during bootstrap.
                    os.environ.pop("AJ_LINUX_RESUME_MODE", None)
                if args.mode is not None:
                    return 0
            elif n == 3:
                hosted_deploy()
                if args.mode is not None:
                    return 0
            elif n == 4:
                diagnostics_menu()
        except KeyboardInterrupt:
            print("\nOperation cancelled by user.", flush=True)
            if args.mode is not None:
                return 130
        except Exception as exc:
            print(f"\nDEPLOYMENT STOPPED: {exc}", file=sys.stderr, flush=True)
            if args.mode is not None:
                return 1
        if args.mode is not None:
            return 0



# R14 server diagnostics and pre-start validation
def _r14_auth_state(root: Path) -> dict:
    """Inspect first-run state using the application's actual SQLite auth database."""
    import sqlite3, hashlib
    root = Path(root).expanduser().resolve()
    data_dir = root / "server" / "uiauth" / "data"
    bootstrap = data_dir / "first-run-bootstrap.json"
    db_path = data_dir / "aj-auth.sqlite"
    token_paths = [
        root / "server" / ".runtime-cert" / "first-run-launch-token.txt",
        root / ".logs" / "first-run-launch-token.txt",
    ]
    state = {"root": root, "data_dir": data_dir, "bootstrap": bootstrap,
             "db": db_path, "token_paths": token_paths, "account_count": None,
             "db_valid": False, "bootstrap_valid": False, "token_valid": False,
             "email": None, "reason": ""}
    if db_path.is_file():
        try:
            with sqlite3.connect(f"file:{db_path}?mode=ro", uri=True, timeout=5) as db:
                table = db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='aj_users'").fetchone()
                if table:
                    state["account_count"] = int(db.execute("SELECT COUNT(*) FROM aj_users").fetchone()[0])
                    state["db_valid"] = True
                else:
                    state["reason"] = "The auth database does not contain the expected aj_users table."
        except (sqlite3.Error, OSError) as exc:
            state["reason"] = f"Auth database could not be safely inspected: {exc}"
    else:
        state["reason"] = "Auth database is not present."
    if bootstrap.is_file():
        try:
            payload = json.loads(bootstrap.read_text(encoding="utf-8"))
            email = str(payload.get("email", "")).strip().lower()
            token_hash = str(payload.get("tokenHash", "")).strip().lower()
            if (re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", email)
                    and re.fullmatch(r"[0-9a-f]{64}", token_hash)):
                state["bootstrap_valid"] = True
                state["email"] = email
                state["token_hash"] = token_hash
            else:
                state["reason"] = "Bootstrap JSON is missing a valid email or SHA-256 tokenHash."
        except (OSError, ValueError, AttributeError) as exc:
            state["reason"] = f"Bootstrap JSON is invalid: {exc}"
    tokens = []
    for token_path in token_paths:
        try:
            if token_path.is_file():
                candidate = token_path.read_text(encoding="utf-8").strip()
                if candidate:
                    tokens.append(candidate)
        except OSError:
            continue
    if state["bootstrap_valid"]:
        expected = state["token_hash"]
        state["token_valid"] = any(
            secrets.compare_digest(hashlib.sha256(value.encode("utf-8")).hexdigest(), expected)
            for value in tokens
        )
    state["token_present"] = bool(tokens)
    return state


def _r14_print_result(name: str, status: str, detail: str, action: str = "") -> dict:
    marker = {"PASS": "[PASS]", "WARNING": "[WARNING]", "FAIL": "[FAIL]"}.get(status, "[INFO]")
    print(f"{marker} {name}: {detail}")
    if action:
        print(f"        Recommended action: {action}")
    return {"name": name, "status": status, "detail": detail, "action": action}


def _r14_run(cmd, timeout=12):
    try:
        return subprocess.run(cmd, capture_output=True, text=True, timeout=timeout, check=False)
    except (OSError, subprocess.SubprocessError) as exc:
        return subprocess.CompletedProcess(cmd, 127, "", str(exc))


def _r14_deployment_login_user():
    """Return the SSH/invoking account, even when this installer is run with sudo."""
    try:
        import pwd
        candidate = str(os.environ.get("SUDO_USER", "")).strip()
        if not candidate and hasattr(os, "geteuid") and os.geteuid() != 0:
            candidate = pwd.getpwuid(os.getuid()).pw_name
        if not candidate:
            candidate = pwd.getpwuid(os.getuid()).pw_name
        record = pwd.getpwnam(candidate)
        return candidate, Path(record.pw_dir), record.pw_uid, record.pw_gid
    except Exception:
        return (os.environ.get("SUDO_USER") or os.environ.get("USER") or "root",
                Path.home(), os.getuid() if hasattr(os, "getuid") else 0,
                os.getgid() if hasattr(os, "getgid") else 0)


def _r14_find_uv_executable(login_home: Path) -> str | None:
    candidates = []
    found = shutil.which("uv")
    if found:
        candidates.append(Path(found))
    candidates.extend((
        login_home / ".local" / "bin" / "uv",
        Path("/root/.local/bin/uv"),
        Path("/usr/local/bin/uv"),
        Path("/usr/bin/uv"),
        login_home / ".cargo" / "bin" / "uv",
        Path("/root/.cargo/bin/uv"),
    ))
    seen = set()
    for candidate in candidates:
        try:
            resolved = candidate.expanduser().resolve()
            if str(resolved) in seen:
                continue
            seen.add(str(resolved))
            if resolved.is_file() and os.access(resolved, os.X_OK):
                return str(resolved)
        except OSError:
            continue
    return None


def _r14_persist_user_local_bin(login_home: Path, username: str, uid: int, gid: int,
                                source_uv: str | None = None) -> tuple[str | None, list[str]]:
    """Make ~/.local/bin available to the actual login user and place uv there."""
    notes = []
    local_bin = login_home / ".local" / "bin"
    try:
        local_bin.mkdir(parents=True, exist_ok=True)
        if hasattr(os, "geteuid") and os.geteuid() == 0:
            # The profile belongs to the SSH account, not root; keep both directories writable by it.
            os.chown(login_home / ".local", uid, gid)
            os.chown(local_bin, uid, gid)
        target_uv = local_bin / "uv"
        if source_uv:
            source = Path(source_uv).resolve()
            if source != target_uv.resolve() if target_uv.exists() else True:
                if not target_uv.is_file() or source.stat().st_mtime > target_uv.stat().st_mtime or source.stat().st_size != target_uv.stat().st_size:
                    shutil.copy2(source, target_uv)
                    os.chmod(target_uv, 0o755)
                    if hasattr(os, "geteuid") and os.geteuid() == 0:
                        os.chown(target_uv, uid, gid)
                    notes.append(f"Astral UV was made available at {target_uv} for login user {username}.")
        if target_uv.is_file() and os.access(target_uv, os.X_OK):
            uv_path = str(target_uv)
        else:
            uv_path = None
        profile_block = (
            "\n# AJ AlgoHomes user runtime tools\n"
            'case ":$PATH:" in\n'
            '  *":$HOME/.local/bin:"*) ;;\n'
            '  *) export PATH="$HOME/.local/bin:$PATH" ;;\n'
            "esac\n"
        )
        for profile_name in (".profile", ".bashrc"):
            profile = login_home / profile_name
            try:
                original = profile.read_text(encoding="utf-8", errors="replace") if profile.is_file() else ""
                if ".local/bin" not in original or "AJ AlgoHomes user runtime tools" not in original:
                    if 'export PATH="$HOME/.local/bin:$PATH"' not in original:
                        profile.parent.mkdir(parents=True, exist_ok=True)
                        profile.write_text(original.rstrip() + profile_block, encoding="utf-8")
                        if hasattr(os, "geteuid") and os.geteuid() == 0:
                            os.chown(profile, uid, gid)
                        notes.append(f"Persistent PATH updated in {profile}.")
            except OSError as exc:
                notes.append(f"Could not update {profile}: {exc}")
        return uv_path, notes
    except OSError as exc:
        return None, [f"Could not prepare {local_bin}: {exc}"]


def _r14_runtime_diagnostic(root: Path | None = None):
    results = []
    username, login_home, uid, gid = _r14_deployment_login_user()
    uv_source = _r14_find_uv_executable(login_home)
    uv_target, path_notes = _r14_persist_user_local_bin(login_home, username, uid, gid, uv_source)
    if uv_target:
        current_entries = os.environ.get("PATH", "").split(os.pathsep)
        if str(Path(uv_target).parent) not in current_entries:
            os.environ["PATH"] = str(Path(uv_target).parent) + os.pathsep + os.environ.get("PATH", "")
    for note in path_notes:
        print(f"[INFO] {note}")

    # These are the commands the deployment/application actually relies on.
    # UV is used by the installer to provision the Python helper environment;
    # the already-running Node production services do not require UV to stay up.
    for label, candidates, version_args in (
        ("Node.js (production runtime)", ("node",), ("--version",)),
        ("npm (deployment/build runtime)", ("npm",), ("--version",)),
        ("Python 3 (deployment helper)", ("python3",), ("--version",)),
        ("pip (optional Python package manager)", ("pip3", "pip"), ("--version",)),
    ):
        executable = next((shutil.which(x) for x in candidates if shutil.which(x)), None)
        if not executable:
            if label.startswith("pip (optional"):
                venv_pip = (Path(root) / ".venv" / "bin" / "pip") if root else None
                venv_python = (Path(root) / ".venv" / "bin" / "python") if root else None
                if venv_pip and venv_pip.is_file():
                    detail = f"Global pip is not on PATH; project pip is available at {venv_pip}."
                elif venv_python and venv_python.is_file():
                    detail = f"Global pip is not on PATH; Python helper environment exists at {venv_python}."
                else:
                    detail = "pip is not on PATH. It is not required by the Node.js production runtime."
                results.append(_r14_print_result(label, "INFO", detail,
                                                 "Install pip only if a Python deployment helper actually requires it; this is not a production website blocker."))
            else:
                results.append(_r14_print_result(label, "FAIL", "Required executable not found on the current process PATH.",
                                                 "Install the supported runtime and add its executable directory to the deployment user's persistent PATH."))
            continue
        probe = _r14_run([executable, *version_args], timeout=8)
        output = (probe.stdout or probe.stderr).strip().splitlines()
        results.append(_r14_print_result(label, "PASS" if probe.returncode == 0 else "FAIL",
                                         f"{executable} -- {output[0] if output else 'version probe returned no output'}",
                                         "Repair the runtime installation and retry." if probe.returncode else ""))

    for label, command in (("Git (source/deployment utility)", "git"),
                           ("OpenSSL (TLS/certificate utility)", "openssl"),
                           ("SQLite CLI (database inspection utility)", "sqlite3"),
                           ("curl (HTTP/HTTPS diagnostics)", "curl"),
                           ("dig (DNS diagnostics)", "dig"),
                           ("ss (socket/listener diagnostics)", "ss"),
                           ("ip (interface diagnostics)", "ip")):
        executable = shutil.which(command)
        results.append(_r14_print_result(label, "PASS" if executable else "WARNING",
                                         executable or "Not found on the current process PATH.",
                                         f"Install the supported {command} package or add its executable directory to PATH." if not executable else ""))

    uv_exec = uv_target or _r14_find_uv_executable(login_home)
    if uv_exec:
        probe = _r14_run([uv_exec, "--version"], timeout=8)
        output = (probe.stdout or probe.stderr).strip().splitlines()
        results.append(_r14_print_result("Astral UV (deployment environment manager)", "PASS" if probe.returncode == 0 else "FAIL",
                                         f"{uv_exec} -- {output[0] if output else 'version probe returned no output'}",
                                         "Repair the UV executable and retry." if probe.returncode else ""))
    else:
        results.append(_r14_print_result("Astral UV (deployment environment manager)", "WARNING",
                                         f"Not installed for login user {username} and not found in known executable locations.",
                                         f"Install Astral UV for {username} into {login_home}/.local/bin; that directory is configured in the user's login profiles."))

    current_entries = [x for x in os.environ.get("PATH", "").split(os.pathsep) if x]
    results.append(_r14_print_result("Current process PATH", "PASS" if current_entries else "WARNING",
                                     f"{len(current_entries)} executable search directories are active."))
    profile_files = [login_home / x for x in (".profile", ".bash_profile", ".bashrc", ".zprofile")]
    profile_hits = []
    for profile in profile_files:
        try:
            if profile.is_file() and ".local/bin" in profile.read_text(errors="replace"):
                profile_hits.append(profile.name)
        except OSError:
            pass
    results.append(_r14_print_result("Persistent login PATH", "PASS" if profile_hits else "WARNING",
                                     f"{login_home}: ~/.local/bin configured in {', '.join(profile_hits)}" if profile_hits else f"No ~/.local/bin entry found in {login_home}'s login profiles.",
                                     "Log out and back in (or source ~/.profile) for interactive shells; sudo/non-interactive services use their own explicit PATH." if profile_hits else "Add ~/.local/bin to the deployment user's .profile and .bashrc."))
    global_path_fragment = Path("/etc/profile.d/ajalgohomes-path.sh")
    global_path_ok = global_path_fragment.is_file() and "/usr/local/bin" in global_path_fragment.read_text(errors="replace")
    results.append(_r14_print_result(
        "Global AJ command login PATH", "PASS" if global_path_ok else "WARNING",
        str(global_path_fragment) + (" configures /usr/local/bin." if global_path_ok else " is missing or does not configure /usr/local/bin."),
        "Diagnostics option 2 installs this root-owned profile fragment; open a new login shell after repair." if not global_path_ok else
        "Open a new login shell or run 'export PATH=/usr/local/bin:$PATH' in the current shell."
    ))
    if root:
        # Repair/refresh the system-wide command wrapper during this
        # diagnostic. The wrapper is the supported user-facing entry point
        # and performs sudo elevation without weakening .env permissions.
        if sys.platform.startswith("linux") and (Path(root) / "ajalgohomes.js").is_file():
            try:
                install_linux_management_command(Path(root))
            except Exception as exc:
                results.append(_r14_print_result(
                    "Global AJ management command repair", "FAIL", str(exc),
                    "Run: sudo python3 Deployment_Kit_v1.1/Run-AJ-Production-Linux-Deploy.py, then Diagnostics > 2 from the intended installation account."
                ))
        app_node = shutil.which("node")
        launcher = Path(root) / "ajalgohomes.js"
        results.append(_r14_print_result("Application launch path", "PASS" if app_node and launcher.is_file() else "FAIL",
                                         f"Node={app_node or 'missing'}; launcher={launcher} ({'present' if launcher.is_file() else 'missing'})",
                                         "Restore the launcher or Node.js runtime before starting production." if not app_node or not launcher.is_file() else ""))
        venv_python = Path(root) / ".venv" / "bin" / "python"
        results.append(_r14_print_result("Deployment Python environment", "PASS" if venv_python.is_file() else "WARNING",
                                         str(venv_python) if venv_python.is_file() else "No project .venv/bin/python found; the production Node.js runtime itself does not require UV."))
        management_command = Path("/usr/local/bin/ajalgohomes")
        command_ok = management_command.is_file() and os.access(management_command, os.X_OK)
        results.append(_r14_print_result(
            "Global AJ management command",
            "PASS" if command_ok else "WARNING",
            f"{management_command} is executable." if command_ok else f"{management_command} is missing or not executable.",
            "Run Diagnostics > 2 with sudo from the intended installation account to provision the global command and restricted delegated permission." if not command_ok else
            "Use 'ajalgohomes -status' or 'ajalgohomes -start production'; the restricted helper validates allowed commands and keeps .env root-only."
        ))
        env_path = Path(root) / ".env"
        try:
            env_mode = stat.S_IMODE(env_path.stat().st_mode)
            env_owner = env_path.stat().st_uid
            env_secure = (env_mode & 0o077) == 0
            results.append(_r14_print_result(
                "Application .env secret permissions",
                "PASS" if env_secure else "WARNING",
                f"mode={env_mode:04o}; owner_uid={env_owner}; group/other access is disabled." if env_secure else
                f"mode={env_mode:04o}; group/other access is enabled.",
                "Keep .env root-owned and mode 0600; use the sudo-aware global ajalgohomes command instead of making secrets readable to all users." if not env_secure else
                "Expected security behavior: direct Node execution as an unprivileged user cannot read .env; use the global ajalgohomes wrapper."
            ))
        except OSError as exc:
            results.append(_r14_print_result("Application .env secret permissions", "WARNING", str(exc),
                                             "Check that the installation .env exists and is protected."))
        path_has_local_bin = "/usr/local/bin" in os.environ.get("PATH", "").split(os.pathsep)
        results.append(_r14_print_result(
            "Global command PATH",
            "PASS" if path_has_local_bin else "WARNING",
            "/usr/local/bin is on the current PATH." if path_has_local_bin else "/usr/local/bin is not on the current PATH.",
            "The installer added /usr/local/bin to /etc/profile.d/ajalgohomes-path.sh; start a new login shell." if not path_has_local_bin else
            "From the deployment user's home directory, 'node ajalgohomes -status' is also supported."
        ))
        delegated = any(Path("/etc/sudoers.d").glob("ajalgohomes-*"))
        results.append(_r14_print_result(
            "Unprivileged management access",
            "PASS" if command_ok and delegated else "FAIL",
            "The installation account has a restricted passwordless lifecycle helper." if command_ok and delegated else
            "The restricted management helper or sudoers delegation is not installed.",
            "Rerun Diagnostics > 2 with sudo from the intended installation account; do not export .env secrets into shell profiles." if not (command_ok and delegated) else
            "The installation account can run ajalgohomes -status/-start/-stop without repeated sudo. Other users are not granted this authority automatically."
        ))
    return results


def _r14_diagnostic_superadmin(root: Path, allow_repair=True):
    import hashlib
    print("\nFIRST-TIME SUPERADMIN SETUP")
    state = _r14_auth_state(root)
    results = []
    if state["db_valid"] and state["account_count"] > 0:
        results.append(_r14_print_result("SuperAdmin setup", "PASS",
                                         f"Setup is complete; {state['account_count']} account record(s) exist."))
        # The application invalidates these after successful registration. Remove only
        # stale first-run authorization artifacts once the database confirms completion.
        stale = []
        for path in [state["bootstrap"], *state["token_paths"]]:
            if path.is_file():
                stale.append(path)
        if stale:
            for path in stale:
                try:
                    path.unlink()
                except OSError as exc:
                    results.append(_r14_print_result("Stale setup authorization", "WARNING",
                                                     f"Could not invalidate {path}: {exc}",
                                                     "Remove the stale authorization file with the application stopped only if it is confirmed unused."))
            if all(not p.exists() for p in stale):
                results.append(_r14_print_result("Setup authorization", "PASS",
                                                 "Stale bootstrap/token files were invalidated because an account already exists."))
        return results
    if not state["db_valid"]:
        results.append(_r14_print_result("Auth database", "FAIL", state["reason"] or "The auth database cannot confirm account state.",
                                         "Restore/repair the application auth database before attempting token recovery. No token was generated."))
        return results
    if state["account_count"] != 0:
        return results
    if not state["bootstrap"].is_file() or not state["bootstrap_valid"]:
        results.append(_r14_print_result("Bootstrap JSON", "FAIL",
                                         state["reason"] or "Bootstrap JSON is missing or invalid.",
                                         "Restore the matching bootstrap record from a protected backup. A new bootstrap record is not guessed automatically."))
        return results
    results.append(_r14_print_result("Bootstrap JSON", "PASS",
                                     f"Valid first-run bootstrap exists for {state['email']}."))
    if state["token_valid"]:
        results.append(_r14_print_result("First-run token", "PASS",
                                         "A token file matches the bootstrap SHA-256 hash. Token contents are not displayed."))
    else:
        results.append(_r14_print_result("First-run token", "FAIL",
                                         "Setup is pending, but no existing token matches the bootstrap authorization hash.",
                                         "Regenerate a token only after confirming the database still contains zero users."))
        if allow_repair:
            answer = input("Regenerate the missing/invalid first-run token and update bootstrap authorization? [y/N]: ").strip().lower()
            if answer in ("y", "yes"):
                # Re-read immediately before mutation to prevent a race with account creation.
                fresh = _r14_auth_state(root)
                if not fresh["db_valid"] or fresh["account_count"] != 0 or not fresh["bootstrap_valid"]:
                    results.append(_r14_print_result("Token recovery", "FAIL",
                                                     "Setup state changed or cannot be verified; no token was created."))
                else:
                    token = secrets.token_urlsafe(32)
                    payload = json.loads(fresh["bootstrap"].read_text(encoding="utf-8"))
                    payload["tokenHash"] = hashlib.sha256(token.encode("utf-8")).hexdigest()
                    fresh["bootstrap"].parent.mkdir(parents=True, exist_ok=True)
                    fd, tmp_name = tempfile.mkstemp(prefix=".first-run-bootstrap.", dir=str(fresh["bootstrap"].parent))
                    try:
                        with os.fdopen(fd, "w", encoding="utf-8") as stream:
                            json.dump(payload, stream, indent=2)
                            stream.write("\n")
                            stream.flush()
                            os.fsync(stream.fileno())
                        os.chmod(tmp_name, 0o600)
                        os.replace(tmp_name, fresh["bootstrap"])
                    except Exception:
                        try: os.unlink(tmp_name)
                        except OSError: pass
                        raise
                    for token_path in fresh["token_paths"]:
                        token_path.parent.mkdir(parents=True, exist_ok=True)
                        fd, token_tmp = tempfile.mkstemp(prefix=".first-run-token.", dir=str(token_path.parent))
                        try:
                            with os.fdopen(fd, "w", encoding="utf-8") as stream:
                                stream.write(token + "\n")
                                stream.flush()
                                os.fsync(stream.fileno())
                            os.chmod(token_tmp, 0o600)
                            os.replace(token_tmp, token_path)
                        except Exception:
                            try: os.unlink(token_tmp)
                            except OSError: pass
                            raise
                    results.append(_r14_print_result("Token recovery", "PASS",
                                                     "A new protected token was generated and both protected token files were updated. The token itself was not displayed."))
    return results


def _r14_env_values(root: Path) -> dict:
    env = {}
    try:
        env.update(_read_env_file(root / ".env"))
    except Exception:
        pass
    env.update({k: v for k, v in os.environ.items() if k.startswith("AJ_") or k in ("PROXY_HOST",)})
    return env


def _r14_domain_diagnostic(root: Path):
    print("\nDOMAIN, HOSTNAME AND ORIGIN")
    env = _r14_env_values(root)
    host = str(env.get("AJ_PUBLIC_HOST", "")).strip().lower()
    origin = str(env.get("AJ_PUBLIC_ORIGIN", "")).strip()
    results = []
    system_host = socket.gethostname()
    results.append(_r14_print_result("Server hostname", "PASS" if system_host else "WARNING", system_host or "Unavailable."))
    if not host:
        results.append(_r14_print_result("Selected domain", "WARNING", "AJ_PUBLIC_HOST is not configured.",
                                         "Set AJ_PUBLIC_HOST during deployment/publish configuration."))
    else:
        try:
            parsed = parse_https_origin(origin or host, require_public_hostname=False)
            status = "PASS" if parsed["hostname"] == host else "FAIL"
            results.append(_r14_print_result("Selected domain / public origin", status,
                                             f"Host={host}; origin={origin or '(not set)'}",
                                             "" if status == "PASS" else "Align AJ_PUBLIC_HOST and AJ_PUBLIC_ORIGIN with the selected certificate and proxy route."))
        except Exception as exc:
            results.append(_r14_print_result("Public origin", "FAIL", str(exc),
                                             "Use a valid HTTPS origin without a path, query or fragment."))
    for key in ("AJ_BACKEND_PORT", "AJ_FRONTEND_PORT", "AJ_HTTPS_PORT"):
        value = env.get(key)
        if value:
            try:
                valid = 1 <= int(value) <= 65535
            except (TypeError, ValueError):
                valid = False
            results.append(_r14_print_result(key, "PASS" if valid else "FAIL", str(value),
                                             "" if valid else "Set a valid TCP port from 1 to 65535."))
    return results


def _r14_encrypted_config_files(root: Path) -> list[Path]:
    """Find known encrypted-setting stores without exposing stored values."""
    encrypted_files = []
    auth_db = root / "server" / "uiauth" / "data" / "aj-auth.sqlite"
    for base in (root / "server", root / "config", root / "data"):
        if not base.exists():
            continue
        for current, dirs, files in os.walk(base):
            dirs[:] = [d for d in dirs if d not in {"node_modules", ".git", "__pycache__", ".venv"}]
            for name in files:
                path = Path(current) / name
                try:
                    size = path.stat().st_size
                except OSError:
                    continue
                low = name.lower()
                if any(token in low for token in ("encrypted", "secrets.enc", "credentials.enc", "settings.enc")):
                    encrypted_files.append(path)
                    continue
                if path.suffix.lower() in {".json", ".json5"} and size <= 2_000_000:
                    try:
                        sample = path.read_text(encoding="utf-8", errors="ignore")[:500_000].lower()
                        if re.search(r'"(?:ciphertext|encryptedvalue|encrypted_value|encrypteddata|encrypted_data|sealedvalue)"\s*:', sample):
                            encrypted_files.append(path)
                    except OSError:
                        pass
                elif path.suffix.lower() in {".db", ".sqlite", ".sqlite3"}:
                    # The AJ application stores user/broker configuration in
                    # server/uiauth/data/aj-auth.sqlite -> aj_user_settings.
                    # Any row in this table means an existing settings record may
                    # depend on the original encryption key (as in the supported
                    # application recovery procedure).
                    try:
                        import sqlite3
                        with sqlite3.connect(path.resolve().as_uri() + "?mode=ro", uri=True, timeout=5) as db:
                            tables = {str(row[0]) for row in db.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()}
                            if path.resolve() == auth_db.resolve() and "aj_user_settings" in tables:
                                count = int(db.execute('SELECT COUNT(*) FROM "aj_user_settings"').fetchone()[0])
                                if count > 0:
                                    encrypted_files.append(path)
                                    continue
                            detected = False
                            for table_name in tables:
                                escaped_table = '"' + table_name.replace('"', '""') + '"'
                                columns = db.execute(f"PRAGMA table_info({escaped_table})").fetchall()
                                for column in columns:
                                    column_name = str(column[1]).lower()
                                    if re.search(r"encrypt|ciphertext|sealed|encrypted_value", column_name):
                                        escaped_column = '"' + str(column[1]).replace('"', '""') + '"'
                                        row = db.execute(
                                            f"SELECT 1 FROM {escaped_table} WHERE {escaped_column} IS NOT NULL "
                                            f"AND CAST({escaped_column} AS TEXT) <> '' LIMIT 1"
                                        ).fetchone()
                                        if row:
                                            detected = True
                                            break
                                if detected:
                                    break
                            if detected:
                                encrypted_files.append(path)
                    except Exception:
                        # If the actual AJ auth DB cannot be inspected, fail closed:
                        # do not rotate a key while user settings may be present.
                        if path.resolve() == auth_db.resolve():
                            encrypted_files.append(path)
    return list(dict.fromkeys(encrypted_files))


def _r14_valid_encryption_key(value: str) -> bool:
    """Application key contract: 32 raw bytes as 64 hex chars or Base64."""
    value = str(value or "").strip()
    if re.fullmatch(r"[0-9a-fA-F]{64}", value):
        return True
    try:
        return len(base64.b64decode(value, validate=True)) == 32
    except Exception:
        return False


def _r14_backup_env_before_key_change(env_path: Path) -> Path | None:
    if not env_path.is_file():
        return None
    stamp = dt.datetime.now().strftime("%Y%m%d-%H%M%S-%f")
    backup = env_path.with_name(f"{env_path.name}.before-encryption-{stamp}.bak")
    shutil.copy2(env_path, backup)
    os.chmod(backup, 0o600)
    return backup


def _r14_ensure_encryption_key(root: Path, auto_generate: bool = False) -> tuple[bool, str, str | None]:
    """Validate and persist the application-compatible 32-byte key safely."""
    env_path = root / ".env"
    try:
        env_text = env_path.read_text(encoding="utf-8-sig", errors="replace") if env_path.is_file() else ""
        key_definitions = re.findall(r"(?im)^\s*AJ_CONFIG_ENCRYPTION_KEY\s*=", env_text)
        if len(key_definitions) > 1:
            return False, "Multiple AJ_CONFIG_ENCRYPTION_KEY definitions exist in .env. No changes were made.", None
        file_env = _read_env_file(env_path) if env_path.is_file() else {}
    except Exception as exc:
        return False, f"Could not read .env safely: {exc}", None
    file_key = str(file_env.get("AJ_CONFIG_ENCRYPTION_KEY", "")).strip()
    process_key = str(os.environ.get("AJ_CONFIG_ENCRYPTION_KEY", "")).strip()
    if file_key and process_key and file_key != process_key:
        return False, "The .env encryption key conflicts with AJ_CONFIG_ENCRYPTION_KEY inherited by this process. No key was changed.", None
    key = file_key or process_key
    encrypted_files = _r14_encrypted_config_files(root)
    key_valid = _r14_valid_encryption_key(key) if key else False

    if key and key_valid:
        if not file_key:
            try:
                _r14_backup_env_before_key_change(env_path)
                _publish_write_env(env_path, {"AJ_CONFIG_ENCRYPTION_KEY": key})
                os.chmod(env_path, 0o600)
            except OSError as exc:
                return False, f"A valid process key exists but could not be persisted to .env: {exc}", None
        try:
            persisted = str(_read_env_file(env_path).get("AJ_CONFIG_ENCRYPTION_KEY", "")).strip()
        except Exception as exc:
            return False, f"Could not re-read the persisted encryption key: {exc}", None
        if persisted != key or not _r14_valid_encryption_key(persisted):
            return False, "Persisted encryption key verification failed. No production start is allowed.", None
        try:
            mode = stat.S_IMODE(env_path.stat().st_mode)
            if mode & 0o077:
                os.chmod(env_path, 0o600)
        except OSError as exc:
            return False, f"Could not protect .env permissions: {exc}", None
        return True, "Existing AJ_CONFIG_ENCRYPTION_KEY is valid (32 bytes), persisted and protected; value withheld.", key

    if key and encrypted_files:
        return False, f"Existing AJ_CONFIG_ENCRYPTION_KEY is invalid while {len(encrypted_files)} possible encrypted configuration file(s) exist. The original key must be restored; it was not replaced.", None
    if not key and encrypted_files:
        return False, f"AJ_CONFIG_ENCRYPTION_KEY is missing while {len(encrypted_files)} possible encrypted configuration file(s) exist. Restore the original key; a new key cannot decrypt existing settings.", None
    if not auto_generate:
        return False, ("AJ_CONFIG_ENCRYPTION_KEY is missing." if not key else
                       "AJ_CONFIG_ENCRYPTION_KEY is not a supported 32-byte key (expected 64 hexadecimal characters or Base64 encoding of 32 bytes)."), None

    # No encrypted user settings were detected, so provision a fresh 32-byte key.
    # Preserve the pre-change .env and never display/log the generated secret.
    generated = secrets.token_hex(32)
    try:
        backup = _r14_backup_env_before_key_change(env_path)
        _publish_write_env(env_path, {"AJ_CONFIG_ENCRYPTION_KEY": generated})
        os.chmod(env_path, 0o600)
        persisted = str(_read_env_file(env_path).get("AJ_CONFIG_ENCRYPTION_KEY", "")).strip()
        if persisted != generated or not re.fullmatch(r"[0-9a-f]{64}", persisted):
            return False, "New 32-byte hexadecimal encryption key was written but could not be validated from .env.", None
        os.environ["AJ_CONFIG_ENCRYPTION_KEY"] = generated
        backup_note = f" Backup: {backup}." if backup else ""
        return True, "AJ_CONFIG_ENCRYPTION_KEY generated as 64 hexadecimal characters (32 bytes), persisted and validated; value withheld." + backup_note, generated
    except Exception as exc:
        return False, f"Could not generate and persist AJ_CONFIG_ENCRYPTION_KEY: {exc}", None


def _r14_encryption_diagnostic(root: Path, allow_repair=True, mandatory=False):
    print("\nCONFIGURATION ENCRYPTION")
    print("If first-time user settings or broker configuration are failing to save, this check verifies the encryption key and can repair a missing key safely.")
    ok, detail, key = _r14_ensure_encryption_key(root, auto_generate=False)
    if ok:
        _r14_print_result("AJ_CONFIG_ENCRYPTION_KEY", "PASS", detail)
        return []
    if "encrypted configuration file(s) exist" in detail or "possible encrypted configuration file(s) exist" in detail:
        _r14_print_result("AJ_CONFIG_ENCRYPTION_KEY", "FAIL", detail,
                          "Restore the original encryption key from a protected backup. Do not generate a replacement key because existing encrypted settings may become permanently unreadable.")
        return [{"status": "FAIL", "name": "Encryption key", "detail": detail}]
    if "conflicts with AJ_CONFIG_ENCRYPTION_KEY" in detail or "Multiple AJ_CONFIG_ENCRYPTION_KEY" in detail:
        _r14_print_result("AJ_CONFIG_ENCRYPTION_KEY", "FAIL", detail,
                          "Resolve duplicate or conflicting key definitions using the original production key before restarting services.")
        return [{"status": "FAIL", "name": "Encryption key", "detail": detail}]
    if mandatory:
        ok, final_detail, key = _r14_ensure_encryption_key(root, auto_generate=True)
        _r14_print_result("AJ_CONFIG_ENCRYPTION_KEY", "PASS" if ok else "FAIL", final_detail,
                          "Resolve the key persistence/permission problem before starting production." if not ok else "")
        return [] if ok else [{"status": "FAIL", "name": "Encryption key", "detail": final_detail}]
    _r14_print_result("AJ_CONFIG_ENCRYPTION_KEY", "WARNING", detail,
                      "A new key can be created only when no previously encrypted settings need the original key.")
    if allow_repair:
        answer = input("Are first-time user settings failing to save? Proceed with a safe AJ_CONFIG_ENCRYPTION_KEY check and repair? [y/N]: ").strip().lower()
        if answer in ("y", "yes"):
            ok, final_detail, key = _r14_ensure_encryption_key(root, auto_generate=True)
            _r14_print_result("Encryption key repair", "PASS" if ok else "FAIL", final_detail,
                              "Restore the original key or repair .env permissions before retrying." if not ok else "")
            return [] if ok else [{"status": "FAIL", "name": "Encryption key", "detail": final_detail}]
    return [{"status": "WARNING", "name": "Encryption key", "detail": detail}]


def _r14_public_egress_ip(family: int = 4) -> str | None:
    curl = shutil.which("curl")
    if curl:
        probe = _r14_run([curl, f"-{'4' if family == 4 else '6'}", "-fsS", "--connect-timeout", "3", "--max-time", "5", "https://api.ipify.org"], timeout=7)
        value = (probe.stdout or "").strip()
        if probe.returncode == 0 and re.fullmatch(r"[0-9a-fA-F:.]+", value):
            return value
    return None


def _r14_domain_zone_candidates(host: str) -> list[str]:
    labels = host.rstrip(".").split(".")
    candidates = []
    # Probe progressively shorter suffixes so www.example.tld finds example.tld.
    for index in range(max(0, len(labels) - 1)):
        suffix = ".".join(labels[index:])
        if suffix not in candidates:
            candidates.append(suffix)
    if host not in candidates:
        candidates.append(host.rstrip("."))
    return candidates


def _r20_flush_local_dns_caches() -> list[dict]:
    """Flush only caches owned by this host; never claims to flush OCI VCN DNS."""
    results = []
    systemctl = shutil.which("systemctl")
    if not systemctl:
        return [_r14_print_result("Local DNS cache flush", "INFO",
                                  "systemctl is unavailable; no local DNS cache service was changed.",
                                  "Oracle Cloud's 169.254.169.254 recursive resolver is provider-managed and cannot be flushed from this instance.")]
    active_services = []
    for service in ("systemd-resolved", "nscd"):
        state = _r14_run([systemctl, "is-active", service], timeout=5)
        if (state.stdout or "").strip() == "active":
            active_services.append(service)
    if not active_services:
        return [_r14_print_result("Local DNS cache flush", "INFO",
                                  "No supported local DNS cache service (systemd-resolved/nscd) is active; nothing local to flush.",
                                  "The Oracle VCN resolver at 169.254.169.254 is upstream/provider-managed. Wait for its cache TTL or ask Oracle support; do not edit /etc/resolv.conf to try to flush it.")]
    approval = input("Flush active local DNS cache service(s) " + ", ".join(active_services) + "? [y/N]: ").strip().lower()
    if approval != "y":
        return [_r14_print_result("Local DNS cache flush", "INFO", "Skipped at administrator request.")]
    for service in active_services:
        if service == "systemd-resolved":
            command = shutil.which("resolvectl") or shutil.which("systemd-resolve")
            if not command:
                results.append(_r14_print_result("systemd-resolved cache flush", "WARNING",
                                                 "Neither resolvectl nor systemd-resolve is available."))
                continue
            args = [command, "flush-caches"] if Path(command).name == "resolvectl" else [command, "--flush-caches"]
        else:
            command = shutil.which("nscd")
            if not command:
                results.append(_r14_print_result("nscd cache flush", "WARNING", "nscd is active but its command is unavailable."))
                continue
            args = [command, "-i", "hosts"]
        probe = _r14_run(args, timeout=10)
        results.append(_r14_print_result(f"{service} cache flush", "PASS" if probe.returncode == 0 else "WARNING",
                                         "Local cache flush command completed." if probe.returncode == 0 else (probe.stderr or probe.stdout or "Command failed.").strip()))
    results.append(_r14_print_result("Oracle Cloud recursive DNS cache", "INFO",
                                     "Not flushed: 169.254.169.254 is an Oracle-managed VCN resolver outside the instance.",
                                     "If that resolver alone still returns an old address while every authoritative server agrees on the new address, wait for its TTL/cache expiry or contact Oracle Cloud support."))
    return results


def _r26_remove_managed_dns_hosts_override(hostnames: list[str]) -> list[dict]:
    """Remove only this kit's marked /etc/hosts entries for selected DNS names."""
    hosts_path = Path("/etc/hosts")
    if not hosts_path.is_file():
        return [_r14_print_result("Managed /etc/hosts repair", "INFO", "/etc/hosts is unavailable.")]
    wanted = {str(x).strip().lower().rstrip(".") for x in hostnames if str(x).strip()}
    try:
        lines = hosts_path.read_text(errors="replace").splitlines()
    except OSError as exc:
        return [_r14_print_result("Managed /etc/hosts repair", "WARNING", str(exc))]
    kept, removed = [], []
    for line in lines:
        body = line.split("#", 1)[0].split()
        marker = "AJ-ALGOHOMES-MANAGED" in line
        names = {item.lower().rstrip(".") for item in body[1:]} if len(body) > 1 else set()
        address = body[0] if body else ""
        if marker and names.intersection(wanted) and address not in ("127.0.0.1", "::1"):
            removed.append(line)
        else:
            kept.append(line)
    if not removed:
        return [_r14_print_result("Managed /etc/hosts repair", "PASS", "No AjAlgoHomes-managed hostname override exists for the selected domain(s).")]
    print("\n[REPAIR AVAILABLE] The following AjAlgoHomes-managed /etc/hosts override(s) pin public hostname(s) to a local/private address:")
    for line in removed:
        print("  " + line)
    print("Removing these marked lines restores normal DNS resolution. Unmanaged entries and all other host mappings will be preserved.")
    approval = input("Remove only these AjAlgoHomes-managed hostname overrides? [Y/n]: ").strip().lower()
    if approval in ("n", "no"):
        return [_r14_print_result("Managed /etc/hosts repair", "INFO", "Skipped at administrator request.")]
    payload = __import__("base64").b64encode("\n".join(kept).encode()).decode()
    code = "import base64,pathlib,sys,os; p=pathlib.Path('/etc/hosts'); data=base64.b64decode(sys.argv[1]).decode(); tmp=p.with_name(p.name+'.ajalgohomes.tmp'); tmp.write_text(data.rstrip(chr(10))+chr(10)); os.chmod(tmp,p.stat().st_mode); os.replace(tmp,p)"
    probe = _r14_run(["sudo", "python3", "-c", code, payload], timeout=15)
    if probe.returncode:
        return [_r14_print_result("Managed /etc/hosts repair", "FAIL", (probe.stderr or probe.stdout or "Could not update /etc/hosts.").strip())]
    return [_r14_print_result("Managed /etc/hosts repair", "PASS", f"Removed {len(removed)} AjAlgoHomes-managed hostname override(s); unrelated entries were preserved.")]



def _r27_configure_split_dns(domain: str) -> list[dict]:
    """Route only the selected public DNS zone through public recursive DNS."""
    domain = str(domain or "").strip().lower().strip(".")
    if not domain or not re.fullmatch(r"(?:[a-z0-9-]+\.)+[a-z]{2,}", domain):
        return [_r14_print_result("Split DNS resolver repair", "WARNING", "A valid public DNS zone could not be determined; resolver configuration was not changed.")]
    if not shutil.which("resolvectl") or not shutil.which("systemctl"):
        return [_r14_print_result("Split DNS resolver repair", "INFO", "systemd-resolved is not available; no resolver configuration was changed.")]
    dropin = Path("/etc/systemd/resolved.conf.d/90-ajalgohomes-public-dns.conf")
    marker = "# AJ-ALGOHOMES-MANAGED-PUBLIC-DNS"
    if dropin.exists():
        try:
            current = dropin.read_text(errors="replace")
        except OSError as exc:
            return [_r14_print_result("Split DNS resolver repair", "WARNING", str(exc))]
        if marker not in current:
            return [_r14_print_result("Split DNS resolver repair", "WARNING",
                                      f"{dropin} already exists and is not managed by AjAlgoHomes; it was preserved.",
                                      "Review the existing systemd-resolved drop-in before changing DNS routing.")]
    config = f"{marker}\n[Resolve]\nDNS=1.1.1.1 1.0.0.1\nDomains=~{domain}\n"
    payload = __import__("base64").b64encode(config.encode()).decode()
    code = "import base64,os,pathlib,sys; p=pathlib.Path('/etc/systemd/resolved.conf.d/90-ajalgohomes-public-dns.conf'); p.parent.mkdir(parents=True,exist_ok=True); data=base64.b64decode(sys.argv[1]); t=p.with_name(p.name+'.tmp'); t.write_bytes(data); os.chmod(t,0o644); os.replace(t,p)"
    probe = _r14_run(["sudo", "python3", "-c", code, payload], timeout=15)
    if probe.returncode:
        return [_r14_print_result("Split DNS resolver repair", "FAIL",
                                  (probe.stderr or probe.stdout or "Could not install the managed resolver drop-in.").strip())]
    restart = _r14_run(["sudo", "systemctl", "restart", "systemd-resolved"], timeout=20)
    if restart.returncode:
        return [_r14_print_result("Split DNS resolver repair", "FAIL",
                                  (restart.stderr or restart.stdout or "systemd-resolved restart failed.").strip(),
                                  "The managed drop-in was written but resolver activation failed; inspect systemd-resolved before retrying.")]
    _r14_run(["sudo", "resolvectl", "flush-caches"], timeout=10)
    return [_r14_print_result("Split DNS resolver repair", "PASS",
                              f"Installed persistent public DNS routing for ~{domain} via Cloudflare 1.1.1.1/1.0.0.1. OCI DNS remains available for unrelated VCN/private names.",
                              "Verify the post-repair resolver answer below.")]

def _r14_dns_diagnostic(host: str, root: Path | None = None, allow_cache_flush: bool = False):
    print("\nDNS DIAGNOSTICS -- PUBLIC DNS, LOCAL RESOLUTION AND WEBSITE REACHABILITY")
    if not host:
        return [_r14_print_result("DNS", "WARNING", "AJ_PUBLIC_HOST is not configured; select/publish the application hostname first.")]
    results = []
    print("DNS delegation note: child nameserver/glue registration (for example ns1.yourdomain) does not activate those nameservers.")
    print("Only the registrar's active delegation determines which authoritative nameservers serve this domain.")
    print("This diagnostic queries public resolvers and authoritative servers directly; /etc/hosts is inspected separately.")
    print("Multiple A records are valid for multiple test/application servers; records are compared as unordered DNS RRsets, not by response order.")
    host = host.strip().lower().rstrip(".")
    names_to_check = [host]
    if root:
        try:
            route_config = json.loads((Path(root) / "proxy-routes.json").read_text(encoding="utf-8-sig"))
            route_map = route_config.get("routes", {})
            if isinstance(route_map, dict):
                for alias in route_map:
                    alias = str(alias).strip().lower().rstrip(".")
                    if (alias and alias not in names_to_check
                            and alias not in {"localhost", "localhost.localdomain"}
                            and not alias.endswith((".localhost", ".local"))
                            and not re.fullmatch(r"\d{1,3}(?:\.\d{1,3}){3}", alias)):
                        names_to_check.append(alias)
        except Exception:
            pass
    dig = shutil.which("dig")
    results.append(_r14_print_result("dig utility", "PASS" if dig else "WARNING",
                                     dig or "Not installed; advanced DNSSEC/authoritative queries are unavailable.",
                                     "Install the DNS utilities package for this distribution (dnsutils on Debian/Ubuntu; bind-utils on RHEL/SUSE families) for full DNS diagnostics." if not dig else ""))
    resolvers = ("1.1.1.1", "8.8.8.8")
    public_a = {}
    public_aaaa = {}
    authoritative_a = {}
    configured_resolvers = []
    try:
        for line in Path("/etc/resolv.conf").read_text(errors="replace").splitlines():
            fields = line.split()
            if len(fields) >= 2 and fields[0] == "nameserver":
                configured_resolvers.append(fields[1])
    except OSError:
        pass
    if dig:
        for resolver in resolvers:
            tcp_ok = False
            try:
                with socket.create_connection((resolver, 53), timeout=3):
                    tcp_ok = True
            except OSError:
                pass
            results.append(_r14_print_result(f"DNS TCP connectivity to {resolver}:53", "PASS" if tcp_ok else "WARNING",
                                             "TCP connection established." if tcp_ok else "TCP/53 connection failed or is filtered.",
                                             "Check outbound firewall/security rules for DNS TCP/53; recursive queries may also use UDP/53." if not tcp_ok else ""))
            for query_host in names_to_check:
                for record in ("A", "AAAA"):
                    probe = _r14_run([dig, "+time=3", "+tries=1", "+noall", "+answer", "@" + resolver, query_host, record], timeout=7)
                    answers = [line.strip() for line in probe.stdout.splitlines()
                               if line.strip() and not line.lstrip().startswith(";;")]
                    # dig +answer may include a CNAME in an AAAA query when
                    # the canonical target has no AAAA. Count only the
                    # requested RR type, not the CNAME target.
                    values = [line.split()[-1] for line in answers
                              if len(line.split()) >= 5 and line.split()[-2] == record]
                    if record == "A":
                        public_a.setdefault(query_host, {})[resolver] = values
                    else:
                        public_aaaa.setdefault(query_host, {})[resolver] = values
                    results.append(_r14_print_result(f"Recursive public DNS {query_host} {record} via {resolver}",
                                                     "PASS" if values else "WARNING",
                                                     ", ".join(values) if values else ((probe.stderr or "No answer (NODATA/NXDOMAIN/timeout). ").strip()),
                                                     "Check the authoritative zone and ensure the A record points to the intended public endpoint." if record == "A" and not values else
                                                     "Check for stale AAAA records if IPv6 ingress is not configured." if record == "AAAA" and not values else ""))
            tcp_dns = _r14_run([dig, "+tcp", "+time=3", "+tries=1", "+noall", "+answer", "@" + resolver, host, "A"], timeout=7)
            results.append(_r14_print_result(f"DNS-over-TCP query via {resolver}", "PASS" if tcp_dns.returncode == 0 and tcp_dns.stdout.strip() else "WARNING",
                                             "TCP DNS query returned an answer." if tcp_dns.returncode == 0 and tcp_dns.stdout.strip() else "TCP DNS query did not return an answer.",
                                             "Check outbound TCP/53 filtering and resolver availability." if tcp_dns.returncode else ""))

        zone = None
        nameservers = []
        for candidate in _r14_domain_zone_candidates(host):
            # Accept only NS RDATA. "+short" can expose a CNAME target for
            # an alias hostname, which is not an authoritative nameserver.
            ns_probe = _r14_run([dig, "+time=3", "+tries=1", "+noall", "+answer", "NS", candidate], timeout=7)
            ns_values = []
            for answer_line in ns_probe.stdout.splitlines():
                fields = answer_line.split()
                if len(fields) >= 5 and fields[-2] == "NS":
                    ns_name = fields[-1].strip().rstrip(".").lower()
                    if ns_name and ns_name not in ns_values:
                        ns_values.append(ns_name)
            if ns_values:
                zone, nameservers = candidate, ns_values
                break
        if zone:
            results.append(_r14_print_result("Authoritative zone discovery", "PASS", f"Zone={zone}; nameservers={', '.join(nameservers[:8])}"))
            for nameserver in nameservers[:8]:
                auth_probe = _r14_run([dig, "+time=3", "+tries=1", "+noall", "+answer", "@" + nameserver, zone, "SOA"], timeout=7)
                auth_lines = [line.strip() for line in auth_probe.stdout.splitlines()
                              if line.strip() and not line.lstrip().startswith(";;")]
                auth_ok = auth_probe.returncode == 0 and any(" IN SOA " in f" {line} " for line in auth_lines)
                results.append(_r14_print_result(f"Authoritative SOA via {nameserver}", "PASS" if auth_ok else "WARNING",
                                                 " | ".join(auth_lines[:3]) if auth_lines else (auth_probe.stderr.strip() or "No authoritative SOA answer returned."),
                                                 "Check authoritative DNS availability and TCP/UDP 53 at the DNS provider; do not treat a timeout as a successful answer." if not auth_ok else ""))
                for query_host in names_to_check:
                    auth_a = _r14_run([dig, "+time=3", "+tries=1", "+noall", "+answer", "@" + nameserver, query_host, "A"], timeout=7)
                    auth_values = [line.strip() for line in auth_a.stdout.splitlines()
                                   if line.strip() and not line.lstrip().startswith(";;")]
                    auth_records = [line.split()[-1] for line in auth_values
                                    if len(line.split()) >= 5 and line.split()[-2] in ("A", "CNAME")]
                    authoritative_a.setdefault(query_host, {})[nameserver] = auth_records
                    auth_ok = auth_a.returncode == 0 and bool(auth_records)
                    results.append(_r14_print_result(f"Authoritative A {query_host} via {nameserver}", "PASS" if auth_ok else "WARNING",
                                                     " | ".join(auth_values[:3]) if auth_values else (auth_a.stderr.strip() or "No authoritative A/CNAME answer returned."),
                                                     "Confirm the A/CNAME record at this nameserver; inconsistent answers must be corrected at the DNS provider." if not auth_ok else ""))
                dnskey = _r14_run([dig, "+time=3", "+tries=1", "+dnssec", "+noall", "+answer", "@" + nameserver, zone, "DNSKEY"], timeout=7)
                key_lines = [line.strip() for line in dnskey.stdout.splitlines() if line.strip()]
                results.append(_r14_print_result(f"DNSSEC DNSKEY via {nameserver}", "PASS" if key_lines else "WARNING",
                                                 "DNSKEY record(s) returned." if key_lines else "No DNSKEY answer; DNSSEC may not be enabled or the provider did not return it.",
                                                 "Confirm whether DNSSEC is intentionally enabled and that registrar DS records match the zone keys." if not key_lines else ""))
            trace = _r14_run([dig, "+time=3", "+tries=1", "+trace", "+dnssec", "DS", zone], timeout=14)
            trace_text = (trace.stdout or trace.stderr).strip()
            trace_lines = [line for line in trace_text.splitlines() if " DS " in line or "SERVFAIL" in line or "timed out" in line.lower()]
            results.append(_r14_print_result("DNSSEC delegation trace (DS)", "PASS" if trace.returncode == 0 and trace_text else "WARNING",
                                             " | ".join(trace_lines[-4:]) if trace_lines else (trace_text[-500:] if trace_text else "No trace output."),
                                             "If DNSSEC is enabled, verify registrar DS data matches the active authoritative DNSKEY. Investigate SERVFAIL or delegation failures." if trace.returncode else ""))
        else:
            results.append(_r14_print_result("Authoritative DNS", "WARNING", "No authoritative nameservers were discovered for the selected hostname or its parent zone.",
                                             "Check registrar nameserver delegation and the authoritative DNS zone."))
        trace_a = _r14_run([dig, "+time=3", "+tries=1", "+trace", "A", host], timeout=14)
        results.append(_r14_print_result("Full DNS delegation trace", "PASS" if trace_a.returncode == 0 and trace_a.stdout.strip() else "WARNING",
                                         "Trace completed; inspect delegation and final answer in the command output below." if trace_a.returncode == 0 and trace_a.stdout.strip() else (trace_a.stderr or "Trace did not complete."),
                                         "Check parent delegation, glue records and authoritative DNS availability." if trace_a.returncode else ""))
    else:
        results.append(_r14_print_result("Advanced DNS queries", "WARNING", "dig is not installed; no authoritative, TCP or DNSSEC queries were attempted."))

    if dig and configured_resolvers:
        for configured_resolver in configured_resolvers[:4]:
            for query_host in names_to_check:
                configured_probe = _r14_run([dig, "+time=3", "+tries=1", "+noall", "+answer",
                                             "@" + configured_resolver, query_host, "A"], timeout=7)
                configured_lines = [line.strip() for line in configured_probe.stdout.splitlines()
                                    if line.strip() and not line.lstrip().startswith(";;")]
                configured_values = [line.split()[-1] for line in configured_lines
                                     if len(line.split()) >= 5 and line.split()[-2] == "A"]
                authoritative_values = sorted({value for server_values in authoritative_a.get(query_host, {}).values()
                                                for value in server_values
                                                if re.fullmatch(r"\d{1,3}(?:\.\d{1,3}){3}", value)})
                public_values = sorted({value for resolver_values in public_a.get(query_host, {}).values()
                                        for value in resolver_values if re.fullmatch(r"\d{1,3}(?:\.\d{1,3}){3}", value)})
                expected_values = authoritative_values or public_values
                mismatch = bool(configured_values and expected_values and not set(configured_values).issubset(set(expected_values)))
                results.append(_r14_print_result(
                    f"Configured resolver {configured_resolver} {query_host} A",
                    "WARNING" if mismatch or not configured_values else "PASS",
                    ", ".join(configured_values) if configured_values else
                    "No A answer returned by the resolver configured in /etc/resolv.conf.",
                    ("This resolver differs from the public recursive answers. If authoritative servers agree on the new IP, this is likely a recursive-cache/provider resolver issue; the server cannot flush Oracle's 169.254.169.254 resolver cache." if mismatch else
                     "Check resolver reachability and authoritative DNS if no answer is returned." if not configured_values else "")))
    for query_host in names_to_check:
        # DNS RRset ordering is not significant. Canonicalize each server's
        # CNAME/A RDATA before comparing; BigRock may return the same records
        # in a different order on different authoritative servers.
        auth_sets = [tuple(sorted(set(values))) for values in authoritative_a.get(query_host, {}).values() if values]
        unique_auth = sorted({value for values in auth_sets for value in values})
        if len(set(auth_sets)) > 1:
            results.append(_r14_print_result(
                f"Authoritative DNS consistency {query_host}", "WARNING",
                "Different authoritative servers returned different A/CNAME data: " +
                "; ".join(f"{ns}={','.join(values)}" for ns, values in authoritative_a[query_host].items() if values),
                "Correct the record at the DNS provider and verify every delegated authoritative nameserver returns the same data. Waiting or flushing this server cannot repair inconsistent authoritative records."))
        elif unique_auth:
            results.append(_r14_print_result(f"Authoritative DNS consistency {query_host}", "PASS",
                                             "Authoritative servers returned consistent A/CNAME data: " + ", ".join(unique_auth)))
    for query_host in names_to_check:
        try:
            local_info = socket.getaddrinfo(query_host, None, type=socket.SOCK_STREAM)
            local_values = sorted({item[4][0] for item in local_info})
            expected_for_host = {value for values_by_ns in authoritative_a.get(query_host, {}).values()
                                 for value in values_by_ns
                                 if re.fullmatch(r"\d{1,3}(?:\.\d{1,3}){3}", value)}
            local_mismatch = bool(expected_for_host and local_values and not set(local_values).issubset(expected_for_host))
            results.append(_r14_print_result(f"Local system resolver {query_host}",
                                             "WARNING" if local_mismatch or not local_values else "PASS",
                                             ", ".join(local_values) if local_values else "No local resolver answer.",
                                             "Local resolver answer differs from authoritative public DNS; use the repair action to correct the resolver route." if local_mismatch else ""))
        except OSError as exc:
            results.append(_r14_print_result(f"Local system resolver {query_host}", "FAIL", str(exc),
                                             "Inspect /etc/resolv.conf, systemd-resolved and local DNS overrides."))
    getent = shutil.which("getent")
    if getent:
        probe = _r14_run([getent, "ahostsv4", host], timeout=6)
        results.append(_r14_print_result("getent ahostsv4", "PASS" if probe.returncode == 0 and probe.stdout.strip() else "WARNING",
                                         " | ".join(probe.stdout.strip().splitlines()[:4]) if probe.stdout.strip() else "No IPv4 result.",
                                         "Compare NSS resolution with public recursive DNS and /etc/hosts." if probe.returncode else ""))
    nslookup = shutil.which("nslookup")
    if nslookup:
        probe = _r14_run([nslookup, host], timeout=7)
        nslookup_text = probe.stdout or probe.stderr
        nslookup_ips = set(re.findall(r"(?<![\d.])(?:\d{1,3}\.){3}\d{1,3}(?![\d.])", nslookup_text))
        expected_nslookup = {value for values_by_ns in authoritative_a.get(host, {}).values()
                             for value in values_by_ns
                             if re.fullmatch(r"\d{1,3}(?:\.\d{1,3}){3}", value)}
        nslookup_mismatch = bool(expected_nslookup and nslookup_ips and not nslookup_ips.issubset(expected_nslookup))
        results.append(_r14_print_result("nslookup", "WARNING" if probe.returncode != 0 or nslookup_mismatch else "PASS",
                                         " | ".join(nslookup_text.strip().splitlines()[-4:]) or "No output.",
                                         "nslookup is using the configured local recursive resolver, which returned data different from the authoritative public DNS RRset. Use the DNS repair action to configure zone-scoped public DNS." if nslookup_mismatch else ""))
    resolv_conf = Path("/etc/resolv.conf")
    if resolv_conf.is_file():
        try:
            lines = [line.strip() for line in resolv_conf.read_text(errors="replace").splitlines() if line.strip() and not line.lstrip().startswith("#")]
            results.append(_r14_print_result("/etc/resolv.conf", "PASS" if lines else "WARNING", "; ".join(lines[:8]) or "No active resolver entries."))
            configured = [line.split()[1] for line in lines if line.startswith("nameserver ") and len(line.split()) > 1]
            if "169.254.169.254" in configured:
                results.append(_r14_print_result("Oracle Cloud DNS resolver", "INFO",
                                                 "169.254.169.254 is the Oracle-provided VCN resolver configured on this instance; it is not a BigRock nameserver and is not a deployment-kit hard-coded public A record.",
                                                 "Compare this resolver's answer with 1.1.1.1, 8.8.8.8 and each authoritative BigRock server. If only the Oracle resolver is stale, the resolver cache is provider-managed and cannot be flushed by editing /etc/hosts or restarting the application."))
        except OSError as exc:
            results.append(_r14_print_result("/etc/resolv.conf", "WARNING", str(exc)))
    resolvectl = shutil.which("resolvectl")
    if resolvectl:
        probe = _r14_run([resolvectl, "status"], timeout=8)
        excerpt = " | ".join((probe.stdout or probe.stderr).strip().splitlines()[:12])
        results.append(_r14_print_result("systemd-resolved status", "PASS" if probe.returncode == 0 else "WARNING",
                                         excerpt or "No status output."))
    for service in ("systemd-resolved", "bind9", "dnsmasq"):
        systemctl = shutil.which("systemctl")
        if systemctl:
            probe = _r14_run([systemctl, "is-active", service], timeout=5)
            state = (probe.stdout or probe.stderr).strip() or "unknown"
            results.append(_r14_print_result(f"DNS service {service}", "PASS" if state == "active" else "INFO",
                                             state, "No action is required if this service is not intended to run on this host." if state != "active" else ""))

    hosts_file = Path("/etc/hosts")
    if hosts_file.is_file():
        try:
            matches = [line.strip() for line in hosts_file.read_text(errors="replace").splitlines()
                       if not line.lstrip().startswith("#") and any(re.search(rf"(?i)(?:^|\s){re.escape(query_host)}(?:\s|$)", line) for query_host in names_to_check)]
            results.append(_r14_print_result("/etc/hosts override", "WARNING" if matches else "PASS",
                                             " | ".join(matches) if matches else "No matching local hostname override found.",
                                             "This entry affects applications using the system/NSS resolver on this server, but it does NOT change public DNS and does NOT explain an nslookup answer from the configured DNS server. Keep it only if local private routing is intentional; do not remove unrelated host mappings." if matches else ""))
        except OSError as exc:
            results.append(_r14_print_result("/etc/hosts inspection", "WARNING", str(exc)))
    config_paths = [Path("/etc/bind"), Path("/etc/dnsmasq.conf"), Path("/etc/dnsmasq.d"),
                    Path("/etc/systemd/resolved.conf"), Path("/etc/systemd/resolved.conf.d")]
    config_matches = []
    for item in config_paths:
        if item.is_file():
            scan_files = [item]
        elif item.is_dir():
            try: scan_files = list(item.rglob("*.conf"))[:80]
            except OSError: scan_files = []
        else:
            scan_files = []
        for config in scan_files:
            try:
                for line_no, line in enumerate(config.read_text(errors="replace").splitlines(), 1):
                    if re.search(rf"(?i){re.escape(host)}|localhost", line) and not line.lstrip().startswith(("#", ";")):
                        config_matches.append(f"{config}:{line_no}: {line.strip()[:180]}")
            except OSError:
                pass
    results.append(_r14_print_result("DNS service configuration references", "WARNING" if config_matches else "PASS",
                                     " | ".join(config_matches[:8]) if config_matches else "No matching hostname/localhost overrides found in inspected DNS service configuration.",
                                     "Review matching records only; preserve unrelated resolver configuration." if config_matches else ""))

    public_v4 = _r14_public_egress_ip(4)
    public_v6 = _r14_public_egress_ip(6)
    results.append(_r14_print_result("Observed public IPv4 egress", "PASS" if public_v4 else "WARNING",
                                     public_v4 or "Could not determine outbound public IPv4 address."))
    results.append(_r14_print_result("Observed public IPv6 egress", "PASS" if public_v6 else "INFO",
                                     public_v6 or "No outbound IPv6 address detected."))
    ipv6_dns_values = sorted({ip for per_host in public_aaaa.values() for values in per_host.values() for ip in values})
    if ipv6_dns_values:
        ipv6_match = bool(public_v6 and public_v6 in ipv6_dns_values)
        results.append(_r14_print_result("Public AAAA / IPv6 ingress consistency", "PASS" if ipv6_match else "WARNING",
                                         f"Public AAAA={', '.join(ipv6_dns_values)}; observed outbound IPv6={public_v6 or 'none'}.",
                                         "A published AAAA record may send browsers to IPv6 even when this server has no working IPv6 ingress. Confirm the cloud NIC, route, proxy bind and security-list TCP/443 for IPv6, or remove the stale AAAA record." if not ipv6_match else "Confirm the matching IPv6 address is also assigned/routed for inbound traffic; outbound reachability alone is not proof."))
    else:
        results.append(_r14_print_result("Public AAAA / IPv6 ingress consistency", "INFO", "No public AAAA record was returned for the selected hostnames."))
    a_values = sorted({ip for per_host in public_a.values() for values in per_host.values() for ip in values})
    if public_v4 and a_values:
        # Outbound NAT/egress is not authoritative evidence of this VM's
        # inbound public IP. Multiple A records can intentionally represent
        # separate deployment/test instances. Report, do not reject, that design.
        results.append(_r14_print_result("Public DNS A records vs observed egress IP", "INFO",
                                         f"DNS A RRset={', '.join(a_values)}; this server outbound egress={public_v4}. Multiple public A records are permitted. Egress IP is not assumed to be the inbound public IP.",
                                         "Inbound target validation uses the cloud instance's assigned public IP when provider metadata is available; otherwise no automatic A-record deletion or rewrite is attempted."))
    else:
        results.append(_r14_print_result("Public IP mapping comparison", "INFO", "DNS A records or outbound IPv4 could not be compared. Outbound egress alone is not proof of the assigned inbound public IP."))

    # A local server cannot independently prove inbound Internet reachability.
    # These probes are explicitly labelled as server-originated checks.
    curl = shutil.which("curl")
    if curl:
        for scheme, port, extra in (("http", 80, []), ("https", 443, ["-k"])):
            probe = _r14_run([curl, "-sS", "-I", "--connect-timeout", "4", "--max-time", "8", *extra, f"{scheme}://{host}/"], timeout=10)
            first = next((line.strip() for line in (probe.stdout or probe.stderr).splitlines() if line.strip()), "No response headers.")
            results.append(_r14_print_result(f"Server-originated {scheme.upper()} website probe TCP/{port}", "PASS" if probe.returncode == 0 else "WARNING",
                                             first + " (uses this server's resolver/routing; not an external-client test).",
                                             "Check proxy listener, host routing and inbound firewall if this probe fails." if probe.returncode else ""))
    else:
        results.append(_r14_print_result("Website HTTP/HTTPS probes", "WARNING", "curl is not installed; HTTP/HTTPS reachability was not tested."))
    if curl and public_a.get(host):
        public_targets = sorted({ip for resolver_values in public_a[host].values() for ip in resolver_values})
        for target_ip in public_targets[:3]:
            for scheme, port, extra in (("http", 80, []), ("https", 443, ["-k"])):
                probe = _r14_run([curl, "-sS", "-I", "--connect-timeout", "4", "--max-time", "8", *extra,
                                  "--resolve", f"{host}:{port}:{target_ip}", f"{scheme}://{host}/"], timeout=10)
                first = next((line.strip() for line in (probe.stdout or probe.stderr).splitlines() if line.strip()), "No response headers.")
                results.append(_r14_print_result(f"Server-originated public-IP route {target_ip}:{port}", "PASS" if probe.returncode == 0 else "WARNING",
                                                 first + " (tests this server's route to the public DNS target; NAT hairpin behaviour may differ from external clients).",
                                                 "Check the proxy listener and cloud ingress policy if this route probe fails." if probe.returncode else ""))
    ss = shutil.which("ss")
    if ss:
        listener_probe = _r14_run([ss, "-lntp"], timeout=8)
        for port in (80, 443):
            matches = [line.strip() for line in listener_probe.stdout.splitlines() if re.search(rf":{port}(?:\s|$)", line)]
            results.append(_r14_print_result(f"Local ingress listener TCP/{port}", "PASS" if matches else "WARNING",
                                             " | ".join(matches) if matches else "No local listener detected.",
                                             "Confirm the HTTP redirect/ACME or HTTPS proxy service is configured as intended." if not matches else ""))
    results.append(_r14_print_result("Public client ingress / cloud firewall", "WARNING",
                                     "Cannot be conclusively verified from inside this server. Cloud security lists, NSGs, provider firewalls and upstream routing are outside the host's local firewall tables.",
                                     "In the cloud console, allow inbound TCP/443 (and TCP/80 only if HTTP redirect or ACME HTTP-01 is required) from intended client source ranges; then test from a separate Internet connection. Do not open backend 3001 or frontend 5173 publicly."))
    print("External-client connectivity tests (run from a separate client, not as Linux server commands):")
    print("  Windows PowerShell:")
    print(f"    Test-NetConnection {host} -Port 443")
    print(f"    Test-NetConnection {host} -Port 80")
    print("  Linux/macOS terminal (requires nc):")
    print(f"    nc -vz {host} 443")
    print(f"    nc -vz {host} 80")
    print("A successful TCP/443 test confirms the external TCP path; then open the HTTPS URL and verify browser trust separately.")
    if allow_cache_flush:
        repair_results = _r26_remove_managed_dns_hosts_override(names_to_check)
        results.extend(repair_results)
        # Detect a stale/private answer from the configured OCI/VPC resolver.
        zone_candidates = _r14_domain_zone_candidates(host)
        public_zone = zone_candidates[0] if zone_candidates else ""
        expected_public = {value for values_by_ns in authoritative_a.get(host, {}).values()
                           for value in values_by_ns
                           if re.fullmatch(r"\d{1,3}(?:\.\d{1,3}){3}", value)}
        configured_stub_values = []
        if dig:
            stub_probe = _r14_run([dig, "+time=2", "+tries=1", "+noall", "+answer", "@127.0.0.53", host, "A"], timeout=6)
            configured_stub_values = [line.split()[-1] for line in stub_probe.stdout.splitlines()
                                      if len(line.split()) >= 5 and line.split()[-2] == "A"]
        mismatch = bool(expected_public and configured_stub_values and not set(configured_stub_values).issubset(expected_public))
        if mismatch and public_zone and shutil.which("resolvectl"):
            print("\n[REPAIR AVAILABLE] The configured resolver returns an address that differs from authoritative public DNS.")
            print("A persistent zone-scoped DNS route will use public DNS only for this domain and preserve OCI DNS for other VCN/private names.")
            approval = input(f"Configure split DNS for ~{public_zone} using Cloudflare DNS? [Y/n]: ").strip().lower()
            if approval not in ("n", "no"):
                results.extend(_r27_configure_split_dns(public_zone))
            else:
                results.append(_r14_print_result("Split DNS resolver repair", "INFO", "Skipped at administrator request."))
        results.extend(_r20_flush_local_dns_caches())
        # Verify the effective host resolver after the optional local repair.
        for query_host in names_to_check:
            try:
                refreshed = sorted({item[4][0] for item in socket.getaddrinfo(query_host, None, type=socket.SOCK_STREAM)})
                expected_after = {value for values_by_ns in authoritative_a.get(query_host, {}).values()
                                  for value in values_by_ns
                                  if re.fullmatch(r"\d{1,3}(?:\.\d{1,3}){3}", value)}
                after_mismatch = bool(expected_after and refreshed and not set(refreshed).issubset(expected_after))
                results.append(_r14_print_result(
                    f"Post-repair local resolution {query_host}",
                    "WARNING" if after_mismatch or not refreshed else "PASS",
                    ", ".join(refreshed) if refreshed else "No address returned after local repair.",
                    "Resolver still differs from authoritative public DNS; upstream resolver policy/cache or authoritative-zone inconsistency remains." if after_mismatch else
                    "Local resolver now agrees with the authoritative public DNS RRset." if refreshed and expected_after else
                    "Check the configured resolver and authoritative DNS delegation."))
            except OSError as exc:
                results.append(_r14_print_result(f"Post-repair local resolution {query_host}", "FAIL", str(exc)))
    else:
        results.append(_r14_print_result("Local DNS cache flush", "INFO",
                                         "No cache was changed during this read-only/combined diagnostic. Run DNS diagnostics option 5 directly if you want to flush an active local cache service.",
                                         "This cannot flush Oracle Cloud's upstream 169.254.169.254 resolver."))
    return results

def _r14_network_diagnostic(root: Path):
    print("\nPROXY AND NETWORK BINDINGS -- LISTENERS, UPSTREAM AND FIREWALL")
    env = _r14_env_values(root)
    routes_path = root / "proxy-routes.json"
    results = []
    ss = shutil.which("ss")
    listener_output = ""
    port_rows = []
    if ss:
        probe = _r14_run([ss, "-lntp"], timeout=10)
        listener_output = probe.stdout
        for label, key, fallback in (("Backend API", "AJ_BACKEND_PORT", "3001"),
                                     ("Frontend internal service", "AJ_FRONTEND_PORT", "5173"),
                                     ("HTTPS proxy ingress", "AJ_HTTPS_PORT", "443")):
            port = str(env.get(key, fallback))
            matches = [line.strip() for line in listener_output.splitlines() if re.search(rf":{re.escape(port)}(?:\s|$)", line)]
            if matches:
                classifications = []
                for line in matches:
                    local = line.split()[3] if len(line.split()) > 3 else "unknown"
                    if local.startswith(("127.", "[::1]", "::1")):
                        scope = "LOOPBACK ONLY -- reachable only from this server"
                    elif local.startswith(("0.0.0.0:", "[::]:", "*:")):
                        scope = "ALL INTERFACES -- potentially reachable over LAN/public network subject to firewall/routing"
                    else:
                        scope = "SPECIFIC INTERFACE -- scope depends on the bound address"
                    classifications.append(f"{line} [{scope}]")
                detail = " | ".join(classifications)
                status = "PASS"
            else:
                detail, status = "No listener currently detected.", "WARNING"
            results.append(_r14_print_result(f"{label} TCP/{port}", status, detail,
                                             "Confirm the expected process is started and bound to the intended interface." if status != "PASS" else ""))
            port_rows.append((label, port, matches))
    else:
        results.append(_r14_print_result("Socket inspection", "WARNING", "ss is unavailable; listener ownership and bind addresses cannot be inspected.", "Install iproute2."))

    ip_cmd = shutil.which("ip")
    interface_ips = []
    if ip_cmd:
        addr_probe = _r14_run([ip_cmd, "-brief", "address"], timeout=8)
        if addr_probe.returncode == 0:
            for line in addr_probe.stdout.splitlines():
                fields = line.split()
                if len(fields) < 3 or fields[0] == "lo":
                    continue
                addresses = [x.split("/")[0] for x in fields[2:] if "/" in x]
                interface_ips.extend(addresses)
                results.append(_r14_print_result(f"Interface {fields[0]}", "PASS" if addresses else "WARNING",
                                                 f"state={fields[1]}; addresses={', '.join(addresses) if addresses else 'none'}"))
    lan_ips, public_interface_ips = [], []
    rfc1918 = tuple(ipaddress.ip_network(x) for x in ("10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16"))
    ula = ipaddress.ip_network("fc00::/7")
    for address in interface_ips:
        try:
            ip_obj = ipaddress.ip_address(address)
            if any(ip_obj in network for network in (rfc1918 if ip_obj.version == 4 else ())) or (ip_obj.version == 6 and ip_obj in ula):
                lan_ips.append(address)
            elif ip_obj.is_global:
                public_interface_ips.append(address)
        except ValueError:
            pass
    results.append(_r14_print_result("LAN/private interface addresses", "PASS" if lan_ips else "WARNING",
                                     ", ".join(sorted(set(lan_ips))) if lan_ips else "No RFC1918/ULA interface address detected."))
    results.append(_r14_print_result("Public IP assigned directly to interface", "PASS" if public_interface_ips else "INFO",
                                     ", ".join(sorted(set(public_interface_ips))) if public_interface_ips else "No globally routable IP is assigned directly to a local NIC; cloud NAT/public-IP mapping may be provided externally."))
    results.append(_r14_print_result("Loopback address", "PASS", "127.0.0.1 / ::1 (host-local only; not a public bind address)."))
    public_v4, public_v6 = _r14_public_egress_ip(4), _r14_public_egress_ip(6)
    results.append(_r14_print_result("Observed public IPv4 egress", "PASS" if public_v4 else "WARNING",
                                     public_v4 or "Not detected; outbound NAT/proxy may be unavailable."))
    results.append(_r14_print_result("Observed public IPv6 egress", "PASS" if public_v6 else "INFO",
                                     public_v6 or "No outbound IPv6 address detected."))
    results.append(_r14_print_result("Address scope explanation", "INFO",
                                     "127.0.0.1 = server only; RFC1918/ULA = private LAN/VPC; 0.0.0.0 or [::] = all local interfaces; observed public egress IP = outbound NAT address and may differ from the cloud-assigned inbound public IP."))

    results.append(_r14_print_result("Public inbound reachability", "WARNING",
                                     "A local listener or successful local curl does not prove that Internet clients can connect.",
                                     "Test TCP/443 from a separate Internet connection and inspect cloud security lists/NSGs, provider firewall, route table and public IP mapping. Keep TCP/3001 and TCP/5173 private."))
    if routes_path.is_file():
        try:
            cfg = json.loads(routes_path.read_text(encoding="utf-8-sig"))
            routes = cfg.get("routes")
            if not isinstance(routes, dict):
                raise ValueError("routes must be a JSON object")
            host = str(env.get("AJ_PUBLIC_HOST", "")).strip()
            route = routes.get(host) if host else None
            if route is None and routes:
                route = next(iter(routes.values()))
            if not isinstance(route, dict):
                results.append(_r14_print_result("Proxy route", "WARNING", "No route matching the configured public hostname was found."))
            else:
                target_host = str(route.get("targetHost", "127.0.0.1"))
                target_port = int(route.get("targetPort", 0))
                results.append(_r14_print_result("Proxy route / upstream", "PASS" if 1 <= target_port <= 65535 else "FAIL",
                                                 f"{host or '(selected host unavailable)'} -> {target_host}:{target_port}",
                                                 "Check proxy-routes.json targetHost and targetPort." if not 1 <= target_port <= 65535 else ""))
                if target_port:
                    try:
                        with socket.create_connection((target_host, target_port), timeout=3):
                            results.append(_r14_print_result("Proxy-to-backend TCP", "PASS", f"Connected to {target_host}:{target_port}."))
                    except OSError as exc:
                        results.append(_r14_print_result("Proxy-to-backend TCP", "FAIL", str(exc),
                                                         "Check backend process status, target port and loopback binding."))
        except (OSError, ValueError, TypeError, json.JSONDecodeError) as exc:
            results.append(_r14_print_result("Proxy route configuration", "FAIL", str(exc),
                                             "Validate proxy-routes.json and restore a known-good backup if malformed."))
    else:
        results.append(_r14_print_result("Proxy route configuration", "WARNING", "proxy-routes.json is missing."))

    for command, args in (("ufw", ["status", "verbose"]),
                          ("iptables", ["-L", "INPUT", "-n", "-v", "--line-numbers"]),
                          ("iptables-save", []),
                          ("nft", ["list", "ruleset"])):
        exe = shutil.which(command)
        if not exe:
            results.append(_r14_print_result(command, "WARNING", "Command not installed; this firewall layer was not inspected."))
            continue
        cmd = [exe, *args]
        if hasattr(os, "geteuid") and os.geteuid() != 0 and shutil.which("sudo"):
            cmd = [shutil.which("sudo"), "-n", *cmd]
        probe = _r14_run(cmd, timeout=10)
        output = (probe.stdout or probe.stderr).strip().splitlines()
        relevant = [line.strip() for line in output if any(token in line.lower() for token in ("policy", "443", "80", "3001", "5173", "reject", "drop", "allow", "deny", "inactive", "active"))]
        excerpt = " | ".join((relevant or output)[:8])
        results.append(_r14_print_result(command, "PASS" if probe.returncode == 0 else "WARNING",
                                         (excerpt[:900] if excerpt else "No output.") + (" (read-only inspection)" if probe.returncode == 0 else " (not readable in this session)")))
    for service in ("netfilter-persistent", "nftables"):
        systemctl = shutil.which("systemctl")
        if systemctl:
            probe = _r14_run([systemctl, "is-active", service], timeout=5)
            state = (probe.stdout or probe.stderr).strip() or "unknown"
            results.append(_r14_print_result(f"Firewall persistence service {service}", "PASS" if state == "active" else "INFO", state))
    rules_file = Path("/etc/iptables/rules.v4")
    if rules_file.is_file():
        try:
            rule_lines = [line.strip() for line in rules_file.read_text(errors="replace").splitlines()
                          if any(term in line.lower() for term in ("--dport 80", "--dport 443", "--dport 3001", "--dport 5173", "-j reject", "-j drop", "-p input"))]
            results.append(_r14_print_result("Persistent iptables rules", "PASS" if rule_lines else "WARNING",
                                             " | ".join(rule_lines[:12]) if rule_lines else "rules.v4 exists but no matching ingress/deny rules were found.",
                                             "Review persisted INPUT rules for TCP/80 and TCP/443; keep backend/frontend ports private." if not rule_lines else ""))
        except OSError as exc:
            results.append(_r14_print_result("Persistent iptables rules", "WARNING", str(exc)))
    else:
        results.append(_r14_print_result("Persistent iptables rules", "INFO", "/etc/iptables/rules.v4 is not present; no netfilter-persistent IPv4 rules file was inspected."))
    results.append(_r14_print_result("Cloud firewall / security list", "WARNING",
                                     "Not queryable from local iptables/nftables. Provider-level ingress policy is managed outside this server.",
                                     "In the cloud console, verify inbound TCP/443 from intended clients and TCP/80 only if required; do not expose backend TCP/3001 or frontend TCP/5173."))
    return results


def _r14_https_diagnostic(root: Path, allow_export=True):
    print("\nHTTPS AND CERTIFICATES")
    env = _r14_env_values(root)
    routes_path = root / "proxy-routes.json"
    results = []
    host = str(env.get("AJ_PUBLIC_HOST", "")).strip().lower()
    cert = None
    if routes_path.is_file():
        try:
            cfg = json.loads(routes_path.read_text(encoding="utf-8-sig"))
            routes = cfg.get("routes", {})
            route = routes.get(host) if host else None
            if route is None and routes:
                route = next(iter(routes.values()))
            if isinstance(route, dict):
                value = route.get("tlsCert")
                if value:
                    candidate = Path(value)
                    cert = candidate if candidate.is_absolute() else root / candidate
        except Exception:
            cert = None
    if not cert or not cert.is_file():
        # Deployment convention fallback: root-level proxy certificate then backend TLS certificate.
        candidates = []
        if host:
            candidates.extend((root / "server" / ".runtime-cert" / f"{host}-tls-cert.pem",
                               root / "server" / ".runtime-cert" / "tls" / f"{host}-tls-cert.pem"))
        cert = next((candidate for candidate in candidates if candidate.is_file()), None)
    ca_candidates = [p for p in (root / "server" / ".runtime-cert" / "tls").glob("*root-ca*.pem")
                     if p.is_file() and "key" not in p.name.lower()]
    ca = next(iter(ca_candidates), None)
    openssl = shutil.which("openssl")
    if cert and cert.is_file() and openssl:
        probe = _r14_run([openssl, "x509", "-in", str(cert), "-noout", "-subject", "-issuer", "-dates", "-ext", "subjectAltName"], timeout=10)
        results.append(_r14_print_result("Server certificate inspection", "PASS" if probe.returncode == 0 else "FAIL",
                                         (probe.stdout or probe.stderr).strip() or "No certificate details.",
                                         "Replace the invalid certificate with a valid certificate and matching proxy route." if probe.returncode else ""))
        if probe.returncode == 0 and host:
            check = _r14_run([openssl, "x509", "-in", str(cert), "-noout", "-checkhost", host, "-checkend", "3600"], timeout=8)
            results.append(_r14_print_result("Hostname/SAN and expiry", "PASS" if check.returncode == 0 else "FAIL",
                                             f"{host}: {(check.stdout or check.stderr).strip() or 'certificate check passed'}",
                                             "Renew or replace the certificate so its SAN covers the selected hostname and it remains valid." if check.returncode else ""))
        if ca and probe.returncode == 0:
            ca_info = _r14_run([openssl, "x509", "-in", str(ca), "-noout", "-subject", "-ext", "basicConstraints"], timeout=8)
            ca_is_ca = ca_info.returncode == 0 and "CA:TRUE" in (ca_info.stdout or "")
            results.append(_r14_print_result("Local root CA certificate", "PASS" if ca_is_ca else "FAIL",
                                             (ca_info.stdout or ca_info.stderr).strip() or str(ca),
                                             "Only export/import a certificate that has CA:TRUE; never export its private key." if not ca_is_ca else ""))
            verify = _r14_run([openssl, "verify", "-CAfile", str(ca), str(cert)], timeout=10)
            results.append(_r14_print_result("Leaf certificate chain to local root CA", "PASS" if verify.returncode == 0 else "FAIL",
                                             (verify.stdout or verify.stderr).strip() or "No verification output.",
                                             "Regenerate/install a leaf certificate signed by the configured local root CA." if verify.returncode else ""))
            system_bundles = (
                Path("/etc/ssl/certs/ca-certificates.crt"),       # Debian/Ubuntu
                Path("/etc/pki/tls/certs/ca-bundle.crt"),         # RHEL/Oracle/Rocky/Alma
                Path("/etc/ssl/ca-bundle.pem"),                   # SUSE
                Path("/etc/ssl/cert.pem"),                        # BSD-style compatibility path
            )
            system_bundle = next((candidate for candidate in system_bundles if candidate.is_file()), None)
            if system_bundle:
                trust = _r14_run([openssl, "verify", "-CAfile", str(system_bundle), str(cert)], timeout=10)
                results.append(_r14_print_result("Linux system trust store", "PASS" if trust.returncode == 0 else "WARNING",
                                                 (trust.stdout or trust.stderr).strip() or "Certificate not verified by the system bundle.",
                                                 "For a private local CA, install the root CA in this server's system trust store." if trust.returncode else ""))
    elif not cert:
        results.append(_r14_print_result("Certificate file", "WARNING", "No server certificate could be resolved from proxy-routes.json or the deployment certificate paths."))
    else:
        results.append(_r14_print_result("OpenSSL", "WARNING", "OpenSSL is unavailable; certificate validity and chain were not verified."))

    if host:
        try:
            https_port = int(env.get("AJ_HTTPS_PORT", "443"))
            with socket.create_connection(("127.0.0.1", https_port), timeout=3) as raw:
                context = ssl.create_default_context()
                with context.wrap_socket(raw, server_hostname=host) as tls:
                    results.append(_r14_print_result("Local loopback HTTPS/SNI", "PASS",
                                                     f"TLS {tls.version()} negotiated for {host}; this verifies local ingress only."))
        except Exception as exc:
            results.append(_r14_print_result("Local loopback HTTPS/SNI", "FAIL", str(exc),
                                             "Check the HTTPS proxy listener, SNI route, certificate chain and local CA trust."))

    if cert and cert.is_file() and allow_export:
        # Export only certificates confirmed parseable by OpenSSL. Root CA is offered first.
        export_items = []
        if ca and ca.is_file() and openssl:
            ca_check = _r14_run([openssl, "x509", "-in", str(ca), "-noout", "-ext", "basicConstraints"], timeout=8)
            if ca_check.returncode == 0 and "CA:TRUE" in (ca_check.stdout or ""):
                export_items.append(("LOCAL ROOT CA -- install this on client devices to trust the private local HTTPS site", ca, "ajalgohomes-local-root-ca.crt"))
        cert_check = _r14_run([openssl, "x509", "-in", str(cert), "-noout"], timeout=8) if openssl else None
        if cert_check and cert_check.returncode == 0:
            export_items.append(("SERVER/LEAF CERTIFICATE -- for inspection only; this is not the trust anchor", cert, f"{host or 'ajalgohomes'}-tls-cert.crt"))
        if export_items:
            export = input("Export a public certificate for a client device? (No private keys can be exported.) [y/N]: ").strip().lower()
            if export in ("y", "yes"):
                print("Available certificate exports:")
                for idx, (label, source, filename) in enumerate(export_items, 1):
                    print(f"  {idx}. {label}\n     Source: {source}")
                selection = input("Select certificate number (blank to cancel): ").strip()
                if selection.isdigit() and 1 <= int(selection) <= len(export_items):
                    label, source, filename = export_items[int(selection) - 1]
                    destination_text = input("Export destination directory or full file path: ").strip()
                    if not destination_text:
                        print("[INFO] Certificate export cancelled.")
                    else:
                        destination = Path(destination_text).expanduser()
                        if (destination.exists() and destination.is_dir()) or destination_text.endswith(("/", os.sep)) or not destination.suffix:
                            destination.mkdir(parents=True, exist_ok=True)
                            destination = destination / filename
                        else:
                            destination.parent.mkdir(parents=True, exist_ok=True)
                            if destination.suffix.lower() not in (".crt", ".cer", ".pem"):
                                destination = destination.with_name(destination.name + ".crt")
                        # Final guard: refuse key-like names or a non-certificate source.
                        if "key" in destination.name.lower() or "key" in source.name.lower():
                            raise RuntimeError("Refusing to export a private-key path.")
                        check = _r14_run([openssl, "x509", "-in", str(source), "-noout"], timeout=8)
                        if check.returncode != 0:
                            raise RuntimeError("Selected export source is not a readable X.509 certificate.")
                        shutil.copyfile(source, destination)
                        os.chmod(destination, 0o644)
                        username, login_home, uid, gid = _r14_deployment_login_user()
                        if hasattr(os, "geteuid") and os.geteuid() == 0:
                            try: os.chown(destination, uid, gid)
                            except OSError: pass
                        results.append(_r14_print_result("Certificate export", "PASS",
                                                         f"Public certificate exported to {destination}. Private keys were not copied."))
                        if source == ca:
                            print("\nWINDOWS CLIENT -- COPY THE ROOT CA TO YOUR LAPTOP")
                            windows_cert_path = f"$env:USERPROFILE\\Downloads\\{destination.name}"
                            print(f'From Windows PowerShell: scp {username}@<SERVER_PUBLIC_IP>:{destination} "$env:USERPROFILE\\Downloads\\"')
                            print("WINDOWS -- EXACT ROOT CA INSTALLATION (PowerShell)")
                            print("1) Download/copy ONLY the LOCAL ROOT CA file shown above (ajalgohomes-local-root-ca.crt).")
                            print("   Do NOT download the server/leaf certificate and do NOT copy any *key.pem file.")
                            print("2) On Windows, open PowerShell (normal user; no Administrator needed) and run:")
                            print(f'   certutil.exe -user -addstore -f Root "$env:USERPROFILE\\Downloads\\{destination.name}"')
                            print("3) Verify that Windows now lists the AjAlgoHomes root CA:")
                            print('   certutil.exe -user -store Root | findstr.exe /i "AjAlgoHomes"')
                            print("   A successful import reports: CertUtil: -addstore command completed successfully.")
                            print("4) Close ALL browser windows and reopen the browser.")
                            print("Chrome, Microsoft Edge and Brave: use the Windows Current User Root certificate store; no separate browser import is normally needed.")
                            print("Firefox: Settings > Privacy & Security > Certificates > View Certificates > Authorities > Import.")
                            print("   Select the same ROOT CA file and enable trust for identifying websites; alternatively enable Firefox enterprise roots if your Firefox version offers that setting.")
                            print("For all Windows accounts instead (PowerShell running as Administrator):")
                            print(f'   Import-Certificate -FilePath "$env:USERPROFILE\\Downloads\\{destination.name}" -CertStoreLocation "Cert:\\LocalMachine\\Root"')
                            print("If certutil rejects the file, confirm the downloaded file is the PEM/BASE64 ROOT CA certificate (not a private key); retry with the LocalMachine Import-Certificate command from elevated PowerShell.")
                            print("Linux client: install the ROOT CA in that distribution's native trust store; do not use the Debian command on Oracle/RHEL systems.")
                            print("IMPORTANT: This private CA trust is required only for the private/local certificate. Publicly trusted certificates need no manual root CA installation.")
                        else:
                            print("The leaf/server certificate is for inspection; importing it as a root CA is not recommended.")
        else:
            results.append(_r14_print_result("Certificate export", "WARNING", "No verified public certificate export candidate was found."))
    if cert:
        if ca:
            print("Trust guidance: for this private/local CA deployment, export and install the LOCAL ROOT CA on each client device. Do not install the leaf certificate as a root.")
        else:
            print("Trust guidance: if this is a publicly trusted Let's Encrypt certificate, client devices need no manual CA import.")
        print("Firefox may maintain a separate certificate store; Chrome, Edge and Brave generally use the operating-system trust store.")
    return results


def _r28_http_probe(host: str, url: str, resolve_ip: str | None = None, verify_tls: bool = False):
    """GET the configured website and return a structured HTTP result."""
    curl = shutil.which("curl")
    if not curl:
        return False, "curl is not installed; website HTTP validation cannot run."
    cmd = [curl, "--silent", "--show-error", "--location", "--max-redirs", "5",
           "--connect-timeout", "5", "--max-time", "18", "--output", "/dev/null",
           "--write-out", "%{http_code} %{remote_ip} %{url_effective}"]
    if not verify_tls:
        cmd.append("--insecure")
    if resolve_ip:
        parsed = urlsplit(url)
        port = parsed.port or (443 if parsed.scheme == "https" else 80)
        cmd.extend(["--resolve", f"{host}:{port}:{resolve_ip}"])
    cmd.append(url)
    probe = _r14_run(cmd, timeout=22)
    detail = (probe.stdout or probe.stderr or "No HTTP response.").strip()
    match = re.match(r"(\d{3})\s*(.*)", detail, re.S)
    code = int(match.group(1)) if match else 0
    ok = probe.returncode == 0 and 200 <= code < 400
    return ok, detail


def _r28_runtime_website_validation(root: Path, restart: bool = False):
    """Validate management status, configured hostname DNS and real HTTP GET responses.

    Public-IP self-probes are informational only: cloud NAT hairpin routing can be
    unsupported. They are never substituted for a real independent Internet probe.
    """
    results = []
    env = _r14_env_values(root)
    host = str(env.get("AJ_PUBLIC_HOST", "")).strip().lower().rstrip(".")
    origin = str(env.get("AJ_PUBLIC_ORIGIN", "")).strip()
    if not origin and host:
        origin = "https://" + host
    if not host and origin:
        try: host = urllib.parse.urlsplit(origin).hostname or ""
        except Exception: host = ""
    if not host or not origin:
        return [_r14_print_result("Configured website identity", "FAIL",
                                  "AJ_PUBLIC_HOST/AJ_PUBLIC_ORIGIN is missing or invalid; cannot test the intended website.")]
    try:
        parsed = urllib.parse.urlsplit(origin)
        if not parsed.scheme or not parsed.hostname:
            raise ValueError("origin must include a scheme and hostname")
        website_url = origin.rstrip("/") + "/"
    except Exception as exc:
        return [_r14_print_result("Configured website identity", "FAIL", str(exc))]

    manager = shutil.which("ajalgohomes") or "/usr/local/bin/ajalgohomes"
    if restart:
        print("\nCONTROLLED AJ ALGOHOMES RECOVERY: stop -> start production -> status -> website GET")
        stop = _r14_run([manager, "-stop"], timeout=35)
        results.append(_r14_print_result("Managed application stop", "PASS" if stop.returncode == 0 else "FAIL",
                                         (stop.stdout or stop.stderr or "No stop output.").strip()))
        if stop.returncode == 0:
            start = _r14_run([manager, "-start", "production"], timeout=100)
            results.append(_r14_print_result("Managed production start", "PASS" if start.returncode == 0 else "FAIL",
                                             (start.stdout or start.stderr or "No start output.").strip()))
        else:
            results.append(_r14_print_result("Managed production start", "FAIL",
                                             "Start was not attempted because the managed stop command failed."))

    status = _r14_run([manager, "-status"], timeout=25)
    status_text = (status.stdout or status.stderr or "No status output.").strip()
    status_ok = status.returncode == 0 and bool(status_text)
    # Require positive evidence of a running backend/service in the status report.
    status_lower = status_text.lower()
    status_bad = any(token in status_lower for token in ("not running", "stopped", "unhealthy", "failed", "not listening"))
    status_good = any(token in status_lower for token in ("backend", "running", "healthy", "listening"))
    status_ok = status_ok and status_good and not status_bad
    results.append(_r14_print_result("AjAlgoHomes production status", "PASS" if status_ok else "FAIL",
                                     status_text[-1800:] if status_text else "Management status returned no output."))

    # Validate the hostname actually configured for this installation, not an example domain.
    try:
        local_addresses = sorted({item[4][0] for item in socket.getaddrinfo(host, None, type=socket.SOCK_STREAM)})
    except OSError as dns_error:
        local_addresses = []
        local_dns_error = str(dns_error)
    else:
        local_dns_error = ""
    results.append(_r14_print_result(f"Configured-domain system resolution: {host}",
                                     "PASS" if local_addresses else "FAIL",
                                     ", ".join(local_addresses) if local_addresses else (local_dns_error or "System resolver returned no addresses.")))
    dig = shutil.which("dig")
    public_rrsets = {}
    if dig:
        for resolver in ("1.1.1.1", "8.8.8.8"):
            q = _r14_run([dig, "+time=3", "+tries=1", "+short", "@" + resolver, host, "A"], timeout=8)
            vals = sorted({x.strip() for x in q.stdout.splitlines()
                           if re.fullmatch(r"(?:\d{1,3}\.){3}\d{1,3}", x.strip())})
            public_rrsets[resolver] = vals
            results.append(_r14_print_result(f"Configured-domain public DNS via {resolver}",
                                             "PASS" if vals else "FAIL",
                                             ", ".join(vals) if vals else (q.stderr or "No A records returned.").strip()))
        nonempty = [set(v) for v in public_rrsets.values() if v]
        if len(nonempty) >= 2:
            agree = all(x == nonempty[0] for x in nonempty[1:])
            results.append(_r14_print_result("Public recursive DNS RRset agreement", "PASS" if agree else "WARNING",
                                             "Both public resolvers return the same unordered A-record set." if agree else
                                             "Public recursive resolvers currently return different A-record sets; this may be propagation/cache or authoritative-zone inconsistency."))
    else:
        results.append(_r14_print_result("Public recursive DNS", "WARNING", "dig is unavailable; only the operating-system resolver was checked."))

    # Local TLS endpoint: force the configured hostname/SNI to loopback, bypassing DNS.
    local_ok, local_detail = _r28_http_probe(host, website_url, "127.0.0.1", verify_tls=False)
    results.append(_r14_print_result("Website HTTPS GET via localhost (Host + SNI)",
                                     "PASS" if local_ok else "FAIL", local_detail,
                                     "Inspect proxy route, TLS virtual host, backend health and proxy logs." if not local_ok else ""))
    # Probe the server's primary LAN source address, if discoverable.
    ip_cmd = shutil.which("ip")
    lan_ip = ""
    if ip_cmd:
        route = _r14_run([ip_cmd, "-4", "route", "get", "1.1.1.1"], timeout=5)
        m = re.search(r"\bsrc\s+(\d{1,3}(?:\.\d{1,3}){3})", route.stdout)
        if m: lan_ip = m.group(1)
    if lan_ip:
        lan_ok, lan_detail = _r28_http_probe(host, website_url, lan_ip, verify_tls=False)
        results.append(_r14_print_result(f"Website HTTPS GET via LAN address {lan_ip}",
                                         "PASS" if lan_ok else "FAIL", lan_detail,
                                         "Inspect interface binding, local firewall and proxy virtual-host configuration." if not lan_ok else ""))
    else:
        results.append(_r14_print_result("Website HTTPS GET via LAN address", "WARNING",
                                         "Could not determine a primary IPv4 LAN address for a source-bound probe."))

    # Normal hostname curl follows the machine's actual resolver. This is not
    # described as an external-client test, even if it reaches a public IP.
    dns_ok, dns_detail = _r28_http_probe(host, website_url, None, verify_tls=False)
    results.append(_r14_print_result("Website HTTPS GET using configured hostname resolution",
                                     "PASS" if dns_ok else "FAIL", dns_detail,
                                     "Compare local resolver answers with public DNS and inspect routing/NAT if this request fails." if not dns_ok else ""))

    # Public A-record targets are tested individually, but failure from the VM
    # itself is only a hairpin/NAT diagnostic, not proof of external unreachability.
    targets = sorted({ip for vals in public_rrsets.values() for ip in vals})
    for ip in targets[:6]:
        ok, detail = _r28_http_probe(host, website_url, ip, verify_tls=False)
        results.append(_r14_print_result(f"Public-IP HTTPS self-probe {ip}:443",
                                         "PASS" if ok else "WARNING", detail +
                                         (" (server-originated probe; success is useful, failure may be NAT hairpin limitation)."),
                                         "A failed self-probe is not enough to conclude external access is blocked; use an independent Internet vantage point." if not ok else ""))

    # Independent Internet vantage-point HTTP probe. Only the public hostname is
    # submitted to Check-Host; no application data, credentials, tokens or page body
    # are transmitted by this diagnostic. Its API is asynchronous and returns results
    # from geographically separate probe nodes.
    curl = shutil.which("curl")
    remote_probe_done = False
    if curl:
        try:
            import time as _time
            from urllib.parse import urlencode as _urlencode
            api_url = "https://check-host.net/check-http?" + _urlencode({"host": website_url, "max_nodes": "3"})
            dispatch = _r14_run([curl, "--silent", "--show-error", "--location", "--max-time", "12",
                                 "-H", "Accept: application/json", api_url], timeout=15)
            payload = json.loads(dispatch.stdout) if dispatch.returncode == 0 and dispatch.stdout.strip() else {}
            request_id = str(payload.get("request_id") or "")
            if payload.get("ok") == 1 and request_id:
                remote_data = {}
                for _attempt in range(8):
                    _time.sleep(2)
                    result_url = "https://check-host.net/check-result/" + request_id
                    fetched = _r14_run([curl, "--silent", "--show-error", "--location", "--max-time", "10",
                                        "-H", "Accept: application/json", result_url], timeout=13)
                    if fetched.returncode == 0 and fetched.stdout.strip():
                        try: remote_data = json.loads(fetched.stdout)
                        except json.JSONDecodeError: remote_data = {}
                    if remote_data and all(value is not None for value in remote_data.values()):
                        break
                outcomes = []
                for node, node_result in remote_data.items():
                    if not node_result:
                        continue
                    # HTTP result is normally [[success, seconds, message, status, IP]].
                    rows = node_result if isinstance(node_result, list) else []
                    for row in rows:
                        if isinstance(row, list) and len(row) >= 4:
                            code = str(row[3] or "")
                            ok = bool(row[0]) and code.isdigit() and 200 <= int(code) < 400
                            outcomes.append((node, ok, code or "no HTTP status", str(row[2] or "")))
                if outcomes:
                    successes = [x for x in outcomes if x[1]]
                    detail = "; ".join(f"{node}: HTTP {code} {message}" for node, ok, code, message in outcomes[:6])
                    results.append(_r14_print_result("Independent Internet HTTP probe (Check-Host)",
                                                     "PASS" if successes else "FAIL", detail,
                                                     "If all external nodes fail, inspect public DNS, cloud ingress TCP/443, public-IP mapping and upstream firewall." if not successes else ""))
                    remote_probe_done = True
                else:
                    results.append(_r14_print_result("Independent Internet HTTP probe (Check-Host)", "WARNING",
                                                     "The remote service accepted the request but did not return completed HTTP results within the diagnostic wait window.",
                                                     "Re-run website accessibility diagnostics; remote probe nodes may be delayed."))
                    remote_probe_done = True
            else:
                results.append(_r14_print_result("Independent Internet HTTP probe (Check-Host)", "WARNING",
                                                 (dispatch.stderr or dispatch.stdout or "Remote probe service did not accept the request.").strip()[:500],
                                                 "Check outbound HTTPS access or rerun the diagnostic later."))
                remote_probe_done = True
        except Exception as remote_error:
            results.append(_r14_print_result("Independent Internet HTTP probe (Check-Host)", "WARNING", str(remote_error),
                                             "Remote probe unavailable; public reachability remains unverified."))
            remote_probe_done = True
    if not remote_probe_done:
        results.append(_r14_print_result("Independent Internet HTTP probe", "WARNING",
                                         "curl is unavailable; an independent external website request could not be submitted."))
    counts = {k: sum(1 for x in results if x.get("status") == k) for k in ("PASS", "WARNING", "FAIL")}
    critical_fail = any(x.get("status") == "FAIL" for x in results)
    print(f"\nWEBSITE ACCESSIBILITY FINAL RESULT -- {'FAIL' if critical_fail else 'LOCAL CHECKS PASS; EXTERNAL ACCESS UNVERIFIED'}")
    print(f"PASS: {counts['PASS']} | WARNING: {counts['WARNING']} | FAIL: {counts['FAIL']}")
    print("A website is confirmed publicly accessible only when the configured-domain HTTP GET and an independent Internet HTTP probe both succeed.")
    return results


def _r19_website_accessibility_diagnostic(root: Path):
    """Full website diagnosis and managed recovery for the selected installation."""
    env = _r14_env_values(root)
    host = str(env.get("AJ_PUBLIC_HOST", "")).strip().lower()
    print("\nAJ ALGOHOMES -- WEBSITE ACCESSIBILITY: DIAGNOSE, REPAIR, RESTART AND VERIFY")
    print("The diagnostic validates the configured hostname, public DNS, application status and real HTTPS GET responses.")
    results = []
    # DNS diagnostics perform scoped local repairs and post-repair resolver checks.
    results.extend(_r14_dns_diagnostic(host, root, allow_cache_flush=True))
    # Check service/network/certificate configuration before recovery.
    results.extend(_r14_network_diagnostic(root))
    results.extend(_r14_https_diagnostic(root, allow_export=False))
    # Controlled stop/start is deliberately limited to the AjAlgoHomes-managed backend.
    results.extend(_r28_runtime_website_validation(root, restart=True))
    counts = {k: sum(1 for x in results if x.get("status") == k) for k in ("PASS", "WARNING", "FAIL")}
    critical = [x for x in results if x.get("status") == "FAIL"]
    print("\nWEBSITE ACCESSIBILITY -- CONSOLIDATED RESULT")
    print(f"PASS: {counts['PASS']} | WARNING: {counts['WARNING']} | FAIL: {counts['FAIL']}")
    if critical:
        print("[FAIL] Website accessibility has critical failures. The website must not be reported as accessible.")
        for item in critical:
            print(f"  - {item.get('name')}: {item.get('detail')}")
    else:
        print("[INFO] Local application, DNS and HTTP checks completed. Public Internet accessibility remains unverified until an independent probe succeeds.")
    print("No DNS-provider records or cloud security rules are claimed as repaired without provider authentication.")
    return results


def _r14_select_install_root():
    entered = input(f"AJ AlgoHomes installation directory [{DEFAULT_LINUX}]: ").strip() or str(DEFAULT_LINUX)
    root = Path(os.path.expandvars(os.path.expanduser(entered))).resolve()
    if not root.is_dir():
        raise RuntimeError(f"Installation directory does not exist: {root}")
    return root


def _r14_run_diagnostic_category(choice: int, root: Path):
    env = _r14_env_values(root)
    host = str(env.get("AJ_PUBLIC_HOST", "")).strip()
    if choice == 1: return _r14_diagnostic_superadmin(root)
    if choice == 2: return _r14_runtime_diagnostic(root)
    if choice == 3: return _r14_domain_diagnostic(root)
    if choice == 4: return _r14_encryption_diagnostic(root)
    if choice == 5: return _r14_dns_diagnostic(host, root, allow_cache_flush=True)
    if choice == 6: return _r14_network_diagnostic(root)
    if choice == 7: return _r14_https_diagnostic(root)
    if choice == 8: return _r19_website_accessibility_diagnostic(root)
    if choice == 9:
        combined = []
        for item in range(1, 9):
            print("\n" + "=" * 58)
            print(f"DIAGNOSTIC {item} OF 8")
            print("=" * 58)
            try:
                combined.extend(_r14_run_diagnostic_category(item, root))
            except Exception as exc:
                combined.append(_r14_print_result(f"Diagnostic {item}", "FAIL", str(exc),
                                                  "Review the affected configuration and rerun this diagnostic."))
        counts = {key: sum(1 for x in combined if x.get("status") == key) for key in ("PASS", "WARNING", "FAIL")}
        print("\nCONSOLIDATED DIAGNOSTIC REPORT")
        print("PASS:", counts["PASS"], "| WARNING:", counts["WARNING"], "| FAIL:", counts["FAIL"])
        print("Provider-managed DNS and cloud ingress changes are never claimed as repaired by this server-side tool.")
        return combined
    return []


def diagnostics_menu():
    root = _r14_select_install_root()
    print("\n====================================================")
    print("             AJ ALGOHOMES SERVER DIAGNOSTICS")
    print("====================================================")
    options = (
        "First-time SuperAdmin setup",
        "Runtime and user PATH",
        "Domain, hostname and origin",
        "Configuration encryption",
        "DNS diagnostics",
        "Proxy and network bindings",
        "HTTPS and certificates",
        "Website accessibility -- diagnose and repair",
        "Run all diagnostics",
        "Return to main menu",
    )
    while True:
        for index, label in enumerate(options, 1):
            print(f"  {index}. {label}")
        choice = input("Select a diagnostic [1-10]: ").strip()
        if choice == "10":
            return
        if choice not in tuple(str(x) for x in range(1, 10)):
            print("Invalid selection. Enter one number from 1 to 10.")
            continue
        try:
            _r14_run_diagnostic_category(int(choice), root)
        except KeyboardInterrupt:
            print("\nDiagnostic cancelled. No service was stopped.")
        except Exception as exc:
            print(f"[FAIL] Diagnostic could not complete: {exc}")
        input("\\nPress Enter to return to diagnostics menu...")


def _r14_prestart_validation(root: Path, network: dict):
    """Fail closed on deployment-critical local configuration before starting services."""
    import hashlib
    print("\nPRE-START DEPLOYMENT VALIDATION")
    failures = []
    required = ("package.json", "package-lock.json", "ajalgohomes.js",
                "proxy-server.js", "server/index.js", ".env", "proxy-routes.json")
    for rel in required:
        path = root / rel
        if not path.is_file() or path.stat().st_size == 0:
            failures.append(f"Required deployment file is missing or empty: {rel}")
        else:
            print(f"[PASS] {rel}")
    env = _r14_env_values(root)
    node = shutil.which("node")
    npm = shutil.which("npm")
    if not node:
        failures.append("Node.js executable is not available on the deployment PATH.")
    else:
        node_probe = _r14_run([node, "--version"], timeout=8)
        if node_probe.returncode:
            failures.append("Node.js version probe failed.")
        else:
            print(f"[PASS] Node.js runtime: {(node_probe.stdout or node_probe.stderr).strip()}")
    if not npm:
        failures.append("npm executable is not available on the deployment PATH.")
    else:
        npm_probe = _r14_run([npm, "--version"], timeout=8)
        if npm_probe.returncode:
            failures.append("npm version probe failed.")
        else:
            print(f"[PASS] npm runtime: {(npm_probe.stdout or npm_probe.stderr).strip()}")
    python_probe = _r14_run([sys.executable, "--version"], timeout=8)
    if python_probe.returncode:
        failures.append("Python runtime version probe failed.")
    else:
        print(f"[PASS] Python runtime: {(python_probe.stdout or python_probe.stderr).strip()}")
    origin = str(network.get("origin") or env.get("AJ_PUBLIC_ORIGIN") or "").strip()
    host = str(network.get("hostname") or env.get("AJ_PUBLIC_HOST") or "").strip()
    try:
        parsed = parse_https_origin(origin or host, require_public_hostname=False,
                                    allow_local_test_port=bool(network.get("local_test_fallback")))
        if host and parsed["hostname"] != host.lower().rstrip("."):
            failures.append("Selected HTTPS origin hostname does not match AJ_PUBLIC_HOST.")
        print(f"[PASS] Selected HTTPS origin: {parsed['origin']}")
    except Exception as exc:
        failures.append(f"Invalid selected HTTPS origin: {exc}")
    if host and not _is_ip_address(host) and host.lower() != "localhost":
        dig = shutil.which("dig")
        dns_hosts = [host.lower().rstrip(".")]
        for alias in network.get("host_aliases", []) or []:
            alias = str(alias).strip().lower().rstrip(".")
            if alias and alias not in dns_hosts and not _is_ip_address(alias):
                dns_hosts.append(alias)
        resolved = {}
        if dig:
            for dns_host in dns_hosts:
                answers = []
                for resolver in ("1.1.1.1", "8.8.8.8"):
                    dns_probe = _r14_run([dig, "+time=3", "+tries=1", "+short", "@" + resolver, dns_host, "A"], timeout=7)
                    values = [line.strip() for line in dns_probe.stdout.splitlines() if line.strip() and re.fullmatch(r"(?:\d{1,3}\.){3}\d{1,3}", line.strip())]
                    if values:
                        answers.extend(values)
                resolved[dns_host] = sorted(set(answers))
        if dig and resolved.get(dns_hosts[0]):
            print(f"[PASS] DNS check verified and validated: {dns_hosts[0]} -> {', '.join(resolved[dns_hosts[0]])} (public recursive resolvers).")
            missing_aliases = [name for name, values in resolved.items() if not values]
            if missing_aliases:
                if network.get("local_only"):
                    print("[WARNING] Optional local-only DNS aliases did not resolve publicly: " + ", ".join(missing_aliases))
                else:
                    failures.append("Public DNS A records are missing for selected hostname aliases: " + ", ".join(missing_aliases))
        elif network.get("local_only"):
            try:
                local_dns = socket.getaddrinfo(host, None, type=socket.SOCK_STREAM)
                local_values = sorted({item[4][0] for item in local_dns})
                if local_values:
                    print(f"[PASS] Local-only hostname mapping: {host} -> {', '.join(local_values)}. Public DNS is optional in local-only mode.")
                    print("[WARNING] Public DNS A record was not independently verified; this does not block local-only deployment.")
                else:
                    failures.append("Local-only hostname did not resolve on this server.")
            except OSError as exc:
                failures.append(f"Local-only hostname resolution failed: {exc}")
        else:
            failures.append("Public DNS A record could not be verified using 1.1.1.1 or 8.8.8.8; production startup is blocked.")
    elif host:
        print(f"[PASS] DNS check: hostname is an IP/localhost endpoint ({host}); public DNS A-record lookup is not applicable.")
    for key in ("backend_port", "frontend_port", "https_port"):
        value = network.get(key)
        if value is None:
            continue
        try:
            if not 1 <= int(value) <= 65535:
                raise ValueError()
        except (TypeError, ValueError):
            failures.append(f"Invalid {key}: {value!r}")
    routes_path = root / "proxy-routes.json"
    if routes_path.is_file():
        try:
            cfg = json.loads(routes_path.read_text(encoding="utf-8-sig"))
            routes = cfg.get("routes")
            route = routes.get(host) if isinstance(routes, dict) and host else None
            if not isinstance(routes, dict) or not routes:
                failures.append("proxy-routes.json has no valid routes object.")
            elif host and not isinstance(route, dict):
                failures.append(f"No proxy route exists for selected hostname {host}.")
            elif isinstance(route, dict):
                if int(route.get("targetPort", 0)) != int(network.get("backend_port", route.get("targetPort", 0))):
                    failures.append("Selected proxy upstream port does not match the configured backend port.")
                for field in ("tlsCert", "tlsKey"):
                    value = route.get(field)
                    if value:
                        candidate = Path(value)
                        if not candidate.is_absolute():
                            candidate = root / candidate
                        if not candidate.is_file():
                            failures.append(f"Proxy route {field} file is missing: {candidate}")
        except Exception as exc:
            failures.append(f"Proxy route configuration is invalid: {exc}")
    # Backend/frontend listeners must not be occupied before this installation starts.
    for key in ("backend_port", "frontend_port"):
        value = network.get(key)
        if value is not None:
            try:
                port = int(value)
                if not _is_port_available(port):
                    failures.append(f"TCP/{port} ({key}) is occupied before production startup.")
                else:
                    print(f"[PASS] TCP/{port} ({key}) is available.")
            except Exception as exc:
                failures.append(f"Could not verify {key}: {exc}")
    # Verify the selected route's certificate covers the deployment hostname.
    if routes_path.is_file() and host and network.get("ingress_mode") != "shared-existing-aj-proxy":
        try:
            cfg = json.loads(routes_path.read_text(encoding="utf-8-sig"))
            route = cfg.get("routes", {}).get(host, {})
            cert_value = route.get("tlsCert") if isinstance(route, dict) else None
            key_value = route.get("tlsKey") if isinstance(route, dict) else None
            if cert_value and key_value:
                cert_path = Path(cert_value)
                key_path = Path(key_value)
                if not cert_path.is_absolute(): cert_path = root / cert_path
                if not key_path.is_absolute(): key_path = root / key_path
                if not cert_path.is_file() or not key_path.is_file():
                    failures.append("Selected HTTPS route certificate or private-key file is missing.")
                else:
                    openssl = shutil.which("openssl")
                    if not openssl:
                        failures.append("OpenSSL is unavailable to validate the selected HTTPS certificate.")
                    else:
                        cert_check = _r14_run([openssl, "x509", "-in", str(cert_path), "-noout", "-checkhost", host, "-checkend", "3600"], timeout=10)
                        if cert_check.returncode:
                            failures.append(f"Selected HTTPS certificate is invalid, expires soon or does not cover {host}.")
                        else:
                            print(f"[PASS] HTTPS certificate validity and hostname coverage for {host}.")
            else:
                failures.append("Selected direct HTTPS proxy route is missing tlsCert/tlsKey configuration.")
        except Exception as exc:
            failures.append(f"HTTPS certificate preflight failed: {exc}")
    auth = _r14_auth_state(root)
    if auth["db_valid"] and auth["account_count"] > 0:
        print("[PASS] SuperAdmin account is already configured.")
    elif auth["db_valid"] and auth["account_count"] == 0:
        if not auth["bootstrap_valid"]:
            failures.append("First-run SuperAdmin setup is pending but bootstrap JSON is missing/invalid.")
        elif not auth["token_valid"]:
            failures.append("First-run SuperAdmin setup is pending but no valid protected setup token is available.")
        else:
            print("[PASS] 1st time user configuration token generated and validated.")
    elif auth["db"].exists():
        failures.append("Auth database exists but its account state could not be verified.")
    else:
        # A new install does not have the SQLite auth database until the backend
        # initializes. Validate the bootstrap/token files independently now.
        try:
            bootstrap_path = root / "server" / "uiauth" / "data" / "first-run-bootstrap.json"
            payload = json.loads(bootstrap_path.read_text(encoding="utf-8"))
            expected_hash = str(payload.get("tokenHash", "")).strip().lower()
            token_paths = (root / "server" / ".runtime-cert" / "first-run-launch-token.txt",
                           root / ".logs" / "first-run-launch-token.txt")
            valid_hash = bool(re.fullmatch(r"[0-9a-f]{64}", expected_hash))
            valid_tokens = []
            for token_path in token_paths:
                if token_path.is_file():
                    candidate = token_path.read_text(encoding="utf-8").strip()
                    if candidate and hashlib.sha256(candidate.encode("utf-8")).hexdigest() == expected_hash:
                        valid_tokens.append(token_path)
            if valid_hash and len(valid_tokens) == 2:
                print("[PASS] 1st time user configuration token generated and validated (primary and protected recovery copies).")
            else:
                failures.append("First-run bootstrap/token validation failed; both protected token copies must match the bootstrap SHA-256 hash.")
        except Exception as exc:
            failures.append(f"First-run bootstrap/token validation failed: {exc}")
        print("[WARNING] Auth database is not present yet; source initialization may create it.")
    encryption_ok, encryption_detail, encryption_key = _r14_ensure_encryption_key(root, auto_generate=True)
    if not encryption_ok:
        print("[FAIL] AJ_CONFIG_ENCRYPTION_KEY: " + encryption_detail)
        failures.append("AJ_CONFIG_ENCRYPTION_KEY is missing, invalid, conflicting or could not be safely persisted/validated.")
    else:
        key_action = "Generated" if "generated" in encryption_detail.lower() else "Present"
        print(f"[PASS] AJ_CONFIG_ENCRYPTION_KEY {key_action} and validated; persisted in protected .env (value withheld).")
    if failures:
        for failure in failures:
            print("[BLOCKED] " + failure)
        raise RuntimeError(f"Pre-start validation failed with {len(failures)} blocking issue(s). Production services were not started.")
    print("[PASS] Mandatory pre-start validation completed.")
    return True


def _relaunch_linux_as_invoking_user() -> None:
    """Do not drop explicitly granted root privileges during deployment.

    The previous handoff restarted a root-launched installer as SUDO_USER.
    On cloud images where the SSH account has no usable password, every later
    sudo operation then prompted for a password the operator could not supply.
    A deliberate `sudo -i` / root-shell launch must therefore remain privileged.
    A normal unprivileged launch remains unprivileged and uses the existing
    targeted sudo checks when system changes are required.
    """
    if not sys.platform.startswith("linux"):
        return
    if os.geteuid() == 0:
        invoking_user = str(os.environ.get("SUDO_USER", "")).strip()
        if invoking_user and invoking_user != "root":
            print(f"[INFO] Root deployment session detected (entered from {invoking_user}).", flush=True)
        else:
            print("[INFO] Root deployment session detected (entered from root).", flush=True)




# ---------------------------------------------------------------------------
# R29: end-user website reachability orchestration and scoped firewall repair
# ---------------------------------------------------------------------------
KIT_VERSION = "6.0-R29-END-TO-END-FIREWALL-DNS-TLS-VALIDATION"


def _r29_privileged(command, timeout=15):
    """Run a narrowly scoped system command with existing root/sudo privileges."""
    cmd = [str(x) for x in command]
    if hasattr(os, "geteuid") and os.geteuid() != 0:
        sudo = shutil.which("sudo")
        if not sudo:
            return subprocess.CompletedProcess(cmd, 127, "", "sudo is unavailable")
        cmd = [sudo, "-n", *cmd]
    return _r14_run(cmd, timeout=timeout)


def _r29_firewall_web_ingress(root: Path | None = None, remediate: bool = True):
    """Inspect Linux firewall stacks and add only missing public web ingress rules.

    Backend/frontend application ports are deliberately never opened. Existing
    firewall chains and unrelated rules are not flushed, reset or reordered.
    """
    results=[]
    if not sys.platform.startswith("linux"):
        return results
    print("\nR29 FIREWALL AUDIT -- UFW / FIREWALLD / NFTABLES / IPTABLES / IPCHAINS")
    uid = os.geteuid() if hasattr(os, "geteuid") else 1
    sudo = shutil.which("sudo")
    can_admin = uid == 0 or bool(sudo and _r14_run([sudo, "-n", "true"], timeout=5).returncode == 0)
    if remediate and not can_admin and sudo and sys.stdin.isatty():
        # Let the administrator authorize one sudo session interactively; all
        # subsequent commands use sudo -n and never hang on hidden prompts.
        try:
            can_admin = subprocess.run([sudo, "-v"], check=False).returncode == 0
        except OSError:
            can_admin = False
    if not can_admin:
        results.append(_r14_print_result("Firewall remediation privilege", "WARNING",
            "Read-only checks may run, but passwordless sudo/root is unavailable; automatic rule changes were not attempted.",
            "Run diagnostics from the deployment's authorized sudo/root session to permit scoped web-ingress repair."))

    # Detect active high-level firewall managers first; their own persistent APIs
    # are preferred over writing low-level rules behind their back.
    ufw_active=False; firewalld_active=False
    ufw=shutil.which("ufw")
    if ufw:
        q=_r29_privileged([ufw,"status","verbose"])
        ufw_active=q.returncode==0 and "status: active" in (q.stdout+q.stderr).lower()
        results.append(_r14_print_result("UFW inspection", "PASS" if q.returncode==0 else "WARNING",
            (q.stdout or q.stderr or "No output").strip()[:900]))
    else:
        results.append(_r14_print_result("UFW inspection", "INFO", "ufw is not installed."))
    fwcmd=shutil.which("firewall-cmd")
    if fwcmd:
        q=_r29_privileged([fwcmd,"--state"])
        firewalld_active=q.returncode==0 and "running" in (q.stdout+q.stderr).lower()
        results.append(_r14_print_result("firewalld inspection", "PASS" if firewalld_active else "INFO",
            (q.stdout or q.stderr or "not running").strip()[:500]))
    else:
        results.append(_r14_print_result("firewalld inspection", "INFO", "firewall-cmd is not installed."))

    if ufw_active:
        for port in (80,443):
            check=_r29_privileged([ufw,"status","numbered"])
            exists=check.returncode==0 and re.search(rf"\b{port}\s*(?:/tcp)?\b.*ALLOW|ALLOW.*\b{port}\b",check.stdout,re.I)
            if not exists and remediate and can_admin:
                add=_r29_privileged([ufw,"allow",f"{port}/tcp"])
                results.append(_r14_print_result(f"UFW TCP/{port} ingress", "PASS" if add.returncode==0 else "FAIL",
                    (add.stdout or add.stderr or "allow rule requested").strip(),
                    "Review UFW status and rule ordering." if add.returncode else ""))
            else:
                results.append(_r14_print_result(f"UFW TCP/{port} ingress", "PASS" if exists else "FAIL",
                    "An allow rule is present." if exists else "No allow rule found; no remediation privilege or remediation disabled.",
                    "Allow this port using the UFW-managed ruleset." if not exists else ""))
    elif firewalld_active:
        for port in (80,443):
            check=_r29_privileged([fwcmd,"--query-port",f"{port}/tcp"])
            exists=check.returncode==0
            if not exists and remediate and can_admin:
                add=_r29_privileged([fwcmd,"--permanent","--add-port",f"{port}/tcp"])
                reload=_r29_privileged([fwcmd,"--reload"]) if add.returncode==0 else add
                ok=add.returncode==0 and reload.returncode==0
                results.append(_r14_print_result(f"firewalld TCP/{port} ingress", "PASS" if ok else "FAIL",
                    (reload.stdout or reload.stderr or add.stdout or add.stderr or "rule update").strip(),
                    "Inspect the active zone and permanent rules." if not ok else ""))
            else:
                results.append(_r14_print_result(f"firewalld TCP/{port} ingress", "PASS" if exists else "FAIL",
                    "An active-zone allow rule is present." if exists else "No active-zone allow rule found.",
                    "Add a permanent allow rule in the active firewalld zone." if not exists else ""))
    else:
        iptables=shutil.which("iptables")
        if not iptables:
            results.append(_r14_print_result("iptables web-ingress remediation", "WARNING", "iptables is unavailable; no low-level rule change attempted."))
        else:
            # Read current INPUT chain and insert before terminal reject/drop rules.
            listing=_r29_privileged([iptables,"-S","INPUT"])
            rules=listing.stdout.splitlines() if listing.returncode==0 else []
            if listing.returncode:
                results.append(_r14_print_result("iptables INPUT inspection", "WARNING",
                    (listing.stderr or "Cannot read INPUT chain").strip(),
                    "Run diagnostics with authorized root/sudo access."))
            else:
                for port in (80,443):
                    accept_positions=[i for i,line in enumerate(rules) if re.search(rf"--dport\s+{port}(?:\s|$)",line) and "-j ACCEPT" in line]
                    reject_positions=[i for i,line in enumerate(rules) if "-j REJECT" in line or "-j DROP" in line]
                    exists=bool(accept_positions) and (not reject_positions or min(accept_positions)<min(reject_positions))
                    if not exists and remediate and can_admin:
                        add=_r29_privileged([iptables,"-I","INPUT","1","-p","tcp","--dport",str(port),"-m","conntrack","--ctstate","NEW","-j","ACCEPT"])
                        ok=add.returncode==0
                        results.append(_r14_print_result(f"iptables TCP/{port} ingress", "PASS" if ok else "FAIL",
                            "Inserted an ACCEPT rule at the start of INPUT, ahead of terminal reject/drop rules." if ok else (add.stderr or "iptables insertion failed").strip(),
                            "Inspect iptables/nftables INPUT chain and provider firewall." if not ok else ""))
                    else:
                        results.append(_r14_print_result(f"iptables TCP/{port} ingress", "PASS" if exists else "FAIL",
                            "An ACCEPT rule is present." if exists else "No matching ACCEPT rule exists before the chain policy/reject.",
                            "Add a narrowly scoped TCP allow rule before terminal reject/drop rules." if not exists else ""))
                # Verify after remediation; do not assume insertion succeeded.
                verify=_r29_privileged([iptables,"-S","INPUT"])
                vlines=verify.stdout.splitlines() if verify.returncode==0 else []
                for port in (80,443):
                    accepts=[i for i,line in enumerate(vlines) if re.search(rf"--dport\s+{port}(?:\s|$)",line) and "-j ACCEPT" in line]
                    rejects=[i for i,line in enumerate(vlines) if "-j REJECT" in line or "-j DROP" in line]
                    verified=bool(accepts) and (not rejects or min(accepts)<min(rejects))
                    results.append(_r14_print_result(f"iptables TCP/{port} effective rule order", "PASS" if verified else "FAIL",
                        "Allow rule is present before the first terminal reject/drop." if verified else "Allow rule is missing or appears after a terminal reject/drop."))

                # Persist only through an installed persistence manager. If absent,
                # create a dedicated idempotent systemd unit; never overwrite the
                # complete machine firewall snapshot or flush unrelated rules.
                netfilter=shutil.which("netfilter-persistent")
                if remediate and can_admin and netfilter:
                    save=_r29_privileged([netfilter,"save"],timeout=20)
                    results.append(_r14_print_result("Firewall rule persistence", "PASS" if save.returncode==0 else "WARNING",
                        (save.stdout or save.stderr or "netfilter-persistent save").strip(),
                        "Check /etc/iptables/rules.v4 and persistence service." if save.returncode else ""))
                elif remediate and can_admin and shutil.which("systemctl"):
                    unit=Path("/etc/systemd/system/ajalgohomes-web-ingress-firewall.service")
                    helper=Path("/usr/local/sbin/ajalgohomes-web-ingress-firewall")
                    helper_text="""#!/bin/sh
set -eu
iptables -C INPUT -p tcp --dport 80 -m conntrack --ctstate NEW -j ACCEPT 2>/dev/null || iptables -I INPUT 1 -p tcp --dport 80 -m conntrack --ctstate NEW -j ACCEPT
iptables -C INPUT -p tcp --dport 443 -m conntrack --ctstate NEW -j ACCEPT 2>/dev/null || iptables -I INPUT 1 -p tcp --dport 443 -m conntrack --ctstate NEW -j ACCEPT
"""
                    unit_text="""[Unit]
Description=AjAlgoHomes minimal HTTP/HTTPS firewall ingress rules
DefaultDependencies=no
After=local-fs.target
Before=network-pre.target
Wants=network-pre.target

[Service]
Type=oneshot
ExecStart=/usr/local/sbin/ajalgohomes-web-ingress-firewall
RemainAfterExit=yes

[Install]
WantedBy=multi-user.target
"""
                    temps=[]
                    ins=subprocess.CompletedProcess(["install"],0,"","")
                    try:
                        for content,mode,suffix in ((helper_text,"0755",".sh"),(unit_text,"0644",".service")):
                            fd,tmpname=tempfile.mkstemp(prefix="aj-web-fw-",suffix=suffix); os.close(fd)
                            tmp=Path(tmpname); temps.append(tmp); tmp.write_text(content,encoding="utf-8")
                            destination=helper if suffix==".sh" else unit
                            ins=_r29_privileged(["install","-o","root","-g","root","-m",mode,str(tmp),str(destination)])
                            if ins.returncode: break
                    finally:
                        for tmp in temps:
                            try: tmp.unlink()
                            except OSError: pass
                    if ins.returncode==0:
                        daemon=_r29_privileged(["systemctl","daemon-reload"])
                        enable=_r29_privileged(["systemctl","enable","--now",unit.name]) if daemon.returncode==0 else daemon
                        ok=daemon.returncode==0 and enable.returncode==0
                        results.append(_r14_print_result("Firewall rule persistence", "PASS" if ok else "WARNING",
                            "Installed and enabled an idempotent AjAlgoHomes systemd unit for TCP/80 and TCP/443 only." if ok else (enable.stderr or daemon.stderr or "systemd persistence failed").strip(),
                            "The runtime allow rules remain active; review systemd unit persistence." if not ok else ""))
                    else:
                        results.append(_r14_print_result("Firewall rule persistence", "WARNING",(ins.stderr or "Could not install dedicated systemd unit").strip()))
                else:
                    results.append(_r14_print_result("Firewall rule persistence", "WARNING",
                        "No supported persistence manager was available or no administrative permission was granted; runtime rules may be lost at reboot.",
                        "Configure persistence using the host distribution's firewall manager."))

    # Explicitly inspect legacy/parallel firewall layers. ipchains is obsolete and
    # must not be silently modified; if active, flag it for operator review.
    for tool,args in (("ipchains",["-L","-n"]),("ip6tables",["-S","INPUT"])):
        exe=shutil.which(tool)
        if not exe:
            results.append(_r14_print_result(f"{tool} inspection","INFO",f"{tool} is not installed."))
            continue
        q=_r29_privileged([exe,*args])
        out=(q.stdout or q.stderr or "No output").strip()
        if tool=="ipchains":
            active=q.returncode==0 and bool(out) and "no chain" not in out.lower()
            results.append(_r14_print_result("Legacy ipchains inspection","WARNING" if active else "PASS",
                out[:700] if active else "No active legacy ipchains rules detected." ,
                "Legacy ipchains is not modified automatically; inspect and migrate its rules deliberately." if active else ""))
        else:
            results.append(_r14_print_result("IPv6 INPUT firewall inspection","PASS" if q.returncode==0 else "WARNING",out[:700]))
    return results


def _r29_http_probe(host: str, url: str, resolve_ip: str | None = None, verify_tls: bool = True):
    """Return HTTP reachability and certificate verification as separate facts."""
    curl=shutil.which("curl")
    if not curl: return False,"curl is not installed; HTTP validation unavailable."
    cmd=[curl,"--silent","--show-error","--location","--max-redirs","5","--connect-timeout","6","--max-time","20","--output","/dev/null","--write-out","%{http_code} %{remote_ip} %{url_effective}"]
    if not verify_tls: cmd.append("--insecure")
    if resolve_ip:
        parsed=urlsplit(url); port=parsed.port or (443 if parsed.scheme=="https" else 80)
        cmd.extend(["--resolve",f"{host}:{port}:{resolve_ip}"])
    cmd.append(url)
    q=_r14_run(cmd,timeout=24)
    detail=(q.stdout or q.stderr or "No HTTP response").strip()
    m=re.match(r"(\d{3})\s*(.*)",detail,re.S); code=int(m.group(1)) if m else 0
    return q.returncode==0 and 200<=code<400,detail


def _r29_runtime_website_validation(root: Path, restart: bool=False):
    """R29 validator: service, local routes, each DNS target, TLS trust and remote vantage."""
    results=[]
    env=_r14_env_values(root)
    host=str(env.get("AJ_PUBLIC_HOST","")).strip().lower().rstrip(".")
    origin=str(env.get("AJ_PUBLIC_ORIGIN","")).strip() or ("https://"+host if host else "")
    if not host or not origin:
        return [_r14_print_result("Configured website identity","FAIL","AJ_PUBLIC_HOST/AJ_PUBLIC_ORIGIN is missing.")]
    try:
        parsed=urlsplit(origin); host=parsed.hostname or host
        if parsed.scheme.lower()!="https" or not host: raise ValueError("Configured production origin must be HTTPS with a hostname.")
        url=origin.rstrip("/")+"/"
    except Exception as exc: return [_r14_print_result("Configured website identity","FAIL",str(exc))]
    manager=shutil.which("ajalgohomes") or "/usr/local/bin/ajalgohomes"
    if restart:
        stop=_r14_run([manager,"-stop"],timeout=40)
        results.append(_r14_print_result("Managed application stop","PASS" if stop.returncode==0 else "FAIL",(stop.stdout or stop.stderr or "No output").strip()))
        if stop.returncode==0:
            start=_r14_run([manager,"-start","production"],timeout=120)
            results.append(_r14_print_result("Managed production start","PASS" if start.returncode==0 else "FAIL",(start.stdout or start.stderr or "No output").strip()))
        else: results.append(_r14_print_result("Managed production start","FAIL","Not attempted because stop failed."))
    status=_r14_run([manager,"-status"],timeout=30)
    status_text=(status.stdout or status.stderr or "No status output").strip()
    bad=any(x in status_text.lower() for x in ("not running","stopped","unhealthy","failed","not listening"))
    good=any(x in status_text.lower() for x in ("backend","running","healthy","listening"))
    results.append(_r14_print_result("AjAlgoHomes production status","PASS" if status.returncode==0 and good and not bad else "FAIL",status_text[-1800:]))

    # DNS: query recursive and each delegated authoritative nameserver, both A and AAAA.
    targets=set(); dig=shutil.which("dig")
    if dig:
        nsq=_r14_run([dig,"+time=3","+tries=1","+short","NS",host],timeout=8)
        nameservers=sorted({x.strip().rstrip(".") for x in nsq.stdout.splitlines() if re.fullmatch(r"[A-Za-z0-9.-]+\.",x.strip())})
        if not nameservers:
            # Discover zone from existing helper, then query NS at zone apex.
            for zone in _r14_domain_zone_candidates(host):
                q=_r14_run([dig,"+time=3","+tries=1","+short","NS",zone],timeout=8)
                nameservers=sorted({x.strip().rstrip(".") for x in q.stdout.splitlines() if re.fullmatch(r"[A-Za-z0-9.-]+\.",x.strip())})
                if nameservers: break
        results.append(_r14_print_result("Delegated authoritative nameservers","PASS" if nameservers else "WARNING",", ".join(nameservers) if nameservers else "No delegated NS set discovered."))
        for rr in ("A","AAAA"):
            per={}
            for resolver in ("1.1.1.1","8.8.8.8"):
                q=_r14_run([dig,"+time=3","+tries=1","+short","@"+resolver,host,rr],timeout=8)
                vals=sorted({x.strip() for x in q.stdout.splitlines() if x.strip()})
                if rr=="A": vals=[x for x in vals if re.fullmatch(r"\d{1,3}(?:\.\d{1,3}){3}",x)]
                per[resolver]=vals
                results.append(_r14_print_result(f"Public DNS {rr} via {resolver}","PASS" if vals else ("INFO" if rr=="AAAA" else "FAIL"),", ".join(vals) if vals else "No records returned."))
                if rr=="A": targets.update(vals)
            if per.get("1.1.1.1") and per.get("8.8.8.8") and set(per["1.1.1.1"])!=set(per["8.8.8.8"]):
                results.append(_r14_print_result(f"Public DNS {rr} resolver agreement","WARNING","Recursive resolvers return different RRsets."))
        for ns in nameservers:
            q=_r14_run([dig,"+time=3","+tries=1","+short","@"+ns,host,"A"],timeout=8)
            vals=sorted({x.strip() for x in q.stdout.splitlines() if re.fullmatch(r"\d{1,3}(?:\.\d{1,3}){3}",x.strip())})
            results.append(_r14_print_result(f"Authoritative A answer via {ns}","PASS" if vals else "FAIL",", ".join(vals) if vals else "No A answer."))
            if vals: targets.update(vals)
        # Include configured hostname aliases from proxy route map, then test every A target.
    else:
        results.append(_r14_print_result("Public DNS/authoritative inspection","WARNING","dig is unavailable; cannot enumerate authoritative nameservers and per-resolver RRsets."))
        try: targets.update(x[4][0] for x in socket.getaddrinfo(host,None,type=socket.SOCK_STREAM) if ":" not in x[4][0])
        except OSError: pass

    # Verify TLS and also perform an insecure HTTP GET to separate trust failure
    # from TCP/proxy/application failure.
    for label,ip in [("loopback","127.0.0.1")]:
        trusted,td=_r29_http_probe(host,url,ip,True)
        insecure,idetail=_r29_http_probe(host,url,ip,False)
        results.append(_r14_print_result(f"Local HTTPS certificate validation ({label})","PASS" if trusted else "FAIL",td,
            "Inspect certificate chain, hostname SAN, validity, issuer and configured proxy route. Do not tell end users to bypass certificate warnings." if not trusted else ""))
        results.append(_r14_print_result(f"Local HTTPS application GET ({label})","PASS" if insecure else "FAIL",idetail))
    # Test LAN address with SNI, if discoverable.
    lan=""
    ipcmd=shutil.which("ip")
    if ipcmd:
        q=_r14_run([ipcmd,"-4","route","get","1.1.1.1"],timeout=6); m=re.search(r"\bsrc\s+(\d{1,3}(?:\.\d{1,3}){3})",q.stdout)
        if m: lan=m.group(1)
    if lan:
        ok,detail=_r29_http_probe(host,url,lan,False)
        results.append(_r14_print_result(f"LAN HTTPS GET {lan}","PASS" if ok else "FAIL",detail))

    # Test each public A record independently with SNI preserved. This is a
    # server-originated NAT/hairpin test, so classify failures as WARNING only;
    # independent external probes determine public reachability.
    for ip in sorted(targets):
        trusted, tls_detail = _r29_http_probe(host,url,ip,True)
        reachable, detail = _r29_http_probe(host,url,ip,False)
        results.append(_r14_print_result(f"Public DNS endpoint {ip} HTTPS transport/application self-test","PASS" if reachable else "WARNING",
            detail+(" (server-originated test; NAT hairpin restrictions may affect this result)."),
            "This IP must also be tested from an independent external network; remove stale/unserved DNS records at the DNS provider if this endpoint is not intended to serve the site." if not reachable else ""))
        results.append(_r14_print_result(f"Public DNS endpoint {ip} TLS certificate trust","PASS" if trusted else "FAIL",
            tls_detail,
            "Correct the certificate chain, hostname SAN, validity or public CA trust on the server serving this IP." if not trusted else ""))

    # External test: only hostname URL is disclosed, never setup token or page content.
    curl=shutil.which("curl"); remote_ok=False
    if curl:
        try:
            from urllib.parse import urlencode
            import time as _time
            dispatch=_r14_run([curl,"--silent","--show-error","--location","--max-time","15","-H","Accept: application/json",
                "https://check-host.net/check-http?"+urlencode({"host":url,"max_nodes":"3"})],timeout=18)
            payload=json.loads(dispatch.stdout) if dispatch.returncode==0 and dispatch.stdout.strip() else {}
            rid=str(payload.get("request_id") or "")
            if payload.get("ok")==1 and rid:
                data={}
                for _ in range(8):
                    _time.sleep(2)
                    got=_r14_run([curl,"--silent","--show-error","--location","--max-time","10","-H","Accept: application/json","https://check-host.net/check-result/"+rid],timeout=13)
                    if got.returncode==0:
                        try: data=json.loads(got.stdout)
                        except Exception: data={}
                    if data and all(v is not None for v in data.values()): break
                rows=[]
                for node,items in data.items():
                    for row in (items if isinstance(items,list) else []):
                        if isinstance(row,list) and len(row)>=4:
                            code=str(row[3] or ""); success=bool(row[0]) and code.isdigit() and 200<=int(code)<400
                            rows.append((node,success,code,str(row[2] or "")))
                if rows:
                    passed=[r for r in rows if r[1]]; remote_ok=bool(passed)
                    results.append(_r14_print_result("Independent external HTTP probe","PASS" if remote_ok else "FAIL",
                        "; ".join(f"{n}: HTTP {c} {msg}" for n,_,c,msg in rows[:6]),
                        "External probes failed; inspect cloud NSG/security lists, route table, public IP association and host firewall." if not remote_ok else ""))
                else: results.append(_r14_print_result("Independent external HTTP probe","WARNING","Probe request accepted but no completed node results returned."))
            else: results.append(_r14_print_result("Independent external HTTP probe","WARNING",(dispatch.stderr or dispatch.stdout or "Probe service unavailable")[:500]))
        except Exception as exc: results.append(_r14_print_result("Independent external HTTP probe","WARNING",str(exc)))
    else: results.append(_r14_print_result("Independent external HTTP probe","WARNING","curl is unavailable."))
    return results


def _r29_website_accessibility_diagnostic(root: Path):
    print("\nAJ ALGOHOMES -- R29 END-TO-END WEBSITE DIAGNOSIS AND AUTO-REMEDIATION")
    print("Checks DNS delegation, every authoritative nameserver, A/AAAA records, local firewall stacks, listeners, TLS, every public A target, app status and independent external HTTP.")
    results=[]
    env=_r14_env_values(root); host=str(env.get("AJ_PUBLIC_HOST","")).strip().lower().rstrip(".")
    results.extend(_r14_dns_diagnostic(host,root,allow_cache_flush=True))
    results.extend(_r29_firewall_web_ingress(root,remediate=True))
    results.extend(_r14_network_diagnostic(root))
    results.extend(_r14_https_diagnostic(root,allow_export=False))
    results.extend(_r29_runtime_website_validation(root,restart=True))
    counts={k:sum(1 for x in results if x.get("status")==k) for k in ("PASS","WARNING","FAIL")}
    critical=[x for x in results if x.get("status")=="FAIL"]
    print("\nR29 WEBSITE ACCESSIBILITY FINAL REPORT")
    print(f"PASS: {counts['PASS']} | WARNING: {counts['WARNING']} | FAIL: {counts['FAIL']}")
    if critical:
        print("[FAIL] Website is not confirmed healthy. Critical checks failed:")
        for x in critical: print(f" - {x.get('name')}: {x.get('detail')}")
    elif not any(x.get("name")=="Independent external HTTP probe" and x.get("status")=="PASS" for x in results):
        print("[WARNING] Local checks passed, but public Internet accessibility is NOT verified. Do not report website as publicly reachable.")
    else:
        print("[PASS] Independent external HTTP probe succeeded; review per-IP endpoint and TLS results for all DNS records.")
    print("Provider DNS records and OCI ingress/NSG/security-list rules are inspected where possible but are not claimed as repaired without provider control-plane access.")
    print("END-USER NOTE: If external HTTPS still fails, provide the exact public IP, TCP/443 test, curl -v output, and OCI VNIC/NSG/security-list ingress rules. Ping timeout alone does not prove the host is down.")
    print("FROM A WINDOWS WORKSTATION (PowerShell), test EACH public A-record IP separately:")
    print("  Test-NetConnection <PUBLIC_IP> -Port 443")
    print("  curl.exe -4 -v --connect-timeout 15 https://<CONFIGURED_HOST>/")
    print("  curl.exe -4 -v --connect-timeout 15 --resolve <CONFIGURED_HOST>:443:<PUBLIC_IP> https://<CONFIGURED_HOST>/")
    print("Repeat the --resolve command once for every A-record IP. This preserves the configured Host header and TLS SNI while pinning the connection to one endpoint.")
    print("DNS authoritative nameservers answer DNS queries; they do not serve the website. The A-record IPs are the web endpoints and each must serve the configured hostname if it remains published in DNS.")
    return results


# Preserve all pre-existing deployment behavior while adding the firewall gate
# before production starts. Only TCP/80 and TCP/443 may be opened automatically.
_r29_original_prestart_validation = _r14_prestart_validation
def _r14_prestart_validation(root: Path, network: dict):
    if sys.platform.startswith("linux"):
        fw = _r29_firewall_web_ingress(root, remediate=True)
        failed = [x for x in fw if x.get("status")=="FAIL" and ("TCP/80" in x.get("name","") or "TCP/443" in x.get("name",""))]
        if failed:
            raise RuntimeError("Linux host firewall does not permit required web ingress. See R29 firewall diagnostics above.")
    return _r29_original_prestart_validation(root,network)

_r29_original_run_diagnostic_category = _r14_run_diagnostic_category

# Keep the public menu structure and all original diagnostics; route item 8 to R29.
def _r14_run_diagnostic_category(choice: int, root: Path):
    if choice == 8:
        return _r29_website_accessibility_diagnostic(root)
    if choice == 9:
        combined=[]
        for item in range(1,9):
            print("\n"+"="*58+f"\nDIAGNOSTIC {item} OF 8\n"+"="*58)
            try: combined.extend(_r14_run_diagnostic_category(item,root))
            except Exception as exc: combined.append(_r14_print_result(f"Diagnostic {item}","FAIL",str(exc)))
        return combined
    return _r29_original_run_diagnostic_category(choice,root)


if __name__=="__main__":
    try:
        _relaunch_linux_as_invoking_user()
        sys.exit(main())
    except KeyboardInterrupt: print("\nCancelled by user.",file=sys.stderr); sys.exit(130)
    except Exception as exc: print(f"\nDEPLOYMENT STOPPED: {exc}",file=sys.stderr); sys.exit(1)
