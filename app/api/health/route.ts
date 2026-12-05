import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

/**
 * GET /api/health — is the API up, and can it reach its database?
 *
 * For the reverse proxy's and Docker's health checks. Says nothing about any
 * account. `database` is "up", "down", or "none" (no DATABASE_URL: memory or
 * a data file); "down" answers 503 so the host is taken out of service.
 */
export async function GET() {
  const url = process.env.DATABASE_URL;
  if (!url) return NextResponse.json({ success: true, database: "none" });
  const { databaseReachable } = await import("@/lib/persistence/postgres");
  const up = await databaseReachable(url);
  return NextResponse.json({ success: up, database: up ? "up" : "down" }, { status: up ? 200 : 503 });
}
