import { NextResponse } from "next/server";
import { runCheckInJob } from "@/lib/jobs/daily";

/**
 * POST /api/test/job — one pass of the daily check-in job, now (after
 * /api/test/clock has moved time on). The job's own timer is off in the
 * test harness (instrumentation.ts). 404 unless LEGACRYPT_E2E=1.
 */
export const dynamic = "force-dynamic";

export async function POST() {
  if (process.env.LEGACRYPT_E2E !== "1") {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  return NextResponse.json({ success: true, ...(await runCheckInJob()) });
}
