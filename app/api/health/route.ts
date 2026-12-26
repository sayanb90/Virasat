import { NextResponse } from "next/server";
import { saving, UNSAVED_ALERT_MS } from "@/lib/persistence/signal";

export const dynamic = "force-dynamic";

/**
 * GET /api/health — is the API up, can it reach its database, and is
 * everything it was given being saved?
 *
 * For Docker's health check and the uptime monitor. Says nothing about any
 * account, nor how much is waiting or why: the log does. `database` is "up",
 * "down", or "none" (no DATABASE_URL: memory or a data file). `saving:
 * "behind"` is there only when a change has waited longer than
 * UNSAVED_ALERT_MS, or when the server has a database and is not writing to
 * it at all. Either problem answers 503.
 */
export async function GET() {
  const url = process.env.DATABASE_URL;
  if (!url) return NextResponse.json({ success: true, database: "none" });
  const { databaseReachable } = await import("@/lib/persistence/postgres");
  const up = await databaseReachable(url);
  const behind = (saving()?.waitingMs() ?? Infinity) > UNSAVED_ALERT_MS;
  return NextResponse.json(
    { success: up && !behind, database: up ? "up" : "down", ...(behind ? { saving: "behind" } : {}) },
    { status: up && !behind ? 200 : 503 }
  );
}
