//============================================
// Proxy Services for NodeJS 
// File: C:\AI-Institutional\proxy-server.js
//============================================

import https from "https";
import fs from "fs";
import path from "path";

const ROOT = import.meta.dirname;

const TLS_KEY = path.resolve(
    ROOT,
    "certs",
    "ajtrade-key.pem"
);

const TLS_CERT = path.resolve(
    ROOT,
    "certs",
    "ajtrade.pem"
);

const TARGET_HOST = "127.0.0.1";
// AJ_PRODUCTION_PROXY_V1
// Production upstream: Express serves dist and APIs on HTTPS port 3001.
const TARGET_PORT = 3001;

const server = https.createServer(
    {
        key: fs.readFileSync(TLS_KEY),
        cert: fs.readFileSync(TLS_CERT)
    },
	
	(req, res) => {
	
		// console.log(
		//     "[PROXY REQUEST]",
		//     req.method,
		//     req.url,
		//     `Host=${req.headers.host}`
		// );
	
		const options = {
			hostname: TARGET_HOST,
			port: TARGET_PORT,
			path: req.url,
			method: req.method,
			rejectUnauthorized: false,
	
			headers: {
				...req.headers,
				host: "localhost:3001"
			}
		};
	
		const proxyReq = https.request(
			options,
			proxyRes => {
	
			// console.log(
			//     "[PROXY RESPONSE]",
			//     response.statusCode
			// );
	
				res.writeHead(
					proxyRes.statusCode ?? 502,
					proxyRes.headers
				);
	
				proxyRes.pipe(res);
			}
		);
	
		proxyReq.on(
			"error",
			error => {
	
				console.error(
					"[PROXY ERROR]",
					error.message
				);
	
				if (!res.headersSent) {
					res.writeHead(
						502,
						{
							"Content-Type":
								"text/plain"
						}
					);
				}
	
				res.end(
					"Proxy upstream error"
				);
			}
		);
	
		req.pipe(proxyReq);
	}
);

/*
 * Vite WebSocket / HMR
 */
// AJ_DIAG_20261104 -- WebSocket upgrade handler with error handling, 101/non-101 logging and head forwarding
server.on("upgrade", (req, socket, head) => {
    let requestPath = "/";
    try { requestPath = new URL(req.url || "/", "https://" + (req.headers.host || "localhost")).pathname; }
    catch { socket.destroy(); return; }
    const isMarketWebSocket = requestPath === "/ws/market";
    if (!isMarketWebSocket) {
        socket.write("HTTP/1.1 404 Not Found\r\nConnection: close\r\nContent-Length: 0\r\n\r\n");
        socket.destroy();
        return;
    }
    const upstreamPort = isMarketWebSocket ? 3001 : TARGET_PORT;
    console.log("[PROXY WS] Routing " + requestPath + " to " + TARGET_HOST + ":" + upstreamPort);

    socket.on("error", error => {
        console.error("[PROXY WS CLIENT SOCKET ERROR]", requestPath, error.code || error.message);
        socket.destroy();
    });

    const upstream = https.request({
        hostname: TARGET_HOST,
        port: upstreamPort,
        path: req.url,
        method: "GET",
        rejectUnauthorized: false,
        headers: { ...req.headers, host: "ajtrade.in" }
    });

    upstream.on("upgrade", (proxyRes, proxySocket, proxyHead) => {
        if (isMarketWebSocket) console.log("[PROXY WS] " + requestPath + " upgraded (101)");
        proxySocket.on("error", error => {
            console.error("[PROXY WS UPSTREAM SOCKET ERROR]", requestPath, error.code || error.message);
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

    // Non-101 answer (for example the backend rejecting the WebSocket with 401): pass it to the browser.
    upstream.on("response", proxyRes => {
        console.error("[PROXY WS] upstream rejected " + requestPath + " status=" + proxyRes.statusCode);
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
        console.error("[PROXY WS ERROR]", error.message);
        socket.destroy();
    });

    upstream.end();
});

// AJ_DIAG_20261104 -- an unhandled ECONNRESET on a TLS socket was crashing the proxy (see .logs\proxy.log)
server.on("secureConnection", tlsSocket => {
    tlsSocket.on("error", error => console.error("[PROXY TLS SOCKET ERROR]", error.code || error.message));
});
server.on("tlsClientError", error => console.error("[PROXY TLS CLIENT ERROR]", error.code || error.message));

server.on(
    "error",
    error => {

        console.error(
            "[PROXY SERVER ERROR]",
            error.message
        );
    }
);

const bindHost = process.env.PROXY_HOST || "0.0.0.0";

server.listen(
    443,
    bindHost,
    () => {
        console.log("[PROXY] Listening on HTTPS port 443");
    }
).on('error', error => {
    console.error('[PROXY] Error:', error.message);
    if (error.code === 'EADDRINUSE') {
        console.error('[PROXY] Port 443 is already in use');
    }
});