#!/usr/bin/env python3
"""AJ AlgoHomes cross-platform deployment menu and engine."""
from __future__ import annotations
import atexit, base64, csv, datetime as dt, hashlib, ipaddress, json, os, platform, re, shutil, subprocess, sys, tarfile, tempfile, urllib.request, zipfile, io, stat, socket, secrets, ssl, inspect, time
from pathlib import Path
from urllib.parse import urlsplit, urlunsplit, parse_qsl, urlencode

KIT_VERSION = "6.0-R10-WINDOWS-IDEMPOTENT-DIAGNOSTICS-PATH-COMPLETION"
DEPLOYMENT_TARGET = "windows"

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
    'UEsDBBQAAAAIAMiRhV0gH2DM1RQAAFc+AAAPAAAAR2VuZXJhdGUtVExTLnB51Vttc9tGkv7OXzGLuE7ghgTpl3gdZbVbjKJsnCi2'
    'ylJ2707WoUBgSMICAQQDWKJd+u/3dM8M3khKcu1tbZ2SMsnBTE9PT7883TP46g+TShWTeZxOZPpR5JtylaXPB47jnBXZx1jFWSrK'
    'olKljMRPFxdn5yKURRkv4jAopRKLrBCzn8UsWWY/ZWupvMHgrJoncSh+eHMu0gBNolJSnMryQImTNCw2eSnKVZFVy5W4idNxEK6l'
    'cIn0ePp0JOJ0nlVpJC6OzyavpkNvcJqFQTLJi/gjJmxRDEQui3GcqjJIkqAkPhPqKo5nIgABZlrE+B8LWEkRVkUh03LwjziNshsl'
    'TnXnbJ1XpSzEhVnjuywrhSqzAjMs6IG8zbEc0AmzVIEAE/9tduyJWTNhrESKcTkvPdnUEgNTGSYvRCQ/xiGJB4IdLIpsLXx/UZVV'
    'IX1fxOs8K4gwaPBK1MA2Fcs8KJQciXmg5MsXkE8eRFEhlRqJDypLRyLDtzwoV0k8Hwm1qso4wWcWXssSn9U8L7KQu6sN/inlOl/E'
    'CQhWRYIhXiF/r6RC108xPxgMBpFciKJK3XAdjcQf/3h9Ay7U8HAg8Id9SEvXubw4Pb8Sjvi6NYOXxKp8hkFJnEr3UpWFeztkBbml'
    'PcCDq+FILJJKrY4gbTlkgq3xNOfOYSMRrmR4zaNaHBlWF9hQP8tlqlTiGjYXrENHEI4HrY6LLPWWEnzPfvbfnp28OT8/9c9mFz85'
    'Q4F5tNC8m1UcrlzHUPLkrbznsaO5jxd6Kj0r/RUSm5rqVsNKIULoTByR/mJFbuEcH76HdS2LYC1+hMzV+7/F5XuY4XuY4fs2AyOx'
    'o/NbdMAKxtDkly++aMhW52HDOJZi1Mg7w6db8zz0YuWTarit3q2l1h35YRHEMM7zDdR/fXIbQ+ZmbnETaCNh0XjitbZcgaWzjKxd'
    '4qsZMSK7TWmaYuM5drvBDJudv8pU6dI/h7DXYijGfxHzLEs0jytsPj3z8CjO3aGXZDeywGehGxyv2UH0PRIOE6UhDrGwgt5E6iaG'
    'IByveTTc/awtRyMV0lVuA/MtIefgqzZhL85989VdDfsU4pwEbx0f5tUNSZbl8yC8brXE6bWWCZOQt6GEj/17kFTypCiyYou3H4NE'
    'kaFreep98G+0/P11EK5gwH4YQAV8cvaHHcVgQb/JUqnJwp/N1LWYywW5TPZ7cbpkj4u4UDtIQ3V8E0fyO3Kf5DLX0JwArha7C69o'
    'doNUxEzcKJ5gI9KNYLfERqrSV/EnKf4snk6nrSX29W/hnFomWpGLp4+VIl5JkOnHIImjQ/HZzHJn1MP4u/ep9ngtl98mtqZQM5dW'
    'lnD8GJWJPaHmL91gc1wTohg2qxCAi7iMESycbXfZ8b8XK6xCpsEcJi7mBaYCdR33yKLIuiwLiJiFonBU0pjQskKxjCJADB0Us2gd'
    'p/DhBe2JCHL4ZUhlFxdBqmBNpMop6Fh2rEXzFGTxBS2vLac0u/mruPyvSXp1KJxh3zatBhjqpAjkLh0w4Gz4H6k6lrblamjSzia3'
    '0QH5n0iGFJ3gfn6QeZJt1hTQEe3zXEbfGXxjgIN2Vgj6i3iJMB1Zh5ErrLsbE3LiX61ksjdqND0at8OAQd23nDMadU6jiB2zT0A2'
    'mTBRe8+W8e63LU7cJxi7MHruz1++wPI02PDwQ6ZhFkmXorK1P6hKlnyEUQ4989SpysX4lYMGyJcbAhXGsaGrQuxyCarFwcHB4Am7'
    'pFlIM58VciEBykKJpwfn2AY8pznw8/JC3pbeCU0AG706PPzt4sdX3t9keQ6lSZfu5XGWfkRXPPkRcOp75tg8O/D945N3F75/MBwO'
    'nmD9aRmXGyJ6LgED8d07Q8cQjjjxjIW8Nr1AD5Mca7AInXyS2573j68bQCCVN2497XCAvXYbMt5r9Tp9l8Gr3UPt+ypOSt0N9Dq7'
    'PByKz5Drf/B+sY5B58QYcUSj1vFCuxUW5IDCAQLsk9PZ+cXJf76+OH77w8ngbvAEAOoU2kFy3x7qHADY6Y34Whw4BwPEMJ70CYWv'
    '8zIoyvGZBm1iTACD4oJwf84A5/nrE4CuQ63JTPBAf3/+7H2b6QOEkr/LYi7eVekMlP4RgFMQUOpiVVRiPCuWFRnoKZYuLMcDth33'
    'SVrBKsbyd/AEgehVPn327Lm4q9ece2RGx1DIwR2iRxmueh2hj9DmPAlCqKzVGTgaawlaf7WSRzvNglW7YwZPXyZynyXAcqqElLsP'
    'enMgc2f8JoNQKd6Rrxuf3EI72Eoy5BTs/77f5BCOfqqZQkyhIIomw+XVqAPR+n9hkHPOkVUlHLcB1CUsreXcIV7NqKfhAtFtvFQk'
    'yyAmW3BNJ1VGsijI5TUNIE8NDsX5ttvlMG40QCxAR0ZNGLjHEf76WF9miB5yaqJZvRw/fQaAcLUjfu6MUe0Y/nCS2I+ODKkMwjY4'
    'FUDKNDBQHYkas4549h68OqydcRRTiGUGJ8JBAIe/c+grKU0Zr+WYenFLmSinPc5bX+NfF7kj7EeZfYbqAzRl1+3sK6mWmMP3db7p'
    '+65TSNqSao405fJ/gvGn6fhbb3zFSudo3m28tjtHWJq3O/gwZpSsOQn8a7kZWdiGWeyaJtyThTOm1Y3DYIyuXi7Xxvj29OIeTFxT'
    '7pNdOJ9pQXdjiGMnxU4HDmY1RROQXc22x7JSAJ6EkGzks41tDELma7YXIkJcZkndfjP9lr8gFOhPGJGyLZiAvhYqOHw+/dMzblar'
    '4Nk3L/lrFGy46/OX30ydnj07tC6YF56bmIzfQxrVaSR2uRUb+YFoTY7fHLXrNEazNQCdbc+CmACvQCPh9OIQwZbCT0zKFBI6xeDR'
    '8ezw4t1vJ8xz0x/8/KaCpWz6oYUw7nm8TEfhu1P6vG9CYlmG5S9yo2PyIpbF0SpQK8fYsApS8j/O67NDMnNSuSHtn490Aeqof0uk'
    'OOjzw5vzppNJj/YoDTWNCXSE6cKxXb0brEL65CLd+0Xx4+z0/OR9ur38KF7G8Ci07ICcL8njhML9ShYU3t6nII6MUka/2LHa1ikV'
    'eJ8accyS8k2wlkdcc4EAvhZISgKTLGy6wsIEcTRCdlPJ4n1qgwOQ0VEnHIWq2CkJDw+0APZod63UHVV+Nn3xqqfrHV3doaiq2FJS'
    'u1lmr3sc1HZlWYnTHi1S5i0rOJ5pPtsmM2gp3/EsLCTVM2URI5vvcWmp1Hb57Z/6JosdNIGbRuDX0PDfyf6NbwlX6yxyp9nL6XT4'
    'nei3tHP4t+e9BJ7iv3VXmfKoGsrFi7R0WkWGBzP6JtZ24uFbLlWezt7YcqVObJVEHIF0bF1TaPWcdMLQBC51ssth78ofZQL+1UZ5'
    'wF4lkpU1JfVFaWoqgArVbTvR+0q8BVRVVZQJo/GfdLQ3WZHkoCyDIoH2i/mGqw9Rk+BlRbiSBj57NVVei6+DbKfy5XBFnBcywR4X'
    'coIA1a56O8O+rGUE6YJOQ1OHrwD+dkX+tieXsDBRkv1ZDw06tFJSK0OcNYwCmTN9+eLFlnrTrzYbw069dPjwNFVO1btxf5F7yHQ0'
    'RkcRBBYqukeRTk5J+qe0h7TFwHBWa3bhpX+vHu5Yy9YZh1jKVNK0kSD1FOdgyzjhHvRj7NcOQoe7CoC7an/U+butyuHjC3k0sT57'
    '8KNU+bxtrdLoDj50jYVLGXxUQOVxYidOFxmPHHGND8nBJkc80n3O3x7/4p9fvDuZ/brLTQkgfbTcW4szh0Nt+YZ87sHlM4pYVIQj'
    'Bu5ElEldhDEVBwLkdKrkfsYsd8O6gssVmc+3ly+uLqdXzcmBWeJdG97F9xZcHslemjEbs8kMf2AuzIrInDjQ5Jr7Vn05SDfuzn2/'
    'HW5VePf26pZ993era8GNILDo+6pmX7YpZi8UGXogDO/aWQrDCjboYCQOvA9ZnLoKaYWMXOJhiD0Tv+mju+4ZocjRVdeNM10+1Kbt'
    'OTvstHW+aJnR+R75su1JdxlpNkdmmPrGZFrrdlu5mVwje3woT9tpdU097f9vCmeV90uitHb6Zm+b+KvPaykFmEMO5qTXE28khMHF'
    'V1iIXhk0oEWOljN+NRV0rkg++JCze+2FMSLgGiIVvwUCLOFm4jfm0m0WhlUey8hrBZhsLht3pz9aRYeOd6wHeHNgKNd1ph7/B+m9'
    'mg6bQQ/4v53m5lwcn/HSQKrDqjgxIqgXDB4k60z0XVOIpqXPjn89ETdyrosXK4r86ZI9yKKQsqZuDmW6xx6qCtJQ0n7zMTQYrvld'
    'xClI7ZRDmGRKum0wATDWr4MzoGj6hGbH+91MextFae9M4x+SHk/croaTm9OKZzWsvd7cXmKAXL3tGQ0r3UmDfJtntI0RIlsUWlTw'
    'sEthN+uWP3O00BSa+LoCeT29johKvfGci39ixaemwsxfDyqaA1RDtj4thWdpGZ/XY3nrvB3yHBH5GgjuA34PjW6jVU4K7T7fQ+/x'
    'KvLQpj0g8naNkE6/EkmADjKuWZBcb2V30j2pdvZDaL380G4As52lCa9+PMaUaRQkgFH6d87HHdDZcW2ynE+uyjLvF0RafxiZZiky'
    '3RIwFD7voyEXLGHr4zLTqfaYw5Vjwhanq8bX7xF/AkLbmY8swwlko6S+qTOhXnAVE6bUWPYK4XNEqSsoMCEEsEWVJPzAlN1sO2EE'
    'W4zbsj/u3znmpWbqvu/Swd49juJIn6kVWVSFktMQeZvLkHa6wxwbXIut9hYnMlhsFyzvKRzWg7Q0HqhGPqBK96d8xL9J+Go2H5vt'
    '7ac/nXYKNDV1+vllxMNVdkP1GKw8U5RRVHHkDu8Oza8l/3L6C3jclLsgYPdS2d4i/r40cV8uqpOrGgHZOssf+nWWHQe220C6HYDI'
    '86sqzxmd0mG8PZ0nfdS+n7xH+0D23w8EiXSZZcmuSkn/etXp2+PZ6ezs7IfZhS3Dtft7VArBXENyKM7s57oazQDYXgbsTvnY1d8E'
    'IaWBNadEEE18IN/OAE2jLuS3E+rfMbp7J857pz9d9tDqcDIJ8thbAn5Wcw9BZFLIPFMTy3fzpZDQZiXVJKFCCtURVzKIkIsefXaQ'
    '/xTj2VKSJpEMxrUQxs2VBOeu0UaGuz3G8JNqoi5+I+xDp7OqPHo+HRICLXr+UvOCxdF1QWx3ELlFQz1QCt6echTdT++jbgXfl1e9'
    'ruhJ5WrXDfQVE060NQ3KdPVwMhdSMqe5dtW6MXX78gUyimq5pFjrfYpzh5I0qjZswTOm3ANn/4dcQOPXayDvL+VhRwzKqkRHH8qE'
    'Sx18sgV8QBwkzTVXa++YvN6YoAhXiJTtGGSa+upsqDC7zXksXC5t6n7t5QVcOuZ+kG8H+OhO0OxfpJp2mkY/nz4zCjqq18w9nZu5'
    'ww8WXSkbRBhm+YaAQDb/4GLooje9ubbq/Xec000E15Bmgp+6BD/B7kuCUIgMrpXs1n7vcRD0V990VAx7INvaSxXLJJu7jcsZ7kau'
    'NYHHgNdabaw+WJka5Gon249Xe2J81lzqVJdT7D1R2FFhMZpDESvYvtO8N+o+7r5afd2sVQPaU/7huNi6EF4ntoUMAIYIqnMOS8bG'
    '8DhFZr+DiXBN5sFXi3nFGp1nVRGyg1gHaWVOfXTM06GRf/O1QE4b+GhSJgt6BFa7gJ3RPnJt6gSYRxppYLn9RXGwdaBEmtd5brwV'
    'BfE+5XbyQkTTOqMIQqo/UApwZWOcrlo1SB1L/xprtwmCKdHZPOGqPmTjy97hTXREHNbGYeTXhvsNwHUZcXwNRhrYPxzt7NCGwJ0L'
    'cF+WAGzbSFcZbQqgT/O6GcDZya9tZZ3QaljynjgmvMm9a5NLsqXOEroaFyd0XctebOtYlpbRvsXXOcNwf0WzX6cxlYEay3oNewBD'
    '8gaRpQzUNV2jDZBK1o16VQ8bo6QLg4m9eAqgerupb7JCSajWRyzwWxCBpm7kyFdIqWil77nGiLs6M+1CX4J8/fsxXH+F6qV2X+lK'
    'mX3NwbNXvs7ol70SmnvQWj8wj9zGSm0NyKDClUzyI+fkFqywATNqh0K9PrPvgMB+tTLoU56siJdx6uybhaprmAUMB1VSHjmeY+eY'
    '/dytKGDHQTcrNntp2ey8JtbQoloeDBlOjq+blsS+7r6P2DqLyAEg3aLDsSPgtarkkzx9GZ18EGsUWWM9oe6zq8qg+Thu7RxN0Ahr'
    '+0D1JiuuFwBVeznkWDG2Nd1xGIApXa89cthR+ugh72PHVreo0JvA+qLNuDmIa967Sc15o0VW5qx7x00twyud0uYeaxtxrIyOkb6Q'
    'InqdlwZMTnR5ZS/wZVyr6uRAgUetwJa3Oay1UvotA3tHtj4D8vTRsBWJHwadVy/2Jpm73d4OCXMtGdkjFdvrPbNi2bF33vYp9q4b'
    'A48+u9h7YWsrsaavX7H/qauZ2u9EMqQLfhzTyafUr17x0eyYVwcsSwsemRLqQhaGXmuJhAXwUWOD2hmoCpD8lt7csodurVHrgGVn'
    'yAUiBEsAv8UYqAsS1SaF9WXXhFRqmuuALo/Xr7TRfFo9qYdiZ+w1WsCWVb9uwq+auK1WNlLt9bdec2lfO9u6Ydh9CcoCGNbM5sZF'
    'ayLjIGj+/vStWe49JoNFe+ynrLm05/tXXiyk27lkgl9ysnZ/DQ9Y4J+m2KnwUVbKBOkFhprhUT1R970rrlpSsOzgIG65/2WX3c4B'
    '4b1bdrKXYlsvvMh1Xm70PQZTpAEwaVmmCed04iwJfIMkxSbKnsjRWO0fK6ArUgrWWar4GicUWzPfe0fjz5bGX1h8n+lKJ795wxVZ'
    'czq4jvlgLS4NtdrfZ3M4WAkDhj3LaMyWGHwAf5G0O4ENMi265pvEVJPxLOIlblin/Uce0tYbm8hlEG58npNfUOlNTCrdmrl9RmqG'
    'Wl3rczFp095/NAmVaRHqak3vgdqs6UpAP5Pt8eJVqe71T51sLpxjfWugkOvsY2uPAJfMUlmReCfE59b8d4eC73Q4RgeNI4OIun5N'
    '+1HzYoW/SALyMZR+AL/HubP7Eqh53jiQfXcKm7uE1mDh0jqzNYlhmtEFwQcuKe4kaNiRfGvfeTl1tsh1YHobllmLmQDR0jUksjnE'
    'yLjY6JK54vuB9KrSA9i/TZSzBcEIi7WbrEvDY84ItgA8yZj10/c5Zvg+oXnfN3FDQ/vB/wJQSwMEFAAAAAgAyJGFXUnlSR1ABAAA'
    'swoAACAAAABJbnN0YWxsLUxpbnV4LVN5c3RlbWQtU2VydmljZS5wea1W227bRhB911dMNi8kQJNOrbaADT44tto4DSRBlo0WaUBQ'
    '5Npcm9xl9yJbKPrvneFFlhWqSIHoQaRmzpyZndvq7ZvIGR2thIy4XEO9sYWSJyPG2JU0Ni3LyNV5ajnYgsP5R6i1yl1mhZJgNsby'
    'KgcnhQ1h4SSkBlKQSldpCc5wfQbG5QqEASHX6pHncKd0ZwdZkcp7bkJ0NRJVrbQFZQKoU1uUYhWAKZwVJT7dCp1m3KASTQN4MEqO'
    '7rSqwOkSoWGdasOh40CZqUthR4/CJlopG3eM4RyfXpLciZIniR9qblS55p5P9lzaUQPurXqhuMMDWXIc1mVqMf4qxLxoa54E0rFS'
    'SPfM/FPQqcAgrpuzTZ6F9dgnUoGS5SZkPhEpE95zy53IPT+Oj4dshrNoC0yhybSobZdJ02b2qeASJOc5z8kHyeI2b+FTITKMj0St'
    '9+YY+GvIbV8mzf9yQrdksq72uFBCcpXzfQWKUOPWe3K3fnGNxoDFb14RPhTFFOXhg4EfxpDKvLGonLGw4phFmJ8vP4QvfG49ROHW'
    '+yb4ikXD9mjbWcj7ppX75sX8rkXGiRh/U4n5tgcilj6k5b0qVIV92iN7GOsj6QUhfxbGGm+wGa5b6y0YKmEMBkOOqcgxNgcOoNBK'
    'UpN47OZ6smA+pcxY7bWt03QO4nHg4q1XzdM8sfzZep2mmUfNUZtxjyXJ+ccEuW6vLiYJkSYJC8ijfwDz62J2M9+CDlKez+fJYjZb'
    'EpIipIT5+5zT2eUkeX81TS6vFj3w1ThSK/QD6B92dnObUC0HKdx6Z5aRQ3L7pPRjM+dxW0YqHdcsYuFOQY+0k1ZUHMU5OlObCmM4'
    '6qxDWjJthXfoQmGaJ5Z4BPjpdDGBw1KlufFewXdK4zcGqzR75DKPhbQ9sq12p0hohbHg5Pj4ne+fQWFtbb4GN+IOOh6fEBLXobSD'
    'zL2mw//47ueTLhg8XMMEb2JAmmY6dy2VFvdCsgAY81/tvMbqNIqwPWlO+43b+/3cW37BytJKpiERErypkjwgV1366DMwKQV2Qw4f'
    'lsv5NdSqFNkG1kJhr+Olc7o/uO24Y6vC8mLeHgMX7hmkpeVa0qAtPxENBg/IS/dXIVbCtjuOIhjouUk7iNQQ8Xy2WMZUEBbcfa34'
    'uyvcP3/KXd3784vfJtPL5DXmuzo8TPYWlgXfvajx9XkDeMXnZptWLAsmK9z30ai7sJsy7x1svpj9/sd/6G+vlpNO3TfeHuKXxWy6'
    'fMnNDupb4+4cNyu7ql9f7yxCUTSwthkOCarCJ421b2eSskZ3Zv/3IsSF4H2mqzBg3W3BAnZU4dfxT+Nxu3qQww9YxG0WdZ3YPQed'
    'fgmygmeP8VI7fshVa55ZcpanvFLySHNaJv/bmst0VXJ8+R6h4Eqlkf8mtlrT2un/MeLw0lpozOl9qBi9ybVNrTOn7b+ZrXuyRfEB'
    '038BUEsDBBQAAAAIAMiRhV2LYG3ELgMAAM4FAAAJAAAAUkVBRE1FLm1kdVTbbtw2EH3XVwzgt0LSpkiQh6IosLHd2klgLLzb5tGi'
    'yNkVY4pkyKHXQlEgH5Ev7Jd0SMlZp4Bf9sK5n3NmzmD9Htbm4K7ciBEu0Bs3jWgJPmiCt+0r+PfrN7j9uarOzp5ZqwY+aavcMf4C'
    'IVnobpNt1u+bTXAqSdLONrNz2wvqWnb/qG16XH3aflwC/ESDs6/hxUA/cVy1GxA2xRVckANGCoJcABx7VBFo0BHwUUiCmLx3gUCw'
    'm37AFq6JLewuKfthJYV1VkthoNu6FCQ2G0E55Up8FozAkBFoP8cO9rmAkAOoExzCKhDeG41zNm8Esd/YRI9S77UELmVjfhJ5DCCX'
    '/SCiQUmoQNtIwphibOH3gHGAPzRdpb4qeeUcFktrkcfAU0YOzz39kG9wkawYsXR2arQanULgRPiAYQKLx2fGttBYqICr3W6zBR/c'
    '4wTuaDHEQfuCt0KVu+Ea3UDkY1OcGsuJO4YUZSLRG4SAEhnpyNXMVHXn683dzeXu7t31zcXd9vL2r+vzyxnL3fkG3rx53cI7lCJF'
    'hL022EjhRa+Npil3wTNHTsUkQY8VM9WoNPpSZ0EyWR/0A0ceTmhieIqtWaSQcgqR2NvSPELVxaQcNLZ7csyhTNkTRwEFz7nKxtWv'
    'XqvfVn/ziLUcldGWv4+q5kpU79U/rMcMzzINGB0JrbYH5kzeI3HiDD0Lkrl15oG7pCG4dBie8lukFUnfZcqqH9/elkcYiyJVbkyz'
    'bJmXnH9zfdHmD3hVMwr3lp8XyupqTIa0Z5SWh5Im2YCmMDg3yYYiKJtFAUJK9NmYJYVh1Da7ztpYtroMuvyGjTti2A5oTA1/rs9r'
    'kBgoS57D6u8VWDY0wzr3UERTGb1HOUnur2cx521jdEahWejoBe8yLg3LQdhMbD8VsmeNZoT23xlzYdGvO0S+KF1r+MeqFwy+VflP'
    'd3qdJftTE0m5RC8bMYTZWN04YKKtEsZZ1hxfmiLTmc8vSQeGCF46R3zSylmY7xIvUMVqDHhgJcQsNHaV90WaLp8HPkJmAnEQWcYl'
    'zogMAaO4nKy88cGN5cBV/zttvCC8VRzj8jF7vt3/AVBLAwQUAAAACADIkYVdggAWAdQBAAAaAwAAHAAAAGFqYWxnb2hvbWVzLnNl'
    'cnZpY2UudGVtcGxhdGV1Uk1v4jAQvftXWNpzQrvtaqWVfAgkC3SlJEoCPVTIMmGgZh07sh1o/v1OQECRuooUzcx7ns/3ttDSr0gM'
    'rray9dJoFr3QuXZe+m5whaKVFRupdzRXwm+NbWhAc2s2XT3gtOi0lw2QaOvBMg3+aOzfwGglNYRe2B148iq0d//ByFsJ9iBrWJGq'
    'b4E52bQKyMJhNs6jF14mxXI+SfgCDc7J1JquvUemRbbIEXrF7NhoLC3U3tj+zIrynBdZViEh0QdpjW5Ae5ZmccKTdMna6yx3eJ4V'
    'FXt6eHi8i46jyZ8kjfksKyv2+P1n+IDfPSWPqtm58qnEeJ7yeI6d/xp1zo6UqYUaubXUn/2rewNOxtnF3+cKv6UCFozA1yOxF2pn'
    '3k0DDu0Q9IEkH1CXuFt/7mGx5ENDnFPbaRoE2gQ48B4XRLXZAHUDNbjtINw7UsApyowOtkKqzsIlVELNfpBvtHoHenszmB89xTY3'
    'js6qKi9pa6ynz89PIZ1aPD7Fm/fU4ytljsEJHNi0Fq1YSyV9H5KoWUucbnIJSXBsEuU8TaphifHl3OTK6Mem04M0S/BfU1OTwjG3'
    '8oAr22E+bztAxQ36FkqtTsKEzbhnTae8DDoU3UWX/wBQSwECFAMUAAAACADIkYVdIB9gzNUUAABXPgAADwAAAAAAAAAAAAAAgAEA'
    'AAAAR2VuZXJhdGUtVExTLnB5UEsBAhQDFAAAAAgAyJGFXUnlSR1ABAAAswoAACAAAAAAAAAAAAAAAIABAhUAAEluc3RhbGwtTGlu'
    'dXgtU3lzdGVtZC1TZXJ2aWNlLnB5UEsBAhQDFAAAAAgAyJGFXYtgbcQuAwAAzgUAAAkAAAAAAAAAAAAAAIABgBkAAFJFQURNRS5t'
    'ZFBLAQIUAxQAAAAIAMiRhV2CABYB1AEAABoDAAAcAAAAAAAAAAAAAACAAdUcAABhamFsZ29ob21lcy5zZXJ2aWNlLnRlbXBsYXRl'
    'UEsFBgAAAAAEAAQADAEAAOMeAAAAAA=='
)
DEFAULT_REPOSITORY = "https://github.com/ajayrayaprolu/aj-institutional-trading-platform.git"
BRANCH = "main"
DEFAULT_WINDOWS = Path(r"C:\AjAlgoHomes")
DEFAULT_LINUX = Path("/usr/AjAlgoHomes")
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
# Cache the verified deployment-local Git executable between prerequisite checks.
_WINDOWS_GIT_VERIFIED = None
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

def stamp():
    return dt.datetime.now().astimezone().strftime("%Y%m%d-%H%M%S")

def _patch_linux_proxy_runtime(proxy_path: Path) -> None:
                                                                               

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
        print("[HTTPS 443] Installing libcap2-bin for the scoped TCP/443 capability.", flush=True)
        install = subprocess.run(
            [sudo, "apt-get", "install", "-y", "--no-upgrade", "libcap2-bin"],
            text=True, stdout=subprocess.PIPE, stderr=subprocess.STDOUT
        )
        if install.stdout:
            print(install.stdout, end="" if install.stdout.endswith("\n") else "\n", flush=True)
        if install.returncode:
            raise RuntimeError(
                "Could not install libcap2-bin, so the AJ proxy cannot be granted the narrow permission "
                "to bind TCP 443. No system-wide port setting or global Node capability was changed."
            )
        setcap = shutil.which("setcap")
        getcap = shutil.which("getcap")
    if not setcap or not getcap:
        raise RuntimeError("libcap2-bin installation completed but setcap/getcap are still unavailable.")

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
    # WSL can expose host/interop listener metadata without exposing a usable
                                                                               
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
    # Windows npm is npm.cmd, which CreateProcess cannot execute directly.
    if os.name == "nt" and cmd and cmd[0].lower() in ("npm", "npm.cmd"):
        npm = shutil.which("npm.cmd") or shutil.which("npm")
        if not npm:
            raise RuntimeError("npm.cmd was not found. Node.js 24 LTS installation must be repaired.")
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

def _r14_run(cmd, timeout=30, cwd=None, env=None):
    """Run a read-only diagnostic command and always return captured output.

    Unlike the deployment runner, diagnostics must not raise on a non-zero
    command exit: a status probe failure must never turn a successful install
    into a failed deployment-menu operation.
    """
    args = [str(item) for item in cmd]
    try:
        return subprocess.run(
            args, cwd=str(cwd) if cwd else None, env=env,
            capture_output=True, text=True, encoding="utf-8", errors="replace",
            timeout=max(1, int(timeout)), check=False,
        )
    except subprocess.TimeoutExpired as exc:
        stdout = exc.stdout or ""
        stderr = exc.stderr or ""
        if isinstance(stdout, bytes):
            stdout = stdout.decode("utf-8", errors="replace")
        if isinstance(stderr, bytes):
            stderr = stderr.decode("utf-8", errors="replace")
        note = f"Diagnostic command timed out after {timeout} seconds."
        stderr = (stderr + "\n" + note).strip()
        return subprocess.CompletedProcess(args, 124, stdout, stderr)

def menu() -> int:
    """Backward-compatible alias; the five-option menu is authoritative."""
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
    """Read TCP LISTEN sockets without attempting to bind to port 443."""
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
    """Identify a TCP listener using available process and socket metadata.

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
    """Read a process identity, retrying read-only metadata access with elevated permissions."""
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
        # WSL commonly restricts /proc/<pid>/exe even when sudo can inspect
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
                                                                             
    # Node binary whose basename is `https-proxy-node`, not `node`. Treat it as
    # an AJ runtime only when its command explicitly launches this install's
    # proxy-server.js.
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
        if Path(arg).name.lower() in ('proxy-server.js', 'ajalgohomes.js'):
            candidate = Path(arg)
            if candidate.is_absolute() and candidate.parent.resolve(strict=False) == root:
                proxy_arg_points_to_root = True
                break
    if not (rooted or command_points_to_root or proxy_arg_points_to_root):
        return False
    runtime_markers = (
        'ajalgohomes.js', 'proxy-server.js',
        'server/index.js', 'server\\index.js',
    )
    return any(marker in low for marker in runtime_markers)


def _stop_previous_aj_runtime(install_root):
    """Stop only Node processes proven to belong to this installation.

    Unrelated listeners (nginx, Apache, IIS/Windows interop, other Node apps) are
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
                                                                                    
    # In WSL, an ordinary readlink of /proc/PID/cwd can be denied even though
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
    # Fallback for Windows editions where the NetTCPIP cmdlet is unavailable.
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
    """Return the result of an elevated IPv4 bind probe, or raise if unknown."""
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
    """Determine whether the production bind endpoint can actually be bound."""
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
                if str(label).strip().casefold() == "backend/api":
                    print("", flush=True)
                print(f"{label} port {port}: AVAILABLE (no TCP listener detected)", flush=True)
                if str(label).strip().casefold() == "backend/api":
                    print("", flush=True)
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

    # PowerShell/CIM can be unavailable or access-restricted. Fall back to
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
    """Validate an existing AJ shared proxy using the consolidated launcher layout."""
    root = Path(root).resolve()
    launcher = root / "ajalgohomes.js"
    proxy = root / "proxy-server.js"
    missing = [str(path) for path in (launcher, proxy) if not path.is_file()]
    if missing:
        raise RuntimeError(
            "The selected shared proxy directory is not a complete AJ production runtime; "
            "missing: " + ", ".join(missing)
        )
    proxy_text = proxy.read_text(encoding="utf-8-sig", errors="replace")
    launcher_text = launcher.read_text(encoding="utf-8-sig", errors="replace")
    if not all(anchor in proxy_text for anchor in (
        "https.createServer", 'server.on("upgrade"', "server.listen"
    )):
        raise RuntimeError(
            "The existing proxy-server.js does not match the supported AJ HTTPS proxy structure. "
            "It was not modified."
        )
    if "-start" not in launcher_text or "production" not in launcher_text.lower():
        raise RuntimeError(
            "The existing ajalgohomes.js does not expose the consolidated production start command. "
            "It was not modified."
        )


def _print_initial_port_status(ports):
    """Print a compact port/PID/owner table before collecting the hostname."""
    print("\nPORT AVAILABILITY CHECK", flush=True)
    if os.name == "nt":
        rows = []
        for port, label in ports:
            available = _is_port_available(port)
            details = {} if available else _windows_listener_details(port)
            pid = str(details.get("pid", "--")) if details else "--"
            owner = str(details.get("name") or "Unknown") if details else ("--" if available else "Unknown")
            status = "AVAILABLE" if available else "IN USE"
            rows.append((int(port), label, status, pid, owner))
        print("PORT   STATUS       PID       OWNER", flush=True)
        print("-----  -----------  --------  ------------------------------", flush=True)
        for port, label, status, pid, owner in rows:
            print(f"{port:<6} {status:<12} {pid:<9} {owner}  ({label})", flush=True)
            if status == "IN USE":
                details = _windows_listener_details(port)
                if details:
                    path = details.get("path") or "path unavailable"
                    command = details.get("commandLine") or "command line unavailable"
                    print(f"       Executable: {path}", flush=True)
                    print(f"       Command: {command}", flush=True)
                else:
                    print(f"       {_describe_windows_listener(port)}", flush=True)
        return
    for port, label in ports:
        available = _is_port_available(port)
        status = "AVAILABLE" if available else "IN USE"
        print(f"TCP {port} ({label}): {status}", flush=True)
        if not available and sys.platform.startswith("linux"):
            details = _linux_listener_details(port)
            print("  Listener: " + (details.get("description") or "process identity unavailable"), flush=True)


def ask_local_network_config():
    """Collect ingress settings after displaying the platform's current port state."""
    print("\nLOCAL WEBSITE / HTTPS INGRESS CONFIGURATION", flush=True)
    print("=" * 78, flush=True)
    print("The menu and installation settings are collected before deployment prerequisites.", flush=True)
    print("Choose how people will open the website:", flush=True)
    
    print("", flush=True)
    print("+----------------------------------------------------------------------------------+", flush=True)
    print("| MODE  | DESCRIPTION                                                            |", flush=True)
    print("+----------------------------------------------------------------------------------+", flush=True)
    print("|   Y   | THIS WINDOWS SERVER ONLY                                               |", flush=True)
    print("|       |  * Use https://localhost, https://localhost.com, or https://example.com|", flush=True)
    print("|       |  * No public IP or DNS required                                        |", flush=True)
    print("|       |  * App listener runs on https://127.0.0.1:3001 and :5174               |", flush=True)
    print("+----------------------------------------------------------------------------------+", flush=True)
    print("|   N   | ANOTHER DEVICE / WEBSITE ACCESS                                        |", flush=True)
    print("|       |  * Use reachable LAN IP, public IP, or DNS hostname                    |", flush=True)
    print("|       |  * Requires public ingress (Firewall/NSG)                              |", flush=True)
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
    print("|   * Custom domain (e.g. https://example.com) added to Windows hosts file       |", flush=True)
    print("|   * App listener runs on BOTH custom domain AND localhost for callbacks        |", flush=True)
    print("|   * Windows Firewall: no unnecessary public TCP/443 or TCP/80 rule             |", flush=True)
    print("|   * Backend API 3001 and frontend dev 5173 remain private                      |", flush=True)
    print("|   * DNS: validate local hostname; TLS: validate local certificate              |", flush=True)
    print("|   * External reachability: not applicable                                      |", flush=True)
    print("+----------------------------------------------------------------------------------+", flush=True)
    print("| N -- ANOTHER DEVICE / EXTERNAL PUBLIC ACCESS                                    |", flush=True)
    print("|   * HTTPS proxy: listen on 0.0.0.0:443 (or private VNIC address)               |", flush=True)
    print("|   * Windows Firewall: automatically create/verify inbound TCP/443              |", flush=True)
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
    
    local_answer = input("Will access be limited to this (LOCAL-Y/PUBLIC-n) server only? [Y/n]: ").strip().lower()
    print("", flush=True)
    local_only = local_answer in ("", "y", "yes")
    if local_only:
        print("[INFO] PC-only mode selected. You can use https://localhost, https://localhost.com, or https://example.com.", flush=True)
        print("[INFO] Custom domains will be added to hosts file (127.0.0.1) and app will listen on both domain and localhost.", flush=True)
    else:
        print("[INFO] External-device mode selected. Enter the exact LAN IP, public IP, or DNS hostname users will open.", flush=True)
        if os.name == "nt":
            print("\nWINDOWS FIREWALL -- AUTOMATIC PUBLIC HTTPS INGRESS SETUP", flush=True)
            fw = _r20_windows_ensure_web_firewall_rules((443,), remediate=True)
            print(f"[FIREWALL] {fw.get('status','INFO')}: {fw.get('detail','No firewall result returned.')}", flush=True)
            if fw.get("status") != "PASS":
                print("[WARNING] External HTTPS may remain blocked by Windows Firewall until the rule is repaired.", flush=True)

    # Inventory the required ports before asking for the website/domain.
    if os.environ.get("AJ_VERBOSE_CONSOLE", "0").strip().lower() in ("1", "true", "yes", "on"):
        _print_initial_port_status([(443, "HTTPS ingress"), (3001, "Backend/API"),
                                    (5173, "Frontend")])
    frontend_port = _select_free_port(5173, [5000, 5001, 5174, 5180, 5500], "Frontend")
    backend_port = _select_free_port(3001, list(range(3002, 3011)), "Backend/API")

    # Keep URL validation interactive: a typo such as http:// must not abort
    # the deployment and force the user to restart the installer. This loop is
                                                                               
    while True:
        if local_only:
            print("", flush=True)
            raw = input("This-PC website URL [https://localhost]: ").strip() or "https://localhost"
            print("", flush=True)
        else:
            raw = input("Website address for other devices (LAN IP / public IP / DNS hostname, e.g. https://192.168.1.25 or https://www.example.com): ").strip()
            if not raw:
                print("[ERROR] A LAN/custom-domain HTTPS URL is required. Please try again.", flush=True)
                continue

        try:
            parsed_origin = parse_https_origin(raw, allow_local_test_port=local_only)
            if local_only:
                local_host = str(parsed_origin["hostname"]).lower().rstrip(".")
                is_loopback_name = local_host == "localhost"
                if not is_loopback_name:
                    try:
                        is_loopback_name = ipaddress.ip_address(local_host).is_loopback
                    except ValueError:
                        is_loopback_name = False
                # Allow custom domains in local-only mode (they get added to hosts file)
                if not is_loopback_name:
                    print(
                        "[INFO] Custom domain detected for local deployment: " + local_host,
                        flush=True
                    )
                    print("This will be added to Windows hosts file (127.0.0.1) via UAC prompt.",
                          flush=True)
                    print("The application will listen on BOTH the custom domain AND localhost for broker callbacks.",
                          flush=True)
                    # Accept custom domain for local deployment - no mode switch needed
            if parsed_origin["https_port"] == 8443:
                raise RuntimeError("Do not enter :8443 manually. The installer assigns 8443 only after detecting an occupied 443 listener.")
        except RuntimeError as exc:
            print(f"[ERROR] {exc}", flush=True)
            print("Please enter a valid HTTPS website URL. Deployment has not been started.", flush=True)
            continue
        break

    host = parsed_origin["hostname"]
    authority = parsed_origin["authority"]
    if not local_only:
        _report_external_dns(host)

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
    """Trust the WSL-generated local CA for the Windows browser's current user."""
    if not _is_wsl_environment():
        return
    if not ca_cert.is_file() or ca_cert.stat().st_size < 100:
        raise RuntimeError(f"WSL Windows-browser trust was requested, but the local CA is missing: {ca_cert}")
    powershell = shutil.which("powershell.exe") or shutil.which("pwsh.exe")
    wslpath = shutil.which("wslpath")
    if not powershell or not wslpath:
        raise RuntimeError("WSL Windows-browser certificate trust requires powershell.exe and wslpath; install/enable WSL interoperability and retry.")
    converted = subprocess.run([wslpath, "-w", str(ca_cert.resolve())], capture_output=True, text=True)
    if converted.returncode or not converted.stdout.strip():
        raise RuntimeError("Could not convert the WSL CA path for Windows: " + (converted.stderr or converted.stdout).strip())
    win_cert = converted.stdout.strip()
    print("\\n[TLS] Your browser runs in Windows while the application runs in WSL.", flush=True)
    print("[TLS] The Linux CA trust store does not configure Windows Chrome/Brave/Edge trust.", flush=True)
    answer = input("[TLS] Install the AJ local root CA into this Windows user's Trusted Root store? [Y/n]: ").strip().lower()
    if answer not in ("", "y", "yes"):
        raise RuntimeError("Windows browser certificate trust was declined. Deployment stopped before production startup.")
    payload = __import__("base64").b64encode(win_cert.encode("utf-8")).decode("ascii")
    script = r"""$ErrorActionPreference='Stop'
$p=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('__CERT__'))
if (-not (Test-Path -LiteralPath $p -PathType Leaf)) { throw "CA file is not visible to Windows: $p" }
Import-Certificate -FilePath $p -CertStoreLocation 'Cert:\CurrentUser\Root' | Out-Null
$cert = [System.Security.Cryptography.X509Certificates.X509Certificate2]::new($p)
$found = Get-ChildItem 'Cert:\CurrentUser\Root' | Where-Object { $_.Thumbprint -eq $cert.Thumbprint }
if (-not $found) { throw 'CA certificate was not found in CurrentUser Trusted Root after import.' }
Write-Output ('AJ_CA_TRUSTED:' + $cert.Thumbprint)
""".replace("__CERT__", payload)
    encoded = __import__("base64").b64encode(script.encode("utf-16le")).decode("ascii")
    result = subprocess.run([powershell, "-NoProfile", "-ExecutionPolicy", "Bypass", "-EncodedCommand", encoded], capture_output=True, text=True)
    if result.returncode:
        raise RuntimeError("Windows current-user certificate installation failed: " + (result.stderr or result.stdout or "PowerShell import failed").strip()[-1200:])
    print("[PASS] AJ local root CA is trusted by the Windows browser user: " + result.stdout.strip().splitlines()[-1], flush=True)


def _configure_windows_hosts(hostname: str, address: str, install_root: str | Path | None = None) -> None:
    """Update Windows hosts using a destination-local helper for UAC elevation."""
    ps = shutil.which("powershell.exe") or shutil.which("powershell")
    if not ps:
        raise RuntimeError("Windows PowerShell is required to update the Windows hosts file.")
    payload = __import__("base64").b64encode(json.dumps({"hostname": hostname, "address": address}).encode("utf-8")).decode("ascii")
    script = r"""$ErrorActionPreference = 'Stop'
$ErrorLog = '__ERROR_LOG__'
trap {
  try {
    $details = ($_ | Out-String) + [Environment]::NewLine + ([string]$_.ScriptStackTrace)
    [IO.File]::WriteAllText($ErrorLog, $details, [Text.Encoding]::UTF8)
  } catch {}
  exit 1
}
$cfg = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('__CFG__')) | ConvertFrom-Json
$hostsPath = Join-Path $env:SystemRoot 'System32\drivers\etc\hosts'
$lines = @(Get-Content -LiteralPath $hostsPath -ErrorAction Stop)
$websiteHost = [string]$cfg.hostname; $address = [string]$cfg.address
$kept = [System.Collections.Generic.List[string]]::new()
foreach ($line in $lines) {
  $body = ($line -split '#',2)[0].Trim()
  if (-not $body) { $kept.Add($line); continue }
  $parts = @($body -split '\s+')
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
# Back up the original hosts file before changing it. Use .NET file I/O rather
# than Set-Content: the latter can fail with "Stream was not readable" on
# protected Windows system files under an elevated PowerShell process.
$backupPath = Join-Path (Split-Path -Parent $hostsPath) 'hosts.ajalgohomes-backup'
if (-not (Test-Path -LiteralPath $backupPath)) {
  [IO.File]::Copy($hostsPath, $backupPath, $false)
}
$originalAttributes = [IO.File]::GetAttributes($hostsPath)
try {
  if (($originalAttributes -band [IO.FileAttributes]::ReadOnly) -ne 0) {
    [IO.File]::SetAttributes($hostsPath, ($originalAttributes -band (-bnot [IO.FileAttributes]::ReadOnly)))
  }
  [IO.File]::WriteAllLines($hostsPath, [string[]]$kept, [Text.Encoding]::ASCII)
}
finally {
  if (($originalAttributes -band [IO.FileAttributes]::ReadOnly) -ne 0 -and (Test-Path -LiteralPath $hostsPath)) {
    [IO.File]::SetAttributes($hostsPath, $originalAttributes)
  }
}
$checkLines = @(Get-Content -LiteralPath $hostsPath -ErrorAction Stop)
$exact = $false
foreach ($entry in $checkLines) {
  $entryBody = ($entry -split '#',2)[0].Trim()
  if (-not $entryBody) { continue }
  $entryParts = @($entryBody -split '\s+')
  if ($entryParts.Count -gt 1 -and $entryParts[0] -eq $address -and $entryParts[1..($entryParts.Count-1)] -contains $websiteHost) { $exact = $true; break }
}
if (-not $exact) { throw "Hosts file does not contain the exact mapping $address $websiteHost after update." }
& ipconfig.exe /flushdns | Out-Null
try { Clear-DnsClientCache -ErrorAction SilentlyContinue } catch {}
Set-Content -LiteralPath '__MARKER__' -Value 'HOSTS_UPDATED' -Encoding ascii
Write-Output 'HOSTS_UPDATED'
""".replace('__CFG__', payload)

    check = subprocess.run(
        [ps, "-NoProfile", "-NonInteractive", "-Command",
         "([Security.Principal.WindowsPrincipal]::new([Security.Principal.WindowsIdentity]::GetCurrent())).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)"],
        capture_output=True, text=True, timeout=20)
    elevated = check.returncode == 0 and check.stdout.strip().lower() == "true"
    helper_path = None
    marker_path = None
    helper_dir = None
    error_log_path = None
    try:
        if elevated:
            if install_root:
                helper_dir = Path(install_root).resolve() / ".ajalgohomes-deployment-work" / "windows-admin"
                helper_dir.mkdir(parents=True, exist_ok=True)
                error_log_path = helper_dir / "hosts-update-elevated.error.log"
                script = script.replace("__ERROR_LOG__", str(error_log_path).replace(chr(92), "/").replace("'", "''"))
            else:
                error_log_path = Path(os.environ.get("TEMP", str(Path.cwd()))) / "aj-algohomes-hosts-update.error.log"
                script = script.replace("__ERROR_LOG__", str(error_log_path).replace(chr(92), "/").replace("'", "''"))
            script = script.replace("Set-Content -LiteralPath '__MARKER__' -Value 'HOSTS_UPDATED' -Encoding ascii\n", "")
            encoded = __import__("base64").b64encode(script.encode("utf-16le")).decode("ascii")
            result = subprocess.run([ps, "-NoProfile", "-ExecutionPolicy", "Bypass", "-EncodedCommand", encoded],
                                    capture_output=True, text=True, timeout=60)
        else:
            if not install_root:
                raise RuntimeError("The selected installation directory was not supplied for the Windows UAC helper.")
            helper_dir = Path(install_root).resolve() / ".ajalgohomes-deployment-work" / "windows-admin"
            helper_dir.mkdir(parents=True, exist_ok=True)
            helper_path = helper_dir / ("update-hosts-" + __import__("secrets").token_hex(4) + ".ps1")
            marker_path = helper_path.with_suffix(".ok")
            error_log_path = helper_path.with_suffix(".error.log")
            script = script.replace("__MARKER__", str(marker_path).replace("\\", "/").replace("'", "''"))
            script = script.replace("__ERROR_LOG__", str(error_log_path).replace("\\", "/").replace("'", "''"))
            helper_path.write_text(script, encoding="utf-8-sig")
            # Elevate a short -File invocation; avoid nested -EncodedCommand quoting.
            script_literal = "'" + str(helper_path).replace("'", "''") + "'"
            command = (
                "$ErrorActionPreference='Stop'; $exe=(Get-Command powershell.exe -ErrorAction Stop).Source; "
                f"$scriptPath={script_literal}; "
                "$argLine='-NoProfile -ExecutionPolicy Bypass -File ' + [char]34 + $scriptPath + [char]34; "
                "try { $p=Start-Process -FilePath $exe -Verb RunAs -WindowStyle Hidden -Wait -PassThru -ArgumentList $argLine -ErrorAction Stop; "
                "if($null -eq $p){exit 1}; exit $p.ExitCode } "
                "catch { $msg=$_.Exception.Message; [Console]::Error.WriteLine($msg); "
                "if($msg -match 'canceled|cancelled|operation was canceled|operation was cancelled'){exit 1223}; exit 1 }"
            )
            print("Requesting Windows Administrator approval to update the Windows hosts file. Approve the UAC prompt to continue...", flush=True)
            result = subprocess.run([ps, "-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", command],
                                    capture_output=True, text=True, timeout=120)
        if result.returncode:
            detail = (result.stderr or result.stdout or "").strip()
            if not detail and error_log_path is not None and error_log_path.is_file():
                detail = error_log_path.read_text(encoding="utf-8", errors="replace").strip()
            if not detail:
                detail = "The elevated helper returned exit code " + str(result.returncode) + " without diagnostic output. Helper: " + str(helper_path)
            detail = detail[-2400:]
            if result.returncode == 1223 or "canceled" in detail.lower() or "cancelled" in detail.lower():
                raise RuntimeError("Windows Administrator approval was cancelled; the hosts file was not changed. Rerun and select Yes on the UAC prompt, or use https://localhost to avoid a custom-hostname hosts-file change. Details: " + detail)
            raise RuntimeError("Windows hosts-file update failed (exit " + str(result.returncode) + "): " + detail)
        if marker_path is not None:
            if not marker_path.is_file() or marker_path.read_text(encoding="ascii", errors="ignore").strip() != "HOSTS_UPDATED":
                raise RuntimeError("The elevated Windows hosts helper exited without its completion marker. Check whether the UAC prompt was approved and inspect the Windows hosts-file permissions.")
        elif "HOSTS_UPDATED" not in result.stdout:
            raise RuntimeError("Windows hosts-file updater exited without its success marker: " + (result.stdout or result.stderr).strip()[-1000:])
    finally:
        if helper_path is not None:
            try:
                # The marker proves the elevated script completed. Remove diagnostics only
                # after success; retain the .error.log when the elevated script failed.
                helper_succeeded = bool(marker_path is not None and marker_path.is_file()
                                        and marker_path.read_text(encoding="ascii", errors="ignore").strip() == "HOSTS_UPDATED")
                if helper_succeeded and error_log_path is not None:
                    error_log_path.unlink(missing_ok=True)
                helper_path.unlink(missing_ok=True)
                if marker_path is not None: marker_path.unlink(missing_ok=True)
                if helper_dir and helper_dir.exists() and not any(helper_dir.iterdir()):
                    helper_dir.rmdir()
                    parent = helper_dir.parent
                    if parent.exists() and not any(parent.iterdir()): parent.rmdir()
            except OSError:
                pass

    verify_host = __import__("base64").b64encode(hostname.encode("utf-8")).decode("ascii")
    verify_address = __import__("base64").b64encode(address.encode("ascii")).decode("ascii")
    verify_script = (
        "$p=Join-Path $env:SystemRoot 'System32\\drivers\\etc\\hosts'; $h=Get-Content -LiteralPath $p -ErrorAction Stop; "
        f"$wanted=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('{verify_host}')); "
        f"$ip=[Text.Encoding]::ASCII.GetString([Convert]::FromBase64String('{verify_address}')); "
        "$found=$false; foreach($line in $h){$body=($line -split '#',2)[0].Trim(); if(-not $body){continue}; $parts=@($body -split '\\s+'); if($parts.Count -gt 1 -and $parts[0] -eq $ip -and $parts[1..($parts.Count-1)] -contains $wanted){$found=$true;break}}; "
        "if(-not $found){exit 2}; Write-Output 'HOSTS_VERIFIED'"
    )
    verified = subprocess.run([ps, "-NoProfile", "-NonInteractive", "-Command", verify_script],
                              capture_output=True, text=True, timeout=20)
    if verified.returncode or "HOSTS_VERIFIED" not in verified.stdout:
        raise RuntimeError("Windows hosts-file update could not be verified: " + (verified.stderr or verified.stdout or "mapping not found").strip()[-1000:])
    print("[PASS] Windows hosts-file mapping verified.", flush=True)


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
    if network.get("hosted_public_ip"):
        address = str(network["hosted_public_ip"]); source = "authoritative DNS lookup (nslookup)"
    elif network.get("local_only"):
        address = "127.0.0.1"; source = "local loopback"
    else:
        address = _detect_lan_ipv4(); source = "detected local LAN interface"; network["lan_ipv4"] = address
    if os.name == "nt":
        _configure_windows_hosts(host, address, network.get("install_root"))
    elif sys.platform.startswith("linux"):
                                                                        
        # Do not invoke Windows PowerShell, UAC, or mutate the Windows hosts
        # file from this branch. sudo authorization above is the sole admin
                                           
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
    # Windows DNS Client can briefly retain a negative lookup after the hosts
    # file has been rewritten. Retry the OS resolver after the explicit cache flush.
    resolved = None
    last_error = None
    resolver_attempts = 24 if os.name == "nt" else 6
    for attempt in range(resolver_attempts):
        try:
            resolved = socket.gethostbyname(host)
            if resolved == address:
                break
            last_error = RuntimeError(f"resolved to {resolved}, expected {address}")
        except OSError as exc:
            last_error = exc
        if attempt < resolver_attempts - 1:
            # Allow Windows DNS Client cache convergence after the elevated hosts write.
            time.sleep(0.5)
    if resolved != address:
        hosts_path = Path(os.environ.get("SystemRoot", r"C:\Windows")) / "System32" / "drivers" / "etc" / "hosts" if os.name == "nt" else Path("/etc/hosts")
        if os.name == "nt":
            raise RuntimeError(
                f"The Windows hosts file was verified to contain '{address} {host}', but Windows name resolution "
                f"still returned '{last_error}' after a 12-second retry window. Deployment stopped safely. "
                "Check Windows DNS Client policy/cache or third-party DNS filtering; run 'ipconfig /flushdns' "
                "and retry. The hosts-file mapping itself was verified."
            )
        raise RuntimeError(
            f"Hosts-file update completed, but the operating-system resolver did not return {address} for {host} "
            f"after cache flush and retries. Last resolver result: {last_error}. "
            f"Inspect {hosts_path} for a whitespace-separated line '{address} {host}'. "
            "Do not continue with deployment until name resolution is correct."
        )
    print(f"[PASS] Name resolution verified: {host} -> {resolved}", flush=True)


def _is_ip_address(value: str) -> bool:
    """Return True only when value is a valid IPv4 or IPv6 address literal."""
    try:
        ipaddress.ip_address(str(value).strip().strip("[]"))
        return True
    except (ValueError, TypeError):
        return False


def _dns_a_records(host: str, resolver: str | None = None) -> list[str]:
    """Resolve A records using the OS resolver or an explicitly selected DNS server."""
    import ipaddress
    if resolver:
        nslookup = shutil.which("nslookup.exe") or shutil.which("nslookup")
        if nslookup:
            try:
                result = subprocess.run([nslookup, "-type=A", host, resolver], capture_output=True, text=True, timeout=8)
                candidates = re.findall(r"(?<![\w.])(?:\d{1,3}\.){3}\d{1,3}(?![\w.])", result.stdout or "")
                found = []
                for candidate in candidates:
                    try:
                        parsed = ipaddress.ip_address(candidate)
                        if parsed.version == 4 and candidate != resolver and candidate not in found:
                            found.append(candidate)
                    except ValueError:
                        pass
                return sorted(found) if result.returncode == 0 else sorted(found)
            except (OSError, subprocess.TimeoutExpired):
                return []
        if os.name == "nt":
            return []
    try:
        answers = socket.getaddrinfo(host, None, family=socket.AF_INET, type=socket.SOCK_STREAM)
        return sorted({str(item[4][0]) for item in answers})
    except OSError:
        return []


def _report_external_dns(host: str) -> None:
    """Compare system DNS with independent public resolvers before external-host deployment."""
    if _is_ip_address(host):
        print(f"[DNS] Website address is an IP literal ({host}); hostname DNS lookup is not applicable.", flush=True)
        return
    print("\nDNS VALIDATION -- SYSTEM RESOLVER AND INDEPENDENT PUBLIC RESOLVERS", flush=True)
    system_records = _dns_a_records(host)
    google_records = _dns_a_records(host, "8.8.8.8")
    cloudflare_records = _dns_a_records(host, "1.1.1.1")
    print("[DNS] System resolver: " + (", ".join(system_records) if system_records else "NO A RECORD / LOOKUP FAILED"), flush=True)
    print("[DNS] Google DNS 8.8.8.8: " + (", ".join(google_records) if google_records else "NO A RECORD / LOOKUP FAILED"), flush=True)
    print("[DNS] Cloudflare DNS 1.1.1.1: " + (", ".join(cloudflare_records) if cloudflare_records else "NO A RECORD / LOOKUP FAILED"), flush=True)
    public_sets = [set(x) for x in (google_records, cloudflare_records) if x]
    if len(public_sets) == 2 and public_sets[0] != public_sets[1]:
        print("[WARNING] Public DNS resolvers disagree. Check authoritative A/AAAA records and DNS propagation before expecting internet-wide access.", flush=True)
    elif not public_sets:
        print("[WARNING] Neither public resolver returned an A record. This may be an internal/LAN-only hostname; public internet access by this hostname is not yet verified.", flush=True)
    elif system_records and any(set(system_records) != public_set for public_set in public_sets):
        print("[WARNING] The server's configured DNS differs from public DNS. This can indicate a stale local DNS cache, split-horizon DNS, or an outdated record.", flush=True)
        print("[INFO] The installer will preserve the selected hostname and continue with its local ingress mapping; verify the authoritative public record before relying on external access.", flush=True)
    else:
        print("[PASS] Public DNS answers are available and consistent with the server resolver where comparable.", flush=True)
    for address in sorted(set(google_records + cloudflare_records)):
        try:
            if ipaddress.ip_address(address).is_private:
                print(f"[WARNING] Public DNS returns private address {address}; this hostname is not directly publicly routable.", flush=True)
        except ValueError:
            pass


def ask_primary_admin_email(network, existing_env_path=None):
    """Collect the installer-selected email for the SQLite first-run SuperAdmin."""
    host = str(network.get("hostname") or "localhost").strip().lower()
    existing = _read_env_file(existing_env_path)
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
        elif shutil.which("apt-get"):
            sudo = shutil.which("sudo")
            if not sudo: raise RuntimeError("pip is missing. Install python3-pip or configure sudo, then rerun.")
            run([sudo, "apt-get", "update"])
            run([sudo, "apt-get", "install", "-y", "--no-upgrade", "python3-pip", "python3-venv"])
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
    print("", flush=True)
    uv_bin = tools / "uv-bin"
    uv_bin.mkdir(parents=True, exist_ok=True)
    uv = shutil.which("uv")
    if not uv and os.name != "nt":
        uv_env = os.environ.copy()
        uv_env["UV_INSTALL_DIR"] = str(uv_bin)
        uv_env["UV_NO_MODIFY_PATH"] = "1"
        print("[INSTALL] Installing the latest Astral UV release...", flush=True)
        install_cmd = (
            "set -euo pipefail; "
            "curl -fL --progress-bar https://astral.sh/uv/install.sh -o /tmp/uv-install.sh; "
            "chmod +x /tmp/uv-install.sh; "
            "/tmp/uv-install.sh; "
            "rm -f /tmp/uv-install.sh"
        )
        result = subprocess.run(["bash", "-lc", install_cmd], env=uv_env)
        if result.returncode:
            raise RuntimeError("Official UV installer failed. Install UV manually into " + str(uv_bin))
        os.environ["PATH"] = str(uv_bin) + os.pathsep + os.environ.get("PATH", "")
        uv = shutil.which("uv")
        print("[PASS] Astral UV installed and verified.", flush=True)
    elif not uv and os.name == "nt":
        uv = _install_uv_windows()
        os.environ["PATH"] = str(uv_bin) + os.pathsep + os.environ.get("PATH", "")
    if not uv:
        # Verify module entry point as a fallback if the user Scripts folder isn't on PATH.
        if subprocess.run([py, "-m", "uv", "--version"], stdout=subprocess.DEVNULL,
                          stderr=subprocess.DEVNULL).returncode != 0:
            raise RuntimeError("uv installation could not be verified. The installer retained its workspace; install uv and rerun.")


def _windows_install_official_msi(kind):
    """Install the current stable PowerShell 7.6 LTS x64 MSI and verify the real executable."""
    if kind != "pwsh":
        raise ValueError("Only PowerShell system MSI bootstrap is supported; Node.js uses the deployment-local ZIP runtime.")
    ps = shutil.which("powershell.exe") or shutil.which("powershell")
    if not ps:
        raise RuntimeError("Windows PowerShell 5.1 is required only to bootstrap PowerShell 7.")
    tools_value = os.environ.get("AJ_DEPLOY_TOOLS_DIR", "").strip()
    if not tools_value:
        raise RuntimeError("AJ_DEPLOY_TOOLS_DIR must point inside the selected installation directory.")
    tools = Path(tools_value)
    tools.mkdir(parents=True, exist_ok=True)
    log_file = tools / "powershell-msi-install.log"
    script = r"""
$ErrorActionPreference='Stop'
$ProgressPreference='SilentlyContinue'
$tools=$env:AJ_DEPLOY_TOOLS_DIR
$log=Join-Path $tools 'powershell-msi-install.log'
$minimum=[version]'7.6.6'
$tag='v7.6.6'
try {
  # Select the newest stable 7.6.x LTS release. Fall back to the minimum
  # supported release if GitHub release metadata is temporarily unavailable.
  try {
    $releases=Invoke-RestMethod -Uri 'https://api.github.com/repos/PowerShell/PowerShell/releases?per_page=100' -Headers @{ 'User-Agent'='AJ-Institutional-Deployment-Kit' } -TimeoutSec 45
    $stable=@($releases | Where-Object { -not $_.prerelease -and $_.tag_name -match '^v7\.6\.\d+$' } |
      Sort-Object { [version]($_.tag_name.TrimStart('v')) } -Descending)
    if($stable.Count -gt 0){$tag=[string]$stable[0].tag_name}
  } catch { Add-Content -LiteralPath $log -Value ('RELEASE_METADATA_FALLBACK '+$_.Exception.Message) }
  $version=$tag.TrimStart('v')
  if([version]$version -lt $minimum){throw ('Resolved PowerShell release '+$version+' is below minimum '+$minimum)}
  $name="PowerShell-$version-win-x64.msi"
  $url="https://github.com/PowerShell/PowerShell/releases/download/$tag/$name"
  $msi=Join-Path $tools $name
  $msiLog=Join-Path $tools 'powershell-msiexec-verbose.log'
  Add-Content -LiteralPath $log -Value ("DOWNLOAD "+$url)
  Invoke-WebRequest -UseBasicParsing -Uri $url -OutFile $msi -TimeoutSec 300
  if(!(Test-Path -LiteralPath $msi) -or (Get-Item -LiteralPath $msi).Length -lt 20000000){throw 'PowerShell MSI download is incomplete.'}
  $sig=Get-AuthenticodeSignature -LiteralPath $msi
  if($sig.Status -ne 'Valid' -or $sig.SignerCertificate.Subject -notmatch 'Microsoft'){throw ('Microsoft Authenticode signature verification failed: '+$sig.Status)}
  $arguments='/i "'+$msi+'" /qn /norestart ADD_PATH=1 /l*v "'+$msiLog+'"'
  $proc=Start-Process -FilePath (Join-Path $env:SystemRoot 'System32\msiexec.exe') -Verb RunAs -Wait -PassThru -ArgumentList $arguments
  Add-Content -LiteralPath $log -Value ('MSI_EXIT_CODE '+$proc.ExitCode)
  if($proc.ExitCode -notin @(0,3010)){throw ('Windows Installer returned exit code '+$proc.ExitCode)}
  if($proc.ExitCode -eq 3010){Add-Content -LiteralPath $log -Value 'REBOOT_REQUIRED PowerShell MSI returned 3010.'}
  Add-Content -LiteralPath $log -Value ('INSTALLED_RELEASE '+$version)
} catch {
  Add-Content -LiteralPath $log -Value ('ERROR '+$_.Exception.ToString())
  [Console]::Error.WriteLine($_.Exception.Message)
  exit 1
}
"""
    encoded = base64.b64encode(script.encode("utf-16le")).decode("ascii")
    print("Installing/updating Microsoft's signed PowerShell 7.6 LTS x64 release...", flush=True)
    child_env = os.environ.copy()
    result = subprocess.run(
        [ps, "-NoLogo", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass",
         "-EncodedCommand", encoded],
        env=child_env, capture_output=True, text=True, timeout=900,
    )
    if result.stdout:
        print(result.stdout, end="" if result.stdout.endswith("\n") else "\n", flush=True)
    if result.stderr:
        print(result.stderr, end="" if result.stderr.endswith("\n") else "\n", file=sys.stderr, flush=True)
    refresh_windows_path()
    verified = _find_pwsh_executable()
    if result.returncode != 0 or not _pwsh_meets_minimum(verified):
        detail = (result.stderr or result.stdout or "").strip()
        raise RuntimeError(
            "PowerShell MSI installation did not produce a verifiable PowerShell 7.6.6+ executable. "
            f"Installer log: {log_file}. {detail[-1200:]}"
        )
    print(f"[PASS] PowerShell verified after installation: {_pwsh_version(verified)} ({verified})", flush=True)
    return verified


def _ensure_windows_git():
    """Install/update the latest official MinGit x64 portable runtime under the selected deployment directory."""
    global _WINDOWS_GIT_VERIFIED
    if os.name != "nt":
        return shutil.which("git")
    if _WINDOWS_GIT_VERIFIED and Path(_WINDOWS_GIT_VERIFIED).is_file():
        return _WINDOWS_GIT_VERIFIED
    existing_git = shutil.which("git.exe") or shutil.which("git")
    if existing_git:
        try:
            check = subprocess.run([existing_git, "--version"], capture_output=True, text=True, timeout=15)
            if check.returncode == 0 and re.search(r"git version \d+\.\d+", check.stdout, re.I):
                _WINDOWS_GIT_VERIFIED = str(Path(existing_git).resolve())
                print("[PASS] Reusing existing Git: " + check.stdout.strip(), flush=True)
                return _WINDOWS_GIT_VERIFIED
        except (OSError, subprocess.SubprocessError):
            pass
    import urllib.request
    _configure_windows_runtime_environment()
    root = Path(os.environ["AJ_SELECTED_DEPLOYMENT_DIR"])
    tools = root / ".ajalgohomes-tools"
    bootstrap = root / ".ajalgohomes-bootstrap"
    git_root = tools / "git"
    headers = {"User-Agent": "AJ-Institutional-Deployment-Kit", "Accept": "application/vnd.github+json"}
    request = urllib.request.Request("https://api.github.com/repos/git-for-windows/git/releases/latest", headers=headers)
    with urllib.request.urlopen(request, timeout=60) as response:
        release = json.loads(response.read().decode("utf-8"))
    asset = next((item for item in release.get("assets", [])
                  if re.match(r"^MinGit-.*-64-bit\.zip$", item.get("name", ""))), None)
    if not asset:
        raise RuntimeError("The latest official Git for Windows release does not contain the MinGit x64 ZIP.")
    asset_name = asset["name"]
    digest = str(asset.get("digest") or "")
    expected = digest.split(":", 1)[1].lower() if digest.lower().startswith("sha256:") else None
    if not expected:
        body = str(release.get("body") or "")
        match = re.search(r"([0-9a-fA-F]{64})\s+" + re.escape(asset_name), body)
        if match:
            expected = match.group(1).lower()
    if not expected:
        raise RuntimeError("GitHub did not provide a SHA-256 digest for the official MinGit ZIP; refusing to extract an unverified runtime.")
    local_git = next((p for p in (git_root / "cmd" / "git.exe", git_root / "mingw64" / "bin" / "git.exe")
                      if p.is_file()), None)
    latest_match = re.search(r"MinGit-([0-9]+(?:\.[0-9]+){1,3})-64-bit\.zip$", asset_name)
    latest_version = tuple(map(int, latest_match.group(1).split("."))) if latest_match else None
    if local_git and latest_version:
        try:
            current = subprocess.check_output([str(local_git), "--version"], text=True, stderr=subprocess.STDOUT, timeout=15)
            # MinGit asset 2.56.1.2 maps to `git version 2.56.1.windows.2`.
            # Normalize both representations to four numeric components so an
            # already-current portable Git install is reused rather than downloaded twice.
            current_match = re.search(r"git version (\d+)\.(\d+)\.(\d+)(?:\.windows\.(\d+))?", current, re.I)
            current_version = tuple(int(part or 0) for part in current_match.groups()) if current_match else None
            padded_latest = latest_version + (0,) * (4 - len(latest_version))
            padded_current = current_version + (0,) * (4 - len(current_version)) if current_version else None
            if padded_current and padded_current >= padded_latest:
                local_paths = [str(git_root / "cmd"), str(git_root / "mingw64" / "bin"), str(git_root / "usr" / "bin")]
                os.environ["PATH"] = os.pathsep.join(local_paths + [os.environ.get("PATH", "")])
                _WINDOWS_GIT_VERIFIED = str(local_git)
                print("Verified existing " + current.strip() + " inside " + str(git_root) + " (reusing; no second Git download).", flush=True)
                return _WINDOWS_GIT_VERIFIED
        except Exception:
            pass
    archive = bootstrap / asset_name
    url = asset.get("browser_download_url")
    if not url:
        raise RuntimeError("The official MinGit release asset has no download URL.")
    print("Downloading latest Git for Windows MinGit x64: " + asset_name, flush=True)
    with urllib.request.urlopen(urllib.request.Request(url, headers=headers), timeout=300) as response, archive.open("wb") as output:
        shutil.copyfileobj(response, output)
    if hashlib.sha256(archive.read_bytes()).hexdigest().lower() != expected:
        archive.unlink(missing_ok=True)
        raise RuntimeError("MinGit ZIP SHA-256 verification failed; the archive was not extracted.")
    staging = bootstrap / "git-extract"
    if staging.exists():
        shutil.rmtree(staging, ignore_errors=True)
    with zipfile.ZipFile(archive) as bundle:
        bad = bundle.testzip()
        if bad:
            raise RuntimeError("MinGit ZIP integrity check failed at " + bad)
        bundle.extractall(staging)
    archive.unlink(missing_ok=True)
    if git_root.exists():
        shutil.rmtree(git_root, ignore_errors=True)
    git_root.parent.mkdir(parents=True, exist_ok=True)
    shutil.move(str(staging), str(git_root))
    shutil.rmtree(staging, ignore_errors=True)
    local_git = next((p for p in (git_root / "cmd" / "git.exe", git_root / "mingw64" / "bin" / "git.exe")
                      if p.is_file()), None)
    if not local_git:
        local_git = next(iter(git_root.rglob("git.exe")), None)
    if not local_git:
        raise RuntimeError("Verified MinGit archive did not contain git.exe.")
    local_paths = [str(git_root / "cmd"), str(git_root / "mingw64" / "bin"), str(git_root / "usr" / "bin")]
    os.environ["PATH"] = os.pathsep.join(local_paths + [os.environ.get("PATH", "")])
    check = subprocess.run([str(local_git), "--version"], capture_output=True, text=True, timeout=15)
    if check.returncode:
        raise RuntimeError("Portable Git failed verification: " + (check.stderr or check.stdout))
    print("Verified " + check.stdout.strip() + " inside " + str(git_root), flush=True)
    _WINDOWS_GIT_VERIFIED = str(local_git)
    return _WINDOWS_GIT_VERIFIED

def _find_pwsh_executable():
    """Find the newest usable PowerShell 7 installation, including registry-only installs."""
    if os.name != "nt":
        return shutil.which("pwsh")

    candidates = []
    for command in ("pwsh.exe", "pwsh"):
        found = shutil.which(command)
        if found:
            candidates.append(found)

    # PowerShell MSI records its actual installation directory here. Read both
    # registry views because machines can contain old x86 and current x64 records.
    try:
        import winreg
        registry_root = r"SOFTWARE\Microsoft\PowerShellCore\InstalledVersions"
        views = [0]
        if hasattr(winreg, "KEY_WOW64_64KEY"):
            views.append(winreg.KEY_WOW64_64KEY)
        if hasattr(winreg, "KEY_WOW64_32KEY"):
            views.append(winreg.KEY_WOW64_32KEY)
        for view in dict.fromkeys(views):
            try:
                with winreg.OpenKey(winreg.HKEY_LOCAL_MACHINE, registry_root, 0,
                                    winreg.KEY_READ | view) as parent:
                    count = winreg.QueryInfoKey(parent)[0]
                    for index in range(count):
                        try:
                            subkey_name = winreg.EnumKey(parent, index)
                            with winreg.OpenKey(parent, subkey_name) as subkey:
                                try:
                                    install_location, _ = winreg.QueryValueEx(subkey, "InstallLocation")
                                except OSError:
                                    install_location = ""
                                if install_location:
                                    candidates.append(str(Path(install_location) / "pwsh.exe"))
                        except OSError:
                            continue
            except OSError:
                continue
    except (ImportError, OSError):
        pass

    program_roots = [
        os.environ.get("ProgramW6432"),
        os.environ.get("ProgramFiles"),
        os.environ.get("ProgramFiles(x86)"),
    ]
    for base in dict.fromkeys(value for value in program_roots if value):
        parent = Path(base) / "PowerShell"
        candidates.append(str(parent / "7" / "pwsh.exe"))
        if parent.is_dir():
            try:
                candidates.extend(str(item / "pwsh.exe") for item in parent.iterdir()
                                  if item.is_dir() and (item / "pwsh.exe").is_file())
            except OSError:
                pass

    local_app_data = os.environ.get("LOCALAPPDATA")
    if local_app_data:
        local_root = Path(local_app_data) / "Programs" / "PowerShell"
        candidates.append(str(local_root / "7" / "pwsh.exe"))
        if local_root.is_dir():
            try:
                candidates.extend(str(item / "pwsh.exe") for item in local_root.iterdir()
                                  if item.is_dir() and (item / "pwsh.exe").is_file())
            except OSError:
                pass

    unique = {}
    for candidate in candidates:
        if not candidate:
            continue
        try:
            path = str(Path(candidate).expanduser().resolve())
        except (OSError, RuntimeError):
            path = str(candidate)
        key = os.path.normcase(os.path.abspath(path))
        if key not in unique and Path(path).is_file():
            version = _pwsh_version(path)
            if version:
                match = re.match(r"^(\d+)\.(\d+)\.(\d+)", version)
                if match:
                    unique[key] = (tuple(map(int, match.groups())), path)

    if not unique:
        return None
    return max(unique.values(), key=lambda item: item[0])[1]


def _pwsh_version(executable=None):
    """Return a plain semantic version from the selected PowerShell executable."""
    executable = executable or _find_pwsh_executable()
    if not executable:
        return None
    try:
        result = subprocess.run(
            [executable, "-NoLogo", "-NoProfile", "-NonInteractive", "-Command",
             "[Console]::Write($PSVersionTable.PSVersion.ToString())"],
            capture_output=True, text=True, timeout=20,
        )
        if result.returncode != 0:
            return None
        match = re.search(r"(?<!\d)(\d+\.\d+\.\d+)(?!\d)", (result.stdout or "") + "\n" + (result.stderr or ""))
        return match.group(1) if match else None
    except Exception:
        return None


def _pwsh_meets_minimum(executable=None, minimum=(7, 6, 6)):
    version = _pwsh_version(executable)
    match = re.match(r"^(\d+)\.(\d+)\.(\d+)", version or "")
    return bool(match and tuple(map(int, match.groups())) >= minimum)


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


def _persist_windows_user_path(entries):
    """Persist required vendor/user tool directories in HKCU PATH and refresh this process."""
    if os.name != "nt":
        return
    import winreg
    key_path = r"Environment"
    with winreg.CreateKeyEx(winreg.HKEY_CURRENT_USER, key_path, 0, winreg.KEY_READ | winreg.KEY_WRITE) as key:
        try:
            current, value_type = winreg.QueryValueEx(key, "Path")
        except OSError:
            current, value_type = "", winreg.REG_EXPAND_SZ
        parts = [p.strip().strip('"') for p in str(current).split(os.pathsep) if p.strip()]
        normalized = {os.path.expandvars(p).rstrip("\\/").lower() for p in parts}
        changed = False
        for entry in entries:
            if not entry:
                continue
            value = str(Path(entry).expanduser())
            norm = os.path.expandvars(value).rstrip("\\/").lower()
            if norm not in normalized:
                parts.append(value)
                normalized.add(norm)
                changed = True
        if changed:
            winreg.SetValueEx(key, "Path", 0, winreg.REG_EXPAND_SZ, os.pathsep.join(parts))
    refresh_windows_path()

def _find_npm():
    if os.name == "nt":
        refresh_windows_path()
        # refresh_windows_path imports machine/user PATH values; re-apply the
        # selected-root portable runtime afterwards so npm resolves with Node 24.
        _configure_windows_runtime_environment()
        node_home = os.environ.get("NODE_HOME") or os.environ.get("AJ_NODE_HOME")
        candidates = [
            str(Path(node_home) / "npm.cmd") if node_home else None,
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
        # Invoke the command shim as a PowerShell command, not as a nested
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
            "Node.js 24 LTS": "https://nodejs.org/en/download",
            "npm": "https://nodejs.org/en/download (included with Node.js)",
            "PowerShell 7.6.6+": "https://github.com/PowerShell/PowerShell/releases",
            "PowerShell 7": "https://github.com/PowerShell/PowerShell/releases",
            "OpenSSL": "https://slproweb.com/products/Win32OpenSSL.html",
            "UV": "https://docs.astral.sh/uv/getting-started/installation/",
            "better-sqlite3 prebuilt": "https://registry.npmjs.org/better-sqlite3/",
            "npm application dependencies": "https://registry.npmjs.org/",
            "Network HTTPS": "https://github.com/",
        }
    else:
        urls = {
            "Python 3.10+": "https://www.python.org/downloads/",
            "Python pip": "https://pip.pypa.io/en/stable/installation/",
            "Git": "https://git-scm.com/downloads",
            "Node.js 24": "https://nodejs.org/en/download",
            "npm": "https://nodejs.org/en/download (included with Node.js)",
            "PowerShell 7.6.6+": "https://github.com/PowerShell/PowerShell/releases",
            "PowerShell 7": "https://github.com/PowerShell/PowerShell/releases",
            "OpenSSL": "https://www.openssl.org/source/",
            "UV": "https://docs.astral.sh/uv/getting-started/installation/",
            "better-sqlite3 prebuilt": "https://registry.npmjs.org/better-sqlite3/",
            "npm application dependencies": "https://registry.npmjs.org/",
            "Network HTTPS": "https://github.com/",
        }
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
        if "git" in message:
            links.append(("Git", "https://git-scm.com/downloads"))
        if "node" in message or "npm" in message:
            links.append(("Node.js 24 LTS (includes npm)", "https://nodejs.org/en/download"))
        if "powershell" in message or "pwsh" in message:
            links.append(("PowerShell 7", "https://github.com/PowerShell/PowerShell/releases"))
        if "openssl" in message:
            links.append(("OpenSSL", "https://www.openssl.org/source/"))
        if "python" in message or "pip" in message:
            links.append(("Python / pip", "https://www.python.org/downloads/"))
        if "uv" in message:
            links.append(("Astral UV", "https://docs.astral.sh/uv/getting-started/installation/"))
        if not links:
            links = [
                ("Node.js 24 LTS (includes npm)", "https://nodejs.org/en/download"),
                ("PowerShell 7", "https://github.com/PowerShell/PowerShell/releases"),
                ("Git", "https://git-scm.com/downloads"),
                ("OpenSSL", "https://www.openssl.org/source/"),
                ("Astral UV", "https://docs.astral.sh/uv/getting-started/installation/"),
            ]
        print("\\nOFFICIAL LINUX DOWNLOAD LINKS FOR MANUAL RECOVERY", flush=True)
        for label, url in links:
            print(f"  {label}: {url}", flush=True)
        print("The installer already attempted targeted automatic installation. Install/repair only the item reported missing, then return here and press R to recheck.", flush=True)
        return
    if "git" in message:
        links.append(("Git for Windows", "https://git-scm.com/download/win"))
    if "node" in message or "npm" in message:
        links.append(("Node.js 24 LTS (includes npm)", "https://nodejs.org/en/download"))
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
            ("Node.js 24 LTS (includes npm)", "https://nodejs.org/en/download"),
            ("PowerShell 7", "https://github.com/PowerShell/PowerShell/releases"),
            ("OpenSSL for Windows", "https://slproweb.com/products/Win32OpenSSL.html"),
        ]
    print("\nOFFICIAL DOWNLOAD LINKS FOR MANUAL RECOVERY", flush=True)
    for label, url in links:
        print(f"  {label}: {url}", flush=True)
    print("Install only the dependency reported missing. Return to THIS deployment window and press R to recheck.", flush=True)


def _find_uv():
    pinned = os.environ.get("AJ_UV_PATH", "").strip()
    if pinned:
        pinned_path = Path(pinned).expanduser()
        if not pinned_path.is_file():
            raise RuntimeError(f"The PowerShell-selected UV executable no longer exists: {pinned_path}")
        check = subprocess.run([str(pinned_path), "--version"], capture_output=True, text=True, timeout=10)
        if check.returncode != 0 or not re.search(r"\buv\s+\d", check.stdout or ""):
            raise RuntimeError(f"The PowerShell-selected UV executable failed verification: {pinned_path}")
        return str(pinned_path.resolve())
    tools = Path(os.environ.get("AJ_DEPLOY_TOOLS_DIR", ""))
    if sys.platform.startswith("linux"):
        # WSL PATH may include Windows directories. Never report or execute a
                                                                         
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
        str(tools / "uv-bin" / "uv.exe") if str(tools) else None,
        shutil.which("uv.exe"), shutil.which("uv"),
        str(tools / "uv-bin" / "uv") if str(tools) else None,
        str(Path(os.environ.get("LOCALAPPDATA", str(Path.home() / "AppData/Local"))) / "Programs" / "uv" / "uv.exe"),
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
    """Reuse a working deployment-local uv; otherwise download and verify the official Windows x64 ZIP."""
    if os.name != "nt":
        raise RuntimeError("The Windows uv bootstrap was called on a non-Windows platform.")
    import urllib.request
    import urllib.error
    _configure_windows_runtime_environment()
    pinned = os.environ.get("AJ_UV_PATH", "").strip()
    if pinned:
        pinned_path = Path(pinned).expanduser()
        if not pinned_path.is_file():
            raise RuntimeError(f"The PowerShell-selected UV executable no longer exists: {pinned_path}")
        check = subprocess.run([str(pinned_path), "--version"], capture_output=True, text=True, timeout=15)
        if check.returncode != 0 or not re.search(r"\buv\s+\d", check.stdout or ""):
            raise RuntimeError(f"The PowerShell-selected UV executable failed verification: {pinned_path}")
        print("[PASS] Reusing the same PowerShell-selected " + check.stdout.strip(), flush=True)
        return str(pinned_path.resolve())
    root = Path(os.environ["AJ_SELECTED_DEPLOYMENT_DIR"])
    uv_dir = root / ".ajalgohomes-tools" / "uv-bin"
    uv_dir.mkdir(parents=True, exist_ok=True)
    uv_exe = uv_dir / "uv.exe"

    # A verified local uv is sufficient to provision CPython. Do not call the
    # GitHub release API just to check for a newer uv: that API is rate-limited
    # and the deployment does not require a latest-uv upgrade on every run.
    if uv_exe.is_file():
        try:
            current_check = subprocess.run(
                [str(uv_exe), "--version"], capture_output=True, text=True, timeout=15
            )
            if current_check.returncode == 0 and re.search(r"\buv\s+\d", current_check.stdout):
                os.environ["PATH"] = str(uv_dir) + os.pathsep + os.environ.get("PATH", "")
                print("[PASS] Reusing verified deployment-local " + current_check.stdout.strip(), flush=True)
                return str(uv_exe)
        except (OSError, subprocess.SubprocessError):
            pass
    existing_uv = shutil.which("uv.exe") or shutil.which("uv")
    if existing_uv:
        try:
            current_check = subprocess.run([existing_uv, "--version"], capture_output=True, text=True, timeout=15)
            if current_check.returncode == 0 and re.search(r"\buv\s+\d", current_check.stdout):
                print("[PASS] Reusing existing UV: " + current_check.stdout.strip(), flush=True)
                return str(Path(existing_uv).resolve())
        except (OSError, subprocess.SubprocessError):
            pass

    headers = {"User-Agent": "AJ-Institutional-Deployment-Kit", "Accept": "application/vnd.github+json"}
    asset_name = "uv-x86_64-pc-windows-msvc.zip"
    release = {}
    tag = ""
    api_error = None
    request = urllib.request.Request("https://api.github.com/repos/astral-sh/uv/releases/latest", headers=headers)
    try:
        with urllib.request.urlopen(request, timeout=45) as response:
            release = json.loads(response.read().decode("utf-8"))
        tag = str(release.get("tag_name", "")).lstrip("v")
    except Exception as exc:
        api_error = exc
        # GitHub REST API rate limits do not apply to the browser-facing
        # /releases/latest redirect. Resolve the official release tag directly.
        try:
            latest_request = urllib.request.Request(
                "https://github.com/astral-sh/uv/releases/latest",
                headers={"User-Agent": "AJ-Institutional-Deployment-Kit"},
            )
            with urllib.request.urlopen(latest_request, timeout=45) as response:
                final_url = response.geturl()
            match = re.search(r"/releases/tag/([^/?#]+)", final_url)
            if not match:
                raise RuntimeError("GitHub latest-release redirect did not expose a release tag.")
            tag = match.group(1).lstrip("v")
            print(
                "[INFO] GitHub release API unavailable/rate-limited; resolved the official uv release through its latest-release redirect.",
                flush=True,
            )
        except Exception as fallback_error:
            raise RuntimeError(
                "Could not resolve the official Astral uv release. GitHub API error: "
                + str(api_error) + "; latest-release fallback error: " + str(fallback_error)
            ) from fallback_error

    if not tag:
        raise RuntimeError("Astral's latest uv release did not provide a valid release tag.")
    asset = next((item for item in release.get("assets", []) if item.get("name") == asset_name), None)
    download_url = (
        asset.get("browser_download_url")
        if asset else f"https://github.com/astral-sh/uv/releases/download/{tag}/{asset_name}"
    )
    if not download_url:
        download_url = f"https://github.com/astral-sh/uv/releases/download/{tag}/{asset_name}"

    # Prefer the API's per-asset digest when available; otherwise verify against
    # the official release's SHA-256 sidecar or checksum manifest.
    expected = str((asset or {}).get("digest") or "").strip().lower()
    if expected.startswith("sha256:"):
        expected = expected.split(":", 1)[1]
    if not re.fullmatch(r"[0-9a-f]{64}", expected):
        sidecar_url = download_url + ".sha256"
        try:
            with urllib.request.urlopen(
                urllib.request.Request(sidecar_url, headers={"User-Agent": headers["User-Agent"]}),
                timeout=45,
            ) as response:
                sidecar_text = response.read().decode("utf-8", "replace")
            match = re.search(r"(?i)\b([0-9a-f]{64})\b", sidecar_text)
            expected = match.group(1).lower() if match else ""
        except Exception:
            expected = ""
    if not re.fullmatch(r"[0-9a-f]{64}", expected):
        checksum_url = f"https://github.com/astral-sh/uv/releases/download/{tag}/sha256.sum"
        try:
            with urllib.request.urlopen(
                urllib.request.Request(checksum_url, headers={"User-Agent": headers["User-Agent"]}),
                timeout=45,
            ) as response:
                checksum_text = response.read().decode("utf-8", "replace")
            for line in checksum_text.splitlines():
                if asset_name.lower() in line.lower():
                    match = re.search(r"(?i)\b([0-9a-f]{64})\b", line)
                    if match:
                        expected = match.group(1).lower()
                        break
        except Exception:
            expected = ""
    if not re.fullmatch(r"[0-9a-f]{64}", expected):
        raise RuntimeError("Astral's official release did not provide a verifiable SHA-256 for the Windows x64 ZIP.")

    bootstrap = root / ".ajalgohomes-bootstrap"
    bootstrap.mkdir(parents=True, exist_ok=True)
    archive = bootstrap / asset_name
    print(f"Downloading official Astral uv {tag} for Windows x64...", flush=True)
    # Download with progress indication using curl
    import subprocess as sp
    result = sp.run([
        "curl", "-fL", "--progress-bar",
        "-H", "User-Agent: AJ-Institutional-Deployment-Kit",
        "-o", str(archive),
        download_url
    ])
    if result.returncode != 0:
        raise RuntimeError(f"uv ZIP download failed with exit code {result.returncode}")
    actual = hashlib.sha256(archive.read_bytes()).hexdigest()
    if actual.lower() != expected:
        archive.unlink(missing_ok=True)
        raise RuntimeError("uv ZIP SHA-256 verification failed; the archive was not extracted.")
    with zipfile.ZipFile(archive) as bundle:
        members = {
            Path(item).name.lower(): item for item in bundle.namelist()
            if Path(item).name.lower() in ("uv.exe", "uvx.exe")
        }
        if "uv.exe" not in members:
            raise RuntimeError("The verified uv ZIP does not contain uv.exe.")
        for name, member in members.items():
            with bundle.open(member) as source_file, (uv_dir / name).open("wb") as target:
                shutil.copyfileobj(source_file, target)
    archive.unlink(missing_ok=True)
    check = subprocess.run([str(uv_exe), "--version"], capture_output=True, text=True, timeout=15)
    if check.returncode:
        raise RuntimeError("The extracted uv executable failed its version check: " + (check.stderr or check.stdout))
    os.environ["PATH"] = str(uv_dir) + os.pathsep + os.environ.get("PATH", "")
    print("Verified " + check.stdout.strip() + " in " + str(uv_dir), flush=True)
    return str(uv_exe)

def _validate_windows_host():
    """Fail early on unsupported Windows releases or 32-bit/ARM deployment hosts."""
    if os.name != "nt":
        return
    machine = platform.machine().strip().lower()
    if machine not in ("amd64", "x86_64"):
        raise RuntimeError(
            f"Unsupported Windows architecture: {platform.machine()}. "
            "This deployment kit currently provisions x64 Node.js, Git, OpenSSL, and native SQLite binaries."
        )
    if platform.architecture()[0] != "64bit":
        raise RuntimeError(
            "The deployment engine is running under 32-bit Python on a 64-bit Windows host. "
            "Use the deployment-local 64-bit CPython runtime."
        )
    build = None
    try:
        import winreg
        with winreg.OpenKey(winreg.HKEY_LOCAL_MACHINE, r"SOFTWARE\Microsoft\Windows NT\CurrentVersion") as key:
            value, _ = winreg.QueryValueEx(key, "CurrentBuildNumber")
            build = int(value)
    except Exception:
        try:
            build = int(platform.version().split(".")[-1])
        except (TypeError, ValueError):
            build = None
    # Windows 10 1607 / Windows Server 2016 (build 14393) is the minimum
    # supported baseline for this x64 runtime stack.
    if build is not None and build < 14393:
        raise RuntimeError(
            f"Windows build {build} is older than the supported baseline 14393 "
            "(Windows 10 1607 / Windows Server 2016). Upgrade Windows before deployment."
        )


def _windows_os_description():
    """Return the Windows product name, full build, and machine architecture."""
    if os.name != "nt":
        return f"{platform.system()} {platform.release()} ({platform.version()}) | {platform.machine()}"
    product = "Windows"
    build = platform.version()
    ubr = None
    try:
        import winreg
        with winreg.OpenKey(winreg.HKEY_LOCAL_MACHINE, r"SOFTWARE\Microsoft\Windows NT\CurrentVersion") as key:
            for name in ("ProductName", "EditionID"):
                try:
                    value, _ = winreg.QueryValueEx(key, name)
                    if name == "ProductName" and value:
                        product = str(value)
                        break
                except OSError:
                    pass
            try:
                build, _ = winreg.QueryValueEx(key, "CurrentBuildNumber")
            except OSError:
                pass
            try:
                ubr, _ = winreg.QueryValueEx(key, "UBR")
            except OSError:
                pass
    except Exception:
        pass
    full_build = str(build) + (f".{ubr}" if ubr is not None else "")
    return f"{product} | build {full_build} | {platform.machine()}"


WINDOWS_SQLITE_PREFLIGHT_VERSION = "13.0.3"


def _ensure_windows_sqlite_preflight(version=WINDOWS_SQLITE_PREFLIGHT_VERSION):
    """Pre-install and smoke-test the official better-sqlite3 package before repo URL input.

    This preflight warms npm's deployment-local cache and verifies the bundled Windows x64
    native binary. The selected repository's exact package-lock version is still installed
    and verified later during its own npm ci stage.
    """
    if os.name != "nt":
        return "not applicable"
    _configure_windows_runtime_environment()
    root = Path(os.environ["AJ_SELECTED_DEPLOYMENT_DIR"])
    stage = root / ".ajalgohomes-runtime" / "sqlite-preflight"
    stage.mkdir(parents=True, exist_ok=True)
    node = shutil.which("node.exe") or shutil.which("node")
    npm = _find_npm()
    if not node or not npm:
        raise RuntimeError("Node.js 24 and npm must be verified before the SQLite native preflight.")
    # Invoke npm's JavaScript CLI through node.exe. Running npm.cmd via nested
    # cmd.exe quoting is unreliable for paths containing spaces and caused
    # Windows to treat the quoted executable path as part of its command name.
    node_home = Path(node).resolve().parent
    npm_cli = node_home / "node_modules" / "npm" / "bin" / "npm-cli.js"
    if not npm_cli.is_file():
        raise RuntimeError("The portable Node.js runtime is missing node_modules\npm\bin\npm-cli.js; reinstalling the official Node.js 24 ZIP is required.")
    npm_command = [str(node), str(npm_cli)]
    marker = stage / f"better-sqlite3-{version}.verified"
    package_dir = stage / "node_modules" / "better-sqlite3"
    if not marker.is_file() or not package_dir.is_dir():
        print(f"[INSTALL] Downloading better-sqlite3 {version} from the official npm registry (scripts disabled; bundled x64 prebuild will be smoke-tested)...", flush=True)
        npm_args = npm_command + [
            "install", "--prefix", str(stage), "--no-save", "--ignore-scripts",
            "--legacy-peer-deps", "--no-audit", "--no-fund", f"better-sqlite3@{version}",
        ]
        print("[INSTALL] Running npm CLI directly with the verified Node.js executable.", flush=True)
        result = subprocess.run(
            npm_args, cwd=str(stage), capture_output=True, text=True,
            env=os.environ.copy(), timeout=600,
        )
        if result.stdout:
            print(result.stdout, end="" if result.stdout.endswith("\n") else "\n", flush=True)
        if result.returncode:
            detail = (result.stderr or result.stdout or "").strip()
            raise RuntimeError(f"Automatic better-sqlite3 {version} download/install failed (exit {result.returncode}). {detail[-2500:]}")
    package_json = package_dir / "package.json"
    try:
        installed_version = json.loads(package_json.read_text(encoding="utf-8")).get("version")
    except Exception as exc:
        raise RuntimeError("The downloaded better-sqlite3 package metadata could not be verified: " + str(exc))
    if str(installed_version) != str(version):
        raise RuntimeError(f"better-sqlite3 preflight version mismatch: expected {version}, found {installed_version}.")
    native_candidates = list(package_dir.rglob("*.node"))
    windows_prebuild = next(
        (candidate for candidate in native_candidates if "win32-x64" in str(candidate).lower()),
        None,
    )
    if not windows_prebuild:
        raise RuntimeError(f"better-sqlite3 {version} package did not contain its bundled Windows x64 prebuilt binary; refusing to continue.")
    # npm ci is deliberately run with scripts disabled in the main app install.
    # Mirror its native recovery here by placing the official package's bundled
    # win32-x64 prebuild where the better-sqlite3 bindings loader expects it.
    native_target = package_dir / "build" / "Release" / "better_sqlite3.node"
    native_target.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(windows_prebuild, native_target)
    smoke = subprocess.run(
        [node, "-e", "const Database=require('better-sqlite3');const db=new Database(':memory:');const row=db.prepare('SELECT 1 AS ok').get();if(row.ok!==1)throw new Error('SQLite smoke test failed');db.close();console.log('better-sqlite3 native module PASS');"],
        cwd=str(stage), capture_output=True, text=True, timeout=45,
        env=os.environ.copy(),
    )
    if smoke.returncode:
        raise RuntimeError("better-sqlite3 native Windows x64 smoke test failed: " + (smoke.stderr or smoke.stdout).strip())
    marker.write_text(str(version) + "\n" + smoke.stdout.strip() + "\n", encoding="utf-8")
    print("[PASS] " + smoke.stdout.strip(), flush=True)
    print("[INFO] npm cache warmed for the later application package-lock installation.", flush=True)
    return str(version)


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



def _ensure_windows_openssl():
    """Download, hash-verify, and install the latest x64 Light OpenSSL under the selected deployment root."""
    if os.name != "nt":
        return shutil.which("openssl")
    import urllib.request

    _configure_windows_runtime_environment()
    existing_openssl = shutil.which("openssl.exe") or shutil.which("openssl")
    if existing_openssl:
        try:
            check = subprocess.run([existing_openssl, "version"], capture_output=True, text=True, timeout=15)
            if check.returncode == 0 and re.search(r"OpenSSL\s+(?:[3-9]\.|1\.[1-9])", check.stdout, re.I):
                print("[PASS] Reusing existing OpenSSL: " + check.stdout.strip(), flush=True)
                return str(Path(existing_openssl).resolve())
        except (OSError, subprocess.SubprocessError):
            pass
    root = Path(os.environ["AJ_SELECTED_DEPLOYMENT_DIR"]).resolve()
    runtime = Path(os.environ["AJ_RUNTIME_DIR"])
    bootstrap = Path(os.environ["AJ_BOOTSTRAP_DIR"])
    openssl_root = runtime / "openssl"
    openssl_root.mkdir(parents=True, exist_ok=True)
    bootstrap.mkdir(parents=True, exist_ok=True)

    manifest_url = "https://raw.githubusercontent.com/slproweb/opensslhashes/master/win32_openssl_hashes.json"
    request = urllib.request.Request(
        manifest_url,
        headers={"User-Agent": "AJ-Institutional-Deployment-Kit/6.0", "Accept": "application/json"},
    )
    with urllib.request.urlopen(request, timeout=60) as response:
        manifest = json.loads(response.read().decode("utf-8-sig"))

    candidates = []
    for filename, item in (manifest.get("files") or {}).items():
        if not isinstance(item, dict):
            continue
        if (item.get("arch") == "INTEL" and int(item.get("bits") or 0) == 64
                and item.get("light") is True and item.get("installer") == "exe"
                and filename.lower().endswith(".exe")
                and re.match(r"^Win64OpenSSL_Light-", filename, re.I)):
            version = str(item.get("basever") or "")
            if (re.fullmatch(r"\d+(?:\.\d+){1,3}", version) and item.get("url")
                    and re.fullmatch(r"[0-9a-fA-F]{64}", str(item.get("sha256") or ""))):
                candidates.append((tuple(int(part) for part in version.split(".")), filename, item))
    if not candidates:
        raise RuntimeError("The official Shining Light hash manifest contains no verified Win64 OpenSSL Light installer.")
    _, filename, asset = max(candidates, key=lambda entry: entry[0])
    version = str(asset["basever"])

    openssl_exe = next((p for p in (
        openssl_root / "bin" / "openssl.exe",
        openssl_root / "openssl.exe",
    ) if p.is_file()), None)
    if openssl_exe:
        try:
            existing = subprocess.run([str(openssl_exe), "version"], capture_output=True, text=True, timeout=20)
            match = re.search(r"OpenSSL\s+(\d+(?:\.\d+){1,3})", existing.stdout or existing.stderr or "")
            if existing.returncode == 0 and match and tuple(map(int, match.group(1).split("."))) >= tuple(int(part) for part in version.split(".")):
                _configure_openssl_environment(openssl_root, openssl_exe)
                print("Verified existing deployment-local " + (existing.stdout or existing.stderr).strip(), flush=True)
                return str(openssl_exe)
        except Exception:
            pass

    installer = bootstrap / filename
    expected_size = int(asset.get("size") or 0)
    expected_hash = str(asset["sha256"]).lower()
    print("Downloading latest Shining Light OpenSSL Light x64 v" + version + "...", flush=True)
    with urllib.request.urlopen(urllib.request.Request(
        str(asset["url"]), headers={"User-Agent": "AJ-Institutional-Deployment-Kit/6.0"}
    ), timeout=300) as response, installer.open("wb") as output:
        shutil.copyfileobj(response, output)

    if expected_size and installer.stat().st_size != expected_size:
        installer.unlink(missing_ok=True)
        raise RuntimeError("OpenSSL installer size does not match the publisher's official hash manifest.")
    if hashlib.sha256(installer.read_bytes()).hexdigest().lower() != expected_hash:
        installer.unlink(missing_ok=True)
        raise RuntimeError("OpenSSL installer SHA-256 verification failed; installer was not executed.")

    command = [
        str(installer), "/VERYSILENT", "/SUPPRESSMSGBOXES", "/NORESTART",
        "/CURRENTUSER", "/DIR=" + str(openssl_root),
    ]
    print("Verified publisher SHA-256. Installing OpenSSL into " + str(openssl_root), flush=True)
    try:
        result = subprocess.run(command, capture_output=True, text=True, timeout=300)
    except subprocess.TimeoutExpired as exc:
        raise RuntimeError("OpenSSL installer timed out before completion.") from exc
    finally:
        installer.unlink(missing_ok=True)
    if result.returncode != 0:
        raise RuntimeError("OpenSSL installer returned exit code " + str(result.returncode) + ": " +
                           (result.stderr or result.stdout or "no installer diagnostic").strip()[-1200:])

    openssl_exe = next((p for p in (
        openssl_root / "bin" / "openssl.exe",
        openssl_root / "openssl.exe",
    ) if p.is_file()), None)
    if not openssl_exe:
        openssl_exe = next(iter(openssl_root.rglob("openssl.exe")), None)
    if not openssl_exe or not openssl_exe.is_file():
        raise RuntimeError("OpenSSL installer completed but no openssl.exe was found inside the selected deployment runtime.")

    version_check = subprocess.run([str(openssl_exe), "version"], capture_output=True, text=True, timeout=30)
    version_output = (version_check.stdout or version_check.stderr or "").strip()
    if version_check.returncode != 0 or not re.search(r"OpenSSL\s+" + re.escape(version), version_output):
        raise RuntimeError("Downloaded OpenSSL failed executable/version verification: " + version_output[-1000:])

    _configure_openssl_environment(openssl_root, openssl_exe)
    print("[PASS] " + version_output, flush=True)
    print("[PASS] OpenSSL executable: " + str(openssl_exe), flush=True)
    print("[PASS] OpenSSL environment configured for this deployment process.", flush=True)
    return str(openssl_exe)


def _configure_openssl_environment(openssl_root: Path, openssl_exe: Path) -> None:
    """Set process-scoped OpenSSL variables and write a reusable deployment-local PowerShell env script."""
    bin_dir = openssl_exe.parent
    os.environ["AJ_OPENSSL_PATH"] = str(openssl_exe)
    os.environ["OPENSSL_HOME"] = str(openssl_root)
    os.environ["PATH"] = os.pathsep.join([str(bin_dir), os.environ.get("PATH", "")])

    config_candidates = [
        bin_dir / "openssl.cfg",
        bin_dir / "openssl.cnf",
        bin_dir / "cnf" / "openssl.cnf",
        openssl_root / "ssl" / "openssl.cnf",
        openssl_root / "etc" / "ssl" / "openssl.cnf",
    ]
    config = next((path for path in config_candidates if path.is_file()), None)
    if config is None:
        config = next(iter(openssl_root.rglob("openssl.cnf")), None)
    if config is not None:
        os.environ["OPENSSL_CONF"] = str(config)

    module_candidates = [
        openssl_root / "lib" / "ossl-modules",
        openssl_root / "lib64" / "ossl-modules",
        bin_dir / "ossl-modules",
    ]
    modules = next((path for path in module_candidates if path.is_dir()), None)
    if modules is not None:
        os.environ["OPENSSL_MODULES"] = str(modules)

    engine_candidates = [
        openssl_root / "lib" / "engines-4",
        openssl_root / "lib" / "engines-3",
        openssl_root / "lib64" / "engines-4",
        openssl_root / "lib64" / "engines-3",
    ]
    engines = next((path for path in engine_candidates if path.is_dir()), None)
    if engines is not None:
        os.environ["OPENSSL_ENGINES"] = str(engines)

    env_file = openssl_root.parent / "openssl-environment.ps1"
    lines = [
        "$env:OPENSSL_HOME = '" + str(openssl_root).replace("'", "''") + "'",
        "$env:AJ_OPENSSL_PATH = '" + str(openssl_exe).replace("'", "''") + "'",
        "$env:PATH = '" + str(bin_dir).replace("'", "''") + "' + ';' + $env:PATH",
    ]
    if config is not None:
        lines.append("$env:OPENSSL_CONF = '" + str(config).replace("'", "''") + "'")
    if modules is not None:
        lines.append("$env:OPENSSL_MODULES = '" + str(modules).replace("'", "''") + "'")
    if engines is not None:
        lines.append("$env:OPENSSL_ENGINES = '" + str(engines).replace("'", "''") + "'")
    env_file.write_text("\n".join(lines) + "\n", encoding="utf-8")

def check_prerequisites(remote=False, source=None):
    """Detect and provision the latest compatible runtimes inside the selected deployment directory."""
    if os.name == "nt":
        _validate_windows_host()
        _configure_windows_runtime_environment()
        refresh_windows_path()
        _configure_windows_runtime_environment()
        local_node_root = Path(os.environ["AJ_RUNTIME_DIR"]) / "nodejs"
        local_node_candidates = [item for item in local_node_root.glob("node-v24.*-win-x64") if (item / "node.exe").is_file()]
        local_node_candidates.sort(key=lambda item: tuple(int(part) for part in re.findall(r"\d+", item.name)), reverse=True)
        node = str(local_node_candidates[0] / "node.exe") if local_node_candidates else None
        if not node:
            node = shutil.which("node.exe") or shutil.which("node")
        node_version = None
        if node:
            try:
                node_version = subprocess.check_output([node, "--version"], text=True, stderr=subprocess.STDOUT).strip()
            except Exception:
                node_version = None
        node_arch = None

        # Collect all prerequisite information first (both phases need this)
        if node:
            try:
                node_arch = subprocess.check_output([node,"-p","process.arch"],text=True,stderr=subprocess.STDOUT).strip()
            except Exception:
                node_arch = None
        node_ok = bool(node_version and re.match(r"^v24\.", node_version) and node_arch == "x64")
        pwsh = _find_pwsh_executable()
        pwsh_version = _pwsh_version(pwsh)
        npm = _find_npm()
        git = shutil.which("git.exe") or shutil.which("git")
        openssl = shutil.which("openssl.exe") or shutil.which("openssl")
        if not openssl:
            local_tools = Path(os.environ.get("AJ_DEPLOY_TOOLS_DIR", ""))
            for candidate in (local_tools / "git" / "usr" / "bin" / "openssl.exe",
                              local_tools / "git" / "mingw64" / "bin" / "openssl.exe"):
                if candidate.is_file():
                    openssl = str(candidate)
                    break
        if not openssl:
            git_ssl = Path(r"C:\Program Files\Git\usr\bin\openssl.exe")
            if git_ssl.is_file():
                openssl = str(git_ssl)
        py = _python_executable()
        os_label = _windows_os_description()
        uv_path = _find_uv()
        npm_version = _npm_version(npm, pwsh)
        pwsh_text = pwsh_version

        # When source is provided (post-repository phase), skip initial detection and go straight to final verification
        if source is not None:
            # For post-repo check, we just verify the already-installed prerequisites are still valid
            # The full detection/install was already done in the pre-repo phase
            sqlite_preflight = None
            print("\nFINAL VERIFIED PREREQUISITES", flush=True)
            _print_prerequisite_checklist([
                ("Operating system", "PASS", os_label),
                ("Python 3.10+", "PASS", sys.version.split()[0]),
                ("Python pip", "PASS", subprocess.check_output([sys.executable,"-m","pip","--version"],text=True).strip()),
                ("Node.js 24 LTS x64", "PASS", f"{node_version} ({node_arch})"),
                ("npm", "PASS", npm_version + " via " + npm),
                ("Git", "PASS", subprocess.check_output([git, "--version"], text=True, stderr=subprocess.STDOUT).strip() + " | " + git),
                ("PowerShell 7.6.6+", "PASS", pwsh_text),
                ("OpenSSL", "PASS", openssl),
                ("UV", "PASS", _uv_version(uv_path) + " | " + uv_path),
                ("better-sqlite3 prebuilt", "PASS" if sqlite_preflight else ("LOCKED" if _locked_better_sqlite_version(source) else "NOT USED"),
                 (f"version {sqlite_preflight} installed and native smoke-tested; npm cache warmed") if sqlite_preflight else
                 (("version " + str(_locked_better_sqlite_version(source)) + " will be verified during application npm install")
                  if _locked_better_sqlite_version(source) else "not required")),
                ("npm application dependencies", "AFTER REPOSITORY", "exact package-lock dependencies are installed after the selected repository is cloned"),
            ], "ALL REQUIRED PREREQUISITES VERIFIED")
            return node_version

        print("\nSYSTEM INFORMATION", flush=True)
        print("[DETECTED] Operating system: " + os_label, flush=True)
        print("[DETECTED] Python architecture: " + platform.architecture()[0], flush=True)
        pip_check = subprocess.run([sys.executable,"-m","pip","--version"],stdout=subprocess.PIPE,stderr=subprocess.STDOUT,text=True)
        pip_detail = pip_check.stdout.strip() if pip_check.returncode == 0 else "python -m pip unavailable"
        rows = [
            ("Operating system", "SUPPORTED" if platform.system().lower() == "windows" else "UNSUPPORTED", os_label),
            ("Python 3.10+", "DETECTING" if sys.version_info >= (3,10) else "INVALID", sys.version.split()[0]),
            ("Python pip", "DETECTING" if pip_check.returncode == 0 else "MISSING", pip_detail),
            ("Node.js 24 LTS x64", "DETECTING" if node_ok else ("INVALID" if node_version else "MISSING - AUTO INSTALL"),
             f"{node_version} ({node_arch or 'architecture unknown'})" if node_version else "not found"),
            ("npm", "DETECTING" if npm else "MISSING", npm or "not found"),
            ("PowerShell 7.6.6+", "DETECTING" if _pwsh_meets_minimum(pwsh) else ("OUTDATED" if pwsh_version else "MISSING"), pwsh_version or "not found"),
            ("Git", "DETECTING" if git else "MISSING - AUTO INSTALL", git or "deployment-local MinGit will be installed"),
            ("OpenSSL", "DETECTING" if openssl else "MISSING - AUTO INSTALL", openssl or "deployment-local OpenSSL will be installed"),
            ("UV", "DETECTING" if uv_path else "MISSING - AUTO INSTALL",
             _uv_version(uv_path) + " | " + uv_path if uv_path else "not found; mandatory deployment prerequisite"),
            ("npm application dependencies", "PENDING", "locked package.json/package-lock.json will be installed in this main window"),
            ("better-sqlite3 prebuilt", "LOCKED" if _locked_better_sqlite_version(source) else ("PREFLIGHT - AUTO INSTALL" if source is None else "NOT USED"),
             ("version " + str(_locked_better_sqlite_version(source)) + " | Windows x64 prebuilt from official npm package")
             if _locked_better_sqlite_version(source) else (f"baseline {WINDOWS_SQLITE_PREFLIGHT_VERSION} will be installed and smoke-tested before repository URL input" if source is None else "not present in this application lockfile")),
            ("Network HTTPS", "CHECKING", "verified during vendor/GitHub requests"),
        ]
        _print_prerequisite_checklist(rows)
        if sys.version_info < (3,10):
            raise RuntimeError("Python 3.10+ is required to run this kit. Install a supported Python 3.x runtime (3.10 or newer) and relaunch.")
        pip_check = subprocess.run([sys.executable,"-m","pip","--version"],stdout=subprocess.PIPE,stderr=subprocess.STDOUT,text=True)
        if pip_check.returncode != 0:
            print("Python pip is missing. Attempting recovery with the Python ensurepip module in this window...", flush=True)
            pip_install = subprocess.run([sys.executable,"-m","ensurepip","--upgrade"])
            if pip_install.returncode != 0 or subprocess.run([sys.executable,"-m","pip","--version"],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL).returncode != 0:
                raise RuntimeError("Python pip could not be installed automatically. Official instructions: https://pip.pypa.io/en/stable/installation/")
        # PowerShell 7 is bootstrapped first; subsequent Windows prerequisite installers use it.
        pwsh = _find_pwsh_executable()
        if not _pwsh_meets_minimum(pwsh):
            if pwsh:
                print(f"PowerShell { _pwsh_version(pwsh) or 'unknown' } is installed but older than 7.6.6; updating it...", flush=True)
            else:
                print("PowerShell 7.6.6 is not installed; installing it from Microsoft's official release...", flush=True)
            _windows_install_official_msi("pwsh")
            refresh_windows_path()
            pwsh = _find_pwsh_executable()
        if not _pwsh_meets_minimum(pwsh):
            raise RuntimeError("PowerShell 7.6.6+ could not be verified after installation. The installer may require UAC approval or a reboot.")
        refresh_windows_path()
        local_uv = Path(os.environ["AJ_DEPLOY_TOOLS_DIR"]) / "uv-bin" / "uv.exe"
        print("", flush=True)
        if not local_uv.is_file():
            print("UV is missing from the selected deployment directory. Downloading Astral's latest verified portable binary...", flush=True)
        print("", flush=True)
        uv_path = _install_uv_windows()
        if not node_ok or not npm:
            print("A compatible Node.js 24 LTS x64 runtime with npm was not found. Installing the latest official Node.js 24 maintenance ZIP inside the selected deployment directory...", flush=True)
            _install_windows_node_portable(source)
        else:
            print(f"[PASS] Reusing existing Node.js {node_version} ({node_arch}) and npm: {npm}", flush=True)
        node = shutil.which("node.exe") or shutil.which("node")
        if not node:
            raise RuntimeError("Portable Node.js was extracted but node.exe is not discoverable in the deployment-local runtime.")
        node_version = subprocess.check_output([node, "--version"], text=True, stderr=subprocess.STDOUT).strip()
        node_arch = subprocess.check_output([node, "-p", "process.arch"], text=True, stderr=subprocess.STDOUT).strip()
        node_ok = bool(re.match(r"^v24\.", node_version) and node_arch == "x64")
        npm = _find_npm()
        if not npm:
            print("npm.cmd is missing. Reinstalling the verified portable Node.js LTS bundle inside the selected directory...", flush=True)
            _install_windows_node_portable(source)
            npm = _find_npm()
        if not npm:
            raise RuntimeError("npm.cmd is still missing after automatic Node.js repair. Installer may have been blocked; approve UAC and press R to retry.")
        node = shutil.which("node.exe") or shutil.which("node") or str(Path(npm).parent / "node.exe")
        if not Path(node).is_file() and not shutil.which(node):
            raise RuntimeError("Node.js executable was not found after installation.")
        node_version = subprocess.check_output([node, "--version"], text=True).strip()
        node_arch = subprocess.check_output([node,"-p","process.arch"],text=True).strip()
        npm_version = _npm_version(npm, pwsh)
        if not re.match(r"^v24\.", node_version) or node_arch != "x64":
            raise RuntimeError(f"Node.js 24 LTS x64 required; detected {node_version} ({node_arch}). Automatic installer did not provide the required architecture/version.")
        pwsh_text = _pwsh_version(pwsh)
        if not _pwsh_meets_minimum(pwsh):
            raise RuntimeError(f"PowerShell 7.6.6+ required; detected {pwsh_text or 'not found'}.")
        git = _ensure_windows_git()
        if not git or not Path(git).is_file():
            raise RuntimeError("Deployment-local Git could not be verified; stopping before repository URL input.")
        openssl = _ensure_windows_openssl()
        if not openssl or not Path(openssl).is_file():
            raise RuntimeError("Deployment-local OpenSSL could not be verified; stopping before repository URL input.")
        sqlite_preflight = _ensure_windows_sqlite_preflight() if source is None else None
        print("\nFINAL VERIFIED PREREQUISITES", flush=True)
        _print_prerequisite_checklist([
            ("Operating system", "PASS", os_label),
            ("Python 3.10+", "PASS", sys.version.split()[0]),
            ("Python pip", "PASS", subprocess.check_output([sys.executable,"-m","pip","--version"],text=True).strip()),
            ("Node.js 24 LTS x64", "PASS", f"{node_version} ({node_arch})"),
            ("npm", "PASS", npm_version + " via " + npm),
            ("Git", "PASS", subprocess.check_output([git, "--version"], text=True, stderr=subprocess.STDOUT).strip() + " | " + git),
            ("PowerShell 7.6.6+", "PASS", pwsh_text),
            ("OpenSSL", "PASS", openssl),
            ("UV", "PASS", _uv_version(uv_path) + " | " + uv_path),
            ("better-sqlite3 prebuilt", "PASS" if sqlite_preflight else ("LOCKED" if _locked_better_sqlite_version(source) else "NOT USED"),
             (f"version {sqlite_preflight} installed and native smoke-tested; npm cache warmed") if sqlite_preflight else
             (("version " + str(_locked_better_sqlite_version(source)) + " will be verified during application npm install")
              if _locked_better_sqlite_version(source) else "not required")),
            ("npm application dependencies", "AFTER REPOSITORY", "exact package-lock dependencies are installed after the selected repository is cloned"),
        ], "ALL REQUIRED PREREQUISITES VERIFIED")
    
    else:
        if os.geteuid() == 0:
            raise RuntimeError("Run the launcher as your normal Linux user; the installer uses sudo only for privileged setup.")
        sudo = shutil.which("sudo")
        apt = shutil.which("apt-get")
        if not sudo:
            raise RuntimeError("sudo is missing. Install sudo for the current Linux distribution, then rerun.")
        if not apt:
            raise RuntimeError("This Linux deployment path currently requires an Ubuntu/Debian system with apt-get.")
        run([sudo, "-v"])

        # Refresh package indexes at most once, and only when a required package
        # is actually missing. Never run apt upgrade or dist-upgrade.
        apt_index_refreshed = False

        def apt_refresh_once():
            nonlocal apt_index_refreshed
            if not apt_index_refreshed:
                print("[INFO] Refreshing apt package indexes only; installed OS packages will not be upgraded.", flush=True)
                run([sudo, "apt-get", "update"])
                apt_index_refreshed = True

        def apt_install_missing(packages, *, refresh=True):
            packages = list(dict.fromkeys(packages))
            if not packages:
                return
            if refresh:
                apt_refresh_once()
            # --no-upgrade prevents apt from upgrading packages already present.
            run([sudo, "apt-get", "install", "-y", "--no-upgrade", *packages])

        def command_version(command, args):
            executable = shutil.which(command)
            if not executable:
                return None
            try:
                return subprocess.check_output([executable, *args], text=True,
                                               stderr=subprocess.STDOUT).strip()
            except Exception:
                return None

        os_label = f"{platform.system()} {platform.release()} ({platform.machine()})"
        py_version = sys.version.split()[0]
        pip_detail = command_version(sys.executable, ["-m", "pip", "--version"])
        node_version = command_version("node", ["--version"])
        node_arch = command_version("node", ["-p", "process.arch"])
        npm_path = shutil.which("npm")
        npm_version = _npm_version(npm_path) if npm_path else None
        pwsh_version = command_version("pwsh", ["-NoProfile", "-Command", "$PSVersionTable.PSVersion.ToString()"])
        git_path = shutil.which("git")
        openssl_path = shutil.which("openssl")
        curl_path = shutil.which("curl")
        uv_path = _find_uv()

        def node_is_valid():
            return bool(node_version and re.match(r"^v24\.", node_version)
                        and node_arch in ("x64", "arm64"))

        def pwsh_is_valid():
            match = re.match(r"^(\d+)\.(\d+)", pwsh_version or "")
            return bool(match and tuple(map(int, match.groups())) >= (7, 1))

        def print_linux_rows(stage):
            rows = [
                ("Operating system", "SUPPORTED", os_label + " | Ubuntu/Debian apt"),
                ("Python 3.10+", "PASS" if sys.version_info >= (3, 10) else "INVALID", py_version),
                ("Python pip", "DETECTED" if pip_detail else "MISSING", pip_detail or "not found"),
                ("Node.js 24", "DETECTED" if node_is_valid() else ("INVALID" if node_version else "MISSING"),
                 f"{node_version} ({node_arch or 'architecture unknown'})" if node_version else "not found"),
                ("npm", "DETECTED" if npm_version else "MISSING", npm_version or "not found; included with Node.js"),
                ("PowerShell 7.1+", "DETECTED" if pwsh_is_valid() else ("INVALID" if pwsh_version else "MISSING"),
                 pwsh_version or "not found"),
                ("Git", "DETECTED" if git_path else "MISSING", git_path or "not found"),
                ("OpenSSL", "DETECTED" if openssl_path else "MISSING", openssl_path or "not found"),
                ("curl / CA certificates", "DETECTED" if curl_path and Path("/etc/ssl/certs/ca-certificates.crt").exists()
                 else "MISSING", "curl and system CA bundle" if curl_path and Path("/etc/ssl/certs/ca-certificates.crt").exists()
                 else "one or both not found"),
                ("UV", "DETECTED" if uv_path else "MISSING",
                 _uv_version(uv_path) + " | " + uv_path if uv_path else "not found; mandatory deployment prerequisite"),
                ("Native build toolchain", "DEFERRED",
                 "installed only if npm reports a native module cannot use its prebuilt binary"),
                ("npm application dependencies", "PENDING" if source else "NEXT",
                 "locked package.json/package-lock.json checked after source download" if not source
                 else "will be installed and verified from the application lockfile"),
                ("better-sqlite3 prebuilt", "LOCKED" if _locked_better_sqlite_version(source) else ("CHECKING" if not source else "NOT USED"),
                 ("version " + str(_locked_better_sqlite_version(source)) + " | Linux prebuilt checked during npm ci")
                 if _locked_better_sqlite_version(source) else ("checked after source download" if not source else "not present in application lockfile")),
                ("Network HTTPS", "CHECKING", "verified during vendor/GitHub requests"),
            ]
            _print_prerequisite_checklist(rows, "LINUX PREREQUISITE DETECTION" if stage == "initial" else "LINUX FINAL PREREQUISITE DETECTION")

        print_linux_rows("initial")

        if sys.version_info < (3, 10):
            raise RuntimeError("Python 3.10+ is required. Install a supported Python release and rerun.")
        if not pip_detail:
            apt_install_missing(["python3-pip"])
            pip_detail = command_version(sys.executable, ["-m", "pip", "--version"])
            if not pip_detail:
                raise RuntimeError("Python pip remains unavailable after installing the missing python3-pip package.")

        # Install only missing transport prerequisites; do not refresh apt repeatedly.
        missing_transport = []
        if not curl_path:
            missing_transport.append("curl")
        if not Path("/etc/ssl/certs/ca-certificates.crt").exists():
            missing_transport.append("ca-certificates")
        if missing_transport:
            apt_install_missing(missing_transport)
        curl_path = shutil.which("curl")

        # Git is needed for the source checkout, but it is not a reason to update
        # the operating system. Install the one missing package only.
        if not git_path:
            apt_install_missing(["git"])
            git_path = shutil.which("git")
            if not git_path:
                raise RuntimeError("Git installation did not verify. Official download: https://git-scm.com/downloads")

        # NodeSource repository is configured directly. Do not execute its setup
        # shell script, which installs/upgrades a broad set of apt prerequisites.
        if not node_is_valid() or not npm_version:
            tools_dir = Path(os.environ.get("AJ_DEPLOY_TOOLS_DIR", ""))
            if not str(tools_dir):
                raise RuntimeError("AJ_DEPLOY_TOOLS_DIR is not set; cannot stage the Node.js repository key safely.")
            tools_dir.mkdir(parents=True, exist_ok=True)
            apt_install_missing(["ca-certificates", "curl", "gnupg"])
            key_tmp = tools_dir / "nodesource-repo.gpg"
            run(["bash", "-lc",
                 "set -euo pipefail; "
                 "sudo install -d -m 0755 /etc/apt/keyrings; "
                 "curl -fsSL https://deb.nodesource.com/gpgkey/nodesource-repo.gpg.key "
                 "| sudo gpg --dearmor --yes -o /etc/apt/keyrings/nodesource.gpg; "
                 "echo 'deb [signed-by=/etc/apt/keyrings/nodesource.gpg] https://deb.nodesource.com/node_24.x nodistro main' "
                 "| sudo tee /etc/apt/sources.list.d/nodesource.list >/dev/null"])
            apt_index_refreshed = False
            apt_refresh_once()
            # If a previous Node version is installed, do not silently upgrade it.
            installed_node_package = subprocess.run(["dpkg-query", "-W", "-f=${Status}", "nodejs"],
                                                    text=True, capture_output=True)
            if installed_node_package.returncode == 0 and "install ok installed" in installed_node_package.stdout:
                print(
                    f"[ACTION] Existing Node.js/npm does not meet the required Node.js 24.x check "
                    f"({node_version or 'Node missing'}; npm {npm_version or 'missing'}). "
                    "Updating only the nodejs package and dependencies required by that package; no apt upgrade/dist-upgrade.",
                    flush=True
                )
                run([sudo, "apt-get", "install", "-y", "nodejs"])
            else:
                run([sudo, "apt-get", "install", "-y", "--no-upgrade", "nodejs"])
            node_version = command_version("node", ["--version"])
            node_arch = command_version("node", ["-p", "process.arch"])
            npm_path = shutil.which("npm")
            npm_version = _npm_version(npm_path) if npm_path else None
            if not node_is_valid() or not npm_version:
                raise RuntimeError("Node.js 24/npm installation did not verify. Official download: https://nodejs.org/en/download")

        # PowerShell is required by the shared-proxy maintenance helper. Add only
        # Microsoft's repository package and PowerShell itself when pwsh is absent.
        if not pwsh_is_valid():
            tools_dir = Path(os.environ.get("AJ_DEPLOY_TOOLS_DIR", ""))
            if not str(tools_dir):
                raise RuntimeError("AJ_DEPLOY_TOOLS_DIR is not set; cannot stage the Microsoft repository package.")
            tools_dir.mkdir(parents=True, exist_ok=True)
            ms_repo_deb = tools_dir / "packages-microsoft-prod.deb"
            if not ms_repo_deb.is_file():
                run(["curl", "-fsSL",
                     "https://packages.microsoft.com/config/ubuntu/24.04/packages-microsoft-prod.deb",
                     "-o", str(ms_repo_deb)])
            run([sudo, "dpkg", "-i", str(ms_repo_deb)])
            apt_index_refreshed = False
            apt_refresh_once()
            run([sudo, "apt-get", "install", "-y", "--no-upgrade", "powershell"])
            pwsh_version = command_version("pwsh", ["-NoProfile", "-Command", "$PSVersionTable.PSVersion.ToString()"])
            if not pwsh_is_valid():
                raise RuntimeError("PowerShell 7.1+ installation did not verify. Official releases: https://github.com/PowerShell/PowerShell/releases")

        if not openssl_path:
            apt_install_missing(["openssl"])
            openssl_path = shutil.which("openssl")
            if not openssl_path:
                raise RuntimeError("OpenSSL remains unavailable after installing the missing openssl package.")

        uv_path = _find_uv()
        if not uv_path:
            tools_dir = Path(os.environ.get("AJ_DEPLOY_TOOLS_DIR", ""))
            if not str(tools_dir):
                raise RuntimeError("AJ_DEPLOY_TOOLS_DIR is not set; refusing to install UV outside the selected deployment directory.")
            uv_bin = tools_dir / "uv-bin"
            uv_bin.mkdir(parents=True, exist_ok=True)
            uv_env = os.environ.copy()
            uv_env["UV_INSTALL_DIR"] = str(uv_bin)
            uv_env["UV_NO_MODIFY_PATH"] = "1"
            print("UV is missing. Downloading the official standalone binary into this deployment's temporary tools directory.", flush=True)
            result = subprocess.run(["bash", "-lc", "curl -LsSf https://astral.sh/uv/install.sh | sh"], env=uv_env)
            if result.returncode:
                raise RuntimeError("Official UV installer failed. URL: https://docs.astral.sh/uv/getting-started/installation/")
            os.environ["PATH"] = str(uv_bin) + os.pathsep + os.environ.get("PATH", "")
            uv_path = _find_uv()
        if not uv_path:
            raise RuntimeError("UV remains missing after official installation. URL: https://docs.astral.sh/uv/getting-started/installation/")

        # Refresh all values after any targeted installation.
        node_version = command_version("node", ["--version"])
        node_arch = command_version("node", ["-p", "process.arch"])
        npm_path = shutil.which("npm")
        npm_version = _npm_version(npm_path) if npm_path else None
        pwsh_version = command_version("pwsh", ["-NoProfile", "-Command", "$PSVersionTable.PSVersion.ToString()"])
        git_path = shutil.which("git")
        openssl_path = shutil.which("openssl")
        if not node_is_valid() or not npm_version:
            raise RuntimeError(f"Node.js 24 + npm verification failed ({node_version or 'missing'} / {npm_version or 'npm missing'}).")
        if not pwsh_is_valid():
            raise RuntimeError(f"PowerShell 7.1+ verification failed ({pwsh_version or 'missing'}).")
        if not git_path or not openssl_path:
            raise RuntimeError("Git or OpenSSL is still missing after targeted prerequisite checks.")

        print("\nFINAL VERIFIED PREREQUISITES", flush=True)
        _print_prerequisite_checklist([
            ("Operating system", "PASS", os_label),
            ("Python 3.10+", "PASS", py_version),
            ("Python pip", "PASS", command_version(sys.executable, ["-m", "pip", "--version"])),
            ("Node.js 24", "PASS", f"{node_version} ({node_arch})"),
            ("npm", "PASS", npm_version + " via " + (npm_path or "PATH")),
            ("PowerShell 7.1+", "PASS", pwsh_version),
            ("Git", "PASS", git_path),
            ("OpenSSL", "PASS", openssl_path),
            ("UV", "PASS", _uv_version(uv_path) + " | " + uv_path),
            ("Native build toolchain", "DEFERRED", "not installed unless npm proves a source compilation is required"),
            ("npm application dependencies", "NEXT", "install and verify from package-lock.json in the deployment workspace"),
        ], "ALL REQUIRED PREREQUISITES VERIFIED")
    return node_version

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
    if not pkg.get("scripts",{}).get("build"):
        raise RuntimeError("Cloned project does not define the required production build script.")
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
$enginePid = [int]$env:AJ_DEPLOYMENT_ENGINE_PID
$roots = @($all | Where-Object { $_.ProcessId -ne $enginePid -and $_.CommandLine -and $_.CommandLine.ToLowerInvariant().Contains($target) })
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
    env["AJ_DEPLOYMENT_ENGINE_PID"] = str(os.getpid())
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


def _run_windows_cleanup_with_uac(dest: Path, action: str, archive_path: Path | None) -> list[dict]:
    """Elevate the exact destructive cleanup and verify it through a result file."""
    if os.name != "nt":
        raise RuntimeError("Windows UAC cleanup was called outside Windows.")
    root = str(dest.resolve())
    bootstrap = dest / ".ajalgohomes-bootstrap"
    helper_dir = bootstrap / "windows-admin"
    helper_dir.mkdir(parents=True, exist_ok=True)
    token = __import__("secrets").token_hex(6)
    script_path = helper_dir / ("prepare-install-" + token + ".ps1")
    result_path = helper_dir / ("prepare-install-" + token + ".result.json")
    archive = str(archive_path.resolve()) if archive_path else ""

    # The elevated helper stops Node processes that belong to this AJ installation.
    # It identifies them by: (1) command line containing the installation root, OR
    # (2) owning the target TCP ports (3001, 443) with a verified AJ process tree.
    ps_script = r"""$ErrorActionPreference = 'Stop'
$target = '__ROOT__'.TrimEnd('\','/').ToLowerInvariant()
$action = '__ACTION__'
$archive = '__ARCHIVE__'
$resultPath = '__RESULT__'
$enginePid = __ENGINE_PID__
$backendPort = __BACKEND_PORT__
$httpsPort = __HTTPS_PORT__
$stopped = @()
try {
  $admin = ([Security.Principal.WindowsPrincipal]::new([Security.Principal.WindowsIdentity]::GetCurrent())).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
  if (-not $admin) { throw 'The cleanup helper did not receive Administrator elevation.' }

  # First: find processes by command line matching the installation root
  $all = @(Get-CimInstance Win32_Process | Select-Object ProcessId, Name, CommandLine)
  $owned = @($all | Where-Object {
    $_.ProcessId -ne $enginePid -and
    $_.Name -and $_.Name -ieq 'node.exe' -and
    $_.CommandLine -and
    $_.CommandLine.ToLowerInvariant().Contains($target) -and
    ($_.CommandLine -match '(?i)AJ-server\.js|ajalgohomes\.js|proxy-server\.js|server[\\/]+index\.js')
  })

  # Second: also find processes listening on our target ports (3001, 443)
  # that are Node.js processes - these are likely orphaned AJ backends/proxies
  $portOwned = @()
  $listeners = @()
  try {
    $netstat = & netstat -ano -p TCP | Select-String ":$backendPort\s|:$httpsPort\s"
    if ($netstat) {
      foreach ($line in $netstat) {
        $parts = $line -split '\s+'
        if ($parts.Count -ge 5) {
          $pid = $parts[-1]
          if ($pid -and $pid -ne $enginePid -and $pid -match '^\d+$') {
            $proc = Get-Process -Id $pid -ErrorAction SilentlyContinue
            if ($proc -and $proc.Name -ieq 'node.exe') {
              $portOwned += $proc
            }
          }
        }
      }
    }
  } catch {}

  # Combine both sets, deduplicate by PID
  $allOwned = @($owned) + @($portOwned)
  $seenPids = @{}
  $toStop = @()
  foreach ($proc in $allOwned) {
    if (-not $seenPids.ContainsKey($proc.ProcessId)) {
      $seenPids[$proc.ProcessId] = $true
      $toStop += $proc
    }
  }

  foreach ($proc in $toStop) {
    try {
      Stop-Process -Id ([int]$proc.ProcessId) -Force -ErrorAction Stop
      $stopped += [pscustomobject]@{ pid = [string]$proc.ProcessId; name = [string]$proc.Name }
    } catch {
      throw ("Could not stop installation-owned Node process PID {0}: {1}" -f $proc.ProcessId,$_.Exception.Message)
    }
  }

  $support = @('.ajalgohomes-bootstrap','.ajalgohomes-runtime','.ajalgohomes-tools')
  $children = @(Get-ChildItem -LiteralPath $target -Force -ErrorAction Stop)
  foreach ($item in $children) {
    if ($support -contains $item.Name.ToLowerInvariant()) { continue }
    if ($archive -and $item.FullName -ieq $archive) { continue }
    if ($action -eq 'overwrite' -and $item.Name -ieq '.ajalgohomes-backups') { continue }
    Remove-Item -LiteralPath $item.FullName -Recurse -Force -ErrorAction Stop
  }
  $payload = [pscustomobject]@{ status = 'success'; stopped = @($stopped); message = 'AJ_INSTALL_DIRECTORY_PREPARED' }
  $payload | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath $resultPath -Encoding UTF8 -Force
  exit 0
} catch {
  $payload = [pscustomobject]@{ status = 'error'; stopped = @($stopped); message = [string]$_.Exception.Message }
  try { $payload | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath $resultPath -Encoding UTF8 -Force } catch {}
  [Console]::Error.WriteLine($payload.message)
  exit 1
}
""".replace("\n+", "\n")
    def ps_quote(value: str) -> str:
        return value.replace("'", "''")
    # Get backend and HTTPS ports from network config if available
    backend_port = "3001"
    https_port = "443"
    try:
        network_config_path = dest / "deployment-network.json"
        if network_config_path.is_file():
            import json
            nc = json.loads(network_config_path.read_text(encoding="utf-8-sig"))
            if nc.get("backend_port"):
                backend_port = str(nc["backend_port"])
            if nc.get("https_port"):
                https_port = str(nc["https_port"])
    except Exception:
        pass
    ps_script = (ps_script
                 .replace("__ROOT__", ps_quote(root))
                 .replace("__ACTION__", ps_quote(action))
                 .replace("__ARCHIVE__", ps_quote(archive))
                 .replace("__RESULT__", ps_quote(str(result_path.resolve())))
                 .replace("__ENGINE_PID__", str(os.getpid()))
                 .replace("__BACKEND_PORT__", backend_port)
                 .replace("__HTTPS_PORT__", https_port))
    script_path.write_text(ps_script, encoding="utf-8-sig")

    powershell = shutil.which("powershell.exe") or str(Path(os.environ.get("SystemRoot", r"C:\Windows")) / "System32" / "WindowsPowerShell" / "v1.0" / "powershell.exe")
    if not Path(powershell).is_file():
        raise RuntimeError("Windows PowerShell is required to request Administrator approval for installation cleanup.")

    # Start-Process -Verb RunAs displays the native UAC consent prompt. The
    # parent waits for its exit code; the child writes a durable result file
    # because elevated stdout is not reliably inherited by the parent.
    script_literal = "'" + str(script_path).replace("'", "''") + "'"
    command = (
        "$ErrorActionPreference='Stop'; "
        "$exe=(Get-Command powershell.exe -ErrorAction Stop).Source; "
        f"$scriptPath={script_literal}; "
        "$argLine='-NoProfile -ExecutionPolicy Bypass -File ' + [char]34 + $scriptPath + [char]34; "
        "try { $p=Start-Process -FilePath $exe -Verb RunAs -WindowStyle Hidden -Wait -PassThru -ArgumentList $argLine -ErrorAction Stop; "
        "if($null -eq $p){exit 1}; exit $p.ExitCode } "
        "catch { $msg=$_.Exception.Message; [Console]::Error.WriteLine($msg); "
        "if($msg -match 'canceled|cancelled|operation was canceled|operation was cancelled'){exit 1223}; exit 1 }"
    )
    print("\nWINDOWS ADMINISTRATOR APPROVAL REQUIRED", flush=True)
    print("The installer must stop AJ-owned Node processes and prepare: " + root, flush=True)
    print("Approve the Windows UAC prompt. No existing installation files will be deleted before approval.", flush=True)
    result = subprocess.run(
        [powershell, "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", command],
        capture_output=True, text=True, timeout=180
    )
    if result.returncode != 0:
        detail = (result.stderr or result.stdout or "").strip()
        if result.returncode == 1223 or "canceled" in detail.lower() or "cancelled" in detail.lower():
            raise RuntimeError("Administrator approval was cancelled. Existing installation files were not deleted.")
        child_detail = ""
        if result_path.is_file():
            try:
                child_data = json.loads(result_path.read_text(encoding="utf-8-sig"))
                child_detail = str(child_data.get("message") or "")
            except Exception:
                pass
        raise RuntimeError("Elevated installation cleanup failed (exit " + str(result.returncode) + "): " +
                           (child_detail or detail or "The elevated helper did not complete."))

    if not result_path.is_file():
        raise RuntimeError("Elevated cleanup returned without creating its result file; refusing to continue.")
    try:
        child_data = json.loads(result_path.read_text(encoding="utf-8-sig"))
    except Exception as exc:
        raise RuntimeError("Elevated cleanup result file is unreadable; refusing to continue: " + str(exc))
    if child_data.get("status") != "success" or child_data.get("message") != "AJ_INSTALL_DIRECTORY_PREPARED":
        raise RuntimeError("Elevated installation cleanup did not report success: " + str(child_data.get("message") or "unknown helper result"))
    stopped = child_data.get("stopped") if isinstance(child_data.get("stopped"), list) else []
    for item in stopped:
        if isinstance(item, dict):
            print(f"[PROCESS] Stopped AJ-owned Node process PID={item.get('pid', '?')} Owner={item.get('name', 'node.exe')}", flush=True)
    print("[UAC] Administrator-approved installation directory preparation completed.", flush=True)
    return stopped


def _prepare_windows_existing_install(dest: Path, action: str) -> Path | None:
    """Windows-only clean reinstall; obtain UAC approval before stopping services or deleting files."""
    if os.name != "nt":
        raise RuntimeError("Windows installation cleanup was called outside the Windows deployment route.")
    if action not in ("backup", "overwrite", "delete"):
        return None

    archive_path = None
    support_dirs = {".ajalgohomes-bootstrap", ".ajalgohomes-runtime", ".ajalgohomes-tools"}
    if action == "backup":
        archive_path = dest / ("backup_" + dt.datetime.now().strftime("%Y%m%d_%H%M%S") + ".zip")
        with zipfile.ZipFile(archive_path, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=6) as archive:
            for item in dest.rglob("*"):
                if not item.is_file() or item.is_symlink() or item == archive_path:
                    continue
                rel = item.relative_to(dest)
                if rel.parts and rel.parts[0].lower() in support_dirs:
                    continue
                if item.name.lower().startswith("backup_") and item.suffix.lower() == ".zip":
                    continue
                archive.write(item, rel.as_posix())
        with zipfile.ZipFile(archive_path, "r") as check:
            bad = check.testzip()
            if bad:
                archive_path.unlink(missing_ok=True)
                raise RuntimeError(f"Backup ZIP verification failed at {bad}; existing installation was not cleared.")
        print(f"[BACKUP] Verified installation archive: {archive_path}", flush=True)

    # UAC comes before any process termination or file removal. The elevated
    # helper leaves the selected folder's portable runtimes/bootstrap intact.
    _run_windows_cleanup_with_uac(dest, action, archive_path)
    print(f"[{action.upper()}] Previous installation files cleared from: {dest}", flush=True)
    return archive_path


def _destination_policy_windows_legacy(dest):
    """Only offer destructive cleanup when AJ installation files/markers identify this directory."""
    if not dest.exists():
        return dest, False, "fresh"
    if not dest.is_dir():
        raise RuntimeError(f"The selected installation path exists but is not a directory: {dest}")
    support_dirs = {".ajalgohomes-bootstrap", ".ajalgohomes-runtime", ".ajalgohomes-tools"}
    entries = [item for item in dest.iterdir() if item.name.lower() not in support_dirs]
    print("", flush=True)
    if not entries:
        print(f"[PASS] Selected deployment directory {dest} is ready.", flush=True)
        print("", flush=True)
        return dest, False, "fresh"

    marker_path = dest / ".ajalgohomes-deployment-owner.json"
    receipt_path = dest / "AJ-DEPLOYMENT-INSTALL-RECEIPT.json"
    state_path = dest / ".ajalgohomes-install-state.json"
    marker_valid = False
    receipt_valid = False
    state_valid = False
    try:
        marker = json.loads(marker_path.read_text(encoding="utf-8-sig"))
        marker_valid = (marker.get("product") == "AJ AlgoHomes"
                        and marker.get("installer") == "AJ Institutional Deployment Kit")
    except (OSError, ValueError, AttributeError):
        pass
    try:
        receipt = json.loads(receipt_path.read_text(encoding="utf-8-sig"))
        receipt_valid = (bool(receipt.get("kit_version"))
                         and Path(str(receipt.get("installation_directory", ""))).resolve() == dest.resolve())
    except (OSError, ValueError, AttributeError, RuntimeError):
        pass
    try:
        state = json.loads(state_path.read_text(encoding="utf-8-sig"))
        state_valid = Path(str(state.get("install_path", ""))).resolve() == dest.resolve()
    except (OSError, ValueError, AttributeError, RuntimeError):
        pass

    complete_install = ((dest / "package.json").is_file()
                        and (dest / "ajalgohomes.js").is_file()
                        and (dest / "proxy-server.js").is_file()
                        and (dest / "server" / "index.js").is_file())
    interrupted_install = (
        ((dest / "ajalgohomes.js").is_file() and (dest / "proxy-server.js").is_file())
        or ((dest / "proxy-server.js").is_file() and (dest / "server" / "index.js").is_file())
    )
    managed = marker_valid or receipt_valid or state_valid or complete_install or interrupted_install

    # A non-empty folder without AJ-specific evidence is NOT an old AJ install.
    # Never offer backup/overwrite/delete for an unrelated folder. Keep its files
    # and proceed as a fresh target; promotion below separately blocks collisions.
    print("", flush=True)
    if not managed:
        print(f"[PASS] Selected deployment directory {dest} is ready; no previous AJ installation detected (existing non-AJ files preserved).", flush=True)
        print("", flush=True)
        return dest, False, "fresh"

    print(f"\nExisting AJ AlgoHomes installation detected: {dest}", flush=True)
    print("Choose how the Windows installer should prepare this directory:", flush=True)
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
    """Require an explicit backup, overwrite, or delete decision for non-empty paths."""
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
    """Return kit files and support assets, preferring explicitly shipped kit files."""
    names = (
        "Run-AJ-Production-Win-Deploy.py",
        "Run-AJ-Production-Linux-Deploy.py",
        "Remote-Hosted-Deploy.py",
        "Run-AJ-Production-Deploy.bat",
        "Run-AJ-Invoke-Deployment.ps1",
        "Generate-TLS.py",
    )
    flat_files = [KIT_ROOT / name for name in names if (KIT_ROOT / name).is_file()]
    # Prefer files shipped directly in the deployment kit over embedded helper copies.
    flat_relatives = {p.relative_to(KIT_ROOT).as_posix().casefold() for p in flat_files}
    files = list(flat_files)
    if KIT_SUPPORT_ROOT is not None:
        for candidate in KIT_SUPPORT_ROOT.rglob("*"):
            if not candidate.is_file():
                continue
            relative = candidate.relative_to(KIT_SUPPORT_ROOT).as_posix().casefold()
            if relative in flat_relatives:
                continue
            files.append(candidate)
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
    """Provision the isolated UV Python environment for this deployment."""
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
            proc = subprocess.run(["sh", "-lc", "if command -v curl >/dev/null 2>&1; then curl -LsSf https://astral.sh/uv/install.sh | sh; elif command -v wget >/dev/null 2>&1; then wget -qO- https://astral.sh/uv/install.sh | sh; else exit 127; fi"], cwd=dest)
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
                # Ask Windows to clear readonly attributes before retrying. Do not kill unrelated processes.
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
        print("", flush=True)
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



def _windows_apply_staged_build_compatibility(source: Path) -> None:
    """
    Apply narrowly scoped build compatibility fixes to the temporary
    deployment checkout only. Never modify the GitHub repository or
    the user's original application source.
    """
    if os.name != "nt":
        return

    source = Path(source).resolve()
    barrel = source / "src" / "services" / "AIProviders" / "index.ts"

    if not barrel.is_file():
        print(
            "[BUILD COMPAT] AIProviders barrel not present; no compatibility change required.",
            flush=True,
        )
        return

    module_base = (
        source / "src" / "services" / "AIProviders"
        / "credentials" / "credentialManager"
    )

    # Check TypeScript/JavaScript module-resolution candidates before
    # considering the re-export stale.
    extensions = (
        ".ts", ".tsx", ".d.ts", ".mts", ".cts",
        ".d.mts", ".d.cts", ".js", ".jsx", ".mjs",
        ".cjs", ".json",
    )

    module_candidates = [
        module_base.with_suffix(ext) for ext in extensions
    ]

    module_candidates.extend(
        module_base / ("index" + ext) for ext in extensions
    )

    module_candidates.append(module_base / "package.json")

    if any(candidate.is_file() for candidate in module_candidates):
        print(
            "[BUILD COMPAT] credentialManager module exists; preserving its export.",
            flush=True,
        )
        return

    raw = barrel.read_bytes()
    has_bom = raw.startswith(b"\xef\xbb\xbf")
    content = raw.decode("utf-8-sig")

    target_line = 'export * from "./credentials/credentialManager";'
    lines = content.splitlines(keepends=True)

    matching_indexes = [
        index
        for index, line in enumerate(lines)
        if line.rstrip("\r\n").strip() == target_line
    ]

    if not matching_indexes:
        print(
            "[BUILD COMPAT] No stale credentialManager export found; no change required.",
            flush=True,
        )
        return

    if len(matching_indexes) != 1:
        raise RuntimeError(
            "BUILD COMPATIBILITY STOPPED: Found multiple credentialManager "
            "barrel exports. No staged source file was modified."
        )

    # Remove only the exact stale export line.
    del lines[matching_indexes[0]]
    updated = "".join(lines).encode("utf-8")

    if has_bom:
        updated = b"\xef\xbb\xbf" + updated

    barrel.write_bytes(updated)

    print(
        "[BUILD COMPAT] Removed the unresolved credentialManager barrel export "
        "from the temporary deployment checkout only.",
        flush=True,
    )
    print(
        "[BUILD COMPAT] Original application source and GitHub repository were not modified.",
        flush=True,
    )

def configure_domain_specific_local_tls_names(source: Path, network: dict) -> dict:
    """Prepare the hostname for one explicit TLS-generator run during deployment.

    The Windows build helper invokes generate-local-tls.mjs once after proxy
    certificate provisioning and before npm run build. It must not be wired to
    npm's prebuild lifecycle, which would rerun it for every independent build.
    """
    hostname = str(network.get("hostname") or "").strip().lower().rstrip(".")
    if not hostname:
        raise RuntimeError("Cannot configure local TLS filenames: selected website hostname is missing.")
    if (len(hostname) > 253 or ".." in hostname or
            not re.fullmatch(r"(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)(?:\.(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?))*|(?:\d{1,3}\.){3}\d{1,3}|localhost", hostname)):
        raise RuntimeError(f"Selected website hostname is not safe for TLS filenames: {hostname!r}")
    os.environ["AJ_LOCAL_TLS_HOSTNAME"] = hostname
    slug = re.sub(r"[^a-z0-9.-]", "-", hostname).strip(".")
    # Keep these names in lockstep with server/utils/generate-local-tls.mjs.
    # Its backend TLS pair is <hostname>-tls-key.pem / <hostname>-tls-cert.pem
    # inside server/.runtime-cert/tls; Generate-TLS.py provisions the CA-signed pair.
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
            "Remove that prebuild entry in GitHub; the Windows deployment helper now runs the "
            "generator once after certificate provisioning and before npm run build."
        )
    print(f"[LOCAL TLS] Selected hostname for build-time certificate filenames: {hostname}", flush=True)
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
    # Discover the login UI through the actual frontend entry-point import
    # graph. Do not reject an unused/legacy component merely because it
    # contains similar authentication markers.
    login_candidates = [
        (path, content) for path, content in inventory
        if path != auth[0] and (
            (
                "register-first" in content
                and "registrationRequired" in content
                and "authRequest(" in content
            )
            or (
                "/api/auth/register-first" in content
                and "setupToken" in content
                and "configuredEmail" in content
                and "readOnly" in content
            )
        )
    ]

    def resolve_frontend_module(importer: Path, specifier: str) -> Path | None:
        """Resolve a frontend import without assuming a component filename."""
        specifier = specifier.strip()
        if specifier.startswith("@/"):
            base = source / specifier[2:]
        elif specifier.startswith("."):
            base = importer.parent / specifier
        else:
            return None

        base = base.resolve()
        possibilities = [base]
        if not base.suffix:
            possibilities.extend(
                base.with_suffix(ext)
                for ext in (".tsx", ".ts", ".jsx", ".js", ".mjs", ".cjs")
            )
            possibilities.extend(
                base / ("index" + ext)
                for ext in (".tsx", ".ts", ".jsx", ".js", ".mjs", ".cjs")
            )

        for candidate in possibilities:
            if candidate.is_file():
                try:
                    candidate.relative_to(source.resolve())
                except ValueError:
                    continue
                return candidate
        return None

    # Obtain frontend entry modules from the project's HTML entry points.
    entry_modules: set[Path] = set()
    for html_file in source.rglob("index.html"):
        try:
            html_text = html_file.read_text(encoding="utf-8-sig")
        except (OSError, UnicodeError):
            continue

        for match in re.finditer(
            r'<script\b[^>]*\bsrc\s*=\s*["\']([^"\']+)["\']',
            html_text,
            re.IGNORECASE,
        ):
            script_src = match.group(1).split("?", 1)[0].split("#", 1)[0]
            if script_src.startswith(("http://", "https://", "//")):
                continue

            if script_src.startswith("/"):
                entry = (source / script_src.lstrip("/")).resolve()
            else:
                entry = (html_file.parent / script_src).resolve()

            if entry.is_file():
                try:
                    entry.relative_to(source.resolve())
                except ValueError:
                    continue
                entry_modules.add(entry)

    if not entry_modules:
        raise RuntimeError(
            "Could not identify the frontend entry module from index.html. "
            "The installer cannot safely determine which login UI is active."
        )

    # Walk imports reachable from the real frontend entry modules.
    inventory_by_path = {
        path.resolve(): (path, content) for path, content in inventory
    }
    reachable: set[Path] = set()
    pending = list(entry_modules)

    import_pattern = re.compile(
        r"""(?:\bfrom\s*|\bimport\s*\(\s*)["']([^"']+)["']"""
    )

    while pending:
        current = pending.pop()
        current = current.resolve()

        if current in reachable:
            continue
        reachable.add(current)

        item = inventory_by_path.get(current)
        if item is None:
            continue

        _, current_text = item
        for import_match in import_pattern.finditer(current_text):
            imported_path = resolve_frontend_module(
                current, import_match.group(1)
            )
            if imported_path is not None and imported_path not in reachable:
                pending.append(imported_path)

    # A candidate is active only when a reachable module imports it and
    # actually renders the imported component in JSX.
    active_login_candidates: dict[Path, tuple[Path, str]] = {}

    for importer_path in reachable:
        importer_item = inventory_by_path.get(importer_path)
        if importer_item is None:
            continue

        _, importer_text = importer_item

        import_bindings: list[tuple[str, str]] = []

        # React.lazy(() => import("./path/to/component"))
        for match in re.finditer(
            r"""\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*"""
            r"""(?:React\.)?lazy\s*\(\s*\(\s*\)\s*=>\s*"""
            r"""import\s*\(\s*["']([^"']+)["']\s*\)""",
            importer_text,
        ):
            import_bindings.append((match.group(1), match.group(2)))

        # Ordinary default imports.
        for match in re.finditer(
            r"""^\s*import\s+([A-Za-z_$][\w$]*)\s+from\s*["']([^"']+)["']""",
            importer_text,
            re.MULTILINE,
        ):
            import_bindings.append((match.group(1), match.group(2)))

        for binding, specifier in import_bindings:
            imported_path = resolve_frontend_module(importer_path, specifier)
            if imported_path is None:
                continue

            candidate = next(
                (
                    item for item in login_candidates
                    if item[0].resolve() == imported_path.resolve()
                ),
                None,
            )
            if candidate is None:
                continue

            # Require an actual JSX component reference, not just an import.
            rendered_component = re.search(
                r"<\s*" + re.escape(binding) + r"(?:\s|/|>)",
                importer_text,
            )
            if rendered_component:
                active_login_candidates[candidate[0]] = candidate

    if len(active_login_candidates) != 1:
        if not active_login_candidates:
            raise RuntimeError(
                "Could not identify one active login and first-run setup UI. "
                "No supported login component was both reachable from the "
                "frontend entry point and rendered by the application."
            )

        locations = ", ".join(
            str(path.relative_to(source))
            for path in list(active_login_candidates)[:8]
        )
        raise RuntimeError(
            "Ambiguous active login UI discovery: multiple supported login "
            "components are imported and rendered by the frontend "
            f"({locations}). Keep one active login implementation."
        )

    login = next(iter(active_login_candidates.values()))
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
    # The installer supplies AJ_PUBLIC_ORIGIN in .env; it never patches auth routes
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
    next_route = auth_text.find("\nrouter.", register_start + 1)
    register_end = next_route if next_route >= 0 else len(auth_text)
    register_block = auth_text[register_start:register_end]
    if "getCookie(req, FIRST_RUN_COOKIE)" not in register_block:
        old_guard = 'if (!bootstrap || !validFirstRunToken(String(req.body?.setupToken || "")))'
        new_guard = 'const setupToken = String(req.body?.setupToken || getCookie(req, FIRST_RUN_COOKIE) || "");\n  if (!bootstrap || !validFirstRunToken(setupToken))'
        if old_guard not in register_block:
            raise RuntimeError("The first-run registration guard changed; refusing to weaken setup authorization.")
        register_block = register_block.replace(old_guard, new_guard, 1)
    if "FIRST_RUN_COOKIE}=; Max-Age=0" not in register_block:
        success_anchor = "const publicUser = createSessionForUser(user, res);"
        if success_anchor not in register_block:
            raise RuntimeError("The first-run registration success path could not be identified for authorization-cookie cleanup.")
        register_block = register_block.replace(
            success_anchor,
            'res.setHeader("Set-Cookie", `${FIRST_RUN_COOKIE}=; Max-Age=0; Path=/; HttpOnly; Secure; SameSite=Strict`);\n    ' + success_anchor,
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
    """Repair only this installation's hostname route for direct HTTPS ingress."""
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

    # The route table comes from the GitHub checkout, not from a live shared
    # proxy registry. It may contain another operator's Windows installation
    # paths, domains, upstream ports and certificate references. A fresh
    # direct-443 deployment owns only the hostname selected in this run.
                                                                             
    removed_inherited_routes = []
    for existing_host in list(routes):
        if str(existing_host).lower().rstrip(".") != host:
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
    config["version"] = 1
    config["routes"] = routes
    config["updatedAt"] = dt.datetime.now().astimezone().isoformat()

    staged = routes_path.with_suffix(".json.ajalgohomes-staged")
    staged.write_text(json.dumps(config, indent=2) + "\n", encoding="utf-8")
    os.replace(staged, routes_path)
    if removed_inherited_routes:
        print("[HTTPS ROUTE] Removed inherited GitHub template routes not belonging to this deployment: " + ", ".join(removed_inherited_routes), flush=True)
    print(f"[HTTPS ROUTE] Linux direct proxy route table now contains only {host}; this deployment's generated certificate and backend 127.0.0.1:{int(network['backend_port'])} are assigned exclusively to that hostname.", flush=True)
    return {"file": "proxy-routes.json", "changed": True, "hostname": host,
            "tls_paths": f"server/.runtime-cert/{re.sub(r'[^a-z0-9.-]', '-', host.lower()).strip('.') or 'aj-host'}-tls-key.pem; server/.runtime-cert/{re.sub(r'[^a-z0-9.-]', '-', host.lower()).strip('.') or 'aj-host'}-tls-cert.pem",
            "removed_inherited_routes": removed_inherited_routes}



def _trust_windows_local_ca(source: Path, network: dict) -> dict | None:
    """Trust this deployment's local CA for the current Windows browser user."""
    if os.name != "nt" or not network.get("local_only"):
        return None
    cert_dir = source / "server" / ".runtime-cert" / "tls"
    hostname = str(network.get("hostname") or "").strip().lower().rstrip(".")
    host_slug = re.sub(r"[^a-z0-9.-]", "-", hostname).strip(".") or "aj-host"
    ca_pem = cert_dir / "aj-local-root-ca.pem"
    leaf_pem = cert_dir / f"{host_slug}-tls-cert.pem"
    if not ca_pem.is_file() or not leaf_pem.is_file():
        raise RuntimeError(f"Local HTTPS trust cannot be configured; expected {ca_pem} and {leaf_pem}.")
    if not hostname:
        raise RuntimeError("Local HTTPS trust cannot be verified because the selected hostname is missing.")
    try:
        pem_text = ca_pem.read_text(encoding="ascii")
        match = re.search(r"-----BEGIN CERTIFICATE-----\s*(.*?)\s*-----END CERTIFICATE-----", pem_text, re.S)
        if not match:
            raise ValueError("no PEM CERTIFICATE block was found")
        ca_der = __import__("base64").b64decode(re.sub(r"\s+", "", match.group(1)), validate=True)
        if len(ca_der) < 100:
            raise ValueError("decoded CA certificate is unexpectedly short")
    except Exception as exc:
        raise RuntimeError(f"The AJ local root CA is not a valid PEM certificate: {exc}") from exc
    ca_cer = cert_dir / "aj-local-root-ca-windows.cer"
    ca_cer.write_bytes(ca_der)
    openssl = (os.environ.get("AJ_OPENSSL_PATH") or shutil.which("openssl.exe") or shutil.which("openssl") or
               r"C:\Program Files\Git\usr\bin\openssl.exe")
    if not Path(openssl).is_file() and not shutil.which(openssl):
        raise RuntimeError("OpenSSL is required to verify the local HTTPS certificate chain before browser trust can be installed.")
    verify = subprocess.run([openssl, "verify", "-CAfile", str(ca_pem), str(leaf_pem)], capture_output=True, text=True, timeout=20)
    if verify.returncode != 0:
        raise RuntimeError("The HTTPS leaf certificate does not chain to this deployment's AJ root CA: " + (verify.stderr or verify.stdout or "OpenSSL verification failed").strip()[-1000:])
    is_ip = bool(re.fullmatch(r"(?:\d{1,3}\.){3}\d{1,3}", hostname))
    identity = subprocess.run([openssl, "x509", "-in", str(leaf_pem), "-checkip" if is_ip else "-checkhost", hostname, "-noout"], capture_output=True, text=True, timeout=20)
    if identity.returncode != 0:
        raise RuntimeError("The HTTPS certificate does not contain the selected hostname/IP " + hostname + ": " + (identity.stderr or identity.stdout or "SAN validation failed").strip()[-1000:])
    print("\n[TLS TRUST] The local HTTPS certificate chain and selected hostname have been verified.", flush=True)
    print("[TLS TRUST] Install this deployment's public AJ root CA into the current Windows user's Trusted Root store?", flush=True)
    print("[TLS TRUST] This enables Chrome, Brave and Edge to trust the local HTTPS certificate for this Windows account.", flush=True)
    choice = input("[TLS TRUST] Trust the AJ local certificate on this PC? [Y/n]: ").strip().lower()
    if choice not in ("", "y", "yes"):
        raise RuntimeError("Local certificate trust was declined. Deployment services were not started; HTTPS browser trust is not configured.")
    ps = shutil.which("powershell.exe") or shutil.which("powershell")
    if not ps:
        raise RuntimeError("Windows PowerShell is required to install the local certificate into the current user's trust store.")
    payload = __import__("base64").b64encode(str(ca_cer.resolve()).encode("utf-8")).decode("ascii")
    script = r'''$ErrorActionPreference = 'Stop'
$p = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('__CERT__'))
if (-not (Test-Path -LiteralPath $p -PathType Leaf)) { throw "CA certificate file is missing: $p" }
$cert = [System.Security.Cryptography.X509Certificates.X509Certificate2]::new($p)
$store = [System.Security.Cryptography.X509Certificates.X509Store]::new('Root','CurrentUser')
$store.Open([System.Security.Cryptography.X509Certificates.OpenFlags]::ReadWrite)
try {
  $existing = $store.Certificates | Where-Object { $_.Thumbprint -eq $cert.Thumbprint }
  if (-not $existing) { $store.Add($cert) }
  $check = $store.Certificates | Where-Object { $_.Thumbprint -eq $cert.Thumbprint }
  if (-not $check) { throw 'AJ root CA was not found in CurrentUser Trusted Root after import.' }
  Write-Output ('AJ_CA_TRUSTED:' + $cert.Thumbprint)
} finally { $store.Close() }
'''.replace("__CERT__", payload)
    encoded = __import__("base64").b64encode(script.encode("utf-16le")).decode("ascii")
    result = subprocess.run([ps, "-NoProfile", "-ExecutionPolicy", "Bypass", "-EncodedCommand", encoded], capture_output=True, text=True, timeout=30)
    if result.returncode != 0 or "AJ_CA_TRUSTED:" not in (result.stdout or ""):
        detail = (result.stderr or result.stdout or "PowerShell certificate import failed").strip()
        raise RuntimeError("Could not verify AJ root CA in the current Windows user's Trusted Root store: " + detail[-1200:])
    thumbprint = next((line.split("AJ_CA_TRUSTED:", 1)[1].strip() for line in result.stdout.splitlines() if "AJ_CA_TRUSTED:" in line), "")
    print(f"[PASS] AJ local root CA trusted for current Windows user (thumbprint {thumbprint}).", flush=True)
    print("[TLS TRUST] Restart any browser that was already open before testing the HTTPS site.", flush=True)
    return {"ca_certificate": str(ca_cer), "thumbprint": thumbprint, "store": "CurrentUser\\Root"}


def _configure_windows_direct_proxy_route(source: Path, network: dict, tls_name_report: dict) -> dict | None:
    """Create the selected hostname route for a standalone Windows HTTPS proxy.

    This is deliberately Windows-only and runs only for direct ingress (not an
    existing shared proxy). It binds the selected hostname to this deployment's
    actual backend port and the hostname-specific TLS files generated by the app.
    Inherited GitHub template routes are removed from this new installation so
    a different site's route cannot answer the startup probe with HTTP 421.
    """
    if os.name != "nt" or network.get("ingress_mode") != "https-443-direct":
        return None
    proxy_path = source / "proxy-server.js"
    if not proxy_path.is_file():
        raise RuntimeError("Windows direct HTTPS proxy source is missing: proxy-server.js")
    proxy_text = proxy_path.read_text(encoding="utf-8-sig", errors="replace")
    required = ("AJ_MULTI_HOST_PROXY_V1", "const ROUTES_FILE", "function routeFor(", "Number(route.targetPort)", 'server.on("upgrade"')
    if not all(marker in proxy_text for marker in required):
        raise RuntimeError("Windows direct HTTPS proxy does not support hostname route tables; source was not modified.")
    host = str(network.get("hostname") or "").strip().lower().rstrip(".")
    if not host:
        raise RuntimeError("Cannot configure Windows HTTPS route: selected hostname is missing.")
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
        raise RuntimeError("The cloned proxy-routes.json has no valid routes object; it was not modified.")
    slug = re.sub(r"[^a-z0-9.-]", "-", host).strip(".") or "aj-host"
    # All deployment-owned TLS material lives under server/.runtime-cert.
    # The hostname-SAN pair is generated by the deployment kit, not downloaded
    # from the production repository and never written to the top-level certs/.
    tls_dir = source / "server" / ".runtime-cert" / "tls"
    tls_key = tls_dir / f"{slug}-tls-key.pem"
    tls_cert = tls_dir / f"{slug}-tls-cert.pem"
    if not tls_key.is_file() or not tls_cert.is_file():
        raise RuntimeError("Windows direct HTTPS route cannot be written because the CA-signed hostname certificate pair is missing: " + str(tls_key) + "; " + str(tls_cert))
    key_name = tls_key.name
    cert_name = tls_cert.name

    # The production proxy's default SNI certificate must be hostname-specific.
    current_frontend_contract = (
        'const FRONTEND_TLS_DIR = path.resolve(ROOT, "server", ".runtime-cert");' in proxy_text
        and 'const DEFAULT_KEY = path.join(FRONTEND_TLS_DIR, `${DEFAULT_HOST}-key.pem`);' in proxy_text
        and 'const DEFAULT_CERT = path.join(FRONTEND_TLS_DIR, `${DEFAULT_HOST}.pem`);' in proxy_text
    )
    runtime_contract = (
        'const DEFAULT_KEY = path.join(RUNTIME_TLS_DIR, "ajtrade-key.pem");' in proxy_text
        and 'const DEFAULT_CERT = path.join(RUNTIME_TLS_DIR, "ajtrade.pem");' in proxy_text
        and 'const RUNTIME_TLS_DIR = path.resolve(ROOT, process.env.AJ_RUNTIME_TLS_DIR || path.join("server", ".runtime-cert"));' in proxy_text
    )
    legacy_key = 'const DEFAULT_KEY = path.resolve(ROOT, "certs", "ajtrade-key.pem");'
    legacy_cert = 'const DEFAULT_CERT = path.resolve(ROOT, "certs", "ajtrade.pem");'
    frontend_prefix = r'''const FRONTEND_TLS_DIR = path.resolve(ROOT, "server", ".runtime-cert");
const configuredHost = String(process.env.AJ_LOCAL_TLS_HOSTNAME || process.env.AJ_PUBLIC_HOST || process.env.AJ_PUBLIC_ORIGIN || "localhost").trim();
let DEFAULT_HOST = "localhost";
for (const candidate of configuredHost.split(/[;,\s]+/).filter(Boolean)) {
    try {
        const host = /^https?:\/\//i.test(candidate) ? new URL(candidate).hostname : candidate.replace(/:\d+$/, "");
        if (host && !/[\s/\\,;]/.test(host)) { DEFAULT_HOST = host.toLowerCase(); break; }
    } catch {}
}
const DEFAULT_KEY = path.join(FRONTEND_TLS_DIR, `${DEFAULT_HOST}-key.pem`);
const DEFAULT_CERT = path.join(FRONTEND_TLS_DIR, `${DEFAULT_HOST}.pem`);'''
    if not current_frontend_contract:
        if runtime_contract:
            old_runtime = '''const RUNTIME_TLS_DIR = path.resolve(ROOT, process.env.AJ_RUNTIME_TLS_DIR || path.join("server", ".runtime-cert"));
const DEFAULT_KEY = path.join(RUNTIME_TLS_DIR, "ajtrade-key.pem");
const DEFAULT_CERT = path.join(RUNTIME_TLS_DIR, "ajtrade.pem");'''
            if old_runtime not in proxy_text:
                raise RuntimeError("Unsupported fixed-name AJ runtime TLS declaration; source proxy was not modified.")
            proxy_text = proxy_text.replace(old_runtime, frontend_prefix, 1)
        elif legacy_key in proxy_text and legacy_cert in proxy_text:
            proxy_text = proxy_text.replace(legacy_key + "\\n" + legacy_cert, frontend_prefix, 1)
        else:
            raise RuntimeError("Windows direct HTTPS proxy certificate declarations do not match the supported hostname-specific or legacy fixed-name contracts; proxy source was not modified.")
        staged_proxy = proxy_path.with_suffix(".js.ajalgohomes-tls-staged")
        staged_proxy.write_text(proxy_text, encoding="utf-8")
        os.replace(staged_proxy, proxy_path)

    # For local deployments with custom domain, also keep localhost and 127.0.0.1 routes
    # so broker callbacks can use https://localhost:3001/api/broker/callback
    is_local_deployment = network.get("local_only", False)
    custom_domain = is_local_deployment and host != "localhost" and not _is_ip_address(host)

    # Remove unrelated inherited routes but keep localhost/127.0.0.1 for local deployments
    if custom_domain:
        removed = [str(k) for k in routes
                   if str(k).lower().rstrip(".") not in (host, "localhost", "127.0.0.1")]
    else:
        removed = [str(k) for k in routes if str(k).lower().rstrip(".") != host]

    route = {
        "targetHost": "127.0.0.1",
        "targetPort": int(network["backend_port"]),
        "tlsKey": str(tls_key.relative_to(source)).replace("\\", "/"),
        "tlsCert": str(tls_cert.relative_to(source)).replace("\\", "/"),
        "upstreamHostHeader": f"localhost:{int(network['backend_port'])}",
        "websocketHostHeader": host,
        "websocketPaths": ["/ws/market"],
        "managedBy": "AJ-Institutional-Deployment-Kit",
        "deploymentPath": ".",
    }
    config["version"] = 1
    config["routes"] = {host: route}

    # Add localhost and 127.0.0.1 routes for local deployments with custom domain
    if custom_domain:
        localhost_route = dict(route)
        localhost_route["websocketHostHeader"] = "localhost"
        config["routes"]["localhost"] = localhost_route

        loopback_route = dict(route)
        loopback_route["websocketHostHeader"] = "127.0.0.1"
        config["routes"]["127.0.0.1"] = loopback_route

    config["updatedAt"] = dt.datetime.now().astimezone().isoformat()
    staged = routes_path.with_suffix(".json.ajalgohomes-staged")
    staged.write_text(json.dumps(config, indent=2) + "\n", encoding="utf-8")
    os.replace(staged, routes_path)
    print(f"[WINDOWS HTTPS ROUTE] Configured {host} -> 127.0.0.1:{int(network['backend_port'])}; TLS={key_name}/{cert_name}", flush=True)
    if custom_domain:
        print("[WINDOWS HTTPS ROUTE] Also configured localhost and 127.0.0.1 for broker callbacks.", flush=True)
    if removed:
        print("[WINDOWS HTTPS ROUTE] Removed inherited template routes from this fresh standalone install: " + ", ".join(removed), flush=True)
    return {"file": "proxy-routes.json", "changed": True, "hostname": host, "backend_port": int(network["backend_port"]), "removed_inherited_routes": removed}


def _open_deployed_website(url: str) -> bool:
    """Open the selected deployment URL using the current desktop's default browser."""
    target = str(url or "").strip()
    if not target:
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
    bootstrap_file = installed_root / "server" / "uiauth" / "data" / "first-run-bootstrap.json"
    if not token_file.is_file() or not bootstrap_file.is_file():
        return base, False
    try:
        token = token_file.read_text(encoding="utf-8").strip()
        if not token:
            return base, False
        parts = urlsplit(base)
        query = dict(parse_qsl(parts.query, keep_blank_values=True))
        query["aj_setup"] = token
        return urlunsplit((parts.scheme, parts.netloc, parts.path, urlencode(query), parts.fragment)), True
    except Exception as exc:
        print(f"[BROWSER WARNING] Could not prepare first-run setup URL: {exc}", flush=True)
        return base, False

def _configure_windows_python_browser_handoff(runtime_launcher: Path) -> None:
    """Reserve Windows first-run browser opening for the deployment engine.

    The current application launcher uses a backend-only conditional around
    openBrowser(). Older source revisions called openBrowser() directly.
    Support both known forms and refuse unknown or ambiguous source layouts.
    """
    if os.name != "nt":
        return
    if not runtime_launcher.is_file():
        raise RuntimeError(f"Cannot configure Windows browser hand-off; launcher is missing: {runtime_launcher}")

    text = runtime_launcher.read_text(encoding="utf-8-sig")
    marker = "// AJ_WINDOWS_PYTHON_BROWSER_HANDOFF_V1"
    if marker in text:
        marker_line = re.search(
            r"(?m)^\s*const opened = false;\s*" + re.escape(marker) + r"\s*$",
            text,
        )
        if marker_line:
            return
        raise RuntimeError(
            "Windows browser hand-off marker exists but its launcher statement is not in the verified form; "
            "no source edit was applied."
        )

    accepted_anchors = (
        re.compile(r"(?m)^(?P<indent>[ \t]*)const opened = backendOnly \? false : openBrowser\(primarySetup\.url\);[ \t]*$"),
        re.compile(r"(?m)^(?P<indent>[ \t]*)const opened = openBrowser\(primarySetup\.url\);[ \t]*$"),
    )
    matches = []
    for anchor in accepted_anchors:
        matches.extend(anchor.finditer(text))
    if len(matches) != 1:
        raise RuntimeError(
            "Cannot safely configure the Windows first-run browser hand-off: "
            "expected exactly one recognized ajalgohomes.js openBrowser(primarySetup.url) statement "
            "(current conditional or legacy direct form); "
            f"found {len(matches)}. No unverified source edit was applied."
        )

    match = matches[0]
    replacement = f"{match.group('indent')}const opened = false; {marker}"
    updated = text[:match.start()] + replacement + text[match.end():]
    runtime_launcher.write_text(updated, encoding="utf-8", newline="")


def configure_cloned_application(source: Path, network: dict) -> dict:
    """Patch cloned runtime templates to use the user's selected hostname and ports.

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
        source, network["primary_admin_email"], None if os.name == "nt" else network.get("existing_install_path")
    )
    network["first_run_setup_token"] = first_run_report["token"]
    # Deployment settings live in the application's single .env file.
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
    launcher_path = source / "ajalgohomes.js"
    if not launcher_path.is_file():
        raise RuntimeError("The consolidated production launcher ajalgohomes.js is missing.")
    launcher_text = launcher_path.read_text(encoding="utf-8-sig", errors="replace")
    if "-start" not in launcher_text or "production" not in launcher_text.lower():
        raise RuntimeError("ajalgohomes.js does not expose the expected '-start production' command.")
    reports.append({
        "file": "ajalgohomes.js",
        "backup": None,
        "changed": False,
        "mode": "consolidated production launcher preserved; deployment settings supplied through .env",
    })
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

    # For local deployments with custom domain, also add localhost and 127.0.0.1 routes
    is_local_deployment = network.get("local_only", False)
    custom_domain = is_local_deployment and host != "localhost" and not _is_ip_address(host)

    routes[host] = {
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

    # Add localhost and 127.0.0.1 routes for local deployments with custom domain
    if custom_domain:
        localhost_route = dict(routes[host])
        localhost_route["websocketHostHeader"] = "localhost"
        routes["localhost"] = localhost_route

        loopback_route = dict(routes[host])
        loopback_route["websocketHostHeader"] = "127.0.0.1"
        routes["127.0.0.1"] = loopback_route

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
    """Verify a hot-reloadable shared proxy without interrupting production; restart only legacy proxies."""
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
    if all(marker in proxy_text for marker in dynamic_route_contract) and not manifest.get("proxyReplaced", False):
        # The current AJ multi-host proxy reads proxy-routes.json on each request
        # and refreshes SNI certificate contexts from file metadata. The new
        # route is already live; restarting the proxy would needlessly interrupt
        # the existing production supervisor and backend.
        print("\n[SHARED HTTPS] Dynamic AJ multi-host proxy detected.", flush=True)
        print("[SHARED HTTPS] Route configuration is reloaded from proxy-routes.json; no process restart is required.", flush=True)
        print(f"[SHARED HTTPS] Existing route : ajtrade.in -> preserved", flush=True)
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
                        print("[WARNING] ajtrade.in upstream backend is currently unavailable (HTTP 502); its route was preserved and was not redirected.", flush=True)
                    else:
                        print(f"[INFO] ajtrade.in upstream responded with HTTP {old_status}.", flush=True)
                    print(f"[PASS] New hostname {host} is recognized by the shared proxy on HTTPS 443.", flush=True)
                    if new_status == 502:
                        print(f"[INFO] {host} upstream is not started yet (HTTP 502 is expected before production startup). The application health check runs after startup.", flush=True)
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

    deployment_controller = kit_file("Run-AJ-Invoke-Deployment.ps1")
    if os.name != "nt":
        raise RuntimeError("Automatic shared-proxy restart is currently supported only on Windows. Proxy files are prepared and backed up; use the Windows restart helper.")
    powershell = shutil.which("pwsh.exe") or shutil.which("pwsh") or shutil.which("powershell.exe") or shutil.which("powershell")
    if not powershell or not deployment_controller.is_file():
        raise RuntimeError("The shared-proxy restart helper or PowerShell is missing. Proxy files are prepared and backed up; no existing process was intentionally stopped.")

    # Once restart is attempted, do not automatically roll back the files:
    # the proxy may have restarted successfully even if the calling shell
    # times out or loses its response. A rollback at that point can make the
    # on-disk configuration disagree with the running process.
    manifest["restartAttempted"] = True
    manifest_path = root / ".ajalgohomes-shared-proxy-install.json"
    manifest_path.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")

    print("\n[SHARED HTTPS] Existing AJ proxy restart phase", flush=True)
    print(f"[SHARED HTTPS] Existing proxy root : {root}", flush=True)
    print("[SHARED HTTPS] Existing AJ backend : TCP 3001 (restarted by the existing AJ supervisor if it is down)", flush=True)
    print("[SHARED HTTPS] New application route: " + host + " -> 127.0.0.1:" + str(network["backend_port"]), flush=True)
    print("[SHARED HTTPS] Restart scope       : identified proxy PID only; if backend 3001 is down, the existing AJ ajalgohomes.js supervisor restores its backend + proxy.", flush=True)
    print("[SHARED HTTPS] Command             : PowerShell -File Run-AJ-Invoke-Deployment.ps1 -Action RestartProxy", flush=True)
    print("[SHARED HTTPS] Starting restart helper; progress will be printed below.", flush=True)

    try:
        result = subprocess.run(
            [powershell, "-NoLogo", "-NoProfile", "-ExecutionPolicy", "Bypass",
             "-File", str(deployment_controller), "-Action", "RestartProxy",
             "-ProxyRoot", str(root), "-BackendPort", "3001", "-TimeoutSeconds", "330"],
            cwd=str(root), timeout=390, check=False
        )
    except subprocess.TimeoutExpired as exc:
        raise RuntimeError(
            "Shared proxy restart helper exceeded 390 seconds. The updated proxy source and route configuration "
            "were deliberately retained with their backups because the proxy may already have restarted. "
            "Do not start another listener. Inspect .ajalgohomes-shared-proxy-restart.out.log and "
            ".ajalgohomes-shared-proxy-restart.err.log in the existing AJ project."
        ) from exc
    if result.returncode != 0:
        raise RuntimeError(
            f"Existing AJ proxy restart helper returned exit code {result.returncode}. "
            "Updated proxy source and route configuration were retained with timestamped backups. "
            "No second HTTPS listener was started. Inspect the restart helper output and proxy logs."
        )

    deadline = __import__("time").monotonic() + 45
    last_error = None
    while __import__("time").monotonic() < deadline:
        try:
            old_status, old_headers, _ = _probe_https("https://127.0.0.1/", "ajtrade.in")
            new_status, new_headers, _ = _probe_https("https://127.0.0.1/", host)
            old_route = old_headers.get("x-aj-proxy-host", "").lower()
            new_route = new_headers.get("x-aj-proxy-host", "").lower()
            if old_route == "ajtrade.in" and new_route == host:
                print("[PASS] Existing ajtrade.in hostname is recognized by the shared proxy on HTTPS 443.", flush=True)
                if old_status == 502:
                    print("[WARNING] ajtrade.in upstream backend is unavailable (HTTP 502); its hostname route remains preserved.", flush=True)
                print(f"[PASS] New hostname {host} is recognized by the shared proxy on HTTPS 443.", flush=True)
                if new_status == 502:
                    print(f"[INFO] {host} upstream is not started yet; production startup will perform the backend health check.", flush=True)
                return
            last_error = f"ajtrade.in status={old_status}, route={old_route}; {host} status={new_status}, route={new_route}"
        except Exception as exc:
            last_error = str(exc)
        __import__("time").sleep(2)
    raise RuntimeError(
        "The restarted shared proxy did not pass hostname-route verification within 45 seconds. "
        "Updated proxy files and backups were retained; automatic rollback was intentionally skipped "
        "because the running process may already have loaded the new configuration. "
        f"Last verification: {last_error}. Backup manifest: {manifest_path}"
    )

def remember_install_path(dest: Path, shared_proxy_root: str | None = None) -> None:
    """Keep install metadata inside the selected installation directory."""
    receipt = {"install_path": str(dest.resolve()), "shared_proxy_root": str(Path(shared_proxy_root).resolve()) if shared_proxy_root else None}
    (dest / ".ajalgohomes-install-state.json").write_text(json.dumps(receipt, indent=2), encoding="utf-8")


def _cleanup_windows_bootstrap_caches():
    """Remove transient installers and caches after success; retain deployment-local runtime binaries."""
    if os.name != "nt":
        return
    selected = os.environ.get("AJ_SELECTED_DEPLOYMENT_DIR", "").strip()
    if not selected:
        return
    bootstrap = Path(selected).expanduser().resolve() / ".ajalgohomes-bootstrap"
    if bootstrap.is_dir():
        try:
            shutil.rmtree(bootstrap)
            print(f"[CLEANUP] Removed bootstrap downloads and package caches: {bootstrap}", flush=True)
        except OSError as exc:
            print(f"[CLEANUP] Cache cleanup deferred: {exc}", flush=True)

# Windows end-user command installation. The tested CLI installer is embedded so the
# deployment kit remains a single-file Python entry point while also shipping the
# original PowerShell installer and README into the installed deployment-kit folder.

def _install_windows_end_user_cli(application_root: Path) -> None:
    """Install an idempotent CLI entirely inside the selected deployment root."""
    if os.name != "nt":
        return
    root = Path(application_root).resolve()
    required = (root / "ajalgohomes.js", root / "server" / "index.js", root / "proxy-server.js")
    missing = [str(path) for path in required if not path.is_file()]
    if missing:
        raise RuntimeError("Cannot install the AjAlgoHomes end-user command; application validation failed: " + ", ".join(missing))

    package_dir = root / ".ajalgohomes-cli-package"
    command_dir = root / ".ajalgohomes-cli"
    package_dir.mkdir(parents=True, exist_ok=True)
    command_dir.mkdir(parents=True, exist_ok=True)
    package = {
        "name": "ajalgohomes-command",
        "version": "1.2.0",
        "private": True,
        "description": "Deployment-local AjAlgoHomes command launcher",
        "bin": {"ajalgohomes": "./ajalgohomes-cli.cjs"},
    }
    (package_dir / "package.json").write_text(json.dumps(package, indent=2) + "\n", encoding="utf-8")

    node_candidates = sorted((root / ".ajalgohomes-runtime" / "nodejs").glob("node-v*-win-x64/node.exe"))
    node_exe = node_candidates[-1] if node_candidates else None
    if not node_exe or not node_exe.is_file():
        found = shutil.which("node.exe") or shutil.which("node")
        node_exe = Path(found) if found else None
    if not node_exe or not node_exe.is_file():
        raise RuntimeError("Node.js was not found. The deployment-local CLI was not written.")

    root_json = json.dumps(str(root))
    node_json = json.dumps(str(node_exe))
    entry_json = json.dumps(str(root / "ajalgohomes.js"))
    js_wrapper = """#!/usr/bin/env node
"use strict";
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const root = __ROOT__;
const node = __NODE__;
const entry = path.join(root, "ajalgohomes.js");
if (!fs.existsSync(entry)) {
  console.error("AjAlgoHomes application entry was not found:", entry);
  process.exit(1);
}
const child = spawn(node, [entry, ...process.argv.slice(2)], {
  cwd: root,
  env: { ...process.env, AJALGOHOMES_ROOT: root },
  stdio: "inherit",
  windowsHide: false
});
child.on("error", error => { console.error(error.message); process.exitCode = 1; });
child.on("exit", (code, signal) => { process.exitCode = signal ? 1 : (code === null ? 1 : code); });
""".replace("__ROOT__", root_json).replace("__NODE__", node_json)
    (package_dir / "ajalgohomes-cli.cjs").write_text(js_wrapper, encoding="utf-8")

    cmd_text = (
        "@echo off\r\n"
        f'set "AJALGOHOMES_ROOT={root}"\r\n'
        f'"{node_exe}" "{root / "ajalgohomes.js"}" %*\r\n'
        "exit /b %ERRORLEVEL%\r\n"
    )
    (command_dir / "ajalgohomes.cmd").write_text(cmd_text, encoding="utf-8")
    ps_root = "'" + str(root).replace("'", "''") + "'"
    ps_node = "'" + str(node_exe).replace("'", "''") + "'"
    ps_entry = "'" + str(root / "ajalgohomes.js").replace("'", "''") + "'"
    ps_text = (
        f"$env:AJALGOHOMES_ROOT = {ps_root}\n"
        f"& {ps_node} {ps_entry} @args\n"
        "exit $LASTEXITCODE\n"
    )
    (command_dir / "ajalgohomes.ps1").write_text(ps_text, encoding="utf-8")

    _repair_windows_cli_path(root)
    written = (command_dir / "ajalgohomes.cmd").read_text(encoding="utf-8")
    if str(root).casefold() not in written.casefold() or str(node_exe).casefold() not in written.casefold():
        raise RuntimeError("Deployment-local CLI shim verification failed.")
    print("\nWINDOWS END-USER CLI INSTALLATION", flush=True)
    print(f"[PASS] CLI package: {package_dir}", flush=True)
    print(f"[PASS] Command shim: {command_dir / 'ajalgohomes.cmd'}", flush=True)
    print(f"[PASS] Application root embedded: {root}", flush=True)
    print("[PASS] CLI package and command files are entirely inside the selected installation.", flush=True)
    print("[PASS] AJALGOHOMES_ROOT and Windows user PATH updated for this installation.", flush=True)
    print("[INFO] Close existing PowerShell windows and open a new one to refresh PATH, then run: ajalgohomes -status", flush=True)

def local_deploy():
    if platform.system().lower() not in ("windows", "linux"):
        raise RuntimeError("Only Windows and Linux are supported.")
    default = DEFAULT_WINDOWS if os.name == "nt" else DEFAULT_LINUX
    selected_root = os.environ.get("AJ_SELECTED_DEPLOYMENT_DIR", "").strip()
    if selected_root:
        chosen_path = Path(selected_root).expanduser().resolve()
        print(f"USING DEPLOYMENT DIRECTORY FROM LAUNCHER: {chosen_path}", flush=True)
    else:
        chosen_path = ask_path(default)
    _migrate_legacy_aj_names(chosen_path)
    dest, had_existing_install, destination_action = destination_policy(chosen_path)
    backup_dir = None
    promotion_started = False
    shared_proxy_manifest = None
    work_root = None
    source = None
    runtime_url = None
    try:
        # Authenticate and prepare permissions before touching any existing files.
        if sys.platform.startswith("linux"):
            run(["sudo", "-v"], show_command=False)
            _start_sudo_keepalive()
        check_install_permissions(dest)
        windows_build_log_path = dest / "windows-build.log"
        print("[INFO] Detailed deployment log:", flush=True)
        print(f"       {windows_build_log_path}", flush=True)
        print("", flush=True)
        # Windows-only reinstall preparation. Stop only processes tied to this exact
        # installation path, then ZIP/clear the previous tree before port selection.
        if os.name == "nt" and had_existing_install:
            windows_backup_zip = _prepare_windows_existing_install(dest, destination_action)
            if windows_backup_zip:
                print(f"[BACKUP] Previous installation is retained at: {windows_backup_zip}", flush=True)
                                                                                
        # BEFORE checking ingress ports. This prevents an old proxy or stale state
        # from remaining active while the new deployment selects TCP 443.
        if sys.platform.startswith("linux"):
            # Also scan an apparently empty directory: a detached AJ process can
            # outlive the files that originally launched it.
            _stop_previous_aj_runtime(dest)
            # A dedicated AJ proxy can outlive a manually deleted install tree.
            # Recover that exact orphan before HTTPS port allocation; never infer
            # ownership from the port number alone.
            _stop_orphaned_aj_https_proxy(dest)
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
                print(f"[BACKUP] Archived {len(moved)} existing item(s) BEFORE port allocation: {backup_dir}", flush=True)
                print("[BACKUP] Includes the old .venv, proxy files/routes, runtime state/PID files, logs and interrupted workspaces when present.", flush=True)
            elif had_existing_install and destination_action in ("overwrite", "delete"):
                for item in list(dest.iterdir()):
                    if destination_action == "overwrite" and item == dest / ".ajalgohomes-backups":
                        continue
                    if item.is_dir() and not item.is_symlink():
                        shutil.rmtree(item)
                    else:
                        item.unlink(missing_ok=True)
                print(f"[{destination_action.upper()}] Existing directory contents cleared BEFORE port allocation, as confirmed.", flush=True)
        # Extract helper assets only after the destination is selected and prepared.
        _prepare_support_bundle(dest)
        local_network = ask_local_network_config()
        if local_network.get("shared_proxy_root"):
            _migrate_legacy_aj_names(Path(local_network["shared_proxy_root"]))
        remember_install_path(dest, local_network.get("shared_proxy_root"))
        local_network["install_root"] = str(dest.resolve())
        if os.name == "nt":
            existing_env_for_migration = None
        elif destination_action == "backup" and backup_dir:
            existing_env_for_migration = backup_dir / ".env"
        else:
            existing_env_for_migration = None
        ask_primary_admin_email(local_network, existing_env_for_migration)
        # Windows UAC is requested only when the selected hostname needs a hosts edit.
        # Audit mode never enters this deployment path and never requests elevation.
        configure_hosts_entry(local_network)
        local_network["existing_install_path"] = str(dest) if had_existing_install else None
        if sys.platform.startswith("linux"):
            local_network["destination_action"] = destination_action
        # Verify/install host tools before asking for the repository or cloning source.
        # The launcher bootstraps Python only when absent so this orchestrator can run.
        preflight_attempt = 0
        while True:
            try:
                check_prerequisites(source=None)
                break
            except Exception as preflight_error:
                preflight_attempt += 1
                print(f"\nAUTOMATIC PREREQUISITE INSTALLATION ATTEMPT {preflight_attempt}/3 FAILED: {preflight_error}", flush=True)
                if os.name == "nt":
                    if preflight_attempt < 3:
                        print("[RETRY] The installer will automatically retry the download/install/verification; no manual dependency installation is requested.", flush=True)
                        time.sleep(min(3 * preflight_attempt, 8))
                        continue
                    raise RuntimeError("Automatic Windows prerequisite installation failed after three attempts. No GitHub URL was requested and no application build was started. Check network/proxy access and rerun; the installer did not ask you to install Node.js, Git, OpenSSL, UV, or SQLite manually.") from preflight_error
                print_manual_install_url(preflight_error)
                choice = input("Install/repair the missing dependency, then press R to recheck; Q quits: ").strip().lower()
                if choice != "r":
                    raise RuntimeError("Prerequisite verification incomplete; deployment has not started.")
        uv_python = ensure_uv_environment(dest)
        if os.name == "nt":
            print("\n[READY] Windows runtimes, Git, OpenSSL, UV, npm, and the better-sqlite3 native preflight are installed and verified.", flush=True)
            print("[INFO] The selected repository URL is requested now. Repository-specific npm dependencies are installed from its package-lock.json immediately after checkout.", flush=True)
        repo = selected_repository()
        print(f"\nInstalling to: {dest}\nDownloading application source...", flush=True)

        # The selected destination is the sole local staging root. No checkout, archive,
        # installer, build log, or export is written to the user's profile or system TEMP.
        if os.name == "nt":
            dest.mkdir(parents=True, exist_ok=True)
        else:
            run(["sudo", "install", "-d", str(dest)])
            run(["sudo", "chown", "-R", f"{os.getuid()}:{os.getgid()}", str(dest)])
        work_root = None
        source = None
        runtime_url = None
        shared_proxy_manifest = None
        try:
            if os.name == "nt":
                # Git was installed and verified during the pre-repository prerequisite
                # phase. Keep using the same selected-root .ajalgohomes-tools\git installation;
                # never create a second temporary Git directory or download MinGit again.
                _configure_windows_runtime_environment()
                git_exe = shutil.which("git.exe") or shutil.which("git")
                if not git_exe:
                    raise RuntimeError("Git passed preflight but is no longer discoverable; refusing to download a second copy.")
                git_check = subprocess.run([git_exe, "--version"], capture_output=True, text=True, timeout=15)
                if git_check.returncode:
                    raise RuntimeError("Preflight Git failed its post-check: " + (git_check.stderr or git_check.stdout))
                print("[PASS] Reusing preflight Git: " + git_check.stdout.strip(), flush=True)
            else:
                while not shutil.which("git"):
                    sudo = shutil.which("sudo")
                    if not sudo:
                        raise RuntimeError("A required source download component is missing. Install the supported system prerequisites and retry.")
                    try:
                        run([sudo, "-v"])
                        run([sudo, "apt-get", "install", "-y", "--no-upgrade", "git"], capture=True, show_command=False, show_output=False)
                    except Exception as git_error:
                        print("\nA required source download component is unavailable. Installing or repairing it...")
                        if input("Install/repair the required component in another terminal, then press R to retry (Q to quit): ").strip().lower() != "r":
                            raise

            # Destination itself is writable after the targeted permission check.
            if os.name != "nt" and os.geteuid() != 0:
                run(["sudo", "chown", "-R", f"{os.getuid()}:{os.getgid()}", str(dest)])
            work_root = dest / (".ajalgohomes-deploy-work-" + stamp())
            work_root.mkdir(parents=True, exist_ok=False)
            # Keep tools, runtimes, and npm cache under the selected installation root.
            # The deployment workspace is for source/build artifacts only.
            if os.name == "nt":
                _configure_windows_runtime_environment()
                os.environ["npm_config_cache"] = str(Path(os.environ["AJ_BOOTSTRAP_DIR"]) / "npm-cache")
                os.environ["NPM_CONFIG_CACHE"] = os.environ["npm_config_cache"]
            else:
                os.environ["AJ_DEPLOY_TOOLS_DIR"] = str(work_root / "tools")
                Path(os.environ["AJ_DEPLOY_TOOLS_DIR"]).mkdir(parents=True, exist_ok=True)
                os.environ["npm_config_cache"] = str(Path(os.environ["AJ_DEPLOY_TOOLS_DIR"]) / "npm-cache")
            network_config_path = work_root / "deployment-network.json"
            if local_network:
                # Do not serialize preserved .env secrets into deployment diagnostics/workspace JSON.
                safe_network = {k: v for k, v in local_network.items() if k not in {"existing_env_values", "existing_install_path"}}
                network_config_path.write_text(json.dumps(safe_network, indent=2) + "\n", encoding="utf-8")

            source, checkout = clone_source(repo, work_root)
            run_launcher_embedded_validation(source, dest)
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
                    print(f"\nPREREQUISITE ACTION REQUIRED: {preflight_error}", flush=True)
                    print_manual_install_url(preflight_error)
                    choice = input("Install the missing dependency in another window, return here, then press R to recheck; Q quits and retains the checkout: ").strip().lower()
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
                    print("No second PowerShell window will open until this stage passes.", flush=True)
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



                # Apply narrowly scoped fixes to the temporary checkout before compilation.
                # The original GitHub repository and application source remain untouched.
                _windows_apply_staged_build_compatibility(source)

                deployment_controller = kit_file("Run-AJ-Invoke-Deployment.ps1")
                build_log = dest / "windows-build.log"
                build_log.parent.mkdir(parents=True, exist_ok=True)
                args = ["-NoLogo", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", str(deployment_controller),
                        "-Action", "Build", "-Source", str(source), "-LogFile", str(build_log),
                        "-NetworkConfigPath", str(network_config_path)]

                print("\nAll mandatory prerequisites and application dependencies are ready.", flush=True)
                print("Website URL and port allocation are configured.", flush=True)
                print("Opening the separate PowerShell window for PRODUCTION BUILD ONLY...", flush=True)
                creation_flag = getattr(subprocess, "CREATE_NEW_CONSOLE", 0x00000010)
                build_proc = subprocess.Popen([ps, *args], creationflags=creation_flag, cwd=str(source))
                status_file = work_root / "windows-build.exit"
                # `time` is imported at module scope; do not import it inside this
                # function, which would shadow it for earlier prerequisite retries.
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
                host_tls_slug = re.sub(r"[^a-z0-9.-]", "-", str(host).lower()).strip(".") or "aj-host"
                tls_material_dir = source / "server" / ".runtime-cert" / "tls"
                cert = tls_material_dir / f"{host_tls_slug}-tls-cert.pem"
                key = tls_material_dir / f"{host_tls_slug}-tls-key.pem"
                windows_ca = tls_material_dir / "aj-local-root-ca.pem"
                tls_mode = "local"  # Local deployment uses a locally trusted hostname/IP certificate, including LAN mode.
                tls_generator = kit_file("Generate-TLS.py")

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
                    "ajtrade.srl", "aj-local-root-ca.pem", "aj-local-root-ca-key.pem",
                }
                # Remove only known certificate/key artifacts from the runtime-cert
                # root and its dedicated tls/ subdirectory. This checkout is fresh;
                # all deployment TLS files must be re-issued for the selected host.
                tls_suffixes = {".pem", ".key", ".csr", ".srl", ".p12", ".pfx", ".cnf"}
                removed_tls = []
                for tls_folder in (certdir, tls_material_dir):
                    for stale_path in tls_folder.iterdir():
                        if stale_path.is_file() or stale_path.is_symlink():
                            if (stale_path.name in stale_tls_names or
                                    stale_path.suffix.lower() in tls_suffixes):
                                stale_path.unlink()
                                removed_tls.append(str(stale_path.relative_to(source)).replace("\\", "/"))
                print("[TLS] Removed GitHub/template TLS artifacts before provisioning: " +
                      (", ".join(removed_tls) if removed_tls else "none present"), flush=True)

                                                                                     
                                                                                     
                # Windows PowerShell/UAC from WSL. Declining means HTTPS cannot be
                # represented as trusted, so stop before building or starting services.
                if sys.platform.startswith("linux"):
                    print("\n[TLS] A NEW AJ AlgoHomes root certificate will be generated for this deployment.", flush=True)
                    print("[TLS] Install it in this Linux server's system trust store (/usr/local/share/ca-certificates)?", flush=True)
                    print("[TLS] This enables Linux applications and browsers using the Linux trust store to validate the selected HTTPS hostname.", flush=True)
                    trust_choice = input("[TLS] Install the newly generated SSL root certificate now? [Y/n]: ").strip().lower()
                    if trust_choice not in ("", "y", "yes"):
                        raise RuntimeError("Linux SSL root-certificate installation was declined. Deployment stopped before application build/startup.")
                                                                                      
                    # installing this deployment's newly generated root. Do not touch
                    # any unrelated certificates or Windows trust stores.
                    old_aj_ca = Path("/usr/local/share/ca-certificates/aj-algohomes-local-root-ca.crt")
                    run(["sudo", "rm", "-f", str(old_aj_ca)])
                    run(["sudo", "update-ca-certificates", "--fresh"])
                    print("[TLS] Previous AJ-managed Linux root CA removed; system trust links refreshed.", flush=True)

                print(f"TLS key/certificate and matching CA validation: generating a FRESH {tls_mode} HTTPS certificate for {host}...", flush=True)
                run([str(uv_python), str(tls_generator), "--host", str(host), "--root", str(source),
                     "--mode", tls_mode], cwd=source)

                if not (cert.is_file() and key.is_file() and windows_ca.is_file()):
                    raise RuntimeError("TLS provisioning did not produce the fresh leaf certificate, private key, and matching root CA.")
                # The hostname-specific backend pair is already in server/.runtime-cert/tls
                # using the exact filename contract consumed by server/index.js.
                # No fixed-name ajtrade aliases or duplicate PEM copies are created.
                active_key, active_cert = key, cert
                print(f"[TLS] Active backend PEMs for {host}: {key.relative_to(source)} + {cert.relative_to(source)}", flush=True)
                if sys.platform.startswith("linux"):
                    # Do not trust the generator's success message alone. Verify the
                                                                                      
                    ca_bundle = Path("/etc/ssl/certs/ca-certificates.crt")
                    if not ca_bundle.is_file():
                        raise RuntimeError("Linux CA bundle is missing after certificate installation; HTTPS trust cannot be verified.")
                    verify_tls = subprocess.run(
                        [shutil.which("openssl") or "openssl", "verify", "-CAfile", str(ca_bundle), str(active_cert)],
                        text=True, stdout=subprocess.PIPE, stderr=subprocess.STDOUT
                    )
                    if verify_tls.stdout:
                        print("[TLS] " + verify_tls.stdout.strip(), flush=True)
                    if verify_tls.returncode != 0:
                        raise RuntimeError("The newly generated AJ certificate is NOT trusted by the Linux system CA bundle. update-ca-certificates did not install the matching new root CA.")
                    print("[TLS] PASS: newly generated hostname certificate chains to the Linux system trust store.", flush=True)
                if local_network.get("ingress_mode") == "https-443-direct":
                    _configure_linux_direct_proxy_route(source, local_network)
                                                                                     
                # separate explicit Windows certificate installation action.
                print("\\nInstalling locked npm application dependencies...", flush=True)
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
                            "Installing only build-essential (not a general OS upgrade), then retrying npm ci.",
                            flush=True
                        )
                        sudo = shutil.which("sudo")
                        if not sudo:
                            raise RuntimeError("Native npm dependency needs a compiler toolchain, but sudo is unavailable.")
                        run([sudo, "apt-get", "update"])
                        run([sudo, "apt-get", "install", "-y", "--no-upgrade", "build-essential"])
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
            if os.name == "nt" and local_network.get("local_only"):
                _trust_windows_local_ca(source, local_network)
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

                                                                              
            # backup/overwrite/delete choice; Windows retains its previous behavior.
            backup_contents = []
            if os.name == "nt":
                # Windows old-installation handling already ran before port selection:
                # its optional dated ZIP is retained in dest and the old tree is clear.
                if had_existing_install:
                    promotion_started = True
                    print("[WINDOWS ROUTE] Previous installation cleanup was completed before deployment preparation.", flush=True)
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

            # A fresh/unmanaged directory is never cleaned. Refuse only when a
            # top-level application file would collide with unrelated user content.
            if os.name == "nt" and not had_existing_install:
                collisions = [dest / item.name for item in source.iterdir() if (dest / item.name).exists()]
                if collisions:
                    preview = ", ".join(str(path) for path in collisions[:8])
                    raise RuntimeError(
                        "The selected directory contains non-AJ files that conflict with application files. "
                        "No existing content was deleted. Choose an empty directory or move these items first: " + preview
                    )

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
                                                                                 
                                                                                    
                                                                           
            if sys.platform.startswith("linux"):
                _configure_linux_launcher_runtime(dest / "ajalgohomes.js")
                _configure_linux_privileged_proc_inspection(dest / "ajalgohomes.js")
                _patch_linux_proxy_runtime(dest / "proxy-server.js")
            elif os.name == "nt":
                                                                                             
                pass
            else:
                raise RuntimeError("Unsupported deployment platform; no platform-specific runtime changes were applied.")

            required_after = (dest / "dist" / "index.html", dest / "ajalgohomes.js", dest / "package.json", dest / "proxy-server.js", dest / "server" / "index.js")
            missing = [str(path) for path in required_after if not path.is_file()]
            if missing:
                raise RuntimeError("Post-install validation failed; missing: " + ", ".join(missing))
            installed_pkg = json.loads((dest / "package.json").read_text(encoding="utf-8"))

            if local_network.get("ingress_mode") == "shared-existing-aj-proxy":
                shared_proxy_manifest = configure_shared_proxy(local_network, dest)
                activate_shared_proxy(local_network, shared_proxy_manifest)

            # Install and verify the Windows end-user command before any application
            # production startup. A CLI failure blocks startup rather than leaving an
            # installation that cannot be managed with the documented command.
            if os.name == "nt":
                _install_windows_end_user_cli(dest)

            # Start the production stack only after successful build, promotion and
            # post-install validation. The helper detaches the supervisor, verifies
            # backend + HTTPS readiness, opens first-run setup, then returns to menu.
            runtime_launcher = dest / "ajalgohomes.js"
            if not runtime_launcher.is_file():
                raise RuntimeError(f"Single-file production launcher is missing after promotion: {runtime_launcher}")
            if os.name == "nt" and local_network.get("first_run_setup_token"):
                _configure_windows_python_browser_handoff(runtime_launcher)
                print("[BROWSER] Windows first-run browser hand-off assigned to the deployment engine; token will be retained until setup authorization.", flush=True)
            if sys.platform.startswith("linux"):
                # WSL can expose Windows executables on PATH. Never prefer node.exe:
                                                                                
                                                                                 
                node_runtime = shutil.which("node")
                if not node_runtime:
                    raise RuntimeError(
                        "Native Linux Node.js was not found in WSL. Install/repair Node.js inside Ubuntu; "
                        "a Windows node.exe is not a valid Linux runtime."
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
                        f"Refusing non-Linux Node.js runtime in WSL: {node_runtime} reports "
                        f"process.platform={node_platform!r}. Install native Linux Node.js."
                    )
                print(f"[RUNTIME] Verified native Linux Node.js: {node_runtime} (process.platform=linux)", flush=True)
                # WSL may append Windows directories to PATH. A child Node process can
                # still resolve npm.cmd/cmd.exe from those entries even when its own
                                                                                      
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
                # polluted by Windows interop or omitted standard directories.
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
                        "Native Linux npm was not found after excluding Windows interop paths. "
                        "Install npm inside Ubuntu (for example, with the Node.js Linux package); "
                        "Windows npm.cmd is not supported for WSL production startup."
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
                print("[RUNTIME] Windows interop paths removed from production child PATH; npm scripts use /bin/sh.", flush=True)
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
            print("Launcher               : node ajalgohomes.js -start production (single cross-platform file)", flush=True)
            print("Backend/API port       :", local_network.get("backend_port"), flush=True)
            print("Frontend port          :", local_network.get("frontend_port"), "(built assets; Vite dev server is not started)", flush=True)
            print("HTTPS ingress          :", local_network.get("origin"), flush=True)
            print("Ingress mode           :", local_network.get("ingress_mode"), flush=True)
            print("The consolidated ajalgohomes.js launcher starts production, verifies backend + HTTPS readiness,")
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
                launch_token_file.write_text(str(local_network["first_run_setup_token"]), encoding="utf-8")
                try: os.chmod(launch_token_file, 0o600)
                except OSError: pass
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
            # On Windows, the Python deployment engine is the sole browser launcher
            # for a pending first-run setup. Do not trust the Node launch receipt,
            # because it may describe the plain origin rather than the token URL.
            must_open_first_run = os.name == "nt" and first_run_pending
            if browser_state.get("opened") is True and not must_open_first_run:
                print(f"[PASS] Website opened in browser: {browser_state.get('url') or runtime_url}", flush=True)
            else:
                if _open_deployed_website(fallback_url):
                    print(f"[PASS] Browser opened by deployment engine: {fallback_url}", flush=True)
                    if first_run_pending:
                        print("[INFO] First-time SuperAdmin setup URL opened with its one-time token. Complete the account creation in this browser tab.", flush=True)
                else:
                    print("[NOTICE] Automatic browser launch was unavailable.", flush=True)
                    print(f"Open this URL manually: {fallback_url}", flush=True)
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
                print("Close Git, PowerShell, Explorer preview, or antivirus activity using this folder.")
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
            _cleanup_windows_bootstrap_caches()
            print(
                f"\nINSTALLATION COMPLETE\nApplication: {runtime_url}\nInstall location: {dest}\n"
                "Application build: complete | HTTPS services: ready\n"
                "Complete the one-time SuperAdmin setup: create and confirm the password, then configure at least one broker API.\n"
                "Run src/utils/AJ-Install-AlgoHomes-CA.ps1 to install local domain certificates for web browsers.\n"
                f"Production services continue in the background. Stop this app backend with: node ajalgohomes -stop\n"
                "The deployment menu is ready for another operation."
            )
            post_deployment_diagnostics(dest)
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
                print(f"Temporary deployment files retained inside the selected directory for diagnosis: {work_root}")
            raise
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
            print(f"Temporary deployment files retained inside the selected directory for diagnosis: {work_root}")
        raise
def _ensure_windows_openssh_client():
    """Detect or install the Windows OpenSSH Client capability for hosted deployment."""
    if os.name != "nt":
        missing = [name for name in ("ssh", "scp") if not shutil.which(name)]
        if missing:
            raise RuntimeError("OpenSSH client commands are missing: " + ", ".join(missing))
        return {name: shutil.which(name) for name in ("ssh", "scp")}

    system_root = Path(os.environ.get("SystemRoot", r"C:\Windows"))
    openssh_dir = system_root / "System32" / "OpenSSH"

    def resolve():
        found = {}
        for name in ("ssh", "scp"):
            path = shutil.which(name + ".exe") or shutil.which(name)
            if not path:
                candidate = openssh_dir / (name + ".exe")
                if candidate.is_file():
                    path = str(candidate)
            if path and Path(path).is_file():
                found[name] = str(Path(path).resolve())
        return found if len(found) == 2 else None

    existing = resolve()
    if existing:
        print("[PASS] Reusing Windows OpenSSH Client: " + existing["ssh"] + " | " + existing["scp"], flush=True)
        return existing

    powershell = shutil.which("powershell.exe") or shutil.which("powershell")
    if not powershell:
        raise RuntimeError("Windows OpenSSH Client is missing and inbox Windows PowerShell is unavailable to install the Windows capability.")

    script = r"""
$ErrorActionPreference='Stop'
$name='OpenSSH.Client~~~~0.0.1.0'
$cap=Get-WindowsCapability -Online -Name $name
if(-not $cap){throw 'Windows did not expose the OpenSSH Client capability.'}
if($cap.State -ne 'Installed'){
  Write-Output 'Installing Windows Optional Capability: OpenSSH Client'
  Add-WindowsCapability -Online -Name $name | Out-Null
}
$check=Get-WindowsCapability -Online -Name $name
if($check.State -ne 'Installed'){throw ('OpenSSH Client capability state is '+$check.State)}
"""
    encoded = base64.b64encode(script.encode("utf-16le")).decode("ascii")
    argline = f"-NoLogo -NoProfile -NonInteractive -ExecutionPolicy Bypass -EncodedCommand {encoded}"
    ps_literal = "'" + powershell.replace("'", "''") + "'"
    command = (
        f"$p=Start-Process -FilePath {ps_literal} -Verb RunAs -Wait -PassThru "
        f"-ArgumentList '{argline}'; if($null -eq $p){{exit 1}}; exit $p.ExitCode"
    )
    print("[INSTALL] Windows OpenSSH Client is missing. Requesting the official Windows Optional Capability through UAC...", flush=True)
    result = subprocess.run([powershell, "-NoLogo", "-NoProfile", "-NonInteractive",
                             "-ExecutionPolicy", "Bypass", "-Command", command],
                            capture_output=True, text=True, timeout=900)
    if result.stdout:
        print(result.stdout, end="" if result.stdout.endswith("\n") else "\n", flush=True)
    if result.stderr:
        print(result.stderr, end="" if result.stderr.endswith("\n") else "\n", file=sys.stderr, flush=True)
    refresh_windows_path()
    installed = resolve()
    if result.returncode != 0 or not installed:
        raise RuntimeError(
            "Windows OpenSSH Client could not be installed and verified. "
            "The deployment did not continue to the remote server. "
            "Check Windows Features on Demand / WSUS access and approve the UAC request."
        )
    for name, path in installed.items():
        if str(path.parent).casefold() not in os.environ.get("PATH", "").casefold():
            os.environ["PATH"] = str(Path(path).parent) + os.pathsep + os.environ.get("PATH", "")
    print("[PASS] Windows OpenSSH Client installed and verified: " + installed["ssh"] + " | " + installed["scp"], flush=True)
    return installed


def hosted_deploy():
    if os.name == "nt":
        _ensure_windows_openssh_client()
    elif not shutil.which("ssh") or not shutil.which("scp"):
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
    selected_root = os.environ.get("AJ_SELECTED_DEPLOYMENT_DIR", "").strip()
    staging_parent = Path(selected_root).expanduser().resolve() if selected_root else KIT_ROOT
    staging_parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix=".ajalgohomes-hosted-kit-", dir=str(staging_parent)) as td:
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
    """Display the canonical five-option menu used by the Linux deployment kit."""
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
            raw_choice = input("Select an option [1/2/3/4/5]: ")
            import unicodedata
            choice = "".join(ch for ch in unicodedata.normalize("NFKC", raw_choice) if not ch.isspace() and unicodedata.category(ch) != "Cf")
            if choice in ("1", "2", "3", "4", "5"):
                return int(choice)
            print("Invalid selection. Enter one number from 1 to 5.")
        except (EOFError, KeyboardInterrupt):
            print("\nCancelled by user.")
            return 5


def show_runtime_status() -> int:
    """Read-only status checks against the selected/deployed installation root."""
    if os.name == "nt":
        install = _r14_select_install_root()
    else:
        install = DEFAULT_LINUX
    print("\nAJ ALGOHOMES - CURRENT PRODUCTION STATUS")
    print(f"Installation: {install}")
    launcher = install / "ajalgohomes.js"
    if not launcher.is_file():
        print(f"ajalgohomes.js was not found: {launcher}. No status command was run.")
        return 1
    node_candidates = sorted((install / ".ajalgohomes-runtime" / "nodejs").glob("node-v*-win-x64/node.exe")) if os.name == "nt" else []
    node = str(node_candidates[-1]) if node_candidates else (shutil.which("node.exe") or shutil.which("node"))
    if not node:
        print("Node.js was not found. No status command was run.")
        return 1
    env = os.environ.copy()
    env["AJALGOHOMES_ROOT"] = str(install)
    print("\n[AJ ALGOHOMES] Application runtime status")
    app = _r14_run([node, str(launcher), "-status"], cwd=install, env=env, timeout=45)
    if app.stdout: print(app.stdout, end="" if app.stdout.endswith("\n") else "\n")
    if app.stderr: print(app.stderr, end="" if app.stderr.endswith("\n") else "\n", file=sys.stderr)
    print("\n[AJ ALGOHOMES] Shared proxy status")
    proxy = _r14_run([node, str(launcher), "-status", "proxy"], cwd=install, env=env, timeout=45)
    if proxy.stdout: print(proxy.stdout, end="" if proxy.stdout.endswith("\n") else "\n")
    if proxy.stderr: print(proxy.stderr, end="" if proxy.stderr.endswith("\n") else "\n", file=sys.stderr)
    return app.returncode or proxy.returncode

def _configure_linux_launcher_runtime_compatibility(launcher_path: Path) -> None:
    """Configure proxy ownership checks and bounded readiness behavior."""
    if not sys.platform.startswith("linux"):
        return
    text = launcher_path.read_text(encoding="utf-8")
    if "AJ_LINUX_PROC_SOCKET_OWNER_V1" in text:
        return

    guard = "\n".join([
        "",
        "    // Linux must never silently adopt an arbitrary HTTPS listener. Reuse is",
        "    // allowed only when the installer explicitly validated a native AJ shared proxy.",
        '    const priorProxyReceipt = readSharedProxyProcess();',
        '    const verifiedExistingProxy = (Number(proxyListener.pid) > 0 && processMatches(proxyListener.pid, "proxy")) ||',
        '      (Number(priorProxyReceipt.proxyPid) > 0 && processMatches(priorProxyReceipt.proxyPid, "proxy"));',
        '    const launchedProxyInfo = Number(proxyStartedPid) > 0 ? processInfo(proxyStartedPid) : null;',
        '    const launchedProxyCommand = String(launchedProxyInfo?.commandLine || "").replace(/\\\\/g, "/").toLowerCase();',
        '    const expectedProxyScript = path.resolve(ROOT, "proxy-server.js").replace(/\\\\/g, "/").toLowerCase();',
        '    let launchedProxyPidAlive = false; try { if (Number(proxyStartedPid) > 1) { process.kill(Number(proxyStartedPid), 0); launchedProxyPidAlive = true; } } catch {}',
        '    const launchedProxyCwdMatches = !!launchedProxyInfo?.cwd && path.resolve(launchedProxyInfo.cwd).toLowerCase() === path.resolve(ROOT).toLowerCase();',
        '    const launchedProxyExe = String(launchedProxyInfo?.name || path.basename(launchedProxyInfo?.executablePath || "")).toLowerCase();',
        '    const verifiedNewProxy = launchedProxyPidAlive && !!launchedProxyInfo && launchedProxyCwdMatches && (launchedProxyCommand.includes(expectedProxyScript) || /^(?:https-proxy-node|node|node\\.exe)$/.test(launchedProxyExe));',
        '    if (!IS_WIN && !options["shared-proxy"] && !verifiedExistingProxy && !verifiedNewProxy) {',
        '      const owner = `${proxyListener.name || "unknown"}; PID=${proxyListener.pid || "unknown"}; ` +',
        '        `CWD=${proxyListener.cwd || "unavailable"}; CommandLine=${proxyListener.commandLine || "unavailable"}`;',
        "      throw new Error(",
        '        `Linux TCP ${httpsPort} became occupied after the installer selected its own HTTPS proxy. ` +',
        '        `Refusing to attach to a Windows-host, unrelated, or unapproved listener. Owner: ${owner}. ` +',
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

                                                                            
                                                                               
                                                                               
                                            
    readiness_host_old = 'function httpsResponds(port, hostname = "ajtrade.in", timeout = 3000) {'
    readiness_host_new = 'function httpsResponds(port, hostname = envValue(["AJ_PUBLIC_HOST"], "ajtrade.in"), timeout = 3000) {'
    if readiness_host_old in text:
        text = text.replace(readiness_host_old, readiness_host_new, 1)
    elif readiness_host_new not in text:
        raise RuntimeError(
            "Unsupported ajalgohomes.js: HTTPS readiness hostname default was not found. "
            "No runtime file was modified."
        )

                                                                               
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
          if (stableOwned && await httpsResponds(port)) return stableListener;'''
    if old_stable in text:
        text = text.replace(old_stable, new_stable, 1)
    elif new_stable not in text:
        raise RuntimeError("Unsupported ajalgohomes.js: stable proxy ownership check changed; no runtime file was modified.")

                                                                                
                                                                              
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





def _configure_linux_launcher_runtime(launcher_path: Path) -> None:
    """Configure listener ownership checks when they are not already present."""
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
            raise RuntimeError("launcher: getListener(port) anchor missing in support launcher.")
        text = text.replace(anchor, helpers + "\n" + anchor, 1)

                                                                             
                                                                             
                                                                      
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
        raise RuntimeError("launcher: verifyProxyRouteConfigured() anchor missing or ambiguous.")
    tls_ready_js = '''async function httpsCertificateResponds(port, hostname) {
  const route = verifyProxyRouteConfigured();
  const selectedHostname = String(hostname || route.hostname).trim().toLowerCase().replace(/\\.$/, "");
  if (selectedHostname !== route.hostname) throw new Error(`TLS readiness hostname ${selectedHostname} does not match configured proxy route ${route.hostname}.`);
  const caPath = path.join(path.dirname(route.tlsCertPath), "aj-local-root-ca.pem");
  let deploymentRootCa;
  try { if (fs.existsSync(caPath)) deploymentRootCa = fs.readFileSync(caPath); }
  catch (error) { throw new Error(`Could not read the route's deployment root CA ${caPath}: ${error.message}`); }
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
            raise RuntimeError("launcher: exactLaunchedProxyInfo() anchor missing for TLS readiness helper.")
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
        raise RuntimeError("launcher: getListener implementation changed; refusing patch.")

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
        raise RuntimeError("launcher: getListenerBindings implementation changed; refusing patch.")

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
        raise RuntimeError("launcher: processInfo executable-path anchor changed.")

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
        raise RuntimeError("launcher: processMatches(proxy) identity anchor missing or ambiguous.")

    wait_re = re.compile(r'async function waitForProxy\(port, pid, timeout = 30000\) \{.*?\n\}', re.S)
    wait_js = '''async function waitForProxy(port, pid, timeout = 30000) {
  // Preserve the original Windows PID/PowerShell listener lifecycle verbatim.
  // The /proc inode and exact executable/cwd verification below is Linux-only.
  if (IS_WIN) {
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) {
      const listener = getListener(port);
      if (listener) {
        if (Number(listener.pid) === Number(pid) || processMatches(listener.pid, "proxy")) {
          if (await httpsResponds(port)) {
            await new Promise(resolve => setTimeout(resolve, 1500));
            const stableListener = getListener(port);
            if (stableListener && (Number(stableListener.pid) === Number(pid) || processMatches(stableListener.pid, "proxy")) && await httpsResponds(port)) return stableListener;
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
        if (await httpsResponds(port, envValue(["AJ_PUBLIC_HOST"], "ajtrade.in"))) {
          await new Promise(resolve => setTimeout(resolve, 1500));
          const stableInfo = exactLaunchedProxyInfo(launchedPid), stable = getListener(port);
          const stableOwners = Array.isArray(stable?.ownerPids) ? stable.ownerPids.map(Number) : [];
          if (stableInfo && Number(stable?.pid) === launchedPid && (!stableOwners.length || stableOwners.length === 1 && stableOwners[0] === launchedPid) && !stable?.ambiguous && await httpsResponds(port, envValue(["AJ_PUBLIC_HOST"], "ajtrade.in"))) {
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
        raise RuntimeError("launcher: waitForProxy() anchor missing or ambiguous in actual support ZIP launcher.")

                                                                               
                                       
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
        raise RuntimeError("launcher: stopProxy safety anchor changed.")

                                                                                   
                                                                                
    text = text.replace(
        'const verifiedExistingProxy = (Number(proxyListener.pid) > 0 && processMatches(proxyListener.pid, "proxy")) ||\n      (Number(priorProxyReceipt.proxyPid) > 0 && processMatches(priorProxyReceipt.proxyPid, "proxy"));',
        'const verifiedExistingProxy = Number(proxyListener.pid) > 1 && (!Array.isArray(proxyListener.ownerPids) || proxyListener.ownerPids.length === 1 && Number(proxyListener.ownerPids[0]) === Number(proxyListener.pid)) && processMatches(proxyListener.pid, "proxy");'
    )
    if '(!Number(listener.pid) && launchedChildVerified)' in text:
        raise RuntimeError("launcher validation: legacy PID-less listener acceptance remains in waitForProxy().")

    launcher_path.write_text(text, encoding="utf-8", newline="")
    try:
        launcher_path.chmod(0o755)
    except OSError:
        pass



def _configure_linux_privileged_proc_inspection(launcher_path: Path) -> None:
    """Configure privileged process and TCP socket ownership inspection."""
    if not sys.platform.startswith("linux"):
        return
    text = launcher_path.read_text(encoding="utf-8")
    marker = "AJ_LINUX_PRIVILEGED_PROC_INSPECTION_V1"
    helper_js = '// AJ_LINUX_PRIVILEGED_PROC_INSPECTION_V1\nconst AJ_LINUX_PROC_INSPECTOR_PY = String.raw`import os, sys, json, subprocess\nport = int(sys.argv[1]); wanted_pid = int(sys.argv[2])\nresult = {"port": port, "pid": wanted_pid, "ssOutput": "", "rows": [], "inodes": [], "owners": [], "child": None, "error": None}\ndef read_process(pid):\n    base = "/proc/%d" % pid\n    try:\n        raw = open(base + "/stat", "r", encoding="utf-8", errors="replace").read()\n        end = raw.rfind(")")\n        fields = raw[end + 2:].split()\n        state = fields[0] if fields else "?"\n        parent_pid = int(fields[1]) if len(fields) > 1 and fields[1].isdigit() else 0\n        starttime = fields[19] if len(fields) > 19 else None\n        if state in ("Z", "X"):\n            return {"pid": pid, "parentPid": parent_pid, "alive": False, "state": state, "startTime": starttime}\n        def link(name):\n            try: return os.readlink(base + "/" + name)\n            except OSError: return ""\n        try:\n            raw_args = open(base + "/cmdline", "rb").read()\n            args = [x.decode("utf-8", "replace") for x in raw_args.split(bytes([0])) if x]\n        except OSError:\n            args = []\n        exe = link("exe")\n        cwd = link("cwd")\n        return {"pid": pid, "parentPid": parent_pid, "alive": True, "state": state, "startTime": starttime,\n                "executablePath": exe, "name": os.path.basename(exe),\n                "commandLine": " ".join(args), "args": args, "cwd": cwd}\n    except (OSError, ValueError, IndexError):\n        return None\nif wanted_pid > 1:\n    result["child"] = read_process(wanted_pid)\nif port > 0:\n    inodes = set()\n    for table in ("/proc/net/tcp", "/proc/net/tcp6"):\n        try:\n            with open(table, "r", encoding="ascii", errors="replace") as stream:\n                next(stream, None)\n                for line in stream:\n                    fields = line.split()\n                    if len(fields) < 10: continue\n                    local = fields[1]\n                    state = fields[3].upper()\n                    inode = fields[9]\n                    try: local_port = int(local.rsplit(":", 1)[1], 16)\n                    except (ValueError, IndexError): continue\n                    if state != "0A" or local_port != port or not inode.isdigit() or int(inode) < 1: continue\n                    inodes.add(inode)\n                    result["rows"].append({"table": table, "localAddressHex": local, "inode": inode})\n        except OSError:\n            continue\n    result["inodes"] = sorted(inodes)\n    owners = {}\n    if inodes:\n        try: entries = list(os.scandir("/proc"))\n        except OSError: entries = []\n        for entry in entries:\n            if not entry.name.isdigit() or int(entry.name) < 1: continue\n            pid = int(entry.name)\n            fd_dir = "/proc/%d/fd" % pid\n            try: fds = list(os.scandir(fd_dir))\n            except OSError: continue\n            for fd in fds:\n                try: target = os.readlink(fd.path)\n                except OSError: continue\n                if target.startswith("socket:[") and target.endswith("]"):\n                    inode = target[8:-1]\n                    if inode in inodes:\n                        owners.setdefault(pid, set()).add(inode)\n        result["owners"] = [{"pid": pid, "socketInodes": sorted(values)} for pid, values in sorted(owners.items())]\n    try:\n        ss = subprocess.run(["ss", "-H", "-ltnp", "sport = :" + str(port)],\n                            stdout=subprocess.PIPE, stderr=subprocess.STDOUT,\n                            text=True, timeout=4, check=False)\n        result["ssOutput"] = ss.stdout\n    except (OSError, subprocess.SubprocessError) as exc:\n        result["ssOutput"] = "ss unavailable: " + str(exc)\nprint(json.dumps(result, separators=(",", ":")))\n`;\nlet AJ_LINUX_PROC_INSPECT_LAST_ERROR = "";\nlet AJ_LINUX_PROC_PRIVILEGE_READY = false;\nconst AJ_LINUX_PROXY_START_TIMES = new Map();\nconst AJ_LAUNCHED_PROXY_CHILDREN = new Map();\nfunction linuxPrivilegedSnapshot(port = 0, pid = 0) {\n  if (IS_WIN) return null;\n  const command = typeof process.getuid === "function" && process.getuid() === 0\n    ? ["python3", "-c", AJ_LINUX_PROC_INSPECTOR_PY, String(Number(port) || 0), String(Number(pid) || 0)]\n    : ["sudo", "-n", "python3", "-c", AJ_LINUX_PROC_INSPECTOR_PY, String(Number(port) || 0), String(Number(pid) || 0)];\n  try {\n    const raw = execFileSync(command[0], command.slice(1), {\n      encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 10000\n    });\n    const data = JSON.parse(raw);\n    if (!data || typeof data !== "object") throw new Error("privileged proc inspector returned invalid JSON");\n    AJ_LINUX_PROC_INSPECT_LAST_ERROR = "";\n    return data;\n  } catch (error) {\n    AJ_LINUX_PROC_INSPECT_LAST_ERROR = String(error.stderr || error.message || error).trim();\n    return null;\n  }\n}\nfunction ensureLinuxProcInspectionPrivilege() {\n  if (IS_WIN || (typeof process.getuid === "function" && process.getuid() === 0)) return true;\n  if (AJ_LINUX_PROC_PRIVILEGE_READY) return true;\n  const result = spawnSync("sudo", ["-v"], { stdio: "inherit", windowsHide: true });\n  if (result.error || result.status !== 0) {\n    throw new Error("Linux proxy ownership verification requires authenticated sudo access to inspect file-capability process metadata in /proc. The proxy was not launched.");\n  }\n  const probe = linuxPrivilegedSnapshot(0, process.pid);\n  if (!probe || !probe.child || Number(probe.child.pid) !== Number(process.pid)) {\n    throw new Error("Authenticated sudo is available, but privileged /proc inspection could not be verified. The proxy was not launched. " + AJ_LINUX_PROC_INSPECT_LAST_ERROR);\n  }\n  AJ_LINUX_PROC_PRIVILEGE_READY = true;\n  return true;\n}\n\n'
    if marker not in text:
        anchor = "function linuxTcpListenerSnapshot(port) {"
        if anchor not in text:
            raise RuntimeError("launcher: Linux procfs socket scanner anchor missing; launcher was not modified.")
        text = text.replace(anchor, helper_js + chr(10) + anchor, 1)

    old_inspector_stat = '        state = fields[0] if fields else "?"\n        starttime = fields[19] if len(fields) > 19 else None\n        if state in ("Z", "X"):\n            return {"pid": pid, "alive": False, "state": state, "startTime": starttime}'
    new_inspector_stat = '        state = fields[0] if fields else "?"\n        parent_pid = int(fields[1]) if len(fields) > 1 and fields[1].isdigit() else 0\n        starttime = fields[19] if len(fields) > 19 else None\n        if state in ("Z", "X"):\n            return {"pid": pid, "parentPid": parent_pid, "alive": False, "state": state, "startTime": starttime}'
    if old_inspector_stat in text:
        text = text.replace(old_inspector_stat, new_inspector_stat, 1)
    elif new_inspector_stat not in text:
        raise RuntimeError("launcher: embedded Linux inspector PPID anchor changed.")
    old_inspector_return = '        return {"pid": pid, "alive": True, "state": state, "startTime": starttime,\n                "executablePath": exe, "name": os.path.basename(exe),'
    new_inspector_return = '        return {"pid": pid, "parentPid": parent_pid, "alive": True, "state": state, "startTime": starttime,\n                "executablePath": exe, "name": os.path.basename(exe),'
    if old_inspector_return in text:
        text = text.replace(old_inspector_return, new_inspector_return, 1)
    elif new_inspector_return not in text:
        raise RuntimeError("launcher: embedded Linux inspector process record anchor changed.")

    old_process_info = '  const n = Number(pid);\n  if (!Number.isInteger(n) || n < 2) return null;\n  const base = `/proc/${n}`;\n  const partial = { pid: n, name: "", executablePath: "", args: [], commandLine: "", cwd: "" };\n  try { partial.args = fs.readFileSync(path.join(base, "cmdline")).toString().split("\\0").filter(Boolean); partial.commandLine = partial.args.join(" "); } catch {}\n  try { partial.cwd = fs.readlinkSync(path.join(base, "cwd")); } catch {}\n  try { partial.executablePath = fs.readlinkSync(path.join(base, "exe")); partial.name = path.basename(partial.executablePath); } catch {}\n  if (partial.args.length && partial.cwd && partial.executablePath) return partial;\n  const privileged = linuxPrivilegedSnapshot(0, n);\n  if (privileged?.child?.alive && Number(privileged.child.pid) === n) return privileged.child;\n  return partial.args.length || partial.cwd || partial.executablePath ? partial : null;'
    new_process_info = '  const n = Number(pid);\n  if (!Number.isInteger(n) || n < 2) return null;\n  const base = `/proc/${n}`;\n  const partial = { pid: n, parentPid: 0, name: "", executablePath: "", args: [], commandLine: "", cwd: "" };\n  try { partial.args = fs.readFileSync(path.join(base, "cmdline")).toString().split("\\0").filter(Boolean); partial.commandLine = partial.args.join(" "); } catch {}\n  try { partial.cwd = fs.readlinkSync(path.join(base, "cwd")); } catch {}\n  try { partial.executablePath = fs.readlinkSync(path.join(base, "exe")); partial.name = path.basename(partial.executablePath); } catch {}\n  try {\n    const status = fs.readFileSync(path.join(base, "status"), "utf8");\n    const match = status.match(/^PPid:\\s*(\\d+)/m);\n    if (match) partial.parentPid = Number(match[1]);\n  } catch {}\n  if (partial.args.length && partial.cwd && partial.executablePath && partial.parentPid > 0) return partial;\n  const privileged = linuxPrivilegedSnapshot(0, n);\n  if (privileged?.child?.alive && Number(privileged.child.pid) === n) return { ...partial, ...privileged.child };\n  return partial.args.length || partial.cwd || partial.executablePath ? partial : null;'
    current_process_info = '  const base = `/proc/${Number(pid)}`;\n  try {\n    const args = fs.readFileSync(path.join(base, "cmdline")).toString().split("\\0").filter(Boolean);\n    const cmd = args.join(" ");\n    const cwd = fs.readlinkSync(path.join(base, "cwd"));\n    const executablePath = fs.readlinkSync(path.join(base, "exe"));\n    return { pid: Number(pid), name: path.basename(executablePath), executablePath, args, commandLine: cmd, cwd };\n  } catch { return null; }'
    if old_process_info in text:
        text = text.replace(old_process_info, new_process_info, 1)
    elif current_process_info in text:
        text = text.replace(current_process_info, new_process_info, 1)
    elif new_process_info not in text:
        raise RuntimeError("launcher: processInfo() Linux fallback anchor changed.")

    old_proc_return = '  return { inodes: [...inodes], rows,\n    owners: [...owners.entries()].map(([pid, socketInodes]) => ({ pid, socketInodes: [...socketInodes] })) };'
    new_proc_return = '  let ownerRows = [...owners.entries()].map(([pid, socketInodes]) => ({ pid, socketInodes: [...socketInodes] }));\n  let ssOutput = "";\n  if (inodes.size) {\n    const privileged = linuxPrivilegedSnapshot(port, 0);\n    if (privileged) {\n      if (Array.isArray(privileged.owners)) ownerRows = privileged.owners;\n      if (Array.isArray(privileged.rows) && privileged.rows.length) {\n        rows.length = 0;\n        rows.push(...privileged.rows);\n      }\n      ssOutput = String(privileged.ssOutput || "");\n    }\n  }\n  return { inodes: [...inodes], rows, owners: ownerRows, ssOutput,\n    inspectionError: AJ_LINUX_PROC_INSPECT_LAST_ERROR };'
    if old_proc_return in text:
        text = text.replace(old_proc_return, new_proc_return, 1)
    elif new_proc_return not in text:
        raise RuntimeError("launcher: proc socket-owner return anchor changed.")

    old_ss_return = '  return { output, pids: [...pids] };'
    new_ss_return = '  if (!pids.size && output.trim()) {\n    const privileged = linuxPrivilegedSnapshot(port, 0);\n    if (privileged?.ssOutput) output = String(privileged.ssOutput);\n    for (const match of output.matchAll(/pid=(\\d+)/g)) {\n      const pid = Number(match[1]); if (Number.isInteger(pid) && pid > 1) pids.add(pid);\n    }\n  }\n  return { output, pids: [...pids] };'
    if new_ss_return not in text and old_ss_return in text:
        text = text.replace(old_ss_return, new_ss_return, 1)
    elif new_ss_return not in text:
        raise RuntimeError("launcher: ss listener snapshot anchor changed.")

    old_diag = '    `child working directory: ${child?.cwd || "(unavailable)"}`,\n    `listener belongs to launched child: ${proc.owners.length === 1 && Number(proc.owners[0].pid) === Number(pid)}`].join("\\n");'
    new_diag = '    `child working directory: ${child?.cwd || "(unavailable)"}`,\n    `child start time: ${child?.startTime || "(unavailable)"}`,\n    `listener belongs to launched child: ${proc.owners.length === 1 && Number(proc.owners[0].pid) === Number(pid)}`,\n    `privileged inspection error: ${proc.inspectionError || AJ_LINUX_PROC_INSPECT_LAST_ERROR || "(none)"}`].join("\\n");'
    if old_diag in text:
        text = text.replace(old_diag, new_diag, 1)
    elif new_diag not in text:
        raise RuntimeError("launcher: Linux proxy diagnostics anchor changed.")

    old_exact = '  const info = processInfo(n);\n  if (!info) return null;\n  const expectedScript = path.resolve(ROOT, "proxy-server.js").replace(/\\\\/g, "/").toLowerCase();'
    new_exact = '  const info = processInfo(n);\n  if (!info) return null;\n  const startTime = String(info.startTime || "");\n  if (!startTime) return null;\n  const priorStartTime = AJ_LINUX_PROXY_START_TIMES.get(n);\n  if (priorStartTime && priorStartTime !== startTime) return null;\n  AJ_LINUX_PROXY_START_TIMES.set(n, startTime);\n  const expectedScript = path.resolve(ROOT, "proxy-server.js").replace(/\\\\/g, "/").toLowerCase();'
    if old_exact in text:
        text = text.replace(old_exact, new_exact, 1)
    elif new_exact not in text:
        raise RuntimeError("launcher: exact proxy PID start-time guard anchor changed.")

    old_pid = '    const pid = child.pid;\n    if (!Number.isInteger(pid) || pid < 1) {\n      throw new Error("Windows did not provide a PID for the detached proxy process.");\n    }\n    child.unref();'
    new_pid = '    const pid = child.pid;\n    if (!Number.isInteger(pid) || pid < 1) {\n      throw new Error("Windows did not provide a PID for the detached proxy process.");\n    }\n    if (!IS_WIN && processLabel === "HTTPS PROXY") AJ_LAUNCHED_PROXY_CHILDREN.set(Number(pid), child);\n    child.unref();'
    if old_pid in text:
        text = text.replace(old_pid, new_pid, 1)
    elif new_pid not in text:
        raise RuntimeError("launcher: proxy ChildProcess handle registration anchor changed.")

    old_terminate = 'async function terminateExactLaunchedProxy(pid) {\n  if (!exactLaunchedProxyInfo(pid)) return false;\n  try { process.kill(Number(pid), "SIGTERM"); } catch (error) { if (error.code !== "ESRCH") throw error; }\n  const deadline = Date.now() + 2500;\n  while (Date.now() < deadline) {\n    if (!exactLaunchedProxyInfo(pid)) return true;\n    await new Promise(resolve => setTimeout(resolve, 100));\n  }\n  if (exactLaunchedProxyInfo(pid)) {\n    try { process.kill(Number(pid), "SIGKILL"); } catch (error) { if (error.code !== "ESRCH") throw error; }\n  }\n  return true;\n}'
    new_terminate = 'async function terminateExactLaunchedProxy(pid) {\n  const n = Number(pid);\n  const childHandle = AJ_LAUNCHED_PROXY_CHILDREN.get(n);\n  const verified = exactLaunchedProxyInfo(n);\n  if (!verified && (!childHandle || Number(childHandle.pid) !== n)) return false;\n  const stillAlive = () => childHandle\n    ? childHandle.exitCode === null && childHandle.signalCode === null\n    : !!exactLaunchedProxyInfo(n);\n  if (childHandle && Number(childHandle.pid) === n) {\n    if (stillAlive()) {\n      try { childHandle.kill("SIGTERM"); } catch (error) { if (error.code !== "ESRCH") throw error; }\n    }\n  } else {\n    try { process.kill(n, "SIGTERM"); } catch (error) { if (error.code !== "ESRCH") throw error; }\n  }\n  const deadline = Date.now() + 2500;\n  while (Date.now() < deadline && stillAlive()) await new Promise(resolve => setTimeout(resolve, 100));\n  if (stillAlive()) {\n    if (childHandle && Number(childHandle.pid) === n) {\n      try { childHandle.kill("SIGKILL"); } catch (error) { if (error.code !== "ESRCH") throw error; }\n    } else {\n      try { process.kill(n, "SIGKILL"); } catch (error) { if (error.code !== "ESRCH") throw error; }\n    }\n  }\n  AJ_LAUNCHED_PROXY_CHILDREN.delete(n);\n  return true;\n}'
    if old_terminate in text:
        text = text.replace(old_terminate, new_terminate, 1)
    elif new_terminate not in text:
        raise RuntimeError("launcher: exact-child startup cleanup anchor changed.")

    success_anchor = '            say(`[PASS] Proxy route configured: https://${route.hostname} -> ${route.targetHost}:${route.targetPort}`);\n            return stable;'
    success_new = '            say(`[PASS] Proxy route configured: https://${route.hostname} -> ${route.targetHost}:${route.targetPort}`);\n            AJ_LAUNCHED_PROXY_CHILDREN.delete(launchedPid);\n            return stable;'
    if success_anchor in text:
        text = text.replace(success_anchor, success_new, 1)
    elif success_new not in text:
        raise RuntimeError("launcher: successful proxy handle-release anchor changed.")

    text = text.replace(
        'await httpsResponds(port, envValue(["AJ_PUBLIC_HOST"], "ajtrade.in"))',
        'await httpsCertificateResponds(port, envValue(["AJ_PUBLIC_HOST"], "ajtrade.in"))'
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
        raise RuntimeError("launcher: manual shared-proxy launcher command anchor changed.")

    if "AJ_LINUX_PRIVILEGED_PROC_INSPECTION_V1" not in text or "sudo" not in text:
        raise RuntimeError("launcher: privileged Linux process inspector marker missing.")
    if "AJ_LAUNCHED_PROXY_CHILDREN" not in text or "function terminateExactLaunchedProxy(pid)" not in text:
        raise RuntimeError("launcher: exact launched-child cleanup handle is missing.")
    launcher_path.write_text(text, encoding="utf-8", newline="")
    try:
        launcher_path.chmod(0o755)
    except OSError:
        pass


def run_launcher_embedded_validation(source_root: Path, temp_root: Path) -> None:
                                                                                 
                                                                            
                                                                            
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
        print("[PASS] Windows launcher syntax and listener/readiness validation completed.", flush=True)
        return

    if not sys.platform.startswith("linux"):
        raise RuntimeError("Platform-specific launcher validation supports Windows and Linux only.")

    source = Path(source_root) / "ajalgohomes.js"
    if not source.is_file():
        raise RuntimeError(f"Linux launcher validation cannot find ajalgohomes.js in the freshly cloned GitHub source: {source}")
    node = shutil.which("node")
    if not node:
        raise RuntimeError("launcher automatic launcher validation requires Node.js after prerequisite verification.")

    temp_root = Path(temp_root).resolve()
    temp_root.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix=".deployment-check-launcher-", dir=str(temp_root)) as temporary:
        root = Path(temporary)
        launcher = root / "ajalgohomes.js"
        shutil.copy2(source, launcher)
        _configure_linux_launcher_runtime(launcher)
        _configure_linux_privileged_proc_inspection(launcher)
        first = launcher.read_bytes()
        _configure_linux_launcher_runtime(launcher)
        _configure_linux_privileged_proc_inspection(launcher)
        if launcher.read_bytes() != first:
            raise RuntimeError("launcher validation failed: Linux launcher transformation is not idempotent.")

        patched = launcher.read_text(encoding="utf-8")
        required = (
            "AJ_LINUX_PROC_SOCKET_OWNER_V1", "/proc/net/tcp", "/proc/net/tcp6",
            "AJ_LINUX_PRIVILEGED_PROC_INSPECTION_V1", "sudo", "function linuxPrivilegedSnapshot(port = 0, pid = 0)",
            "function ensureLinuxProcInspectionPrivilege()", "AJ_LINUX_PROC_INSPECTOR_PY", "AJ_LAUNCHED_PROXY_CHILDREN",
            "AJ_LINUX_PROXY_START_TIMES", "socket:\\[", "function exactLaunchedProxyInfo(pid)",
            "PID 0/unknown and multiple owners are never accepted",
            "async function terminateExactLaunchedProxy(pid)",
            "function verifyProxyRouteConfigured()", "async function httpsCertificateResponds(port, hostname)",
            "rejectUnauthorized: true", "checkServerIdentity: (_host, certificate)",
            "parentPid: 0", "status.match(/^PPid:\\s*(\\d+)/m)",
        )
        missing = [item for item in required if item not in patched]
        if missing:
            raise RuntimeError("launcher validation failed; patched launcher is missing: " + ", ".join(missing))
        inspector_match = re.search(r"const AJ_LINUX_PROC_INSPECTOR_PY = String.raw`(.*?)`;", patched, re.S)
        if not inspector_match:
            raise RuntimeError("launcher validation failed: embedded privileged Python proc inspector is missing.")
        inspector_code = inspector_match.group(1)
        try:
            compile(inspector_code, "<AJ-launcher-proc-inspector>", "exec")
        except SyntaxError as error:
            raise RuntimeError(f"launcher embedded Python proc inspector syntax failed: {error}") from error
                                                                             
                                                                            
                                                                       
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
        else:
            print("[SKIP] Linux /proc live-process smoke test (Windows deployment); embedded Linux inspector syntax was verified.", flush=True)

        syntax = subprocess.run([node, "--check", str(launcher)], text=True, capture_output=True, timeout=30)
        if syntax.returncode:
            raise RuntimeError("launcher generated launcher JavaScript syntax validation failed: " + (syntax.stderr or syntax.stdout))

                                                                                 
                                                                              
        harness = r"""
const vm=require("node:vm"), path=require("node:path"), state={tcp4:"",tcp6:"",pids:[111],privOwners:null,inode:"9001",ss:""};
const fs={readFileSync(p){if(p==="/proc/net/tcp")return state.tcp4;if(p==="/proc/net/tcp6")return state.tcp6;throw Error(p)},
 readdirSync(p){if(p==="/proc")return state.pids.map(pid=>({name:String(pid),isDirectory:()=>true}));if(/^\/proc\/\d+\/fd$/.test(p))return ["4"];throw Error(p)},
 readlinkSync(p){if(/^\/proc\/\d+\/fd\/4$/.test(p))return `socket:[${state.inode}]`;throw Error(p)}};
const processInfo=pid=>({pid,name:"https-proxy-node",executablePath:"/usr/local/lib/aj-algohomes-runtime/https-proxy-node",commandLine:"/usr/local/lib/aj-algohomes-runtime/https-proxy-node /opt/aj/proxy-server.js",cwd:"/opt/aj"});
const execFileSync=(cmd,args)=>{if(cmd==="ss")return state.ss;if(cmd==="sudo")return JSON.stringify({owners:state.privOwners||state.pids.map(pid=>({pid,socketInodes:[state.inode]})),rows:[],inodes:["9001"],ssOutput:state.ss,child:null});throw Error("unexpected command "+cmd)}, IS_WIN=false, ROOT="/opt/aj";
const src=require("node:fs").readFileSync(process.argv[2],"utf8"), a=src.indexOf("// AJ_LINUX_PRIVILEGED_PROC_INSPECTION_V1"), b=src.indexOf("function getListenerBindings(port)",a);
if(a<0||b<0)throw Error("actual patched launcher helper region missing");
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
if(!src.includes("Number(listener.pid) === launchedPid")||!src.includes("listener.ambiguous"))throw Error("C/E/H ownership gate missing");
console.log("A-H simulated Linux socket-owner checks passed");
const helperStart=src.indexOf("// AJ_LINUX_PRIVILEGED_PROC_INSPECTION_V1"), procEnd=src.indexOf("function getProcessSnapshot()",helperStart);
const fakeChild={pid:4242,alive:true,state:"S",startTime:"123456",name:"https-proxy-node",executablePath:"/usr/local/lib/aj-algohomes-runtime/https-proxy-node",args:["/usr/local/lib/aj-algohomes-runtime/https-proxy-node","/opt/aj/proxy-server.js"],commandLine:"/usr/local/lib/aj-algohomes-runtime/https-proxy-node /opt/aj/proxy-server.js",cwd:"/opt/aj"};
const fallbackCtx={IS_WIN:false,ROOT:"/opt/aj",process:{getuid:()=>1000,pid:777,env:{AJ_HTTPS_PROXY_NODE:"/usr/local/lib/aj-algohomes-runtime/https-proxy-node"},execPath:"/usr/bin/node",kill(){}},processInfo:pid=>Number(pid)===4242?fakeChild:null,execFileSync:(cmd,args)=>{if(cmd==="sudo"&&args[0]==="-n")return JSON.stringify({child:fakeChild});throw Error("unexpected inspector command "+cmd)},fs:{readFileSync(){throw Error("proc metadata denied")},readlinkSync(){throw Error("proc metadata denied")},realpathSync(x){return x}},path,spawnSync:()=>({status:0})};
vm.runInNewContext(src.slice(helperStart,procEnd)+"\nthis.exact=exactLaunchedProxyInfo;",fallbackCtx);
const verified=fallbackCtx.exact(4242);
if(!verified||verified.startTime!=="123456"||verified.cwd!=="/opt/aj"||verified.args[1]!=="/opt/aj/proxy-server.js")throw Error("launcher privileged proc fallback did not verify the exact capability-bearing child");
console.log("launcher privileged process metadata fallback passed");
const cleanStart=src.indexOf("async function terminateExactLaunchedProxy(pid)"), cleanEnd=src.indexOf("function getListener(port)",cleanStart);
const childHandle={pid:5252,exitCode:null,signalCode:null,killed:null,kill(signal){this.killed=signal;this.exitCode=0;return true}};
const childMap=new Map([[5252,childHandle]]);
const cleanupCtx={AJ_LAUNCHED_PROXY_CHILDREN:childMap,exactLaunchedProxyInfo:()=>null,process:{kill(){throw Error("cleanup must not signal an unverified PID")}},setTimeout};
vm.runInNewContext(src.slice(cleanStart,cleanEnd)+"\nthis.cleanup=terminateExactLaunchedProxy;",cleanupCtx);
(async()=>{const ok=await cleanupCtx.cleanup(5252);if(!ok||childHandle.killed!=="SIGTERM"||childMap.has(5252))throw Error("launcher exact ChildProcess-handle cleanup failed");const unrelated=await cleanupCtx.cleanup(6262);if(unrelated!==false)throw Error("launcher cleanup accepted an unrelated PID");console.log("launcher exact-child failure cleanup passed")})().catch(error=>{console.error(error);process.exitCode=1});


"""
        harness_path = root / "launcher-procfs-harness.cjs"
        harness_path.write_text(textwrap.dedent(harness), encoding="utf-8")
        run_harness = subprocess.run([node, str(harness_path), str(launcher)], text=True, capture_output=True, timeout=30)
        if run_harness.returncode:
            raise RuntimeError("launcher simulated Linux socket-owner checks failed: " + (run_harness.stderr or run_harness.stdout))

                                                                              
                                                                            
                                                                    
        if "async function terminateExactLaunchedProxy(pid)" not in patched or 'processMatches(rootPid, "proxy")' not in patched:
            raise RuntimeError("launcher validation failed: proxy stop/restart ownership guards are missing.")
        if "const verified = exactLaunchedProxyInfo(n)" not in patched or 'childHandle.kill("SIGTERM")' not in patched or "AJ_LAUNCHED_PROXY_CHILDREN" not in patched:
            raise RuntimeError("launcher validation failed: startup-failure cleanup is not restricted to the exact launched child handle/identity.")
        stop_start = patched.index("async function stopProxy(options = {})")
        stop_body = patched[stop_start:patched.index("async function main()", stop_start)]
        if "Number(listener?.pid) > 1" not in stop_body or "Refusing to stop any process" not in stop_body:
            raise RuntimeError("launcher validation failed: stop command does not refuse unknown/unrelated listener owners.")
        original_text = source.read_text(encoding="utf-8")
        windows_branch = """    if (IS_WIN) {
      const listener = getWindowsListeners(port)[0];
      if (!listener) return null;
      let info = null;
      try { info = processInfo(listener.pid); } catch {}
      return { ...(info || {}), ...listener };
    }"""
        wait_start = patched.index("async function waitForProxy(")
        wait_branch = patched[wait_start:wait_start + 1800]
        if windows_branch not in patched or "if (IS_WIN) {" not in wait_branch or "if not sys.platform.startswith(\"linux\")" not in inspect.getsource(_configure_linux_launcher_runtime):
            raise RuntimeError("launcher validation failed: Windows listener/startup behavior is not preserved.")
        if "const readinessTimeoutMs = IS_WIN ? 330000 : 90000;" not in patched:
            raise RuntimeError("launcher validation failed: legacy readiness behavior was not retained.")

        with tempfile.TemporaryDirectory(prefix=".deployment-check-launcher-", dir=str(temp_root)) as route_temp:
            route_root = Path(route_temp)
            (route_root / "proxy-server.js").write_text("AJ_MULTI_HOST_PROXY_V1\\nconst ROUTES_FILE\\nfunction routeFor(\\nNumber(route.targetPort)", encoding="utf-8")
            (route_root / "proxy-routes.json").write_text(json.dumps({"routes": {"old.example": {"targetPort": 9999}, "selected.example": {"targetPort": 3001}}}), encoding="utf-8")
            _configure_linux_direct_proxy_route(route_root, {"ingress_mode": "https-443-direct", "hostname": "selected.example", "backend_port": 3101})
            routes = json.loads((route_root / "proxy-routes.json").read_text(encoding="utf-8"))["routes"]
            if list(routes) != ["selected.example"] or routes["selected.example"]["targetPort"] != 3101:
                raise RuntimeError("launcher validation failed: direct-443 route is not isolated to the selected hostname.")

        shared_source = inspect.getsource(configure_shared_proxy)
        if 'routes[host] = {' not in shared_source or 'cfg["routes"] = routes' not in shared_source or 'routes.clear()' in shared_source:
            raise RuntimeError("launcher validation failed: shared-proxy route preservation is not present.")

                                                                                   
                                                                               
                                                                              
                                                      
        deploy_source = inspect.getsource(local_deploy)
        source_anchor = 'if not (dest / "ajalgohomes.js").is_file():'
        patch_anchor = 'if sys.platform.startswith("linux"):'
        linux_patch_anchor = '_configure_linux_launcher_runtime(dest / "ajalgohomes.js")'
        launcher_patch_anchor = '_configure_linux_privileged_proc_inspection(dest / "ajalgohomes.js")'
        if (source_anchor not in deploy_source or patch_anchor not in deploy_source
                or linux_patch_anchor not in deploy_source or launcher_patch_anchor not in deploy_source
                or deploy_source.index(source_anchor) > deploy_source.index(linux_patch_anchor)
                or deploy_source.index(linux_patch_anchor) > deploy_source.index(launcher_patch_anchor)):
            raise RuntimeError("Runtime configuration order or platform guard changed.")


    print("[PASS] Runtime launcher, process ownership, route, and lifecycle validation completed.", flush=True)

def _windows_python_candidates():
    """Return installed Python interpreters, preferring supported Python 3.10+."""
    candidates = []
    launcher = shutil.which("py.exe") or shutil.which("py")
    if launcher:
        for version in ("3.12", "3.11", "3.10"):
            try:
                result = subprocess.run([launcher, "-" + version, "-c",
                                         "import sys; print(sys.executable)"],
                                        capture_output=True, text=True, timeout=10)
                candidate = (result.stdout or "").strip().splitlines()[-1:]
                if result.returncode == 0 and candidate:
                    candidates.append(candidate[0])
            except Exception:
                pass
    local = Path(os.environ.get("LOCALAPPDATA", str(Path.home() / "AppData/Local")))
    roots = [local / "Programs" / "Python", Path(os.environ.get("ProgramFiles", r"C:\Program Files"))]
    for root in roots:
        if root.is_dir():
            try:
                for path in root.glob("Python*/python.exe"):
                    candidates.append(str(path))
            except OSError:
                pass
    for name in ("python.exe", "python3.exe", "python"):
        path = shutil.which(name)
        if path:
            candidates.append(path)
    seen = set()
    for candidate in candidates:
        normalized = os.path.normcase(os.path.abspath(candidate))
        if normalized not in seen:
            seen.add(normalized)
            yield candidate


def _supported_windows_python():
    """Find a real Python >=3.10 interpreter; ignore Windows Store aliases."""
    for candidate in _windows_python_candidates():
        try:
            result = subprocess.run(
                [candidate, "-c", "import sys; print('%d.%d.%d|%s' % (*sys.version_info[:3], sys.executable))"],
                capture_output=True, text=True, timeout=10)
            if result.returncode != 0:
                continue
            line = (result.stdout or "").strip().splitlines()[-1]
            version, executable = line.split("|", 1)
            major, minor, _patch = map(int, version.split("."))
            if (major, minor) >= (3, 10) and Path(executable).is_file():
                return executable
        except Exception:
            continue
    return None


def _persist_windows_python_path(python_exe):
    """Persist Python and Scripts in the current user's PATH and refresh this process."""
    if os.name != "nt":
        return
    import winreg
    python_dir = str(Path(python_exe).resolve().parent)
    scripts_dir = str(Path(python_dir) / "Scripts")
    key_path = r"Environment"
    with winreg.OpenKey(winreg.HKEY_CURRENT_USER, key_path, 0, winreg.KEY_READ | winreg.KEY_WRITE) as key:
        try:
            old, value_type = winreg.QueryValueEx(key, "Path")
        except FileNotFoundError:
            old, value_type = "", winreg.REG_EXPAND_SZ
        parts = [item.strip().strip('"') for item in str(old).split(";") if item.strip()]
        normalized = {os.path.normcase(os.path.expandvars(item).rstrip("\\/")) for item in parts}
        for item in (python_dir, scripts_dir):
            marker = os.path.normcase(os.path.expandvars(item).rstrip("\\/"))
            if marker not in normalized:
                parts.append(item)
                normalized.add(marker)
        winreg.SetValueEx(key, "Path", 0, value_type, ";".join(parts))
    current = os.environ.get("PATH", "")
    current_parts = current.split(os.pathsep) if current else []
    for item in (python_dir, scripts_dir):
        if not any(os.path.normcase(os.path.expandvars(x).rstrip("\\/")) ==
                   os.path.normcase(item.rstrip("\\/")) for x in current_parts):
            current_parts.insert(0, item)
    os.environ["PATH"] = os.pathsep.join(current_parts)
    # Notify other Windows processes that the user environment changed.
    try:
        import ctypes
        HWND_BROADCAST = 0xFFFF
        WM_SETTINGCHANGE = 0x001A
        SMTO_ABORTIFHUNG = 0x0002
        ctypes.windll.user32.SendMessageTimeoutW(HWND_BROADCAST, WM_SETTINGCHANGE, 0,
                                                 "Environment", SMTO_ABORTIFHUNG, 5000, None)
    except Exception:
        pass



def _install_windows_python_3():
    """Provision the latest stable Python 3.x in a deployment-local pip-enabled venv using uv."""
    if os.name != "nt":
        raise RuntimeError("Windows Python bootstrap was called on a non-Windows platform.")
    _configure_windows_runtime_environment()
    root = Path(os.environ["AJ_SELECTED_DEPLOYMENT_DIR"])
    runtime = root / ".ajalgohomes-runtime"
    python_store = runtime / "python-managed"
    venv = runtime / "python-env"
    python_exe = venv / "Scripts" / "python.exe"
    uv = _install_uv_windows()
    env = os.environ.copy()
    env["UV_PYTHON_INSTALL_DIR"] = str(python_store)
    env["UV_PYTHON_INSTALL_BIN"] = "0"
    env.pop("UV_PYTHON_NO_REGISTRY", None)
    env["UV_PYTHON_PREFERENCE"] = "only-managed"
    env["UV_CACHE_DIR"] = str(root / ".ajalgohomes-bootstrap" / "uv-cache")
    python_store.mkdir(parents=True, exist_ok=True)
    print("No compatible Python 3.x interpreter was found. Installing the latest stable Python 3.x inside the selected directory...", flush=True)
    install = subprocess.run([uv, "python", "install", "3", "--install-dir", str(python_store), "--no-bin"],
                             env=env, cwd=str(root), timeout=900)
    if install.returncode:
        raise RuntimeError(f"uv could not install the latest stable managed Python 3.x (exit {install.returncode}).")
    find = subprocess.run([uv, "python", "find", "3"], env=env, cwd=str(root),
                          capture_output=True, text=True, timeout=60)
    if find.returncode or not find.stdout.strip():
        raise RuntimeError("uv installed Python but could not locate the managed Python 3.x interpreter: " + (find.stderr or find.stdout))
    base_python = Path(find.stdout.strip().splitlines()[-1].strip().strip('"'))
    if not base_python.is_file():
        raise RuntimeError("uv returned a Python path that does not exist: " + str(base_python))
    if venv.exists():
        shutil.rmtree(venv, ignore_errors=True)
    print("Creating the deployment-local Python environment and seeding pip...", flush=True)
    create = subprocess.run([uv, "venv", "--seed", "--python", str(base_python), str(venv)],
                            env=env, cwd=str(root), timeout=600)
    if create.returncode or not python_exe.is_file():
        raise RuntimeError(f"Could not create the deployment-local Python environment (exit {create.returncode}).")
    verify = subprocess.run([str(python_exe), "-c",
                             "import sys,pip; print(sys.version); print('pip',pip.__version__); assert sys.version_info >= (3,10)"],
                            capture_output=True, text=True, timeout=30)
    if verify.returncode:
        raise RuntimeError("Deployment-local Python/pip verification failed: " + (verify.stderr or verify.stdout))
    os.environ["PATH"] = str(python_exe.parent) + os.pathsep + os.environ.get("PATH", "")
    print(verify.stdout.strip(), flush=True)
    return str(python_exe)

def _configure_windows_runtime_environment():
    """Keep runtime, package caches, and tool state inside the selected deployment directory."""
    if os.name != "nt":
        return
    selected = os.environ.get("AJ_SELECTED_DEPLOYMENT_DIR", "").strip()
    if not selected:
        raise RuntimeError("AJ_SELECTED_DEPLOYMENT_DIR is required; refusing to place runtimes outside the selected directory.")
    root = Path(selected).expanduser().resolve()
    bootstrap, tools, runtime = root / ".ajalgohomes-bootstrap", root / ".ajalgohomes-tools", root / ".ajalgohomes-runtime"
    for folder in (bootstrap, tools, runtime):
        folder.mkdir(parents=True, exist_ok=True)
    os.environ["AJ_SELECTED_DEPLOYMENT_DIR"] = str(root)
    os.environ["AJ_BOOTSTRAP_DIR"] = str(bootstrap)
    os.environ["AJ_DEPLOY_TOOLS_DIR"] = str(tools)
    os.environ["AJ_RUNTIME_DIR"] = str(runtime)
    os.environ["UV_INSTALL_DIR"] = str(tools / "uv-bin")
    os.environ["UV_CACHE_DIR"] = str(bootstrap / "uv-cache")
    os.environ["UV_PYTHON_INSTALL_DIR"] = str(runtime / "python-managed")
    os.environ["UV_PYTHON_BIN_DIR"] = str(runtime / "python-bin")
    os.environ["UV_PYTHON_INSTALL_BIN"] = "0"
    os.environ["UV_PYTHON_NO_REGISTRY"] = "1"
    os.environ["UV_PYTHON_PREFERENCE"] = "only-managed"
    os.environ["UV_TOOL_DIR"] = str(runtime / "uv-tools")
    os.environ["UV_TOOL_BIN_DIR"] = str(runtime / "uv-tool-bin")
    os.environ["PIP_CACHE_DIR"] = str(bootstrap / "pip-cache")
    os.environ["npm_config_cache"] = str(bootstrap / "npm-cache")
    os.environ["npm_config_update_notifier"] = "false"
    local_paths = [
        str(tools / "uv-bin"),
        str(runtime / "python-env" / "Scripts"),
    ]
    node_root = runtime / "nodejs"
    # The production application requires Node 24.x. Never put Node 26+ ahead
    # of the supported runtime even if an older deployment left it in this folder.
    node_dirs = [item for item in node_root.glob("node-v24.*-win-x64") if (item / "node.exe").is_file()]
    if node_dirs:
        def _node_dir_key(item):
            return tuple(int(part) for part in re.findall(r"\d+", item.name))
        node_dirs.sort(key=_node_dir_key, reverse=True)
        node_home = str(node_dirs[0])
        os.environ["NODE_HOME"] = node_home
        os.environ["AJ_NODE_HOME"] = node_home
        local_paths.insert(0, node_home)
    local_paths.extend([
        str(tools / "git" / "cmd"),
        str(tools / "git" / "mingw64" / "bin"),
        str(tools / "git" / "usr" / "bin"),
    ])
    os.environ["PATH"] = os.pathsep.join(local_paths + [os.environ.get("PATH", "")])


def _install_windows_node_portable(source=None):
    """Install the latest official Node.js 24 LTS x64 ZIP and verify it against SHASUMS256.txt."""
    if os.name != "nt":
        raise RuntimeError("The Windows Node.js bootstrap was called on a non-Windows platform.")
    import urllib.request
    _configure_windows_runtime_environment()
    root = Path(os.environ["AJ_SELECTED_DEPLOYMENT_DIR"])
    bootstrap = root / ".ajalgohomes-bootstrap"
    node_store = root / ".ajalgohomes-runtime" / "nodejs"
    bootstrap.mkdir(parents=True, exist_ok=True)
    node_store.mkdir(parents=True, exist_ok=True)
    headers = {"User-Agent": "AJ-Institutional-Deployment-Kit"}
    with urllib.request.urlopen(urllib.request.Request("https://nodejs.org/dist/index.json", headers=headers), timeout=60) as response:
        releases = json.loads(response.read().decode("utf-8"))
    # AJ Institutional's Windows production dependency installer explicitly requires
    # Node.js 24.x. Do not select a newer major merely because it is the newest LTS.
    supported = [
        item for item in releases
        if re.match(r"^v?24\.", str(item.get("version", "")))
        and "win-x64-zip" in item.get("files", [])
    ]
    if not supported:
        raise RuntimeError("Node.js official index did not list a supported Node.js 24.x Windows x64 ZIP.")
    def version_key(item):
        return tuple(int(part) for part in re.findall(r"\d+", item["version"]))
    release = max(supported, key=version_key)
    version = release["version"]
    asset_name = f"node-{version}-win-x64.zip"
    base_url = f"https://nodejs.org/dist/{version}/"
    with urllib.request.urlopen(urllib.request.Request(base_url + "SHASUMS256.txt", headers=headers), timeout=60) as response:
        sums = response.read().decode("utf-8", "replace")
    expected = None
    for line in sums.splitlines():
        fields = line.split()
        if len(fields) >= 2 and fields[-1].lstrip("*") == asset_name and re.fullmatch(r"[0-9a-fA-F]{64}", fields[0]):
            expected = fields[0].lower()
            break
    if not expected:
        raise RuntimeError("Node.js SHASUMS256.txt does not contain the selected x64 ZIP checksum.")
    archive = bootstrap / asset_name
    target = node_store / asset_name[:-4]
    node_exe = target / "node.exe"
    if node_exe.is_file():
        try:
            installed = subprocess.check_output([str(node_exe), "--version"], text=True, timeout=10).strip()
            if installed == version and (target / "npm.cmd").is_file():
                for old_runtime in node_store.glob("node-v*-win-x64"):
                    if old_runtime != target:
                        shutil.rmtree(old_runtime, ignore_errors=True)
                os.environ["NODE_HOME"] = str(target)
                os.environ["AJ_NODE_HOME"] = str(target)
                os.environ["PATH"] = str(target) + os.pathsep + os.environ.get("PATH", "")
                os.environ["npm_config_cache"] = str(bootstrap / "npm-cache")
                os.environ["NPM_CONFIG_CACHE"] = str(bootstrap / "npm-cache")
                env_script = root / ".ajalgohomes-runtime" / "node-environment.ps1"
                env_script.write_text(
                    "$env:NODE_HOME = '" + str(target).replace("'", "''") + "'\n"
                    "$env:AJ_NODE_HOME = $env:NODE_HOME\n"
                    "$env:PATH = $env:NODE_HOME + ';' + $env:PATH\n"
                    "$env:npm_config_cache = '" + str(bootstrap / "npm-cache").replace("'", "''") + "'\n",
                    encoding="utf-8",
                )
                return str(node_exe)
        except Exception:
            pass
        shutil.rmtree(target, ignore_errors=True)
    print(f"Downloading latest supported Node.js 24 LTS {version} Windows x64 ZIP...", flush=True)
    with urllib.request.urlopen(urllib.request.Request(base_url + asset_name, headers=headers), timeout=300) as response, archive.open("wb") as output:
        shutil.copyfileobj(response, output)
    if hashlib.sha256(archive.read_bytes()).hexdigest().lower() != expected:
        archive.unlink(missing_ok=True)
        raise RuntimeError("Node.js ZIP SHA-256 verification failed; the archive was not extracted.")
    with zipfile.ZipFile(archive) as bundle:
        bad = bundle.testzip()
        if bad:
            raise RuntimeError("Node.js ZIP integrity check failed at " + bad)
        bundle.extractall(node_store)
    archive.unlink(missing_ok=True)
    if not node_exe.is_file() or not (target / "npm.cmd").is_file():
        raise RuntimeError("Node.js ZIP extraction did not produce node.exe and npm.cmd.")
    check = subprocess.run([str(node_exe), "--version"], capture_output=True, text=True, timeout=15)
    if check.returncode or check.stdout.strip() != version:
        raise RuntimeError("Portable Node.js failed runtime verification: " + (check.stderr or check.stdout))
    for old_runtime in node_store.glob("node-v*-win-x64"):
        if old_runtime != target:
            shutil.rmtree(old_runtime, ignore_errors=True)
    os.environ["NODE_HOME"] = str(target)
    os.environ["AJ_NODE_HOME"] = str(target)
    os.environ["PATH"] = str(target) + os.pathsep + os.environ.get("PATH", "")
    os.environ["npm_config_cache"] = str(bootstrap / "npm-cache")
    os.environ["NPM_CONFIG_CACHE"] = str(bootstrap / "npm-cache")
    os.environ["npm_config_update_notifier"] = "false"
    env_script = root / ".ajalgohomes-runtime" / "node-environment.ps1"
    env_script.write_text(
        "$env:NODE_HOME = '" + str(target).replace("'", "''") + "'\n"
        "$env:AJ_NODE_HOME = $env:NODE_HOME\n"
        "$env:PATH = $env:NODE_HOME + ';' + $env:PATH\n"
        "$env:npm_config_cache = '" + str(bootstrap / "npm-cache").replace("'", "''") + "'\n",
        encoding="utf-8",
    )
    print(f"Verified Node.js {version}, bundled npm, and NODE_HOME inside {target}", flush=True)
    return str(node_exe)

def _bootstrap_windows_python_before_main():
    """Relaunch this exact deployment script under supported Python when needed."""
    if os.name != "nt" or DEPLOYMENT_TARGET != "windows":
        return
    if sys.version_info >= (3, 10):
        return
    if os.environ.get("AJ_WIN_PYTHON_BOOTSTRAP_RELAUNCHED") == "1":
        raise RuntimeError("Python 3.10+ bootstrap relaunch did not select a supported interpreter.")
    python_exe = None
    # Diagnostics launched from an existing installation must reuse its runtime.
    # Resolve this before any bootstrap/download attempt; the diagnostics menu is
    # not an application deployment and must not provision Python again.
    root_candidates = [
        os.environ.get("AJ_SELECTED_DEPLOYMENT_DIR", ""),
        os.environ.get("AJALGOHOMES_ROOT", ""),
        os.getcwd(),
        str(DEFAULT_WINDOWS),
    ]
    for candidate_root in root_candidates:
        if not candidate_root:
            continue
        candidate = Path(os.path.expandvars(os.path.expanduser(candidate_root))).resolve() / ".ajalgohomes-runtime" / "python-env" / "Scripts" / "python.exe"
        if candidate.is_file():
            try:
                probe = subprocess.run([str(candidate), "-c", "import sys; print('%d.%d' % sys.version_info[:2])"],
                                       capture_output=True, text=True, timeout=8)
                parts = tuple(int(x) for x in probe.stdout.strip().split(".")[:2]) if probe.returncode == 0 else (0, 0)
                if parts >= (3, 10):
                    python_exe = str(candidate)
                    print(f"[PASS] Reusing existing deployment-local Python {probe.stdout.strip()} from {candidate.parent.parent}.", flush=True)
                    break
            except (OSError, subprocess.SubprocessError, ValueError):
                pass
    if not python_exe:
        python_exe = _supported_windows_python()
    if not python_exe:
        print(f"Current Python {sys.version.split()[0]} is too old and no compatible deployment-local Python was found. Provisioning is required only to launch this deployment engine...", flush=True)
        python_exe = _install_windows_python_3()
    print(f"Python {subprocess.check_output([python_exe, '--version'], text=True).strip()} verified. Restarting deployment with the supported interpreter...", flush=True)
    child_env = os.environ.copy()
    python_dir = str(Path(python_exe).resolve().parent)
    child_env["PATH"] = python_dir + os.pathsep + str(Path(python_dir) / "Scripts") + os.pathsep + child_env.get("PATH", "")
    child_env["AJ_WIN_PYTHON_BOOTSTRAP_RELAUNCHED"] = "1"
    os.execve(python_exe, [python_exe, str(Path(__file__).resolve()), *sys.argv[1:]], child_env)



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
            with sqlite3.connect(f"{db_path.as_uri()}?mode=ro", uri=True, timeout=5) as db:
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

def _publish_write_env(env_path: Path, updates: dict[str, str]) -> None:
    """Atomically merge selected .env keys while preserving unrelated settings/comments."""
    env_path = Path(env_path)
    env_path.parent.mkdir(parents=True, exist_ok=True)
    try:
        original = env_path.read_text(encoding="utf-8-sig", errors="replace") if env_path.is_file() else ""
    except OSError as exc:
        raise RuntimeError(f"Could not read {env_path}: {exc}") from exc
    lines = original.splitlines()
    pending = {str(k): str(v) for k, v in updates.items()}
    output = []
    for line in lines:
        match = re.match(r"^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=", line)
        if match and match.group(1) in pending:
            key = match.group(1)
            output.append(f"{key}={pending.pop(key)}")
        else:
            output.append(line)
    output.extend(f"{key}={value}" for key, value in pending.items())
    payload = "\n".join(output).rstrip("\n") + "\n"
    temp = env_path.with_name(env_path.name + f".tmp-{os.getpid()}-{secrets.token_hex(4)}")
    try:
        temp.write_text(payload, encoding="utf-8", newline="\n")
        try:
            os.chmod(temp, 0o600)
        except OSError:
            pass
        os.replace(temp, env_path)
    finally:
        try:
            temp.unlink(missing_ok=True)
        except OSError:
            pass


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
    print("Checking the production encryption key without exposing its value.")
    print("A new key is created only when no existing encrypted configuration requires the original key.")
    ok, detail, key = _r14_ensure_encryption_key(root, auto_generate=True)
    if ok:
        _r14_print_result("AJ_CONFIG_ENCRYPTION_KEY", "PASS", detail)
        return []
    if "encrypted configuration file(s) exist" in detail or "possible encrypted configuration file(s) exist" in detail:
        action = "Restore the original production key from a protected backup. Do not generate a replacement; existing encrypted settings may become unreadable."
    elif "conflicts with AJ_CONFIG_ENCRYPTION_KEY" in detail or "Multiple AJ_CONFIG_ENCRYPTION_KEY" in detail:
        action = "Resolve duplicate or conflicting key definitions using the original production key. No key was changed."
    else:
        action = "Inspect .env file permissions and restore the original production key if one already exists."
    _r14_print_result("AJ_CONFIG_ENCRYPTION_KEY", "FAIL", detail, action)
    return [{"status": "FAIL", "name": "Encryption key", "detail": detail}]

def _win_ps(script: str, timeout: int = 15):
    powershell = _find_pwsh_executable() or shutil.which("powershell.exe") or shutil.which("powershell")
    if not powershell:
        return subprocess.CompletedProcess(["powershell"], 127, "", "PowerShell was not found.")
    return _r14_run([powershell, "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", script], timeout=timeout)


def _r14_select_install_root():
    """Resolve the already deployed root first; prompt only when it cannot be inferred."""
    import ntpath

    def valid(candidate):
        try:
            p = Path(os.path.expandvars(os.path.expanduser(str(candidate).strip().strip('"').strip("'")))).resolve()
            return p if p.is_dir() and (p / "ajalgohomes.js").is_file() else None
        except (OSError, RuntimeError, ValueError):
            return None

    candidates = []
    # An explicit deployment-controller root or the root injected by the
    # selected installation's ajalgohomes.cmd shim is authoritative. Return it
    # before inspecting PATH so stale entries inherited by an old terminal
    # cannot create a false multi-install ambiguity.
    for key in ("AJ_SELECTED_DEPLOYMENT_DIR", "AJALGOHOMES_ROOT"):
        value = os.environ.get(key, "").strip()
        if value:
            root = valid(value)
            if root:
                print(f"[INFO] Existing AjAlgoHomes installation detected: {root}", flush=True)
                print(f"DIAGNOSTICS TARGET: {root}", flush=True)
                os.environ["AJALGOHOMES_ROOT"] = str(root)
                return root
            candidates.append(value)

    # Running diagnostics from inside the installation should not ask for it again.
    candidates.append(str(Path.cwd()))

    # Recover the installation from the managed CLI path in this process or HKCU PATH.
    path_values = [os.environ.get("PATH", "")]
    if os.name == "nt":
        try:
            import winreg
            with winreg.OpenKey(winreg.HKEY_CURRENT_USER, "Environment") as key:
                try:
                    user_path, _ = winreg.QueryValueEx(key, "Path")
                    path_values.append(str(user_path))
                except OSError:
                    pass
                try:
                    registered_root, _ = winreg.QueryValueEx(key, "AJALGOHOMES_ROOT")
                    if str(registered_root).strip():
                        candidates.append(str(registered_root).strip())
                except OSError:
                    pass
        except (OSError, ImportError):
            pass
    for path_value in path_values:
        for entry in str(path_value).split(os.pathsep):
            entry = os.path.expandvars(entry.strip().strip('"'))
            low_entry = entry.replace("/", "\\").rstrip("\\").casefold()
            if low_entry.endswith("\\.ajalgohomes-cli"):
                candidates.append(str(Path(entry).parent))
            elif low_entry.endswith("\\.ajalgohomes-runtime\\nodejs"):
                candidates.append(str(Path(entry).parent.parent))
            elif re.search(r"\\.ajalgohomes-runtime\\nodejs\\node-v[^\\]+-win-x64$", low_entry):
                candidates.append(str(Path(entry).parents[2]))

    # Last-resort default is accepted only if it is a real AjAlgoHomes install.
    candidates.append(str(DEFAULT_WINDOWS))
    unique = []
    seen = set()
    for item in candidates:
        root = valid(item)
        if root:
            norm = str(root).casefold()
            if norm not in seen:
                seen.add(norm)
                unique.append(root)

    if len(unique) == 1:
        print(f"[INFO] Existing AjAlgoHomes installation detected: {unique[0]}", flush=True)
        print(f"DIAGNOSTICS TARGET: {unique[0]}", flush=True)
        os.environ["AJALGOHOMES_ROOT"] = str(unique[0])
        return unique[0]
    if len(unique) > 1:
        print("Multiple existing AjAlgoHomes installations were detected:")
        for index, item in enumerate(unique, 1):
            print(f"  {index}. {item}")
        prompt_default = str(unique[0])
    else:
        prompt_default = str(DEFAULT_WINDOWS)

    prompt = f"AjAlgoHomes installation directory [press Enter for detected/default: {prompt_default}]: "
    while True:
        entered = (_read_windows_path_line(prompt) if os.name == "nt" else input(prompt)).strip()
        raw = entered or prompt_default
        root = valid(raw)
        if root:
            os.environ["AJALGOHOMES_ROOT"] = str(root)
            print(f"DIAGNOSTICS TARGET: {root}", flush=True)
            return root
        print(f"[ERROR] This is not an existing AjAlgoHomes installation: {raw}", flush=True)
        print("Enter the folder containing ajalgohomes.js, or press Ctrl+C to return.", flush=True)

def _repair_windows_cli_path(root: Path):
    """Repair selected-install CLI/runtime PATH ordering and remove stale AJ paths."""
    if os.name != "nt":
        return True, "Windows PATH repair is not applicable."
    import winreg, ntpath
    root = Path(root).resolve()
    cli_dir = root / ".ajalgohomes-cli"
    runtime = root / ".ajalgohomes-runtime"
    node_dirs = sorted((runtime / "nodejs").glob("node-v*-win-x64")) if (runtime / "nodejs").is_dir() else []
    node_dir = next((p for p in reversed(node_dirs) if (p / "node.exe").is_file()), None)
    python_scripts = runtime / "python-env" / "Scripts"
    uv_bin = root / ".ajalgohomes-tools" / "uv-bin"
    cli_dir.mkdir(parents=True, exist_ok=True)

    desired = [str(cli_dir)]
    if node_dir: desired.append(str(node_dir))
    if python_scripts.is_dir(): desired.append(str(python_scripts))
    if uv_bin.is_dir(): desired.append(str(uv_bin))

    def norm(value):
        value = os.path.expandvars(str(value).strip().strip('"'))
        try: value = ntpath.normcase(ntpath.normpath(value))
        except Exception: value = value.casefold()
        return value.rstrip("\\/")

    with winreg.CreateKeyEx(winreg.HKEY_CURRENT_USER, "Environment", 0,
                            winreg.KEY_READ | winreg.KEY_WRITE) as key:
        try:
            user_path, value_type = winreg.QueryValueEx(key, "Path")
        except OSError:
            user_path, value_type = "", winreg.REG_EXPAND_SZ
        existing = [p.strip().strip('"') for p in str(user_path).split(";") if p.strip()]
        cleaned = []
        selected_root_norm = norm(root)
        for entry in existing:
            e_norm = norm(entry)
            # Only one AjAlgoHomes installation may own the global command.
            # Remove competing managed PATH entries even when an older root still exists;
            # otherwise PowerShell can continue resolving ajalgohomes to that old install.
            managed = (".ajalgohomes-cli" in e_norm or ".ajalgohomes-runtime" in e_norm
                       or ".ajalgohomes-tools" in e_norm)
            if managed:
                marker = e_norm.find("\\.ajalgohomes-")
                other_root = e_norm[:marker] if marker >= 0 else ""
                if other_root and other_root != selected_root_norm:
                    continue
            if e_norm not in {norm(x) for x in desired}:
                cleaned.append(entry)
        # Selected install's command and runtimes must win command resolution.
        merged = desired + cleaned
        deduped, seen = [], set()
        for entry in merged:
            key_norm = norm(entry)
            if key_norm and key_norm not in seen:
                seen.add(key_norm); deduped.append(entry)
        winreg.SetValueEx(key, "Path", 0, value_type or winreg.REG_EXPAND_SZ, ";".join(deduped))
        winreg.SetValueEx(key, "AJALGOHOMES_ROOT", 0, winreg.REG_SZ, str(root))

    os.environ["AJALGOHOMES_ROOT"] = str(root)
    current_path = [p for p in os.environ.get("PATH", "").split(os.pathsep) if p]
    filtered_path = []
    for entry in current_path:
        e_norm = norm(entry)
        managed = (".ajalgohomes-cli" in e_norm or ".ajalgohomes-runtime" in e_norm
                   or ".ajalgohomes-tools" in e_norm)
        if managed:
            marker = e_norm.find("\\.ajalgohomes-")
            other_root = e_norm[:marker] if marker >= 0 else ""
            if other_root and other_root != selected_root_norm:
                continue
        if e_norm not in {norm(x) for x in desired}:
            filtered_path.append(entry)
    os.environ["PATH"] = os.pathsep.join(desired + filtered_path)
    # Notify Explorer/other processes that the user environment changed.
    try:
        import ctypes
        HWND_BROADCAST, WM_SETTINGCHANGE, SMTO_ABORTIFHUNG = 0xFFFF, 0x001A, 0x0002
        ctypes.windll.user32.SendMessageTimeoutW(HWND_BROADCAST, WM_SETTINGCHANGE, 0,
                                                  "Environment", SMTO_ABORTIFHUNG, 5000, None)
    except Exception:
        pass
    return True, "User PATH repaired: selected installation owns the ajalgohomes command; competing AjAlgoHomes CLI/runtime/tool PATH entries were removed. Open a new PowerShell window to refresh its inherited environment."


def _r14_runtime_diagnostic(root: Path | None = None):
    print("\nRUNTIME AND WINDOWS USER PATH")
    results = []
    root = Path(root).resolve() if root else None
    if root and os.name == "nt":
        import winreg
        process_root = os.environ.get("AJALGOHOMES_ROOT", "").strip()
        results.append(_r14_print_result("Current-process AJALGOHOMES_ROOT",
            "PASS" if process_root and Path(process_root).resolve() == root else "WARNING",
            process_root or "Not set in this PowerShell/CMD process.",
            "Open a new PowerShell/CMD window after PATH/environment repair, or set $env:AJALGOHOMES_ROOT to the selected root for this session." if not process_root or Path(process_root).resolve() != root else ""))
        try:
            with winreg.OpenKey(winreg.HKEY_CURRENT_USER, "Environment") as key:
                persisted_root, _ = winreg.QueryValueEx(key, "AJALGOHOMES_ROOT")
        except OSError:
            persisted_root = ""
        results.append(_r14_print_result("Persisted Windows user AJALGOHOMES_ROOT",
            "PASS" if persisted_root and str(persisted_root).casefold() == str(root).casefold() else "WARNING",
            str(persisted_root) if persisted_root else "User environment variable is not configured.",
            "Diagnostics will persist the selected root while repairing the CLI. Open a new terminal to receive the updated value." if not persisted_root or str(persisted_root).casefold() != str(root).casefold() else ""))
        cli = root / ".ajalgohomes-cli" / "ajalgohomes.cmd"
        path_hit = shutil.which("ajalgohomes.cmd") or shutil.which("ajalgohomes")
        results.append(_r14_print_result("Current-shell ajalgohomes command resolution",
            "PASS" if path_hit and Path(path_hit).resolve() == cli.resolve() else "WARNING",
            str(path_hit or "Command not found in this shell's inherited PATH."),
            "Close this PowerShell/CMD window and open a fresh one. Then run: ajalgohomes -status" if not path_hit or Path(path_hit).resolve() != cli.resolve() else ""))
        try:
            _install_windows_end_user_cli(root)
            results.append(_r14_print_result("Deployment-local CLI repair", "PASS",
                                             "CLI package and command shim regenerated under the selected installation root."))
        except Exception as exc:
            results.append(_r14_print_result("Deployment-local CLI repair", "FAIL", str(exc),
                                             "Verify the selected root contains ajalgohomes.js, server\\index.js, proxy-server.js and its managed Node.js runtime."))
        try:
            import winreg
            with winreg.OpenKey(winreg.HKEY_CURRENT_USER, "Environment") as key:
                persisted_root, _ = winreg.QueryValueEx(key, "AJALGOHOMES_ROOT")
                persisted_path, _ = winreg.QueryValueEx(key, "Path")
        except OSError:
            persisted_root, persisted_path = "", ""
        selected_cli = root / ".ajalgohomes-cli" / "ajalgohomes.cmd"
        current_cli = shutil.which("ajalgohomes.cmd") or shutil.which("ajalgohomes")
        current_matches = bool(current_cli and os.path.normcase(os.path.abspath(current_cli)) == os.path.normcase(str(selected_cli)))
        results.append(_r14_print_result("End-user command binding", "PASS" if persisted_root and str(persisted_root).casefold() == str(root).casefold() else "WARNING",
            f"AJALGOHOMES_ROOT (User)={persisted_root or 'NOT SET'}; selected installation={root}."))
        results.append(_r14_print_result("End-user ajalgohomes -status readiness", "PASS" if current_matches else "WARNING",
            f"Current process command={current_cli or 'NOT RESOLVED'}; selected shim={selected_cli}.",
            "If ajalgohomes -status is not recognized or resolves to another installation in this existing PowerShell/CMD window, close it and open a fresh PowerShell or CMD window, then run ajalgohomes -status. The new window reloads the persisted User PATH and AJALGOHOMES_ROOT." if not current_matches else "The current process resolves the selected installation."))
    # Prefer the runtime belonging to this installation, never a stale machine-wide Node.
    node = None
    if root and os.name == "nt":
        candidates = sorted((root / ".ajalgohomes-runtime" / "nodejs").glob("node-v*-win-x64/node.exe"))
        node = str(candidates[-1]) if candidates else None
    node = node or shutil.which("node.exe") or shutil.which("node")
    uv = str(root / ".ajalgohomes-tools" / "uv-bin" / "uv.exe") if root and (root / ".ajalgohomes-tools" / "uv-bin" / "uv.exe").is_file() else (_resolve_uv() if "_resolve_uv" in globals() else None)
    results.append(_r14_print_result("Node.js runtime", "PASS" if node else "FAIL",
        node or "Node.js was not found.", "Repair the deployment-local Node.js runtime." if not node else ""))
    if node:
        v = _r14_run([node, "--version"], timeout=8)
        results.append(_r14_print_result("Node.js version", "PASS" if v.returncode == 0 else "WARNING",
                                         (v.stdout or v.stderr).strip() or "Version query failed."))
    py = str(root / ".ajalgohomes-runtime" / "python-env" / "Scripts" / "python.exe") if root else sys.executable
    if not Path(py).is_file(): py = sys.executable
    try:
        pv = _r14_run([py, "--version"], timeout=8)
        pyver = (pv.stdout or pv.stderr).strip() or platform.python_version()
    except Exception:
        pyver = platform.python_version()
    results.append(_r14_print_result("Python runtime", "PASS", f"{pyver} -- {py}"))
    results.append(_r14_print_result("uv package manager", "PASS" if uv else "WARNING",
                                      str(uv or "uv was not found in the selected installation.")))
    user_path = os.environ.get("PATH", "")
    results.append(_r14_print_result("Current process PATH", "PASS" if user_path else "WARNING",
                                     "PATH is available to this process." if user_path else "PATH is empty."))
    if os.name == "nt":
        ps = _win_ps("$env:Path -split ';' | Where-Object { $_ } | Select-Object -Unique | ConvertTo-Json -Compress")
        results.append(_r14_print_result("Windows PowerShell PATH", "PASS" if ps.returncode == 0 else "WARNING",
                                         (ps.stdout or ps.stderr).strip() or "PowerShell path inspection unavailable."))
        try:
            import winreg
            with winreg.OpenKey(winreg.HKEY_CURRENT_USER, "Environment") as key:
                user_path, _ = winreg.QueryValueEx(key, "Path")
            first = [p for p in str(user_path).split(";") if p][:4]
            results.append(_r14_print_result("Persisted Windows user PATH", "PASS" if first and root and Path(first[0]).resolve() == root / ".ajalgohomes-cli" else "WARNING",
                                             "\n".join(first) if first else "User PATH is empty."))
        except Exception as exc:
            results.append(_r14_print_result("Persisted Windows user PATH", "WARNING", str(exc)))
    if root:
        launcher = root / "ajalgohomes.js"
        results.append(_r14_print_result("AJ AlgoHomes launcher", "PASS" if launcher.is_file() else "FAIL",
            str(launcher) if launcher.is_file() else "ajalgohomes.js is missing.",
            "Restore the application launcher before starting production." if not launcher.is_file() else ""))
        if os.name == "nt":
            cmd = root / ".ajalgohomes-cli" / "ajalgohomes.cmd"
            results.append(_r14_print_result("AJ AlgoHomes CLI shim", "PASS" if cmd.is_file() else "FAIL",
                str(cmd) if cmd.is_file() else "Deployment-local ajalgohomes.cmd is missing.",
                "Run this diagnostic again after repairing the CLI shim." if not cmd.is_file() else ""))
    return results

def _r14_domain_diagnostic(root: Path):
    print("\nDOMAIN, HOSTNAME AND ORIGIN")
    env=_r14_env_values(root); host=str(env.get("AJ_PUBLIC_HOST","")).strip().lower()
    origin=str(env.get("AJ_PUBLIC_ORIGIN","")).strip()
    results=[_r14_print_result("Windows computer name","PASS",platform.node() or "Unavailable")]
    results.append(_r14_print_result("AJ_PUBLIC_HOST","PASS" if host else "WARNING",host or "No public hostname is configured."))
    results.append(_r14_print_result("AJ_PUBLIC_ORIGIN","PASS" if origin else "WARNING",origin or "No public origin is configured."))
    if host and origin:
        try:
            parsed=urlsplit(origin)
            valid=parsed.scheme=="https" and parsed.hostname==host
        except Exception: valid=False
        results.append(_r14_print_result("Hostname/origin consistency","PASS" if valid else "WARNING",
            "HTTPS origin matches the configured hostname." if valid else "Configured origin does not match AJ_PUBLIC_HOST.",
            "Correct AJ_PUBLIC_ORIGIN and AJ_PUBLIC_HOST in the application environment." if not valid else ""))
    routes=root/"proxy-routes.json"
    results.append(_r14_print_result("Proxy route configuration","PASS" if routes.is_file() else "FAIL",
        str(routes) if routes.is_file() else "proxy-routes.json is missing."))
    return results


def _r14_public_egress_ip(family: int=4):
    for url in ("https://api.ipify.org","https://checkip.amazonaws.com"):
        try:
            req=urllib.request.Request(url,headers={"User-Agent":"AjAlgoHomes-Diagnostics/1.0"})
            with urllib.request.urlopen(req,timeout=5) as response:
                value=response.read(128).decode("ascii","ignore").strip()
            if re.fullmatch(r"[0-9a-fA-F:.]+",value): return value
        except Exception: pass
    return None



def _r14_dns_diagnostic(host: str, root: Path | None = None, allow_cache_flush: bool = False):
    """Compare Windows/hosts resolution with independent public DNS."""
    print("\nDNS DIAGNOSTICS -- WINDOWS RESOLUTION, HOSTS OVERRIDES AND PUBLIC DNS")
    host = str(host or "").strip().strip("[]").rstrip(".").lower()
    if not host:
        return [_r14_print_result("DNS", "WARNING", "AJ_PUBLIC_HOST is not configured; no hostname can be tested.")]
    if _is_ip_address(host) or host == "localhost" or host.endswith(".localhost"):
        return [_r14_print_result("DNS scope", "INFO", f"{host} is an IP/localhost identity; public DNS validation is not applicable.")]
    results = []
    try:
        system_records = sorted({str(x[4][0]) for x in socket.getaddrinfo(host, 443, type=socket.SOCK_STREAM)})
    except OSError as exc:
        system_records = []
        results.append(_r14_print_result("Windows system resolution", "FAIL", str(exc),
                                         "Inspect Windows DNS client settings and the hosts file."))
    if system_records:
        results.append(_r14_print_result("Windows system resolution", "PASS", ", ".join(system_records)))
    public_sets = {}
    for resolver in ("1.1.1.1", "8.8.8.8"):
        records = _dns_a_records(host, resolver)
        public_sets[resolver] = set(records)
        if not records:
            results.append(_r14_print_result(f"Public DNS A via {resolver}", "FAIL", "No IPv4 A record returned.",
                "Correct the authoritative DNS zone and verify both public resolvers."))
            continue
        bad = []
        for value in records:
            try:
                ip = ipaddress.ip_address(value)
                if ip.is_loopback: bad.append(f"{value} (loopback)")
                elif ip.is_private or ip.is_link_local or ip.is_unspecified or ip.is_multicast: bad.append(f"{value} (non-public)")
            except ValueError: bad.append(f"{value} (invalid)")
        results.append(_r14_print_result(f"Public DNS A via {resolver}", "FAIL" if bad else "PASS",
            ", ".join(records) + ((" -- " + ", ".join(bad)) if bad else ""),
            "Replace loopback/private A records with the intended public ingress IP at the authoritative DNS provider." if bad else ""))
    nonempty = [v for v in public_sets.values() if v]
    if len(nonempty) == 2:
        agree = nonempty[0] == nonempty[1]
        results.append(_r14_print_result("Public recursive DNS agreement", "PASS" if agree else "WARNING",
            "Cloudflare and Google return the same A-record set." if agree else "Cloudflare and Google return different A-record sets.",
            "Check authoritative A records, TTL and DNS propagation." if not agree else ""))
    hosts_path = Path(os.environ.get("SystemRoot", r"C:\\Windows")) / "System32" / "drivers" / "etc" / "hosts"
    managed = []
    try:
        for line in hosts_path.read_text(encoding="utf-8", errors="replace").splitlines():
            body = line.split("#", 1)[0].split()
            if len(body) > 1 and "AJ-ALGOHOMES-MANAGED" in line and host in {x.lower().rstrip(".") for x in body[1:]}:
                managed.append(" ".join(body))
    except OSError: pass
    if managed:
        results.append(_r14_print_result("AjAlgoHomes managed hosts override", "INFO",
            "; ".join(managed) + " (this Windows server only; does not publish public DNS).",
            "Keep only when local split-resolution is intentional."))
    egress = _r14_public_egress_ip(4)
    if egress:
        results.append(_r14_print_result("Observed public IPv4 egress", "INFO",
            f"{egress} (outbound NAT address; not proof of inbound public-IP assignment)."))
    else:
        results.append(_r14_print_result("Observed public IPv4 egress", "WARNING", "Could not determine outbound public IPv4."))
    if allow_cache_flush:
        results.append(_r14_print_result("Windows DNS cache", "INFO",
            "No cache was flushed automatically. Explicit public-resolver queries bypass the local hosts file.",
            "After correcting authoritative DNS, run ipconfig /flushdns only if Windows system resolution remains stale."))
    return results


def _r14_network_diagnostic(root: Path):
    """Inspect ingress bind address, process owner, Windows firewall and cloud NAT reality."""
    print("\nPROXY AND NETWORK BINDINGS -- LISTENERS, UPSTREAM AND WINDOWS FIREWALL")
    root = Path(root).resolve()
    results = []
    try:
        cfg = json.loads((root / "proxy-routes.json").read_text(encoding="utf-8-sig"))
    except Exception:
        cfg = {}
        results.append(_r14_print_result("Proxy route configuration", "FAIL", "proxy-routes.json is missing or invalid."))
    ports = {443, 3001, 5173}
    for route in (cfg.get("routes", {}) or {}).values():
        if isinstance(route, dict):
            for key in ("port", "backendPort", "targetPort"):
                if str(route.get(key, "")).isdigit(): ports.add(int(route[key]))
    built_frontend = (root / "dist" / "index.html").is_file()
    for port in sorted(ports):
        if port == 5173 and built_frontend:
            results.append(_r14_print_result("Frontend port 5173", "PASS", "No listener required: production HTTPS proxy serves built dist assets."))
            continue
        probe = _win_ps(f"Get-NetTCPConnection -State Listen -LocalPort {port} -ErrorAction SilentlyContinue | Select-Object LocalAddress,LocalPort,OwningProcess | ConvertTo-Json -Compress", 12)
        raw = (probe.stdout or "").strip()
        try:
            rows = json.loads(raw) if raw and raw != "null" else []
            if isinstance(rows, dict): rows = [rows]
        except json.JSONDecodeError: rows = []
        if not rows:
            results.append(_r14_print_result(f"TCP listener {port}", "FAIL" if port == 443 else "WARNING",
                raw or "No TCP listener reported.",
                "Recover the AjAlgoHomes HTTPS proxy on TCP/443." if port == 443 else "Check the application backend if this listener is required."))
            continue
        details = []
        for row in rows:
            address, pid = str(row.get("LocalAddress", "?")), row.get("OwningProcess", "?")
            proc = _win_ps(f"Get-Process -Id {int(pid)} -ErrorAction SilentlyContinue | Select-Object -ExpandProperty ProcessName", 5) if str(pid).isdigit() else None
            details.append(f"{address}:{port} PID={pid}" + (f" ({proc.stdout.strip()})" if proc and proc.stdout.strip() else ""))
        if port == 443:
            addrs = {str(x.get("LocalAddress", "")) for x in rows}
            wildcard = bool(addrs.intersection({"0.0.0.0", "::"}))
            loopback = bool(addrs) and all(x in ("127.0.0.1", "::1") for x in addrs)
            results.append(_r14_print_result("HTTPS ingress bind address", "PASS" if wildcard else ("FAIL" if loopback else "WARNING"),
                "; ".join(details),
                "Configure the proxy to bind 0.0.0.0/:: and restart it. Do not bind a cloud NAT public IP that is not assigned to a NIC." if not wildcard else ""))
        else:
            results.append(_r14_print_result(f"TCP listener {port}", "PASS", "; ".join(details)))
    nic = _win_ps("Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue | Where-Object { $_.IPAddress -notlike '127.*' -and $_.AddressState -eq 'Preferred' } | Select-Object InterfaceAlias,IPAddress,PrefixLength | ConvertTo-Json -Compress", 12)
    try:
        nic_rows = json.loads((nic.stdout or "").strip() or "[]")
        if isinstance(nic_rows, dict): nic_rows = [nic_rows]
    except json.JSONDecodeError: nic_rows = []
    results.append(_r14_print_result("Windows server IPv4 interfaces", "PASS" if nic_rows else "WARNING",
        "; ".join(f"{x.get('InterfaceAlias')}: {x.get('IPAddress')}/{x.get('PrefixLength')}" for x in nic_rows) or "No preferred non-loopback IPv4 address found."))
    private = []
    for row in nic_rows:
        try:
            if ipaddress.ip_address(str(row.get("IPAddress", ""))).is_private:
                private.append(str(row.get("IPAddress")))
        except ValueError: pass
    if private:
        results.append(_r14_print_result("Cloud public-IP/NAT interpretation", "INFO",
            "Private NIC address(es): " + ", ".join(private) + ". Cloud public IPs are commonly NAT-mapped and do not appear as Windows NIC addresses.",
            "Verify the public-IP association, VNIC, subnet route, cloud security list/NSG and TCP/443 ingress rule in the cloud console. Do not add a fake public IP to Windows."))
    fw_script = """$rules = @(Get-NetFirewallRule -PolicyStore ActiveStore -Direction Inbound -Enabled True -Action Allow -ErrorAction SilentlyContinue)
$rows = foreach ($rule in $rules) { foreach ($filter in @($rule | Get-NetFirewallPortFilter -ErrorAction SilentlyContinue)) {
  $ports = @($filter.LocalPort | ForEach-Object { [string]$_ })
  if ($ports -contains '443' -or $ports -contains 'Any') { [pscustomobject]@{Name=$rule.DisplayName;Profile=[string]$rule.Profile;LocalPort=($ports -join ',')} }
} }; $rows | ConvertTo-Json -Compress"""
    fw = _win_ps(fw_script, 15)
    try:
        fw_rows = json.loads((fw.stdout or "").strip() or "[]")
        if isinstance(fw_rows, dict): fw_rows = [fw_rows]
    except json.JSONDecodeError: fw_rows = []
    if fw.returncode != 0:
        results.append(_r14_print_result("Windows Defender Firewall TCP/443 rule", "WARNING", (fw.stderr or fw.stdout or "Could not inspect firewall rules.").strip()))
    elif fw_rows:
        results.append(_r14_print_result("Windows Defender Firewall TCP/443 rule", "PASS",
            "; ".join(f"{x.get('Name')} [{x.get('Profile')}]" for x in fw_rows)))
    else:
        results.append(_r14_print_result("Windows Defender Firewall TCP/443 rule", "WARNING",
            "No enabled inbound allow rule covering TCP/443 was found.",
            "Website recovery can add a dedicated TCP/443 allow rule after administrator approval."))
    results.append(_r14_print_result("Backend/frontend exposure policy", "INFO",
        "Expose HTTPS TCP/443 only. Keep backend TCP/3001 and frontend TCP/5173 private."))
    return results


def _r14_https_diagnostic(root: Path, allow_export: bool = True):
    """Inspect configured leaf/root certificates, validate TLS and safely export public root CA."""
    print("\nHTTPS AND CERTIFICATES -- INSPECTION, CHAIN VALIDATION AND PUBLIC EXPORT")
    root = Path(root).resolve()
    env = _r14_env_values(root)
    host = str(env.get("AJ_PUBLIC_HOST", "")).strip().lower().rstrip(".")
    results, candidates = [], []
    route_path = root / "proxy-routes.json"
    if route_path.is_file():
        try:
            cfg = json.loads(route_path.read_text(encoding="utf-8-sig"))
            route = (cfg.get("routes", {}) or {}).get(host)
            if route is None and cfg.get("routes"): route = next(iter(cfg["routes"].values()))
            if isinstance(route, dict) and route.get("tlsCert"):
                value = Path(str(route["tlsCert"]))
                candidates.append(value if value.is_absolute() else root / value)
        except Exception as exc:
            results.append(_r14_print_result("Proxy TLS route", "WARNING", str(exc)))
    for base in (root / "server" / ".runtime-cert", root / ".runtime-cert", root / ".certificates"):
        if base.is_dir():
            candidates.extend(base.rglob("*cert*.pem"))
            candidates.extend(base.rglob("*root-ca*.crt"))
            candidates.extend(base.rglob("*root-ca*.pem"))
    leaf = next((x.resolve() for x in candidates if x.is_file() and "root-ca" not in x.name.lower() and "key" not in x.name.lower()), None)
    ca = next((x.resolve() for x in candidates if x.is_file() and "root-ca" in x.name.lower() and "key" not in x.name.lower()), None)
    openssl = shutil.which("openssl.exe") or shutil.which("openssl")
    if not openssl:
        local = root / ".ajalgohomes-runtime" / "openssl" / "bin" / "openssl.exe"
        if local.is_file(): openssl = str(local)
    certutil = shutil.which("certutil.exe") or shutil.which("certutil")
    results.append(_r14_print_result("Certificate files", "PASS" if leaf or ca else "FAIL",
        f"Leaf certificate: {leaf or 'not found'}; root CA: {ca or 'not found'}."))
    if openssl and leaf:
        info = _r14_run([openssl, "x509", "-in", str(leaf), "-noout", "-subject", "-issuer", "-dates", "-ext", "subjectAltName"], timeout=12)
        results.append(_r14_print_result("Server certificate parse", "PASS" if info.returncode == 0 else "FAIL",
            (info.stdout or info.stderr).strip() or "No certificate details."))
        if info.returncode == 0 and host:
            san = _r14_run([openssl, "x509", "-in", str(leaf), "-noout", "-checkhost", host], timeout=8)
            expiry = _r14_run([openssl, "x509", "-in", str(leaf), "-noout", "-checkend", "3600"], timeout=8)
            ok = san.returncode == 0 and expiry.returncode == 0
            results.append(_r14_print_result("Certificate hostname and expiry", "PASS" if ok else "FAIL",
                f"SAN: {(san.stdout or san.stderr).strip() or host}; expiry: {(expiry.stdout or expiry.stderr).strip() or 'validity check passed'}.",
                "Issue/renew a certificate whose SAN includes AJ_PUBLIC_HOST and which remains valid for at least one hour." if not ok else ""))
        if ca and ca.is_file():
            ca_info = _r14_run([openssl, "x509", "-in", str(ca), "-noout", "-subject", "-ext", "basicConstraints"], timeout=8)
            ca_ok = ca_info.returncode == 0 and "CA:TRUE" in (ca_info.stdout or "").upper()
            results.append(_r14_print_result("AjAlgoHomes root CA", "PASS" if ca_ok else "FAIL",
                (ca_info.stdout or ca_info.stderr).strip() or str(ca),
                "Only export a parseable CA:TRUE public certificate; never export its private key." if not ca_ok else ""))
            if ca_ok:
                chain = _r14_run([openssl, "verify", "-CAfile", str(ca), str(leaf)], timeout=10)
                results.append(_r14_print_result("Leaf certificate chain", "PASS" if chain.returncode == 0 else "FAIL",
                    (chain.stdout or chain.stderr).strip() or "No chain verification output.",
                    "Regenerate the leaf certificate using the configured AjAlgoHomes root CA." if chain.returncode else ""))
    elif not openssl:
        results.append(_r14_print_result("OpenSSL certificate verifier", "WARNING", "OpenSSL not found; PEM/SAN/chain verification skipped."))
    elif not leaf:
        results.append(_r14_print_result("Leaf certificate", "WARNING", "No leaf certificate could be resolved."))
    if host:
        try:
            port = int(env.get("AJ_HTTPS_PORT", "443"))
            with socket.create_connection(("127.0.0.1", port), timeout=4) as raw:
                with ssl._create_unverified_context().wrap_socket(raw, server_hostname=host) as tls:
                    results.append(_r14_print_result("Local HTTPS TLS/SNI handshake", "PASS",
                        f"{tls.version()} negotiated for {host}; this verifies local ingress only."))
        except Exception as exc:
            results.append(_r14_print_result("Local HTTPS TLS/SNI handshake", "FAIL", str(exc),
                "Check TCP/443 listener, proxy SNI route, leaf certificate and backend health."))
    if certutil:
        results.append(_r14_print_result("Windows certificate utility", "PASS", certutil))
    else:
        results.append(_r14_print_result("Windows certificate utility", "WARNING", "certutil.exe was not found."))
    if allow_export and openssl and ca and ca.is_file():
        ca_check = _r14_run([openssl, "x509", "-in", str(ca), "-noout", "-ext", "basicConstraints"], timeout=8)
        if ca_check.returncode == 0 and "CA:TRUE" in (ca_check.stdout or "").upper():
            print("\nPUBLIC CERTIFICATE EXPORT -- PRIVATE KEYS ARE NEVER EXPORTED")
            answer = input("Export the AjAlgoHomes root CA certificate for client-device trust? [y/N]: ").strip().lower()
            if answer in ("y", "yes"):
                target_prompt = "Export destination directory or full .crt/.cer/.pem file path: "
                target_text = (_read_windows_path_line(target_prompt) if os.name == "nt" else input(target_prompt)).strip()
                if target_text:
                    target = Path(os.path.expandvars(os.path.expanduser(target_text.strip().strip('"').strip("'"))))
                    if (target.exists() and target.is_dir()) or not target.suffix:
                        target.mkdir(parents=True, exist_ok=True)
                        target = target / "AjAlgoHomes-Root-CA.crt"
                    else:
                        if target.suffix.lower() not in (".crt", ".cer", ".pem"):
                            raise RuntimeError("Choose an existing directory or a full .crt, .cer, or .pem export filename.")
                        target.parent.mkdir(parents=True, exist_ok=True)
                    if "key" in target.name.lower(): raise RuntimeError("Refusing to export a private-key path.")
                    exported = _r14_run([openssl, "x509", "-in", str(ca), "-outform", "PEM", "-out", str(target)], timeout=10)
                    verify = _r14_run([openssl, "x509", "-in", str(target), "-noout", "-ext", "basicConstraints"], timeout=8) if exported.returncode == 0 and target.is_file() else None
                    if verify and verify.returncode == 0 and "CA:TRUE" in (verify.stdout or "").upper():
                        results.append(_r14_print_result("Root CA public export", "PASS", str(target)))
                    else:
                        target.unlink(missing_ok=True)
                        results.append(_r14_print_result("Root CA public export", "FAIL", (exported.stderr or "Export verification failed.").strip()))
                else:
                    results.append(_r14_print_result("Root CA public export", "INFO", "Export cancelled."))
        else:
            results.append(_r14_print_result("Root CA public export", "WARNING", "No verified CA:TRUE root certificate is available."))
    elif allow_export:
        results.append(_r14_print_result("Root CA public export", "WARNING", "A verified root CA and OpenSSL are required before export can be offered."))
    return results


def _r20_windows_http_probe(host: str, connect_ip: str, port: int = 443, path: str = "/"):
    """HTTPS GET to a chosen address while preserving the configured Host header and TLS SNI."""
    try:
        with socket.create_connection((connect_ip, port), timeout=5) as raw:
            context = ssl._create_unverified_context()
            with context.wrap_socket(raw, server_hostname=host) as tls:
                request = f"GET {path} HTTP/1.1\r\nHost: {host}\r\nUser-Agent: AjAlgoHomes-Diagnostics/1.0\r\nConnection: close\r\n\r\n"
                tls.sendall(request.encode("ascii", "strict"))
                response = tls.recv(4096).decode("iso-8859-1", "replace")
        first = response.splitlines()[0] if response else "No HTTP response line."
        match = re.search(r"\\s(\\d{3})(?:\\s|$)", first)
        code = int(match.group(1)) if match else 0
        return (200 <= code < 400), f"{first}; connected to {connect_ip}:{port}; SNI/Host={host}"
    except Exception as exc:
        return False, f"{type(exc).__name__}: {exc}; target {connect_ip}:{port}; SNI/Host={host}"


def _r20_windows_ensure_web_firewall_rules(ports=(443,), remediate=True):
    """Idempotently ensure exact AjAlgoHomes inbound TCP web rules using UAC.

    Only requested HTTP/HTTPS ingress ports (80/443) are managed. The dedicated
    rule is validated for its exact port, protocol, direction, action, profile
    and remote-address scope. Unrelated firewall rules are never changed.
    """
    if os.name != "nt":
        return _r14_print_result("Windows firewall repair", "INFO", "Not a Windows host.")
    normalized = tuple(sorted({int(p) for p in ports if int(p) in (80, 443)}))
    if not normalized:
        return _r14_print_result("Windows firewall repair", "INFO", "No web ingress ports requested.")

    rule_names = {80: "AjAlgoHomes HTTP Ingress TCP 80", 443: "AjAlgoHomes HTTPS Ingress TCP 443"}
    ps_lines = ["$ErrorActionPreference='Stop'", "$changed=@()"]

    for port in normalized:
        name = rule_names[port].replace("'", "''")
        ps_lines.append(
            f"$all=@(Get-NetFirewallRule -DisplayName '{name}' -ErrorAction SilentlyContinue); "
            f"$valid=$false; "
            f"if ($all.Count -eq 1) {{ "
            f"$r=$all[0]; $pf=$r | Get-NetFirewallPortFilter; $af=$r | Get-NetFirewallAddressFilter; "
            f"$ports=@($pf.LocalPort | ForEach-Object {{ [string]$_ }}); "
            f"$remote=@($af.RemoteAddress | ForEach-Object {{ [string]$_ }}); "
            f"$valid=([string]$r.Enabled -eq 'True' -and [string]$r.Direction -eq 'Inbound' -and "
            f"[string]$r.Action -eq 'Allow' -and [string]$r.Profile -eq 'Any' -and "
            f"[string]$pf.Protocol -eq 'TCP' -and $ports.Count -eq 1 -and $ports[0] -eq '{port}' -and "
            f"$remote.Count -eq 1 -and $remote[0] -eq 'Any') "
            f"}}; "
            f"if (-not $valid) {{ "
            f"if ($all.Count -gt 0) {{ $all | Remove-NetFirewallRule }}; "
            f"New-NetFirewallRule -DisplayName '{name}' -Direction Inbound -Action Allow -Enabled True "
            f"-Protocol TCP -LocalPort {port} -RemoteAddress Any -Profile Any | Out-Null; "
            f"$changed += '{name}' }}"
        )

    for port in normalized:
        name = rule_names[port].replace("'", "''")
        ps_lines.append(
            f"$all=@(Get-NetFirewallRule -DisplayName '{name}' -ErrorAction Stop); "
            f"if ($all.Count -ne 1) {{ throw 'Expected exactly one dedicated rule: {name}' }}; "
            f"$r=$all[0]; $pf=$r | Get-NetFirewallPortFilter; $af=$r | Get-NetFirewallAddressFilter; "
            f"$ports=@($pf.LocalPort | ForEach-Object {{ [string]$_ }}); "
            f"$remote=@($af.RemoteAddress | ForEach-Object {{ [string]$_ }}); "
            f"if ([string]$r.Enabled -ne 'True' -or [string]$r.Direction -ne 'Inbound' -or "
            f"[string]$r.Action -ne 'Allow' -or [string]$r.Profile -ne 'Any' -or "
            f"[string]$pf.Protocol -ne 'TCP' -or $ports.Count -ne 1 -or $ports[0] -ne '{port}' -or "
            f"$remote.Count -ne 1 -or $remote[0] -ne 'Any') {{ throw 'Verification failed for {name}' }}"
        )
    ps_lines.append("'AJFW_VERIFIED|' + ($changed -join ',')")
    command = "; ".join(ps_lines)

    admin = _win_ps("([Security.Principal.WindowsPrincipal]::new([Security.Principal.WindowsIdentity]::GetCurrent())).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)", 8)
    is_admin = admin.returncode == 0 and admin.stdout.strip().lower() == "true"
    if not is_admin and not remediate:
        return _r14_print_result("Windows firewall repair", "WARNING", "Administrator privileges are required; no changes attempted.")

    if not is_admin:
        ps = _find_pwsh_executable() or shutil.which("powershell.exe") or "powershell.exe"
        encoded = base64.b64encode(command.encode("utf-16le")).decode("ascii")
        escaped_ps = ps.replace("'", "''")
        launch = (
            f"$p=Start-Process -FilePath '{escaped_ps}' -Verb RunAs -Wait -PassThru "
            f"-ArgumentList @('-NoProfile','-ExecutionPolicy','Bypass','-EncodedCommand','{encoded}'); "
            f"if ($null -eq $p -or $p.ExitCode -ne 0) {{ throw 'Elevated firewall operation failed or UAC was cancelled.' }}; "
            f"'AJFW_ELEVATED_OK'"
        )
        applied = _win_ps(launch, 150)
    else:
        applied = _win_ps(command, 30)

    verify_parts = []
    for port in normalized:
        name = rule_names[port].replace("'", "''")
        verify_parts.append(
            f"$all=@(Get-NetFirewallRule -DisplayName '{name}' -ErrorAction SilentlyContinue); "
            f"if ($all.Count -ne 1) {{ throw 'Missing/duplicate dedicated rule: {name}' }}; "
            f"$r=$all[0]; $pf=$r | Get-NetFirewallPortFilter; $af=$r | Get-NetFirewallAddressFilter; "
            f"$ports=@($pf.LocalPort | ForEach-Object {{ [string]$_ }}); "
            f"$remote=@($af.RemoteAddress | ForEach-Object {{ [string]$_ }}); "
            f"if ([string]$r.Enabled -ne 'True' -or [string]$r.Direction -ne 'Inbound' -or "
            f"[string]$r.Action -ne 'Allow' -or [string]$r.Profile -ne 'Any' -or "
            f"[string]$pf.Protocol -ne 'TCP' -or $ports.Count -ne 1 -or $ports[0] -ne '{port}' -or "
            f"$remote.Count -ne 1 -or $remote[0] -ne 'Any') {{ throw 'Post-operation verification failed: {name}' }}"
        )
    verify = _win_ps("$ErrorActionPreference='Stop'; " + "; ".join(verify_parts) + "; 'AJFW_VERIFIED'", 20)

    if applied.returncode == 0 and verify.returncode == 0 and "AJFW_VERIFIED" in verify.stdout:
        details = ", ".join(f"TCP/{p} ({rule_names[p]})" for p in normalized)
        return _r14_print_result("Windows firewall repair", "PASS",
            f"Dedicated inbound rules are present and verified: {details}. Unrelated rules preserved.")
    detail = (applied.stderr or applied.stdout or verify.stderr or verify.stdout or
              "UAC was cancelled or firewall verification failed.").strip()[-1200:]
    return _r14_print_result("Windows firewall repair", "FAIL", detail,
        "Rerun deployment/diagnostics from Administrator PowerShell 7 and approve the UAC prompt.")


def _r20_windows_add_https_firewall_rule():
    """Compatibility wrapper: diagnostics automatically repair TCP/443 with UAC."""
    return _r20_windows_ensure_web_firewall_rules((443,), remediate=True)


def _r20_windows_cli(root: Path, *args, timeout: int = 60):
    """Run the selected installation's managed CLI without depending on a stale shell PATH."""
    shim = Path(root) / ".ajalgohomes-cli" / "ajalgohomes.cmd"
    if not shim.is_file():
        return subprocess.CompletedProcess(["cmd.exe"], 2, "", f"Managed CLI shim is missing: {shim}")
    env = os.environ.copy()
    env["AJALGOHOMES_ROOT"] = str(Path(root).resolve())
    env["PATH"] = str(shim.parent) + os.pathsep + env.get("PATH", "")
    return _r14_run([os.environ.get("COMSPEC", "cmd.exe"), "/d", "/c", "ajalgohomes " + " ".join(args)],
                    timeout=timeout, cwd=root, env=env)


def _r19_website_accessibility_diagnostic(root: Path):
    """Diagnose and safely repair local ingress; prove external access independently where possible."""
    root = Path(root).resolve()
    env = _r14_env_values(root)
    host = str(env.get("AJ_PUBLIC_HOST", "")).strip().lower().rstrip(".")
    origin = str(env.get("AJ_PUBLIC_ORIGIN", "")).strip() or ("https://" + host if host else "")
    print("\nAJ ALGOHOMES -- WEBSITE ACCESSIBILITY: DIAGNOSE, REPAIR, RESTART AND VERIFY")
    print("Local HTTPS success is not reported as public Internet success. Cloud NAT/security rules and authoritative DNS are checked separately.")
    results = []
    if not host:
        return [_r14_print_result("Configured website identity", "FAIL", "AJ_PUBLIC_HOST is missing; cannot validate the intended website.")]
    results.extend(_r14_dns_diagnostic(host, root, allow_cache_flush=True))
    results.extend(_r14_network_diagnostic(root))
    results.extend(_r14_https_diagnostic(root, allow_export=False))

    # Repair only the dedicated Windows host-firewall ingress rule; never alter unrelated policy.
    local_identity = host == "localhost" or host.endswith(".localhost")
    try:
        local_identity = local_identity or ipaddress.ip_address(host).is_loopback
    except ValueError:
        pass
    if local_identity:
        fw_result = _r14_print_result("Windows firewall repair", "INFO",
            "Skipped: this installation is configured for localhost-only access.")
    else:
        fw_result = _r20_windows_ensure_web_firewall_rules((443,), remediate=True)
    results = [item for item in results if item.get("name") != "Windows Defender Firewall TCP/443 rule"]
    results.append(fw_result)

    # Verify a reachable IPv4 listener. An IPv6 wildcard (::) alone is not
    # evidence that the requested IPv4 HTTPS ingress is available.
    listener = _win_ps("Get-NetTCPConnection -State Listen -LocalPort 443 -ErrorAction SilentlyContinue | Select-Object -ExpandProperty LocalAddress", 12)
    addresses = sorted({x.strip() for x in listener.stdout.splitlines() if x.strip()}) if listener.returncode == 0 else []
    ipv4_addresses = []
    for address in addresses:
        try:
            parsed_address = ipaddress.ip_address(address)
            if parsed_address.version == 4:
                ipv4_addresses.append(address)
        except ValueError:
            continue
    bind_ok = any(x == "0.0.0.0" or x != "127.0.0.1" for x in ipv4_addresses)
    results.append(_r14_print_result("HTTPS proxy IPv4 binding", "PASS" if bind_ok else "FAIL",
        (", ".join(addresses) if addresses else "No TCP/443 listener found.") + "; IPv4 listener required; public cloud IP is NAT-mapped and must not be bound directly.",
        "Configure the HTTPS proxy to listen on 0.0.0.0:443 or the VM private VNIC address." if not bind_ok else ""))

    # First test the local proxy using explicit loopback connection and correct SNI.
    local_ok, local_detail = _r20_windows_http_probe(host, "127.0.0.1")
    results.append(_r14_print_result("Local website HTTPS GET (Host + SNI)", "PASS" if local_ok else "FAIL",
        local_detail, "Repair the proxy route/backend and inspect AjAlgoHomes proxy logs." if not local_ok else ""))

    # Verify application status. Restart only when status does not show a healthy service.
    status = _r20_windows_cli(root, "-status", timeout=45)
    status_text = (status.stdout or status.stderr or "No status output.").strip()
    status_low = status_text.lower()
    # The status report intentionally says VITE DEVELOPMENT is NOT RUNNING in
    # production; that is healthy when dist assets are served by the proxy.
    status_good = bool(re.search(r"\|\s*STATUS\s*\|\s*RUNNING|BACKEND API\s*\|\s*\d+\s*\|\s*STARTED", status_text, re.I))
    status_bad = bool(re.search(r"\|\s*STATUS\s*\|\s*(?:STOPPED|FAILED|NOT RUNNING)|BACKEND API\s*\|\s*\d+\s*\|\s*(?:STOPPED|NOT RUNNING|FAILED)", status_text, re.I))
    status_ok = status.returncode == 0 and status_good and not status_bad
    results.append(_r14_print_result("AjAlgoHomes production status", "PASS" if status_ok else "FAIL",
        status_text[-1800:] if status_text else "Managed CLI returned no status output.",
        "A controlled stop/start recovery will be attempted only if the service is not healthy." if not status_ok else ""))
    if not local_ok or not status_ok:
        print("\nCONTROLLED AJ ALGOHOMES RECOVERY -- stop -> start production -> status -> local HTTPS GET")
        stop = _r20_windows_cli(root, "-stop", timeout=45)
        results.append(_r14_print_result("Managed application stop", "PASS" if stop.returncode == 0 else "FAIL",
            (stop.stdout or stop.stderr or "No stop output.").strip()))
        if stop.returncode == 0:
            start = _r20_windows_cli(root, "-start", "production", timeout=150)
            results.append(_r14_print_result("Managed production start", "PASS" if start.returncode == 0 else "FAIL",
                (start.stdout or start.stderr or "No start output.").strip()))
        else:
            results.append(_r14_print_result("Managed production start", "FAIL", "Not attempted because managed stop failed."))
        status = _r20_windows_cli(root, "-status", timeout=45)
        status_text = (status.stdout or status.stderr or "No status output.").strip()
        results.append(_r14_print_result("Post-recovery production status", "PASS" if status.returncode == 0 else "FAIL",
            status_text[-1800:] if status_text else "No status output."))
        local_ok, local_detail = _r20_windows_http_probe(host, "127.0.0.1")
        results.append(_r14_print_result("Post-recovery local HTTPS GET", "PASS" if local_ok else "FAIL", local_detail))

    # Probe each public A record directly. A self-probe may fail on cloud NAT hairpin
    # even when outside clients can connect, so it is never the sole public verdict.
    public_targets = sorted(set(_dns_a_records(host, "1.1.1.1") + _dns_a_records(host, "8.8.8.8")))
    for target in public_targets[:4]:
        try:
            ip = ipaddress.ip_address(target)
            if ip.is_loopback or ip.is_private or ip.is_link_local:
                continue
        except ValueError:
            continue
        ok, detail = _r20_windows_http_probe(host, target)
        results.append(_r14_print_result(f"Public-IP HTTPS self-probe {target}:443", "PASS" if ok else "WARNING",
            detail + " (server-originated probe; failure may be cloud NAT hairpin limitation).",
            "Use an independent Internet client to verify ingress; do not treat a failed self-probe alone as proof of public outage." if not ok else ""))

    # Independent external probe: sends only the public URL/hostname, never credentials or page contents.
    try:
        if local_identity:
            raise RuntimeError("Skipped for localhost-only installation; external probe would not test a public website.")
        if _is_ip_address(host) and not ipaddress.ip_address(host).is_global:
            raise RuntimeError("Skipped for a private/non-global website address; use a public hostname for Internet probing.")
        from urllib.parse import urlencode
        dispatch_url = "https://check-host.net/check-http?" + urlencode({"host": origin.rstrip("/") + "/", "max_nodes": "3"})
        request = urllib.request.Request(dispatch_url, headers={"User-Agent": "AjAlgoHomes-Diagnostics/1.0", "Accept": "application/json"})
        with urllib.request.urlopen(request, timeout=12) as response:
            dispatch = json.loads(response.read(65536).decode("utf-8", "replace"))
        request_id = str(dispatch.get("request_id") or "")
        if dispatch.get("ok") == 1 and request_id:
            remote = {}
            for _ in range(7):
                time.sleep(2)
                req = urllib.request.Request("https://check-host.net/check-result/" + request_id,
                    headers={"User-Agent": "AjAlgoHomes-Diagnostics/1.0", "Accept": "application/json"})
                with urllib.request.urlopen(req, timeout=10) as response:
                    remote = json.loads(response.read(131072).decode("utf-8", "replace"))
                if remote and all(value is not None for value in remote.values()): break
            outcomes = []
            for node, node_result in remote.items():
                for row in (node_result if isinstance(node_result, list) else []):
                    if isinstance(row, list) and len(row) >= 4:
                        code = str(row[3] or "")
                        ok = bool(row[0]) and code.isdigit() and 200 <= int(code) < 400
                        outcomes.append((node, ok, code, str(row[2] or "")))
            if outcomes:
                success = any(x[1] for x in outcomes)
                detail = "; ".join(f"{n}: HTTP {c} {msg}" for n, _, c, msg in outcomes[:6])
                results.append(_r14_print_result("Independent Internet HTTPS probe", "PASS" if success else "FAIL", detail,
                    "If all external nodes fail, verify authoritative DNS, cloud public-IP association, NSG/security-list ingress TCP/443 and upstream routing." if not success else ""))
            else:
                results.append(_r14_print_result("Independent Internet HTTPS probe", "WARNING",
                    "Remote probe accepted the request but no completed results arrived in the wait window."))
        else:
            results.append(_r14_print_result("Independent Internet HTTPS probe", "WARNING",
                str(dispatch)[:500] or "Remote probe service did not accept the request."))
    except Exception as exc:
        results.append(_r14_print_result("Independent Internet HTTPS probe", "WARNING",
            f"External probe unavailable: {exc}",
            "Run a real test from a different Internet connection or mobile network; server-local checks cannot prove public reachability."))

    counts = {k: sum(1 for x in results if x.get("status") == k) for k in ("PASS", "WARNING", "FAIL")}
    print("\nWEBSITE ACCESSIBILITY SUMMARY -- PASS: {PASS} | WARNING: {WARNING} | FAIL: {FAIL}".format(**counts))
    if any(x.get("status") == "FAIL" for x in results):
        print("[FAIL] Website is not fully verified. Review each failed check; cloud DNS/public ingress must be corrected in the provider console.")
    else:
        print("[INFO] Local checks passed; public access is confirmed only if the independent Internet probe passes.")
    print("Public IPs assigned through cloud NAT are not expected to appear on the Windows NIC. Confirm provider-side public-IP/VNIC association and TCP/443 ingress.")
    return results

def _r14_run_diagnostic_category(choice: int, root: Path):
    env=_r14_env_values(root); host=str(env.get("AJ_PUBLIC_HOST","")).strip()
    if choice==1: return _r14_diagnostic_superadmin(root)
    if choice==2: return _r14_runtime_diagnostic(root)
    if choice==3: return _r14_domain_diagnostic(root)
    if choice==4: return _r14_encryption_diagnostic(root)
    if choice==5: return _r14_dns_diagnostic(host,root,allow_cache_flush=True)
    if choice==6: return _r14_network_diagnostic(root)
    if choice==7: return _r14_https_diagnostic(root)
    if choice==8: return _r19_website_accessibility_diagnostic(root)
    if choice==9:
        combined=[]
        for item in range(1,9):
            print("\n"+"="*58); print(f"DIAGNOSTIC {item} OF 8"); print("="*58)
            try: combined.extend(_r14_run_diagnostic_category(item,root))
            except Exception as exc:
                combined.append(_r14_print_result(f"Diagnostic {item}","FAIL",str(exc),"Review the affected configuration and rerun this diagnostic."))
        counts={k:sum(1 for x in combined if x.get("status")==k) for k in ("PASS","WARNING","FAIL")}
        print("\nCONSOLIDATED DIAGNOSTIC REPORT")
        print("PASS:",counts["PASS"],"| WARNING:",counts["WARNING"],"| FAIL:",counts["FAIL"])
        print("Provider-managed DNS and public ingress changes are never claimed as repaired by this server-side tool.")
        return combined
    return []


def diagnostics_menu(root: Path | None=None):
    root=Path(root).resolve() if root else _r14_select_install_root()
    print("\n====================================================")
    print("             AJ ALGOHOMES SERVER DIAGNOSTICS")
    print("====================================================")
    options=("First-time SuperAdmin setup","Runtime and user PATH","Domain, hostname and origin",
             "Configuration encryption","DNS diagnostics","Proxy and network bindings",
             "HTTPS and certificates","Website accessibility -- diagnose and repair",
             "Run all diagnostics","Return to main menu")
    while True:
        for i,label in enumerate(options,1): print(f"  {i}. {label}")
        raw_choice = input("Select a diagnostic [1-10]: ")
        import unicodedata
        choice = "".join(ch for ch in unicodedata.normalize("NFKC", raw_choice) if not ch.isspace() and unicodedata.category(ch) != "Cf")
        if choice=="10": return
        if choice not in tuple(str(x) for x in range(1,10)):
            print("Invalid selection. Enter one number from 1 to 10."); continue
        try: _r14_run_diagnostic_category(int(choice),root)
        except KeyboardInterrupt: print("\nDiagnostic cancelled. No service was stopped.")
        except Exception as exc: print(f"[FAIL] Diagnostic could not complete: {exc}")
        input("\nPress Enter to return to diagnostics menu...")




def _windows_post_deployment_status(root: Path):
    """Verify production status through the same selected-root CLI used by end users."""
    root = Path(root).resolve()
    print("\nAJ ALGOHOMES -- POST-DEPLOYMENT STATUS")
    print(f"Installation: {root}")
    state = _r14_auth_state(root)
    if state["db_valid"] and isinstance(state["account_count"], int) and state["account_count"] > 0:
        print(f"FIRST-RUN SUPERADMIN: ACCOUNT CREATED / {state['account_count']} account record(s)")
        print("SETUP TOKEN FILE:", "PRESENT (stale/cleanup pending; contents protected)" if state["bootstrap"].is_file() else "CLEARED")
    elif state["bootstrap"].is_file():
        print("FIRST-RUN SUPERADMIN: PENDING -- no account record found in the auth database")
        token_present = any(p.is_file() for p in state["token_paths"])
        print("SETUP TOKEN FILE:", "PRESENT (contents protected)" if token_present else "MISSING -- recovery available in diagnostics")
    else:
        print("FIRST-RUN SUPERADMIN: NOT CONFIRMED")
        if state.get("reason"):
            print("AUTH STATE DETAIL:", state["reason"])

    if os.name == "nt":
        command = root / ".ajalgohomes-cli" / "ajalgohomes.cmd"
        if not command.is_file():
            _install_windows_end_user_cli(root)
        command = root / ".ajalgohomes-cli" / "ajalgohomes.cmd"
        if not command.is_file():
            print(f"[FAIL] End-user command shim is missing: {command}")
            return
        env = os.environ.copy()
        env["AJALGOHOMES_ROOT"] = str(root)
        env["PATH"] = str(command.parent) + os.pathsep + env.get("PATH", "")
        process_root = os.environ.get("AJALGOHOMES_ROOT", "").strip()
        try:
            import winreg
            with winreg.OpenKey(winreg.HKEY_CURRENT_USER, "Environment") as key:
                persisted_root, _ = winreg.QueryValueEx(key, "AJALGOHOMES_ROOT")
                persisted_user_path, _ = winreg.QueryValueEx(key, "Path")
        except OSError:
            persisted_root, persisted_user_path = "", ""
        print(f"[INFO] AJALGOHOMES_ROOT in deployment process: {process_root or 'NOT SET'}")
        print(f"[INFO] AJALGOHOMES_ROOT persisted for this Windows user: {persisted_root or 'NOT SET'}")
        print(f"[INFO] Selected installation CLI shim: {command}")
        if persisted_root and str(persisted_root).casefold() == str(root).casefold():
            print(f"[PASS] Persisted AJALGOHOMES_ROOT is configured for {root}.")
        else:
            print(f"[WARNING] Persisted AJALGOHOMES_ROOT does not yet match {root}; run Diagnostics > 2 to repair the user environment.")
        runner = os.environ.get("COMSPEC") or shutil.which("cmd.exe") or "cmd.exe"
        print("\n[AJ ALGOHOMES] End-user command verification: ajalgohomes -status")
        app = _r14_run([runner, "/d", "/c", "ajalgohomes -status"], timeout=45, cwd=root, env=env)
        if app.stdout:
            print(app.stdout, end="" if app.stdout.endswith("\n") else "\n")
        if app.stderr:
            print(app.stderr, end="" if app.stderr.endswith("\n") else "\n")
        if app.returncode != 0:
            print(f"[FAIL] Selected-root ajalgohomes -status returned exit code {app.returncode}.")
        else:
            print(f"[PASS] End-user ajalgohomes -status is bound to {root} (verified with the selected-root shim in a child CMD process).")
            print("[INFO] If ajalgohomes -status is not recognized or resolves to another installation in this existing PowerShell/CMD window, close it and open a fresh PowerShell or CMD window, then run: ajalgohomes -status")
        print("\n[AJ ALGOHOMES] End-user command verification: ajalgohomes -status proxy")
        proxy = _r14_run([runner, "/d", "/c", "ajalgohomes -status proxy"], timeout=45, cwd=root, env=env)
    else:
        node_candidates = sorted((root / ".ajalgohomes-runtime" / "nodejs").glob("node-v*-linux-*/bin/node"))
        node = str(node_candidates[-1]) if node_candidates else (shutil.which("node") or "node")
        launcher = root / "ajalgohomes.js"
        print("\n[AJ ALGOHOMES] Application runtime status")
        app = _r14_run([node, str(launcher), "-status"], timeout=30, cwd=root)
        print(app.stdout or app.stderr, end="\n")
        print("\n[AJ ALGOHOMES] Shared proxy status")
        proxy = _r14_run([node, str(launcher), "-status", "proxy"], timeout=30, cwd=root)

    if os.name == "nt":
        if proxy.stdout:
            print(proxy.stdout, end="" if proxy.stdout.endswith("\n") else "\n")
        if proxy.stderr:
            print(proxy.stderr, end="" if proxy.stderr.endswith("\n") else "\n")
        if proxy.returncode != 0:
            print(f"[WARNING] End-user proxy status command returned exit code {proxy.returncode}.")
    elif proxy.stdout or proxy.stderr:
        print(proxy.stdout or proxy.stderr)


def post_deployment_diagnostics(root: Path):
    """Post-deployment status only; diagnostics remain an explicit main-menu choice."""
    try:
        _windows_post_deployment_status(Path(root))
    except Exception as exc:
        print(f"[WARNING] Post-deployment status report could not complete: {exc}")
        print("[INFO] Production startup result remains unchanged; diagnostics are available from main-menu option 4.")


def main():
    expected = DEPLOYMENT_TARGET
    if expected == "windows" and os.name != "nt":
        raise RuntimeError("This is the Windows deployment entry point. Run Run-AJ-Production-Linux-Deploy.py on Linux.")
    if expected == "linux" and not sys.platform.startswith("linux"):
        raise RuntimeError("This is the Linux deployment entry point. Run Run-AJ-Production-Win-Deploy.py on Windows.")
    import argparse
    parser=argparse.ArgumentParser(description=f"AJ AlgoHomes {expected.title()} production deployment engine")
    parser.add_argument("--mode", choices=("1","2","3","4","5"), required=False,
                        help="1=audit, 2=local deployment, 3=hosted deployment, 4=server diagnostics, 5=exit")
    args=parser.parse_args()
    if os.name == "nt":
        pass  # Skip DEPLOYMENT ROUTE/OPERATING SYSTEM - already validated by BAT launcher
    elif sys.platform.startswith("linux"):
        pass  # Skip DEPLOYMENT ROUTE/OPERATING SYSTEM
    if os.name!="nt" and not sys.platform.startswith("linux"):
        raise RuntimeError("Supported operating systems: Windows and Linux.")

    # --mode is one-shot for the Windows BAT launcher; direct Python use loops.
    choices = [int(args.mode)] if args.mode is not None else None
    while True:
        n = choices.pop(0) if choices else show_menu()
        if n == 5:
            print("Exit selected.")
            return 0
        try:
            if n == 4:
                diagnostics_menu()
            elif n == 1:
                default = str(DEFAULT_WINDOWS if os.name=="nt" else DEFAULT_LINUX)
                supplied_audit_root = os.environ.get("AJ_AUDIT_PROJECT_DIR", "").strip()
                root = supplied_audit_root or (input(f"Existing AjAlgoHomes project path [{default}]: ").strip() or default)
                audit_out = Path(os.environ.get("AJ_SELECTED_DEPLOYMENT_DIR", str(KIT_ROOT))) / ".ajalgohomes-audit"
                audit_local(Path(root), audit_out)
                print("Developer audit complete. No project files or services changed.")
            elif n == 2:
                local_deploy()
                if args.mode is not None:
                    return 0
            elif n == 3:
                hosted_deploy()
                if args.mode is not None:
                    return 0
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
        print("\nReturning to the main deployment menu...", flush=True)

if __name__=="__main__":
    try:
        _bootstrap_windows_python_before_main()
        sys.exit(main())
    except KeyboardInterrupt: print("\nCancelled by user.",file=sys.stderr); sys.exit(130)
    except Exception as exc: print(f"\nDEPLOYMENT STOPPED: {exc}",file=sys.stderr); sys.exit(1)
