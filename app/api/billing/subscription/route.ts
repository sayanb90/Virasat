import { NextResponse } from "next/server";
import { isResponse, requireSession } from "@/lib/auth/http";
import { getBillingAccount } from "@/lib/billing/accounts";
import { accessFor } from "@/lib/billing/access";
import { effects } from "@/lib/billing/entitlement";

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
 */
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const caller = requireSession(req);
  if (isResponse(caller)) return caller;

  const account = getBillingAccount(caller.user.id);
  const state = account?.state ?? "active";
  return NextResponse.json({
    success: true,
    subscription: {
      state,
      lifetime: account?.lifetime ?? false,
      plan: account?.plan ?? null,
      // With billing off nobody is restricted, whatever the state says.
      effects: { ...effects(state), access: accessFor(caller.user.id) },
    },
  });
}
