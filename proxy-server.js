//==============================================================================
// AJ_MULTI_HOST_PROXY_V1
// Shared HTTPS ingress: one TCP/443 listener, hostname routes, SNI certificates.
//===============================================================================
import https from "node:https";
import fs from "node:fs";
import path from "node:path";
import tls from "node:tls";

const ROOT = import.meta.dirname;
const FRONTEND_TLS_DIR = path.resolve(ROOT, "server", ".runtime-cert");
const configuredHost = String(process.env.AJ_LOCAL_TLS_HOSTNAME || process.env.AJ_PUBLIC_HOST || process.env.AJ_PUBLIC_ORIGIN || "localhost").trim();
let DEFAULT_HOST = "localhost";
for (const candidate of configuredHost.split(/[;,\s]+/).filter(Boolean)) {
    try {
        const host = /^https?:\/\//i.test(candidate) ? new URL(candidate).hostname : candidate.replace(/:\d+$/, "");
        if (host && !/[\s/\\,;]/.test(host)) { DEFAULT_HOST = host.toLowerCase(); break; }
    } catch {}
}
const DEFAULT_KEY = path.join(FRONTEND_TLS_DIR, `${DEFAULT_HOST}-key.pem`);
const DEFAULT_CERT = path.join(FRONTEND_TLS_DIR, `${DEFAULT_HOST}.pem`);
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
    const key = path.isAbsolute(String(route.tlsKey || "")) ? route.tlsKey : path.resolve(ROOT, String(route.tlsKey || path.join("server", ".runtime-cert", `${DEFAULT_HOST}-key.pem`)));
    const cert = path.isAbsolute(String(route.tlsCert || "")) ? route.tlsCert : path.resolve(ROOT, String(route.tlsCert || path.join("server", ".runtime-cert", `${DEFAULT_HOST}.pem`)));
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
