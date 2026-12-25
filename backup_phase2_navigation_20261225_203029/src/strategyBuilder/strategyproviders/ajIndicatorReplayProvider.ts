// Page-side entry point. A fresh worker per run means no state survives between backtests.
import type { AJReplayMessage, AJReplayRequest, AJReplayResult } from "../customstrategies/AJIndicatorReplayTypes";

export function runAJIndicatorReplay(
    request: AJReplayRequest,
    onProgress?: (done: number, total: number) => void
): Promise<AJReplayResult> {
    return new Promise((resolve, reject) => {
        const worker = new Worker(
            new URL("../customstrategies/AJIndicatorReplay.worker.ts", import.meta.url),
            { type: "module" }
        );
        worker.onmessage = (event: MessageEvent<AJReplayMessage>) => {
            const message = event.data;
            if (message.type === "progress") {
                onProgress?.(message.done, message.total);
                return;
            }
            worker.terminate();
            if (message.type === "result") resolve(message.result);
            else reject(new Error(message.message));
        };
        worker.onerror = event => {
            worker.terminate();
            reject(new Error(event.message || "The AJ replay worker failed to load."));
        };
        worker.postMessage(request);
    });
}
