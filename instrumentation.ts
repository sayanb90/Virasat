/**
 * Runs once when the server starts (Next.js instrumentation). Everything it
 * does needs Node.js, so it lives in instrumentation-node.ts and is imported
 * only on that runtime.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { startNodeServer } = await import("./instrumentation-node");
    await startNodeServer();
  }
}
