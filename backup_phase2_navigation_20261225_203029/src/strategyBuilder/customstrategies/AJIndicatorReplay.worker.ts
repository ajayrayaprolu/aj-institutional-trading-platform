// Dedicated worker: gives the AJ engine a private copy of all its static state.
import { runAJIndicatorHistoricalReplay } from "./AJIndicatorHistoricalReplay";
import type { AJReplayMessage, AJReplayRequest } from "./AJIndicatorReplayTypes";

// A backtest must never reach a broker, a server or another tab.
function blocked(): never {
    throw new Error("Network access is disabled inside the AJ replay.");
}
for (const name of ["fetch", "XMLHttpRequest", "WebSocket", "EventSource", "BroadcastChannel"]) {
    Object.defineProperty(globalThis, name, { value: blocked, configurable: true, writable: true });
}
console.log = console.info = console.debug = () => {};

const scope = self as unknown as {
    postMessage(message: AJReplayMessage): void;
    onmessage: ((event: MessageEvent<AJReplayRequest>) => void) | null;
};

scope.onmessage = event => {
    try {
        const result = runAJIndicatorHistoricalReplay(event.data, (done, total) =>
            scope.postMessage({ type: "progress", done, total }));
        scope.postMessage({ type: "result", result });
    } catch (error) {
        scope.postMessage({ type: "error", message: error instanceof Error ? error.message : String(error) });
    }
};
