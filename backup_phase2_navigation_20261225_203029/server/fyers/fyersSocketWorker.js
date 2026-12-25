// File : server/fyers/fyersSocketWorker.js
// One FYERS SDK module instance per worker thread / authenticated account.
// Do not import this module from the main server thread.
import { parentPort, workerData } from "node:worker_threads";
import * as FyersSdk from "fyers-api-v3";

let socket = null;
let connected = false;
let closing = false;
const subscriptions = new Set(
  Array.isArray(workerData?.subscriptions)
    ? workerData.subscriptions.map(value => String(value).trim().toUpperCase()).filter(Boolean)
    : []
);

function report(type, extra = {}) {
  try { parentPort?.postMessage({ type, ...extra }); } catch { /* parent is already gone */ }
}
function reportError(error, fatal = false) {
  report(fatal ? "fatal" : "socket-error", {
    message: String(error?.message ?? error ?? "Unknown FYERS worker error")
  });
}
function safeSdkCall(label, callback) {
  try {
    const result = callback();
    if (result && typeof result.then === "function") {
      result.catch(error => reportError(new Error(`${label}: ${error?.message ?? error}`)));
    }
  } catch (error) {
    reportError(new Error(`${label}: ${error?.message ?? error}`));
  }
}
function subscribeCurrent() {
  if (!socket || !connected || subscriptions.size === 0) return;
  const symbols = [...subscriptions];
  // These arguments follow the official fyers-api-v3 sample datasocket.js.
  safeSdkCall("subscribe", () => socket.subscribe(symbols, false, 1));
  if (socket.FullMode !== undefined) {
    safeSdkCall("set FullMode", () => socket.mode(socket.FullMode, 1));
  }
  report("subscriptions-applied", { count: symbols.length });
}

try {
  const DataSocket = FyersSdk.fyersDataSocket
    ?? FyersSdk.default?.fyersDataSocket
    ?? FyersSdk["module.exports"]?.fyersDataSocket;
  if (typeof DataSocket !== "function" || typeof DataSocket.getInstance !== "function") {
    throw new Error("Installed fyers-api-v3 does not expose fyersDataSocket.getInstance().");
  }
  if (typeof workerData?.accessToken !== "string" || !workerData.accessToken.includes(":")) {
    throw new Error("A valid FYERS app-id/access-token pair was not supplied to the worker.");
  }

  // The SDK caches a singleton inside this worker's isolated module context.
  socket = DataSocket.getInstance(workerData.accessToken);
  if (!socket || typeof socket.on !== "function" || typeof socket.connect !== "function") {
    throw new Error("FYERS SDK returned an incompatible data socket instance.");
  }

  socket.on("connect", () => {
    connected = true;
    report("connected");
    subscribeCurrent();
  });
  socket.on("message", message => report("message", { message }));
  socket.on("error", error => reportError(error));
  socket.on("close", message => {
    connected = false;
    report("disconnected", { message: String(message?.message ?? message ?? "") });
  });

  socket.connect();
  if (typeof socket.autoreconnect === "function") socket.autoreconnect();
  report("ready");
} catch (error) {
  reportError(error, true);
}

parentPort?.on("message", command => {
  if (!command || typeof command !== "object" || closing) return;
  if (command.type === "subscribe") {
    const values = Array.isArray(command.symbols) ? command.symbols : [command.symbol];
    for (const value of values) {
      const symbol = String(value ?? "").trim().toUpperCase();
      if (symbol) subscriptions.add(symbol);
    }
    subscribeCurrent();
    return;
  }
  if (command.type === "unsubscribe") {
    const values = Array.isArray(command.symbols) ? command.symbols : [command.symbol];
    const removed = [];
    for (const value of values) {
      const symbol = String(value ?? "").trim().toUpperCase();
      if (symbol && subscriptions.delete(symbol)) removed.push(symbol);
    }
    if (socket && connected && removed.length) {
      // Match the official SDK sample's unsubscribe signature.
      safeSdkCall("unsubscribe", () => socket.unsubscribe(removed, false, 1));
    }
    return;
  }
  if (command.type === "shutdown") {
    closing = true;
    connected = false;
    try { socket?.close(); } catch (error) { reportError(error); }
    report("stopped");
    setImmediate(() => process.exit(0));
  }
});
