import { NextResponse } from "next/server";
import { limitByAddress } from "@/lib/auth/rateLimit";
import { respond } from "@/lib/auth/http";
import { holderView } from "@/lib/handover/release";

/**
 * GET /api/handover/holder?link= — who this link belongs to, for the
 * handover page. Public: Witnesses and Beneficiaries have no account. The
 * link id is 24 random bytes; the answer is a first name, a masked address
 * and where a release stands, nothing secret.
 */
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const limited = limitByAddress(req, "code");
  if (limited) return limited as NextResponse;
  return respond(holderView(new URL(req.url).searchParams.get("link")));
}
