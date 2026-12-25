/**
 * Runs a request that must not hang: on a poor connection the browser can
 * wait for minutes, and a button that says "Stopping…" all that time tells
 * the Owner nothing. After `ms` it fails, like any other lost connection.
 */
export async function withTimeout<T>(run: (signal: AbortSignal) => Promise<T>, ms = 20_000): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  try {
    return await run(controller.signal);
  } finally {
    clearTimeout(timer);
  }
}
