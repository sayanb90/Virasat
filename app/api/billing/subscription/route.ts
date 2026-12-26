import { NextResponse } from "next/server";
import { isResponse, requireSession } from "@/lib/auth/http";
import { billingIsOn } from "@/lib/billing";
import { subscriptionOf } from "@/lib/billing/purchase";

/**
 * GET /api/billing/subscription - what the signed-in Owner has, and may do.
 *
 * Reads only. What someone has paid for is decided by verified webhooks
 * (lib/billing/apply.ts) and never by anything a phone sends, so there is
 * deliberately no POST here.
 *
 * An Owner who has never been billed is `active` with full access: while
 * billing is off, everyone keeps everything.
 *
 * Nothing about *why* is shown: not the failure reason, not what the bank
 * said. The Owner sees what they can do and whether a payment needs them.
 * `on` is false while legaCrypt is free: the app then shows nothing of this.
 */
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const caller = requireSession(req);
  if (isResponse(caller)) return caller;

  return NextResponse.json({ success: true, on: billingIsOn(), subscription: subscriptionOf(caller.user.id) });
}
