// File : server/utils/singleLineConsole.js
import { formatWithOptions } from "node:util";

const installed = Symbol.for("aj.singleLineConsole.installed");
if (!globalThis[installed]) {
  const options = { colors: false, compact: true, breakLength: Infinity, depth: 6, maxArrayLength: 100 };
  const render = (...args) => formatWithOptions(options, ...args)
    .replace(/[\r\n]+/g, " ")
    .replace(/[\t ]{2,}/g, " ")
    .trim();

  for (const method of ["log", "info", "warn", "error", "debug"]) {
    const original = console[method].bind(console);
    console[method] = (...args) => original(render(...args));
  }

  const originalLog = console.log.bind(console);
  console.trace = (...args) => originalLog(render("TRACE:", ...args));
  console.table = (data, properties) => originalLog(render(data, properties));
  console.dir = (data, optionsArg) => originalLog(render(data, optionsArg));
  console.assert = (condition, ...args) => {
    if (!condition) console.error("Assertion failed:", ...args);
  };
  globalThis[installed] = true;
}
