// AJ-EVENT-LOOP-WATCH-V1
// Prints a line whenever the server's single thread is blocked for a noticeable time.
// Logging only: it changes no behaviour.
const TICK_MS = 100;
const WARN_AFTER_MS = 700;

export function startEventLoopWatch() {
  if (globalThis.__ajEventLoopWatch) return;
  globalThis.__ajEventLoopWatch = true;
  let last = performance.now();
  const timer = setInterval(() => {
    const now = performance.now();
    const blocked = now - last - TICK_MS;
    last = now;
    if (blocked >= WARN_AFTER_MS) {
      console.warn(`[EVENT LOOP] server was blocked for ${Math.round(blocked)} ms at ${new Date().toISOString()}`);
    }
  }, TICK_MS);
  timer.unref();
}
