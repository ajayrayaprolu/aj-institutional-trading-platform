import { parentPort, workerData } from "node:worker_threads";
import { validateIndicator } from "./validator.js";

parentPort.postMessage(validateIndicator(workerData.source));
