import { NextResponse } from "next/server";
import { persistAfterResponse, whenSaved } from "@/lib/auth/http";
import { handleWebhook } from "@/lib/billing";

/**
 * POST /api/billing/webhook
 *
 * The only thing allowed to change what someone has paid for. A browser
 * saying "payment succeeded" is a claim; this is the fact.
 *
 * Two details that are easy to get wrong and expensive to debug:
 *
 * - The RAW body is read with req.text(). Parsing and re-serialising
 *   produces different bytes from what the provider signed, so the
 *   signature would never verify.
 * - A failure we could not process returns 5xx, not 200, so the provider
 *   retries. Only a bad signature is 401, because retrying that is pointless.
 *   A payment that is not in the database yet counts as not processed.
 */
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  return whenSaved(req, apply);
}

async function apply(req: Request) {
  persistAfterResponse(req);
  const rawBody = await req.text();
  const outcome = handleWebhook(rawBody, req.headers);

  if (!outcome.ok) {
    return NextResponse.json({ success: false, error: outcome.error }, { status: outcome.status });
  }

  if (outcome.replayed) {
    // Already applied. Acknowledge so the provider stops retrying.
    return NextResponse.json({ success: true, replayed: true });
  }

  // Applied to the account it belongs to (lib/billing/apply.ts), or, with
  // `matched: false`, acknowledged and kept open in the ledger.
  return NextResponse.json({ success: true, type: outcome.event.type, matched: outcome.matched });
}
